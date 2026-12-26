import {
  MAP_EVENT, MAP_EVENT_TYPES, MAP_EVENT_KEYS, MAP_EVENT_GUARD, NEST, MIGRATE, CARAVAN, MAP_EVENT_REWARD,
} from '../config/mapEvents.js';
import { TISSUE } from '../config/zombiePen.js';
import { AIRDROP_ZONE, AIRDROP_AMOUNT, AIRDROP_GUARD_MIX } from '../config/airdrops.js';
import { RARITY_ORDER } from '../config/equipment.js';
import { xpToNext } from '../config/survivors.js';
import { zoneAt } from '../config/zones.js';
import { inWorld } from '../config/world.js';
import { seeded } from '../multiplayer/worldGrid.js';
import { generateWorldPois } from '../map/WorldGen.js';
import { AirdropSystem } from './AirdropSystem.js';
import { pickTierSupply, boxMats, fmtWan } from './WorldBossSystem.js';
import { trimReports } from './reportList.js';
import {
  chance, randInt, randFloat, weightedPick, uid, haversine,
} from '../utils/math.js';

const RARITY_MIN = (r, floor) => (RARITY_ORDER.indexOf(r) < RARITY_ORDER.indexOf(floor) ? floor : r);

/**
 * v17.7：地圖限時事件（求救訊號、流浪商隊、變異巢穴、墜機殘骸、屍群遷徙）。
 * 共用資料（種類 mev）：求救訊號與墜機殘骸 { by, at }（先到先得）；變異巢穴 { hp, h: { 玩家: [名稱, 傷害, 次數] }, k 打掉時間 }
 * 存檔 state.mev：{ used: 已參加的事件（商隊、遷徙）, tries: 巢穴出擊次數, nestSv: 參加巢穴的倖存者, claimed: 已領的巢穴獎勵, seen: 已提示的事件 }
 */
export class MapEventSystem {
  /** v19.2：巢穴維持到打掉為止的起始時間（測試可改） */
  static persistFrom = NEST.persistFrom;

  constructor(game) {
    this.game = game;
    this.cache = new Map();
    game.shared?.watch(MAP_EVENT.kind, 5);
  }

  get st() {
    const s = this.game.state;
    s.mev = s.mev || {};
    const m = s.mev;
    m.used = m.used || [];
    m.tries = m.tries || {};
    m.nestSv = m.nestSv || {};
    m.claimed = m.claimed || [];
    m.nestQ = m.nestQ || []; // v19.4：寫入失敗、待重試的巢穴傷害
    m.nestHit = m.nestHit || {}; // v19.4：自己有造成傷害、還沒結算的巢穴（巢穴 id → 攻擊時間）
    m.seen = m.seen || [];
    return m;
  }

  // ---------- 排程與地點 ----------

  static slotOf(t) {
    return Math.floor(t / MAP_EVENT.slotMs);
  }

  /** 依區域分好的建築（固定世界地圖） */
  zonePois() {
    if (this.zp) return this.zp;
    const pois = AirdropSystem.worldPois || (AirdropSystem.worldPois = generateWorldPois());
    const by = {};
    pois.forEach((p) => { const z = zoneAt(p.lat, p.lon).id; if (MAP_EVENT.zones[z]) (by[z] = by[z] || []).push(p); });
    Object.values(by).forEach((l) => l.sort((a, b) => String(a.id).localeCompare(String(b.id))));
    this.zp = by;
    return by;
  }

  /** 某一輪的事件（決定性） */
  slotEvents(slot) {
    if (this.cache.has(slot)) return this.cache.get(slot);
    const by = this.zonePois();
    const out = seeded(`mev:${slot}`, () => {
      const n = randInt(MAP_EVENT.count[0], MAP_EVENT.count[1]);
      const types = [...MAP_EVENT_KEYS];
      const list = [];
      for (let i = 0; i < n && types.length; i += 1) {
        const type = types.splice(randInt(0, types.length - 1), 1)[0];
        const w = Object.fromEntries(Object.entries(MAP_EVENT.zones).filter(([z]) => by[z]?.length));
        const zone = weightedPick(w);
        const p = by[zone][randInt(0, by[zone].length - 1)];
        const start = slot * MAP_EVENT.slotMs + Math.floor(randFloat(0, MAP_EVENT.slotMs - MAP_EVENT.lastMs) / 60000) * 60000;
        const e = {
          id: `mev_${slot}_${i}`, type, slot, start, end: start + MAP_EVENT.lastMs, lat: p.lat, lon: p.lon, zone, place: p.name,
        };
        if (type === 'migrate') {
          // 路線：往隨機方向約 3 公里（出界就換方向）
          let end = null;
          for (let k = 0; k < 8 && !end; k += 1) {
            const a = randFloat(0, Math.PI * 2);
            const dLat = (MIGRATE.lengthM / 111320) * Math.sin(a);
            const dLon = (MIGRATE.lengthM / (111320 * Math.cos((p.lat * Math.PI) / 180))) * Math.cos(a);
            if (inWorld(p.lat + dLat, p.lon + dLon)) end = { lat: p.lat + dLat, lon: p.lon + dLon };
          }
          e.path = [{ lat: p.lat, lon: p.lon }, end || { lat: p.lat, lon: p.lon }];
        }
        list.push(e);
      }
      return list;
    });
    if (this.cache.size > 120) this.cache.clear();
    this.cache.set(slot, out);
    return out;
  }

