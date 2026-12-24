import { unitPower } from '../utils/math.js';
import { DUNGEONS, DG_CLEAR_M } from '../config/dungeons.js';
import { AssistSystem } from './AssistSystem.js';
import { NPC_CONFIG, NPC_BASE, NPC_NAMES, npcAggression, NPC_ASSAULT, NPC_REWARD_MUL, npcQuietSpan, NPC_QUIET, NPC_DAY_SLOW, RALLY_XP, NPC_OFFLINE_RAID } from '../config/npcs.js';
import { xpToNext } from '../config/survivors.js';
import {
  RESOURCE_KEYS, RAID_TRAVEL,
} from '../config/constants.js';
import { ShelterSystem } from './ShelterSystem.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { zoneAt } from '../config/zones.js';
import { stockOf } from './LootStock.js';
import { tripProgress } from './ExplorationSystem.js';
import { planRoute, pathLength, crossings } from '../map/routing.js';
import {
  withSeed,
  pick, randFloat, haversine, chance, uid,
} from '../utils/math.js';
import { seeded } from '../multiplayer/worldGrid.js';
import { inWorld, randomInWorld } from '../config/world.js';

/**
 * v18：共用 NPC 據點。全地圖固定 NPC_BASE.max 個名額（gx:0～gx:2），所有玩家看到的相同。
 * 位置由第一位讀到空名額的玩家依種子選出（離所有避難所 400 公尺以上、據點之間 600 公尺以上）並寫入共用資料；
 * 傷亡、物資增減、被摧毀等變化也寫在同一筆共用資料（種類 npc），大家同步。
 */
export const SHARED_NPC = {
  /** 同步範圍（公里）：涵蓋整張世界地圖 */
  km: 5,
  /** 名額編號前綴 */
  prefix: 'gx',
  /** 選位置時最多嘗試幾個候選點 */
  tries: 400,
};

const rand = ([a, b]) => randFloat(a, b);
const DAY = 24 * 3600000;

/** v18：每天累積的金錢 */
const NPC_COINS_PER_DAY = 1500;

/**
 * 依目標戰力調整單位的生命與攻擊（兩者同倍率），讓 unitPower 約等於 p。
 */
export function scaleUnitTo(e, p) {
  const h0 = e.maxHp;
  const a0 = e.atk;
  let lo = 0.01;
  let hi = 1000;
  for (let i = 0; i < 50; i += 1) {
    const k = Math.sqrt(lo * hi);
    e.maxHp = Math.round(h0 * k);
    e.atk = Math.round(a0 * k);
    if (unitPower(e) < p) lo = k; else hi = k;
  }
  e.hp = e.maxHp;
  return e;
}

/** NPC 據點選位置寫入失敗後的重試間隔（毫秒）：每次加倍，最長 max */
export const PLACE_RETRY = { base: 5000, max: 60000 };

/**
 * NPC 據點：外出採集（只在據點附近）、累積資源，並依玩家文明度掠奪玩家據點。
 * 玩家可以派隊或集結攻打；被消滅後 24 小時在地圖上其他地方重新出現。
 * 夜晚屍潮期間 NPC 不會出動掠奪。
 */
export class NpcSystem {
  constructor(game) {
    this.game = game;
    this.pending = [];
    this.placing = new Map();
    this.placeRetry = new Map(); // 選位置寫入失敗的名額：{ n（連續失敗次數）, at（之後才能重試） }
    this.haulCache = new Map();
    this.createdAt = Date.now();
    game.shared?.watch('npc', SHARED_NPC.km);
    game.bus?.on?.('shared:changed', () => this.applyShared());
  }

  get state() {
    return this.game.state.npcs;
  }

  get list() {
    return this.state.list;
  }

  get(id) {
    return this.list.find((n) => n.id === id) || null;
  }

  /** 讓探索系統把 NPC 據點當成目的地 */
  asPoi(id) {
    const n = this.get(id);
    return n && {
      id: n.id, name: n.name, lat: n.lat, lon: n.lon, type: 'military', icon: '🏴‍☠️', npc: true,
    };
  }

  /** 滿編時的掠奪者人數（不含首領）：外出掠奪玩家的隊伍 */
  fullCount(n) {
    const c = NPC_CONFIG.lateGarrison;
    const extra = c && n.level >= c.from ? Math.floor((n.level - c.from) / c.step) + 1 : 0;
    return Math.min(8, 3 + Math.floor(n.level / 4)) + extra;
  }

  /** NPC 據點的防禦：圍牆耐久與防禦火力（攻打時要先破牆） */
  defense(n) {
    return { wall: Math.round((400 + n.level * 160) * NPC_ASSAULT.wall), dps: Math.round((10 + n.level * 5) * NPC_ASSAULT.dps) };
  }

  /**
   * 據點守備。
   *  - 外出掠奪玩家的隊伍：掠奪者（扣除傷亡）＋首領，一般強度
   *  - assault（玩家攻打據點）：v18 守軍 NPC_BASE.guards 名掠奪者＋首領，總戰力 NPC_BASE.power（扣除傷亡的比例）
   */
  garrison(n, { assault = false, raw = false } = {}) {
    const full = this.fullCount(n);
    const alive = Math.max(0, full - (n.wounded || 0));
    const cb = this.game.combat;
    if (!assault) {
      const enemies = Array.from({ length: Math.floor(alive) }, () => cb.createEnemy('raider', n.level));
      enemies.push(cb.createEnemy('raiderChief', n.level));
      return enemies;
    }
    const B = NPC_BASE;
    // v19.21：攻打據點只能一次打下：守軍永遠滿編，之前的傷亡不會削弱守備
    const count = B.guards;
    void alive;
    const enemies = Array.from({ length: count }, () => scaleUnitTo(cb.createEnemy('raider', n.level), (B.power * (1 - B.chiefPct)) / B.guards));
    enemies.push(scaleUnitTo(cb.createEnemy('raiderChief', n.level), B.power * B.chiefPct));
    if (raw) return enemies;
    // v19.6：實際強度倍率與守軍藥品（顯示的建議戰力不含這兩項）
    const mul = B.assaultMul || 1;
    enemies.forEach((e, i) => {
      e.maxHp = Math.round(e.maxHp * mul);
      e.hp = e.maxHp;
      e.atk = Math.round(e.atk * mul);
      const m = i === enemies.length - 1 ? B.chiefMeds : B.guardMeds;
      if (m?.qty > 0) e.meds = { key: 'smallKit', qty: m.qty, heal: Math.round(e.maxHp * m.pct) };
    });
    return enemies;
  }

  /** 攻打時的守軍傷亡人數 */
  woundedGuards(n) {
    return Math.round((n.wounded || 0) / NpcSystem.healStep(this.fullCount(n)));
  }

  /** 攻打這個據點的建議戰力（NPC 行為判斷用） */
  power(n) {
    return this.garrison(n, { assault: true }).reduce((s, e) => s + e.maxHp * 0.1 + e.atk, 0);
  }

  /** 顯示用的守軍戰力（與倖存者戰力同一套公式，方便比較） */
  displayPower(n) {
    return Math.round(this.garrison(n, { assault: true, raw: true }).reduce((s, e) => s + unitPower(e), 0));
  }

  aggression() {
    return npcAggression(this.game.civilization.value());
  }

  // ---------- 生成 ----------

  origin() {
    return this.game.shelter.primary() || this.game.state.map.center;
  }

