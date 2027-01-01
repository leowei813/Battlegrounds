import {
  PDEF, PDEF_POINTS, PDEF_FACS, PDEF_FAC_UP, PDEF_BRANCH, PDEF_WALL, PDEF_BASE, PDEF_BASE_KEYS,
  PDEF_CARDS, PDEF_CARD_KEYS, PDEF_CARD, PDEF_SEASON_CARD, PDEF_REWARD, PDEF_TRIGGERS, PDEF_RESET,
} from '../config/posDefense.js';
import { SUPPLIES } from '../config/supplies.js';
import { ITEM_TYPES, RARITY_ORDER } from '../config/equipment.js';
import { DAILY_CHEST } from '../config/quests.js';
import { QuestSystem } from './QuestSystem.js';
import { simulate, nightPlan, hordeSize, waveInfo, cellOf, ROWS } from './posDefSim.js';
import { rngOf } from './zombieRaceSim.js';
import { amountOf, payCost } from './costUtils.js';
import { trimReports } from './reportList.js';
import { uid, weightedPick } from '../utils/math.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const twDay = (now) => Math.floor((now + 8 * HOUR) / DAY);
const MAX_LV = 5;

/** 依材料階級換算捐獻點數（燃油等不在捐獻清單的材料：建造時算 1 點） */
export function pointsOf(cost = {}) {
  return Object.entries(cost).reduce((s, [k, v]) => s + (PDEF_POINTS[k] || 1) * v, 0);
}

/**
 * v19.18：陣地防線（全服一起蓋防禦設施，每晚 20:00 守一波屍潮）。
 * 共用物件（kind pdef，全服一份）：
 *   s       陣地：{ wall:{lv,hp,pts}, base:{radar:{lv,pts}…}, slots:{'列,排':{t,lv,pts,br,va,vb,dmg,bn,bh,fl,fn}}, streak, day, sn（最近一次重置的月份） }
 *   c<日>   當天貢獻：{ e:{ [玩家]: [名字, 點數, 建造, 求援, [[卡,時機,位置]…], 短碼] } }
 *   r<日>   戰報：第一位在 20:00 後上線的玩家算出並寫入，所有人看同一份
 * 存檔 state.pdef = { hand:{卡:張}, season, free, today:{day,pts,built,help,cards,dirty}, votes, done:[日] }
 */
export class PosDefSystem {
  constructor(game) {
    this.game = game;
    game.shared?.watch(PDEF.kind, 5);
  }

  get st() {
    const s = this.game.state;
    if (!s.pdef || typeof s.pdef !== 'object') s.pdef = {};
    const p = s.pdef;
    if (!p.hand || typeof p.hand !== 'object') p.hand = {};
    if (!Array.isArray(p.done)) p.done = [];
    if (!p.votes || typeof p.votes !== 'object') p.votes = {};
    if (!Array.isArray(p.ex)) p.ex = [];
    return p;
  }

  // ---------- 時程 ----------

  static times(day) {
    const s = day * DAY - 8 * HOUR;
    return { start: s, book: s + PDEF.bookEnd * HOUR, battle: s + PDEF.battleAt * HOUR, end: s + PDEF.battleAt * HOUR + PDEF.replayMs };
  }

  /** 目前累積的是哪一晚（20:00 之後算明晚） */
  static cycle(now = Date.now()) {
    const d = twDay(now);
    return now >= PosDefSystem.times(d).battle ? d + 1 : d;
  }

  /** 'build'（建造中）、'lock'（19:55～20:00 戰術卡鎖定）、'live'（20:00 起播放戰鬥） */
  phase(now = Date.now()) {
    const d = twDay(now);
    const t = PosDefSystem.times(d);
    if (now >= t.battle && now < t.end) return 'live';
    if (now >= t.book && now < t.battle) return 'lock';
    return 'build';
  }

  me() {
    return this.game.shared?.store().me || 'local';
  }

  /** 設施上記錄建造者用的短碼 */
  short(pid = this.me()) {
    return String(pid).replace(/[^a-zA-Z0-9]/g, '').slice(-10) || 'local';
  }

  myName() {
    return String(this.game.state.player?.name || '倖存者').slice(0, 10);
  }

  // ---------- 陣地資料 ----------

  static fresh() {
    return {
      wall: { lv: 1, hp: PDEF_WALL.hp[1], pts: 0 },
      base: Object.fromEntries(PDEF_BASE_KEYS.map((k) => [k, { lv: PDEF_BASE[k].lv0, pts: 0 }])),
      slots: {}, streak: 0, day: 0,
    };
  }

  /** 補齊欄位（共用資料可能是舊版或不完整） */
  static norm(d) {
    const x = d && typeof d === 'object' ? JSON.parse(JSON.stringify(d)) : PosDefSystem.fresh();
    const f = PosDefSystem.fresh();
    x.wall = { ...f.wall, ...(x.wall || {}) };
    x.base = { ...f.base, ...(x.base || {}) };
    PDEF_BASE_KEYS.forEach((k) => { x.base[k] = { ...f.base[k], ...(x.base[k] || {}) }; });
    x.slots = x.slots && typeof x.slots === 'object' ? x.slots : {};
    x.streak = Number(x.streak) || 0;
    x.day = Number(x.day) || 0;
    return x;
  }

  get state() {
    return PosDefSystem.norm(this.game.shared?.get(PDEF.kind, 's'));
  }

  contrib(day) {
    const x = this.game.shared?.get(PDEF.kind, `c${day}`);
    return x?.e && typeof x.e === 'object' ? x.e : {};
  }

  report(day) {
    return this.game.shared?.get(PDEF.kind, `r${day}`) || null;
  }

  /** 開放建造的排（越靠近防線越先開放） */
  openRows(st = this.state) {
    const n = PDEF_WALL.rows[st.wall.lv] || 2;
    return ROWS.map((_, r) => r).filter((r) => r >= ROWS.length - n);
  }

  wallMax(st = this.state) {
    return PDEF_WALL.hp[st.wall.lv] || PDEF_WALL.hp[1];
  }

  heliCards(st = this.state) {
    return PDEF_CARD.perNight[st.base.heli.lv] || 1;
  }

  radar(st = this.state) {
    return st.base.radar.lv || 1;
  }

  /** 下一級需要的點數（滿級回傳 0） */
  static needOf(target, st) {
    if (target === 'wall') return PDEF_WALL.up[st.wall.lv - 1] || 0;
    if (PDEF_BASE[target]) { const b = st.base[target]; return PDEF_BASE[target].up[b.lv - PDEF_BASE[target].lv0] || 0; }
    const s = st.slots[target];
    return s && s.lv < MAX_LV ? PDEF_FAC_UP[s.lv - 1] : 0;
  }

