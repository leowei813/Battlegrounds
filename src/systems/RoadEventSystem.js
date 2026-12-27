import {
  ROAD_EVENT, ROAD_EVENT_TYPES, ROAD_CLEAR_REWARD, ROAD_REPAIR, HORDE,
} from '../config/roads.js';
import { RESOURCES } from '../config/constants.js';
import { SUPPLIES } from '../config/supplies.js';
import { zoneAt, ZONES } from '../config/zones.js';
import { seeded } from '../multiplayer/worldGrid.js';
import { worldEdges, edgeMid } from '../map/roads.js';
import { amountOf, payCost } from './costUtils.js';
import {
  randInt, chance, uid, haversine,
} from '../utils/math.js';

/** 損壞路段修好後，下一處出現前的空檔 */
const DAMAGE_GAP_MS = 60 * 60 * 1000;

/**
 * v19：道路事件（所有玩家相同）。
 * - 路障、車禍：封住一段路，路線自動繞開；派隊抵達後清除 1 分鐘，先到先得。清除後 30 分鐘在別的路段出現新的。
 * - 損壞路段：載具經過速度變慢；全服玩家一起捐材料修復，修好後過一段時間在別處出現新的。
 * 共用資料（種類 rev）：路障、車禍 `<type><第幾處>_<輪次>` { c: { 代數: { by, at } } }；
 * 損壞路段 `dmg<第幾處>` { g 代數, got 已捐, d { 玩家: [名稱, 份數] }, fixedAt, hist [{ g, at, d }] }
 */
export class RoadEventSystem {
  constructor(game) {
    this.game = game;
    this.cache = null;
    game.shared?.watch(ROAD_EVENT.kind, 5);
    game.bus?.on?.('shared:changed', () => { this.cache = null; });
  }

  get st() {
    const s = this.game.state;
    s.rev = s.rev || {};
    s.rev.claimed = s.rev.claimed || [];
    return s.rev;
  }

  record(id) {
    return this.game.shared?.get(ROAD_EVENT.kind, id) || null;
  }

  me() {
    return this.game.shared?.store().me || 'local';
  }

  static epoch(type, slot, now) {
    const T = ROAD_EVENT.lastMs[type];
    const n = ROAD_EVENT_TYPES[type].count;
    const off = Math.floor((slot * T) / n) + (type === 'crash' ? Math.floor(T / 7) : 0);
    const e = Math.floor((now + off) / T);
    return { e, start: e * T - off, end: (e + 1) * T - off };
  }

