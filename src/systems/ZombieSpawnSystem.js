import { SUPPLIES, SUPPLY_KEYS } from '../config/supplies.js';
import { MAX_TEAM_SIZE } from '../config/constants.js';
import { HORDE } from '../config/roads.js';
import { worldNodes, fromM } from '../map/roads.js';
import {
  HordeSim, HordeForecast, HORDE_STEP_MS, legPos, headingText,
} from './hordeSim.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { zoneAt, ZONES } from '../config/zones.js';
import { pickSupply } from './LootStock.js';
import {
  ALL_ENEMIES, BOSSES, ZOMBIE_VS_SURVIVOR, NIGHT_MUL, MAP_GROUP_MUL, BUILDING_ZONE, DAY_ZONE, mulOf,
} from '../config/enemies.js';
import {
  withSeed,
  chance, pick, randInt, uid, weightedPick, haversine, offsetLatLon, randFloat, unitPower,
} from '../utils/math.js';
import { seeded, seedOf } from '../multiplayer/worldGrid.js';
import { WORLD_CENTER } from '../config/world.js';
import { WorldEventSystem } from './WorldEventSystem.js';

/**
 * v19.28：遊蕩屍群：依「第幾處＋輪次＋代數」決定（所有玩家看到相同的屍群、路線與合併，見 hordeSim.js），
 * 被擊退或打傷的狀態寫入共用物件 zk:w<第幾處>_<輪次>，大家同步。
 */
/** 建議戰力 ÷ 敵人戰力總和（依殭屍等級；實際戰鬥模擬約六成勝率） */
const POWER_K = [[11, 0.58], [26, 0.57], [34, 0.72], [42, 0.82], [49, 1.05]];
/** v15.11：夜間地圖殭屍群依區域的等級範圍（對齊控制點守軍），人數另見 HORDE.sizeMul */
export const NIGHT_GROUP_LEVEL = { safe: [8, 12], normal: [15, 20], alert: [22, 27], danger: [30, 35], lethal: [38, 43], abyss: [45, 50] };
/** v15.11：夜間 Boss：等級＝該區上限＋levelPlus，另帶 minions 隻同區普通殭屍 */
export const NIGHT_BOSS = { levelPlus: 5, minions: [4, 6] };
/** v15.11：夜間殭屍群的裝備掉落倍率與品級加成 */
export const NIGHT_GROUP_DROP = { chanceMul: 2, boost: 0.15 };

export const SHARED_ZOMBIES = {
  cellKm: 0.6,
  /** 共用紀錄的大格子（公里） */
  groupKm: 3,
  /** 顯示避難所周圍多遠的殭屍群（公里） */
  radiusKm: 2.2,
};

/**
 * 地圖殭屍生成：依區域危險度、日夜時段定時刷新殭屍群，
 * 玩家可派隊伍主動攻擊以獲得經驗、材料與裝備。
 */
const trimParts = (parts, max) => {
  let over = parts.reduce((t, x) => t + x.count, 0) - max;
  const out = parts.map((x) => ({ ...x }));
  // 從最後加入的開始扣
  for (let i = out.length - 1; i >= 0 && over > 0; i -= 1) { const n = Math.min(out[i].count, over); out[i].count -= n; over -= n; }
  return out.filter((x) => x.count > 0);
};

export class ZombieSpawnSystem {
  constructor(game) {
    this.game = game;
    game.shared?.watch('zk', 5);
    game.bus?.on?.('shared:changed', () => this.applyShared());
  }

  get groups() {
    return this.game.state.map.zombieGroups;
  }

  /** 區域危險度：建築類型 + 所在區域（安全區～深淵區）+ 距離避難所（越遠越危險） */
  areaDanger(poi) {
    const sh = this.game.shelter.primary();
    const base = Math.max(1, POI_TYPES[poi.type].danger + zoneAt(poi.lat, poi.lon).danger);
    if (!sh) return base;
    const km = haversine(sh.lat, sh.lon, poi.lat, poi.lon) / 1000;
    return base + Math.min(2, Math.floor(km / 0.6));
  }

