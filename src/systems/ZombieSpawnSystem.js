import { SUPPLIES, SUPPLY_KEYS } from '../config/supplies.js';
import { MAX_TEAM_SIZE } from '../config/constants.js';
import { HORDE } from '../config/roads.js';
import { worldNodes, fromM } from '../map/roads.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { zoneAt, ZONES } from '../config/zones.js';
import { pickSupply } from './LootStock.js';
import {
  ALL_ENEMIES, BOSSES, ZOMBIE_VS_SURVIVOR, NIGHT_MUL, MAP_GROUP_MUL, BUILDING_ZONE, DAY_ZONE, mulOf,
} from '../config/enemies.js';
import {
  withSeed,
  chance, pick, randInt, uid, weightedPick, haversine, offsetLatLon, randFloat,
} from '../utils/math.js';
import { seeded } from '../multiplayer/worldGrid.js';
import { WORLD_CENTER } from '../config/world.js';
import { WorldEventSystem } from './WorldEventSystem.js';

/**
 * v19：屍群佔據路口（取代夜間殭屍群）：依「第幾處＋輪次＋重生代數」決定（所有玩家看到相同的屍群、精英與首領），
 * 被擊退或打傷的狀態寫入共用物件 zk:h<第幾處>_<輪次>，大家同步。
 */
