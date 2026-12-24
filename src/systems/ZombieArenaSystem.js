import { ZARENA, ZORDER_KEYS, ZORDERS, ZULTS, zArenaReward } from '../config/zombieArena.js';
import { ZSTAT_KEYS, ZSPECIES, ZRARITY } from '../config/zombiePen.js';
import { arenaGroups, npcOrders, fillOrders, fight } from './zombieArenaSim.js';
import { fmtTok } from './CasinoSystem.js';
import { trimReports } from './reportList.js';
import { uid } from '../utils/math.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const twDay = (now) => Math.floor((now + 8 * HOUR) / DAY);
const int = (v, a, b) => Math.max(a, Math.min(b, Math.floor(Number(v)) || 0));

/**
 * v19.24：屍鬥大競技場。
 * 報名：共用物件 zarena/d<日> = { e: { [玩家]: [zid, 名字, 種類, 品級, 等級, 速, 耐, 爆, 兇, 主人, 時間, 打法, 進場位置] } }
 * 指令：共用物件 zarena/o<日>g<場> = { o: { [玩家]: [每階段指令 0～7 或 null] } }（每階段開始前 15 秒鎖定）
 * 所有玩家用同樣的名單、指令與種子算出同樣的戰鬥。存檔 state.zarena = { sig, done:[日], tac, spot }
 */
export class ZombieArenaSystem {
  constructor(game) {
    this.game = game;
    this.memo = null;
    this.fights = new Map();
    /** 正在看競技場的畫面數（觀戰時才加快同步） */
    this.watching = 0;
    game.shared?.watch(ZARENA.kind, 5);
  }

  get st() {
    const s = this.game.state;
    if (!s.zarena || typeof s.zarena !== 'object') s.zarena = {};
    if (!Array.isArray(s.zarena.done)) s.zarena.done = [];
    return s.zarena;
  }

  // ---------- 時程 ----------

  static day(now = Date.now()) { return twDay(now); }

  static times(day) {
    const s = day * DAY - 8 * HOUR;
    const start = s + ZARENA.startAt * HOUR;
    return { open: s, lock: s + ZARENA.lockAt * HOUR, start, end: start + ZARENA.phases * ZARENA.phaseMs };
  }

  static dateText(day) {
    const d = new Date(day * DAY);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  }

  /** 'signup'（00:00～21:25）、'wait'（21:25～21:30）、'live'（混戰中）、'done'（結束） */
  phase(now = Date.now()) {
    const t = ZombieArenaSystem.times(twDay(now));
    return now < t.lock ? 'signup' : now < t.start ? 'wait' : now < t.end ? 'live' : 'done';
  }

  /** 階段 p（0～5）的指令什麼時候鎖定 */
  static orderLock(day, p) {
    return ZombieArenaSystem.times(day).start + p * ZARENA.phaseMs - ZARENA.orderLockMs;
  }

  /** 現在可以下令的階段（沒有則 -1） */
  nextOrder(now = Date.now()) {
    const day = twDay(now);
    if (now < ZombieArenaSystem.times(day).lock) return -1;
    for (let p = 0; p < ZARENA.phases; p += 1) if (now < ZombieArenaSystem.orderLock(day, p)) return p;
    return -1;
  }

  me() { return this.game.shared?.store().me || 'local'; }

  key() { return `p:${this.me()}`; }

  // ---------- 報名 ----------

  sig(now = Date.now()) {
    const s = this.st.sig;
    return s && !s.del && s.day === twDay(now) ? s : null;
  }

  snapshot(z, tac, spot, now) {
    const pen = this.game.zpen;
    const own = String(this.game.state.player?.name || '倖存者').slice(0, 12);
    return [z.id, String(z.name).slice(0, 8), z.sp, z.r, z.lv, ...ZSTAT_KEYS.map((k) => pen.stat(z, k)), own, now, int(tac, 0, 3), int(spot, 0, ZARENA.spots - 1)];
  }