  /** 區域敵人等級：區域危險度 + 文明度加成（不隨天數成長） */
  areaLevel(poi) {
    return Math.max(1, Math.round(this.areaDanger(poi) * 1.5 - 1) + this.game.civilization.levelBonus());
  }

  update(now) {
    const map = this.game.state.map;
    if (!map.pois.length) return;
    // 每 30 秒重新整理一次（和推算的時間格對齊，不需要網路）
    if (Math.floor(now / HORDE_STEP_MS) === Math.floor((map.lastZombieRefresh || 0) / HORDE_STEP_MS)) return;
    map.lastZombieRefresh = now;
    this.refresh(now);
  }

  /**
   * 遊蕩屍群：每輪（HORDE.lastMs）全圖重新分布 HORDE.count 群，白天夜晚都在；沿道路移動、靠近時合併，
   * 被擊退後 HORDE.respawnMs、被合併後 HORDE.refillMs 在別的路口出現新的一群（所有玩家相同）。
   */
  refresh(now = Date.now()) {
    const map = this.game.state.map;
    const list = this.hordes(now);
    const key = list.map((g) => `${g.id}:${g.count}:${g.boss ? 1 : 0}`).join(',');
    map.zombieGroups = list;
    map.zombieNight = null;
    if (key !== this.hordeKey) {
      this.hordeKey = key;
      this.game.bus.emit('map:changed');
    }
  }

  /** 目前是第幾輪 */
  static hordeRound(now) {
    const e = Math.floor(now / HORDE.lastMs);
    return { e, start: e * HORDE.lastMs, end: (e + 1) * HORDE.lastMs };
  }

  /** 產生第 slot 處、第 gen 代的屍群（決定性） */
  spawnHorde(e, slot, gen, used) {
    const nodes = worldNodes();
    const id = `zw_${slot}_${e}_${gen}`;
    const g = seeded(`zw:${slot}:${e}:${gen}`, () => {
      let k = randInt(0, nodes.length - 1);
      for (let t = 0; t < nodes.length && used.has(nodes[k].key); t += 1) k = (k + 1) % nodes.length;
      const n = nodes[k];
      const ll = fromM(n.x, n.y);
      const zone = zoneAt(ll.lat, ll.lon);
      const d = Math.max(0, zone.danger);
      let enemyId = weightedPick({
        walker: 6, infected: 4, berserker: 1 + d, mutant: d * 0.7,
      });
      if (chance(zone.danger >= 1 ? 0.18 : zone.danger === 0 ? 0.04 : 0)) enemyId = 'nightStalker';
      const bossAt = zone.danger >= 1 && chance(0.06 + d * 0.02);
      const bossId = pick(Object.keys(BOSSES).sort());
      const [lo0, hi0] = NIGHT_GROUP_LEVEL[zone.id] || [1, 5];
      const level = randInt(lo0, hi0);
      const base = Math.max(1, Math.round(randInt(1, 2 + d + 1) * this.encounterMul(ll.lat, ll.lon) * HORDE.sizeMul));
      return {
        node: n.key, zone: zone.id, enemyId, bossAt, bossId, level, hi: hi0, base,
        elite: zone.danger >= 0 && chance(0.05 * (2 + d)),
        minions: randInt(NIGHT_BOSS.minions[0], NIGHT_BOSS.minions[1]),
        minionId: weightedPick({ walker: 6, infected: 4, berserker: 1 + d }),
      };
    });
    // 路線用獨立的亂數
    let s = seedOf(`zwp:${id}`) >>> 0;
    const rnd = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return { ...g, id, solo: g.bossAt, rnd };
  }