  /** 名額 k 的共用編號 */
  static sidOf(k) {
    return `${SHARED_NPC.prefix}:${k}`;
  }

  /** 共用資料（沒有連線時用存檔裡的本機資料） */
  slotData(sid) {
    const sh = this.game.shared;
    if (sh) return sh.get('npc', sid) || null;
    return this.state.local?.[sid] || null;
  }

  /** 名額 k 目前的 NPC 據點（被消滅等待重生、或還沒選好位置時回傳 null） */
  slotNpc(k, now = Date.now()) {
    const sid = NpcSystem.sidOf(k);
    const d = this.slotData(sid);
    if (!d) return null;
    if (d.destroyed && now < d.destroyed.respawnAt) return null;
    const dc = d.dc || 0;
    const ident = `${sid}:${dc}`;
    if (d.ident !== ident || !Number.isFinite(d.lat) || !Number.isFinite(d.lon)) return null;
    return {
      sid, ident, dc, slot: k, lat: d.lat, lon: d.lon, bornAt: d.bornAt || now, name: d.name || NPC_NAMES[0],
    };
  }

  /** 名額是否需要選位置（第一次、或被消滅後重生時間已到） */
  needsPlace(k, now = Date.now()) {
    const d = this.slotData(NpcSystem.sidOf(k));
    if (!d) return true;
    if (d.destroyed && now < d.destroyed.respawnAt) return false;
    return d.ident !== `${NpcSystem.sidOf(k)}:${d.dc || 0}` || !Number.isFinite(d.lat);
  }

  /** 所有避難所與據點（自己的、其他玩家的）：NPC 據點不會出現在附近 */
  shelterSpots() {
    const g = this.game;
    return [
      ...g.state.bases.map((b) => ({ lat: b.lat, lon: b.lon })),
      ...(g.world?.others || []).flatMap((p) => (p.bases || []).map((b) => ({ lat: b.lat, lon: b.lon }))),
    ].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  }

  /**
   * 依種子選出名額 k 第 dc 次出現的位置（所有玩家算法相同，但避難所位置不同時結果可能不同，所以由第一位玩家寫入共用資料）。
   * 條件：在世界範圍內、離所有避難所 minFromShelterM 以上、離其他 NPC 據點 apartM 以上、不在地下感染區入口附近。
   * 找不到時逐步放寬距離。
   */
  choosePos(k, dc, now = Date.now()) {
    const B = NPC_BASE;
    const shelters = this.shelterSpots();
    const others = [];
    for (let i = 0; i < B.max; i += 1) {
      if (i === k) continue;
      const s = this.slotNpc(i, now) || this.placing.get(NpcSystem.sidOf(i));
      if (s) others.push(s);
    }
    const cands = seeded(`npcbase:${k}:${dc}`, () => Array.from({ length: SHARED_NPC.tries }, () => randomInWorld(Math.random, B.blockM * 0.5)));
    for (const relax of [1, 0.8, 0.6, 0.4, 0]) {
      const hit = cands.find((p) => inWorld(p.lat, p.lon)
        && shelters.every((s) => haversine(s.lat, s.lon, p.lat, p.lon) >= B.minFromShelterM * relax)
        && others.every((s) => haversine(s.lat, s.lon, p.lat, p.lon) >= B.apartM * relax)
        && Object.values(DUNGEONS).every((dg) => haversine(dg.lat, dg.lon, p.lat, p.lon) >= DG_CLEAR_M));
      if (hit) return hit;
    }
    return cands[0];
  }

  /** 名額 k 的名稱：依種子選，不與其他名額重複 */
  nameFor(k, dc, now = Date.now()) {
    const used = new Set();
    for (let i = 0; i < NPC_BASE.max; i += 1) if (i !== k) { const s = this.slotNpc(i, now); if (s) used.add(s.name); }
    // v19.13：每個名額只從自己那一組名稱挑（名稱序號除以名額數的餘數 = 名額），同時建立的據點也不會撞名
    const M = NPC_BASE.max;
    const per = Math.floor(NPC_NAMES.length / M);
    let j = seeded(`npcname:${k}:${dc}`, () => Math.floor(Math.random() * per));
    let idx = j * M + k;
    for (let t = 0; t < per && used.has(NPC_NAMES[idx]); t += 1) { j = (j + 37) % per; idx = j * M + k; }
    return NPC_NAMES[idx];
  }

  /** 為空的名額選位置並寫入共用資料（已經有人寫入時改用對方的） */
  place(k, now = Date.now()) {
    const sid = NpcSystem.sidOf(k);
    if (this.placing.has(sid)) return null;
    // 上次寫入失敗：隔一段時間才重試（否則會不停重試，卡住畫面或一直送出請求）
    if (Date.now() < (this.placeRetry.get(sid)?.at || 0)) return null;
    const d0 = this.slotData(sid);
    const dc = d0?.dc || 0;
    const ident = `${sid}:${dc}`;
    const pos = this.choosePos(k, dc, now);
    const data = {
      ident, dc, lat: pos.lat, lon: pos.lon, bornAt: Math.min(now, d0?.destroyed?.respawnAt || now),
      name: this.nameFor(k, dc, now), res: {}, coins: 0, wounded: 0, healAt: 0, destroyed: null,
    };
    const sh = this.game.shared;
    if (!sh) {
      this.state.local = this.state.local || {};
      this.state.local[sid] = data;
      return Promise.resolve({ ok: true });
    }
    this.placing.set(sid, pos);
    return sh.update('npc', sid, (cur) => {
      if ((cur?.dc || 0) > dc) return { fail: 'stale' };
      if (cur && cur.ident === ident && Number.isFinite(cur.lat)) return { fail: 'have' };
      if (cur?.destroyed && now < cur.destroyed.respawnAt) return { fail: 'wait' };
      return { data };
    }, { lat: null, lon: null }).catch(() => null).then((res) => {
      if (res?.ok) this.placeRetry.delete(sid);
      else {
        const n = (this.placeRetry.get(sid)?.n || 0) + 1;
        this.placeRetry.set(sid, { n, at: Date.now() + Math.min(PLACE_RETRY.max, PLACE_RETRY.base * 2 ** (n - 1)) });
      }
      return res;
    }).finally(() => {
      this.placing.delete(sid);
      this.fillSlots(Date.now(), { silent: false });
    });
  }

  /** 連線中、還沒讀到第一次共用 NPC 資料（最多等 30 秒） */
  waitingShared() {
    const sh = this.game.shared;
    return !!(sh?.online && !sh.listedAt?.npc && Date.now() - (this.createdAt || 0) < 30000);
  }

  // ---------- 累積資源 ----------

  /**
   * 每天採集的物資：依種子從據點採集範圍內的建築中選 tripsPerDay 趟，每趟帶回該建築物資的 takePct（所有玩家相同）。
   */
  haulPerDay(n) {
    const key = n.ident || n.id;
    if (this.haulCache.has(key)) return this.haulCache.get(key);
    const B = NPC_BASE;
    const pois = (this.game.state.map.pois || []).filter((p) => POI_TYPES[p.type] && haversine(n.lat, n.lon, p.lat, p.lon) <= B.gatherM)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const total = {};
    if (pois.length) {
      const picks = seeded(`npchaul:${key}`, () => Array.from({ length: B.tripsPerDay }, () => pois[Math.floor(Math.random() * pois.length)]));
      picks.forEach((p, i) => {
        const st = stockOf(p, 0, { gen: i });
        Object.entries(st.resources || {}).forEach(([k, v]) => { total[k] = (total[k] || 0) + v * B.takePct; });
      });
    }
    this.haulCache.set(key, total);
    return total;
  }