  /** 目前所有的道路事件（每 15 秒重算一次） */
  list(now = Date.now()) {
    const tick = Math.floor(now / 15000);
    if (this.cache?.tick === tick) return this.cache.list;
    const edges = worldEdges(80);
    const used = new Set();
    const out = [];
    const pickEdge = (seed, pref) => seeded(seed, () => {
      const pool = edges.filter((e) => !e.bridge && pref(e));
      const list = pool.length ? pool : edges;
      let k = randInt(0, list.length - 1);
      for (let t = 0; t < list.length && used.has(list[k].id); t += 1) k = (k + 1) % list.length;
      return list[k].id;
    });
    const make = (id, type, slot, edge, extra) => {
      used.add(edge);
      const ll = edgeMid(edge);
      const zone = zoneAt(ll.lat, ll.lon);
      out.push({
        id, type, slot, edge, lat: ll.lat, lon: ll.lon, zone: zone.id, zi: Math.max(0, ZONES.findIndex((z) => z.id === zone.id)), ...extra,
      });
    };
    // 損壞路段：優先在主幹道
    for (let slot = 0; slot < ROAD_EVENT_TYPES.damage.count; slot += 1) {
      const rec = this.record(`dmg${slot}`);
      const gen = Number(rec?.g) || 0;
      // v19.23.1：剛修好、剛清除的路段先保留，避免其他事件立刻移過來
      if (rec?.fixedAt && now < rec.fixedAt + DAMAGE_GAP_MS) {
        if (gen > 0) used.add(pickEdge(`rev:damage:${slot}:${gen - 1}`, (e) => e.main));
        continue;
      }
      const edge = pickEdge(`rev:damage:${slot}:${gen}`, (e) => e.main);
      make(`rd_${slot}_${gen}`, 'damage', slot, edge, { gen, rec: `dmg${slot}` });
    }
    // 路障、車禍
    ['block', 'crash'].forEach((type) => {
      for (let slot = 0; slot < ROAD_EVENT_TYPES[type].count; slot += 1) {
        const { e, end } = RoadEventSystem.epoch(type, slot, now);
        const recId = `${type}${slot}_${e}`;
        const rec = this.record(recId);
        let gen = 0;
        let hidden = false;
        for (;;) {
          const c = rec?.c?.[gen];
          if (!c) break;
          if (now < (Number(c.at) || 0) + HORDE.respawnMs) { hidden = true; break; }
          gen += 1;
          if (gen > 30) { hidden = true; break; }
        }
        const edge = pickEdge(`rev:${type}:${slot}:${e}:${gen}`, (x) => slot % 4 === 3 || x.main); // 四分之三在主幹道
        if (hidden || now >= end) { used.add(edge); continue; }
        make(`${type === 'block' ? 'rb' : 'rc'}_${slot}_${e}_${gen}`, type, slot, edge, { gen, rec: recId, until: end });
      }
    });
    this.cache = { tick, list: out };
    return out;
  }

  get(id, now = Date.now()) {
    return this.list(now).find((e) => e.id === id) || null;
  }

  /** 尋路用：封住的路段、損壞的路段 */
  routeState(now = Date.now()) {
    const blocked = new Set();
    const damaged = new Set();
    this.list(now).forEach((e) => { (e.type === 'damage' ? damaged : blocked).add(e.edge); });
    return { blocked, damaged };
  }

  // ---------- 清除路障、車禍 ----------

  asPoi(id) {
    const m = String(id || '').match(/^rev:(r[bc]_\d+_-?\d+_\d+)$/);
    if (!m) return null;
    const e = this.get(m[1]);
    const found = e || this.lastSeen?.[m[1]] || this.game.state.expeditions.find((x) => x.rev?.id === m[1])?.rev;
    if (!found) return null;
    const T = ROAD_EVENT_TYPES[found.type];
    return {
      id, name: `${T.icon} ${T.name}`, lat: found.lat, lon: found.lon, type: 'military', icon: T.icon, rev: true, roadEdge: found.edge,
    };
  }

  myTeam(e) {
    return this.game.state.expeditions.find((x) => x.kind === 'rev' && x.rev?.id === e.id && !x.rev.done && !x.recalled) || null;
  }

  canGo(e) {
    if (!e || e.type === 'damage') return { ok: false, reason: '這段路已經清除了' };
    if (!this.game.shelter.hasShelter()) return { ok: false, reason: '請先建立避難所' };
    if (this.myTeam(e)) return { ok: false, reason: '已經有隊伍前往這裡' };
    return { ok: true };
  }

  start(id, memberIds, opts = {}, now = Date.now()) {
    const e = this.get(id, now);
    const ok = this.canGo(e);
    if (!ok.ok) return ok;
    this.lastSeen = { ...(this.lastSeen || {}), [e.id]: e };
    const r = this.game.exploration.start(`rev:${e.id}`, memberIds, 0, false, now, { ...opts, kind: 'rev' });
    if (!r.ok) return r;
    const exp = r.exp;
    exp.rev = {
      id: e.id, type: e.type, rec: e.rec, gen: e.gen, zi: e.zi, lat: e.lat, lon: e.lon, edge: e.edge,
    };
    exp.searchMs = ROAD_EVENT.clearMs;
    exp.endAt += exp.searchMs;
    return r;
  }