  /** 進行中的事件（前一輪與這一輪；v19.2：加上還沒打掉的巢穴） */
  list(now = Date.now()) {
    const s = MapEventSystem.slotOf(now);
    const out = [...this.slotEvents(s - 1), ...this.slotEvents(s)].filter((e) => now >= e.start && (now < e.end || this.persists(e)) && this.status(e, now).state === 'active');
    const alive = this.nestChain(now).alive;
    if (alive && !out.includes(alive) && this.status(alive, now).state === 'active') out.unshift(alive);
    return out;
  }

  /** 本週一 00:00（台灣時間）的輪次 */
  static weekSlot(now) {
    const shift = (3 * 24 + 8) * 3600000; // 1970/1/1 是週四；台灣 UTC+8
    const week = 7 * 24 * 3600000;
    return MapEventSystem.slotOf(Math.floor((now + shift) / week) * week - shift);
  }

  /** 巢穴剩餘耐久的顯示文字：沒滿血就不會顯示 100% */
  static pctText(pct) {
    const p = Number(pct ?? 1);
    if (p >= 1) return '100%';
    return `${Math.max(0, Math.min(99.9, Math.ceil(p * 1000) / 10))}%`;
  }

  /** v19.2：這個巢穴是否維持到被打掉為止 */
  persists(e) {
    return e?.type === 'nest' && e.slot >= MapEventSystem.slotOf(MapEventSystem.persistFrom);
  }

  /** v19.2：巢穴打掉的時間（還沒打掉＝null） */
  killedAt(e) {
    const rec = this.record(e);
    if (rec?.k) return rec.k;
    return rec && MapEventSystem.total(rec) >= (rec.hp || NEST.hp) ? 0 : null;
  }

  /**
   * v19.2：巢穴輪替：依時間順序，沒有存活巢穴時新巢穴才會出現；存活中再出現的巢穴不會出現（off）。
   * alive：目前存活（已出現、還沒打掉）的巢穴
   * v19.23.1：從本週一起算。以前從「往回 7 天」起算，起點每 2 小時往前移，
   * 移過舊巢穴後先後順序會改變，正在打的巢穴會被換成另一個全新的（傷害白費）。
   */
  nestChain(now = Date.now()) {
    const s = MapEventSystem.slotOf(now);
    const from = Math.max(MapEventSystem.slotOf(MapEventSystem.persistFrom), MapEventSystem.weekSlot(now));
    let alive = null;
    const off = new Set();
    for (let k = from; k <= s + 1; k += 1) {
      this.slotEvents(k).forEach((e) => {
        if (e.type !== 'nest') return;
        if (alive) {
          const kAt = this.killedAt(alive);
          if (kAt != null && kAt <= e.start) alive = null;
        }
        if (alive) { off.add(e.id); return; }
        if (e.start <= now) alive = e;
      });
    }
    if (alive && this.killedAt(alive) != null) alive = null;
    return { alive, off, from };
  }

  /** v19.2：巢穴出擊次數的計次鍵（每輪重新計算） */
  triesKey(e, now = Date.now()) {
    return this.persists(e) ? `${e.id}@${MapEventSystem.slotOf(now)}` : e.id;
  }

  triesUsed(e, now = Date.now()) {
    return this.st.tries[this.triesKey(e, now)] || 0;
  }

  /** v18.4：廣播塔 Lv5 起，即將出現的事件（提早 15 分鐘看到） */
  upcoming(now = Date.now()) {
    const early = this.game.airdrop?.earlyMs?.() || 0;
    if (!early) return [];
    const s = MapEventSystem.slotOf(now);
    const off = this.nestChain(now).off;
    return [...this.slotEvents(s), ...this.slotEvents(s + 1)].filter((e) => e.start > now && e.start - now <= early && !off.has(e.id));
  }

  get(id) {
    const m = String(id || '').match(/^mev_(-?\d+)_(\d+)/);
    if (!m) return null;
    return this.slotEvents(Number(m[1])).find((e) => e.id === `mev_${m[1]}_${m[2]}`) || null;
  }

  record(e) {
    return e ? this.game.shared?.get(MAP_EVENT.kind, e.id) || null : null;
  }