  /** 已累積的天數（最多 accumDays） */
  accumDays(n, now = Date.now()) {
    return Math.min(NPC_BASE.accumDays, Math.max(0, now - (n.bornAt || now)) / DAY);
  }

  /** 累積的物資與金錢（不含共用資料的增減） */
  accumulated(n, now = Date.now()) {
    const days = this.accumDays(n, now);
    const res = Object.fromEntries(Object.entries(this.haulPerDay(n)).map(([k, v]) => [k, Math.floor(v * days)]).filter(([, v]) => v > 0));
    return { res, coins: Math.floor(NPC_COINS_PER_DAY * days), days };
  }

  /** 重新計算 NPC 目前的物資（累積＋共用資料的增減） */
  refreshStock(n, now = Date.now()) {
    // 只存在本機的 NPC（測試、舊資料）：物資直接記在 resources
    if (!n.sid) { n.accum = this.accumDays(n, now); n.resources = n.resources || {}; n.coins = n.coins || 0; return n; }
    const acc = this.accumulated(n, now);
    const res = { ...acc.res };
    Object.entries(n.resDelta || {}).forEach(([k, v]) => { res[k] = Math.max(0, (res[k] || 0) + v); });
    n.resources = Object.fromEntries(Object.entries(res).filter(([, v]) => v > 0));
    n.coins = Math.max(0, acc.coins + (n.coinDelta || 0));
    n.accum = acc.days;
    return n;
  }

  /** 消滅時掠奪的物資與金錢（累積的 lootPct） */
  lootOf(n, now = Date.now()) {
    this.refreshStock(n, now);
    const p = NPC_BASE.lootPct;
    return {
      mats: Object.fromEntries(Object.entries(n.resources).map(([k, v]) => [k, Math.floor(v * p)]).filter(([, v]) => v > 0)),
      coins: Math.floor(n.coins * p),
    };
  }

  // ---------- 封鎖範圍 ----------

  /** 地點所在的 NPC 據點封鎖範圍（裡面的建築不能採集）；不在任何封鎖範圍內時回傳 null */
  blockerOf(p, r = NPC_BASE.blockM) {
    if (!p || !Number.isFinite(p.lat)) return null;
    return this.list.find((n) => !n.gone && haversine(n.lat, n.lon, p.lat, p.lon) <= r) || null;
  }

  /** 封鎖範圍內的建築數量 */
  blockedCount(n) {
    return (this.game.state.map.pois || []).filter((p) => POI_TYPES[p.type] && haversine(n.lat, n.lon, p.lat, p.lon) <= NPC_BASE.blockM).length;
  }

  // ---------- 共用資料 ----------

  /** 由共用資料更新 NPC 的狀態（有人改變過才套用） */
  applySharedTo(n) {
    if (!n.sid) return;
    const obj = this.game.shared?.cache?.get(`npc:${n.sid}`);
    const d = obj ? obj.data : this.state.local?.[n.sid];
    if (!d || d.ident !== n.ident || (obj && obj.ver === n.sharedVer)) return;
    if (obj) n.sharedVer = obj.ver;
    n.wounded = Math.max(0, d.wounded || 0);
    n.healAt = d.healAt || 0;
    n.resDelta = { ...(d.res || {}) };
    n.coinDelta = d.coins || 0;
    this.refreshStock(n);
  }

  applyShared() {
    if (!this.state?.list) return;
    this.list.forEach((n) => this.applySharedTo(n));
    this.reconcile(Date.now());
    this.retryPending();
  }

  /**
   * 寫入共用 NPC 狀態（依目前伺服器資料套用變化，大家的變化會累加）。
   * fn(d) 直接修改資料；回傳 false 表示不需要寫入。
   */
  push(n, fn) {
    if (!n?.sid) return null;
    const sh = this.game.shared;
    const fresh = (cur) => {
      if (cur && cur.ident === n.ident) return { ...cur };
      return {
        ...(cur || {}), ident: n.ident, dc: n.dc, lat: n.lat, lon: n.lon, bornAt: n.bornAt, name: n.name, wounded: 0, healAt: 0, res: {}, coins: 0, destroyed: null,
      };
    };
    if (!sh) {
      this.state.local = this.state.local || {};
      const cur = this.state.local[n.sid];
      if ((cur?.dc || 0) > n.dc) return Promise.resolve({ ok: false, reason: 'stale' });
      const d = fresh(cur);
      if (fn(d) === false) return Promise.resolve({ ok: false, reason: 'skip' });
      this.state.local[n.sid] = d;
      this.applySharedTo(n);
      return Promise.resolve({ ok: true });
    }
    const run = () => sh.update('npc', n.sid, (cur) => {
      if ((cur?.dc || 0) > n.dc) return { fail: 'stale' };
      const d = fresh(cur);
      if (fn(d) === false) return { fail: 'skip' };
      return { data: d };
    }, { lat: null, lon: null }).then((r) => {
      if (r.ok || ['stale', 'skip'].includes(r.reason)) {
        n.sharedVer = null;
        this.applySharedTo(n);
      } else if (r.reason && this.pending.length < 30) this.pending.push(run);
      return r;
    });
    return run();
  }

  /** 連線失敗的共用寫入：下次同步時重試 */
  retryPending() {
    const list = this.pending.splice(0, 30);
    list.forEach((run) => run());
  }

  /**
   * 每次補回的傷亡份數：攻打據點時的 1 名守軍。
   * 傷亡以「外出掠奪隊伍的人數」為單位（full＝滿編人數），攻打時的守軍 NPC_BASE.guards 名依比例換算。
   */
  static healStep(full) { return Math.max(1e-6, full) / NPC_BASE.guards; }

  /** 共用 NPC：傷亡隨時間補回 */
  static healTo(d, now, full) {
    while (d.wounded > 0 && d.healAt && now >= d.healAt) {
      d.wounded = Math.max(0, d.wounded - NpcSystem.healStep(full) + 1e-9);
      d.healAt += NPC_CONFIG.woundHealMs;
    }
    if (!(d.wounded > 0)) {
      d.wounded = 0;
      d.healAt = 0;
    }
    d.wounded = Math.min(full, d.wounded);
  }

  /** 依識別碼找回共用 NPC（例如集結時） */
  byIdent(ident, now = Date.now()) {
    if (!ident) return null;
    const hit = this.list.find((n) => n.ident === ident);
    if (hit) return hit;
    const m = /^gx:(\d+):(\d+)$/.exec(String(ident));
    if (!m) return null;
    const s = this.slotNpc(Number(m[1]), now);
    return s && s.ident === ident ? this.materialize(s, now) : null;
  }

  /** 這個識別碼的 NPC 據點是否已經被消滅（看共用資料） */
  goneIdent(ident, now = Date.now()) {
    const m = /^(gx:\d+):(\d+)$/.exec(String(ident || ''));
    if (!m) return false;
    const d = this.slotData(m[1]);
    return !!(d && (d.dc || 0) > Number(m[2]) && (!d.destroyed || now < d.destroyed.respawnAt || d.ident !== ident));
  }