  /** 推算到 now 為止的屍群（紀錄沒變時接著上次的結果往下算） */
  simAt(now) {
    const { e, start, end } = ZombieSpawnSystem.hordeRound(now);
    const recs = Array.from({ length: HORDE.count }, (_, slot) => this.hordeRec(`w${slot}_${e}`));
    const sig = `${e}|${recs.map((r) => (r?.k ? Object.entries(r.k).map(([k, v]) => `${k}:${v}`).sort().join() : '')).join('|')}`;
    const c = this.simCache;
    if (c && c.sig === sig && c.sim.t <= now) return c.sim.run(now);
    const sim = new HordeSim({
      start,
      end,
      spawn: (slot, gen, used) => this.spawnHorde(e, slot, gen, used),
      kills: (slot) => recs[slot]?.k,
      night: (t) => !!this.game.time.phase(t)?.zombies,
    }).run(now);
    // 只保留現在的推算結果（查詢過去或未來的時間不影響）
    if (Math.abs(now - Date.now()) < 5000) this.simCache = { sig, sim };
    return sim;
  }

  /** 屍群目前（或某個時間）的位置與方向；不是遊蕩屍群時回傳 null */
  posAt(id, now = Date.now()) {
    const g = this.simCache?.sim.groups.find((x) => x.id === id);
    if (!g || now >= this.simCache.sim.end) return null;
    const p = legPos(g, now);
    return { ...fromM(p.x, p.y), node: p.node, leg: p.leg, heading: headingText(p.leg) };
  }

  /** 尋路用：隊伍經過各路段的時間會不會遇到屍群 */
  forecast(at = Date.now(), msPerM = 50, radius = 90) {
    const { sim } = this.simCache || {};
    const live = new Set((this.groups || []).map((x) => x.id));
    return new HordeForecast(sim ? sim.groups.filter((g) => live.has(g.id)) : [], at, msPerM, radius);
  }

  /** 最近的建築（掉落物參考；依路口記住） */
  poiNear(node, ll) {
    const { pois } = this.game.state.map;
    if (this.nearPois !== pois || this.nearCount !== pois.length) { this.nearPois = pois; this.nearCount = pois.length; this.nearMap = new Map(); }
    if (!this.nearMap.has(node)) {
      let poi = null;
      let best = Infinity;
      pois.forEach((p) => { const dd = haversine(p.lat, p.lon, ll.lat, ll.lon); if (dd < best) { best = dd; poi = p; } });
      this.nearMap.set(node, poi?.id || null);
    }
    return this.nearMap.get(node);
  }

  /** 目前所有的屍群（決定性；套用共用的擊退與傷亡紀錄） */
  hordes(now = Date.now()) {
    if (!worldNodes().length) return [];
    const { e, end } = ZombieSpawnSystem.hordeRound(now);
    const sim = this.simAt(now);
    const night = !!this.game.time.phase(now)?.zombies;
    const wxCount = WorldEventSystem.fx('nightCount', now);
    const wxLevel = WorldEventSystem.fx('nightLevel', now);
    const wxReward = WorldEventSystem.fx('killReward', now);
    return sim.groups.map((g) => {
      const rec = this.hordeRec(`w${g.slot}_${e}`);
      const killed = Number(rec?.k?.[g.id]) || 0;
      if (killed && killed <= now) return null;
      const p = legPos(g, now);
      const ll = fromM(p.x, p.y);
      const boss = night && g.bossAt;
      const burst = this.game.mapEvents?.burstMul?.(ll.lat, ll.lon, now) || 1;
      const levelOf = (x) => x.level + HORDE.levelPlus + wxLevel;
      let parts = g.parts.map((x) => {
        const n = Math.min(HORDE.sizeMax, Math.max(1, Math.round(x.base * (night ? HORDE.nightCount : 1) * wxCount * burst)));
        // 合併前就被打傷的部分
        const hurt = x.id === g.id ? 0 : Number(this.hordeRec(`w${x.id.split('_')[1]}_${e}`)?.c?.[x.id]) || 0;
        return { enemyId: x.enemyId, level: levelOf(x), elite: x.elite, count: Math.max(0, n - hurt) };
      });
      const kills = Number(rec?.c?.[g.id]) || 0;
      const total = parts.reduce((t, x) => t + x.count, 0);
      parts = trimParts(parts, Math.max(1, Math.min(g.parts.length > 1 ? HORDE.mergeMax : HORDE.sizeMax, total) - kills));
      const count = parts.reduce((t, x) => t + x.count, 0);
      const main = [...parts].sort((a, b) => b.count - a.count)[0];
      return {
        id: g.id,
        slot: g.slot,
        epoch: e,
        rec: `w${g.slot}_${e}`,
        node: p.node,
        poiId: this.poiNear(p.node, ll),
        lat: ll.lat,
        lon: ll.lon,
        enemyId: boss ? g.bossId : main.enemyId,
        zone: g.zone,
        count: boss ? 1 : count,
        level: boss ? g.hi + NIGHT_BOSS.levelPlus + HORDE.levelPlus + wxLevel : main.level,
        ...(boss ? { minions: Math.max(1, g.minions - kills), minionId: g.minionId, minionLv: levelOf(g) } : {}),
        ...(!boss && parts.length > 1 ? { parts } : {}),
        ...(g.parts.length > 1 ? { ids: g.parts.map((x) => x.id) } : {}),
        elite: !boss && parts.length === 1 && main.elite,
        boss,
        until: end,
        ...(wxReward !== 1 ? { reward: wxReward, moon: true } : {}),
      };
    }).filter(Boolean);
  }

