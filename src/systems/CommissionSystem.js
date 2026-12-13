import {
  CM, CM_FACTIONS, CM_FACTION_KEYS, CM_TYPES, CM_STAR, CM_BONUS, CM_GOODS, CM_REP, TIER_VALUE,
} from '../config/commissions.js';
import { AIRDROP_ZONE, AIRDROP_GUARD_MIX } from '../config/airdrops.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { SUPPLIES, SUPPLY_KEYS } from '../config/supplies.js';
import { RARITY_ORDER, ITEM_TYPES } from '../config/equipment.js';
import { zoneAt, ZONES } from '../config/zones.js';
import { EXCHANGE } from './BlackMarketSystem.js';
import { BROADCAST, bcCmAdd, bcRepMul } from '../config/broadcast.js';
import { pickTierSupply } from './WorldBossSystem.js';
import { canAfford, payCost, amountOf } from './costUtils.js';
import { QuestSystem } from './QuestSystem.js';
import { weekIndex } from './weekTheme.js';
import {
  chance, weightedPick, uid, haversine, pick, fmtQty,
} from '../utils/math.js';

const TZ = 8 * 3600000;
/** 台灣時間的日期（YYYY-MM-DD） */
export const twDay = (t) => new Date(t + TZ).toISOString().slice(0, 10);
const zoneName = (id) => ZONES.find((z) => z.id === id)?.name || '';

const NAMES = { coins: '💰' };
/** 物品清單文字：「🌀 彈簧 ×24、💰 800」 */
export function cmItemsText(obj) {
  return Object.entries(obj || {}).filter(([, v]) => v > 0)
    .map(([k, v]) => (NAMES[k] ? `${NAMES[k]} ${Math.round(v).toLocaleString()}` : `${SUPPLIES[k]?.icon || ''} ${SUPPLIES[k]?.name || k} ×${fmtQty(v)}`)).join('、');
}

/**
 * v18.1：NPC 委託。
 * 存檔 state.cm = { day, offers: [委託], rerolls, rep: { 聚落: 聲望 }, special: { 聚落: 週次 } }
 * 委託：{ id, fac, type, star, day, state: open/active/done/claimed, expAt, give, target, scout, hunt, reward, special }
 */