  /**
   * 依共用名額整理地圖上的 NPC 據點：沒有位置的名額由自己選位置寫入；被別人消滅的移除。
   * @returns {number} 本次新增的數量
   */
  fillSlots(now = Date.now(), { silent = false } = {}) {
    if (this.waitingShared()) return 0;
    const want = [];
    for (let k = 0; k < NPC_BASE.max; k += 1) {
      const s = this.slotNpc(k, now);
      if (s) want.push(s);
      else if (this.needsPlace(k, now)) this.place(k, now);
    }
    const keep = new Set(want.map((s) => s.ident));
    const before = this.list.length;
    // 已被消滅（或不是現在的名額）：移除；正在掠奪途中的隊伍保留到結束
    this.state.list = this.list.filter((n) => !n.sid || keep.has(n.ident) || (n.trip?.kind === 'raid' && n.trip.endAt > now && !n.gone));
    const have = new Set(this.list.map((n) => n.ident));
    let added = 0;
    want.forEach((s) => {
      if (have.has(s.ident)) return;
      const n = this.materialize(s, now);
      this.list.push(n);
      added += 1;
      if (!silent) this.game.log(`🏴‍☠️ NPC 勢力「${n.name}」在地圖上建立據點（${this.intelView(n).levelShort}）`, 'danger');
    });
    if (added || this.list.length !== before) this.game.bus.emit('npcs:changed');
    return added;
  }

  /** 由共用名額資料建立 NPC（本機另外記錄自己的行動時間） */
  materialize(s, now = Date.now()) {
    const n = {
      id: `npc_${s.ident.replace(/:/g, '_')}`,
      sid: s.sid,
      ident: s.ident,
      slot: s.slot,
      dc: s.dc,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      bornAt: s.bornAt,
      level: NPC_BASE.level,
      resources: {},
      resDelta: {},
      coins: 0,
      coinDelta: 0,
      wounded: 0,
      nextExploreAt: now + rand(NPC_CONFIG.exploreEveryMs) * randFloat(0.3, 1),
      nextRaidAt: now + this.raidDelay(),
      trip: null,
    };
    this.refreshStock(n, now);
    this.applySharedTo(n);
    return n;
  }

  /** 重新整理共用 NPC（被摧毀、重生） */
  reconcile(now = Date.now()) {
    if (!this.game.state.map.pois.length || !this.game.shelter.hasShelter()) return;
    this.fillSlots(now, { silent: true });
  }

  /** 玩家據點的警戒範圍 */
  playerZones() {
    const g = this.game;
    return [
      ...g.state.bases.map((b) => ({ lat: b.lat, lon: b.lon, r: g.territory.alertRadius(b) })),
      ...(g.world?.others || []).flatMap((p) => p.bases.map((b) => ({ lat: b.lat, lon: b.lon, r: b.alert || 80 }))),
    ];
  }

  /** 所有警戒範圍（公尺）：自己的據點、其他玩家的據點、NPC 據點（封鎖範圍） */
  alertZones() {
    return [
      ...this.playerZones(),
      ...this.list.map((n) => ({ lat: n.lat, lon: n.lon, r: NPC_BASE.blockM })),
    ];
  }

  /** 在地點上建立一個只存在本機的 NPC 據點（測試與舊資料用；不寫入共用資料） */
  spawnAt(poi, cell = null, now = Date.now(), silent = false) {
    const n = {
      id: uid('npc'), name: pick(NPC_NAMES), poiId: poi.id, cell, lat: poi.lat, lon: poi.lon, bornAt: now,
      level: NPC_BASE.level, resources: {}, resDelta: {}, coins: 0, coinDelta: 0, wounded: 0,
      nextExploreAt: now + rand(NPC_CONFIG.exploreEveryMs) * randFloat(0.3, 1), nextRaidAt: now + this.raidDelay(), trip: null,
    };
    this.refreshStock(n, now);
    this.list.push(n);
    if (!silent) this.game.log(`🏴‍☠️ NPC 勢力「${n.name}」在「${poi.name}」建立據點`, 'danger');
    return n;
  }

  /** 下一次掠奪的間隔：積極度越高越頻繁 */
  raidDelay() {
    const crowd = Math.max(1, this.list.length / 3);
    // v15.8：白天（台灣時間 08:00～00:00）掠奪次數減半（凌晨完全不掠奪）
    return (NPC_CONFIG.raidBaseMs * NPC_DAY_SLOW * crowd / (0.3 + this.aggression())) * randFloat(0.7, 1.3);
  }

  // ---------- 更新 ----------

  /** NPC 行動（使用存檔種子） */
  update(now = Date.now()) {
    return withSeed(this.game.state.rng, 'npc', () => this.updateNow(now));
  }

  updateNow(now = Date.now()) {
    if (!this.game.state.map.pois.length || !this.game.shelter.hasShelter()) return;
    // 連線中：等第一次讀到共用 NPC 資料再顯示與結算（否則會先顯示沒扣掉等級損失的較高等級，同步後又變低）
    const sh = this.game.shared;
    if (sh?.online && !sh.backend && !sh.listedAt?.npc) return;
    const st = this.state;
    if (now >= (st.nextSpawnAt || 0)) {
      // 第一次一次補齊，不逐一記錄
      const first = !this.list.length;
      const added = this.fillSlots(now, { silent: first });
      if (first && added) this.game.log(`🏴‍☠️ 地圖上有 ${added} 個 NPC 勢力據點（所有倖存者看到的相同）`, 'danger');
      st.nextSpawnAt = now + 60000;
    }
    this.list.forEach((n) => {
      // 傷亡人員逐漸補回
      if (n.wounded > 0) {
        n.healAt = n.healAt || now + NPC_CONFIG.woundHealMs;
        while (n.wounded > 0 && now >= n.healAt) {
          n.wounded = Math.max(0, n.wounded - NpcSystem.healStep(this.fullCount(n)) + 1e-9);
          n.healAt += NPC_CONFIG.woundHealMs;
        }
        if (!n.wounded) n.healAt = 0;
      }
      // v18：等級固定；累積的物資隨時間增加
      if (n.sid) n.level = NPC_BASE.level;
      this.refreshStock(n, now);
      if (n.trip) this.checkCrossings(n, now);
      // 掠奪隊抵達時立即交戰，之後返回據點
      if (n.trip?.kind === 'raid' && !n.trip.resolved && now >= this.arriveAt(n.trip)) {
        n.trip.resolved = true;
        // 這次防守的戰鬥明細記在避難所紀錄裡
        const holder = { battleIds: [] };
        this.game.combat.within(holder, () => this.resolveIncoming(n, n.trip, now, holder));
      }
      if (!this.list.includes(n)) return;
      if (n.trip && now >= n.trip.endAt) this.finishTrip(n, now);
      // 有傷員時要先治療（補回人手）才會外出探索或掠奪
      if (n.wounded > 0) return;
      if (!n.trip && now >= n.nextRaidAt) this.launchRaid(n, now);
      if (!n.trip && now >= n.nextExploreAt) this.launchExplore(n, now);
    });
  }

  /**
   * 攻打據點（守軍 NPC_BASE.guards 名）時擊倒的人數換算成據點傷亡：
   * 擊倒幾名守軍，下次攻打就只少幾名（不再加倍扣除）。
   */
  assaultWound(n, kills, now = Date.now()) {
    const full = this.fullCount(n);
    return this.wound(n, Math.min(kills * NpcSystem.healStep(full), full), now);
  }