  /** 已報名大競技場（還沒結算）的殭屍 id */
  lockedId() {
    const s = this.st.sig;
    return s && !s.del && !this.st.done.includes(s.day) ? s.zid : null;
  }

  /** 不能報名的原因（空字串＝可以）。一隻殭屍同一天只能參加大競技場或殭屍競賽其中一項 */
  whyNot(z, now = Date.now()) {
    if (!z) return '請先選擇出戰的殭屍';
    const d = this.game.zpen.restDays(z, now);
    if (d) return `休息中（還要 ${d} 天）`;
    if (this.game.zrace?.lockedId() === z.id) return '已報名殭屍競賽';
    return '';
  }

  /** 報名；同一天再報名＝更換殭屍、打法或位置。不受傷、不死亡，出賽後休息 2 天 */
  signup(id, { tac = 0, spot = 0 } = {}, now = Date.now()) {
    const z = this.game.zpen.get(id);
    const why = this.whyNot(z, now);
    if (why) return { ok: false, reason: why };
    if (this.phase(now) !== 'signup') return { ok: false, reason: '今天的報名已經截止（每天 00:00～21:25 報名）' };
    const had = !!this.sig(now);
    this.st.sig = { day: twDay(now), zid: z.id, ok: false, snap: this.snapshot(z, tac, spot, now) };
    this.push(now);
    return { ok: true, msg: had ? `已更新報名：${z.name}` : `${z.name} 報名了今晚的屍鬥大競技場（21:30 開打）` };
  }

  cancel(now = Date.now()) {
    const s = this.sig(now);
    if (!s) return { ok: false, reason: '今天沒有報名' };
    if (this.phase(now) !== 'signup') return { ok: false, reason: '報名已經截止，不能取消' };
    this.st.sig = { ...s, del: true, ok: false };
    this.push(now);
    return { ok: true, msg: '已取消報名' };
  }

  /** 把報名（或取消）寫進共用物件；失敗時每 30 秒重試，直到截止 */
  push(now = Date.now()) {
    const s = this.st.sig;
    const sh = this.game.shared;
    if (!s || s.ok || !sh || s.day !== twDay(now) || this.phase(now) !== 'signup' || this.pushing) return;
    this.pushing = true;
    this.pushAt = now;
    const me = this.me();
    const { lock } = ZombieArenaSystem.times(s.day);
    const real = Date.now();
    const done = (res) => {
      this.pushing = false;
      if (this.st.sig === s) {
        if (res?.ok) { s.ok = true; if (s.del) this.st.sig = null; } else if (!res?.net) {
          if (s.del) s.ok = true;
          else { this.st.sig = null; this.game.toast?.(`🏟️ 報名失敗：${res?.reason || '伺服器不接受'}`, 'warn'); }
        }
      } else this.push();
      this.game.bus?.emit('zarena:changed');
    };
    sh.update(ZARENA.kind, `d${s.day}`, (cur) => {
      if (now + (Date.now() - real) >= lock) return { fail: '報名已經截止' };
      const x = cur && typeof cur === 'object' ? cur : {};
      x.e = x.e || {};
      if (s.del) delete x.e[me];
      else x.e[me] = s.snap;
      if (new TextEncoder().encode(JSON.stringify(x)).length > 15500) return { fail: '今天的報名人數已滿' };
      return { data: x };
    }, { lat: null, lon: null }).then(done).catch(() => done({ ok: false, net: true }));
  }

  players(day) {
    const x = this.game.shared?.get(ZARENA.kind, `d${day}`);
    const { lock } = ZombieArenaSystem.times(day);
    const me = this.me();
    return Object.entries(x?.e || {}).filter(([, a]) => Array.isArray(a) && a.length >= 13 && ZSPECIES[a[2]] && ZRARITY[a[3]] && Number(a[10]) < lock).map(([pid, a]) => ({
      key: `p:${pid}`, zid: a[0], name: String(a[1]), sp: a[2], r: a[3], lv: int(a[4], 1, 99),
      s: Object.fromEntries(ZSTAT_KEYS.map((k, i) => [k, int(a[5 + i], 1, 300)])),
      own: String(a[9]), tac: int(a[11], 0, 3), spot: int(a[12], 0, ZARENA.spots - 1), npc: false, mine: pid === me,
    }));
  }