  /** 某個屍群（可能已經被合併）在某個時間屬於哪一群 */
  groupAt(id, at = Date.now()) {
    const g = this.groups.find((x) => x.id === id || x.ids?.includes(id));
    return g || (String(id).startsWith('zw_') ? this.hordes(at).find((x) => x.id === id || x.ids?.includes(id)) : null) || null;
  }

  /** 屍群大小（大型、巨型；首領帶隊的不算） */
  static tierOf(g) {
    return g.boss || !g.node ? null : HORDE.tiers.find((t) => g.count >= t.min) || null;
  }

  /** 人數越多越強：生命與攻擊倍率（首領帶隊的不算） */
  static crowdMul(g) {
    return g.boss || !g.node ? 1 : 1 + (HORDE.crowd.per10 * Math.max(0, g.count - HORDE.crowd.from)) / 10;
  }

  /** 戰鬥中的敵人（合併的屍群保留各自的種類與等級） */
  enemiesOf(g) {
    const out = [];
    const list = g.parts?.length ? g.parts : [g];
    list.forEach((p) => {
      const mul = this.groupMul({ ...g, elite: p.elite });
      for (let i = 0; i < p.count; i += 1) out.push(this.game.combat.createEnemy(p.enemyId, p.level, p.elite, mul));
    });
    // v15.11：Boss 帶著同區的普通殭屍
    for (let i = 0; i < (g.minions || 0); i += 1) out.push(this.game.combat.createEnemy(g.minionId || 'walker', g.minionLv || g.level, false, this.groupMul({ ...g, boss: false, elite: false })));
    return out;
  }

  /** 建議戰力（約六成勝率） */
  powerOf(g) {
    const kOf = (lv) => {
      if (lv <= POWER_K[0][0]) return POWER_K[0][1];
      const i = POWER_K.findIndex(([l]) => lv <= l);
      if (i < 0) return POWER_K[POWER_K.length - 1][1];
      const [l0, k0] = POWER_K[i - 1];
      const [l1, k1] = POWER_K[i];
      return k0 + ((k1 - k0) * (lv - l0)) / (l1 - l0);
    };
    // 大群的總戰力換算會略為低估，另外校準
    return this.enemiesOf(g).reduce((t, e) => t + unitPower(e) * kOf(e.level || g.level), 0) * (ZombieSpawnSystem.tierOf(g) ? 1.07 : 1);
  }

  /** 金錢、經驗與材料的額外倍率（血月、大型屍群） */
  rewardMul(g) {
    return (g.reward || 1) * (1 + (ZombieSpawnSystem.tierOf(g)?.reward || 0));
  }