  me() {
    return this.game.shared?.store().me || 'local';
  }

  /** 狀態：upcoming、active、taken（被搶走）、killed（巢穴打掉）、gone（結束） */
  status(e, now = Date.now()) {
    if (!e) return { state: 'gone' };
    const rec = this.record(e);
    if ((e.type === 'sos' || e.type === 'crash') && rec?.by) return { state: 'taken', by: rec.by, at: rec.at };
    if (e.type === 'nest') {
      const dealt = MapEventSystem.total(rec);
      const hp = rec?.hp || NEST.hp;
      if (rec?.k || dealt >= hp) return { state: 'killed', at: rec?.k || 0, hp, dealt, left: 0, pct: 0 };
      if (this.persists(e)) {
        const ch = this.nestChain(now);
        if (ch.off.has(e.id) || e.slot < ch.from) return { state: 'gone', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp };
        if (now < e.start) return { state: 'upcoming', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp };
        return { state: 'active', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp, players: Object.keys(rec?.h || {}).length, burst: now >= e.start + MAP_EVENT.lastMs };
      }
      if (now < e.start) return { state: 'upcoming', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp };
      if (now >= e.end) return { state: 'gone', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp, burst: true };
      return { state: 'active', hp, dealt, left: hp - dealt, pct: 1 - dealt / hp, players: Object.keys(rec?.h || {}).length };
    }
    if (now < e.start) return { state: 'upcoming' };
    if (now >= e.end) return { state: 'gone' };
    return { state: 'active' };
  }

  static total(rec) {
    return Object.values(rec?.h || {}).reduce((s, x) => s + (Number(x?.[1]) || 0), 0);
  }

  /** 巢穴排行 */
  ranking(e) {
    const rec = this.record(e);
    return Object.entries(rec?.h || {}).map(([p, x]) => ({ p, n: String(x?.[0] || '倖存者'), d: Number(x?.[1]) || 0 }))
      .sort((a, b) => b.d - a.d || a.p.localeCompare(b.p));
  }