  refund(exp) {
    if (exp?.rev && !exp.rev.done) exp.rev.done = true;
  }

  /** 抵達檢查（每秒、離線結算） */
  check(now = Date.now()) {
    this.game.state.expeditions.forEach((exp) => {
      if (exp.kind !== 'rev' || !exp.rev || exp.rev.done || exp.recalled || exp.defeated) return;
      // 抵達後清除 1 分鐘，完成時才算數
      const at = exp.startAt + (exp.travelMs || 0) + (exp.searchMs || 0);
      if (now >= at) this.arrive(exp, at);
    });
  }

  rewardOf(type, zi, seed) {
    const R = ROAD_CLEAR_REWARD[type];
    const mul = ROAD_CLEAR_REWARD.zoneMul[zi] || 1;
    return seeded(`revloot:${seed}`, () => Object.fromEntries(Object.entries(R).map(([k, [lo, hi]]) => [k, Math.round(randInt(lo, hi) * mul)])));
  }

  arrive(exp, at) {
    const g = this.game;
    const m = exp.rev;
    m.done = true;
    const T = ROAD_EVENT_TYPES[m.type];
    const cur = this.record(m.rec)?.c?.[m.gen];
    if (cur) { m.events = [`🏳️ 抵達時「${cur.by}」已經清除了，撲空了。`]; return; }
    m.events = [`${T.icon} 花了 1 分鐘清除${T.name}，道路恢復通行`];
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter(Boolean);
    // 車禍：油箱起火，隊員可能輕傷
    if (m.type === 'crash' && members.length && chance(ROAD_CLEAR_REWARD.crashHurt)) {
      const sv = members[randInt(0, members.length - 1)];
      const max = g.survivors.stats(sv).hp;
      sv.hp = Math.max(1, Math.round(g.survivors.hpOf(sv) - max * 0.2));
      m.events.push(`🔥 油箱起火，${sv.name} 輕傷`);
    }
    exp.carried = { gained: this.rewardOf(m.type, m.zi, `${m.id}:${this.me()}`), items: [], blueprints: [] };
    m.pending = true;
    const name = String(g.state.player?.name || '倖存者').slice(0, 16);
    const p = g.shared?.update(ROAD_EVENT.kind, m.rec, (d) => {
      const data = d || { c: {} };
      data.c = data.c || {};
      if (data.c[m.gen]) return { fail: `「${data.c[m.gen].by}」已經清除了` };
      data.c[m.gen] = { by: name, at };
      return { data };
    }, { lat: null, lon: null });
    const done = (res) => {
      m.pending = false;
      if (res?.ok) {
        m.ok = true;
        this.cache = null;
        const s = g.state.stats;
        s.roadCleared = (s.roadCleared || 0) + 1;
        g.log(`${T.icon} 清除了${T.name}，道路恢復通行`, 'success');
      } else {
        exp.carried = null;
        m.events = [`🏳️ 晚了一步：${res?.reason || '已經被清除了'}`];
      }
      g.bus.emit('map:changed');
    };
    if (p?.then) p.then(done).catch(() => done({ ok: false, reason: '連線失敗' }));
    else done({ ok: true });
  }

  report(exp) {
    const g = this.game;
    const m = exp.rev || {};
    if (!m.done && !exp.recalled) this.arrive(exp, exp.startAt + (exp.travelMs || 0) + (exp.searchMs || 0));
    const T = ROAD_EVENT_TYPES[m.type] || { icon: '🚧', name: '道路事件' };
    const members = exp.memberIds.map((x) => g.survivors.get(x)).filter(Boolean);
    const events = [...(exp.travelEvents || []), ...(m.events || [])];
    const gained = { ...(exp.carried?.gained || {}) };
    const note = exp.carried && !m.pending && m.ok ? g.exploration.bringCarried(exp, 1, members).replace('先前地點取得的物資帶回避難所', '物資帶回避難所') : '';
    if (m.pending || !m.ok) exp.carried = null;
    return {
      id: uid('rp'), poiName: `${T.icon} ${T.name}`, poiType: 'military', at: exp.endAt,
      events: [...events, ...(note ? [note] : [])], resources: note ? gained : {}, items: [], blueprints: [],
      kills: exp.travelKills || 0, xp: exp.travelXp || 0, success: !!m.ok, members: members.map((x) => x.name),
    };
  }