  /** 擊退與傷亡紀錄：共用紀錄＋自己這邊的紀錄（離線或還沒同步時） */
  hordeRec(id) {
    const sh = this.game.shared?.get('zk', id) || null;
    const loc = this.game.state.map.hordeRec?.[id] || null;
    if (!loc) return sh;
    if (!sh) return loc;
    const k = { ...(loc.k || {}), ...(sh.k || {}) };
    const c = { ...(loc.c || {}) };
    Object.entries(sh.c || {}).forEach(([g, n]) => { c[g] = Math.max(Number(c[g]) || 0, Number(n) || 0); });
    return { ...sh, k, c };
  }

  /** 自己這邊的紀錄（只保留最近 30 筆） */
  localRec(id, fn) {
    const map = this.game.state.map;
    map.hordeRec = map.hordeRec || {};
    const r = map.hordeRec[id] || { k: {}, c: {} };
    fn(r);
    map.hordeRec[id] = r;
    const keys = Object.keys(map.hordeRec);
    if (keys.length > 30) keys.slice(0, keys.length - 30).forEach((k) => delete map.hordeRec[k]);
  }

  /** 共用紀錄的編號 */
  recordId(gr) {
    return gr.rec || `w${gr.slot}_${gr.epoch}`;
  }

  /** 套用其他玩家的擊退與傷亡紀錄 */
  applyShared() {
    if (!this.game.state.map?.pois?.length) return;
    this.refresh(Date.now());
  }

  /** 屍群被擊退：從地圖移除並通知所有玩家（HORDE.respawnMs 後在別的路口出現新的一群） */
  killGroup(gr, by = '', at = Date.now()) {
    const map = this.game.state.map;
    map.zombieGroups = map.zombieGroups.filter((x) => x.id !== gr.id);
    if (gr.slot == null) return null;
    this.localRec(this.recordId(gr), (r) => { r.k[gr.id] = at; });
    const res = this.game.shared?.update('zk', this.recordId(gr), (d) => {
      const data = d || { k: {}, c: {} };
      data.k = data.k || {};
      if (data.k[gr.id]) return { fail: 'done' };
      data.k[gr.id] = at;
      data.b = data.b || {};
      data.b[gr.id] = String(by || '').slice(0, 16);
      return { data };
    }, { lat: WORLD_CENTER.lat, lon: WORLD_CENTER.lon });
    this.hordeKey = null;
    return res;
  }

  /** 屍群被打傷（攻擊失敗）：擊倒數同步 */
  hurtGroup(gr, kills) {
    if (gr.minions) gr.minions = Math.max(1, gr.minions - kills);
    else {
      gr.count = Math.max(1, gr.count - kills);
      if (gr.parts) gr.parts = trimParts(gr.parts, gr.count);
    }
    if (gr.slot == null || kills <= 0) return null;
    this.localRec(this.recordId(gr), (r) => { r.c[gr.id] = (Number(r.c[gr.id]) || 0) + kills; });
    return this.game.shared?.update('zk', this.recordId(gr), (d) => {
      const data = d || { k: {}, c: {} };
      data.c = data.c || {};
      if (data.k?.[gr.id]) return { fail: 'done' };
      data.c[gr.id] = (Number(data.c[gr.id]) || 0) + kills;
      return { data };
    }, { lat: WORLD_CENTER.lat, lon: WORLD_CENTER.lon });
  }

  /**
   * 區域安全程度對夜間殭屍的影響：越安全遇到的機率越低、殭屍越弱。
   * 安全區 ×0.4、一般區 ×0.6、警戒區 ×0.8、危險區 ×1.0、致死區 ×1.2、深淵區 ×1.5
   */
  encounterMul(lat, lon) {
    const z = zoneAt(lat, lon);
    return Math.min(1.5, Math.max(0.4, 0.6 + 0.2 * z.danger));
  }