  /** 進場位置是否已經有別人（人數超過一場時會自動分場，可以重複） */
  spotTaken(day = twDay(Date.now())) {
    const n = Array(ZARENA.spots).fill(0);
    const ps = this.players(day).filter((p) => !p.mine);
    ps.forEach((p) => { n[p.spot] += 1; });
    const max = Math.floor(ps.length / ZARENA.spots) + 1;
    return n.map((v) => v >= max);
  }

  groups(day) {
    const ps = this.players(day);
    const sig = `${day}|${ps.map((p) => `${p.key}:${p.zid}:${p.lv}:${p.tac}:${p.spot}:${ZSTAT_KEYS.map((k) => p.s[k])}`).sort().join(',')}`;
    if (this.memo?.sig !== sig) this.memo = { sig, groups: arenaGroups(day, ps) };
    return this.memo.groups;
  }

  myGroup(day) {
    const k = this.key();
    return this.groups(day).findIndex((g) => g.list.some((e) => e.key === k));
  }

  // ---------- 指令 ----------

  rawOrders(day, g) { return this.game.shared?.get(ZARENA.kind, `o${day}g${g}`)?.o || {}; }

  /** 每隻每階段實際的指令 */
  orders(day, g) {
    const grp = this.groups(day)[g];
    if (!grp) return [];
    const raw = this.rawOrders(day, g);
    return grp.list.map((e, i) => (e.npc ? npcOrders(day, g, i) : fillOrders(Array.isArray(raw[e.key.slice(2)]) ? raw[e.key.slice(2)] : null, e.tac)));
  }

  /** 自己的指令（還沒送到伺服器的也算，給畫面顯示） */
  myOrders(day) {
    const g = this.myGroup(day);
    if (g < 0) return null;
    const e = this.groups(day)[g].list.find((x) => x.mine);
    const raw = [...(this.rawOrders(day, g)[this.me()] || [])];
    if (this.ord?.day === day) this.ord.o.forEach((v, p) => { if (Number.isInteger(v)) raw[p] = v; });
    return fillOrders(raw, e.tac);
  }

  /** 下一階段的指令：o＝hunt/roam/hold/supply；keep＝保留絕招 */
  order(o, keep = false, now = Date.now()) {
    const day = twDay(now);
    const p = this.nextOrder(now);
    const k = ZORDER_KEYS.indexOf(o);
    if (this.myGroup(day) < 0) return { ok: false, reason: '你沒有參加這場混戰' };
    if (p < 0 || k < 0) return { ok: false, reason: '現在不能下令' };
    if (this.ord?.day !== day) this.ord = { day, o: [], dirty: false };
    this.ord.o[p] = k + (keep ? 4 : 0);
    this.ord.dirty = true;
    this.pushOrders(now);
    return { ok: true, msg: `第 ${p + 1} 階段：${ZORDERS[o].icon} ${ZORDERS[o].name}${keep ? '（保留絕招）' : ''}` };
  }

  pushOrders(now = Date.now()) {
    const od = this.ord;
    const sh = this.game.shared;
    if (!od?.dirty || this.ordBusy || !sh || od.day !== twDay(now)) return;
    const g = this.myGroup(od.day);
    if (g < 0) return;
    this.ordBusy = true;
    this.ordAt = now;
    od.dirty = false;
    const me = this.me();
    const real = Date.now();
    const done = (res) => {
      this.ordBusy = false;
      if (!res?.ok) od.dirty = true;
      else if (od.dirty) this.pushOrders(now + (Date.now() - real));
      this.game.bus?.emit('zarena:changed');
    };
    sh.update(ZARENA.kind, `o${od.day}g${g}`, (cur) => {
      const x = cur && typeof cur === 'object' ? cur : {};
      x.o = x.o || {};
      const at = now + (Date.now() - real);
      const old = Array.isArray(x.o[me]) ? x.o[me] : [];
      // 已經鎖定的階段不能再改（多給 3 秒傳送時間）
      x.o[me] = Array.from({ length: ZARENA.phases }, (_, p) => (at < ZombieArenaSystem.orderLock(od.day, p) + 3000 && Number.isInteger(od.o[p]) ? od.o[p] : old[p] ?? null));
      return { data: x };
    }, { lat: null, lon: null }).then(done).catch(() => done({ ok: false }));
  }