  /** 屍群遷徙在 t 時的位置與進度 */
  migratePos(e, t = Date.now()) {
    const f = Math.min(1, Math.max(0, (t - e.start) / (e.end - e.start)));
    const [a, b] = e.path;
    return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, f };
  }

  guardDef(e, t = Date.now()) {
    const G = MAP_EVENT_GUARD;
    if (e.type === 'crash') return G.crash[e.zone] || G.crash.danger;
    const base = G.sos[e.zone] || G.sos.danger;
    if (e.type !== 'migrate') return base;
    const f = this.migratePos(e, t).f;
    const m = 1 + (G.migrateGrow - 1) * f;
    return { k: base.k * m, power: Math.round((base.power * m) / 10000) * 10000 };
  }

  /** 守衛（同空投守衛 × k） */
  guards(e, t = Date.now()) {
    const Z = AIRDROP_ZONE[e.zone] || AIRDROP_ZONE.danger;
    const G = Z.guard;
    const { k } = this.guardDef(e, t);
    return Array.from({ length: G.n }, (_, i) => this.game.combat.createEnemy(AIRDROP_GUARD_MIX[i % AIRDROP_GUARD_MIX.length], G.lv, false, { hp: G.mul * k, atk: G.mul * k }));
  }

  /** boxes 箱同區空投的物資（材料、金錢、稀有材料） */
  boxLoot(zone, boxes, seed) {
    const Z = AIRDROP_ZONE[zone] || AIRDROP_ZONE.danger;
    return seeded(`mevloot:${seed}`, () => {
      const mats = boxMats({ kinds: Z.kinds, tiers: Z.tiers, mul: Z.mul }, boxes);
      const coins = Math.round(((Z.coins[0] + Z.coins[1]) / 2) * boxes);
      const parts = Math.max(0, Math.round(((Z.parts[0] + Z.parts[1]) / 2) * boxes));
      return { ...mats, coins, ...(parts ? { parts } : {}) };
    });
  }

  // ---------- 目的地 ----------

  /** 事件當成目的地：id = mev:事件編號（屍群遷徙另外帶攔截點 @lat,lon） */
  asPoi(id) {
    const m = String(id || '').match(/^mev:(mev_-?\d+_\d+)(?:@(-?[\d.]+),(-?[\d.]+))?$/);
    if (!m) return null;
    const e = this.get(m[1]);
    if (!e) return null;
    const T = MAP_EVENT_TYPES[e.type];
    const lat = m[2] ? Number(m[2]) : e.lat;
    const lon = m[3] ? Number(m[3]) : e.lon;
    return {
      id, name: `${T.icon} ${T.name}`, lat, lon, type: 'military', icon: T.icon, mev: true,
    };
  }

  distanceTo(e) {
    const sh = this.game.shelter.primary();
    return sh ? Math.round(haversine(sh.lat, sh.lon, e.lat, e.lon)) : 0;
  }

  myTeam(e) {
    return this.game.state.expeditions.find((x) => x.kind === 'mev' && x.mev?.id === e.id && !x.mev.done && !x.recalled) || null;
  }

  /** 自己已經沒有次數（隊伍還在路上不算；巢穴每輪重新計算） */
  usedUp(e, now = Date.now()) {
    if (!e || this.myTeam(e)) return false;
    if (e.type === 'caravan' || e.type === 'migrate') return this.st.used.includes(e.id);
    return e.type === 'nest' && this.triesUsed(e, now) >= NEST.tries;
  }

  // ---------- 出發 ----------

  canGo(e, now = Date.now()) {
    if (e && this.status(e, now).state === 'upcoming') return { ok: false, reason: `事件還沒開始（${Math.max(1, Math.ceil((e.start - now) / 60000))} 分鐘後出現）` };
    if (!e || this.status(e, now).state !== 'active') return { ok: false, reason: '事件已經結束了' };
    if (!this.game.shelter.hasShelter()) return { ok: false, reason: '請先建立避難所' };
    if (this.myTeam(e)) return { ok: false, reason: '已經有隊伍前往這個事件' };
    if ((e.type === 'caravan' || e.type === 'migrate') && this.st.used.includes(e.id)) return { ok: false, reason: '這個事件每人只能參加一次' };
    if (e.type === 'nest' && this.triesUsed(e, now) >= NEST.tries) return { ok: false, reason: this.persists(e) ? `這 2 小時的 ${NEST.tries} 次出擊已經用完（${Math.max(1, Math.ceil(((MapEventSystem.slotOf(now) + 1) * MAP_EVENT.slotMs - now) / 60000))} 分鐘後恢復）` : `這個巢穴的 ${NEST.tries} 次出擊已經用完` };
    return { ok: true };
  }

  /**
   * 派隊前往事件。opts.buy：商隊要買的貨（編號）；屍群遷徙會自動算出攔截點。
   */
  start(id, memberIds, opts = {}, now = Date.now()) {
    const g = this.game;
    const e = this.get(id);
    const ok = this.canGo(e, now);
    if (!ok.ok) return ok;
    const { buy = [], ...rest } = opts;
    let target = `mev:${e.id}`;
    if (e.type === 'migrate') {
      // 攔截點：估算抵達時屍群的位置（反覆修正 3 次）
      const members = memberIds.map((x) => g.survivors.get(x)).filter(Boolean);
      const vehicles = (rest.vehicleIds || []).map((x) => g.vehicles.get(x)).filter(Boolean);
      let p = this.migratePos(e, now);
      for (let i = 0; i < 3; i += 1) {
        const plan = g.exploration.plan({ id: 'tmp', lat: p.lat, lon: p.lon, type: 'military' }, members, 0, now, vehicles);
        p = this.migratePos(e, now + plan.travelMs);
      }
      target = `mev:${e.id}@${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
    }
    let cost = 0;
    let goods = [];
    if (e.type === 'caravan') {
      const offers = this.offers(e);
      goods = offers.filter((o) => buy.includes(o.id));
      if (!goods.length) return { ok: false, reason: '請先選擇要買的貨' };
      cost = goods.reduce((s, o) => s + o.price, 0);
      if ((g.state.player.coins || 0) < cost) return { ok: false, reason: `金錢不足（需要 💰${cost.toLocaleString()}）` };
    }
    const r = g.exploration.start(target, memberIds, 0, false, now, { ...rest, kind: 'mev' });
    if (!r.ok) return r;
    const exp = r.exp;
    exp.mev = { id: e.id, type: e.type };
    if (e.type === 'nest') {
      exp.searchMs = NEST.fightSec * 1000;
      exp.endAt += exp.searchMs;
      const tk = this.triesKey(e, now);
      exp.mev.tk = tk;
      this.st.tries[tk] = (this.st.tries[tk] || 0) + 1;
      // 只保留最近的計次
      const keys = Object.keys(this.st.tries);
      if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((x) => delete this.st.tries[x]);
    }
    if (e.type === 'caravan') {
      g.state.player.coins -= cost;
      exp.mev.buy = goods.map((o) => ({ key: o.key, qty: o.qty, price: o.price }));
      exp.mev.paid = cost;
    }
    if (e.type === 'caravan' || e.type === 'migrate') this.st.used = [...this.st.used, e.id].slice(-60);
    return r;
  }

  /** 還沒抵達就召回：退回商隊貨款、巢穴出擊次數，以及商隊與屍群遷徙的參加資格（可以再派隊） */
  refund(exp) {
    const m = exp?.mev;
    if (!m || m.done) return;
    m.done = true;
    if (m.type === 'caravan' && m.paid) { this.game.state.player.coins += m.paid; m.events = ['↩️ 沒有抵達商隊，貨款全額退回']; }
    if (m.type === 'nest' && this.st.tries[m.tk || m.id] > 0) this.st.tries[m.tk || m.id] -= 1;
    if (m.type === 'caravan' || m.type === 'migrate') this.st.used = this.st.used.filter((x) => x !== m.id);
  }

  /** 商隊今天的貨（依事件固定） */
  offers(e) {
    const Z = AIRDROP_ZONE[e.zone] || AIRDROP_ZONE.danger;
    return seeded(`mevc:${e.id}`, () => Array.from({ length: CARAVAN.offers }, (_, i) => {
      const tier = randInt(CARAVAN.tiers[0], CARAVAN.tiers[1]);
      const key = pickTierSupply(chance(0.65) ? 'part' : 'fabric', tier) || pickTierSupply('part', tier);
      const qty = Math.max(1, Math.round((AIRDROP_AMOUNT[tier] * Z.mul * CARAVAN.boxes * Z.kinds) / CARAVAN.offers));
      const unit = this.game.blackMarket?.supplyPrice?.(key) || 10;
      return {
        id: `o${i}`, key, qty, full: Math.round(unit * qty), price: Math.max(1, Math.round(unit * qty * CARAVAN.priceMul)),
      };
    }));
  }

  // ---------- 抵達 ----------

  check(now = Date.now()) {
    this.game.state.expeditions.forEach((exp) => {
      if (exp.kind !== 'mev' || !exp.mev || exp.mev.done || exp.recalled || exp.defeated) return;
      const at = exp.startAt + (exp.travelMs || 0);
      if (now >= at) this.arrive(exp, at);
    });
  }

  /** v18.6：完成限時事件有小機率遇到流浪動物 */
  petBonus(e) {
    if (e) this.game.pets?.rollBonus('event', e.zone, MAP_EVENT_TYPES[e.type]?.name || '限時事件');
  }

  countGoal() {
    const s = this.game.state.stats;
    s.mapEvents = (s.mapEvents || 0) + 1;
  }

  arrive(exp, at) {
    const g = this.game;
    const m = exp.mev;
    m.done = true;
    const e = this.get(m.id);
    const T = MAP_EVENT_TYPES[m.type];
    const st = this.status(e, at);
    const miss = (why) => { m.events = [`🏳️ 抵達時${why}，撲空了。`]; };
    if (m.type === 'caravan') {
      if (!e || at >= e.end) { g.state.player.coins += m.paid || 0; m.events = ['🏳️ 抵達時商隊已經離開，貨款全額退回']; return; }
      const gained = {};
      (m.buy || []).forEach((o) => { gained[o.key] = (gained[o.key] || 0) + o.qty; });
      exp.carried = { gained, items: [], blueprints: [] };
      m.events = [`🚚 和商隊交易完成（💰${(m.paid || 0).toLocaleString()}），背著貨物返回避難所`];
      m.ok = true;
      this.countGoal();
      return;
    }
    if (!e || st.state !== 'active') {
      miss(st.state === 'taken' ? `已經被「${st.by}」搶先了` : st.state === 'killed' ? '巢穴已經被打掉了' : '事件已經結束');
      if (m.type === 'nest' && this.st.tries[m.tk || m.id] > 0) this.st.tries[m.tk || m.id] -= 1;
      return;
    }
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter((x) => x && !x.severe);
    if (m.type === 'nest') { this.nestFight(exp, e, members, at); return; }
    const r = g.combat.within(exp, () => {
      const res = g.combat.simulate(members, this.guards(e, at), { title: `${T.icon} ${T.name}` });
      g.combat.applyOutcome(members, res, at);
      return res;
    });
    exp.travelKills = (exp.travelKills || 0) + r.kills.length;
    exp.travelXp = (exp.travelXp || 0) + r.xp;
    if (!r.victory) { m.events = [`💀 沒能打贏${m.type === 'migrate' ? '遷徙的屍群' : '守衛殭屍'}，隊伍撤退`]; return; }
    if (m.type === 'migrate') {
      const f = this.migratePos(e, at).f;
      const boxes = MAP_EVENT_REWARD.migrateBoxes * (1 + (MAP_EVENT_GUARD.migrateGrow - 1) * f);
      exp.carried = { gained: this.boxLoot(e.zone, boxes, `${e.id}:${this.me()}`), items: [], blueprints: [] };
      m.events = [`⚔️ 攔截遷徙的屍群（擊殺 ${r.kills.length}），背著戰利品返回`];
      m.ok = true;
      this.countGoal();
      this.petBonus(e);
      return;
    }
    // 求救訊號、墜機殘骸：先到先得
    m.events = [`⚔️ 擊退守衛殭屍（擊殺 ${r.kills.length}）`];
    m.pending = true;
    if (m.type === 'crash') {
      const loot = this.boxLoot(e.zone, MAP_EVENT_REWARD.crashBoxes, e.id);
      const bps = seeded(`mevbp:${e.id}`, () => (chance(MAP_EVENT_REWARD.crashBp) ? [1] : [])).map(() => {
        const bp = g.equipment.makeBlueprint((AIRDROP_ZONE[e.zone] || AIRDROP_ZONE.danger).guard.lv);
        if (e.zone === 'lethal') bp.rarity = RARITY_MIN(bp.rarity, 'rare');
        return bp;
      });
      exp.carried = { gained: loot, items: [], blueprints: bps };
    } else {
      m.recruit = true;
    }
    const name = String(g.state.player?.name || '倖存者').slice(0, 16);
    const p = g.shared?.update(MAP_EVENT.kind, e.id, (cur) => {
      if (cur?.by) return { fail: `已經被「${cur.by}」搶先了` };
      return { data: { by: name, at } };
    }, { lat: null, lon: null });
    const done = (res) => {
      m.pending = false;
      if (res?.ok) {
        m.ok = true;
        this.countGoal();
        this.petBonus(e);
        m.events.push(m.type === 'crash' ? '✈️ 搶到墜機殘骸的物資！隊伍正背著返回' : '📡 救出受困的倖存者！一起返回避難所');
        g.log(m.type === 'crash' ? '✈️ 搶到墜機殘骸的物資' : '📡 救出受困的倖存者', 'success');
        g.toast?.(m.type === 'crash' ? '✈️ 搶到墜機殘骸！' : '📡 救出受困的倖存者！', 'success');
      } else {
        exp.carried = null;
        m.recruit = false;
        m.events.push(`🏳️ 晚了一步：${res?.reason || '已經被搶先了'}`);
      }
      g.bus.emit('map:changed');
    };
    if (p?.then) p.then(done).catch(() => done({ ok: false, reason: '連線失敗' }));
    else done({ ok: true });
  }

  /** 巢穴：交戰 60 秒，傷害寫入共同耐久 */
  nestFight(exp, e, members, at) {
    const g = this.game;
    const m = exp.mev;
    const st = this.status(e, at);
    const boss = g.combat.createEnemy(NEST.enemy.base, NEST.enemy.level, false, { atk: NEST.enemy.atkMul });
    Object.assign(boss, { name: '變異巢穴', icon: '🕳️', maxHp: Math.max(1, Math.round(st.left)), mevNest: true });
    boss.hp = boss.maxHp;
    const r = g.combat.within(exp, () => {
      const res = g.combat.simulate(members, [boss], { title: '🕳️ 攻擊變異巢穴', maxTime: NEST.fightSec });
      g.combat.applyOutcome(members, res, at);
      return res;
    });
    const left = r.foes.find((f) => f.id === boss.id)?.hp ?? boss.maxHp;
    const dmg = Math.max(0, Math.round(boss.maxHp - left));
    m.events = [`⚔️ 對變異巢穴造成 ${fmtWan(dmg)} 傷害${r.team.filter((u) => u.down).length ? `（${r.team.filter((u) => u.down).length} 人倒下）` : ''}`];
    if (dmg <= 0) return;
    m.ok = true;
    this.st.nestSv[e.id] = [...new Set([...(this.st.nestSv[e.id] || []), ...members.map((x) => x.id)])];
    this.countGoal();
    this.petBonus(e);
    const name = String(g.state.player?.name || '倖存者').slice(0, 16);
    this.st.nestHit = { ...this.st.nestHit, [e.id]: at };
    const p = this.writeNestDmg(e.id, dmg, at, name);
    p?.then?.((res) => {
      if (res?.ok && res.result.kill) {
        m.events.push('🏆 變異巢穴被打掉了！結算後依傷害分配獎勵');
        g.log('🏆 變異巢穴被打掉了！', 'success');
      }
      // v19.4：寫入失敗（多人同時攻擊、連線不穩）：稍後重試，避免結算時沒有自己的傷害
      if (!res?.ok && res?.reason !== 'killed') this.st.nestQ = [...this.st.nestQ, { id: e.id, dmg, at, name }];
    }).catch(() => { this.st.nestQ = [...this.st.nestQ, { id: e.id, dmg, at, name }]; });
  }

  /** v19.4：把自己的傷害寫入巢穴的共同紀錄；在巢穴被打掉之前發動的攻擊，晚一點寫入也算數 */
  writeNestDmg(id, dmg, at, name) {
    const me = this.me();
    return this.game.shared?.update(MAP_EVENT.kind, id, (cur) => {
      const x = cur || { hp: NEST.hp, h: {} };
      x.h = x.h || {};
      if (x.k && at > x.k) return { fail: 'killed' };
      const d = x.k ? dmg : Math.min(Math.max(0, x.hp - MapEventSystem.total(x)), dmg);
      if (d <= 0) return { fail: 'killed' };
      const mine = x.h[me] || [name, 0, 0];
      x.h[me] = [name, (Number(mine[1]) || 0) + d, (Number(mine[2]) || 0) + 1];
      const kill = !x.k && MapEventSystem.total(x) >= x.hp;
      if (kill) x.k = at;
      return { data: x, result: { kill } };
    }, { lat: null, lon: null });
  }

  /** v19.4：重試寫入失敗的傷害；有傷害但還沒結算的巢穴，定期完整同步一次（補收其他玩家打掉的紀錄） */
  retryNests(now = Date.now()) {
    const st = this.st;
    const keep = (NEST.keepSlots + 12) * MAP_EVENT.slotMs;
    Object.entries(st.nestHit).forEach(([id, t]) => { if (st.claimed.includes(id) || now - t > keep) delete st.nestHit[id]; });
    st.nestQ = st.nestQ.filter((q) => now - q.at <= keep);
    if (now - (this.retryAt || 0) < 60000) return;
    this.retryAt = now;
    const q = st.nestQ;
    st.nestQ = [];
    q.forEach((x) => {
      const p = this.writeNestDmg(x.id, x.dmg, x.at, x.name);
      p?.then?.((res) => { if (!res?.ok && res?.reason !== 'killed') this.st.nestQ = [...this.st.nestQ, x]; }).catch(() => { this.st.nestQ = [...this.st.nestQ, x]; });
    });
    const waiting = Object.keys(st.nestHit).some((id) => this.status(this.get(id), now).state !== 'killed');
    if (waiting && this.game.shared && now - (this.fullSyncAt || 0) >= 10 * 60000) {
      this.fullSyncAt = now;
      this.game.shared.fullAt = 0; // 下次同步改為完整同步
    }
  }

  /** 回到避難所的報告 */
  report(exp) {
    const g = this.game;
    const m = exp.mev || {};
    if (!m.done && !exp.recalled) this.arrive(exp, exp.startAt + (exp.travelMs || 0));
    const T = MAP_EVENT_TYPES[m.type] || { icon: '⏱️', name: '限時事件' };
    const e = this.get(m.id);
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter(Boolean);
    const events = [...(exp.travelEvents || []), ...(m.events || [])];
    // 求救訊號：救出的倖存者加入（人數已滿改給物資）
    if (m.recruit && m.ok && e) {
      if (g.state.survivors.length < g.survivors.housing()) {
        const sv = seeded(`mevsv:${e.id}`, () => g.survivors.makeCandidate(g.survivors.candidateLevel())); // v19.11：從 Lv1 起步
        sv.rarity = RARITY_MIN(sv.rarity, MAP_EVENT_REWARD.sosRarity[e.zone] || 'uncommon');
        sv.status = 'idle';
        g.survivors.addSurvivor(sv);
        events.push(`🙋 「${sv.name}」加入了避難所`);
      } else {
        exp.carried = { gained: this.boxLoot(e.zone, MAP_EVENT_REWARD.sosBoxes, `${e.id}:sos`), items: [], blueprints: [] };
        events.push(`🙋 避難所人數已滿（${g.survivors.fullReason()}），獲救的倖存者送上物資表達感謝`);
      }
    }
    const gained = { ...(exp.carried?.gained || {}) };
    const bps = [...(exp.carried?.blueprints || [])];
    const note = exp.carried && !m.pending ? g.exploration.bringCarried(exp, 1, members).replace('先前地點取得的物資帶回避難所', '物資帶回避難所') : '';
    if (m.pending) exp.carried = null;
    return {
      id: uid('rp'), poiName: `${T.icon} ${T.name}`, poiType: 'military', at: exp.endAt,
      events: [...events, ...(note ? [note] : [])], resources: note ? gained : {}, items: [], blueprints: note ? bps : [],
      kills: exp.travelKills || 0, xp: exp.travelXp || 0, success: !!m.ok, members: members.map((x) => x.name),
    };
  }

  // ---------- 巢穴結算與爆發 ----------

  /** 打掉的巢穴：依傷害比例分配獎勵（每個只領一次） */
  settleNests(now = Date.now()) {
    const g = this.game;
    const s = MapEventSystem.slotOf(now);
    const out = [];
    // v19.2：巢穴可能維持好幾天，往回找到保留期限
    for (let k = s - Math.max(12, NEST.keepSlots); k <= s; k += 1) {
      this.slotEvents(k).filter((e) => e.type === 'nest').forEach((e) => {
        if (this.st.claimed.includes(e.id)) return;
        const st = this.status(e, now);
        if (st.state !== 'killed' || now < st.at + MAP_EVENT.settleMs) return;
        const rk = this.ranking(e);
        const i = rk.findIndex((x) => x.p === this.me());
        if (i < 0) return;
        this.st.claimed = [...this.st.claimed, e.id].slice(-40);
        const tot = Math.max(1, rk.reduce((a, x) => a + x.d, 0));
        const share = rk[i].d / tot;
        const loot = this.boxLoot(e.zone, MAP_EVENT_REWARD.nestBoxes * share, `${e.id}:${this.me()}`);
        if (i === 0) loot.parts = (loot.parts || 0) + NEST.topParts;
        const got = g.grant(loot);
        const tis = g.zpen?.tissue(i === 0 ? TISSUE.nest.top : TISSUE.nest.other) || 0; // v19.4
        const xpNames = [];
        (this.st.nestSv[e.id] || []).forEach((sid) => {
          const sv = g.survivors.get(sid);
          if (!sv) return;
          const amt = Math.round(xpToNext(sv.level) * NEST.xpPct);
          if (amt > 0) { g.survivors.gainXp(sv, amt); xpNames.push(sv.name); }
        });
        delete this.st.nestSv[e.id];
        out.push({
          id: uid('rp'), poiName: '🕳️ 變異巢穴・結算', poiType: 'military', at: now,
          events: ['🏆 變異巢穴被打掉了', `你的傷害 ${fmtWan(rk[i].d)}（${Math.round(share * 100)}%）・第 ${i + 1} 名${i === 0 ? '，另外得到稀有材料' : ''}`, ...(tis ? [`🧠 變異組織 ×${tis}`] : []), ...(xpNames.length ? [`⭐ 參戰隊員獲得經驗：${xpNames.join('、')}`] : [])],
          resources: got, items: [], blueprints: [], kills: 0, xp: 0, success: true, members: [],
        });
      });
    }
    if (out.length) {
      g.state.reports = trimReports([...out, ...(g.state.reports || [])]);
      g.bus.emit('expedition:done', out);
      // v19.2：結算時提示（獎勵在戰報）
      if (g.started) g.toast?.('🏆 變異巢穴結算完成，獎勵已送回倉庫（明細見「戰報」）', 'success');
    }
    return out;
  }

  /** 沒打掉的巢穴在結束後一段時間內，附近夜間殭屍群數量增加 */
  burstMul(lat, lon, at = Date.now()) {
    const s = MapEventSystem.slotOf(at);
    let mul = 1;
    // v19.2：存活超過 45 分鐘的巢穴，附近殭屍群增加，打掉後恢復
    const alive = this.nestChain(at).alive;
    if (alive && at >= alive.start + MAP_EVENT.lastMs && haversine(lat, lon, alive.lat, alive.lon) <= NEST.burst.radiusM) mul = NEST.burst.count;
    for (let k = s - 3; k <= s; k += 1) {
      this.slotEvents(k).filter((e) => e.type === 'nest' && !this.persists(e) && at >= e.end && at < e.end + NEST.burst.hours * 3600000).forEach((e) => {
        if (this.status(e, at).state === 'killed') return;
        if (haversine(lat, lon, e.lat, e.lon) <= NEST.burst.radiusM) mul = Math.max(mul, NEST.burst.count);
      });
    }
    return mul;
  }

  /** 新事件出現的提示（線上） */
  notify(now = Date.now()) {
    // v18.4：廣播塔情報：即將出現的事件
    const soon = this.upcoming(now).filter((e) => !this.st.seen.includes(`u:${e.id}`));
    if (soon.length) {
      this.st.seen = [...this.st.seen, ...soon.map((e) => `u:${e.id}`)].slice(-40);
      if (this.game.started) {
        soon.forEach((e) => {
          const T = MAP_EVENT_TYPES[e.type];
          this.game.toast?.(`📡 廣播塔情報：${T.icon} ${T.name}將在 ${Math.max(1, Math.ceil((e.start - now) / 60000))} 分鐘後出現（${zoneAt(e.lat, e.lon).name}）`, 'info');
        });
      }
    }
    const fresh = this.list(now).filter((e) => !this.st.seen.includes(e.id));
    if (!fresh.length) return;
    this.st.seen = [...this.st.seen, ...fresh.map((e) => e.id)].slice(-40);
    if (!this.game.started) return;
    fresh.forEach((e) => {
      const T = MAP_EVENT_TYPES[e.type];
      this.game.toast?.(`⏱️ 地圖出現限時事件：${T.icon} ${T.name}（${zoneAt(e.lat, e.lon).name}・${this.persists(e) ? '直到被打掉' : `${Math.round((e.end - now) / 60000)} 分鐘`}）`, 'info');
    });
  }

  update(now = Date.now()) {
    if (now - (this.tickAt || 0) < 5000) return;
    this.tickAt = now;
    this.notify(now);
    this.retryNests(now);
    this.settleNests(now);
  }
}