  /**
   * 區域等級上限：越安全的區域殭屍越弱（白天、夜晚都適用）；午夜上限提高，但仍依區域拉開差距。
   * 安全區 3（午夜 4）、一般區 6（8）、警戒區 9（12）、危險區 12（16）、致死區 15（20）、深淵區 21（28），再加文明度加成。
   */
  zoneLevelCap(lat, lon, phase = null) {
    const z = zoneAt(lat, lon);
    const d = Math.max(-1, z.danger);
    return 3 + 3 * (d + 1) + (phase?.special ? 2 + Math.max(-1, d) + (d > 0 ? d : 0) : 0) + this.game.civilization.levelBonus();
  }

  /**
   * 殭屍等級：區域等級＋夜晚加成（午夜較高，加成依區域危險程度放大），並受區域上限限制。
   */
  nightLevel(poi, phase) {
    const z = zoneAt(poi.lat, poi.lon);
    const base = this.areaLevel(poi);
    const bonus = phase?.zombies ? Math.round(Math.max(0, phase.danger - 1) * 2 * (1 + Math.max(0, z.danger))) : 0;
    return Math.max(1, Math.min(base + bonus, this.zoneLevelCap(poi.lat, poi.lon, phase)));
  }

  /** 建築內遭遇的殭屍等級：夜晚等級＋高危險區的額外等級（上限也一起提高） */
  buildingLevel(poi, phase) {
    const z = zoneAt(poi.lat, poi.lon);
    const extra = BUILDING_ZONE.extraLevel[Math.min(3, Math.max(-1, z.danger || 0))] || 0;
    const base = this.areaLevel(poi) + extra;
    const bonus = phase?.zombies ? Math.round(Math.max(0, phase.danger - 1) * 2 * (1 + Math.max(0, z.danger))) : 0;
    // 白天：高危區的殭屍等級加成（上限一起提高）
    const day = phase && !phase.zombies ? DAY_ZONE.level[z.id] || 0 : 0;
    return Math.max(1, Math.min(base + bonus + day, this.zoneLevelCap(poi.lat, poi.lon, phase) + extra + day));
  }

  makeGroup(poi, phase, now) {
    const pt = POI_TYPES[poi.type];
    const danger = this.areaDanger(poi);
    const zone = zoneAt(poi.lat, poi.lon);
    let enemyId = weightedPick(pt.enemies);
    let boss = false;
    // 夜行者只出現在警戒區以上（一般區午夜才有少量），安全區不會出現
    const stalker = zone.danger >= 1 ? (phase.special ? 0.35 : 0.15) : zone.danger === 0 && phase.special ? 0.08 : 0;
    if (phase.zombies && chance(stalker)) enemyId = 'nightStalker';
    // Boss 只在警戒區以上的特殊建築
    if (pt.special && zone.danger >= 1 && chance(0.06 + danger * 0.01)) {
      enemyId = pick(Object.keys(BOSSES));
      boss = true;
    }
    const count = boss ? 1 : Math.max(1, Math.round(randInt(1, 2 + danger) * Math.min(1.6, phase.zombieMul * 0.8) * this.encounterMul(poi.lat, poi.lon)));
    const pos = offsetLatLon(poi.lat, poi.lon, randFloat(15, 60), randFloat(0, Math.PI * 2));
    return {
      id: uid('zg'),
      poiId: poi.id,
      lat: pos.lat,
      lon: pos.lon,
      enemyId,
      count,
      level: Math.round(this.nightLevel(poi, phase) * (boss ? 1.2 : 1)),
      elite: !boss && zone.danger >= 0 && chance(0.05 * danger),
      boss,
      spawnedAt: now,
    };
  }

  /** 夜晚地圖殭屍群的強度：一般、精英、Boss 依序更強，夜晚更危險的區域再加強 */
  groupMul(g) {
    const poi = this.game.state.map.pois.find((p) => p.id === g.poiId);
    const z = poi ? zoneAt(poi.lat, poi.lon) : { danger: 0 };
    // 越大的屍群越危險
    const tier = ZombieSpawnSystem.crowdMul(g);
    const night = this.game.time.phase()?.zombies ? { hp: NIGHT_MUL.hp + NIGHT_MUL.perDanger * Math.max(0, z.danger), atk: NIGHT_MUL.atk + NIGHT_MUL.perDanger * Math.max(0, z.danger) } : null;
    return mulOf(ZOMBIE_VS_SURVIVOR, night, g.node ? { hp: HORDE.statMul * tier, atk: HORDE.statMul * tier } : null, MAP_GROUP_MUL[g.boss ? 'boss' : g.elite ? 'elite' : 'normal']);
  }