  /** 今晚情報（依雷達等級決定能看到多少，由畫面決定顯示） */
  intel(now = Date.now()) {
    const day = PosDefSystem.cycle(now);
    const st = this.state;
    const plan = nightPlan(day);
    const players = Math.max(1, Object.keys(this.contrib(day)).length);
    const total = hordeSize(st.streak, players);
    return { day, plan, total, waves: waveInfo(plan, total), radar: this.radar(st), next: nightPlan(day + 1) };
  }

  // ---------- 個人當日貢獻（寫進 c<日>，失敗時每分鐘重試） ----------

  today(now = Date.now()) {
    const day = PosDefSystem.cycle(now);
    const p = this.st;
    if (!p.today || p.today.day !== day) p.today = { day, pts: 0, built: 0, help: 0, cards: [] };
    return p.today;
  }

  addPts(n, help = 0, now = Date.now()) {
    const t = this.today(now);
    t.pts = Math.round(t.pts + n);
    t.help = (t.help || 0) + help;
    this.touch(t, now);
  }

  /** 當日資料有變動：標記並推送 */
  touch(t, now = Date.now()) {
    t.dirty = true;
    t.rev = (t.rev || 0) + 1;
    this.pushMine(now);
  }

  pushMine(now = Date.now()) {
    const t = this.st.today;
    const sh = this.game.shared;
    if (!t || !t.dirty || !sh || this.pushing) return;
    if (t.day !== PosDefSystem.cycle(now)) return;
    this.pushing = true;
    this.pushAt = now;
    const me = this.me();
    const rev = t.rev || 0;
    const row = [this.myName(), t.pts, t.built, t.help, t.cards.slice(0, 3), this.short(me)];
    const p = sh.update(PDEF.kind, `c${t.day}`, (cur) => {
      if (Date.now() >= PosDefSystem.times(t.day).battle) return { fail: '今晚的戰鬥已經開始' };
      const x = cur && typeof cur === 'object' ? { ...cur } : { e: {} };
      x.e = { ...(x.e || {}) };
      x.e[me] = row;
      if (JSON.stringify(x).length > 15500) return { fail: '今天的參與人數已滿' };
      return { data: x };
    }, { lat: null, lon: null });
    const done = (res) => {
      this.pushing = false;
      if ((res?.ok || !res?.net) && (t.rev || 0) === rev) t.dirty = false;
      else if (res?.ok || !res?.net) this.pushMine(Date.now());
      this.game.bus?.emit('pdef:changed');
    };
    if (p?.then) p.then(done).catch(() => done({ ok: false, net: true }));
    else done({ ok: true });
  }

  /** 寫入陣地（s）：fn(陣地) → 失敗原因字串或回傳結果；只在成功時才扣材料 */
  async write(fn) {
    const sh = this.game.shared;
    if (!sh) return { ok: false, reason: '沒有連線' };
    const res = await sh.update(PDEF.kind, 's', (cur) => {
      const x = PosDefSystem.norm(cur);
      if (!cur) x.sn = this.season(); // 新陣地從這個月開始算
      const out = fn(x);
      if (typeof out === 'string') return { fail: out };
      return { data: x, result: out };
    }, { lat: null, lon: null });
    this.game.bus?.emit('pdef:changed');
    return res;
  }

  /** 結算中（20:00 後還沒寫入戰報）時鎖住操作 */
  busy(now = Date.now()) {
    const d = twDay(now);
    if (now >= PosDefSystem.times(d).battle && this.state.day < d) return '今晚的戰鬥結算中，請稍候';
    return '';
  }

  // ---------- 建造、捐獻、修復、投票、求援 ----------

  canBuild(key, t, now = Date.now()) {
    const F = PDEF_FACS[t];
    if (!F) return '沒有這種設施';
    const st = this.state;
    const [c, r] = cellOf(key);
    if (!(c >= 0 && c < PDEF.cols && r >= 0 && r < PDEF.rows)) return '位置不正確';
    if (!this.openRows(st).includes(r)) return `第 ${r + 1} 排還沒開放（升級防線可以多蓋幾排）`;
    if (st.slots[key]) return '這格已經有設施了';
    if (this.today(now).built >= PDEF.buildPerDay) return `每人每天只能建造 ${PDEF.buildPerDay} 座`;
    const lack = Object.entries(F.cost).find(([k, v]) => amountOf(this.game.state, k) < v);
    if (lack) return `${SUPPLIES[lack[0]]?.name || lack[0]}不足（需要 ${lack[1]}）`;
    return this.busy(now);
  }

  async build(key, t, now = Date.now()) {
    const why = this.canBuild(key, t, now);
    if (why) return { ok: false, reason: why };
    const F = PDEF_FACS[t];
    const bn = this.myName();
    const bh = this.short();
    const res = await this.write((x) => {
      if (x.slots[key]) return '這格剛剛被別人蓋了';
      x.slots[key] = { t, lv: 1, pts: 0, bn, bh };
      return true;
    });
    if (!res.ok) return { ok: false, reason: res.reason || '建造失敗' };
    payCost(this.game.state, F.cost);
    const td = this.today(now);
    td.built += 1;
    td.bl = [...(td.bl || []), t];
    this.addPts(pointsOf(F.cost), 0, now);
    const [c, r] = cellOf(key);
    this.game.log(`🏰 在陣地第 ${r + 1} 排第 ${c + 1} 格建造了${F.name}`, 'info');
    return { ok: true, msg: `${F.icon} 建造了${F.name}（第 ${r + 1} 排第 ${c + 1} 格）` };
  }

  /** v19.36：拆除自己蓋的 Lv1～Lv2 設施（不退材料、不退今天的建造次數） */
  canDemolish(key, now = Date.now(), st = this.state) {
    const s = st.slots[key];
    if (!s) return '這格沒有設施';
    if (s.bh !== this.short()) return '只能拆除自己蓋的設施';
    if (s.lv > PDEF.demolishLv) return `只能拆除 Lv${PDEF.demolishLv} 以下的設施`;
    if (this.phase(now) !== 'build') return '開戰前後不能拆除';
    return this.busy(now);
  }

  async demolish(key, now = Date.now()) {
    const why = this.canDemolish(key, now);
    if (why) return { ok: false, reason: why };
    const res = await this.write((x) => {
      const bad = this.canDemolish(key, now, x);
      if (bad) return bad;
      const t = x.slots[key].t;
      delete x.slots[key];
      return { t };
    });
    if (!res.ok) return { ok: false, reason: res.reason || '拆除失敗' };
    return { ok: true, msg: `已拆除${PDEF_FACS[res.result.t].name}` };
  }

