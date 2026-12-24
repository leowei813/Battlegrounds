import { uniqueName } from '../config/names.js';
import {
  ZPEN, ZSTAT_KEYS, ZSTATS, ZAPT, ZAPT_KEYS, ZAPT_ODDS, ZRARITY, ZRARITY_KEYS, ZRARITY_ODDS, ZSPECIES, ZSPECIES_KEYS,
  ZNAMES, ZITEMS, TISSUE, ZRACE, zXpToNext, zRarityName, zTrainCap,
} from '../config/zombiePen.js';
import { RAIDERS } from '../config/enemies.js';
import { canAfford, missing, payCost } from './costUtils.js';
import { RESOURCES } from '../config/constants.js';
import { SUPPLIES } from '../config/supplies.js';
import { chance, pick, uid, weightedPick } from '../utils/math.js';

const DAY = 86400000;
const nameOf = (k) => RESOURCES[k]?.name || SUPPLIES[k]?.name || (k === 'coins' ? '金錢' : k);
const twDay = (now) => Math.floor((now + 8 * 3600000) / DAY);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * v19.4：殭屍圈養欄（第一版：捕捉與培養）。
 * 存檔 state.zpen = {
 *   list:    [{ id, sp, r, name, lv, xp, xpTot, apt{spd,sta,bur,fer}, bias(變異體才有), tr{...}, born, life, pres, anti, serum, train }],
 *   pending: [{ ...同上, at, where }],
 *   items:   { cage, tissue, anti, serum },
 *   cores:   { common, uncommon, ... },
 *   fed:     { day, [id]: { meat, tissue } },
 *   meatAcc, sel
 * }
 */