  groupLabel(g) {
    const e = ALL_ENEMIES[g.enemyId];
    const t = ZombieSpawnSystem.tierOf(g);
    if (t || g.parts) {
      const lv = (g.parts || [g]).map((x) => x.level);
      const [lo, hi] = [Math.min(...lv), Math.max(...lv)];
      return `${g.moon ? '🌕' : ''}${t?.name || '混合屍群'} ×${g.count}（Lv${lo}${hi > lo ? `～${hi}` : ''}）`;
    }
    return `${g.moon ? '🌕' : ''}${g.elite ? '精英' : ''}${e.name} ×${g.count}（Lv${g.level}）${g.minions ? `＋${ALL_ENEMIES[g.minionId]?.name || '殭屍'} ×${g.minions}` : ''}`;
  }

  /**
   * 派隊攻擊殭屍群。
   * @returns {{ok:boolean, reason?:string, result?:object, loot?:object}}
   */
  /** 攻擊殭屍群（使用存檔種子） */
  attack(groupId, memberIds, opts = {}) {
    return withSeed(this.game.state.rng, 'battle', () => this.attackNow(groupId, memberIds, opts));
  }

  /**
   * 擊退屍群的戰利品（直接攻擊與路口遭遇戰相同）：裝備、零件與布料（Boss 另有多件裝備與高階材料），直接放進倉庫。
   * @returns {{ items: object[], resources: object }}
   */
  victoryLoot(g, result, members = []) {
    const loot = { items: [], notes: [] };
    // 倉庫放不下的裝備由隊員裝進背包；都放不下才留下，並如實寫進戰報
    const keep = (it, source) => {
      if (!this.game.equipment.addItem(it, source, members)) { loot.notes.push(`📦 倉庫與隊員背包都放不下，「${it.name}」被留下了`); return; }
      loot.items.push(it);
      const by = it.loc === 'store' ? null : members.find((m) => m.id === it.loc);
      if (by) loot.notes.push(`🎒 倉庫已滿，「${it.name}」由${by.name}裝進背包`);
    };
    const poi = this.game.state.map.pois.find((p) => p.id === g.poiId);
    const dropChance = (g.boss ? 1 : 0.12 * g.count) * (g.elite ? 2 : 1) * NIGHT_GROUP_DROP.chanceMul;
    if (chance(Math.min(1, dropChance))) {
      const item = this.game.equipment.generate({
        level: g.level,
        bias: poi ? POI_TYPES[poi.type].itemBias : undefined,
        boost: (g.boss ? 0.6 : g.elite ? 0.3 : 0.05) + NIGHT_GROUP_DROP.boost + (poi ? zoneAt(poi.lat, poi.lon).rarityBoost : 0),
        minRarity: g.boss ? 'rare' : undefined,
      });
      keep(item, '戰鬥');
    }
    // Boss 額外掉落：多件裝備與多種高階材料
    if (g.boss) {
      const extra = randInt(1, 2);
      for (let i = 0; i < extra; i += 1) {
        const it = this.game.equipment.generate({ level: g.level, boost: 0.4 + (poi ? zoneAt(poi.lat, poi.lon).rarityBoost : 0), minRarity: 'uncommon' });
        keep(it, 'Boss');
      }
    }
    // 殭屍身上的零碎物品：少量零件與布料（Boss 掉落多種高階材料與藥品）
    // v15.11：材料依區域（越危險越容易出現高階零件與布料），數量跟著殭屍數
    const mats = chance(0.15) ? { bandage: 1 } : {};
    const zi = Math.max(0, ZONES.findIndex((z) => z.id === (poi ? zoneAt(poi.lat, poi.lon).id : 'safe')));
    for (let i = 0; i < g.count; i += 1) {
      const k = pickSupply(chance(0.7) ? 'part' : 'fabric', Math.random, zi);
      mats[k] = (mats[k] || 0) + randInt(1, 2);
    }
    if (g.boss) {
      const pool = SUPPLY_KEYS.filter((k) => ['part', 'fabric', 'med'].includes(SUPPLIES[k].cat) && SUPPLIES[k].tier >= 2);
      for (let i = 0; i < randInt(4, 6); i += 1) {
        const k = pick(pool);
        mats[k] = (mats[k] || 0) + (SUPPLIES[k].cat === 'med' ? randInt(1, 2) : randInt(3, 8));
      }
    }
    // v15.11：研究「戰利品搜刮」：材料與金錢提升
    const lb = this.game.research.bonus('battleLootPct');
    if (lb > 0) {
      Object.keys(mats).forEach((k) => { mats[k] = Math.round(mats[k] * (1 + lb)); });
      mats.coins = Math.round((result.coins || 0) * lb);
    }
    // v19.28：大型、巨型屍群的材料加成（金錢與經驗在結算戰鬥時已加成）
    const big = ZombieSpawnSystem.tierOf(g)?.reward || 0;
    if (big) Object.keys(mats).forEach((k) => { if (k !== 'coins') mats[k] = Math.round(mats[k] * (1 + big)); });
    loot.resources = this.game.grant(mats);
    const short = Object.entries(mats).reduce((t, [k, v]) => t + (SUPPLIES[k] ? Math.max(0, v - (loot.resources[k] || 0)) : 0), 0);
    if (short) loot.notes.push(`📦 倉庫已滿，${short} 個材料被留下了`);
    return loot;
  }