  /** 依數量自動挑選要捐的材料（存量越多越先用） */
  pickDonation(points, reserve = {}) {
    const s = this.game.state;
    const ex = this.st.ex;
    const list = Object.keys(PDEF_POINTS).filter((k) => !ex.includes(k)).map((k) => ({ k, v: PDEF_POINTS[k], have: Math.floor(amountOf(s, k)) - (reserve[k] || 0) }))
      .filter((x) => x.have > 0).sort((a, b) => b.have * b.v - a.have * a.v);
    const out = {};
    let left = Math.max(0, Math.floor(points));
    // 每種材料最多出一半的量，讓捐獻分散在存量多的材料上
    for (const pass of [0.5, 1]) {
      for (const x of list) {
        if (left <= 0) break;
        const can = Math.floor(x.have * pass) - (out[x.k] || 0);
        const n = Math.min(can, Math.floor(left / x.v));
        if (n > 0) { out[x.k] = (out[x.k] || 0) + n; left -= n * x.v; }
      }
    }
    // 零頭湊不齊（剩下的點數比材料單位小）時多出 1 個最小單位，避免差一點點沒升級
    if (left > 0) {
      const x = [...list].sort((a, b) => a.v - b.v).find((y) => y.have > (out[y.k] || 0));
      if (x) out[x.k] = (out[x.k] || 0) + 1;
    }
    return { use: out, pts: pointsOf(out) };
  }

  /** 目標到最高等級（防線含補滿耐久）總共還需要的點數 */
  static totalNeed(target, st) {
    const rest = (up, from, pts) => { const l = up.slice(from); return l.length ? Math.max(0, l.reduce((a, b) => a + b, 0) - (pts || 0)) : 0; };
    if (target === 'wall') return PosDefSystem.wallGap(st) + rest(PDEF_WALL.up, st.wall.lv - 1, st.wall.pts);
    if (PDEF_BASE[target]) return rest(PDEF_BASE[target].up, st.base[target].lv - PDEF_BASE[target].lv0, st.base[target].pts);
    const s = st.slots[target];
    return s ? rest(PDEF_FAC_UP, s.lv - 1, s.pts) : 0;
  }

  /** 補滿防線耐久需要的點數 */
  static wallGap(st) {
    return Math.ceil(Math.max(0, (PDEF_WALL.hp[st.wall.lv] || 0) - st.wall.hp) / PDEF_WALL.repairPer);
  }

  /** 升到下一級還需要的點數（防線含補滿耐久） */
  static nextNeed(target, st) {
    const need = PosDefSystem.needOf(target, st);
    if (!need) return 0;
    const pts = target === 'wall' ? st.wall.pts : (st.base[target] || st.slots[target])?.pts;
    return Math.max(0, need - (pts || 0)) + (target === 'wall' ? PosDefSystem.wallGap(st) : 0);
  }

  /** 試算捐獻結果（不寫入） */
  previewDonate(target, pts) {
    const x = PosDefSystem.norm(JSON.parse(JSON.stringify(this.state)));
    const out = this.applyPts(x, target, pts);
    return typeof out === 'string' ? {} : { ...out, full: target === 'wall' && !PosDefSystem.wallGap(x) };
  }

  /** 修好一座受損設施；工兵營 Lv2 順便修好另一座同類受損設施（回傳其位置） */
  static fixSlot(x, key) {
    const fix = (s) => { delete s.dmg; delete s.fl; delete s.fn; };
    const y = x.slots[key];
    fix(y);
    if ((x.base.eng.lv || 0) < 2) return null;
    const extra = Object.keys(x.slots).find((k) => k !== key && x.slots[k].dmg && x.slots[k].t === y.t) || null;
    if (extra) fix(x.slots[extra]);
    return extra;
  }

  /** 一鍵支援的分配：先補滿防線耐久，再依「離下一級最近」逐一升級 */
  spread(x, pts) {
    const out = { used: 0, wall: 0, ups: 0, helps: 0 };
    let left = pts;
    const gap = Math.min(left, PosDefSystem.wallGap(x));
    if (gap > 0) { out.wall = this.applyPts(x, 'wall', gap).repaired || 0; left -= gap; }
    const helped = new Set();
    while (left > 0) {
      const near = ['wall', ...PDEF_BASE_KEYS, ...Object.keys(x.slots).filter((k) => !x.slots[k].dmg)]
        .map((k) => [k, PosDefSystem.nextNeed(k, x)]).filter(([, n]) => n > 0).sort((a, b) => a[1] - b[1])[0];
      if (!near) break;
      const n = Math.min(left, near[1]);
      if (x.slots[near[0]]?.fl === 'up') helped.add(near[0]);
      if (this.applyPts(x, near[0], n).up) out.ups += 1;
      left -= n;
    }
    out.helps = helped.size;
    out.used = pts - left;
    return out;
  }

  /** 一鍵支援試算：修復受損設施（用原本的修復材料）→ 補滿耐久 → 升級最接近完成的 */
  assistPlan(points) {
    const x = PosDefSystem.norm(JSON.parse(JSON.stringify(this.state)));
    let left = Math.max(0, Math.floor(points));
    const reserve = {};
    const fixes = [];
    let fixed = 0;
    const order = Object.keys(x.slots).filter((k) => x.slots[k].dmg).sort((a, b) => (x.slots[b].fl === 'fix') - (x.slots[a].fl === 'fix'));
    for (const key of order) {
      if (!x.slots[key].dmg) continue;
      const cost = this.repairCost(key, x);
      const p = pointsOf(cost);
      if (p > left || Object.entries(cost).some(([k, n]) => amountOf(this.game.state, k) - (reserve[k] || 0) < n)) continue;
      Object.entries(cost).forEach(([k, n]) => { reserve[k] = (reserve[k] || 0) + n; });
      left -= p;
      fixes.push(key);
      fixed += PosDefSystem.fixSlot(x, key) ? 2 : 1;
    }
    let pick = this.pickDonation(left, reserve);
    const y = JSON.parse(JSON.stringify(x));
    const res = this.spread(y, pick.pts);
    if (res.used < pick.pts) pick = res.used > 0 ? this.pickDonation(res.used, reserve) : { use: {}, pts: 0 };
    const use = { ...reserve };
    Object.entries(pick.use).forEach(([k, n]) => { use[k] = (use[k] || 0) + n; });
    return { fixes, fixed, pick, ...res, use, total: pointsOf(reserve) + pick.pts };
  }