const HORDE_TICK_MS = 30 * 1000;
/** v15.11：夜間地圖殭屍群依區域的等級範圍（對齊控制點守軍），人數倍率 */
export const NIGHT_GROUP_LEVEL = { safe: [8, 12], normal: [15, 20], alert: [22, 27], danger: [30, 35], lethal: [38, 43], abyss: [45, 50] };
export const NIGHT_GROUP_COUNT_MUL = 2.25; // 原本的 ×1.5 再 ×1.5
/** v15.11：每群人數上限（單隊仍有機會打贏） */
export const NIGHT_GROUP_MAX = 20;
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
    // v19：屍群佔據路口會隨時間換位置、擊退後重生，每 30 秒重新整理（不需要網路）
    if (now - (map.lastZombieRefresh || 0) < HORDE_TICK_MS) return;
    map.lastZombieRefresh = now;
    this.refresh(now);
  }

  /**
   * v19：屍群佔據路口（取代夜間殭屍群）：全圖同時 HORDE.count 處，白天夜晚都在；
   * 每處佔據 HORDE.lastMs 後換到別的路口，被擊退後 HORDE.respawnMs 在別的路口重新出現（所有玩家相同）。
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

  /** 屍群佔據的路口（尋路用） */
  hordeNodes() {
    return new Set((this.groups || []).filter((g) => g.node).map((g) => g.node));
  }

  /** 第 slot 個屍群目前的輪次（每個 slot 錯開換位時間） */
  static hordeEpoch(slot, now) {
    const off = Math.floor((slot * HORDE.lastMs) / HORDE.count);
    const e = Math.floor((now + off) / HORDE.lastMs);
    return { e, start: e * HORDE.lastMs - off, end: (e + 1) * HORDE.lastMs - off };
  }

  /** 目前所有的屍群（決定性；套用共用的擊退與傷亡紀錄） */
  hordes(now = Date.now()) {
    const nodes = worldNodes();
    if (!nodes.length) return [];
    const night = !!this.game.time.phase(now)?.zombies;
    const wxCount = WorldEventSystem.fx('nightCount', now);
    const wxLevel = WorldEventSystem.fx('nightLevel', now);
    const wxReward = WorldEventSystem.fx('killReward', now);
    const pois = this.game.state.map.pois;
    const used = new Set();
    const out = [];
    for (let slot = 0; slot < HORDE.count; slot += 1) {
      const { e, end } = ZombieSpawnSystem.hordeEpoch(slot, now);
      const rec = this.hordeRec(`h${slot}_${e}`);
      // 擊退後的重生鏈：第 n 代被擊退、經過重生時間才出現第 n+1 代
      let gen = 0;
      let hidden = false;
      for (;;) {
        const killed = rec?.k?.[`zh_${slot}_${e}_${gen}`];
        if (!killed) break;
        const at = Number(killed) || 0;
        if (now < at + HORDE.respawnMs) { hidden = true; break; }
        gen += 1;
        if (gen > 50) { hidden = true; break; }
      }
      if (hidden || now >= end) continue;
      const id = `zh_${slot}_${e}_${gen}`;
      const g = seeded(`zh:${slot}:${e}:${gen}`, () => {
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
        const base = Math.max(1, Math.round(randInt(1, 2 + d + 1) * this.encounterMul(ll.lat, ll.lon) * NIGHT_GROUP_COUNT_MUL));
        return {
          node: n.key, lat: ll.lat, lon: ll.lon, zone: zone.id, enemyId, bossAt, bossId, level, hi: hi0, base,
          elite: zone.danger >= 0 && chance(0.05 * (2 + d)),
          minions: randInt(NIGHT_BOSS.minions[0], NIGHT_BOSS.minions[1]),
          minionId: weightedPick({ walker: 6, infected: 4, berserker: 1 + d }),
        };
      });
      used.add(g.node);
      // 最近的建築（掉落物參考）
      let poi = null;
      let best = Infinity;
      pois.forEach((p) => { const dd = haversine(p.lat, p.lon, g.lat, g.lon); if (dd < best) { best = dd; poi = p; } });
      // 夜晚：人數增加，部分危險區的屍群由首領帶隊
      const boss = night && g.bossAt;
      const burst = this.game.mapEvents?.burstMul?.(g.lat, g.lon, now) || 1;
      const count0 = Math.min(NIGHT_GROUP_MAX, Math.max(1, Math.round(g.base * (night ? HORDE.nightCount : 1) * wxCount * burst)));
      const kills = Number(rec?.c?.[id]) || 0;
      out.push({
        id,
        slot,
        epoch: e,
        rec: `h${slot}_${e}`,
        node: g.node,
        poiId: poi?.id || null,
        lat: g.lat,
        lon: g.lon,
        enemyId: boss ? g.bossId : g.enemyId,
        zone: g.zone,
        count: boss ? 1 : Math.max(1, count0 - kills),
        level: (boss ? g.hi + NIGHT_BOSS.levelPlus : g.level) + wxLevel,
        ...(boss ? { minions: Math.max(1, g.minions - kills), minionId: g.minionId, minionLv: g.level + wxLevel } : {}),
        elite: !boss && g.elite,
        boss,
        until: end,
        ...(wxReward !== 1 ? { reward: wxReward, moon: true } : {}),
      });
    }
    return out;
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
    return gr.rec || `h${gr.slot}_${gr.epoch}`;
  }

  /** 套用其他玩家的擊退與傷亡紀錄 */
  applyShared() {
    if (!this.game.state.map?.pois?.length) return;
    this.refresh(Date.now());
  }

  /** 屍群被擊退：從地圖移除並通知所有玩家（HORDE.respawnMs 後在別的路口重新出現） */
  killGroup(gr, by = '') {
    const map = this.game.state.map;
    map.zombieGroups = map.zombieGroups.filter((x) => x.id !== gr.id);
    if (gr.slot == null) return null;
    const at = Date.now();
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
    else gr.count = Math.max(1, gr.count - kills);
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
    const night = this.game.time.phase()?.zombies ? { hp: NIGHT_MUL.hp + NIGHT_MUL.perDanger * Math.max(0, z.danger), atk: NIGHT_MUL.atk + NIGHT_MUL.perDanger * Math.max(0, z.danger) } : null;
    return mulOf(ZOMBIE_VS_SURVIVOR, night, MAP_GROUP_MUL[g.boss ? 'boss' : g.elite ? 'elite' : 'normal']);
  }

  groupLabel(g) {
    const e = ALL_ENEMIES[g.enemyId];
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
  victoryLoot(g, result) {
    const loot = { items: [] };
    const poi = this.game.state.map.pois.find((p) => p.id === g.poiId);
    const dropChance = (g.boss ? 1 : 0.12 * g.count) * (g.elite ? 2 : 1) * NIGHT_GROUP_DROP.chanceMul;
    if (chance(Math.min(1, dropChance))) {
      const item = this.game.equipment.generate({
        level: g.level,
        bias: poi ? POI_TYPES[poi.type].itemBias : undefined,
        boost: (g.boss ? 0.6 : g.elite ? 0.3 : 0.05) + NIGHT_GROUP_DROP.boost + (poi ? zoneAt(poi.lat, poi.lon).rarityBoost : 0),
        minRarity: g.boss ? 'rare' : undefined,
      });
      this.game.equipment.addItem(item, '戰鬥');
      loot.items.push(item);
    }
    // Boss 額外掉落：多件裝備與多種高階材料
    if (g.boss) {
      const extra = randInt(1, 2);
      for (let i = 0; i < extra; i += 1) {
        const it = this.game.equipment.generate({ level: g.level, boost: 0.4 + (poi ? zoneAt(poi.lat, poi.lon).rarityBoost : 0), minRarity: 'uncommon' });
        if (this.game.equipment.addItem(it, 'Boss')) loot.items.push(it);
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
    loot.resources = this.game.grant(mats);
    return loot;
  }

  /**
   * @param {{arrived?:boolean, at?:number}} [opts] arrived：派出的隊伍已抵達（隊員在外，不檢查是否在家）
   */
  attackNow(groupId, memberIds, { arrived = false, at = Date.now() } = {}) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return { ok: false, reason: '屍群已被擊退或離開' };
    const members = memberIds.map((id) => this.game.survivors.get(id)).filter(Boolean);
    if (!members.length) return { ok: false, reason: '請選擇隊員' };
    if (members.length > MAX_TEAM_SIZE) return { ok: false, reason: `隊伍最多 ${MAX_TEAM_SIZE} 人` };
    if (!arrived && members.some((m) => !this.game.survivors.isAvailable(m))) return { ok: false, reason: '有隊員無法出戰' };

    const enemies = Array.from({ length: g.count }, () => this.game.combat.createEnemy(g.enemyId, g.level, g.elite, this.groupMul(g)));
    // v15.11：Boss 帶著同區的普通殭屍
    for (let i = 0; i < (g.minions || 0); i += 1) enemies.push(this.game.combat.createEnemy(g.minionId || 'walker', g.minionLv || g.level, false, this.groupMul({ ...g, boss: false, elite: false })));
    const firstStrike = this.game.shelter.primary().facilities.watchtower.level * 0.04;
    const result = this.game.combat.simulate(members, enemies, { firstStrikeBonus: firstStrike, title: `🧟 攻擊 ${this.groupLabel(g)}` });
    // v15.18：血月的殭屍群：金錢與經驗 +50%
    if (g.reward) {
      result.coins = Math.round((result.coins || 0) * g.reward);
      result.xp = Math.round((result.xp || 0) * g.reward);
    }
    this.game.combat.applyOutcome(members, result, at);

    let loot = { items: [] };
    if (result.victory) {
      this.game.state.stats.battlesWon += 1;
      // v16.1：指揮官個人任務「打贏一次夜間 Boss 殭屍群」
      if (g.boss) members.forEach((m) => this.game.survivors.pqAdd(m, 'nightBoss'));
      this.killGroup(g, this.game.state.player.name);
      loot = this.victoryLoot(g, result);
    } else {
      this.game.state.stats.battlesLost += 1;
      this.hurtGroup(g, result.kills.length);
    }
    return { ok: true, result, loot, group: g };
  }
}