  // ---------- 損壞路段：全服捐獻 ----------

  /** 修復進度 */
  repair(e) {
    const rec = this.record(e.rec);
    const same = rec && (Number(rec.g) || 0) === e.gen;
    const got = same ? rec.got || {} : {};
    const need = ROAD_REPAIR.need;
    const tot = Object.values(need).reduce((s, v) => s + v, 0);
    const have = Object.entries(need).reduce((s, [k, v]) => s + Math.min(v, Number(got[k]) || 0), 0);
    const ranking = Object.entries(same ? rec.d || {} : {}).map(([p, x]) => ({ p, n: String(x?.[0] || '倖存者'), u: Number(x?.[1]) || 0 }))
      .sort((a, b) => b.u - a.u || a.p.localeCompare(b.p));
    return {
      got, need, pct: have / tot, ranking, mine: ranking.find((r) => r.p === this.me())?.u || 0,
    };
  }

  nameOf(key) {
    return RESOURCES[key]?.name || SUPPLIES[key]?.name || key;
  }

  iconOf(key) {
    return RESOURCES[key]?.icon || SUPPLIES[key]?.icon || '🔩';
  }

  /** v19.31：排除不捐的材料（存檔記住，下一段路也沿用） */
  skipped() {
    return new Set(Array.isArray(this.st.skip) ? this.st.skip : []);
  }

  toggleSkip(key) {
    const s = this.skipped();
    if (!s.delete(key)) s.add(key);
    this.st.skip = [...s];
  }

  /** 一鍵捐獻的內容：每種材料還差多少、倉庫有多少就捐多少；frac 為比例，ex 為排除的材料 */
  donatePlan(e, frac = 1, ex = new Set()) {
    const { got } = this.repair(e);
    const use = {};
    let coins = 0;
    for (const [k, need] of Object.entries(ROAD_REPAIR.need)) {
      const left = Math.max(0, need - (Number(got[k]) || 0));
      const n = ex.has(k) ? 0 : Math.min(Math.ceil(left * frac), Math.floor(amountOf(this.game.state, k)));
      if (n > 0) { use[k] = n; coins += n * (ROAD_REPAIR.coinPer[k] || 1); }
    }
    return { use, coins: Math.round(coins) };
  }

  /** 捐獻單一材料 */
  async donate(id, key, qty) {
    const need = ROAD_REPAIR.need[key];
    if (!need) return { ok: false, reason: '不需要這種材料' };
    const e = this.get(id);
    const n = Math.min(Math.max(1, Math.floor(Number(qty) || 0)), e ? Math.max(1, need - (Number(this.repair(e).got[key]) || 0)) : 1);
    if (amountOf(this.game.state, key) < n) return { ok: false, reason: `${this.nameOf(key)}不足（需要 ${n}）` };
    return this.donateMany(id, { [key]: n });
  }