  /** 一鍵支援 */
  async assist(points, now = Date.now()) {
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    const plan = this.assistPlan(points);
    if (!(plan.total > 0)) return { ok: false, reason: '沒有需要支援的地方，或材料不足' };
    const res = await this.write((x) => {
      const cost = {};
      let fixed = 0;
      let helps = 0;
      for (const key of plan.fixes) {
        const s = x.slots[key];
        if (!s?.dmg) continue;
        Object.entries(this.repairCost(key, x)).forEach(([k, n]) => { cost[k] = (cost[k] || 0) + n; });
        if (s.fl === 'fix') helps += 1;
        fixed += PosDefSystem.fixSlot(x, key) ? 2 : 1;
      }
      const sp = this.spread(x, plan.pick.pts);
      if (!fixed && !sp.used) return '已經沒有需要支援的地方了';
      return { ...sp, cost, fixed, helps: helps + sp.helps };
    });
    if (!res.ok) return { ok: false, reason: res.reason || '支援失敗' };
    const r = res.result;
    const use = r.used >= plan.pick.pts ? plan.pick.use : r.used > 0 ? this.pickDonation(r.used, r.cost).use : {};
    payCost(this.game.state, r.cost);
    payCost(this.game.state, use);
    const pts = pointsOf(r.cost) + pointsOf(use);
    this.addPts(pts + r.helps * PDEF.helpBonus, r.helps, now);
    const text = PosDefSystem.assistText(r);
    this.game.log(`🏰 一鍵支援陣地 ${pts} 點${text ? `：${text}` : ''}`, 'info');
    return { ok: true, msg: `支援 ${pts} 點${text ? `・${text}` : ''}`, pts };
  }

  static assistText(r) {
    return [r.fixed ? `修好 ${r.fixed} 座` : '', r.wall ? `耐久 +${r.wall}` : '', r.ups ? `升級 ${r.ups} 次` : ''].filter(Boolean).join('、');
  }

  /** 一鍵支援最多用得到的點數 */
  assistMax() {
    return this.assistPlan(1e9).total;
  }

  /** 捐獻時排除／恢復某種材料（v19.19） */
  toggleEx(k) {
    if (!PDEF_POINTS[k]) return;
    const ex = this.st.ex;
    const i = ex.indexOf(k);
    if (i >= 0) ex.splice(i, 1); else ex.push(k);
  }

  /** 可以捐的最多點數 */
  maxDonation() {
    return this.pickDonation(1e9).pts;
  }

  /** 捐獻：target＝'wall'、基地建築 key、或設施格 '列,排' */
  async donate(target, points, now = Date.now()) {
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    const st = this.state;
    const isWall = target === 'wall';
    const slot = st.slots[target];
    if (!isWall && !PDEF_BASE[target] && !slot) return { ok: false, reason: '找不到這個目標' };
    const needHp = isWall ? this.wallMax(st) - st.wall.hp : 0;
    if (!needHp && !PosDefSystem.needOf(target, st)) return { ok: false, reason: '已經是最高等級了' };
    const { use, pts } = this.pickDonation(Math.min(points, PosDefSystem.totalNeed(target, st)));
    if (pts <= 0) return { ok: false, reason: '沒有可以捐的材料（木材、零件類材料）' };
    const flagged = slot?.fl === 'up';
    const res = await this.write((x) => this.applyPts(x, target, pts));
    if (!res.ok) return { ok: false, reason: res.reason || '捐獻失敗' };
    payCost(this.game.state, use);
    this.addPts(pts + (flagged ? PDEF.helpBonus : 0), flagged ? 1 : 0, now);
    const r = res.result || {};
    const name = this.targetName(target, st);
    this.game.log(`🏰 捐獻 ${pts} 點給${name}${r.up ? `・升到 Lv${r.up}` : ''}`, 'info');
    return { ok: true, msg: `捐獻 ${pts} 點給${name}${r.repaired ? `・修復防線 ${r.repaired}` : ''}${r.up ? `・🎉 升到 Lv${r.up}${r.br ? `（${r.br}）` : ''}` : ''}`, use };
  }

  /** 把點數加到陣地資料上（在共用資料的更新函式裡呼叫） */
  applyPts(x, target, pts) {
    const out = {};
    let left = pts;
    if (target === 'wall') {
      const max = PDEF_WALL.hp[x.wall.lv];
      const gap = Math.max(0, max - x.wall.hp);
      if (gap > 0) {
        const fix = Math.min(gap, left * PDEF_WALL.repairPer);
        x.wall.hp = Math.round(x.wall.hp + fix);
        left -= Math.ceil(fix / PDEF_WALL.repairPer);
        out.repaired = Math.round(fix);
      }
      if (left > 0) {
        if (!PDEF_WALL.up[x.wall.lv - 1]) return out.repaired ? out : '已經是最高等級了';
        x.wall.pts += left;
        while (PDEF_WALL.up[x.wall.lv - 1] && x.wall.pts >= PDEF_WALL.up[x.wall.lv - 1]) {
          x.wall.pts -= PDEF_WALL.up[x.wall.lv - 1];
          x.wall.lv += 1;
          x.wall.hp += PDEF_WALL.hp[x.wall.lv] - PDEF_WALL.hp[x.wall.lv - 1];
          out.up = x.wall.lv;
        }
        if (!PDEF_WALL.up[x.wall.lv - 1]) x.wall.pts = 0;
      }
      return out;
    }
    if (PDEF_BASE[target]) {
      const B = PDEF_BASE[target];
      const b = x.base[target];
      if (!B.up[b.lv - B.lv0]) return '已經是最高等級了';
      b.pts += left;
      while (B.up[b.lv - B.lv0] && b.pts >= B.up[b.lv - B.lv0]) { b.pts -= B.up[b.lv - B.lv0]; b.lv += 1; out.up = b.lv; }
      if (!B.up[b.lv - B.lv0]) b.pts = 0;
      return out;
    }
    const s = x.slots[target];
    if (!s) return '這座設施已經不見了';
    if (s.lv >= MAX_LV) return '已經是最高等級了';
    s.pts = (s.pts || 0) + left;
    while (s.lv < MAX_LV && s.pts >= PDEF_FAC_UP[s.lv - 1]) {
      s.pts -= PDEF_FAC_UP[s.lv - 1];
      s.lv += 1;
      out.up = s.lv;
      if (s.lv === 3 && !s.br) {
        const [a, b] = PDEF_BRANCH[s.t];
        const pickB = (s.vb || 0) > (s.va || 0);
        s.br = (pickB ? b : a).id;
        out.br = (pickB ? b : a).name;
      }
    }
    if (s.lv >= MAX_LV) s.pts = 0;
    if (out.up && s.fl === 'up') { delete s.fl; delete s.fn; }
    return out;
  }