  /** NPC 人員傷亡（依 woundHealMs 逐一補回） */
  wound(n, count, now = Date.now()) {
    if (count <= 0) return;
    n.wounded = Math.min(this.fullCount(n), (n.wounded || 0) + count);
    if (!n.healAt || n.healAt < now) n.healAt = now + NPC_CONFIG.woundHealMs;
    const full = this.fullCount(n);
    return this.push(n, (d) => {
      NpcSystem.healTo(d, now, full);
      d.wounded = Math.min(full, (d.wounded || 0) + count);
      if (!d.healAt || d.healAt < now) d.healAt = now + NPC_CONFIG.woundHealMs;
    });
  }

  /** 掠奪隊被擊退、被攔截：v18 等級固定，改為據點損失 1 名人手（需要時間補回） */
  levelDown(n, by = 1) {
    if (!n.sid) { n.level = Math.max(1, (n.level || 1) - by); return null; }
    return this.wound(n, by);
  }

  /** NPC 物資增減（掠奪所得、被屍群破壞） */
  addResources(n, delta = {}, coins = 0) {
    if (!n.sid) {
      Object.entries(delta).forEach(([k, v]) => { n.resources[k] = Math.max(0, (n.resources[k] || 0) + v); });
      n.coins = Math.max(0, (n.coins || 0) + coins);
      return;
    }
    n.resDelta = n.resDelta || {};
    Object.entries(delta).forEach(([k, v]) => { n.resDelta[k] = (n.resDelta[k] || 0) + v; });
    n.coinDelta = (n.coinDelta || 0) + coins;
    this.refreshStock(n);
    this.push(n, (d) => {
      d.res = d.res || {};
      Object.entries(delta).forEach(([k, v]) => { d.res[k] = (d.res[k] || 0) + v; });
      d.coins = (d.coins || 0) + coins;
    });
  }


  /** 偵查等級（研究「偵查」）：越高可得知越詳細的 NPC 情報 */
  intel() {
    return this.game.research.level('s_recon');
  }

  /**
   * 依偵查等級顯示的 NPC 情報。
   *  0：只知道名稱；1：大約等級；3：確切等級、守軍與傷亡、累積天數；5：大約累積物資；7：確切累積物資與建議戰力；9：下次掠奪時間；11：圍牆與防禦火力
   */
  intelView(n, now = Date.now()) {
    const lv = this.intel();
    const approx = (v, step) => `約 ${Math.max(0, Math.round(v / step) * step)}`;
    const low = Math.max(1, Math.floor((n.level - 1) / 5) * 5 + 1);
    const view = {
      lv,
      level: lv >= 3 ? `Lv${n.level}` : lv >= 1 ? `Lv${low}～${low + 4}` : 'Lv?',
      levelShort: lv >= 3 ? `Lv${n.level}` : lv >= 1 ? `Lv${low}+` : 'Lv?',
      garrison: null,
      wounded: null,
      siege: null,
      resources: null,
      coins: null,
      power: null,
      nextRaid: null,
      accum: null,
    };
    this.refreshStock(n, now);
    if (lv >= 3) {
      const g = this.garrison(n, { assault: true });
      view.accum = n.accum || 0;
      view.garrison = g;
      view.wounded = 0; // v19.21：攻打時守軍永遠滿編，不顯示傷亡
    }
    if (lv >= 5) {
      view.resources = Object.entries(n.resources).filter(([, v]) => v > 0).map(([k, v]) => [k, lv >= 7 ? `${Math.floor(v)}` : approx(v, 50)]);
      view.coins = lv >= 7 ? `${n.coins}` : approx(n.coins, 100);
    }
    if (lv >= 7) view.power = this.displayPower(n);
    if (lv >= 9) view.nextRaid = Math.max(0, n.nextRaidAt - now);
    if (lv >= 11) view.defense = this.defense(n); // v15.10：圍牆耐久與防禦火力
    return view;
  }

  /** 玩家據點看起來的防禦強度（防禦塔與駐守人員的武器）；NPC 不知道據點還有沒有彈藥 */
  baseDefense(base) {
    const g = this.game;
    const guards = g.territory.garrison(base).list.reduce((s, sv) => s + g.survivors.stats(sv, sv.equipment?.weapon ? 'ranged' : 'melee').power, 0);
    return g.siege.of(base.id).defenseDps({ apparent: true, raw: true }) * 8 + guards;
  }

  /**
   * NPC 行程：自動判斷玩家據點的警戒範圍是否有威脅——防禦強過自己就繞路，
   * 否則直接穿過（若該據點有駐守人員會遭到攻擊）。
   * @param {string} [targetBaseId] 掠奪目標（不繞開）
   */
  tripTimes(n, to, searchMs, targetBaseId = null) {
    const g = this.game;
    const power = this.power(n);
    const zones = g.state.bases.filter((b) => b.id !== targetBaseId).map((b) => ({
      base: b, lat: b.lat, lon: b.lon, r: g.territory.alertRadius(b), defense: this.baseDefense(b),
    }));
    const avoid = zones.filter((z) => z.defense > power * 0.7);
    const from = { lat: n.lat, lon: n.lon };
    const path = planRoute(from, to, avoid);
    const dist = pathLength(path);
    const through = zones.filter((z) => !avoid.includes(z) && g.territory.garrison(z.base).count > 0);
    const back = [...path].reverse();
    const crossingsList = [
      ...crossings(path, through).map(({ index, at }) => ({ baseId: through[index].base.id, at, leg: 'out', done: false })),
      ...crossings(back, through).map(({ index, at }) => ({ baseId: through[index].base.id, at, leg: 'back', done: false })),
    ];
    const travelMs = Math.round((dist / 1000) * NPC_CONFIG.walkMinPerKm * 60000);
    return {
      travelMs, searchMs, distanceM: Math.round(dist), path, crossings: crossingsList, avoided: avoid.length,
    };
  }

  /** NPC 隊伍穿過有駐守人員的玩家據點範圍：駐守人員主動攻擊 */
  checkCrossings(n, now) {
    const trip = n.trip;
    for (const c of trip?.crossings || []) {
      const ratio = trip.distanceM ? c.at / trip.distanceM : 0;
      const at = c.leg === 'out' ? trip.startAt + trip.travelMs * ratio : trip.startAt + trip.travelMs + trip.searchMs + trip.travelMs * ratio;
      if (c.done || at > now) continue;
      c.done = true;
      const g = this.game;
      const base = g.shelter.base(c.baseId);
      const guards = base ? g.territory.garrison(base).list : [];
      if (!guards.length) continue;
      const enemies = Array.from({ length: Math.min(4, 2 + Math.floor(n.level / 8)) }, () => g.combat.createEnemy('raider', n.level));
      const result = g.combat.simulate(guards, enemies, { title: `🏴‍☠️ 攔截 NPC「${n.name}」的隊伍` });
      g.combat.applyOutcome(guards, result, now);
      if (result.victory) {
        g.log(`🛡️「${base.name}」的駐守人員擊退了路過的「${n.name}」隊伍`, 'success');
        g.toast(`🛡️「${base.name}」擊退了路過的「${n.name}」隊伍`, 'success');
        n.trip = null;
        this.levelDown(n);
        g.bus.emit('npcs:changed');
        return;
      }
      g.log(`⚠️「${n.name}」的隊伍強行穿過「${base.name}」的警戒範圍`, 'danger');
    }
  }