  /** 捐獻（可一次多種材料）：每捐 1 份得到金錢；材料湊齊時路段修好，所有捐獻者可領完成獎勵 */
  async donateMany(id, want) {
    const g = this.game;
    const e = this.get(id);
    if (!e || e.type !== 'damage') return { ok: false, reason: '這段路已經修好了' };
    const give = Object.entries(want).map(([k, n]) => [k, Math.min(Math.floor(Number(n) || 0), Math.floor(amountOf(g.state, k)))]).filter(([k, n]) => ROAD_REPAIR.need[k] && n > 0);
    if (!give.length) return { ok: false, reason: '沒有可以捐的材料' };
    const me = this.me();
    const name = String(g.state.player?.name || '倖存者').slice(0, 16);
    const res = await g.shared.update(ROAD_EVENT.kind, e.rec, (d) => {
      const data = d && (Number(d.g) || 0) === e.gen ? { ...d } : { g: e.gen, got: {}, d: {}, hist: d?.hist || [] };
      if (d?.fixedAt && (Number(d.g) || 0) > e.gen) return { fail: '這段路已經修好了' };
      data.got = { ...(data.got || {}) };
      const used = {};
      let u = 0;
      for (const [k, n] of give) {
        const x = Math.min(n, ROAD_REPAIR.need[k] - (Number(data.got[k]) || 0));
        if (x > 0) { data.got[k] = (Number(data.got[k]) || 0) + x; used[k] = x; u += x; }
      }
      if (!u) return { fail: give.length === 1 ? `${this.nameOf(give[0][0])}已經捐滿了` : '這些材料已經捐滿了' };
      data.d = { ...(data.d || {}) };
      data.d[me] = [name, (Number(data.d[me]?.[1]) || 0) + u];
      const full = Object.entries(ROAD_REPAIR.need).every(([k, v]) => (Number(data.got[k]) || 0) >= v);
      if (full) {
        data.hist = [...(data.hist || []), { g: e.gen, at: Date.now(), d: Object.fromEntries(Object.entries(data.d).map(([p, x]) => [p, x[0]])) }].slice(-3);
        data.g = e.gen + 1;
        data.got = {};
        data.d = {};
        data.fixedAt = Date.now();
      }
      return { data, result: { used, u, full } };
    }, { lat: null, lon: null });
    if (!res.ok) return res;
    const { used, u, full } = res.result;
    payCost(g.state, used);
    const coins = Math.round(Object.entries(used).reduce((a, [k, n]) => a + n * (ROAD_REPAIR.coinPer[k] || 1), 0));
    g.grant({ coins });
    const s = g.state.stats;
    s.roadDonated = (s.roadDonated || 0) + u;
    this.cache = null;
    g.log(`🛠️ 捐出 ${Object.entries(used).map(([k, n]) => `${this.nameOf(k)} ×${n}`).join('、')} 修復道路（💰${coins}）${full ? '，路段修好了！' : ''}`, 'success');
    if (full) this.claimDone();
    g.bus.emit('map:changed');
    g.changed();
    return { ok: true, u, coins, full };
  }

  /** 修好的路段：所有捐獻者各領一次完成獎勵 */
  claimDone() {
    const g = this.game;
    const me = this.me();
    let got = 0;
    for (let slot = 0; slot < ROAD_EVENT_TYPES.damage.count; slot += 1) {
      (this.record(`dmg${slot}`)?.hist || []).forEach((h) => {
        const key = `dmg${slot}:${h.g}`;
        if (!h.d?.[me] || this.st.claimed.includes(key)) return;
        this.st.claimed = [...this.st.claimed, key].slice(-40);
        g.grant({ ...ROAD_REPAIR.done });
        got += 1;
      });
    }
    if (got) {
      g.log(`🏁 參與修復的道路完工，獲得完成獎勵 💰${(ROAD_REPAIR.done.coins * got).toLocaleString()}`, 'success');
      g.toast?.('🏁 參與修復的道路完工了！獲得完成獎勵', 'success');
    }
    return got;
  }

  update(now = Date.now()) {
    if (now - (this.lastClaim || 0) < 30000) return;
    this.lastClaim = now;
    this.claimDone();
  }

  /** 離避難所的距離 */
  distanceTo(e) {
    const sh = this.game.shelter.primary();
    return sh ? Math.round(haversine(sh.lat, sh.lon, e.lat, e.lon)) : 0;
  }
}