  targetName(target, st = this.state) {
    if (target === 'wall') return `防線 Lv${st.wall.lv}`;
    if (PDEF_BASE[target]) return `${PDEF_BASE[target].name} Lv${st.base[target].lv}`;
    const s = st.slots[target];
    if (!s) return '設施';
    const [c, r] = cellOf(target);
    return `第 ${r + 1} 排第 ${c + 1} 格的${PDEF_FACS[s.t].name} Lv${s.lv}`;
  }

  /** 修復受損設施的花費（工兵營每級 -10%） */
  repairCost(key, st = this.state) {
    const s = st.slots[key];
    if (!s) return {};
    const k = 1 - 0.1 * (st.base.eng.lv || 0);
    return Object.fromEntries(Object.entries(PDEF_FACS[s.t].cost).map(([m, v]) => [m, Math.max(1, Math.ceil(v * k))]));
  }

  async repair(key, now = Date.now()) {
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    const st = this.state;
    const s = st.slots[key];
    if (!s?.dmg) return { ok: false, reason: '這座設施沒有受損' };
    const cost = this.repairCost(key, st);
    const lack = Object.entries(cost).find(([k, v]) => amountOf(this.game.state, k) < v);
    if (lack) return { ok: false, reason: `${SUPPLIES[lack[0]]?.name || lack[0]}不足（需要 ${lack[1]}）` };
    const flagged = s.fl === 'fix';
    const res = await this.write((x) => {
      const y = x.slots[key];
      if (!y?.dmg) return '這座設施已經被修好了';
      return { extra: PosDefSystem.fixSlot(x, key) };
    });
    if (!res.ok) return { ok: false, reason: res.reason || '修復失敗' };
    payCost(this.game.state, cost);
    this.addPts(pointsOf(cost) + (flagged ? PDEF.helpBonus : 0), flagged ? 1 : 0, now);
    const name = PDEF_FACS[s.t].name;
    return { ok: true, msg: `🔧 修好了${name}${res.result?.extra ? '・工兵營順便多修好 1 座' : ''}` };
  }

  /** Lv2 的設施投票 Lv3 進化方向 */
  async vote(key, side, now = Date.now()) {
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    const s = this.state.slots[key];
    if (!s || s.lv !== 2 || s.br) return { ok: false, reason: '現在不能投票' };
    const vk = `${key}:${s.bh}`;
    if (this.st.votes[vk]) return { ok: false, reason: '你已經投過票了' };
    const res = await this.write((x) => {
      const y = x.slots[key];
      if (!y || y.lv !== 2 || y.br) return '現在不能投票';
      if (side === 'b') y.vb = (y.vb || 0) + 1; else y.va = (y.va || 0) + 1;
      return true;
    });
    if (!res.ok) return { ok: false, reason: res.reason || '投票失敗' };
    this.st.votes[vk] = side;
    const br = PDEF_BRANCH[s.t][side === 'b' ? 1 : 0];
    return { ok: true, msg: `投給「${br.name}」` };
  }

  myVote(key, st = this.state) {
    const s = st.slots[key];
    return s ? this.st.votes[`${key}:${s.bh}`] || '' : '';
  }

  /** 插旗求援：kind 'up'（需要升級）或 'fix'（需要修復） */
  async flag(key, now = Date.now()) {
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    const s = this.state.slots[key];
    if (!s) return { ok: false, reason: '找不到這座設施' };
    if (s.fl) return { ok: false, reason: '已經插旗求援了' };
    const kind = s.dmg ? 'fix' : 'up';
    if (kind === 'up' && s.lv >= MAX_LV) return { ok: false, reason: '已經是最高等級了' };
    const fn = this.myName();
    const res = await this.write((x) => {
      const y = x.slots[key];
      if (!y || y.fl) return '已經插旗求援了';
      y.fl = kind; y.fn = fn;
      return true;
    });
    if (!res.ok) return { ok: false, reason: res.reason || '插旗失敗' };
    return { ok: true, msg: `🚩 已插旗求援：${kind === 'fix' ? '需要修復' : '需要升級'}（回應的人多記協力點數）` };
  }

  flags(st = this.state) {
    return Object.entries(st.slots).filter(([, s]) => s.fl).map(([key, s]) => ({ key, ...s }));
  }

  // ---------- 戰術卡 ----------