  // ---------- 戰鬥 ----------

  /** 這場的完整過程（名單或指令改變時重算） */
  result(day, g) {
    const grp = this.groups(day)[g];
    if (!grp) return null;
    const ord = this.orders(day, g);
    const sig = `${this.memo.sig}|${JSON.stringify(ord)}`;
    const id = `${day}:${g}`;
    if (this.fights.get(id)?.sig !== sig) {
      if (this.fights.size > 6) this.fights.clear();
      this.fights.set(id, { sig, res: fight(grp.list, ord, `ar:${day}:${g}`) });
    }
    return this.fights.get(id).res;
  }

  /** 重播資料（放進戰報，不依賴共用物件；重新模擬得到畫面） */
  replayData(day, g) {
    const grp = this.groups(day)[g];
    if (!grp) return null;
    return { v: ZARENA.ver, day, g, list: grp.list.map((e) => [e.name, e.sp, e.r, e.lv, ZSTAT_KEYS.map((k) => e.s[k]), e.own, e.spot, e.npc ? 1 : 0, e.mine ? 1 : 0]), ord: this.orders(day, g).map((o) => o.join('')) };
  }

  static canReplay(d) { return d?.v === ZARENA.ver && Array.isArray(d.list); }

  static fromReplay(d) {
    if (!ZombieArenaSystem.canReplay(d)) return null;
    const list = d.list.map(([name, sp, r, lv, s, own, spot, npc, mine]) => ({ name, sp, r, lv, s: Object.fromEntries(ZSTAT_KEYS.map((k, i) => [k, s[i]])), own, spot, npc: !!npc, mine: !!mine }));
    const ord = d.ord.map((x) => [...x].map(Number));
    return { day: d.day, g: d.g, list, ord, res: fight(list, ord, `ar:${d.day}:${d.g}`) };
  }

  // ---------- 結算 ----------

  /** 結束後完整同步過一次，才拿得到所有人的指令 */
  synced(day) {
    const sh = this.game.shared;
    if (!sh || sh.backend || !this.game.world?.provider?.objPut) return true;
    return (sh.listedAt?.[ZARENA.kind] || 0) >= ZombieArenaSystem.times(day).end;
  }

  settle(now = Date.now()) {
    const s = this.st.sig;
    if (!s || s.del || this.st.done.includes(s.day)) return null;
    const t = ZombieArenaSystem.times(s.day);
    if (now < t.end) return null;
    const late = now >= t.end + 2 * DAY;
    if (!late && (!this.synced(s.day) || (s.ok && this.myGroup(s.day) < 0))) {
      if (this.game.shared && now - (this.refetchAt || 0) > 60000) { this.refetchAt = now; this.game.shared.fullAt = 0; }
      return null;
    }
    return this.settleDay(s, now);
  }