  launchExplore(n, now) {
    n.nextExploreAt = now + rand(NPC_CONFIG.exploreEveryMs);
    // v18：只在據點的採集範圍內（封鎖範圍外）採集
    const targets = this.game.state.map.pois.filter((p) => !this.game.shelter.baseAtPoi(p.id)
      && POI_TYPES[p.type] && !this.game.poiShare.view(p, now).empty
      && haversine(n.lat, n.lon, p.lat, p.lon) <= NPC_BASE.gatherM
      && !this.blockerOf(p));
    const poi = pick(targets);
    if (!poi) return;
    const t = this.tripTimes(n, poi, NPC_CONFIG.searchMs);
    n.trip = {
      kind: 'explore', poiId: poi.id, target: poi.name, from: { lat: n.lat, lon: n.lon }, to: { lat: poi.lat, lon: poi.lon },
      startAt: now, endAt: now + t.travelMs * 2 + t.searchMs, ...t,
    };
  }

  /** 屍潮期間（夜晚）不出動；文明度越高越常來 */
  launchRaid(n, now) {
    n.nextRaidAt = now + this.raidDelay();
    if (this.game.time.siegeTime(now)) return;
    const bases = this.game.state.bases;
    if (!bases.length) return;
    // 盡量避免多個 NPC 同時攻打玩家：已經有掠奪隊在路上時大多會放棄，玩家文明度很高時才比較常發生
    if (!this.allowConcurrentRaid(now)) return;
    // 等級差太大不出手：避免高等 NPC 一面倒地掠奪等級低很多的玩家
    if (n.level > this.raidLevelCap()) return;
    const base = pick(bases);
    const t = this.tripTimes(n, base, 0, base.id);
    // 掠奪避難所的移動時間較長，讓玩家有時間準備防守
    t.travelMs = Math.round(Math.max(t.travelMs * RAID_TRAVEL.npcMul, RAID_TRAVEL.minMin * 60000));
    // v15.10：偵查 Lv15：NPC 掠奪隊的行軍時間 +10%（多一點準備時間）
    if (this.intel() >= 15) t.travelMs = Math.round(t.travelMs * 1.1);
    // v15.10：現實凌晨（台灣時間 00:00～08:00）每位玩家每 3 小時最多被掠奪一次（出發或抵達落在這段時間都算）
    const night = npcQuietSpan(now, now + t.travelMs);
    if (night && now - (this.game.state.npcNightRaidAt || 0) < NPC_QUIET.gapMs) return;
    if (night) this.game.state.npcNightRaidAt = now;
    // 抵達時若在屍潮時段（22:00～06:00），NPC 會放棄這次掠奪
    n.trip = {
      kind: 'raid', baseId: base.id, target: base.name, from: { lat: n.lat, lon: n.lon }, to: { lat: base.lat, lon: base.lon },
      startAt: now, endAt: now + t.travelMs * 2, ...t,
    };
    const eta = `約 ${Math.max(1, Math.round(t.travelMs / 60000))} 分鐘後抵達`;
    this.game.log(`🏴‍☠️「${n.name}」的掠奪隊正朝「${base.name}」前進！（${eta}）`, 'danger');
    this.game.toast(`🏴‍☠️「${n.name}」（${this.intelView(n).levelShort}）的掠奪隊正朝「${base.name}」前進！（${eta}）`, 'danger');
  }

  /** 會掠奪這位玩家的 NPC 等級上限：倖存者中等級最高 6 人的平均等級 × 倍率（倍率隨等級提高，最多高出 20 級） */
  raidLevelCap() {
    const top = this.game.state.survivors.map((s) => s.level).sort((a, b) => b - a).slice(0, 6);
    const avg = top.length ? top.reduce((a, b) => a + b, 0) / top.length : 1;
    const c = NPC_CONFIG;
    const m = c.raidLevelMul || { base: 99, perLevel: 0 };
    // 至少比平均等級高 2 級（新手也會遇到同等級的 NPC）
    return Math.floor(Math.max(avg + 2, Math.min(avg * (m.base + m.perLevel * avg), avg + (c.raidLevelGap ?? 99))) + 1e-9);
  }

  /** 正在前往玩家據點的 NPC 掠奪隊數量 */
  activeRaids(now = Date.now()) {
    return this.list.filter((m) => m.trip?.kind === 'raid' && !m.trip.resolved && !m.trip.hidden && now < m.trip.endAt).length;
  }

  /** 已經有掠奪隊時，是否還要再發動（機率很低，文明度很高時才提高） */
  allowConcurrentRaid(now = Date.now()) {
    const active = this.activeRaids(now);
    if (!active) return true;
    const civ = this.game.civilization.value();
    const c = NPC_CONFIG;
    const p = civ < c.concurrentCiv ? c.concurrentChance : Math.min(c.concurrentMax, c.concurrentChance + (civ - c.concurrentCiv) / 1000);
    return chance(p / active);
  }

  /** NPC 行程抵達目的地的時間 */
  arriveAt(trip) {
    return trip.startAt + trip.travelMs;
  }

  finishTrip(n, now = Date.now()) {
    const trip = n.trip;
    n.trip = null;
    // 回到據點後先休息一段時間，不會一直外出
    n.nextExploreAt = Math.max(n.nextExploreAt || 0, now + rand(NPC_CONFIG.exploreEveryMs));
    if (trip.kind === 'explore' && !trip.recalled) {
      const poi = this.game.state.map.pois.find((p) => p.id === trip.poiId);
      const at = this.arriveAt(trip);
      // 探索途中遭遇殭屍：可能有人受傷，要治療（補回人手）後才能再外出
      if (poi) {
        const night = this.game.time.phase(at).zombies ? 1.6 : 1;
        if (chance(NPC_CONFIG.exploreInjuryChance * this.game.zombies.encounterMul(poi.lat, poi.lon) * night)) this.wound(n, chance(0.3) ? 2 : 1, now);
      }
      const view = poi && this.game.poiShare.view(poi, at);
      if (!poi || view.empty) return;
      // v18：帶回的物資已計入每天的累積量（所有玩家相同），這裡只標記建築被搜過
      // NPC 探索過的建築（自己的地圖）：恢復時間內沒有物資
      this.game.poiShare.markNpc(poi, at + (trip.searchMs || 0), n.name);
      this.game.bus.emit('map:changed');
    }
  }