  season(now = Date.now()) {
    const d = new Date(now + 8 * HOUR);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  seasonInfo(now = Date.now()) {
    const d = new Date(now + 8 * HOUR);
    const m = d.getUTCMonth() + 1;
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 8 * HOUR;
    const [name, icon] = PDEF_SEASON_CARD[m];
    return { key: this.season(now), month: m, end, card: { name, icon } };
  }

  cardInfo(k, now = Date.now()) {
    if (k === 'season') { const s = this.seasonInfo(now).card; return { name: s.name, icon: s.icon, r: 3, desc: '賽季限定・全場大爆炸' }; }
    return PDEF_CARDS[k];
  }

  handCount() {
    return Object.values(this.st.hand).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  /** 加卡（超過上限換兌換幣）；回傳 'card' 或換到的兌換幣 */
  addCard(k, now = Date.now()) {
    const C = this.cardInfo(k, now);
    if (!C) return 0;
    const h = this.st.hand;
    if ((h[k] || 0) >= PDEF_CARD.perKind || this.handCount() >= PDEF_CARD.hand) {
      const t = PDEF_CARD.overflow[C.r];
      this.game.casino?.addTokens(t);
      return t;
    }
    h[k] = (h[k] || 0) + 1;
    return 'card';
  }

  drawCard(rnd = Math.random) {
    const r = Number(weightedPick(PDEF_CARD.rarity));
    if (r === 3 && rnd() < PDEF_CARD.seasonP) return 'season';
    const ks = PDEF_CARD_KEYS.filter((k) => PDEF_CARDS[k].r === r);
    return ks[Math.floor(rnd() * ks.length)];
  }

  canFree(now = Date.now()) {
    return this.st.free !== twDay(now);
  }

  claimFree(now = Date.now()) {
    if (!this.canFree(now)) return { ok: false, reason: '今天已經領過了' };
    this.st.free = twDay(now);
    const ks = PDEF_CARD_KEYS.filter((k) => PDEF_CARDS[k].r === 1);
    const k = ks[Math.floor(Math.random() * ks.length)];
    const got = this.addCard(k, now);
    const C = PDEF_CARDS[k];
    return { ok: true, msg: got === 'card' ? `🎁 領到 ${C.icon} ${C.name}` : `🎁 ${C.name}已達上限，換成 🎟️${got}` };
  }

  buyCard(k, now = Date.now()) {
    const C = this.cardInfo(k, now);
    if (!C) return { ok: false, reason: '沒有這種卡' };
    const price = PDEF_CARD.price[C.r];
    const tok = Number(this.game.state.player?.tokens) || 0;
    if (tok < price) return { ok: false, reason: `兌換幣不足（需要 🎟️${price}）` };
    if ((this.st.hand[k] || 0) >= PDEF_CARD.perKind) return { ok: false, reason: `同一種卡最多 ${PDEF_CARD.perKind} 張` };
    if (this.handCount() >= PDEF_CARD.hand) return { ok: false, reason: `手牌已滿（${PDEF_CARD.hand} 張）` };
    this.game.casino?.addTokens(-price);
    this.st.hand[k] = (this.st.hand[k] || 0) + 1;
    return { ok: true, msg: `🎟️ 換到 ${C.icon} ${C.name}` };
  }

  /** 預約今晚使用：時機 trig、位置 lane（L／M／R） */
  book(k, trig, lane, now = Date.now()) {
    if (this.phase(now) === 'lock') return { ok: false, reason: '19:55 後不能再預約，請等今晚戰鬥結束' };
    const why = this.busy(now);
    if (why) return { ok: false, reason: why };
    if (!(this.st.hand[k] > 0)) return { ok: false, reason: '沒有這張卡' };
    if (!PDEF_TRIGGERS[trig]) return { ok: false, reason: '請選擇觸發時機' };
    const t = this.today(now);
    const max = this.heliCards();
    if (t.cards.length >= max) return { ok: false, reason: `今晚最多用 ${max} 張（升級直升機坪可以多用）` };
    this.st.hand[k] -= 1;
    if (!this.st.hand[k]) delete this.st.hand[k];
    t.cards.push([k, trig, ['L', 'M', 'R'].includes(lane) ? lane : 'M']);
    this.touch(t, now);
    const C = this.cardInfo(k, now);
    return { ok: true, msg: `🃏 預約了 ${C.icon} ${C.name}（${PDEF_TRIGGERS[trig]}）` };
  }

  unbook(i, now = Date.now()) {
    if (this.phase(now) === 'lock') return { ok: false, reason: '19:55 後不能取消' };
    const t = this.today(now);
    const c = t.cards[i];
    if (!c) return { ok: false, reason: '找不到這張預約' };
    t.cards.splice(i, 1);
    this.st.hand[c[0]] = (this.st.hand[c[0]] || 0) + 1;
    this.touch(t, now);
    return { ok: true, msg: '已取消預約，卡片退回手牌' };
  }

  /** 賽季結束：未使用的卡換成少量兌換幣 */
  checkSeason(now = Date.now()) {
    const p = this.st;
    const key = this.season(now);
    if (p.season === key) return;
    const had = p.season;
    p.season = key;
    if (!had) return;
    let tok = 0;
    Object.entries(p.hand).forEach(([k, n]) => {
      const C = k === 'season' ? { r: 3 } : PDEF_CARDS[k];
      if (C) tok += (PDEF_CARD.overflow[C.r] / 2) * n;
    });
    p.hand = {};
    if (tok > 0) {
      this.game.casino?.addTokens(tok);
      this.game.log(`🃏 陣地防線賽季結束：未使用的戰術卡換成 🎟️${Math.round(tok * 10) / 10}`, 'loot');
    }
  }

  // ---------- 每月重置 ----------

  /** 重置後的陣地 */
  static resetState(x, key) {
    const D = PDEF_RESET.down;
    x.wall = { lv: Math.max(1, x.wall.lv - D), pts: 0 };
    x.wall.hp = PDEF_WALL.hp[x.wall.lv];
    PDEF_BASE_KEYS.forEach((k) => { x.base[k] = { lv: Math.max(PDEF_BASE[k].lv0, x.base[k].lv - D), pts: 0 }; });
    const front = PDEF.rows - PDEF_WALL.rows[x.wall.lv]; // 開放建造的最前排
    const keep = {};
    for (let c = 0; c < PDEF.cols; c += 1) {
      // 同等級時留靠近防線的
      const best = Object.keys(x.slots).filter((k) => cellOf(k)[0] === c).sort((a, b) => x.slots[b].lv - x.slots[a].lv || cellOf(b)[1] - cellOf(a)[1])[0];
      if (best) { const s = x.slots[best]; keep[`${c},${Math.max(front, cellOf(best)[1])}`] = { t: s.t, lv: 1, pts: 0, bn: s.bn, bh: s.bh }; }
    }
    x.slots = keep;
    x.streak = 0;
    x.sn = key;
    return x;
  }

  /** 換月後由第一位上線的玩家重置；戰鬥前後不動，前一晚還沒結算時先等結算 */
  async checkReset(now = Date.now()) {
    const sh = this.game.shared;
    const cur = sh?.get(PDEF.kind, 's');
    const key = this.season(now);
    if (!cur || this.resetting || (cur.sn && cur.sn >= key) || this.phase(now) !== 'build' || this.busy(now)) return;
    const prev = now >= PosDefSystem.times(twDay(now)).battle ? twDay(now) : twDay(now) - 1;
    if ((Number(cur.day) || 0) < prev && (Object.keys(cur.slots || {}).length || Object.keys(this.contrib(prev)).length)) return;
    this.resetting = true;
    try {
      await this.write((x) => (x.sn && x.sn >= key ? '已重置' : Boolean(PosDefSystem.resetState(x, key))));
    } finally {
      this.resetting = false;
    }
  }

  /** 重置後：今天已經蓋的退回材料，並可以重新建造（貢獻保留） */
  refundReset(now = Date.now()) {
    const p = this.st;
    const sn = this.game.shared?.get(PDEF.kind, 's')?.sn;
    if (!sn || p.rs === sn) return;
    p.rs = sn;
    const t = p.today;
    if (!t || t.day !== PosDefSystem.cycle(now) || sn !== this.season(now)) return;
    const back = {};
    if (sn === PDEF_RESET.first) {
      // 第一次重置沒有預告：當天的建造與捐獻（求援加分不算）都依點數補償
      const pts = Math.max(0, t.pts - (t.help || 0) * PDEF.helpBonus);
      if (pts) Object.entries(PDEF_RESET.refund).forEach(([k, r]) => { back[k] = Math.ceil((pts * r) / PDEF_POINTS[k]); });
    } else (t.bl || []).forEach((f) => Object.entries(PDEF_FACS[f]?.cost || {}).forEach(([k, v]) => { back[k] = (back[k] || 0) + v; }));
    t.bl = [];
    t.built = 0;
    this.touch(t, now);
    if (!Object.keys(back).length) return;
    this.game.grant(back, true);
    const txt = Object.entries(back).map(([k, v]) => `${SUPPLIES[k]?.name || ({ wood: '木材', fuel: '燃油' })[k] || k}×${v}`).join('、');
    this.game.log(`🏰 陣地防線每月重置：今天的付出已補償 ${txt}，可以重新建造`, 'loot');
  }

  // ---------- 每晚結算 ----------

  /**
   * 貢獻名次：每場總分 1,000，捐獻、戰果（設施與戰術卡的傷害）、在場建築（等級加總，受損算一半）各依佔比分配。
   * 某一項全場都沒有人有分數時，由其他項目按比例補上。有發動的戰術卡另外加固定的戰果分。每列 [短碼, 名字, 總分, 擊殺, [捐獻, 戰果, 建築]]
   */
  static rankOf(entries, slots, r, killsBy = {}, fill = true) {
    const dmg = {};
    const own = {};
    const add = (o, k, n) => { if (k) o[k] = (o[k] || 0) + n; };
    Object.entries(r.facDmg || {}).forEach(([k, n]) => add(dmg, slots[k]?.bh, n));
    Object.entries(r.cardDmg || {}).forEach(([bh, n]) => add(dmg, bh, n));
    Object.values(slots).forEach((f) => add(own, f.bh, (f.lv || 1) * (f.dmg ? 0.5 : 1)));
    const rows = entries.map(([pid, a]) => { const bh = String(a[5] || pid).slice(0, 10); return { bh, name: String(a[0] || '').slice(0, 10), v: [Math.max(0, Number(a[1]) || 0), dmg[bh] || 0, own[bh] || 0] }; });
    const W = [PDEF.share.donate, PDEF.share.battle, PDEF.share.build];
    const sum = W.map((_, i) => rows.reduce((t, x) => t + x.v[i], 0));
    const all = W.reduce((t, w) => t + w, 0);
    const on = W.reduce((t, w, i) => t + (sum[i] > 0 ? w : 0), 0) || 1;
    return rows.map((x) => {
      const p = x.v.map((n, i) => (sum[i] > 0 ? Math.round((n / sum[i]) * W[i] * (fill ? all / on : 1)) : 0));
      p[1] += r.cardPts?.[x.bh] || 0;
      return [x.bh, x.name, p[0] + p[1] + p[2], killsBy[x.bh] || 0, p];
    }).sort((p, q) => q[2] - p[2] || q[4][0] - p[4][0]);
  }

  /** 依陣地與當天貢獻算出戰報 */
  computeReport(day, s, contrib) {
    const entries = Object.entries(contrib);
    const cards = [];
    entries.forEach(([pid, a]) => (Array.isArray(a?.[4]) ? a[4] : []).slice(0, 3).forEach((c) => {
      if (Array.isArray(c) && (PDEF_CARDS[c[0]] || c[0] === 'season')) cards.push({ pid: String(a[5] || pid).slice(0, 10), k: c[0], trig: c[1], lane: c[2], name: String(a[0] || '').slice(0, 10) });
    }));
    const r = simulate({ day, slots: s.slots, wallLv: s.wall.lv, wallHp: s.wall.hp, base: Object.fromEntries(PDEF_BASE_KEYS.map((k) => [k, s.base[k].lv])), streak: s.streak, players: entries.length, cards });
    const killsBy = {};
    Object.entries(r.facKills).forEach(([k, n]) => { const bh = s.slots[k]?.bh; if (bh) killsBy[bh] = (killsBy[bh] || 0) + n; });
    Object.entries(r.cardKills).forEach(([bh, n]) => { killsBy[bh] = (killsBy[bh] || 0) + n; });
    const rank = PosDefSystem.rankOf(entries, s.slots, r, killsBy).slice(0, 80);
    // 失守：隨機 3 成設施受損
    const damaged = [];
    if (!r.held) {
      const rnd = rngOf(`pdeflose:${day}`);
      Object.keys(s.slots).forEach((k) => { if (rnd() < PDEF.loseDamage) damaged.push(k); });
    }
    const out = {
      day, held: r.held, total: r.total, kills: r.kills, wallStart: r.wallStart, wallEnd: r.wallEnd, wallMax: r.wallMax, streak: s.streak,
      players: entries.length, waves: r.waves, facKills: r.facKills, smashed: r.smashed, facHp: r.facHp, broke: r.broke, damaged, plan: r.plan, rank, events: r.events, wallLv: s.wall.lv,
      // 開戰當下的設施（觀戰與重播用，之後新建、升級的不會混進來）：[種類, 等級, 進化, 受損]
      slots: Object.fromEntries(Object.entries(s.slots).map(([k, f]) => [k, [f.t, f.lv || 1, f.br || '', f.dmg ? 1 : 0]])),
    };
    while (JSON.stringify(out).length > 15000 && out.events.length > 10) out.events = out.events.filter((e, i) => e[3] === 'boss' || e[3] === 'lose' || i % 2 === 0).slice(0, out.events.length - 5);
    while (JSON.stringify(out).length > 15000 && out.rank.length > 20) out.rank = out.rank.slice(0, out.rank.length - 10);
    return out;
  }

  /** 20:00 後第一位上線的玩家：寫入戰報，再把結果套用到陣地 */
  async settle(now = Date.now()) {
    const sh = this.game.shared;
    if (!sh || this.settling) return;
    const d = twDay(now);
    const day = now >= PosDefSystem.times(d).battle ? d : d - 1;
    const s0 = this.state;
    if (s0.day >= day) return;
    // 線上：等 20:00 後完整同步過一次，確保拿到所有人的貢獻與卡牌
    if (!sh.backend && this.game.world?.provider?.objPut && (sh.listedAt?.[PDEF.kind] || 0) < PosDefSystem.times(day).battle) {
      if (this.fullDay !== day) { this.fullDay = day; sh.fullAt = 0; }
      return;
    }
    // 沒有人參與過的陣地（從沒蓋過設施）不開戰
    if (!Object.keys(s0.slots).length && !Object.keys(this.contrib(day)).length) return;
    this.settling = true;
    try {
      let rep = this.report(day);
      if (!rep) {
        const r0 = this.computeReport(day, s0, this.contrib(day));
        const res = await sh.update(PDEF.kind, `r${day}`, (cur) => (cur ? { fail: 'exists' } : { data: r0 }), { lat: null, lon: null });
        rep = res.ok ? r0 : this.report(day);
        if (!rep) return;
      }
      await this.write((x) => {
        if (x.day >= day) return '已結算';
        const max = PDEF_WALL.hp[x.wall.lv];
        if (rep.held) {
          x.streak += 1;
          x.wall.hp = Math.min(max, Math.round(rep.wallEnd + max * PDEF.wallRegen));
        } else {
          x.streak = 0;
          x.wall.hp = Math.round(max * PDEF.loseWall);
        }
        [...(rep.smashed || []), ...(rep.damaged || [])].forEach((k) => { if (x.slots[k]) x.slots[k].dmg = 1; });
        x.day = day;
        return true;
      });
    } finally {
      this.settling = false;
    }
  }

  /** 下一場目前的暫時名次：只有捐獻與建築，戰果開戰後才有 */
  nextRank(now = Date.now()) {
    return PosDefSystem.rankOf(Object.entries(this.contrib(PosDefSystem.cycle(now))), this.state.slots, {}, {}, false);
  }

  /** 我在某晚的名次與分數 */
  myRank(rep) {
    if (!rep?.rank) return null;
    const bh = this.short();
    const i = rep.rank.findIndex((x) => x[0] === bh);
    if (i < 0) return null;
    const total = rep.rank.reduce((s, x) => s + x[2], 0) || 1;
    return { rank: i + 1, n: rep.rank.length, score: rep.rank[i][2], kills: rep.rank[i][3], share: rep.rank[i][2] / total };
  }

  /** 戰鬥播完後領取個人獎勵（自動） */
  claim(now = Date.now()) {
    const p = this.st;
    const d = twDay(now);
    for (const day of [d - 1, d]) {
      if (p.done.includes(day)) continue;
      if (now < PosDefSystem.times(day).end) continue;
      const rep = this.report(day);
      if (!rep) continue;
      p.done = [...p.done, day].slice(-10);
      const me = this.myRank(rep);
      if (!me) continue;
      this.grantReward(day, rep, me);
    }
  }

  grantReward(day, rep, me) {
    const g = this.game;
    const rnd = rngOf(`pdefrw:${day}:${this.short()}`);
    const mul = rep.held ? Math.min(PDEF_REWARD.streakMax, 1 + PDEF_REWARD.streakStep * (rep.streak + 1)) * (PDEF_REWARD.rankMul.find(([top]) => me.rank <= top) || [0, 1])[1] : PDEF_REWARD.loseMul;
    // 防線補給箱
    const weights = QuestSystem.supplyWeights();
    const sup = {};
    for (let i = 0; i < PDEF_REWARD.boxRolls; i += 1) {
      const k = weightedPick(weights);
      const sp = SUPPLIES[k];
      const n = Math.max(1, Math.round((sp.cat === 'ammo' ? 12 : sp.cat === 'med' ? 1.5 : 5) * (6 - sp.tier) / 3 * (0.6 + rnd() * 0.8) * (DAILY_CHEST.supplyMul || 1) * mul));
      sup[k] = (sup[k] || 0) + n;
    }
    const got = g.grant(sup, true);
    const lines = Object.entries(got).filter(([k, v]) => v > 0 && SUPPLIES[k]).map(([k, v]) => `${SUPPLIES[k].icon}${SUPPLIES[k].name}×${Math.round(v)}`);
    const items = [];
    const n0 = lines.length;
    if (rep.held && rnd() < PDEF_REWARD.gearP) {
      const level = (g.survivors.leader()?.level || 1) + 2;
      const rarity = weightedPick(DAILY_CHEST.gearRarity);
      const types = Object.keys(ITEM_TYPES);
      const it = g.equipment.generate({ level, type: types[Math.floor(rnd() * types.length)], rarity: RARITY_ORDER.includes(rarity) ? rarity : 'common' });
      if (g.equipment.addItem(it, '防線補給箱')) { items.push(it); lines.push(`🎁 ${it.name}`); }
    }
    // 兌換幣（守住時依名次）
    let tok = 0;
    if (rep.held) tok = (PDEF_REWARD.tokens.find(([top]) => me.rank <= top) || [0, 0])[1];
    if (tok) { g.casino?.addTokens(tok); lines.push(`🎟️ 兌換幣 ×${tok}`); }
    // 腐肉：全場擊殺依貢獻比例分配
    const meat = g.zpen?.addMeat(rep.kills * PDEF_REWARD.meatPerKill * me.share) || 0;
    if (meat) lines.push(`🥩 腐肉 ×${meat}`);
    // 戰術卡（守住時依名次）
    if (rep.held) {
      const pct = me.rank / Math.max(1, me.n);
      const n = (PDEF_CARD.draws.find(([q]) => pct <= q) || [1, 1])[1];
      for (let i = 0; i < n; i += 1) {
        const k = this.drawCard(rnd);
        const r = this.addCard(k);
        const C = this.cardInfo(k);
        lines.push(r === 'card' ? `${C.icon}${C.name}` : `${C.icon}${C.name}→🎟️${r}`);
      }
    }
    const head = `🏰 陣地防線${rep.held ? `守住了（${rep.streak + 1} 連勝）` : '失守'}・第 ${me.rank} / ${me.n} 名`;
    g.log(`${head}：${lines.join('、')}`, rep.held ? 'loot' : 'warn');
    const report = {
      id: uid('rp'), poiName: head, poiType: 'military', at: Date.now(), events: [`擊殺 ${rep.kills.toLocaleString()} / ${rep.total.toLocaleString()} 隻・你的貢獻 ${me.score.toLocaleString()} 點`, ...lines.slice(n0)],
      resources: got, items, blueprints: [], kills: me.kills, xp: 0, success: rep.held, members: [],
    };
    g.state.reports = trimReports([report, ...(g.state.reports || [])]);
    this.lastReward = { day, head, lines };
    g.bus?.emit('pdef:reward', this.lastReward);
  }

  // ---------- 迴圈 ----------

  update(now = Date.now()) {
    if (!this.game.shared) return;
    this.checkSeason(now);
    const t = this.st.today;
    if (t?.dirty && now - (this.pushAt || 0) >= 60000) this.pushMine(now);
    if (now - (this.settleAt || 0) > 5000) {
      this.settleAt = now;
      this.settle(now);
      this.claim(now);
      this.checkReset(now);
      this.refundReset(now);
    }
  }
}