export class CommissionSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.cm || typeof s.cm !== 'object') s.cm = {};
    const c = s.cm;
    c.offers = Array.isArray(c.offers) ? c.offers : [];
    c.rep = c.rep || {};
    c.special = c.special || {};
    c.rerolls = c.rerolls || 0;
    return c;
  }

  // ---------- 聲望 ----------

  repOf(fac) {
    return Math.max(0, Number(this.st.rep[fac]) || 0);
  }

  /** 聲望等級（1～5） */
  repLevel(fac) {
    const r = this.repOf(fac);
    let lv = 1;
    CM_REP.need.forEach((n, i) => { if (r >= n) lv = i + 1; });
    return lv;
  }

  repMul(fac) {
    return CM_REP.mul[this.repLevel(fac) - 1] || 1;
  }

  /** 下一級門檻（滿級為 null） */
  repNext(fac) {
    return CM_REP.need[this.repLevel(fac)] ?? null;
  }

  // ---------- 產生委託 ----------

  /** 依區域分好的建築（玩家地圖上的一般建築，不在 NPC 封鎖範圍內） */
  poisIn(zone) {
    const g = this.game;
    return (g.state.map.pois || []).filter((p) => POI_TYPES[p.type] && !p.npc && zoneAt(p.lat, p.lon).id === zone && !g.npcs?.blockerOf?.(p));
  }

  /** 目的地：該區域離避難所最近的 30 棟中隨機一棟 */
  pickTarget(zone) {
    const sh = this.game.shelter.primary();
    let list = this.poisIn(zone);
    if (!list.length) return null;
    if (sh) list = list.map((p) => ({ p, d: haversine(sh.lat, sh.lon, p.lat, p.lon) })).sort((a, b) => a.d - b.d).slice(0, 30).map((x) => x.p);
    const p = pick(list);
    return {
      poiId: p.id, name: p.name, lat: p.lat, lon: p.lon, zone,
    };
  }

  /** 多的材料（同階內稀缺度最低的幾種之一） */
  static surplus(tier) {
    const v = EXCHANGE.value;
    const keys = SUPPLY_KEYS.filter((k) => ['part', 'fabric'].includes(SUPPLIES[k].cat) && SUPPLIES[k].tier === tier && v[k] != null)
      .sort((a, b) => v[a] - v[b] || a.localeCompare(b));
    return pick(keys.slice(0, 3));
  }

  /** 材料的價值點數 */
  static valueOf(key) {
    const s = SUPPLIES[key];
    if (!s || !['part', 'fabric'].includes(s.cat)) return 0;
    return EXCHANGE.value[key] ?? TIER_VALUE[s.tier] ?? 0;
  }

  /** 酬勞（依聲望倍率） */
  makeReward(fac, star, special = false) {
    const S = CM_STAR[star];
    const mul = this.repMul(fac);
    const mats = {};
    const half = (S.value * mul) / 2;
    S.tiers.forEach((tier) => {
      const k = pickTierSupply(chance(0.65) ? 'part' : 'fabric', tier) || pickTierSupply('part', tier);
      if (k) mats[k] = (mats[k] || 0) + Math.max(1, Math.round(half / TIER_VALUE[tier]));
    });
    const F = CM_FACTIONS[fac];
    if (F.bonus === 'med') Object.entries(CM_BONUS.med[star]).forEach(([k, v]) => { mats[k] = (mats[k] || 0) + v; });
    if (F.bonus === 'ammo') Object.entries(CM_BONUS.ammo[star]).forEach(([k, v]) => { mats[k] = (mats[k] || 0) + v; });
    const coins = Math.round((S.coins * mul * (F.bonus === 'coins' ? CM_BONUS.coinsMul : 1)) / 10) * 10;
    return {
      mats, coins, rep: S.rep, goal: S.goal, bp: chance(S.bp) ? 1 : 0, gearFloor: special ? CM_REP.specialFloor : null,
    };
  }

  /** 產生一個委託 */
  make(fac, now = Date.now(), { special = false, avoid = null } = {}) {
    const F = CM_FACTIONS[fac];
    const lv = this.repLevel(fac);
    let star = special ? 3 : lv >= CM_REP.star3 ? weightedPick({ 1: 30, 2: 40, 3: 30 }) : weightedPick({ 1: 50, 2: 50 });
    star = Number(star);
    const types = { ...F.types };
    if (avoid && Object.keys(types).length > 1) delete types[avoid];
    let type = weightedPick(types);
    if (type === 'hunt' && star === 1) type = 'clear';
    const S = CM_STAR[star];
    const c = {
      id: uid('cm'), fac, type, star, day: twDay(now), state: 'open', special: !!special, at: now,
    };
    if (type === 'collect') {
      const key = CommissionSystem.surplus(S.give);
      const qty = Math.max(1, Math.round(S.value / CM.giveRate / Math.max(0.5, CommissionSystem.valueOf(key))));
      c.give = { [key]: qty };
    }
    if (type === 'deliver') {
      c.give = fac === 'med' ? { ...CM_GOODS[star] } : (() => {
        const key = CommissionSystem.surplus(S.give);
        return { [key]: Math.max(1, Math.round(S.value / 2 / Math.max(0.5, CommissionSystem.valueOf(key)))) };
      })();
    }
    if (type === 'deliver' || type === 'clear') {
      c.target = this.pickTarget(S.zone[type]) || this.pickTarget('normal') || this.pickTarget('safe');
      if (!c.target) return this.make(fac, now, { special, avoid: type });
    }
    if (type === 'scout') {
      const zone = S.zone.scout;
      const list = this.poisIn(zone);
      const types2 = [...new Set(list.map((p) => p.type))].sort();
      if (!types2.length) return this.make(fac, now, { special, avoid: type });
      c.scout = { zone, poiType: pick(types2), n: CM.scoutN, done: 0 };
    }
    if (type === 'hunt') c.hunt = { n: S.hunt };
    c.reward = this.makeReward(fac, star, special);
    return c;
  }

  /** 換日：刷新委託（進行中、已完成未領的保留） */
  ensure(now = Date.now()) {
    const st = this.st;
    const day = twDay(now);
    // 過期的進行中委託
    st.offers.forEach((c) => {
      if (c.state === 'active' && c.expAt && now >= c.expAt && !this.myTeam(c)) c.state = 'expired';
    });
    if (st.day === day) return false;
    if (!this.game.shelter?.hasShelter?.()) return false;
    st.day = day;
    st.rerolls = 0;
    st.offers = st.offers.filter((c) => c.state === 'active' || c.state === 'done');
    // v19.10：前一天保留下來（進行中、未領取）的一般委託算進今天的數量
    const need = this.dailyCount() - st.offers.filter((c) => !c.special).length;
    // 3 個聚落各 1 個；v18.4：廣播塔每天多的委託（隨機聚落）
    const facs = [...CM_FACTION_KEYS];
    while (facs.length < this.dailyCount()) facs.push(pick(CM_FACTION_KEYS));
    facs.slice(0, Math.max(0, need)).forEach((fac) => st.offers.push(this.make(fac, now)));
    // 聲望 5 級：每週 1 個特別委託
    const w = weekIndex(now);
    CM_FACTION_KEYS.forEach((fac) => {
      if (this.repLevel(fac) >= CM_REP.special && st.special[fac] !== w) {
        st.special[fac] = w;
        st.offers.push(this.make(fac, now, { special: true }));
      }
    });
    this.game.bus?.emit?.('cm:changed');
    return true;
  }

  // ---------- v18.4：廣播塔加成 ----------

  bcLevel() {
    return this.game.shelter?.maxLevel?.('broadcast') || 0;
  }

  /** 每天的委託數 */
  dailyCount() {
    return CM.daily + bcCmAdd(this.bcLevel());
  }

  /** 每天免費換委託次數 */
  maxRerolls() {
    return CM.rerolls + (this.bcLevel() >= BROADCAST.reroll ? 1 : 0);
  }

  /** 同時進行的委託上限 */
  maxActive() {
    return CM.active + (this.bcLevel() >= BROADCAST.active ? 1 : 0);
  }

  get(id) {
    return this.st.offers.find((c) => c.id === id) || null;
  }

  list() {
    return this.st.offers.filter((c) => c.state !== 'expired' && c.state !== 'claimed');
  }

  /** v19.10：一般委託（含已領取、已過期）每天最多 dailyCount 個，多出來的未接受委託移除 */
  trimExtra() {
    const st = this.st;
    let extra = st.offers.filter((c) => !c.special).length - this.dailyCount();
    if (extra <= 0) return false;
    for (let i = st.offers.length - 1; i >= 0 && extra > 0; i -= 1) {
      const c = st.offers[i];
      if (!c.special && c.state === 'open') { st.offers.splice(i, 1); extra -= 1; }
    }
    return true;
  }

  activeCount() {
    return this.st.offers.filter((c) => c.state === 'active').length;
  }

  /** 可以領取的數量（任務頁的提示） */
  claimableCount() {
    return this.st.offers.filter((c) => c.state === 'done').length;
  }

  // ---------- 接受、交付、換一個 ----------

  accept(id, now = Date.now()) {
    const c = this.get(id);
    if (!c || c.state !== 'open') return { ok: false, reason: '委託已經不在了' };
    if (c.type === 'collect') return { ok: false, reason: '收集交付直接交出材料就完成' };
    if (this.activeCount() >= this.maxActive()) return { ok: false, reason: `同時最多進行 ${this.maxActive()} 個委託` };
    c.state = 'active';
    c.expAt = now + CM.expireMs;
    if (c.type === 'hunt') c.hunt.base = Number(this.game.state.stats.npcHunts) || 0;
    if (c.type === 'scout') c.scout.done = 0;
    this.game.bus?.emit?.('cm:changed');
    return { ok: true, msg: `📻 已接受委託：${CM_TYPES[c.type].name}` };
  }

  /** 收集交付：交出材料 */
  deliver(id) {
    const c = this.get(id);
    if (!c || c.type !== 'collect' || c.state !== 'open') return { ok: false, reason: '委託已經不在了' };
    if (!canAfford(this.game.state, c.give)) return { ok: false, reason: `材料不足（需要 ${cmItemsText(c.give)}）` };
    payCost(this.game.state, c.give);
    c.state = 'done';
    this.game.bus?.emit?.('cm:changed');
    return this.claim(id);
  }

  /** 每天免費換一個還沒接受的委託（同一個聚落） */
  reroll(id, now = Date.now()) {
    const c = this.get(id);
    if (!c || c.state !== 'open' || c.special) return { ok: false, reason: '只能換還沒接受的一般委託' };
    if (this.st.rerolls >= this.maxRerolls()) return { ok: false, reason: '今天的免費換委託次數已經用完' };
    const n = this.make(c.fac, now, { avoid: c.type });
    this.st.offers = this.st.offers.map((x) => (x.id === id ? n : x));
    this.st.rerolls += 1;
    this.trimExtra();
    this.game.bus?.emit?.('cm:changed');
    return { ok: true, msg: `🔄 換成新的委託：${CM_TYPES[n.type].name}` };
  }

  // ---------- 進度 ----------

  /** 進度 { cur, max } */
  progress(c) {
    if (c.type === 'scout') return { cur: Math.min(c.scout.n, c.scout.done || 0), max: c.scout.n };
    if (c.type === 'hunt') return { cur: Math.min(c.hunt.n, Math.max(0, (Number(this.game.state.stats.npcHunts) || 0) - (c.hunt.base || 0))), max: c.hunt.n };
    return { cur: c.state === 'done' ? 1 : 0, max: 1 };
  }

  complete(c, msg) {
    if (c.state !== 'active') return;
    c.state = 'done';
    this.game.log(`📻 委託完成：${CM_FACTIONS[c.fac].icon}${CM_FACTIONS[c.fac].name}「${CM_TYPES[c.type].name}」${msg ? `（${msg}）` : ''}，到任務頁領取酬勞`, 'success');
    this.game.toast?.(`📻 委託完成：${CM_TYPES[c.type].name}`, 'success');
    this.game.bus?.emit?.('cm:changed');
  }

  /** 探索完成一棟建築（偵察委託） */
  onExplore(poi, at = Date.now()) {
    if (!poi) return;
    const z = zoneAt(poi.lat, poi.lon).id;
    this.st.offers.forEach((c) => {
      if (c.state !== 'active' || c.type !== 'scout' || (c.expAt && at > c.expAt)) return;
      if (c.scout.zone !== z || c.scout.poiType !== poi.type) return;
      c.scout.done = (c.scout.done || 0) + 1;
      if (c.scout.done >= c.scout.n) this.complete(c);
    });
  }

  /** 獵殺掠奪者：統計達到就完成 */
  checkHunts() {
    this.st.offers.forEach((c) => {
      if (c.state === 'active' && c.type === 'hunt') {
        const p = this.progress(c);
        if (p.cur >= p.max) this.complete(c);
      }
    });
  }

  // ---------- 運送、清剿的隊伍 ----------

  /** 目的地當成地點：id = cm:委託編號 */
  asPoi(id) {
    const m = String(id || '').match(/^cm:(.+)$/);
    if (!m) return null;
    const c = this.get(m[1]);
    if (!c?.target) return null;
    const T = CM_TYPES[c.type];
    return {
      id, name: `${T.icon} 委託：${c.target.name}`, lat: c.target.lat, lon: c.target.lon, type: 'military', icon: T.icon, cm: true,
    };
  }

  myTeam(c) {
    return this.game.state.expeditions.find((x) => x.kind === 'cm' && x.cm?.id === c.id && !x.cm.done && !x.recalled) || null;
  }

  /** 清剿的守衛（同區空投守衛 × k） */
  guards(c) {
    const Z = AIRDROP_ZONE[c.target.zone] || AIRDROP_ZONE.danger;
    const G = Z.guard;
    const k = CM_STAR[c.star].k;
    return Array.from({ length: G.n }, (_, i) => this.game.combat.createEnemy(AIRDROP_GUARD_MIX[i % AIRDROP_GUARD_MIX.length], G.lv, false, { hp: G.mul * k, atk: G.mul * k }));
  }

  canGo(c, now = Date.now()) {
    if (!c || c.state !== 'active') return { ok: false, reason: '請先接受委託' };
    if (!['deliver', 'clear'].includes(c.type)) return { ok: false, reason: '這個委託不需要派隊前往' };
    if (c.expAt && now >= c.expAt) return { ok: false, reason: '委託已經過期' };
    if (this.myTeam(c)) return { ok: false, reason: '已經有隊伍前往了' };
    if (c.type === 'deliver' && !canAfford(this.game.state, c.give)) return { ok: false, reason: `貨物不足（需要 ${cmItemsText(c.give)}）` };
    return { ok: true };
  }

  /** 派隊前往（運送：出發時交出貨物；沒抵達就退回） */
  start(id, memberIds, opts = {}, now = Date.now()) {
    const g = this.game;
    const c = this.get(id);
    const ok = this.canGo(c, now);
    if (!ok.ok) return ok;
    // 運送：先交出貨物（避免隊員出發時帶走藥品後不夠），出發失敗就退回
    const goods = c.type === 'deliver' ? { ...c.give } : null;
    if (goods) payCost(g.state, goods);
    const r = g.exploration.start(`cm:${c.id}`, memberIds, 0, false, now, { ...opts, kind: 'cm' });
    if (!r.ok) { if (goods) g.grant(goods, true); return r; }
    r.exp.cm = { id: c.id, type: c.type, ...(goods ? { goods } : {}) };
    return r;
  }

  /** 召回（還沒抵達）：退回貨物 */
  refund(exp) {
    const m = exp?.cm;
    if (!m || m.done) return;
    m.done = true;
    if (m.goods) { this.game.grant(m.goods, true); m.events = ['↩️ 沒有送達，貨物帶回避難所']; }
  }

  check(now = Date.now()) {
    this.game.state.expeditions.forEach((exp) => {
      if (exp.kind !== 'cm' || !exp.cm || exp.cm.done || exp.recalled || exp.defeated) return;
      const at = exp.startAt + (exp.travelMs || 0);
      if (now >= at) this.arrive(exp, at);
    });
  }

  arrive(exp, at) {
    const g = this.game;
    const m = exp.cm;
    m.done = true;
    const c = this.get(m.id);
    if (!c || c.state !== 'active') {
      m.events = ['🏳️ 抵達時委託已經結束'];
      if (m.goods) { exp.carried = { gained: m.goods, items: [], blueprints: [] }; m.events.push('貨物帶回避難所'); }
      return;
    }
    if (c.type === 'deliver') {
      m.ok = true;
      m.events = [`📦 把 ${cmItemsText(m.goods)} 送到「${c.target.name}」`];
      this.complete(c, '貨物送達');
      return;
    }
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter((x) => x && !x.severe);
    const r = g.combat.within(exp, () => {
      const res = g.combat.simulate(members, this.guards(c), { title: '⚔️ 委託：清剿' });
      g.combat.applyOutcome(members, res, at);
      return res;
    });
    exp.travelKills = (exp.travelKills || 0) + r.kills.length;
    exp.travelXp = (exp.travelXp || 0) + r.xp;
    if (!r.victory) { m.events = ['💀 沒能打贏屍群，隊伍撤退（委託期限內可以再派隊）']; return; }
    m.ok = true;
    m.events = [`⚔️ 擊退屍群（擊殺 ${r.kills.length}）`];
    this.complete(c, '屍群已清除');
  }

  /** 回到避難所的報告 */
  report(exp) {
    const g = this.game;
    const m = exp.cm || {};
    if (!m.done && !exp.recalled) this.arrive(exp, exp.startAt + (exp.travelMs || 0));
    const c = this.get(m.id);
    const T = CM_TYPES[m.type] || { icon: '📻', name: '委託' };
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter(Boolean);
    const events = [...(exp.travelEvents || []), ...(m.events || [])];
    const gained = { ...(exp.carried?.gained || {}) };
    const note = exp.carried ? g.exploration.bringCarried(exp, 1, members) : '';
    return {
      id: uid('rp'), poiName: `📻 委託：${T.name}${c?.target ? `（${c.target.name}）` : ''}`, poiType: 'military', at: exp.endAt,
      events: [...events, ...(note ? [note] : [])], resources: note ? gained : {}, items: [], blueprints: [],
      kills: exp.travelKills || 0, xp: exp.travelXp || 0, success: !!m.ok, members: members.map((x) => x.name),
    };
  }

  // ---------- 領取 ----------

  claim(id) {
    const g = this.game;
    const c = this.get(id);
    if (!c || c.state !== 'done') return { ok: false, reason: '委託還沒完成' };
    c.state = 'claimed';
    const R = c.reward;
    const got = g.grant({ ...R.mats, coins: R.coins }, true);
    const items = [];
    const bps = [];
    const level = (g.survivors.leader()?.level || 1) + 2;
    if (R.bp) { const bp = g.equipment.makeBlueprint(level); g.state.inventory.blueprints.push(bp); bps.push(bp); }
    if (R.gearFloor) {
      const it = g.equipment.generate({ level, type: pick(Object.keys(ITEM_TYPES)), rarity: RARITY_ORDER.indexOf(R.gearFloor) >= 0 ? R.gearFloor : 'rare' });
      if (g.equipment.addItem(it, '特別委託')) items.push(it);
    }
    // v18.4：廣播塔 Lv11 委託聲望加成
    const rep = Math.round(R.rep * bcRepMul(this.bcLevel()));
    this.st.rep[c.fac] = this.repOf(c.fac) + rep;
    g.state.stats.commissions = (g.state.stats.commissions || 0) + 1;
    g.pets?.rollBonus('commission', c.target?.zone || c.scout?.zone || 'normal', 'NPC 委託'); // v18.6
    g.goal?.add?.(R.goal);
    const F = CM_FACTIONS[c.fac];
    const lines = QuestSystem.chestLines(got, items, bps);
    g.log(`📻 ${F.icon}${F.name}的委託酬勞：${lines.join('、')}・聲望 +${rep}`, 'loot');
    g.bus?.emit?.('cm:changed');
    return { ok: true, msg: `📻 領取委託酬勞（聲望 +${rep}、全服目標 💠+${R.goal}）`, lines };
  }

  // ---------- 文字 ----------

  /** 任務內容 */
  text(c) {
    if (c.type === 'collect') return `交出 ${cmItemsText(c.give)}（倉庫 ${Object.keys(c.give).map((k) => fmtQty(amountOf(this.game.state, k))).join('／')}）`;
    if (c.type === 'deliver') return `把 ${cmItemsText(c.give)} 送到${zoneName(c.target.zone)}「${c.target.name}」（路上可能遇到伏擊）`;
    if (c.type === 'clear') return `擊退${zoneName(c.target.zone)}「${c.target.name}」附近的屍群（建議戰力 ${Math.round(CM_STAR[c.star].power / 10000)} 萬）`;
    if (c.type === 'scout') return `探索${zoneName(c.scout.zone)}的${POI_TYPES[c.scout.poiType]?.name || '建築'} ${c.scout.n} 次`;
    if (c.type === 'hunt') return `攔截 NPC 勢力的隊伍、擊退來襲的掠奪隊或消滅 NPC 據點 ${c.hunt.n} 次`;
    return '';
  }

  rewardText(c) {
    const R = c.reward;
    return [cmItemsText({ ...R.mats, coins: R.coins }), R.bp ? '📜 設計圖' : '', R.gearFloor ? '🎁 精良以上裝備' : '', `聲望 +${R.rep}`, `💠 +${R.goal}`].filter(Boolean).join('、');
  }

  update(now = Date.now()) {
    if (now - (this.tickAt || 0) < 5000) return;
    this.tickAt = now;
    this.ensure(now);
    this.checkHunts();
  }
}