  /** NPC 掠奪隊抵達玩家據點 */
  resolveIncoming(n, trip, now, holder = null) {
    const g = this.game;
    const base = g.shelter.base(trip.baseId);
    const arrive = this.arriveAt(trip);
    if (!base) return;
    if (g.time.siegeTime(arrive)) {
      g.log(`🏴‍☠️「${n.name}」的掠奪隊見屍潮來襲，撤退了`, 'info');
      g.shelter.recordRetreat(base, `NPC「${n.name}」（${this.intelView(n).levelShort}）`);
      return;
    }
    // 1. 掠奪者要先打破圍牆，期間防禦設施持續射擊
    const all = this.garrison(n);
    const raiders = all.length;
    const siege = g.siege.of(base.id);
    const wallBefore = g.shelter.wallHp(base);
    // 友好玩家的協防隊：守城時一起射擊，圍牆被打破後一起迎戰
    const isHome = g.shelter.isPrimary(base);
    // v15.3.1：防禦範圍涵蓋這裡的好友，防禦設施也會協助（kind cover）
    const helpers = isHome ? g.assist.incoming().filter((h) => h.kind === 'team' || h.kind === 'cover') : [];
    const allies = isHome ? g.assist.allyUnits() : [];
    const helpDps = helpers.reduce((s, h) => s + (h.dps || 0), 0);
    const severeBefore = new Set(g.state.survivors.filter((sv) => sv.severe).map((sv) => sv.id));
    // 防守前的生命：結算傷勢時只列出這次真的受傷的人（升級或原本就沒滿血都不算）
    const hpBefore = new Map(g.state.survivors.map((sv) => [sv.id, g.survivors.hpOf(sv)]));
    const as = g.combat.wallAssault(all, wallBefore, siege.defenseDps({ raw: true }) * (1 + g.research.bonus('raidDefensePct')) + helpDps);
    // v15.10：不在線（畫面沒開）超過 30 分鐘：圍牆與資源損失減半
    const offline = arrive - (g.state.activeAt || arrive) > NPC_OFFLINE_RAID.afterMs;
    base.wallHp = Math.max(0, offline ? Math.round(wallBefore - (wallBefore - as.wallLeft) * NPC_OFFLINE_RAID.lossMul) : as.wallLeft);
    // 守城時：近戰防守的人會受傷，對方有遠程武器時遠程防守的人也可能中彈
    const wallGuards = [...siege.guards().map((x) => x.sv), ...base.defenses.map((d) => g.shelter.towerGuard(d)).filter(Boolean)];
    g.combat.wallDefenseHurt([...new Set(wallGuards)], all, as.sec, '守城對抗 NPC 掠奪時受傷');
    const enemies = as.alive;
    const defenders = this.defenders(base);
    // 2. 圍牆被打破後，與據點中的人員交戰；打贏才能掠奪
    let victory = !as.breached;
    let result = null;
    if (as.breached && (defenders.length || allies.length)) {
      result = g.combat.simulate(defenders, enemies, { firstStrikeBonus: base.facilities.watchtower.level * 0.04, allies, title: `🛡️ 防守 NPC「${n.name}」的掠奪` });
      g.combat.applyOutcome(defenders, result, now, { homeDefense: true });
      victory = result.victory;
    }
    const label0 = `NPC「${n.name}」`;
    const helperNames = Object.fromEntries(helpers.map((h) => [h.id, h.name]));
    const helperSum = AssistSystem.summarize(result ? result.team : [], helperNames);
    helpers.forEach((h) => { if (!helperSum[h.id]) helperSum[h.id] = { name: h.name, kills: 0, units: [] }; });
    const assistNote = g.assist.recordRaid(base, label0, victory, helperSum);
    const kills = as.killed + (result?.kills.length || 0);
    // NPC 的傷亡：被防禦設施或防守人員擊倒的掠奪者，需要時間補回
    this.wound(n, Math.min(kills, this.fullCount(n)), now);
    const label = `NPC「${n.name}」（${this.intelView(n).levelShort}）`;
    if (victory) {
      const injured = ShelterSystem.newlySevere(severeBefore, defenders);
      const participants = [...new Set([...wallGuards, ...(as.breached ? defenders : [])])];
      const reward = this.raidReward(n, all, as, result, participants, severeBefore, hpBefore);
      g.state.stats.battlesWon += 1;
      g.state.stats.npcHunts = (g.state.stats.npcHunts || 0) + 1; // v18.1：委託「獵殺掠奪者」
      const how = !as.breached
        ? (enemies.length ? `圍牆撐住了 ${as.sec} 秒，掠奪隊放棄撤退` : '防禦設施在圍牆被打破前擊退了掠奪隊')
        : `圍牆被打破，防守人員（${defenders.map((d) => d.name).join('、')}）擊退了掠奪隊`;
      const entry = g.shelter.recordDefense({ battleIds: holder?.battleIds,
        base, attacker: label, success: true, kills, injured, wallLost: as.wallLost, note: [how, assistNote].filter(Boolean).join('。'), reward,
      });
      g.toast(`🛡️「${base.name}」擊退了「${n.name}」的掠奪隊！`, 'success');
      g.bus.emit('raid:result', entry);
      this.levelDown(n);
      g.bus.emit('npc:raid', { npcId: n.id, baseId: base.id, victory: true });
      return;
    }
    void raiders;
    // 掠奪成功：搶走資源與部分金錢，圍牆受損
    const res = g.state.resources;
    const stolen = {};
    RESOURCE_KEYS.forEach((k) => {
      stolen[k] = Math.floor(g.shelter.exposed(k) * NPC_CONFIG.raidStealPct * (offline ? NPC_OFFLINE_RAID.lossMul : 1)); // 地窖裡的搶不走
      res[k] -= stolen[k];
    });
    const coins = Math.floor(g.shelter.exposed('coins') * 0.1 * (offline ? NPC_OFFLINE_RAID.lossMul : 1));
    g.state.player.coins -= coins;
    this.addResources(n, stolen, coins);
    g.state.stats.battlesLost += 1;
    const damaged = siege.damageBuildings(base);
    g.shelter.recordDefense({ battleIds: holder?.battleIds,
      base, attacker: label, success: false, lost: stolen, coins, kills, damaged, injured: ShelterSystem.newlySevere(severeBefore, defenders),
      wallLost: Math.max(0, wallBefore - base.wallHp), note: [`圍牆被打破；${offline ? '（你不在線，損失減半）' : ''}${defenders.length || allies.length ? `防守人員（${[...defenders.map((d) => d.name), ...allies.map((a) => a.name)].join('、')}）戰敗` : '據點裡沒有人可以防守'}`, assistNote].filter(Boolean).join('。'),
    });
    const total = Object.values(stolen).reduce((s, v) => s + v, 0);
    g.toast(`💀「${n.name}」掠奪了「${base.name}」！搶走 ${total} 單位物資`, 'danger');
    g.bus.emit('npc:raid', {
      npcId: n.id, baseId: base.id, victory: false, stolen, coins,
    });
  }

  /**
   * 擊退掠奪隊的獎勵（只給防守方）：賞金、被擊倒的掠奪者遺落的裝備、參與防守的人的經驗。
   * @returns {{coins:number, gear:object[], xp:object[], hurt:object[], level:number, npc:string}}
   */
  raidReward(n, all, as, result, participants, severeBefore, hpBefore = new Map()) {
    const g = this.game;
    const R = NPC_CONFIG.raidReward;
    // 被擊倒的掠奪者：守城時被防禦設施擊倒的，加上破牆後戰鬥中被擊倒的
    const downed = [...all.filter((e) => !as.alive.includes(e)), ...(result?.kills || [])];
    const coins = Math.round(downed.length * n.level * R.bounty);
    if (coins) g.state.player.coins += coins;
    const boost = 0.3 + zoneAt(n.lat, n.lon).rarityBoost;
    const gear = [];
    downed.forEach((e) => {
      if (!chance(e.enemyId === 'raiderChief' ? R.chiefGear : R.raiderGear)) return;
      const item = g.equipment.generate({ level: n.level, boost });
      const kept = g.equipment.addItem(item, '掠奪隊遺落') !== false;
      gear.push({ name: item.name, rarity: item.rarity, chief: e.enemyId === 'raiderChief', kept });
    });
    // 傷勢（在發經驗前計算，避免升級拉高生命上限被誤判）：重傷、交戰中被擊倒、或生命比防守前少
    const downIds = new Set((result?.team || []).filter((u) => u.down).map((u) => u.id));
    const hurt = participants.filter((sv) => !severeBefore.has(sv.id)
      && (sv.severe || downIds.has(sv.id) || g.survivors.hpOf(sv) < (hpBefore.get(sv.id) ?? Infinity) - 0.5))
      .map((sv) => ({ name: sv.name, severe: !!sv.severe, down: downIds.has(sv.id), pct: Math.round((g.survivors.hpOf(sv) / g.survivors.maxHp(sv)) * 100) }));
    const xp = participants.map((sv) => {
      const amount = Math.round(xpToNext(sv.level) * R.xpPct);
      const level = sv.level;
      g.survivors.gainXp(sv, amount);
      return { name: sv.name, level, xp: amount };
    });
    const list = [`💰${coins}`, ...gear.map((x) => `🎁${x.name}${x.kept ? '' : '（空間不足，留在原地）'}`)];
    g.log(`🛡️ 擊退「${n.name}」的獎勵：${list.join('、')}${xp.length ? `；${xp.length} 名防守人員獲得經驗` : ''}`, 'success');
    return {
      npc: n.name, level: n.level, raiders: all.length, downed: downed.length, coins, gear, xp, hurt,
    };
  }