  /**
   * @param {{arrived?:boolean, at?:number}} [opts] arrived：派出的隊伍已抵達（隊員在外，不檢查是否在家）
   */
  attackNow(groupId, memberIds, { arrived = false, at = Date.now() } = {}) {
    // 途中被合併的話，遇到的是合併後的屍群
    const g = this.groupAt(groupId, at);
    if (!g) return { ok: false, reason: '屍群已被擊退或離開' };
    const members = memberIds.map((id) => this.game.survivors.get(id)).filter(Boolean);
    if (!members.length) return { ok: false, reason: '請選擇隊員' };
    if (members.length > MAX_TEAM_SIZE) return { ok: false, reason: `隊伍最多 ${MAX_TEAM_SIZE} 人` };
    if (!arrived && members.some((m) => !this.game.survivors.isAvailable(m))) return { ok: false, reason: '有隊員無法出戰' };

    const enemies = this.enemiesOf(g);
    const firstStrike = this.game.shelter.primary().facilities.watchtower.level * 0.04;
    const result = this.game.combat.simulate(members, enemies, { firstStrikeBonus: firstStrike, title: `🧟 攻擊 ${this.groupLabel(g)}` });
    // 血月、大型屍群：金錢與經驗加成
    const rw = this.rewardMul(g);
    if (rw !== 1) {
      result.coins = Math.round((result.coins || 0) * rw);
      result.xp = Math.round((result.xp || 0) * rw);
    }
    this.game.combat.applyOutcome(members, result, at);

    let loot = { items: [] };
    if (result.victory) {
      this.game.state.stats.battlesWon += 1;
      // v16.1：指揮官個人任務「打贏一次夜間 Boss 殭屍群」
      if (g.boss) members.forEach((m) => this.game.survivors.pqAdd(m, 'nightBoss'));
      this.killGroup(g, this.game.state.player.name, at);
      loot = this.victoryLoot(g, result, members);
    } else {
      this.game.state.stats.battlesLost += 1;
      this.hurtGroup(g, result.kills.length);
    }
    return { ok: true, result, loot, group: g };
  }
}