export class ZombiePenSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.zpen || typeof s.zpen !== 'object') s.zpen = {};
    const z = s.zpen;
    if (!Array.isArray(z.list)) z.list = [];
    if (!Array.isArray(z.pending)) z.pending = [];
    if (!z.items || typeof z.items !== 'object') z.items = {};
    Object.keys(ZITEMS).forEach((k) => { z.items[k] = Math.max(0, Math.floor(z.items[k] || 0)); });
    if (!z.cores || typeof z.cores !== 'object') z.cores = {};
    if (!z.fed || typeof z.fed !== 'object') z.fed = {};
    return z;
  }

  get list() {
    return this.st.list.filter((z) => ZSPECIES[z.sp] && ZRARITY[z.r]);
  }

  /** 第一次改成自訂順序時，沿用原本看到的排列（品級高、等級高在前） */
  initOrder() {
    if (this.st.ordered) return;
    const rank = Object.keys(ZRARITY);
    this.st.list.sort((a, b) => rank.indexOf(b.r) - rank.indexOf(a.r) || b.lv - a.lv);
    this.st.ordered = true;
  }

  /** 把一隻移到另一隻的前面或後面 */
  move(id, targetId, after = false) {
    const list = this.st.list;
    const from = list.findIndex((z) => z.id === id);
    if (from < 0 || id === targetId || !list.some((z) => z.id === targetId)) return false;
    const [z] = list.splice(from, 1);
    list.splice(list.findIndex((x) => x.id === targetId) + (after ? 1 : 0), 0, z);
    return true;
  }

  get(id) {
    return this.list.find((z) => z.id === id) || null;
  }

  // ---------- 圈養欄 ----------

  level() {
    return this.game.shelter?.maxLevel?.('zombiePen') || 0;
  }

  cap() {
    return ZPEN.cap(this.level());
  }

  room() {
    return Math.max(0, this.cap() - this.list.length);
  }

  item(k) {
    return this.st.items[k] || 0;
  }

  addItem(k, n) {
    if (!ZITEMS[k] || !(n > 0)) return;
    this.st.items[k] = this.item(k) + Math.floor(n);
  }

  // ---------- 能力 ----------

  species(z) {
    return ZSPECIES[z?.sp] || ZSPECIES.walker;
  }

  bias(z, k) {
    return (z.bias || this.species(z).bias || {})[k] ?? 1;
  }

  /** 等級帶來的成長比例（Lv1 0 → 滿級 1） */
  prog(z) {
    return clamp01(((z.lv || 1) - 1) / (ZPEN.maxLevel - 1));
  }

  /** 目前能力：品級上限 × 種類偏好 ×（30% 起始 + 70% 成長 × 素質）＋ 訓練 */
  stat(z, k) {
    const cap = ZRARITY[z.r]?.cap || 60;
    return Math.round(cap * this.bias(z, k) * (0.3 + 0.7 * this.prog(z) * (ZAPT[z.apt?.[k]] || 0.6)) + (z.tr?.[k] || 0));
  }

  /** 能力上限（滿級＋訓練滿） */
  statMax(z, k) {
    const cap = ZRARITY[z.r]?.cap || 60;
    return Math.round(cap * this.bias(z, k) * (0.3 + 0.7 * (ZAPT[z.apt?.[k]] || 0.6)) + ZPEN.trainMax);
  }

  power(z) {
    return ZSTAT_KEYS.reduce((s, k) => s + this.stat(z, k), 0);
  }

  name(z) {
    return `${zRarityName(z.r)} ${this.species(z).name}「${z.name}」`;
  }

  serumMax(z) {
    return ZPEN.serumMax + (z.r === 'legendary' ? 1 : 0);
  }

  /** 腐化度（0～1） */
  decay(z, now = Date.now()) {
    return clamp01((now - (z.born || now) - (z.pres || 0)) / Math.max(DAY, z.life || ZPEN.lifeDays[0] * DAY));
  }

  daysLeft(z, now = Date.now()) {
    return Math.max(0, ((z.born || now) + (z.pres || 0) + (z.life || 0) - now) / DAY);
  }

  /** 正在訓練或陪練（不能做其他事） */
  busy(z, now = Date.now()) {
    if (z.train && now < z.train.until) return z.train;
    return null;
  }

  // ---------- 取得 ----------

  /** 隨機一隻殭屍（依地點種類與區域） */
  make(zone = 'normal', poiType = '', now = Date.now(), { night = false } = {}) {
    const w = {};
    ZSPECIES_KEYS.forEach((k) => {
      const sp = ZSPECIES[k];
      const here = sp.pois.includes(poiType);
      if (sp.nightOnly) w[k] = here && night ? 3 : 0;
      else if (sp.only) w[k] = here ? 1 : 0;
      else w[k] = k === 'walker' ? 2 : here ? 3 : 0.4;
    });
    const sp = weightedPick(w) || 'walker';
    const r = weightedPick(ZRARITY_ODDS[zone] || ZRARITY_ODDS.normal) || 'common';
    const apt = Object.fromEntries(ZSTAT_KEYS.map((k) => [k, weightedPick(ZAPT_ODDS) || 'C']));
    const z = {
      id: uid('zb'), sp, r, name: uniqueName(ZNAMES, [...(this.st.list || []), ...(this.st.pending || [])].map((x) => x.name)), lv: 1, xp: 0, xpTot: 0, apt,
      tr: Object.fromEntries(ZSTAT_KEYS.map((k) => [k, 0])), born: now,
      life: Math.round((ZPEN.lifeDays[0] + Math.random() * (ZPEN.lifeDays[1] - ZPEN.lifeDays[0])) * DAY),
      pres: 0, anti: 0, serum: 0, train: null,
    };
    if (sp === 'mutant') {
      const keys = [...ZSTAT_KEYS].sort(() => Math.random() - 0.5);
      z.bias = { [keys[0]]: 1.15, [keys[1]]: 1.15, [keys[2]]: 0.85, [keys[3]]: 0.9 };
    }
    return z;
  }

  /** 探索搜完一個地點：帶著捕捉籠就有機會抓到殭屍 */
  rollCapture(poi, zone, report, rnd = chance, now = Date.now(), members = []) {
    const g = this.game;
    if (!g.shelter?.hasShelter?.() || this.level() < 1) return null;
    // v19.5：隊伍裡要有人身上帶著捕捉籠
    const holder = (members || []).find((m) => m && m.cage > 0);
    if (!holder) return null;
    if (!rnd(ZPEN.capture[zone] ?? ZPEN.capture.normal)) return null;
    const night = ['night', 'midnight'].includes(g.time?.phaseId?.(now));
    const z = this.make(zone, poi?.type || '', now, { night });
    // v19.5：低於留存品級的直接放生，不消耗捕捉籠
    if (!this.keeps(z)) {
      report?.events?.push(`🪤 遇到一隻${this.name(z)}，低於留存品級，直接放生`);
      return null;
    }
    holder.cage -= 1;
    const p = { ...z, at: now, where: poi?.name || '', by: holder.name };
    const st = this.st;
    st.pending.push(p);
    while (st.pending.length > ZPEN.pendingMax) st.pending.shift();
    const nm = this.name(p);
    report?.events?.push(`🪤 ${holder.name}用捕捉籠抓到一隻${nm}（到殭屍圈養欄決定是否收容）`);
    g.log(`🪤 ${poi?.name ? `在「${poi.name}」` : ''}抓到${nm}（到殭屍圈養欄決定是否收容）`, 'success');
    g.toast?.(`🪤 抓到殭屍：${nm}`, 'success');
    return p;
  }

  /** v19.5：捕捉留存的最低品級（預設全部留下） */
  keepMin() {
    const k = this.st.keepMin;
    return ZRARITY_KEYS.includes(k) ? k : ZRARITY_KEYS[0];
  }

  setKeepMin(k) {
    if (!ZRARITY_KEYS.includes(k)) return { ok: false, reason: '沒有這個品級' };
    this.st.keepMin = k;
    return { ok: true };
  }

  keeps(z) {
    return ZRARITY_KEYS.indexOf(z?.r) >= ZRARITY_KEYS.indexOf(this.keepMin());
  }

  /** 待收容名單（過期的自動放生） */
  pending(now = Date.now()) {
    const st = this.st;
    const before = st.pending.length;
    st.pending = st.pending.filter((p) => now - (p.at || 0) < ZPEN.pendingMs && ZSPECIES[p.sp] && ZRARITY[p.r]);
    if (st.pending.length < before) this.game.log(`🧟 ${before - st.pending.length} 隻抓到的殭屍等太久，掙脫籠子跑掉了`, 'info');
    return st.pending;
  }

  accept(id, now = Date.now()) {
    const p = this.pending(now).find((x) => x.id === id);
    if (!p) return { ok: false, reason: '這隻殭屍已經跑掉了' };
    if (this.level() < 1) return { ok: false, reason: '需要先建造🧟殭屍圈養欄' };
    if (this.room() < 1) return { ok: false, reason: `圈養欄已滿（${this.list.length}/${this.cap()}），升級圈養欄或先放生一隻` };
    const st = this.st;
    st.pending = st.pending.filter((x) => x.id !== id);
    const { at, where, ...z } = p;
    z.born = now;
    st.list.push(z);
    st.sel = z.id;
    this.game.log(`🧟 收容了${this.name(z)}`, 'success');
    return { ok: true, msg: `收容了${this.name(z)}` };
  }

  dismiss(id) {
    const st = this.st;
    const p = st.pending.find((x) => x.id === id);
    if (!p) return { ok: false, reason: '這隻殭屍已經跑掉了' };
    st.pending = st.pending.filter((x) => x.id !== id);
    return { ok: true, msg: `放生了${this.name(p)}` };
  }

  /** v19.17：上鎖保護（不會被吞噬、不能放生） */
  toggleLock(id) {
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    z.locked = !z.locked;
    return { ok: true, msg: z.locked ? `🔒 已鎖定${this.name(z)}：不會被吞噬、不能放生` : `🔓 已解除${this.name(z)}的鎖定` };
  }

  release(id) {
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if (z.locked) return { ok: false, reason: '已鎖定的殭屍不能放生，請先解除鎖定' };
    if (this.busy(z)) return { ok: false, reason: '訓練中，不能放生' };
    if (this.raceLock(z)) return { ok: false, reason: this.raceLock(z) };
    this.remove(z.id);
    this.game.log(`🧟 放生了${this.name(z)}`, 'info');
    return { ok: true, msg: `放生了${this.name(z)}` };
  }

  remove(id) {
    const st = this.st;
    st.list = st.list.filter((z) => z.id !== id);
    st.list.forEach((z) => { if (z.train?.partner === id) z.train.partner = null; });
    if (st.sel === id) st.sel = st.list[0]?.id || null;
  }

  // ---------- 經驗 ----------

  gainXp(z, amount) {
    if (!z || !(amount > 0)) return 0;
    const n = Math.round(amount);
    z.xpTot = (z.xpTot || 0) + n;
    if (z.lv >= ZPEN.maxLevel) return 0;
    z.xp = (z.xp || 0) + n;
    let ups = 0;
    while (z.lv < ZPEN.maxLevel && z.xp >= zXpToNext(z.lv)) {
      z.xp -= zXpToNext(z.lv);
      z.lv += 1;
      ups += 1;
    }
    if (z.lv >= ZPEN.maxLevel) z.xp = 0;
    if (ups) this.game.log(`🧟 ${this.name(z)} 升到 Lv${z.lv}`, 'success');
    return ups;
  }

  // ---------- 餵食 ----------

  fedToday(z, now = Date.now()) {
    const f = this.st.fed;
    const d = twDay(now);
    if (f.day !== d) { this.st.fed = { day: d }; return { meat: 0, tissue: 0 }; }
    return f[z.id] || { meat: 0, tissue: 0 };
  }

  feedLeft(z, kind = 'meat', now = Date.now()) {
    const f = this.fedToday(z, now);
    return kind === 'tissue' ? Math.max(0, ZPEN.tissueDaily - (f.tissue || 0)) : Math.max(0, ZPEN.feedDaily - (f.meat || 0));
  }

  feed(id, kind = 'meat', qty = 1, now = Date.now()) {
    const g = this.game;
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if (this.raceLock(z)) return { ok: false, reason: this.raceLock(z) };
    if (z.lv >= ZPEN.maxLevel) return { ok: false, reason: '已經滿級了' };
    const left = this.feedLeft(z, kind, now);
    const have = kind === 'tissue' ? this.item('tissue') : Math.floor(g.state.resources.meat || 0);
    const n = Math.min(Math.floor(qty), left, have);
    if (left <= 0) return { ok: false, reason: kind === 'tissue' ? `今天已經吃了 ${ZPEN.tissueDaily} 個變異組織` : `今天已經吃了 ${ZPEN.feedDaily} 塊腐肉` };
    if (n <= 0) return { ok: false, reason: kind === 'tissue' ? '沒有🧠變異組織' : '沒有🍖腐肉' };
    if (kind === 'tissue') this.st.items.tissue -= n;
    else g.state.resources.meat -= n;
    const f = this.fedToday(z, now);
    this.st.fed[z.id] = { ...f, [kind]: (f[kind] || 0) + n };
    const xp = n * (kind === 'tissue' ? ZPEN.tissueXp : ZPEN.meatXp);
    this.gainXp(z, xp);
    return { ok: true, msg: `${z.name} 吃了${kind === 'tissue' ? '🧠變異組織' : '🍖腐肉'} ×${n}，經驗 +${xp}` };
  }

  // ---------- 加工、製作、購買 ----------

  process(times = 1) {
    const g = this.game;
    if (this.level() < 1) return { ok: false, reason: '需要先建造🧟殭屍圈養欄' };
    const P = ZPEN.process;
    const n = Math.max(1, Math.floor(times));
    const cost = { food: P.food * n, coarse: P.coarse * n };
    if (!canAfford(g.state, cost)) return { ok: false, reason: `材料不足：${this.missText(cost)}` };
    payCost(g.state, cost);
    g.grant({ meat: P.meat * n }, true);
    return { ok: true, msg: `加工出 🍖腐肉 ×${P.meat * n}` };
  }

  recipe(k) {
    if (k === 'cage') return { ...ZPEN.cageCost };
    if (k === 'anti') return { ...ZPEN.antiCost };
    if (k === 'serum') { const { tissue, ...rest } = ZPEN.serumCost; return rest; }
    return null;
  }

  missText(cost) {
    const m = missing(this.game.state, cost);
    return Object.entries(m).map(([k, v]) => `${nameOf(k)} ${Math.ceil(v)}`).join('、') || '—';
  }

  canCraft(k, n = 1) {
    const cost = this.recipe(k);
    if (!cost) return false;
    const mul = Object.fromEntries(Object.entries(cost).map(([a, v]) => [a, v * n]));
    if (k === 'serum' && this.item('tissue') < ZPEN.serumCost.tissue * n) return false;
    return canAfford(this.game.state, mul);
  }

  craft(k, n = 1) {
    const g = this.game;
    const cost = this.recipe(k);
    if (!cost) return { ok: false, reason: '沒有這個配方' };
    const cnt = Math.max(1, Math.floor(n));
    const mul = Object.fromEntries(Object.entries(cost).map(([a, v]) => [a, v * cnt]));
    if (k === 'serum' && this.item('tissue') < ZPEN.serumCost.tissue * cnt) return { ok: false, reason: `🧠變異組織不足（需要 ${ZPEN.serumCost.tissue * cnt}）` };
    if (!canAfford(g.state, mul)) return { ok: false, reason: `材料不足：${this.missText(mul)}` };
    payCost(g.state, mul);
    if (k === 'serum') this.st.items.tissue -= ZPEN.serumCost.tissue * cnt;
    this.addItem(k, cnt);
    return { ok: true, msg: `製作了 ${ZITEMS[k].icon}${ZITEMS[k].name} ×${cnt}` };
  }

  /** 黑市買捕捉籠：價格＝材料在黑市的售價總和 */
  cagePrice() {
    const bm = this.game.blackMarket;
    return Math.round(Object.entries(ZPEN.cageCost).reduce((s, [k, v]) => s + v * (bm?.supplyPrice?.(k) || 1), 0));
  }

  /** v19.5：這位倖存者是否設定攜帶捕捉籠（預設攜帶） */
  carries(sv) {
    return sv?.cageOff !== true;
  }

  /** v19.5：在避難所時把身上的捕捉籠補到 1 個（從倉庫拿）；回傳是否有補 */
  refillCage(sv) {
    if (!sv || sv.status === 'dead' || !this.carries(sv) || sv.cage > 0 || this.level() < 1) return false;
    if (this.item('cage') < 1) return false;
    this.st.items.cage -= 1;
    sv.cage = 1;
    return true;
  }

  /** v19.5：設定攜帶或不攜帶；不攜帶時在避難所把身上的籠子放回倉庫 */
  setCarry(sv, on) {
    if (!sv) return { ok: false, reason: '找不到這位倖存者' };
    sv.cageOff = !on;
    const home = this.game.survivors?.atShelter?.(sv);
    if (!on && sv.cage > 0 && home) { this.addItem('cage', sv.cage); sv.cage = 0; }
    if (on && home) this.refillCage(sv);
    return { ok: true, msg: on ? `${sv.name} 會攜帶捕捉籠（出門時自動補充）` : `${sv.name} 不攜帶捕捉籠` };
  }

  /** v19.5：今天還能向黑市買幾個捕捉籠（台灣時間 00:00 重置） */
  cageBuyLeft(now = Date.now()) {
    const day = Math.floor((now + 8 * 3600000) / 86400000);
    const b = this.st.cageBuy;
    return Math.max(0, ZPEN.cageBuyDaily - (b?.day === day ? b.n : 0));
  }

  buyCage(n = 1, now = Date.now()) {
    const g = this.game;
    const cnt = Math.max(1, Math.floor(n));
    const left = this.cageBuyLeft(now);
    if (cnt > left) return { ok: false, reason: left ? `今天黑市只剩 ${left} 個捕捉籠` : `黑市的捕捉籠今天賣完了（每天 ${ZPEN.cageBuyDaily} 個，00:00 補貨）` };
    const day = Math.floor((now + 8 * 3600000) / 86400000);
    const price = this.cagePrice() * cnt;
    if ((g.state.player.coins || 0) < price) return { ok: false, reason: `金錢不足（需要 💰${price.toLocaleString()}）` };
    g.state.player.coins -= price;
    this.addItem('cage', cnt);
    this.st.cageBuy = { day, n: ZPEN.cageBuyDaily - left + cnt };
    g.log(`🕶️ 向黑市買了 🪤捕捉籠 ×${cnt}（💰${price.toLocaleString()}）`, 'info');
    return { ok: true, msg: `買了 🪤捕捉籠 ×${cnt}` };
  }

  // ---------- 訓練、陪練 ----------

  /** v19.4：已報名殭屍競賽（到開賽結算前不能訓練、餵食、融合、用血清、治療、放生） */
  raceLock(z) {
    return z && this.game.zrace?.lockedId?.() === z.id ? '已報名殭屍競賽，開賽結算前不能這樣做' : '';
  }

  /** v19.17：某項能力還能再訓練多少（這個等級的上限扣掉已訓練的） */
  trainLeft(z, stat) {
    if (!z || !ZSTATS[stat]) return 0;
    return Math.max(0, Math.round((zTrainCap(z.lv) - (z.tr?.[stat] || 0)) * 10) / 10);
  }

  /** v19.17：這個時數會不會練超過上限（陪練 ×1.5 也算進去；最短的時數一律可以，避免剩一點點練不滿） */
  trainHourOk(z, stat, hours, withPartner = false) {
    const left = this.trainLeft(z, stat);
    if (left <= 0) return false;
    const h = +hours;
    if (h === ZPEN.trainHours[0]) return true;
    return h * ZPEN.trainPtPerHour * (withPartner ? ZPEN.spar.mainMul : 1) <= left + 1e-9;
  }

  canTrain(z, now = Date.now()) {
    if (!z) return '找不到這隻殭屍';
    if (this.raceLock(z)) return '已報名殭屍競賽';
    if (this.busy(z, now)) return '正在訓練中';
    if (this.partnerOf(z.id, now)) return '正在陪練中';
    return '';
  }

  partnerOf(id, now = Date.now()) {
    return this.list.find((x) => x.train && now < x.train.until && x.train.partner === id) || null;
  }

  train(id, stat, hours, partnerId = null, now = Date.now()) {
    const g = this.game;
    const z = this.get(id);
    const why = this.canTrain(z, now);
    if (why) return { ok: false, reason: why };
    if (!ZSTATS[stat]) return { ok: false, reason: '請選擇要訓練的能力' };
    const h = ZPEN.trainHours.includes(+hours) ? +hours : 1;
    const cap = zTrainCap(z.lv);
    if ((z.tr?.[stat] || 0) >= cap) return { ok: false, reason: `${ZSTATS[stat].name}的訓練已經到 Lv${z.lv} 的上限（+${cap}）${cap < ZPEN.trainMax ? '，升級後可以再訓練' : ''}` };
    let partner = null;
    if (partnerId) {
      partner = this.get(partnerId);
      if (!partner || partner.id === z.id) return { ok: false, reason: '請選擇另一隻殭屍陪練' };
      const pw = this.canTrain(partner, now);
      if (pw) return { ok: false, reason: `陪練的殭屍${pw}` };
    }
    if (!this.trainHourOk(z, stat, h, !!partner)) return { ok: false, reason: `${ZSTATS[stat].name}只剩 +${this.trainLeft(z, stat)} 就滿了，${h} 小時會練超過，請選短一點` };
    const meat = ZPEN.trainMeatPerHour * h;
    if ((g.state.resources.meat || 0) < meat) return { ok: false, reason: `🍖腐肉不足（需要 ${meat}）` };
    g.state.resources.meat -= meat;
    z.train = { stat, hours: h, start: now, until: now + h * 3600000, partner: partner?.id || null };
    return { ok: true, msg: `${z.name} 開始訓練${ZSTATS[stat].name} ${h} 小時${partner ? `（${partner.name} 陪練）` : ''}` };
  }

  finishTrain(z) {
    const t = z.train;
    if (!t) return;
    const partner = t.partner ? this.get(t.partner) : null;
    const mul = partner ? ZPEN.spar.mainMul : 1;
    const pt = ZPEN.trainPtPerHour * t.hours * mul;
    z.tr = z.tr || {};
    const cur = z.tr[t.stat] || 0;
    z.tr[t.stat] = Math.max(cur, Math.min(zTrainCap(z.lv), Math.round((cur + pt) * 10) / 10));
    const xp = ZPEN.trainXpPerHour * t.hours * mul;
    this.gainXp(z, xp);
    if (partner) this.gainXp(partner, ZPEN.trainXpPerHour * t.hours * ZPEN.spar.partnerXp);
    z.train = null;
    this.game.log(`🏋️ ${this.name(z)} 完成${ZSTATS[t.stat].name}訓練：${ZSTATS[t.stat].name} +${pt}、經驗 +${xp}${partner ? `（${partner.name} 陪練）` : ''}`, 'success');
  }

  // ---------- v19.4 競賽：休息、受傷、治療 ----------

  restDays(z, now = Date.now()) {
    return z?.rest > now ? Math.ceil((z.rest - now) / DAY) : 0;
  }

  injDays(z, now = Date.now()) {
    return z?.inj > now ? Math.ceil((z.inj - now) / DAY) : 0;
  }

  /** 治療受傷：止痛藥 ×3 立即痊癒 */
  heal(id, now = Date.now()) {
    const g = this.game;
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if (!this.injDays(z, now)) return { ok: false, reason: '沒有受傷' };
    if (this.raceLock(z)) return { ok: false, reason: this.raceLock(z) };
    if (!canAfford(g.state, ZRACE.healCost)) return { ok: false, reason: `不足：${this.missText(ZRACE.healCost)}` };
    payCost(g.state, ZRACE.healCost);
    z.inj = 0;
    return { ok: true, msg: `${z.name} 的傷治好了` };
  }

  // ---------- 融合、血清、防腐劑 ----------

  fuse(mainId, otherId, rnd = chance) {
    const z = this.get(mainId);
    const o = this.get(otherId);
    if (!z || !o || z.id === o.id) return { ok: false, reason: '請選擇另一隻殭屍' };
    if (this.busy(z) || this.partnerOf(z.id)) return { ok: false, reason: '主殭屍正在訓練中' };
    if (this.raceLock(z) || this.raceLock(o)) return { ok: false, reason: '已報名殭屍競賽的殭屍，開賽結算前不能融合' };
    if (this.busy(o) || this.partnerOf(o.id)) return { ok: false, reason: '被吞噬的殭屍正在訓練中' };
    if (o.locked) return { ok: false, reason: '已鎖定的殭屍不能被吞噬，請先解除鎖定' };
    const xp = Math.round((o.xpTot || 0) * ZPEN.fuseXpPct + ZPEN.fuseRarityXp * (ZRARITY_KEYS.indexOf(o.r) + 1));
    const better = ZSTAT_KEYS.filter((k) => ZAPT_KEYS.indexOf(o.apt?.[k]) > ZAPT_KEYS.indexOf(z.apt?.[k]));
    let inherited = null;
    // v19.6：每隻一輩子最多繼承 ZPEN.inheritMax 次素質，用完後融合只拿經驗
    if ((z.inh || 0) < ZPEN.inheritMax && better.length && rnd(z.sp === o.sp ? ZPEN.inherit.same : ZPEN.inherit.other)) {
      const k = pick(better);
      z.apt[k] = o.apt[k];
      z.inh = (z.inh || 0) + 1;
      inherited = k;
    }
    this.remove(o.id);
    this.gainXp(z, xp);
    const msg = `${z.name} 吞噬了${this.name(o)}：經驗 +${xp.toLocaleString()}${inherited ? `，繼承了${ZSTATS[inherited].name}素質 ${z.apt[inherited]}` : ''}`;
    this.game.log(`🧬 ${msg}`, 'success');
    return { ok: true, msg, inherited };
  }

  fuseCore(mainId, r) {
    const z = this.get(mainId);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if (this.raceLock(z)) return { ok: false, reason: this.raceLock(z) };
    if (!((this.st.cores[r] || 0) > 0)) return { ok: false, reason: '沒有這種殭屍核心' };
    this.st.cores[r] -= 1;
    const xp = ZPEN.coreXp[r] || 1000;
    this.gainXp(z, xp);
    return { ok: true, msg: `${z.name} 吞噬了${zRarityName(r)}殭屍核心，經驗 +${xp.toLocaleString()}` };
  }

  useSerum(id, stat) {
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if (this.raceLock(z)) return { ok: false, reason: this.raceLock(z) };
    if (!ZSTATS[stat]) return { ok: false, reason: '請選擇要提升的能力' };
    if ((z.serum || 0) >= this.serumMax(z)) return { ok: false, reason: `已經用了 ${this.serumMax(z)} 劑，不能再用` };
    const i = ZAPT_KEYS.indexOf(z.apt?.[stat]);
    if (i >= ZAPT_KEYS.length - 1) return { ok: false, reason: `${ZSTATS[stat].name}素質已經是 S` };
    if (this.item('serum') < 1) return { ok: false, reason: '沒有💉突變血清' };
    this.st.items.serum -= 1;
    z.apt[stat] = ZAPT_KEYS[Math.max(0, i) + 1];
    z.serum = (z.serum || 0) + 1;
    return { ok: true, msg: `${z.name} 的${ZSTATS[stat].name}素質提升為 ${z.apt[stat]}（血清 ${z.serum}/${this.serumMax(z)}）` };
  }

  useAnti(id) {
    const z = this.get(id);
    if (!z) return { ok: false, reason: '找不到這隻殭屍' };
    if ((z.anti || 0) >= ZPEN.antiMax) return { ok: false, reason: `已經用了 ${ZPEN.antiMax} 劑防腐劑` };
    if (this.item('anti') < 1) return { ok: false, reason: '沒有🧴防腐劑' };
    this.st.items.anti -= 1;
    z.anti = (z.anti || 0) + 1;
    z.pres = (z.pres || 0) + ZPEN.antiDays * DAY;
    return { ok: true, msg: `${z.name} 用了防腐劑，壽命延長 ${ZPEN.antiDays} 天（${z.anti}/${ZPEN.antiMax}）` };
  }

  // ---------- 腐肉、變異組織來源 ----------

  addMeat(n) {
    if (!(n > 0)) return 0;
    const st = this.st;
    st.meatAcc = (st.meatAcc || 0) + n;
    const whole = Math.floor(st.meatAcc + 1e-9);
    if (whole < 1) return 0;
    st.meatAcc -= whole;
    this.game.grant({ meat: whole });
    return whole;
  }

  /** 戰鬥打倒的殭屍（不含掠奪者等人類） */
  meatFromKills(kills = []) {
    const n = kills.filter((k) => k?.enemyId && !RAIDERS[k.enemyId]).length;
    return this.addMeat(n * ZPEN.meatPerKill);
  }

  meatFromSiege(n, offline = false) {
    return this.addMeat(n * (offline ? ZPEN.meatPerOfflineKill : ZPEN.meatPerSiegeKill));
  }

  tissue(n, why = '') {
    const c = Math.floor(n);
    if (c < 1) return 0;
    this.addItem('tissue', c);
    if (why) this.game.log(`🧠 ${why}：獲得變異組織 ×${c}`, 'loot');
    return c;
  }

  tissueAirdrop(zone) {
    return this.tissue(TISSUE.airdrop[zone] || 0, '搶到空投');
  }

  // ---------- 每幀 ----------

  update(now = Date.now()) {
    const st = this.st;
    if (!st.list.length && !st.pending.length) return;
    st.list.forEach((z) => { if (z.train && now >= z.train.until) this.finishTrain(z); });
    const dead = st.list.filter((z) => ZSPECIES[z.sp] && this.decay(z, now) >= 1 && !this.busy(z, now));
    dead.forEach((z) => {
      this.remove(z.id);
      st.cores[z.r] = (st.cores[z.r] || 0) + 1;
      this.game.log(`💀 ${this.name(z)} 腐化殆盡，自然死亡，留下${zRarityName(z.r)}殭屍核心`, 'warn');
      this.game.toast?.(`💀 ${z.name} 腐化殆盡，留下殭屍核心`, 'warn');
    });
    if (st.pending.length) this.pending(now);
  }
}