  /** 防守的倖存者：避難所為所有在家的可行動人員；前哨站只有駐守瞭望塔的人 */
  defenders(base) {
    const g = this.game;
    const home = g.state.survivors.filter((s) => s.status === 'idle' && !s.severe);
    if (g.shelter.isPrimary(base)) return home.filter((s) => !g.survivors.isGarrisoned(s.id) || g.shelter.garrisonOf(s.id)?.base.id === base.id).slice(0, 6);
    return home.filter((s) => g.shelter.garrisonOf(s.id)?.base.id === base.id);
  }

  // ---------- 玩家攻打 ----------

  /** 探索系統結算「攻打 NPC 據點」 */
  resolveRaid(exp, at = exp.endAt) {
    const g = this.game;
    const n = this.get(exp.poiId);
    const members = exp.memberIds.map((id) => g.survivors.get(id)).filter(Boolean);
    const report = {
      id: uid('rp'), poiName: n ? `🏴‍☠️ ${n.name}` : 'NPC 據點', poiType: 'military', at: at,
      events: [...(exp.travelEvents || [])], resources: {}, items: [], blueprints: [],
      kills: exp.travelKills || 0, xp: exp.travelXp || 0, success: false, members: members.map((m) => m.name),
    };
    if (!n || !members.length) {
      report.events.push('🏚️ 抵達時據點已經人去樓空。');
      return report;
    }
    const enemies = this.garrison(n, { assault: true });
    report.events.push(`⚔️ 攻打「${n.name}」（Lv${n.level}）：守軍 ${enemies.length} 人`);
    // 1. 先打破 NPC 據點的圍牆：期間據點的防禦火力持續射擊，被擊倒的隊員重傷
    const df = this.defense(n);
    const attackers = members.map((m) => ({ sv: m, maxHp: Math.max(1, g.survivors.hpOf(m)), atk: g.survivors.stats(m).atk }));
    const as = g.combat.wallAssault(attackers, df.wall, df.dps);
    attackers.forEach((a) => {
      if (!as.alive.includes(a)) g.survivors.battleDown(a.sv, '在攻打 NPC 據點時被防禦火力擊倒', at, RALLY_XP.downPct);
      else g.survivors.setHp(a.sv, a.hp);
    });
    report.events.push(`🧱 攻擊圍牆 ${as.sec} 秒（耐久 ${df.wall}）${as.killed ? `，${as.killed} 名隊員被防禦火力擊倒` : ''}`);
    const fighters = as.alive.map((a) => a.sv);
    if (!as.breached || !fighters.length) {
      g.state.stats.battlesLost += 1;
      report.events.push(fighters.length ? '🧱 圍牆太堅固，久攻不下只好撤退' : '💀 隊員全被防禦火力擊倒，攻打失敗');
      return report;
    }
    // 2. 破牆後與守軍交戰
    const result = g.combat.simulate(fighters, enemies, { title: `⚔️ 攻打 NPC「${n.name}」（Lv${n.level}）` });
    // v19.21：攻打失敗不給任何經驗（倒下仍扣經驗）
    if (!result.victory) { result.xp = 0; result.noXp = true; }
    g.combat.applyOutcome(fighters, result, at, { attackXp: RALLY_XP });
    report.kills += result.kills.length;
    report.xp += result.xp;
    if (result.winBonus?.length) report.events.push(`🏆 勝利經驗：${result.winBonus.join('、')}`);
    if (!result.victory) {
      g.state.stats.battlesLost += 1;
      report.events.push('💀 攻打失敗，隊伍撤退！據點守備立即恢復，沒有獲得經驗。');
      return report;
    }
    // 勝利：v18 掠奪累積物資與金錢的 lootPct（不受運載量限制），據點被摧毀
    g.state.stats.battlesWon += 1;
    g.state.stats.npcHunts = (g.state.stats.npcHunts || 0) + 1; // v18.1：委託「獵殺掠奪者」
    report.success = true;
    // v15.11：研究「戰利品搜刮」提高搶到的物資與金錢
    const lootMul = 1 + g.research.bonus('battleLootPct');
    const lt = this.lootOf(n, at);
    const loot = Object.fromEntries(Object.entries(lt.mats).map(([k, v]) => [k, Math.floor(v * lootMul)]));
    report.resources = g.grant({ ...loot, coins: Math.floor(lt.coins * lootMul) });
    for (let i = 0; i < NPC_REWARD_MUL; i += 1) {
      if (!chance(0.6)) continue;
      const item = g.equipment.generate({ level: n.level, boost: 0.3 + zoneAt(n.lat, n.lon).rarityBoost });
      if (g.equipment.addItem(item, '攻打 NPC', members)) report.items.push(item);
    }
    const lockN = g.rebirth?.rollNpc() || 0;
    if (lockN) {
      g.rebirth.addLocks(lockN);
      report.locks = lockN;
      report.events.push(`🔒 在據點的保險箱裡找到「就是要鎖你」×${lockN}`);
    }
    report.events.push(`🏆 攻陷「${n.name}」，據點被摧毀！`);
    g.log(`🏆 攻陷 NPC 據點「${n.name}」`, 'success');
    this.destroy(n, at);
    return report;
  }

  destroy(n, now = Date.now()) {
    this.state.list = this.list.filter((x) => x.id !== n.id);
    n.gone = true;
    const respawnAt = now + NPC_BASE.respawnMs;
    // 共用 NPC：所有玩家的地圖上一起消失，24 小時後在別處出現新的據點
    const r = n.sid && this.push(n, (d) => {
      if (d.ident !== n.ident || (d.dc || 0) !== n.dc) return false;
      d.destroyed = { at: now, respawnAt };
      d.dc = n.dc + 1;
      return true;
    });
    const sh = this.game.shared;
    if (r && sh) {
      // 本機先反映（伺服器確認前也不會再出現）
      const obj = sh.cache.get(`npc:${n.sid}`);
      if (!obj || (obj.data?.dc || 0) === n.dc) {
        sh.cache.set(`npc:${n.sid}`, {
          kind: 'npc', id: n.sid, ver: obj?.ver || 0, data: { ...(obj?.data || { ident: n.ident }), dc: n.dc + 1, destroyed: { at: now, respawnAt } },
        });
      }
    }
    this.game.bus.emit('npcs:changed');
  }

  /** 地圖顯示：所有 NPC 行程（含掠奪隊） */
  trips(now = Date.now()) {
    // 被擊敗後撤回的隊伍（hidden）仍顯示移動，但不能再被攔截
    return this.list.filter((n) => n.trip && n.trip.endAt > now).map((n) => ({ npc: n, trip: n.trip, p: tripProgress(n.trip, now) }));
  }
}