  settleDay(s, now) {
    const g = this.game;
    const { day } = s;
    this.st.done = [...this.st.done, day].slice(-10);
    this.st.sig = null;
    const mg = this.myGroup(day);
    const events = [];
    const gained = {};
    let ar = null;
    let rank = 0;
    if (mg < 0) events.push('⚠️ 報名沒有成功送到伺服器，這場沒有參賽');
    else {
      const grp = this.groups(day)[mg];
      const res = this.result(day, mg);
      const i = grp.list.findIndex((e) => e.mine);
      const e = grp.list[i];
      rank = res.rank[i];
      const rw = zArenaReward(rank);
      const top = grp.list[res.rank.indexOf(1)];
      events.push(`🏟️ ${e.name} 在 ${ZARENA.size} 隻混戰中拿到第 ${rank} 名（積分 ${res.pts[i]}）`);
      events.push(`🧟 存活第 ${res.surv[i]} 名・💀 咬倒 ${res.ko[i]} 隻・🗡️ 傷害 ${res.dmg[i].toLocaleString()}${res.sup[i] ? `・📦 補給 ×${res.sup[i]}` : ''}`);
      if (rank > 1) events.push(`👑 冠軍：${top.name}（${top.npc ? 'NPC' : top.own}）`);
      const meat = g.zpen?.addMeat(rw.meat) || 0;
      if (meat) events.push(`🍖 腐肉 ×${meat}`);
      if (rw.tissue && g.zpen?.tissue(rw.tissue)) events.push(`🧠 變異組織 ×${rw.tissue}`);
      if (rw.tokens) { g.casino?.addTokens(rw.tokens); events.push(`🎟️ 兌換幣 +${fmtTok(rw.tokens)}`); }
      const z = g.zpen?.get(e.zid);
      if (z) {
        z.arena = (z.arena || 0) + 1;
        if (rank === 1) z.arenaWins = (z.arenaWins || 0) + 1;
        g.zpen.gainXp(z, rw.xp);
        events.push(`⭐ ${e.name} 經驗 +${rw.xp}`);
        z.rest = Math.max(z.rest || 0, ZombieArenaSystem.times(day + ZARENA.restDays).end);
        events.push(`💤 休息 ${ZARENA.restDays} 天後才能再出賽`);
      }
      ar = this.replayData(day, mg);
    }
    const report = {
      id: uid('rp'), poiName: `🏟️ 屍鬥大競技場・${ZombieArenaSystem.dateText(day)}`, poiType: 'residential', at: now,
      events, resources: gained, items: [], blueprints: [], kills: 0, xp: 0, success: true, members: [], ar,
    };
    // 重播資料只保留最近 5 場，避免存檔變大
    let keep = 4;
    (g.state.reports || []).forEach((r) => { if (r?.ar) { if (keep > 0) keep -= 1; else delete r.ar; } });
    g.state.reports = trimReports([report, ...(g.state.reports || [])]);
    g.bus.emit('expedition:done', [report]);
    const line = rank ? `🏟️ 屍鬥大競技場：第 ${rank} 名` : '🏟️ 屍鬥大競技場：沒有參賽';
    g.log(line, 'success');
    g.toast?.(line, rank ? 'success' : 'warn');
    return report;
  }

  update(now = Date.now()) {
    const s = this.st.sig;
    if (s && !s.ok && now - (this.pushAt || 0) >= 30000) this.push(now);
    if (this.ord?.dirty && now - (this.ordAt || 0) >= 3000) this.pushOrders(now);
    this.syncLive(now);
    if (now - (this.settleAt || 0) > 5000) { this.settleAt = now; this.settle(now); }
  }

  /** 參賽或觀戰時：截止、每階段指令鎖定、結束後各同步一次（平常照一般同步頻率） */
  syncLive(now) {
    const sh = this.game.shared;
    const day = twDay(now);
    const t = ZombieArenaSystem.times(day);
    if (!sh?.online || sh.backend || now < t.lock || now > t.end + 60000 || !(this.watching > 0 || this.st.sig)) return;
    const marks = [t.lock + 4000, ...Array.from({ length: ZARENA.phases }, (_, p) => ZombieArenaSystem.orderLock(day, p) + 6000), t.end + 2000];
    const k = marks.filter((m) => now >= m).length;
    const id = `${day}:${k}`;
    if (!k || this.liveSync === id) return;
    this.liveSync = id;
    if (k === 1) sh.fullAt = 0;
    sh.poll().then(() => this.game.bus?.emit('zarena:changed')).catch(() => { this.liveSync = ''; });
  }
}

export const ultOf = (sp) => ZULTS[sp] || ZULTS.walker;
