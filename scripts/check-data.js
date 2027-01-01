/**
 * 資料與邏輯健檢（無瀏覽器）：
 *   npm run check
 * 1. 驗證設定檔互相引用的 ID 是否存在
 * 2. 跑一段無頭模擬，確認各系統可正常運作
 */
import { Game } from '../src/core/Game.js';
import { fillPois as fillPoisAt } from '../src/map/PoiGenerator.js';
import { WORLD_CENTER } from '../src/config/world.js';
// v13：固定世界地圖，測試用的地點一律產生在地圖範圍中心附近（NPC、屍群只出現在範圍內）
const fillPois = (pois, _lat, _lon) => fillPoisAt(pois, WORLD_CENTER.lat, WORLD_CENTER.lon);
import { RESEARCH, researchCost as researchCostOf } from '../src/config/research.js';
import { DEFENSES } from '../src/config/defenses.js';
import { POI_TYPES } from '../src/config/poiTypes.js';
import { ALL_ENEMIES } from '../src/config/enemies.js';
import { MAIN_QUESTS, DAILY_POOL, ACHIEVEMENTS } from '../src/config/quests.js';
import { FACILITIES, LUMBER_WOOD } from '../src/config/facilities.js';
import {
  RARITIES, RARITY_ORDER, SLOT_KEYS, ITEM_TYPES, ITEM_MODELS,
} from '../src/config/equipment.js';
import {
  DAY_REAL_MS, SAVE_VERSION as SAVE_VERSION_NOW, WORLD_EPOCH_MS, WORLD_START,
} from '../src/config/constants.js';

// v15.7：測試一律用 90 分鐘一天（切換時刻設在世界起點）；連續性另外測試
const { TimeSystem: TimeSysT } = await import('../src/systems/TimeSystem.js');
const SWITCH_REAL = TimeSysT.switchAt;
TimeSysT.switchAt = WORLD_EPOCH_MS;
// 測試在任何時刻都要能跑：先關閉凌晨休息時段，專門的測試再打開
const { NPC_QUIET: NQ, npcQuietAt: NQAt, npcQuietSpan: NQSpan } = await import('../src/config/npcs.js');
const NQ0 = { ...NQ }; NQ.to = NQ.from;

/** 把遊戲時鐘調到指定時刻（建檔時間往前推） */
const setHour = (game, hour) => {
  // v9 世界時間：調整 worldShift 讓目前時刻變成 hour
  game.state.worldShift = (((hour - WORLD_START.hour + 24) % 24) / 24) * DAY_REAL_MS - (Date.now() - WORLD_EPOCH_MS);
};
/** v18：NPC 據點的位置寫入共用資料是非同步的：補齊名額並等寫入完成 */
const npcFill = async (gx, t = Date.now()) => {
  await gx.shared?.poll?.().catch?.(() => {});
  gx.npcs.fillSlots(t, { silent: true });
  await new Promise((r) => { setTimeout(r, 20); });
  await gx.shared?.poll?.().catch?.(() => {});
  return gx.npcs.fillSlots(t, { silent: true });
};
import { SaveManager } from '../src/core/SaveManager.js';
import { VEHICLES as VEHICLES_CFG } from '../src/config/vehicles.js';
import { WORLD as WORLDC } from '../src/systems/SiegeSystem.js';
import { STAT_KEYS } from '../src/core/GameState.js';
import { PRIMARY_DANGER_COEF } from '../src/config/civilization.js';
import { hashAccessCode, ACCESS_ITERATIONS } from '../src/security/accessHash.js';
import { haversine } from '../src/utils/math.js';
import { fetchPois, classify } from '../src/map/OverpassService.js';
import crypto from 'node:crypto';
import { SUPPLY_KEYS, SUPPLIES as SUPPLIES_ALL } from '../src/config/supplies.js';
import { ENEMY_ART as ENEMY_ART199, zombieSvg as zombieSvg199 } from '../src/ui/zombieArt.js';
import { ENEMIES as EN199, BOSSES as BO199, SIEGE_VARIANTS as SV199 } from '../src/config/enemies.js';

const SUPPLIES_T = Object.fromEntries(Object.entries(SUPPLIES_ALL).map(([k, v]) => [k, v.tier]));

/** 測試用：所有材料物品各 n 個，並擴大物品倉庫 */
const fillSupplies = (game, n = 900) => {
  SUPPLY_KEYS.forEach((k) => { game.state.supplies[k] = n; });
  game.state.bases.forEach((b) => { if (b.facilities.itemStore) b.facilities.itemStore.level = 10; });
  game.state.research.levels.i_shelves = 10;
  game.research.invalidate?.();
};

// 舊測試用隨機補足的地圖建立據點：預設不套用 v10「重度感染據點範圍內不能建立據點」（專門的測試會開啟）
const { InfectedSystem: InfSys } = await import('../src/systems/InfectedSystem.js');
const { RallySystem: RallySys } = await import('../src/systems/RallySystem.js');
const { tripProgress } = await import('../src/systems/ExplorationSystem.js');
// v15.18：天候事件依真實日期決定；測試一律固定為平靜日，專門的測試再指定其他天候
const { WorldEventSystem: WXS } = await import('../src/systems/WorldEventSystem.js');
WXS.force = 'calm';
// v17.6：每週主題依真實日期決定；測試一律關閉，專門的測試再指定
const { WeekTheme: WKT } = await import('../src/systems/weekTheme.js');
WKT.force = 'none';
// v16：特質會隨機影響數值；既有測試一律關閉特質，專門的測試再打開
const { SurvivorSystem: SVS } = await import('../src/systems/SurvivorSystem.js');
SVS.disableTraits = true;
const realBlocking = InfSys.prototype.blocking;
// v14：重度感染據點已停用；測試仍檢查原本的機制
{ const { INFECTED: INF0 } = await import('../src/systems/InfectedSystem.js'); INF0.disabled = false; }
InfSys.prototype.blocking = function blocking(...a) { return this.game.testInfBlock ? realBlocking.apply(this, a) : null; };
// v17.3.2：浮點誤差數字防護：整套測試執行期間的事件紀錄、提示訊息、報告與控制點收益文字都收集起來，
// 最後檢查不能出現 180.00000000000023 這種浮點誤差（小數 6 位以上），任何地方漏掉格式化就會失敗
const FLOAT_NOISE = /\d\.\d{6,}/;
const textSeen = [];
{
  const { bus: BUS, EVT: EV } = await import('../src/core/EventBus.js');
  const seen = (src, t) => { if (typeof t === 'string' && FLOAT_NOISE.test(t)) textSeen.push(`${src}：${t.slice(0, 160)}`); };
  const realLog = Game.prototype.log;
  Game.prototype.log = function log(msg, ...a) { seen('事件紀錄', msg); return realLog.call(this, msg, ...a); };
  BUS.on(EV.TOAST, (e) => seen('提示訊息', e?.msg));
  BUS.on('expedition:done', (list) => (Array.isArray(list) ? list : [list]).forEach((r) => { seen('報告標題', r?.poiName); (r?.events || []).forEach((x) => seen('報告內容', x)); }));
  BUS.on('cp:dailyIncome', (res) => { seen('控制點收益', res?.text); (res?.list || []).forEach((x) => seen('控制點收益', x.text)); });
}
let failures = 0;
const assert = (cond, msg) => {
  if (!cond) {
    failures += 1;
    console.error(`✗ ${msg}`);
  }
};

// ---- 1. 參照完整性 ----
Object.entries(RESEARCH).forEach(([id, r]) => (r.requires || []).forEach(([q]) => assert(RESEARCH[q], `research ${id} requires unknown ${q}`)));
Object.entries(DEFENSES).forEach(([id, d]) => assert(!d.requires || RESEARCH[d.requires], `defense ${id} requires unknown ${d.requires}`));
Object.entries(ITEM_MODELS).forEach(([id, md]) => assert(ITEM_TYPES[md.type] && md.tier >= 1 && md.tier <= 10, `model ${id} invalid`));
Object.entries(POI_TYPES).forEach(([id, p]) => {
  Object.keys(p.enemies).forEach((e) => assert(ALL_ENEMIES[e], `poi ${id} enemy ${e} unknown`));
  Object.keys(p.itemBias).forEach((t) => assert(ITEM_TYPES[t], `poi ${id} item ${t} unknown`));
});
[...MAIN_QUESTS, ...DAILY_POOL, ...ACHIEVEMENTS].forEach((q) => {
  if (q.cond.type === 'facility') assert(FACILITIES[q.cond.id], `quest ${q.id} facility ${q.cond.id} unknown`);
});

// ---- 2. 無頭模擬 ----
globalThis.performance ??= { now: () => Date.now() };
const g = Game.newGame({ playerName: 'CI', classId: 'scout', lat: 25.0339, lon: 121.5645 });
g.state.map.pois = fillPois([], 25.0339, 121.5645);
assert(g.shelter.setShelter(g.state.map.pois.find((p) => g.shelter.canEstablish(p).ok)).ok, 'set shelter');

// ---- v19：白天屍群仍佔據路口（沒有首領）----
setHour(g, 10);
g.zombies.refresh();
assert(g.state.map.zombieGroups.every((z) => z.node && !z.boss), '白天地圖上只有遊蕩的屍群（沒有首領）');
for (let i = 0; i < 300; i += 1) g.siege.update(0.1);
assert(g.siege.of().zombies.length === 0 && !Number.isFinite(g.siege.of().spawnInterval()), '白天沒有屍潮');
setHour(g, 23); // 之後的測試在夜晚進行
assert(g.shelter.upgradeFacility(null, 'farm').ok, 'upgrade farm');
g.zombies.refresh();
assert(g.state.map.zombieGroups.length > 0, 'zombie groups spawned');
const target = g.state.map.pois.find((p) => p.type === 'residential' && !g.shelter.baseAtPoi(p.id));
assert(g.exploration.start(target.id, ['leader'], 5).ok, 'start exploration');
const reports = g.exploration.update(Date.now() + 3600e3, { silent: true });
assert(reports.length === 1, 'exploration resolved');
g.state.player.coins = 1e5;
Object.keys(g.state.resources).forEach((k) => { g.state.resources[k] = 1e5; });
fillSupplies(g);
assert(g.survivors.dormCap() === 3, '沒有宿舍最多 3 人');
g.shelter.primary().facilities.dormitory.level = 1;
assert(g.survivors.dormCap() === 4, '宿舍 Lv1 可住 4 人');
g.shelter.primary().facilities.dormitory.level = 8;
const roll = g.survivors.recruitRoll();
assert(roll.ok && roll.offer.length === 3, '招募一次出現三位候選人');
assert(g.survivors.pickRecruit(roll.offer[1].id).ok && !g.state.recruitOffer, '選擇其中一位加入');
assert(g.equipment.craft('knife').ok, 'craft');
Object.assign(g.survivors.leader(), { severe: false, hp: null }); // 探索可能讓領袖重傷；確保有人駐守
for (let i = 0; i < 2400; i += 1) { g.siege.update(0.1); g.shelter.primary().wallHp = null; } // 避免被突破後當晚平靜
assert(g.state.stats.siegeKills > 0, 'siege kills happen');
const alive = g.siege.of().zombies.length;
setHour(g, 7); // 天亮：殭屍撤回建築
for (let i = 0; i < 400; i += 1) g.siege.update(0.1);
assert(alive === 0 || g.siege.of().zombies.length === 0, `天亮後殭屍撤退（${alive} → ${g.siege.of().zombies.length}）`);
g.zombies.refresh();
assert(g.state.map.zombieGroups.length >= 15 && g.state.map.zombieGroups.length <= 30 && g.state.map.zombieGroups.every((z) => z.node && !z.boss), `白天仍有屍群遊蕩（${g.state.map.zombieGroups.length} 群，白天沒有首領）`);
setHour(g, 23);
const save = JSON.parse(JSON.stringify(g.state));
assert(save.version === SAVE_VERSION_NOW, 'state is serializable');
// v3 精簡格式：打包後體積變小，還原後內容一致
g.state.map.pois[1].lootedDay = 20000;
delete g.state.map.pois[1].lootedBy; // 手動改了日期，原本的「被誰搜刮」已不適用
g.state.map.pois[1].lastVisit = 123;
const packed = JSON.stringify(SaveManager.pack(g.state));
const restored = SaveManager.migrate(JSON.parse(packed));
const normP = (list) => JSON.stringify(list.map((p) => Object.fromEntries(Object.entries(p).sort(([a], [b]) => a.localeCompare(b)))));
assert(normP(restored.map.pois) === normP(g.state.map.pois), '建築精簡格式可完整還原');
assert(packed.length < JSON.stringify(g.state).length && !('pois' in JSON.parse(packed).map), `存檔以精簡格式儲存（${packed.length} < ${JSON.stringify(g.state).length} bytes）`);

// ---- 3. 文明度與多據點 ----
const civ0 = g.civilization.value();
const siege = g.siege.of();
const lv0 = siege.zombieLevel();
const iv0 = siege.spawnInterval();
const danger0 = g.shelter.dangerLevel();
g.survivors.leader().level = 40; // 玩家等級提升文明度
g.state.bases[0].facilities.wall.level = 10;
g.civilization.invalidate();
const civ1 = g.civilization.value();
assert(civ1 > civ0, `文明度隨玩家等級與建築上升（${civ0} → ${civ1}）`);
assert(siege.zombieLevel() > lv0 && siege.spawnInterval() < iv0, '屍潮隨文明度變強');
const expectDanger = Math.round((g.shelter.baseDanger(g.shelter.primary()) + civ1 * PRIMARY_DANGER_COEF) * 10) / 10;
assert(g.shelter.dangerLevel() === expectDanger && expectDanger > danger0, `主要據點危險度 = 基礎 + 文明度 × 係數（${expectDanger}）`);

const g2 = Game.newGame({ playerName: 'Day', classId: 'warrior', lat: 0, lon: 0 });
g2.state.map.pois = fillPois([], 0, 0);
g2.shelter.establish(g2.state.map.pois.find((p) => g2.shelter.canEstablish(p).ok));
const lvDay1 = g2.siege.of().zombieLevel();
g2.state.createdAt -= 20 * DAY_REAL_MS; // 經過 20 天
g2.civilization.invalidate();
assert(g2.siege.of().zombieLevel() - lvDay1 <= 1, '天數本身不會提升屍潮強度（夜間 ±1）');

const outpostPoi = g.state.map.pois.find((p) => !g.shelter.baseAtPoi(p.id) && !g.infected.blocking(p, 200));
assert(!g.shelter.canEstablish(outpostPoi).ok, '避難所只能一座，不能建第二個據點');
// v12：前哨站已移除：就算有舊的擴張科技等級，也不能再建第二個據點
g.state.research.levels.e_outpost = 1;
g.research.invalidate();
Object.assign(g.state.resources, { wood: 5000 });
fillSupplies(g);
g.state.player.coins = 5000;
const est = g.shelter.establish(outpostPoi);
assert(!est.ok && g.state.bases.length === 1, '前哨站已移除：無法建立第二個據點');
delete g.state.research.levels.e_outpost;
g.research.invalidate();

// ---- 4. 舊存檔遷移（v1 單一避難所 → v2 多據點）----
const v1 = JSON.parse(JSON.stringify(g2.state));
v1.version = 1;
v1.shelter = { ...v1.bases[0], poiId: v1.bases[0].poiId };
delete v1.bases;
delete v1.primaryBaseId;
const migrated = SaveManager.migrate(v1);
assert(migrated.version === SAVE_VERSION_NOW && migrated.bases.length === 1 && migrated.bases[0].kind === 'shelter' && migrated.primaryBaseId === migrated.bases[0].id && !migrated.shelter, 'v1 → v2 存檔遷移');

// ---- 6. 探索行程與途中遇襲 ----
{
  const g3 = Game.newGame({ playerName: 'Trip', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  g3.state.map.pois = fillPois([], 25.0339, 121.5645);
  g3.shelter.establish(g3.state.map.pois.find((p) => g3.shelter.canEstablish(p).ok));
  const home = g3.shelter.primary();
  const far = g3.state.map.pois.find((p) => !g3.shelter.baseAtPoi(p.id) && haversine(home.lat, home.lon, p.lat, p.lon) > 600);
  setHour(g3, 23);
  const t0 = Date.now();
  const ex = g3.exploration.start(far.id, ['leader'], 15, false, t0).exp;
  const p0 = g3.exploration.progress(ex, t0);
  const pMid = g3.exploration.progress(ex, t0 + ex.travelMs / 2);
  const pSearch = g3.exploration.progress(ex, t0 + ex.travelMs + 1000);
  const pBack = g3.exploration.progress(ex, t0 + ex.travelMs * 1.5 + ex.searchMs);
  assert(p0.phase === 'outbound' && pSearch.phase === 'searching' && pBack.phase === 'returning', '行程三段：去程 → 搜索 → 返程');
  assert(Math.abs(pMid.movedM - ex.distanceM / 2) < 2 && Math.abs(pBack.movedM - ex.distanceM * 1.5) < 2, `移動距離正確（${pMid.movedM} / ${ex.distanceM * 2} m）`);
  assert(ex.endAt - ex.startAt === ex.travelMs * 2 + ex.searchMs, '總時間 = 去程 + 搜索 + 返程');
  // 在路線中點放一群弱小殭屍，模擬經過時遇襲
  const leader = g3.survivors.leader();
  leader.level = 30;
  let ambushes = 0;
  for (let i = 0; i < 20 && !ambushes; i += 1) {
    ex.encountered = [];
    g3.state.map.zombieGroups = [{ id: `zg_test${i}`, poiId: far.id, lat: pMid.pos.lat, lon: pMid.pos.lon, enemyId: 'walker', count: 1, level: 1, elite: false, boss: false, spawnedAt: t0 }];
    ambushes = g3.exploration.checkAmbush(t0 + ex.travelMs / 2).length;
  }
  assert(ambushes === 1 && ex.travelEvents.some((e) => e.includes('擊退')), '夜間移動經過殭屍群會遇襲，勝利後繼續');
  assert(g3.state.expeditions.length === 1 && g3.state.map.zombieGroups.length === 0, '擊退後殭屍群消失、探索繼續');
  // 搜索中不會遇襲
  g3.state.map.zombieGroups = [{ id: 'zg_s', poiId: far.id, lat: far.lat, lon: far.lon, enemyId: 'walker', count: 1, level: 1, elite: false, boss: false, spawnedAt: t0 }];
  assert(g3.exploration.checkAmbush(t0 + ex.travelMs + 1000).length === 0, '搜索中不會遇襲');
  // 戰敗：探索提前結束
  leader.level = 1;
  Object.assign(leader, { severe: false, hp: null });
  // 這裡只測回程遇襲：建築內的搜索視為已結束（避免 Lv1 首領先在建築內戰敗撤退）
  if (ex.cp) ex.cp.stopped = true;
  let aborted = false;
  for (let i = 0; i < 20 && !aborted; i += 1) {
    ex.encountered = [];
    g3.state.map.zombieGroups = [{ id: `zg_boss${i}`, poiId: far.id, lat: pBack.pos.lat, lon: pBack.pos.lon, enemyId: 'tankBoss', count: 1, level: 30, elite: false, boss: true, spawnedAt: t0 }];
    aborted = g3.exploration.checkAmbush(t0 + ex.travelMs * 1.5 + ex.searchMs).some((r) => r.aborted);
  }
  assert(aborted && g3.state.expeditions.length === 0 && g3.survivors.leader().status === 'idle', '遇襲戰敗則撤退、探索結束');
  assert(g3.state.reports[0] && !g3.state.reports[0].success, '戰敗撤退產生失敗報告');
}

// ---- 7. OSM 分區抓取（模擬 Overpass）----
{
  const realFetch = globalThis.fetch;
  const LAT = 25.05;
  const LON = 121.56;
  let calls = 0;
  let truncatedOnce = false;
  // 每個 bbox 內均勻產生建築：每 0.0004 度一棟（約 40 公尺）
  globalThis.fetch = async (_url, { body }) => {
    calls += 1;
    const q = decodeURIComponent(body.slice(5));
    const m = /way\["building"\]\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/.exec(q);
    const json = (data) => ({ ok: true, json: async () => data });
    if (!m) return json({ elements: [{ type: 'node', id: 1, lat: LAT, lon: LON, tags: { shop: 'convenience', name: '測試超商' } }] });
    const [s, w, n, e] = m.slice(1).map(Number);
    if (!truncatedOnce && n - s > 0.01) { // 第一個大區塊模擬被截斷
      truncatedOnce = true;
      return json({ remark: 'runtime error: Query timed out', elements: [] });
    }
    const elements = [];
    for (let la = s; la < n; la += 0.0004) {
      for (let lo = w; lo < e; lo += 0.0004) elements.push({ type: 'way', id: elements.length + calls * 1e6, center: { lat: la, lon: lo }, tags: { building: 'yes' } });
    }
    return json({ elements });
  };
  const progress = [];
  const pois = await fetchPois(LAT, LON, 1200, (d, t) => progress.push(`${d}/${t}`));
  globalThis.fetch = realFetch;
  const resi = pois.filter((p) => p.type === 'residential').length;
  assert(classify({ building: 'yes' }) === 'residential', 'building=yes 視為住宅');
  assert(truncatedOnce && calls >= 9, `被截斷的區塊會切小重抓（請求 ${calls} 次）`);
  // 模擬資料約每 1,800 平方公尺一棟，1.2 公里圓內約 2,500 棟，應全部取得
  assert(resi > 2400, `分區抓取取得範圍內所有建築（住宅 ${resi}）`);
  assert(pois.every((p) => haversine(LAT, LON, p.lat, p.lon) <= 1200 + 1), '只保留圓形掃描範圍內的建築');
  assert(pois.some((p) => p.type === 'shop' && p.name === '測試超商'), '設施查詢結果保留');
  assert(progress.at(-1) === '5/5', `回報掃描進度（${progress.join(' ')}）`);
}

// ---- 8. 裝備品級與素質 ----
{
  const ge = Game.newGame({ playerName: 'Gear', classId: 'warrior', lat: 0, lon: 0 });
  const eq = ge.equipment;
  assert(Object.keys(ITEM_TYPES).length >= 15 && SLOT_KEYS.length === 9, `裝備類型 ${Object.keys(ITEM_TYPES).length} 種、裝備欄 ${SLOT_KEYS.length} 個`);
  // 每個品級範圍首尾相接、不重疊
  RARITY_ORDER.slice(1).forEach((r, i) => {
    assert(RARITIES[r].min >= RARITIES[RARITY_ORDER[i]].max, `${RARITIES[r].name}最低倍率 ≥ ${RARITIES[RARITY_ORDER[i]].name}最高倍率`);
  });
  // 實際生成：同類型同等級，高一階的每項最低素質 ≥ 低一階的最高素質
  let violations = 0;
  Object.keys(ITEM_TYPES).forEach((type) => {
    const range = {};
    RARITY_ORDER.forEach((rar) => {
      for (let i = 0; i < 60; i += 1) {
        const it = eq.generate({ level: 12, model: Object.keys(ITEM_MODELS).find((k) => ITEM_MODELS[k].type === type), rarity: rar });
        Object.entries(it.stats).forEach(([k, v]) => {
          range[rar] = range[rar] || {};
          const cur = range[rar][k] || { min: Infinity, max: -Infinity };
          range[rar][k] = { min: Math.min(cur.min, v), max: Math.max(cur.max, v) };
        });
      }
    });
    RARITY_ORDER.slice(1).forEach((rar, i) => {
      Object.entries(range[rar]).forEach(([k, { min }]) => {
        const lowerMax = range[RARITY_ORDER[i]][k].max;
        if (min < lowerMax) violations += 1;
      });
    });
  });
  assert(violations === 0, `所有類型的每項素質都符合「高品級最低 ≥ 低品級最高」（違規 ${violations}）`);
  // 同品級素質隨機
  const sameTier = Array.from({ length: 30 }, () => eq.generate({ level: 10, model: 'ak47', rarity: 'rare' }).stats.atk);
  assert(new Set(sameTier).size > 5, '同品級素質為隨機');
  // 製作：品級與素質隨機
  ge.state.map.pois = fillPois([], 0, 0);
  ge.shelter.establish(ge.state.map.pois.find((p) => ge.shelter.canEstablish(p).ok));
  ge.state.player.coins = 1e7;
  Object.keys(ge.state.resources).forEach((k) => { ge.state.resources[k] = 1e7; });
  ge.state.bases[0].facilities.warehouse.level = 10;
  fillSupplies(ge, 900);
  const crafted = Array.from({ length: 300 }, () => { fillSupplies(ge, 900); const it = eq.craft('knife').item; ge.state.inventory.items = []; return it; }); // 清空倉庫避免格子用完
  const tiers = new Set(crafted.map((it) => it.rarity));
  assert(crafted.every(Boolean) && tiers.size >= 4, `製作的品級隨機（出現 ${[...tiers].map((r) => RARITIES[r].name).join('、')}）`);
  // 吸血與探索速度詞綴生效
  const sv = ge.survivors.leader();
  const ls = eq.generate({ level: 10, type: 'melee', rarity: 'legendary' });
  eq.addItem(ls);
  eq.equip(sv.id, ls.id);
  assert(ge.survivors.stats(sv).lifeSteal > 0, '近戰武器吸血屬性生效');
  const boots = eq.generate({ level: 10, type: 'boots', rarity: 'epic' });
  eq.addItem(boots);
  eq.equip(sv.id, boots.id);
  assert(ge.survivors.stats(sv).exploreSpeed > 0, '鞋子探索速度屬性生效');
  // 舊存檔：灰色「普通」→「劣質」，補上新裝備欄
  const old = JSON.parse(JSON.stringify(SaveManager.pack(ge.state)));
  old.version = 3;
  old.inventory.items[0].rarity = 'common';
  delete old.survivors[0].equipment.gloves;
  const mig = SaveManager.migrate(old);
  assert(mig.inventory.items[0].rarity === 'poor' && mig.survivors[0].equipment.gloves === null, 'v3 → v4：舊普通裝備轉為劣質、補上新裝備欄');
}

// ---- 9. v2.0：重傷 / 飢餓 / 死亡 / 招募 / 突破 / 據點規模 / 每日物資 ----
{
  const gv = Game.newGame({ playerName: 'Vital', classId: 'warrior', lat: 0, lon: 0 });
  gv.state.map.pois = fillPois([], 0, 0);
  gv.shelter.establish(gv.state.map.pois.find((p) => p.type === 'military'));
  const sv = gv.survivors;
  const leader = sv.leader();
  // 重傷懲罰：扣升級所需經驗 10%，不足時降級
  leader.level = 5;
  leader.xp = 2;
  sv.becomeSevere(leader, '測試');
  assert(leader.severe && leader.level === 4 && sv.hpOf(leader) === 0, `重傷扣經驗並降級（Lv5 → Lv${leader.level}）`);
  assert(!sv.isAvailable(leader), '重傷無法行動');
  // 有食物時，在據點休息才會恢復；有診療室回到 30% 解除重傷
  gv.state.starving = false;
  gv.shelter.primary().facilities.clinic.level = 10;
  sv.updateVitals(Date.now(), 60 * 60000, 0);
  assert(!leader.severe && sv.hpOf(leader) > 0, '有食物時生命恢復並脫離重傷');
  // 沒有診療室不會自然回復；在外探索也不會回復
  gv.shelter.primary().facilities.clinic.level = 0;
  sv.setHp(leader, sv.maxHp(leader) * 0.5);
  sv.updateVitals(Date.now(), 30 * 60000, 0);
  assert(Math.abs(sv.hpOf(leader) - sv.maxHp(leader) * 0.5) < 1, '沒有診療室時不會自然回復');
  gv.shelter.primary().facilities.clinic.level = 5;
  leader.status = 'exploring';
  sv.updateVitals(Date.now(), 30 * 60000, 0);
  assert(Math.abs(sv.hpOf(leader) - sv.maxHp(leader) * 0.5) < 1, '在外探索時不會回復');
  // 醫生：在據點或同一支隊伍中會照顧隊友（比診療室慢）
  const doc = sv.makeCandidate(5);
  Object.assign(doc, { classId: 'medic', id: 'doc1', status: 'exploring' });
  gv.state.survivors.push(doc);
  gv.state.expeditions.push({ id: 'exDoc', memberIds: [leader.id, doc.id], kind: 'explore' });
  const hOut = sv.hpOf(leader);
  sv.updateVitals(Date.now(), 30 * 60000, 0);
  const outGain = sv.hpOf(leader) - hOut;
  assert(outGain > 0, '隊伍中有醫生時，外出也會慢慢回復');
  gv.state.expeditions = gv.state.expeditions.filter((e) => e.id !== 'exDoc');
  leader.status = 'idle';
  doc.status = 'idle';
  gv.shelter.primary().facilities.clinic.level = 0;
  sv.setHp(leader, sv.maxHp(leader) * 0.5);
  sv.updateVitals(Date.now(), 30 * 60000, 0);
  const docGain = sv.hpOf(leader) - sv.maxHp(leader) * 0.5;
  assert(docGain > 0 && sv.medicRate(doc) < (await import('../src/config/facilities.js')).clinicRegen(1), '沒有診療室但據點有醫生時也會回復，速度比診療室慢');
  gv.state.survivors = gv.state.survivors.filter((x) => x.id !== doc.id);
  gv.shelter.primary().facilities.clinic.level = 5;
  leader.status = 'exploring';
  leader.status = 'idle';
  const h1 = sv.hpOf(leader);
  sv.updateVitals(Date.now(), 10 * 60000, 0);
  const slow = sv.hpOf(leader) - h1;
  gv.shelter.primary().facilities.clinic.level = 10;
  sv.setHp(leader, h1);
  sv.updateVitals(Date.now(), 10 * 60000, 0);
  assert(slow > 0 && sv.hpOf(leader) - h1 > slow, '診療室等級越高回復越快');
  // 飢餓扣血直到重傷，飢餓時無法治療
  gv.state.starving = true;
  const npc = gv.survivors.makeCandidate(5);
  gv.state.survivors.push(npc);
  sv.updateVitals(Date.now(), 30 * 60000, 30 * 60000);
  assert(npc.severe && sv.hpOf(npc) === 0, '飢餓持續扣血直到重傷');
  gv.state.supplies.largeKit = 5;
  assert(sv.heal(npc.id).ok && sv.hpOf(npc) > 0, '飢餓時一樣可以治療');
  sv.updateVitals(Date.now(), 60 * 60000, 60 * 60000);
  assert(npc.severe && sv.hpOf(npc) === 0, '治療後飢餓仍持續扣血，扣到 0 一樣重傷');
  // 重傷 + 飢餓滿遊戲內 3 天 → 永久死亡（領袖不會死亡）
  sv.becomeSevere(leader, '測試');
  leader.zeroSince = Date.now() - 4 * DAY_REAL_MS;
  npc.zeroSince = Date.now() - 4 * DAY_REAL_MS;
  sv.updateVitals(Date.now(), 1000, 1000);
  assert(!gv.state.survivors.includes(npc) && gv.state.survivors.includes(leader), '重傷且飢餓滿 3 天的隊員永久死亡，領袖不會死亡');
  // 食物收支：人越多消耗越多；食物見底且淨收入為負 → 飢餓
  gv.state.starving = false;
  for (let i = 0; i < 6; i += 1) gv.state.survivors.push(gv.survivors.makeCandidate(1));
  gv.state.resources.food = 1;
  gv.resources.apply(60 * 60000);
  assert(gv.state.starving && gv.resources.lastStarvingMs > 0, `人數多、食物見底時進入飢餓（淨收入 ${gv.resources.rates().net.food.toFixed(1)}/時）`);
  // 人員上限：依領袖等級與據點等級提高，最多 12 人（v14）
  leader.level = 50;
  gv.state.bases[0].facilities = Object.fromEntries(Object.keys(gv.state.bases[0].facilities).map((k) => [k, { level: 10 }]));
  assert(sv.housing() === 12, `人員上限最多 12 人（目前 ${sv.housing()}）`);
  // 品級越高成長越多
  const a = gv.survivors.makeCandidate(30);
  const b = { ...a, id: 'x', rarity: 'legendary' };
  a.rarity = 'poor';
  assert(sv.stats(b).atk > sv.stats(a).atk, '倖存者品級越高，升級提升的能力越多');
  // 驅逐
  const kick = gv.state.survivors.find((s) => !s.isLeader);
  assert(sv.dismiss(kick.id).ok && !sv.get(kick.id), '可驅逐隊員');
  // 據點規模：巨型據點可建 20 棟建築
  const base = gv.shelter.primary();
  assert(gv.shelter.sizeInfo(base).total === 20 && base.defenses.length === 11, '最大（巨型）據點可建造 20 棟建築');
  const small = gv.shelter.sizeInfo({ id: 'ph', type: 'pharmacy', name: 'x', lat: 25.03, lon: 121.556 });
  assert(small.total < 20, `其他規模可建造數較少（${small.name} ${small.total} 棟）`);
  // 突破：第 1 波就被突破損失 55% 資源，建築可能降級或被拆毀，當晚不再來襲
  Object.keys(gv.state.resources).forEach((k) => { gv.state.resources[k] = 1000; });
  base.defenses.forEach((d) => Object.assign(d, { type: 'trap', level: 1 }));
  const siege = gv.siege.of(base.id);
  let destroyed = 0;
  const cellarLv = base.facilities.cellar.level;
  base.facilities.cellar.level = 0;
  siege.breach();
  base.facilities.cellar.level = cellarLv;
  assert(Math.round(gv.state.resources.wood) === 450, `第 1 波就被突破損失 55% 資源（木材 1000 → ${Math.round(gv.state.resources.wood)}）`);
  setHour(gv, 22);
  assert(siege.quiet() && !siege.active() && base.quietUntil > Date.now(), '防線被突破後當晚不再有屍潮');
  assert(!siege.quiet(base.quietUntil + 1), '天亮後恢復');
  destroyed = base.defenses.filter((d) => !d.type).length;
  const facBefore = JSON.stringify(Object.fromEntries(Object.entries(base.facilities).map(([k, f]) => [k, f.level])));
  for (let i = 0; i < 60 && !destroyed; i += 1) {
    siege.breach();
    destroyed = base.defenses.filter((d) => !d.type).length;
  }
  assert(destroyed > 0, `防守失敗時防禦設施可能被摧毀（${destroyed} 棟）`);
  assert(JSON.stringify(Object.fromEntries(Object.entries(base.facilities).map(([k, f]) => [k, f.level]))) === facBefore, '防守失敗不會損毀一般設施');
  assert(base.facilities.wall.level >= 1, '圍牆最低保留 1 級');
}
{
  // 物資（v10）：依地點與世代產生；搜空後一段時間恢復並重新產生；搜過一部分時只剩下的物資
  const { stockOf } = await import('../src/systems/LootStock.js');
  const poi = { id: 'osm_w1', type: 'shop', name: 'x', lat: 0, lon: 0 };
  const today = stockOf(poi);
  assert(!today.empty && Object.keys(today.resources).length >= 1, '建築有物資');
  assert(JSON.stringify(stockOf(poi)) === JSON.stringify(today), '同一世代物資固定（所有玩家相同）');
  assert(stockOf(poi, Date.now(), { gen: 0, empty: true }).empty, '搜空後沒有物資');
  assert(stockOf(poi, Date.now(), { gen: 0, empty: false, left: { res: { food: 5 } } }).resources.food === 5, '搜過一部分時只剩下的物資');
  const gens = new Set(Array.from({ length: 10 }, (_, i) => JSON.stringify(stockOf(poi, Date.now(), { gen: i, empty: false }).resources)));
  assert(gens.size > 5, '每次恢復後物資的種類與數量重新隨機');
}

// ---- 10. v4：區域危險度、屍潮分波、載具、放棄據點、NPC 據點 ----
{
  const { ZONES, zoneIndexAt, zoneAt } = await import('../src/config/zones.js');
  const { stockOf } = await import('../src/systems/LootStock.js');
  const counts = ZONES.map(() => 0);
  for (let i = 0; i < 20000; i += 1) counts[zoneIndexAt(25.0204 + (i % 141) * 0.00016, 121.5557 + Math.floor(i / 141) * 0.0002)] += 1;
  assert(counts.every((c) => c > 0), `六種區域都會出現（${counts.join('/')}）`);
  assert(zoneIndexAt(25.01, 121.52) === zoneIndexAt(25.01, 121.52), '同一座標的區域固定（所有玩家相同）');
  // 找一棟安全區與一棟深淵區的建築比較物資
  const find = (idx) => {
    for (let i = 0; i < 40000; i += 1) {
      const lat = 25.0204 + (i % 200) * 0.0001;
      const lon = 121.5557 + Math.floor(i / 200) * 0.00015;
      if (zoneIndexAt(lat, lon) === idx) return { lat, lon };
    }
    return null;
  };
  const safe = find(0);
  const abyss = find(5);
  const sum = (pos) => Array.from({ length: 30 }, (_, i) => stockOf({ id: `z${i}`, type: 'shop', name: 'x', ...pos }))
    .reduce((t, st) => t + Object.values(st.resources).reduce((a2, b2) => a2 + b2, 0), 0);
  assert(sum(abyss) > sum(safe) * 2.5, '深淵區物資遠多於安全區');
  assert(zoneAt(abyss.lat, abyss.lon).siegeLevel > zoneAt(safe.lat, safe.lon).siegeLevel, '區域越危險屍潮越強');

  // 屍潮分波 + 據點越大越難守
  const gw = Game.newGame({ playerName: 'W', classId: 'warrior', lat: 0, lon: 0 });
  gw.state.map.pois = fillPois([], 0, 0);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  setHour(gw, 23);
  gw.shelter.primary().facilities.wall.level = 10; // 避免測試中防線被突破
  gw.shelter.primary().wallHp = null;
  const sw = gw.siege.of();
  // 新手只會來襲一波
  for (let i = 0; i < 1500; i += 1) {
    gw.siege.update(0.1);
    gw.shelter.primary().wallHp = null;
  }
  assert(sw.wave === 1 && sw.maxWaves() === 1, `新手階段每晚只有 1 波屍潮（${sw.wave} 波）`);
  // 文明度提高後波數變多
  gw.survivors.leader().level = 25;
  gw.civilization.invalidate();
  sw.wave = 0;
  sw.zombies = [];
  sw.waveLeft = 0;
  assert(sw.maxWaves() >= 2, `文明度越高每晚波數越多（${sw.maxWaves()} 波）`);
  const seen = [];
  for (let i = 0; i < 1500; i += 1) {
    gw.siege.update(0.1);
    gw.shelter.primary().wallHp = null; // 測試波次節奏，不讓防線被突破
    seen.push(sw.waveLeft > 0 ? 1 : 0);
  }
  const bursts = seen.reduce((n, v, i) => n + (v && !seen[i - 1] ? 1 : 0), 0);
  assert(sw.wave >= 2 && bursts >= 2, `夜晚屍潮一波一波來襲（${sw.wave} 波，突破 ${gw.state.stats.breaches}，${gw.time.phase().name}，quiet ${sw.quiet()}）`);
  const base = gw.shelter.primary();
  base.size = 'small';
  const small = sw.spawnInterval();
  base.size = 'huge';
  assert(Math.abs(sw.spawnInterval() - small) < 1e-9, 'v15.18：避難所沒有大小之分，屍潮頻率一律比照巨型');

  // 生產下修、升級成本變陡
  const { FACILITIES: F } = await import('../src/config/facilities.js');
  assert(F.farm.cost(10).wood > F.farm.cost(1).wood * 150, '升級成本隨等級快速成長');
  const rates = gw.resources.rates().gross;
  assert(rates.food < 15, `生產只是輔助（起始食物 ${rates.food.toFixed(1)}/時）`);

  // 載具：速度、運載量、耗油、磨損、維修
  const vs = gw.vehicles;
  const bike = vs.create('bicycle');
  const truck = vs.create('truck', 0.5);
  vs.add(bike);
  vs.add(truck);
  const walk = vs.tripStats(2, [], 1000);
  const ride = vs.tripStats(2, [truck], 1000);
  assert(walk.speed === 1 && ride.speed > 1 && ride.cargo > walk.cargo * 10, '載具提升速度與運載量');
  assert(vs.tripStats(2, [bike], 1000).seated === false && vs.tripStats(2, [bike], 1000).speed === 1, '座位不足時全隊步行');
  assert(vs.tripStats(1, [bike], 1000).fuel === 0 && ride.fuel > 0, '腳踏車不耗油，貨車耗油');
  // 耗油：每公里耗油 ×3 × 往返，加上每趟發動 1（大貨車 1 公里約 10）
  assert(ride.fuel === Math.ceil(VEHICLES_CFG.truck.fuelPerKm * 3 * 2 + 1) && vs.tripStats(1, [vs.create('car', 0.5)], 3000).fuel === Math.ceil(0.5 * 3 * 6 + 1), `載具耗油依距離與載具大小計算（大貨車 1 公里 ${ride.fuel}）`);
  assert(!vs.validate([bike.id, truck.id], 1, 1000).ok, '每台載具至少需要一名駕駛');
  gw.state.resources.fuel = 0;
  assert(!vs.validate([truck.id], 2, 1000).ok, '燃料不足無法出車');
  gw.state.resources.fuel = 500;
  const homeW = gw.shelter.primary();
  const poiFar = gw.state.map.pois.filter((p) => !gw.shelter.baseAtPoi(p.id))
    .sort((p1, p2) => (p2.lat - homeW.lat) ** 2 + (p2.lon - homeW.lon) ** 2 - ((p1.lat - homeW.lat) ** 2 + (p1.lon - homeW.lon) ** 2))[0];
  const plainMs = gw.exploration.plan(poiFar, [gw.survivors.leader()], 15).travelMs;
  const carMs = gw.exploration.plan(poiFar, [gw.survivors.leader()], 15, Date.now(), [bike]).travelMs;
  assert(carMs < plainMs, '騎腳踏車縮短路程時間');
  Object.assign(gw.survivors.leader(), { severe: false, hp: null, status: 'idle' }); // 前面的屍潮近戰防守可能受傷
  const r = gw.exploration.start(poiFar.id, ['leader'], 15, false, Date.now(), { vehicleIds: [bike.id] });
  assert(r.ok && bike.status === 'out', `帶載具出發（${r.reason || ''}・${JSON.stringify({ sev: gw.survivors.leader().severe, st: gw.survivors.leader().status })}）`);
  const dur0 = bike.durability;
  gw.exploration.update(Date.now() + 3 * 3600e3, { silent: true });
  assert(bike.status === 'idle' && bike.durability < dur0, `返回後載具磨損（${dur0} → ${bike.durability}）`);
  fillSupplies(gw);
  gw.state.player.parts = 100;
  assert(vs.repair(truck.id).ok && truck.durability === vs.maxDurability(truck), '維修載具');

  // 運載量限制物資
  const gc = Game.newGame({ playerName: 'C', classId: 'scout', lat: 0, lon: 0 });
  gc.state.map.pois = fillPois([], 0, 0);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  setHour(gc, 10);
  const rich = gc.state.map.pois.find((p) => p.type === 'military');
  gc.exploration.start(rich.id, ['leader'], 60);
  gc.state.expeditions[0].cargo = 10;
  const before = Object.values(gc.state.resources).reduce((a2, b2) => a2 + b2, 0);
  const [rep] = gc.exploration.update(Date.now() + 6 * 3600e3, { silent: true });
  const gainedTotal = Object.entries(rep.resources).filter(([k]) => k in gc.state.resources).reduce((a2, [, v]) => a2 + v, 0);
  assert(gainedTotal <= 12 && Object.values(gc.state.resources).reduce((a2, b2) => a2 + b2, 0) - before <= 12 + 1, `運載量限制帶回的物資（${gainedTotal}）`);

  // 搬遷避難所：取消研究與施工、防禦建築移除退 50%、設施保留、食物木材燃料只剩 10%
  const ga = Game.newGame({ playerName: 'A', classId: 'warrior', lat: 0, lon: 0 });
  ga.state.map.pois = fillPois([], 0, 0);
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  const home = ga.shelter.primary();
  home.facilities.farm.level = 3;
  home.facilities.researchCenter.level = 2;
  home.defenses[0] = { slot: 0, type: 'machineGun', level: 2, garrisonId: null };
  Object.keys(ga.state.resources).forEach((k) => { ga.state.resources[k] = 1000; });
  ga.state.research.active = { id: 'w_atk', level: 1, startAt: Date.now(), endAt: Date.now() + 3600e3, cost: { wood: 100 } };
  home.buildQueue.push({ kind: 'facility', id: 'farm', targetLevel: 4, startAt: Date.now(), endAt: Date.now() + 3600e3, cost: { wood: 200 } });
  const defCost = ga.shelter.defenseBuiltCost(home);
  const preview = ga.shelter.abandonPreview(home.id);
  assert(preview.relocate && preview.research && preview.builds === 1, '搬遷預覽列出要取消的研究與施工');
  const expWood = Math.floor((1000 + (preview.cancelled.wood || 0) + Math.floor((defCost.wood || 0) * 0.5)) * 0.1);
  const ab = ga.shelter.abandon(home.id);
  assert(ab.ok && !ga.shelter.hasShelter() && !ga.state.research.active, '搬遷時取消進行中的研究');
  assert(Math.abs(ga.state.resources.wood - expWood) <= 2, `食物、木材、燃料（含退還）只剩 10%（${ga.state.resources.wood} / ${expWood}）`);
  assert(ga.state.resources.food === 100 && Math.abs(ga.state.resources.fuel - Math.floor((1000 + (preview.cancelled.fuel || 0) + Math.floor((defCost.fuel || 0) * 0.5)) * 0.1)) <= 2, '搬遷後食物、燃料只剩 10%');
  assert(ga.shelter.canEstablish(ga.state.map.pois[1]).ok, '搬遷後可重新建立避難所');
  const nb = ga.shelter.establish(ga.state.map.pois[1]).base;
  assert(nb.kind === 'shelter' && nb.facilities.farm.level === 3 && nb.facilities.researchCenter.level === 2, '搬遷後設施等級保留');
  assert(nb.defenses.every((d) => !d.type), '搬遷後防禦建築不保留');
  assert(!ga.state.relocation, '套用後清除搬遷資料');

  // v18 NPC 據點：全地圖 3 個（共用名額）、等級固定、探索、掠奪、被攻陷後 24 小時在別處重生
  const gn = Game.newGame({ playerName: 'N', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gn.state.map.pois = fillPois([], 25.0339, 121.5645);
  gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
  setHour(gn, 10);
  const t0 = Date.now();
  const { NPC_BASE: NB0 } = await import('../src/config/npcs.js');
  gn.npcs.update(t0);
  await new Promise((r) => { setTimeout(r, 20); });
  gn.state.npcs.nextSpawnAt = 0;
  gn.npcs.update(t0 + 1000);
  assert(gn.npcs.list.length === NB0.max && gn.npcs.list.every((n) => /^gx:\d:0$/.test(n.ident) && n.level === NB0.level), `全地圖 ${NB0.max} 個 NPC 據點、等級固定 Lv${NB0.level}（${gn.npcs.list.length} 個）`);
  const npc = gn.npcs.list[0];
  npc.trip = null;
  npc.nextExploreAt = t0;
  npc.nextRaidAt = t0 + 1e9;
  gn.npcs.update(t0 + 2000);
  assert(npc.trip?.kind === 'explore', 'NPC 會外出探索');
  const target = gn.state.map.pois.find((p) => p.id === npc.trip.poiId);
  gn.npcs.update(npc.trip.endAt + 1);
  assert(gn.poiShare.view(target, npc.trip ? Date.now() : target.lootedDay + 1).empty || target.lootedBy?.kind === 'npc', 'NPC 探索後建築被搜刮一空');
  assert(gn.npcs.aggression() < 0.5, '文明度低時 NPC 不太積極');
  // 掠奪：玩家沒有防禦且無人在家 → 被搶
  gn.state.survivors.forEach((s) => { s.status = 'exploring'; });
  Object.keys(gn.state.resources).forEach((k) => { gn.state.resources[k] = 1000; });
  // 放在據點附近：掠奪隊白天就會抵達（太遠會在入夜後才到而撤退）
  npc.lat = gn.shelter.primary().lat + 0.004;
  npc.lon = gn.shelter.primary().lon;
  npc.trip = null;
  npc.wounded = 0;
  npc.nextRaidAt = t0;
  // 其他 NPC 不在掠奪中（避免同時攻打的機制擋下這次）
  gn.npcs.list.forEach((m) => { if (m !== npc && m.trip?.kind === 'raid') m.trip = null; });
  // 等級差上限：倖存者最高 6 人平均 Lv1 時，Lv30 的 NPC 不會來掠奪
  gn.state.survivors.forEach((s) => { s.level = 30; });
  assert(gn.npcs.raidLevelCap() === 50, `NPC 掠奪等級上限最多高出 20 級（${gn.npcs.raidLevelCap()}）`);
  gn.state.survivors.forEach((s) => { s.level = 10; });
  assert(gn.npcs.raidLevelCap() === 26, `NPC 掠奪等級上限 = 倖存者平均等級 × 倍率（Lv10 ×2.6：${gn.npcs.raidLevelCap()}）`);
  gn.state.survivors.forEach((s) => { s.level = 4; });
  assert(gn.npcs.raidLevelCap() === 6, `低等級時倍率較低（Lv4：${gn.npcs.raidLevelCap()}）`);
  gn.npcs.update(t0 + 2500);
  assert(!npc.trip, '超過等級上限的 NPC 不會來掠奪');
  npc.nextRaidAt = t0;
  gn.state.survivors.forEach((s) => { s.level = 30; });
  gn.npcs.update(t0 + 3000);
  assert(npc.trip?.kind === 'raid', '白天 NPC 會出動掠奪');
  gn.npcs.update(npc.trip.startAt + npc.trip.travelMs + 1);
  assert(gn.state.resources.wood < 1000, `掠奪成功搶走資源（木材 1000 → ${gn.state.resources.wood}）`);
  // 夜晚屍潮期間不出動
  npc.trip = null;
  npc.nextRaidAt = t0;
  setHour(gn, 22);
  gn.npcs.update(Date.now());
  assert(!npc.trip, '夜晚屍潮期間 NPC 不會來襲');
  // 玩家攻陷 NPC 據點
  setHour(gn, 10);
  gn.state.survivors.forEach((s) => { s.status = 'idle'; });
  const weak = gn.npcs.list[1];
  weak.level = 1;
  weak.trip = null;
  const hero = gn.survivors.leader();
  hero.level = 50;
  hero.hp = null;
  hero.severe = false;
  gn.territory.noticed = () => false; // 只測攻打本身，不讓路上經過的其他 NPC 警戒範圍影響結果
  // v10：攻打時的守軍比外出掠奪的隊伍多且強（需要多人集結）
  const raidG = gn.npcs.garrison(weak);
  const assaultG = gn.npcs.garrison(weak, { assault: true });
  assert(assaultG.length >= raidG.length && assaultG.at(-1).maxHp > raidG.at(-1).maxHp && assaultG.at(-1).atk > raidG.at(-1).atk, '攻打 NPC 據點時守軍人數與強度提高，外出掠奪的隊伍不變');
  // 這裡只測攻陷流程：守軍只留首領
  const gar0 = gn.npcs.garrison.bind(gn.npcs);
  gn.npcs.garrison = (n, o) => gar0(n).slice(-1);
  const atk = gn.exploration.start(weak.id, ['leader'], 5, false, Date.now(), { kind: 'raid' });
  assert(atk.ok, '派隊攻打 NPC 據點');
  const coinsBefore = gn.state.player.coins;
  const [rr] = gn.exploration.update(Date.now() + 3 * 3600e3, { silent: true });
  gn.npcs.garrison = gar0;
  assert(rr.success && !gn.npcs.get(weak.id) && gn.state.player.coins > coinsBefore, '攻陷 NPC 據點搶到資源，據點被摧毀');
  const dd = gn.shared.get('npc', weak.sid);
  assert(dd?.dc === 1 && dd.destroyed && dd.destroyed.respawnAt - dd.destroyed.at === NB0.respawnMs && gn.npcs.goneIdent(weak.ident), '被消滅後 24 小時才在別處重新出現（共用資料記錄消滅次數）');
}

// ---- 11. v5：研究等級制、招募、裝備型號、分級製作、圍牆修繕 ----
{
  const { MAX_RESEARCH_LEVEL } = await import('../src/config/research.js');
  const { craftRarityTable } = await import('../src/config/equipment.js');
  const { survivorRarityTable } = await import('../src/config/survivors.js');
  const gr = Game.newGame({ playerName: 'R', classId: 'warrior', lat: 0, lon: 0 });
  gr.state.map.pois = fillPois([], 0, 0);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  // 研究
  assert(Object.keys(RESEARCH).length >= 69, `研究項目至少為原本三倍（${Object.keys(RESEARCH).length}）`);
  assert(Object.values(RESEARCH).every((r) => r.maxLevel >= 1 && r.maxLevel <= MAX_RESEARCH_LEVEL), '每項科技都有等級，最高 10 級');
  const atk0 = gr.survivors.stats(gr.survivors.leader()).atk;
  gr.state.research.levels.w_atk = 10;
  gr.research.invalidate();
  const atk5 = gr.survivors.stats(gr.survivors.leader()).atk;
  assert(atk5 > atk0 * 1.15, `科技等級越高效果越大（攻擊 ${atk0} → ${atk5}）`);
  Object.keys(gr.state.resources).forEach((k) => { gr.state.resources[k] = 1e7; });
  gr.state.player.coins = 1e7;
  gr.state.player.parts = 1e4;
  fillSupplies(gr);
  assert(!gr.research.canStart('w_crit').ok, '沒有研究中心不能研究');
  gr.shelter.primary().facilities.researchCenter.level = 1;
  assert(gr.research.start('w_crit').ok, '開始研究 Lv1');
  gr.research.update(Date.now() + 1e9);
  assert(gr.research.level('w_crit') === 1, '研究完成升到 Lv1');
  assert(!gr.research.canStart('w_crit').ok, '第 2 級需要研究中心 Lv2');
  assert(!gr.shelter.isDefenseUnlocked('machineGun'), '未研究不能建機槍塔');
  gr.state.research.levels.d_mg = 1;
  gr.research.invalidate();
  assert(gr.shelter.isDefenseUnlocked('machineGun'), '研究「機槍塔」解鎖機槍塔');
  // 舊研究遷移
  const old = JSON.parse(JSON.stringify(gr.state));
  old.version = 6;
  old.research = { completed: ['wpn1', 'def1', 'srv1'], active: { id: 'wpn2', startAt: 0, endAt: 1 } };
  const mig = SaveManager.migrate(old);
  assert(mig.research.levels.w_atk === 3 && mig.research.levels.d_mg === 1 && mig.research.levels.s_scout === 3 && !mig.research.active, '舊研究轉換為新科技等級');

  // 招募品級機率
  const so0 = survivorRarityTable(0);
  const so10 = survivorRarityTable(15);
  assert(so0.legendary === 0 && Math.abs(so0.epic - 0.1) < 1e-9, '倖存者初始稀有 0%、罕見 0.1%');
  assert(Math.abs(so10.legendary - 3) < 1e-9 && Math.abs(Object.values(so10).reduce((a2, b2) => a2 + b2, 0) - 100) < 1e-9, '招募技術滿級傳奇 3%');
  gr.survivors.updateBoard(Date.now());
  assert(gr.state.recruitBoard.list.length === 2, '固定出現兩位可招募的倖存者');
  const firstIds = gr.state.recruitBoard.list.map((c) => c.id).join();
  gr.survivors.updateBoard(Date.now() + 1000);
  assert(gr.state.recruitBoard.list.map((c) => c.id).join() === firstIds, '一小時內名單不變');
  gr.survivors.updateBoard(Date.now() + 3600e3 + 1000);
  assert(gr.state.recruitBoard.list.map((c) => c.id).join() !== firstIds, '每小時更新名單');
  gr.shelter.primary().facilities.dormitory.level = 8;
  const n0 = gr.state.survivors.length;
  assert(gr.survivors.hireFromBoard(gr.state.recruitBoard.list[0].id).ok && gr.state.survivors.length === n0 + 1, '招募固定出現的倖存者');
  const legends = Array.from({ length: 3000 }, () => gr.survivors.rollRarity()).filter((r) => r === 'legendary').length;
  assert(legends === 0, '初始不會招募到稀有倖存者');

  // 裝備型號
  const byType = {};
  Object.values(ITEM_MODELS).forEach((md) => { byType[md.type] = (byType[md.type] || 0) + 1; });
  const meleeNames = Object.values(ITEM_MODELS).filter((md) => md.type === 'melee').map((md) => md.name);
  assert(['拳套', '小刀', '菜刀', '球棒', '水管', '鐵鍬', '開山刀', '斧頭', '武士刀', '電鋸'].every((n) => meleeNames.includes(n)), '近戰武器 10 種');
  assert(['pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'lmg', 'crossbow'].every((t) => byType[t] >= 10), `槍類各至少 10 種（${['pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'lmg'].map((t) => byType[t]).join('/')}）`);
  assert(['helmet', 'armor', 'legs', 'gloves', 'boots'].every((t) => byType[t] >= 10), '頭盔、衣服、護腿、手套、鞋子各至少 10 種');
  assert(byType.backpack === 7, '背包 7 種大小');
  const lowDrops = Array.from({ length: 400 }, () => gr.equipment.generate({ level: 1, type: 'rifle' }).tier);
  const highDrops = Array.from({ length: 400 }, () => gr.equipment.generate({ level: 45, type: 'rifle' }).tier);
  const avg = (a2) => a2.reduce((x, y) => x + y, 0) / a2.length;
  assert(avg(lowDrops) < avg(highDrops) && lowDrops.filter((t) => t >= 9).length < 8, `越強的型號越難取得（低等平均 T${avg(lowDrops).toFixed(1)}、高等平均 T${avg(highDrops).toFixed(1)}）`);
  // 製作
  assert(craftRarityTable(0).legendary === 0 && Math.abs(craftRarityTable(0).epic - 0.1) < 1e-9 && Math.abs(craftRarityTable(15).legendary - 3) < 1e-9 && Math.abs(craftRarityTable(15).epic - 8) < 1e-9, '製作初始傳奇 0%、罕見 0.1%，滿級傳奇 3%、罕見 8%（與招募相同）');
  const sumT = Object.values(craftRarityTable(7)).reduce((a, b) => a + b, 0);
  assert(Math.abs(sumT - 100) < 1e-9 && Math.abs(craftRarityTable(15).common - 33) < 1e-9, '製作品級機率合計 100%');
  const eq = gr.equipment;
  assert(eq.canCraftModel('knuckles').ok && eq.workbench() === 0, '簡易製作不需要工作台');
  assert(!eq.canCraftModel('bat').ok, '其他裝備需要工作台');
  gr.shelter.primary().facilities.workbench.level = 3;
  assert(eq.canCraftModel('bat').ok && !eq.canCraftModel('machete').ok, '工作台等級越高可製作的型號越多');
  assert(!eq.canCraftModel('revolver').ok, '槍械需要研究「槍械製造」');
  gr.state.research.levels.c_gun = 1;
  gr.research.invalidate();
  assert(eq.canCraftModel('revolver').ok && !eq.canCraftModel('uzi').ok, '槍械製造等級決定可製作的槍種');
  const made = Array.from({ length: 2000 }, () => { fillSupplies(gr); const it = eq.craft('knife').item; gr.state.inventory.items = []; return it.rarity; });
  assert(!made.includes('legendary'), '製作技術 0 級時不會做出稀有裝備');
  // 背包增加運載量、電鋸耗油
  const lead = gr.survivors.leader();
  const cargo0 = gr.vehicles.tripStats([lead], []).cargo;
  const pack = eq.generate({ level: 5, model: 'pack3', rarity: 'common' });
  eq.addItem(pack);
  eq.equip(lead.id, pack.id);
  assert(gr.vehicles.tripStats([lead], []).cargo > cargo0 + 100, '背包越大運載量越多');
  const saw = eq.generate({ level: 5, model: 'chainsaw', rarity: 'common' });
  eq.addItem(saw);
  eq.equip(lead.id, saw.id);
  gr.state.resources.fuel = 10;
  gr.combat.simulate([lead], [gr.combat.createEnemy('walker', 1)]);
  assert(gr.state.resources.fuel === 7, '電鋸每場戰鬥消耗燃料');
  // 圍牆不會自行修復，需修繕人員並消耗資源
  const home = gr.shelter.primary();
  home.wallHp = 100;
  lead.job = 'idle';
  gr.state.survivors.forEach((x) => { x.job = 'idle'; });
  gr.shelter.update(Date.now(), 60000);
  assert(Math.round(gr.shelter.wallHp(home)) === 100, '沒有修繕人員時圍牆不會恢復');
  lead.job = 'repair';
  const wood0 = gr.state.resources.wood;
  gr.shelter.update(Date.now(), 60000);
  assert(gr.shelter.wallHp(home) > 100 && gr.state.resources.wood < wood0, '修繕人員修理圍牆並消耗木材');
  gr.state.resources.wood = 0;
  const hpNow = gr.shelter.wallHp(home);
  gr.shelter.update(Date.now(), 60000);
  assert(gr.shelter.wallHp(home) === hpNow, '材料不足時無法修繕');
}

// ---- 12. v6：即時存檔防重讀、突破、招募費、探索時間、背包倉庫 ----
{
  const gs = Game.newGame({ playerName: 'S', classId: 'scout', lat: 25.03, lon: 121.56 });
  gs.state.map.pois = fillPois([], 25.03, 121.56);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  Object.keys(gs.state.resources).forEach((k) => { gs.state.resources[k] = 1e5; });
  gs.state.player.coins = 1e6;
  // 固定種子：讀回同一份存檔，製作結果相同（無法靠重新讀檔刷結果）
  gs.shelter.primary().facilities.dormitory.level = 8;
  const snap = JSON.parse(JSON.stringify(SaveManager.pack(gs.state)));
  const a1 = gs.equipment.craft('knife').item;
  const gs2 = new Game(SaveManager.migrate(JSON.parse(JSON.stringify(snap))));
  const a2 = gs2.equipment.craft('knife').item;
  assert(a1.rarity === a2.rarity && JSON.stringify(a1.stats) === JSON.stringify(a2.stats) && a1.name === a2.name, '重新讀檔後製作結果相同（種子隨存檔保存）');
  const b1 = gs.equipment.craft('knife').item;
  assert(JSON.stringify(b1.stats) !== JSON.stringify(a1.stats) || b1.rarity !== a1.rarity || b1.name !== a1.name, '連續製作結果仍然隨機');
  const r1 = gs.survivors.recruitRoll().offer.map((c) => `${c.rarity}${c.classId}${c.level}`).join();
  const gs3 = new Game(SaveManager.migrate(JSON.parse(JSON.stringify(snap))));
  gs3.equipment.craft('knife');
  const r3 = gs3.survivors.recruitRoll().offer.map((c) => `${c.rarity}${c.classId}${c.level}`).join();
  assert(r1 === r3, '重新讀檔後招募候選人相同');
  // 即時存檔：主存檔不含地圖建築，體積小；建築另存
  const main = JSON.stringify(SaveManager.packMain(gs.state));
  const full = JSON.stringify(SaveManager.pack(gs.state));
  assert(main.length < full.length && !main.includes('poiPack'), `即時存檔不含地圖建築（${Math.round(main.length / 1024)}KB / 完整 ${Math.round(full.length / 1024)}KB）`);
  gs.state.map.pois[3].lootedDay = 99999;
  const back = SaveManager.mergeMap(SaveManager.migrate(JSON.parse(JSON.stringify(SaveManager.packMain(gs.state)))), JSON.parse(JSON.stringify(SaveManager.packMap(gs.state))));
  assert(back.map.pois.length === gs.state.map.pois.length && back.map.pois[3].lootedDay === 99999, '主存檔＋建築清單合併後還原搜刮紀錄');
  let saves = 0;
  gs.bus.on('game:save', () => { saves += 1; });
  gs.started = true;
  gs.log('測試事件');
  await new Promise((r) => setTimeout(r, 0));
  assert(saves >= 1, '任何事件都會立即存檔');

  // 招募需要額外支付金錢
  gs.survivors.updateBoard(Date.now());
  const cand = gs.state.recruitBoard.list[0];
  const fee = gs.survivors.hireCost(cand).coins;
  const coins0 = gs.state.player.coins;
  assert(fee > 0 && gs.survivors.hireFromBoard(cand.id).ok && gs.state.player.coins === coins0 - fee, `附近的倖存者需支付雇用費（💰${fee}）`);
  const offer = gs.survivors.recruitRoll().offer;
  const coins1 = gs.state.player.coins;
  gs.survivors.pickRecruit(offer[0].id);
  assert(gs.state.player.coins === coins1 - gs.survivors.hireCost(offer[0]).coins, '廣播招募選擇後也要支付雇用費');

  // 探索時間依地點大小與危險度
  const { baseSizeOf } = await import('../src/config/civilization.js');
  const huge = gs.state.map.pois.find((p) => baseSizeOf(p) === 'huge');
  const smallP = gs.state.map.pois.find((p) => baseSizeOf(p) === 'small');
  const mins = gs.state.map.pois.map((p) => gs.exploration.searchMinutes(p));
  assert(Math.max(...mins) <= 8 && gs.exploration.searchMinutes(huge) > gs.exploration.searchMinutes(smallP), `搜索時間依大小與危險度（最長 ${Math.max(...mins)} 分鐘）`);
  const lead = gs.survivors.leader();
  Object.assign(lead, { status: 'idle', severe: false, hp: null });
  const ex = gs.exploration.start(huge.id, ['leader'], 60);
  assert(ex.ok && ex.exp.durationMin === gs.exploration.searchMinutes(huge), '派遣探索不再選擇時長，由地點決定');
  gs.exploration.recall(ex.exp.id);
  {
    const toasts = [];
    const tb = gs.toast; gs.toast = (m) => toasts.push(m);
    const reps = gs.exploration.update(Date.now() + 5000);
    gs.toast = tb;
    const rc = reps[0];
    assert(rc && rc.recalled && !rc.success && toasts.some((m) => m.includes('隊伍已召回')) && !toasts.some((m) => m.includes('受挫')), `召回的隊伍提示「隊伍已召回」，不是「受挫」（${toasts.join(' / ')}）`);
  }

  // 個人背包與倉庫
  gs.state.resources.food = 500;
  assert(gs.survivors.withdraw('leader', 'food', 30).ok && lead.bag.food === 30 && gs.state.resources.food === 470, '從倉庫取出放進背包');
  const loW = gs.survivors.loadoutWeight(lead);
  assert(gs.survivors.withdraw('leader', 'food', 1e6).n === Math.floor(gs.survivors.bagCap(lead) - loW) - 30, '背包受負重上限限制（扣掉彈藥欄、藥品欄重量）');
  assert(gs.survivors.deposit('leader', 'food', 10).ok && gs.survivors.carried('food') === Math.floor(gs.survivors.bagCap(lead) - loW) - 10, '背包存入倉庫，總量含隊員攜帶');
  lead.status = 'exploring';
  assert(!gs.survivors.deposit('leader', 'food', 1).ok, '不在避難所無法存取倉庫');
  lead.status = 'idle';
  lead.bag = {};
  const lost = gs.survivors.stash([lead], { wood: 10000 });
  const cap0 = Math.floor(gs.survivors.bagCap(lead) - gs.survivors.loadoutWeight(lead));
  assert(lead.bag.wood === cap0 && lost === 10000 - cap0, `倉庫放不下的探索物資由隊員背包攜帶（${lead.bag.wood}/${cap0}）`);

}

// ---- 13. v6.1：起始無產出、主角無品級、刪除進度移除公開資料 ----
{
  const gz = Game.newGame({ playerName: 'Z', classId: 'warrior', lat: 0, lon: 0 });
  gz.state.map.pois = fillPois([], 0, 0);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  const gross = gz.resources.rates().gross;
  assert(Object.values(gross).every((v) => v === 0), `遊戲起始沒有任何產出（${JSON.stringify(gross)}）`);
  const leader = gz.survivors.leader();
  assert(leader.rarity === null && gz.survivors.growthMul(leader) === 1.6, '主角沒有品級，成長比照傳奇');
  const oldSave = JSON.parse(JSON.stringify(gz.state));
  oldSave.version = 8;
  oldSave.survivors[0].rarity = 'uncommon';
  assert(SaveManager.migrate(oldSave).survivors[0].rarity === null, '舊存檔主角的品級移除');
  // 公開資料以帳號為身分：重新開始仍是同一身分；刪除進度時從世界移除
  const { WorldSync } = await import('../src/multiplayer/WorldSync.js');
  const calls = [];
  const provider = {
    worldNearby: async () => [], worldPut: async (id) => calls.push(['put', id]), worldDelete: async (id) => calls.push(['del', id]),
  };
  const cloud = { cfg: { auth: { id: 'acct1', token: 'tok1' } } };
  const w1 = new WorldSync(gz, provider, cloud);
  const gz2 = Game.newGame({ playerName: 'Z2', classId: 'warrior', lat: 0, lon: 0 });
  const w2 = new WorldSync(gz2, provider, cloud);
  assert(w1.identity().id === w2.identity().id, '同一帳號重新開始仍使用同一個公開身分（舊據點會被取代）');
  await w1.sync();
  assert(calls.some(([t]) => t === 'put'), '有據點時公開');
  await w2.sync();
  assert(calls.some(([t, id]) => t === 'del' && id === w2.identity().id), '沒有據點時從其他玩家的地圖移除');
  calls.length = 0;
  await w1.clear();
  assert(calls.length === 1 && calls[0][0] === 'del', '刪除進度時移除公開的據點與探索隊');
}

// ---- 14. v7：警戒範圍、繞路、敵對遭遇、外交、NPC 判斷 ----
{
  const { planRoute, pathLength, crossings } = await import('../src/map/routing.js');
  const A = { lat: 25, lon: 121 };
  const B = { lat: 25, lon: 121.01 };
  const circle = { lat: 25, lon: 121.005, r: 150 };
  const route = planRoute(A, B, [circle]);
  assert(route.length > 2 && crossings(route, [circle]).length === 0 && pathLength(route) > pathLength([A, B]), '路線會繞開警戒範圍（路程變長）');
  assert(crossings([A, B], [circle]).length === 1, '直線穿過時偵測到進入警戒範圍');

  const gt = Game.newGame({ playerName: 'T', classId: 'warrior', lat: 25, lon: 121 });
  gt.state.map.pois = fillPois([], 25, 121);
  // 避難所與目標都要在地圖範圍內（隨機產生的地點可能落在地圖外，沒有正常的路可以繞）
  const west = { lat: WORLD_CENTER.lat, lon: WORLD_CENTER.lon - 0.006 };
  const home = gt.state.map.pois.reduce((best, p) => ((p.lat - west.lat) ** 2 + (p.lon - west.lon) ** 2 < (best.lat - west.lat) ** 2 + (best.lon - west.lon) ** 2 ? p : best));
  gt.shelter.establish(home);
  const target = { id: 'far', type: 'shop', name: '目標', lat: home.lat, lon: home.lon + 0.012, osm: true };
  gt.state.map.pois.push(target);
  // 中立玩家的據點在路線中間：預設繞開
  gt.world = {
    others: [{ id: 'p1', name: '鄰居', civ: 10, trips: [], bases: [{ lat: home.lat, lon: home.lon + 0.006, name: '鄰居家', primary: true, size: 'medium', alert: 150, guards: 2, guardLevel: 3 }] }],
    identity: () => ({ id: 'me', token: 'x' }),
  };
  const zoneCircle = { lat: home.lat, lon: home.lon + 0.006, r: 150 };
  const pn = gt.territory.route(home, target);
  assert(crossings(pn, [zoneCircle]).length === 0, '非敵對（中立）據點的警戒範圍預設繞開');
  assert(gt.territory.threats(pn).length === 0, '中立據點不會攻擊');
  // 敵對：預設不繞開，有駐守人員會攻擊
  gt.territory.handleEvents([{ from: 'p1', fromName: '鄰居', type: 'attack', data: { win: true, lossPct: 0.1, base: '我家' } }]);
  Object.keys(gt.state.resources).forEach((k) => { gt.state.resources[k] = 1000; });
  gt.territory.handleEvents([{ from: 'p1', fromName: '鄰居', type: 'attack', data: { win: true, lossPct: 0.1 } }]);
  assert(gt.territory.relation('p1') === 'hostile' && gt.state.resources.wood === 900, '被其他玩家攻擊後變成敵對並損失資源');
  const ph = gt.territory.route(home, target);
  assert(crossings(ph, [zoneCircle]).length === 0 && gt.territory.threats(ph).length === 0, 'v9：敵對據點的警戒範圍也一律繞開，不會遭到攻擊');
  const lead = gt.survivors.leader();
  // 友好玩家的範圍不需要繞開
  gt.state.relations.players.p1 = { status: 'friend', name: '鄰居' };
  // 抄捷徑（直線）不受隨機路網影響：友好範圍不繞開就會直接穿過；中立、敵對則會繞開
  const pf = gt.territory.route(home, target, { mode: 'cut' });
  assert(crossings(pf, [zoneCircle]).length === 1 && pf.length === 2, '友好玩家的警戒範圍不需要繞開');
  gt.state.relations.players.p1 = { status: 'neutral', name: '鄰居' };
  assert(crossings(gt.territory.route(home, target, { mode: 'cut' }), [zoneCircle]).length === 0, '抄捷徑時中立玩家的警戒範圍也會繞開');
  gt.state.relations.players.p1 = { status: 'friend', name: '鄰居' };
  gt.world.others[0].trips = [{ id: 'tf', from: { lat: home.lat, lon: home.lon + 0.006 }, to: { lat: home.lat, lon: home.lon }, startAt: Date.now(), endAt: Date.now() + 600000, travelMs: 300000, searchMs: 0, members: 1 }];
  assert(!gt.threats().some((t) => t.includes('鄰居')), '友好玩家的隊伍靠近不顯示威脅');
  gt.world.others[0].trips = [];
  gt.state.relations.players.p1 = { status: 'hostile', name: '鄰居' };
  // 友好
  gt.territory.handleEvents([{ from: 'p2', fromName: '阿美', type: 'friendRequest' }]);
  assert(gt.territory.rel.requestsIn.p2, '收到友好請求');
  await gt.territory.acceptFriend('p2', '阿美');
  assert(gt.territory.relation('p2') === 'friend', '接受後成為友好');
  gt.territory.handleEvents([{ from: 'p2', fromName: '阿美', type: 'friendRemove' }]);
  assert(gt.territory.relation('p2') === 'neutral', '對方解除後回到中立');
  // NPC 一律敵對
  gt.state.npcs.list.push({ id: 'npcX', name: '測試幫', lat: home.lat + 0.006, lon: home.lon, level: 5, poiId: 'x', resources: {}, coins: 0, nextLevelAt: Infinity, nextExploreAt: Infinity, nextRaidAt: Infinity, trip: null });
  assert(gt.territory.zones().find((z) => z.id === 'npcX').relation === 'hostile', 'NPC 一律敵對');
  // NPC 判斷：玩家據點防禦強就繞路，弱就直接穿過
  const npc = gt.state.npcs.list.find((x) => x.id === 'npcX');
  const across = { lat: home.lat - 0.006, lon: home.lon };
  const homeBase = gt.shelter.primary();
  Object.assign(lead, { job: 'guard', level: 1, status: 'idle', severe: false, hp: null });
  gt.npcs.baseDefense = () => 0;
  const weak = gt.npcs.tripTimes(npc, across, 0);
  assert(weak.avoided === 0 && weak.crossings.length >= 1, 'NPC 判斷沒有威脅時直接穿過玩家警戒範圍（有駐守人員會被攻擊）');
  gt.npcs.baseDefense = () => 1e9;
  const strong = gt.npcs.tripTimes(npc, across, 0);
  assert(strong.avoided === 1 && strong.crossings.length === 0, 'NPC 判斷有威脅時繞開玩家警戒範圍');
  void homeBase;
}

// ---- 15. 物品空間：格子與重量 ----
{
  const { BAG_BASE_SLOTS, STORE_BASE_SLOTS, itemSize } = await import('../src/config/equipment.js');
  const gi = Game.newGame({ playerName: 'I', classId: 'warrior', lat: 0, lon: 0 });
  gi.state.map.pois = fillPois([], 0, 0);
  gi.shelter.establish(gi.state.map.pois.find((p) => gi.shelter.canEstablish(p).ok));
  const eq = gi.equipment;
  const lead = gi.survivors.leader();
  assert(eq.storeCap() === STORE_BASE_SLOTS && eq.bagSlotCap(lead) === BAG_BASE_SLOTS, `倉庫初始 ${STORE_BASE_SLOTS} 格、隊員背包初始 ${BAG_BASE_SLOTS} 格`);
  gi.shelter.primary().facilities.itemStore.level = 3;
  gi.state.research.levels.i_shelves = 2;
  gi.research.invalidate();
  assert(eq.storeCap() === STORE_BASE_SLOTS + 26 + 14, '升級物品倉庫與研究可增加物品格子');
  gi.shelter.primary().facilities.itemStore.level = 1;
  gi.state.research.levels.i_shelves = 0;
  gi.research.invalidate();
  const lmg = eq.generate({ level: 5, model: 'm249', rarity: 'common' });
  const knife = eq.generate({ level: 5, model: 'knife', rarity: 'common' });
  assert(itemSize(lmg) === 1 && itemSize(knife) === 1, '所有物品都只佔一格');
  // 消耗品同種類堆疊一格、裝備不堆疊
  gi.state.resources.food = 500;
  gi.state.resources.wood = 500;
  gi.survivors.withdraw(lead.id, 'food', 5);
  gi.survivors.withdraw(lead.id, 'food', 5);
  gi.survivors.withdraw(lead.id, 'wood', 3);
  assert(eq.bagSlotsUsed(lead) === 2 && lead.bag.food === 10, '同種類消耗品堆疊在同一格');
  assert(gi.survivors.deposit(lead.id, 'food', Infinity).ok && !lead.bag.food && eq.bagSlotsUsed(lead) === 1, '可以全部存入倉庫');
  gi.survivors.deposit(lead.id, 'wood', Infinity);
  // 填滿倉庫
  let added = 0;
  const supplySlots = eq.supplySlots();
  while (eq.addItem(eq.generate({ level: 1, model: 'shovel', rarity: 'common' }), '測試')) added += 1;
  assert(eq.storeUsed() <= eq.storeCap() && added === eq.storeCap() - supplySlots, `倉庫滿了就放不下（放入 ${added} 件，材料物品佔 ${supplySlots} 格）`);
  Object.keys(gi.state.resources).forEach((k) => { gi.state.resources[k] = 1e5; });
  assert(!eq.craft('knife').ok, '倉庫空間不足時無法製作');
  // 放不下時由隊員背包攜帶
  const extra = eq.generate({ level: 1, model: 'pistolXbow', rarity: 'common' });
  assert(eq.addItem(extra, '測試', [lead]) && extra.loc === lead.id, '倉庫滿時物品放進隊員背包');
  assert(gi.survivors.bagLoad(lead) >= 4, '背包內物品計入負重');
  // 背包裝備增加格數
  const pack = eq.generate({ level: 1, model: 'pack3', rarity: 'common' });
  gi.state.inventory.items.push({ ...pack, loc: 'store' });
  eq.equip(lead.id, pack.id);
  assert(eq.bagSlotCap(lead) > BAG_BASE_SLOTS + 8, `背包裝備增加物品格數（${eq.bagSlotCap(lead)} 格）`);
  // 移動與穿戴
  gi.state.inventory.items = [];
  gi.state.supplies = {};
  const gun = eq.generate({ level: 1, model: 'm1911', rarity: 'common' });
  eq.addItem(gun, '測試');
  assert(eq.moveToBag(gun.id, lead.id).ok && gun.loc === lead.id && eq.storeUsed() === 0, '倉庫物品交給隊員攜帶');
  assert(eq.moveToStore(gun.id).ok && gun.loc === 'store', '隊員背包物品放回倉庫');
  eq.equip(lead.id, gun.id);
  assert(eq.storeUsed() === 0, '穿戴中的裝備不佔格子');
  assert(eq.unequip(lead.id, 'weapon').ok && eq.storeUsed() === itemSize(gun), '卸下後放回倉庫');
  const old = JSON.parse(JSON.stringify(gi.state));
  old.inventory.items.forEach((it) => { delete it.loc; });
  assert(SaveManager.migrate(old).inventory.items.every((it) => it.loc === 'store'), '舊存檔的物品都放在倉庫');
}

// ---- 16. v7.2：倉庫分類、堆疊上限、GPS 偵測 ----
{
  const { STACK_MAX } = await import('../src/config/equipment.js');
  const { FACILITIES } = await import('../src/config/facilities.js');
  const gq = Game.newGame({ playerName: 'Q', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  const home = gq.shelter.primary();
  assert(FACILITIES.warehouse.name === '消耗品倉庫' && FACILITIES.itemStore.name === '物品倉庫' && home.facilities.itemStore.level === 1, '倉庫分為消耗品倉庫與物品倉庫');
  const cap0 = gq.resources.storageCap();
  const slots0 = gq.equipment.storeCap();
  home.facilities.warehouse.level = 3;
  assert(gq.resources.storageCap() > cap0 && gq.equipment.storeCap() === slots0, '消耗品倉庫只提高消耗品上限');
  home.facilities.itemStore.level = 3;
  assert(gq.equipment.storeCap() === slots0 + 26, '物品倉庫提高物品格子');
  assert(gq.shelter.sizeInfo(home).total <= 20, '據點建築總數上限仍為 20');
  // 堆疊上限 9999
  const lead = gq.survivors.leader();
  gq.vehicles.memberCarry = () => 1e7;
  gq.state.resources.food = 50000;
  home.facilities.warehouse.level = 10;
  assert(STACK_MAX === 9999 && gq.survivors.withdraw(lead.id, 'food', STACK_MAX + 500).ok && gq.equipment.bagSlotsUsed(lead) === 2, `消耗品每格最多堆疊 ${STACK_MAX}（${STACK_MAX + 500} 佔 2 格）`);
  lead.bag = {};
  gq.state.resources.food = 2e6;
  const max = gq.survivors.withdraw(lead.id, 'food', 1e6);
  assert(max.n === gq.equipment.bagSlotCap(lead) * STACK_MAX, '背包格子決定可攜帶的消耗品上限');
  lead.bag = {};
  // v15.7：GPS 功能移除：舊存檔的偵測資料與設定一併清掉
  {
    const o = JSON.parse(JSON.stringify(gq.state));
    o.map.detected = { a: 1 }; o.settings.gps = true;
    const m = SaveManager.migrate(o);
    assert(!m.map.detected && !('gps' in m.settings) && !('gps' in gq), '移除 GPS：舊存檔的偵測資料與設定清除');
  }
  // 舊存檔：物品倉庫沿用原倉庫等級
  const old = JSON.parse(JSON.stringify(gq.state));
  old.version = 10;
  delete old.bases[0].facilities.itemStore;
  old.bases[0].facilities.warehouse.level = 4;
  assert(SaveManager.migrate(old).bases[0].facilities.itemStore.level === 4, '舊存檔的物品倉庫沿用原倉庫等級');
}

// ---- 17. v8：材料物品、彈藥、藥品、建築資源、殘留物資、屍潮波數、標記、攔截 ----
{
  const sup = await import('../src/config/supplies.js');
  const { POI_TYPES: PT } = await import('../src/config/poiTypes.js');
  const { stockOf: stock, remainOf } = await import('../src/systems/LootStock.js');
  const { RESOURCE_KEYS } = await import('../src/config/constants.js');
  const { MAX_MARKERS } = await import('../src/systems/MarkerSystem.js');
  const parts = sup.SUPPLY_KEYS.filter((k) => sup.SUPPLIES[k].cat === 'part');
  assert(parts.length >= 30, `零件至少 30 種（${parts.length}）`);
  assert(!RESOURCE_KEYS.includes('metal') && !RESOURCE_KEYS.includes('cloth') && !RESOURCE_KEYS.includes('medicine'), '金屬、布料、藥品不再是基本資源');
  ['techCotton', 'reinforced', 'coarse', 'cotton', 'linen'].forEach((k) => assert(sup.SUPPLIES[k]?.cat === 'fabric', `布料 ${k}`));
  ['gauze', 'bandage', 'vitamin', 'antibiotic', 'smallKit', 'mediumKit', 'largeKit'].forEach((k) => assert(sup.SUPPLIES[k]?.cat === 'med', `藥品 ${k}`));
  assert(sup.SUPPLIES.largeKit.heal === 1, '大型醫藥箱回復 100%');
  assert(sup.medWeight('largeKit') < sup.medWeight('bandage'), '回復量越高的藥品越稀有');
  // 所有成本都不再使用金屬／布料／藥品
  const costs = [
    ...Object.values(FACILITIES).flatMap((f) => [1, 5, 10].map((lv) => f.cost(lv))),
    ...Object.values(DEFENSES).flatMap((d) => [1, 10].map((lv) => d.cost(lv))),
    ...Object.keys(RESEARCH).map((id) => researchCostOf(id, 3)),
  ];
  assert(costs.every((c) => !('metal' in c) && !('cloth' in c) && !('medicine' in c)), '建造、升級、研究改用具體零件與布料');
  assert(costs.every((c) => Object.keys(c).every((k) => RESOURCE_KEYS.includes(k) || sup.isSupply(k) || k === 'coins' || k === 'parts')), '成本只含已知的資源與材料');
  const gk = Game.newGame({ playerName: 'K', classId: 'warrior', lat: 25, lon: 121 });
  gk.state.map.pois = fillPois([], 25, 121);
  gk.shelter.establish(gk.state.map.pois.find((p) => gk.shelter.canEstablish(p).ok));
  const { craftRecipe } = await import('../src/systems/EquipmentSystem.js');
  const r1 = craftRecipe(ITEM_MODELS.vest1);
  const r2 = craftRecipe(ITEM_MODELS.vest2);
  assert(r1.ironPlate && r1.techCotton, `基礎防彈衣需要鐵板與科技棉（${JSON.stringify(r1)}）`);
  assert(r2.steelPlate && r2.reinforced, `進階防彈衣需要鋼板與強化布料（${JSON.stringify(r2)}）`);
  // 舊存檔：金屬、布料、藥品換算成材料物品
  const old = JSON.parse(JSON.stringify(gk.state));
  old.version = 11;
  Object.assign(old.resources, { metal: 400, cloth: 200, medicine: 20 });
  delete old.supplies;
  const mig = SaveManager.migrate(old);
  assert(!('metal' in mig.resources) && mig.supplies.screw > 0 && mig.supplies.coarse > 0 && mig.supplies.bandage > 0, '舊存檔的金屬、布料、藥品換算成零件、布料、藥品');

  // 建築資源策略
  const days = Array.from({ length: 60 }, (_, i) => Date.UTC(2026, 0, 1 + i));
  const kinds = (type) => {
    const poi = { id: `t_${type}`, type, lat: 25, lon: 121 };
    const out = new Set();
    days.forEach((d) => Object.keys(stock(poi, d).resources).forEach((k) => out.add(sup.SUPPLIES[k]?.cat || k)));
    return out;
  };
  const res = kinds('residential');
  assert(res.has('food') && !res.has('ammo') && PT.residential.itemChance === 0 && PT.residential.loot.part < PT.residential.loot.food, `住宅區：食物、布料、低階藥品，少量零件（${[...res]}）`);
  const resMeds = new Set();
  days.forEach((d) => Object.keys(stock({ id: 'rm', type: 'residential', lat: 25, lon: 121 }, d).resources).forEach((k) => { if (sup.SUPPLIES[k]?.cat === 'med') resMeds.add(sup.SUPPLIES[k].tier); }));
  assert([...resMeds].every((t) => t <= 2), '住宅區只出現低階藥品');
  assert(kinds('military').has('ammo') && PT.military.itemChance > 0 && PT.police.itemChance > 0, '軍事基地、警局可出現裝備與彈藥');
  assert(kinds('forest').size === 1 && kinds('forest').has('wood'), '樹林只產木材');
  assert(PT.garage.loot.vehicle && kinds('garage').has('part'), '修車廠可取得載具與零件');
  assert(PT.supermarket && (PT.supermarket.amountMul || 1) > (PT.shop.amountMul || 1), '超市物資數量比商店多');
  assert(classify({ shop: 'car_repair' }) === 'garage' && classify({ shop: 'supermarket' }) === 'supermarket', 'OSM 修車廠與超市分類');

  // 藥品治療
  const lead = gk.survivors.leader();
  gk.survivors.setHp(lead, 1);
  gk.state.supplies.largeKit = 1;
  const hr = gk.survivors.heal(lead.id, 'largeKit');
  assert(hr.ok && gk.survivors.hpOf(lead) === gk.survivors.maxHp(lead), '大型醫藥箱回復 100% 生命');
  gk.survivors.setHp(lead, 1);
  gk.state.supplies.gauze = 1;
  gk.survivors.heal(lead.id, 'gauze');
  assert(gk.survivors.hpOf(lead) < gk.survivors.maxHp(lead) * 0.3, '紗布只回復少量生命');

  // 槍械需要彈藥
  const pistol = gk.equipment.generate({ level: 5, model: 'm1911', rarity: 'common' });
  gk.equipment.addItem(pistol, '測試');
  gk.equipment.equip(lead.id, pistol.id);
  delete gk.state.supplies.ammo9;
  lead.bag = {};
  const full = gk.survivors.stats(lead, 'ranged').atk;
  const noAmmo = gk.combat.unitFromSurvivor(lead).atk;
  assert(noAmmo < full, `沒有彈藥時無法使用槍械（攻擊 ${full} → ${Math.round(noAmmo)}）`);
  lead.bag = { ammo9: 10 };
  const withAmmo = gk.combat.unitFromSurvivor(lead).atk;
  assert(withAmmo >= full * 0.99 && lead.bag.ammo9 === 10 - sup.AMMO_FOR.pistol.perFight, '有彈藥時可使用槍械並消耗彈藥');
  gk.state.supplies.wood = 0;
  gk.state.resources.wood = 100;
  gk.state.supplies.nail = 10;
  const arrows0 = gk.state.supplies.arrow || 0;
  assert(gk.equipment.craftAmmo('arrow').ok && gk.state.supplies.arrow === arrows0 + sup.AMMO_RECIPES.arrow.batch, '可以製作箭矢');
  gk.state.supplies.ammo9 = 100;
  lead.bag = {};
  const far = gk.state.map.pois.find((p) => p.type === 'residential' && !gk.shelter.baseAtPoi(p.id));
  const ex = gk.exploration.start(far.id, [lead.id], 5);
  assert(ex.ok && lead.loadout.ammo?.key === 'ammo9' && lead.loadout.ammo.qty >= sup.AMMO_FOR.pistol.perFight * sup.AMMO_PACK_FIGHTS, `出發時自動把彈藥裝進彈藥欄（${lead.loadout.ammo?.qty}）`);
  gk.exploration.recall(ex.exp.id);
  gk.exploration.update(Date.now() + 5000, { silent: true });

  // 殘留物資：帶不走的留在建築裡，地圖顯示剩餘數量
  const target = gk.state.map.pois.find((p) => p.type === 'supermarket' && !gk.shelter.baseAtPoi(p.id));
  setHour(gk, 10);
  lead.bag = {};
  gk.equipment.unequip(lead.id, 'weapon');
  gk.state.map.zombieGroups = [];
  Object.assign(lead, { severe: false, hp: null });
  const e2 = gk.exploration.start(target.id, [lead.id], 5);
  e2.exp.cargo = 3; // 幾乎帶不動
  const rep = gk.exploration.update(e2.exp.endAt + 1, { silent: true })[0];
  const left = remainOf(target, gk.state.map.remain, e2.exp.startAt + e2.exp.travelMs);
  assert(rep && (!left || Object.values(left).some((v) => v > 0)), '探索結算完成');
  if (left) {
    const st2 = stock(target, Date.now(), gk.state.map.remain);
    assert(st2.partial && Object.keys(st2.resources).length > 0, `帶不走的物資殘留在建築內（${JSON.stringify(left)}）`);
  }

  // 突破後圍牆歸零
  const sk = gk.siege.of();
  setHour(gk, 23);
  gk.shelter.primary().wallHp = 1;
  sk.zombies = [];
  sk.spawn('walker');
  sk.zombies[0].x = 0;
  sk.zombies[0].y = 40;
  // 據點裡沒有人可以迎戰：圍牆一破就被攻破
  const healthy = gk.state.survivors.filter((sv) => !sv.severe);
  healthy.forEach((sv) => { sv.severe = true; });
  for (let i = 0; i < 100 && !sk.quiet(); i += 1) sk.update(0.1);
  healthy.forEach((sv) => { sv.severe = false; });
  assert(sk.quiet() && gk.shelter.wallHp(gk.shelter.primary()) === 0, '避難所被打壞後圍牆耐久歸零');
  for (let i = 0; i < 50; i += 1) sk.update(0.1);
  assert(gk.state.stats.breaches === 1 && gk.shelter.wallHp(gk.shelter.primary()) === 0, '圍牆不會自動恢復，需修理');

  // 標記地點
  const free = gk.state.map.pois.filter((p) => !gk.shelter.baseAtPoi(p.id));
  for (let i = 0; i < MAX_MARKERS; i += 1) assert(gk.markers.mark(free[i]).ok, `標記第 ${i + 1} 個地點`);
  assert(!gk.markers.mark(free[MAX_MARKERS]).ok, `最多標記 ${MAX_MARKERS} 個地點`);
  const markedPoi = free[0];
  gk.state.map.pois = gk.state.map.pois.filter((p) => p.id !== markedPoi.id);
  gk.markers.ensure();
  assert(gk.state.map.pois.some((p) => p.id === markedPoi.id), '標記的建築在重新掃描後仍保留');
  assert(gk.markers.unmark(markedPoi.id).ok && gk.markers.list.length === MAX_MARKERS - 1, '可以移除標記');

  // 攔截 NPC 隊伍
  setHour(gk, 10);
  const npcPoi = gk.state.map.pois.find((p) => !gk.shelter.baseAtPoi(p.id) && PT[p.type].danger >= 2);
  const npc = gk.npcs.spawnAt(npcPoi, 'x', Date.now(), true);
  npc.level = 1;
  const exploreTarget = gk.state.map.pois.find((p) => p.type === 'residential' && !gk.shelter.baseAtPoi(p.id) && p.id !== npcPoi.id);
  gk.npcs.launchExplore(npc, Date.now());
  if (!npc.trip) npc.trip = { kind: 'explore', poiId: exploreTarget.id, from: { lat: npc.lat, lon: npc.lon }, to: exploreTarget, startAt: Date.now(), endAt: Date.now() + 3600e3, travelMs: 1800e3, searchMs: 0, distanceM: 1000, crossings: [] };
  npc.trip.endAt = Date.now() + 10 * 3600e3;
  lead.level = 40;
  Object.assign(lead, { severe: false, hp: null, status: 'idle' });
  gk.state.expeditions = [];
  // 移動中的隊伍不能攔截，停下搜索時才可以
  npc.trip.startAt = Date.now();
  npc.trip.travelMs = Math.max(60e3, npc.trip.travelMs || 0);
  assert(!gk.intercept.canIntercept({ kind: 'npc', npcId: npc.id }).ok, '移動中的 NPC 隊伍不能攔截');
  npc.trip.startAt = Date.now() - npc.trip.travelMs - 1000;
  npc.trip.searchMs = 5 * 3600e3;
  const ic = gk.intercept.start({ kind: 'npc', npcId: npc.id }, [lead.id]);
  assert(ic.ok && ic.exp.kind === 'intercept', '可以派隊攔截 NPC 隊伍');
  gk.intercept.checkArrivals(ic.exp.startAt + ic.exp.travelMs + 1);
  assert(ic.exp.icptDone && ic.exp.icptResult.win && npc.trip?.hidden && npc.trip.endAt > Date.now(), `擊敗 NPC 隊伍，對方花時間撤回據點（${ic.exp.icptResult.events.join(' / ')}）`);
  assert(gk.npcs.trips().some((t) => t.npc === npc) && !gk.intercept.target({ kind: 'npc', npcId: npc.id }), '撤回中的 NPC 隊伍仍顯示在地圖上，但不能再攔截');
  const icRep = gk.exploration.update(ic.exp.endAt + 1, { silent: true })[0];
  assert(icRep?.success && Object.keys(icRep.resources).length > 0, '攔截成功搶走對方身上的物資');

  // 自己的隊伍被其他玩家攔截：撤回、背包物資被搶、不公開返程
  // 這段測攔截，不測 NPC 封鎖（隨機出現的 NPC 據點可能封鎖測試地點）
  gk.npcs.blockerOf = () => null;
  const e3 = gk.exploration.start(exploreTarget.id, [lead.id], 5);
  assert(e3.ok, `派隊探索（${e3.reason || ''}）`);
  lead.bag = { food: 30, nail: 5 };
  const sent = [];
  gk.territory.send = async (to, type, data) => { sent.push({ to, type, data }); return true; };
  gk.territory.handleEvents([{ from: 'p1', fromName: '敵人', type: 'intercept', data: { tripId: e3.exp.id, win: true } }]);
  assert(e3.exp.defeated && !Object.keys(lead.bag).length, '被攔截擊敗：隊員背包的物資全部被搶走');
  assert(sent.some((x) => x.type === 'plunder' && x.data.resources.food === 30), '戰利品透過事件信箱送給對方');
  gk.world = { others: [] };
  const { WorldSync } = await import('../src/multiplayer/WorldSync.js');
  const pres = WorldSync.prototype.presence.call({ game: gk });
  const back = pres.trips.find((t) => t.id === e3.exp.id);
  assert(back?.defeated, '被擊敗後的返程仍會顯示移動（標記為撤回中）');
  gk.world = { others: [{ id: 'p9', name: '他人', bases: [], trips: [{ ...back, id: 'x1' }] }] };
  assert(!gk.intercept.target({ kind: 'player', playerId: 'p9', tripId: 'x1' }), '撤回中的玩家隊伍不能再攔截');
  gk.world = { others: [] };
  const dr = gk.exploration.update(e3.exp.endAt + 1, { silent: true })[0];
  assert(dr && !dr.success && lead.status === 'idle', '撤回據點後結算');
  // 收到的戰利品需驗證
  const coins0 = gk.state.player.coins;
  const got = gk.intercept.receivePlunder({ resources: { food: 10, coins: 1e9, hack: 5, nail: 1e9 }, items: [{ model: 'nope' }, { model: 'knife', rarity: 'rare', level: 999 }] }, '測試');
  assert(gk.state.player.coins === coins0 && got.includes('「') && gk.state.inventory.items.some((i) => i.model === 'knife' && i.level <= 60), '收到的戰利品只接受已知物資與裝備，數值有上限');
}

// ---- 18. v8 追加：每日物資箱、任務成就、主線進度換算 ----
{
  const { MAIN_QUESTS: MQ, DAILY_POOL: DP, ACHIEVEMENTS: AC } = await import('../src/config/quests.js');
  const { QuestSystem } = await import('../src/systems/QuestSystem.js');
  const gc = Game.newGame({ playerName: 'Q', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  gc.quests.ensureDaily();
  assert(!gc.quests.openChest().ok, '未完成每日任務不能開物資箱');
  gc.state.quests.dailies.forEach((d) => { d.claimed = true; });
  const before = JSON.stringify(gc.state.supplies) + gc.state.inventory.items.length + gc.state.inventory.blueprints.length;
  const ch = gc.quests.openChest();
  assert(ch.ok && ch.lines.length >= 1 && before !== JSON.stringify(gc.state.supplies) + gc.state.inventory.items.length + gc.state.inventory.blueprints.length, `全部每日任務完成可開啟物資箱（${ch.lines.join('、')}）`);
  assert(!gc.quests.openChest().ok, '物資箱每天只能開一次');
  const w = QuestSystem.supplyWeights();
  assert(w.nail > w.ironPlate && w.ironPlate > w.titanium && w.bandage > w.largeKit, '物資箱：越高階的材料越難開到');
  [...MQ, ...DP, ...AC].forEach((q) => {
    if (q.cond.key) assert(STAT_KEYS.includes(q.cond.key), `任務 ${q.id} 的統計 ${q.cond.key} 存在`);
    Object.keys(q.reward).forEach((k) => assert(['coins', 'parts', 'food', 'wood', 'fuel', 'item'].includes(k) || SUPPLY_KEYS.includes(k), `任務 ${q.id} 獎勵 ${k} 有效`));
  });
  assert(AC.length >= 29 && DP.length >= 6, `任務與成就增加（每日 ${DP.length}、成就 ${AC.length}）`);
  assert(!DP.some((d) => ['researchDone', 'upgrades', 'itemsFound', 'healed', 'siegeKills'].includes(d.cond.key)), '每日任務不放受時間、運氣或夜晚限制的目標');
  gc.state.quests.dailies[0].id = 'd_research';
  gc.quests.ensureDaily();
  assert(gc.state.quests.dailies.length === 4 && gc.state.quests.dailies.every((d) => DP.some((x) => x.id === d.id)), '今天已經抽到的舊每日任務會被換掉');
  const old = JSON.parse(JSON.stringify(gc.state));
  old.version = 11;
  old.quests.mainIndex = 5; // 舊版第 6 個主線（m6 清理街道）
  assert(MQ[SaveManager.migrate(old).quests.mainIndex].id === 'm6', '舊存檔的主線進度依任務 ID 換算');
}

// ---- 19. v8.1：避難所防守消耗據點庫存彈藥，沒有彈藥只能近戰 ----
{
  const gd = Game.newGame({ playerName: 'D', classId: 'warrior', lat: 25, lon: 121 });
  gd.state.map.pois = fillPois([], 25, 121);
  gd.shelter.establish(gd.state.map.pois.find((p) => gd.shelter.canEstablish(p).ok));
  setHour(gd, 23);
  const lead = gd.survivors.leader();
  const rifle = gd.equipment.generate({ level: 5, model: 'ak47', rarity: 'common' });
  gd.equipment.addItem(rifle, '測試');
  gd.equipment.equip(lead.id, rifle.id);
  lead.job = 'guard';
  lead.bag = {};
  const sd = gd.siege.of();
  gd.state.supplies.ammo556 = 3;
  assert(sd.canShoot(lead), '據點庫存有彈藥時可以遠程射擊');
  const full = gd.survivors.stats(lead, 'ranged');
  const a1 = sd.attackPower(lead, full);
  const { guardShot } = await import('../src/systems/SiegeSystem.js');
  assert(a1.ranged && Math.abs(a1.value - guardShot(full)) < 1e-6 && a1.value > 0 && gd.state.supplies.ammo556 === 2, '防守射擊消耗據點庫存的彈藥');
  gd.state.supplies.ammo556 = 0;
  const a2 = sd.attackPower(lead, full);
  assert(!sd.canShoot(lead) && !a2.ranged && a2.value === gd.survivors.stats(lead, 'melee').atk, '沒有彈藥時只能近戰（失去武器攻擊力）');
  // 近戰只打得到貼在圍牆上的殭屍
  sd.zombies = [];
  sd.spawn('walker');
  const z = sd.zombies[0];
  Object.assign(z, { x: 0, y: 70, speed: 0, hp: 1e6, maxHp: 1e6 });
  for (let i = 0; i < 30; i += 1) sd.step(0.1);
  assert(z.hp === 1e6, '沒有彈藥時打不到遠處的殭屍');
  z.y = WORLDC.WALL_R + 2;
  for (let i = 0; i < 30; i += 1) sd.step(0.1);
  assert(z.hp < 1e6, '近戰可以攻擊貼在圍牆上的殭屍');
  // NPC 只看得到武器，不知道據點還有沒有彈藥
  gd.state.supplies.ammo556 = 0;
  const seenEmpty = gd.npcs.baseDefense(gd.shelter.primary());
  gd.state.supplies.ammo556 = 999;
  const seenFull = gd.npcs.baseDefense(gd.shelter.primary());
  assert(seenEmpty === seenFull, `NPC 判斷是否繞路時不會知道彈藥存量（${seenEmpty} = ${seenFull}）`);
  gd.state.supplies.ammo556 = 0;
  const realEmpty = sd.defenseDps();
  gd.state.supplies.ammo556 = 999;
  assert(sd.defenseDps() > realEmpty, '實際防禦強度仍會因為沒有彈藥而下降');
}

// ---- 20. v8.2：開局材料足夠升級第一批設施 ----
{
  const gs0 = Game.newGame({ playerName: 'N', classId: 'warrior', lat: 25, lon: 121 });
  gs0.state.map.pois = fillPois([], 25, 121);
  gs0.shelter.establish(gs0.state.map.pois.find((p) => gs0.shelter.canEstablish(p).ok));
  gs0.state.resources.wood = 1000; // 木材可從樹林取得，這裡只檢查零件與布料
  ['wall', 'warehouse', 'itemStore', 'farm'].forEach((id) => assert(gs0.shelter.canUpgradeFacility(null, id).ok, `開局的零件與布料足夠升級${FACILITIES[id].name}`));
}

// ---- 21. v8.3.2：返程中的隊伍不能召回 ----
{
  const gr2 = Game.newGame({ playerName: 'R', classId: 'warrior', lat: 25, lon: 121 });
  gr2.state.map.pois = fillPois([], 25, 121);
  gr2.shelter.establish(gr2.state.map.pois.find((p) => gr2.shelter.canEstablish(p).ok));
  const tgt = gr2.state.map.pois.find((p) => p.type === 'residential' && !gr2.shelter.baseAtPoi(p.id));
  const r = gr2.exploration.start(tgt.id, ['leader'], 5);
  assert(gr2.exploration.canRecall(r.exp), '前往中可以召回');
  assert(!gr2.exploration.canRecall(r.exp, r.exp.endAt - 1000), '返程中不顯示召回');
  r.exp.startAt -= r.exp.endAt - r.exp.startAt - 1000; r.exp.endAt = Date.now() + 1000;
  assert(!gr2.exploration.recall(r.exp.id).ok && gr2.state.expeditions.length === 1, '返程中的隊伍無法召回');
}

// ---- 22. v8.4：製作畫面的能力範圍 ----
{
  const gq2 = Game.newGame({ playerName: 'Q2', classId: 'warrior', lat: 25, lon: 121 });
  gq2.state.map.pois = fillPois([], 25, 121);
  gq2.shelter.establish(gq2.state.map.pois.find((p) => gq2.shelter.canEstablish(p).ok));
  const range = gq2.equipment.craftStatRange('knife');
  assert(range.atk && range.atk[0] < range.atk[1], `製作畫面顯示能力最小值與最大值（攻擊 ${range.atk}）`);
  let outside = 0;
  ['poor', 'common', 'uncommon', 'rare', 'epic'].forEach((rarity) => {
    for (let i = 0; i < 40; i += 1) {
      const it = gq2.equipment.generate({ level: gq2.equipment.craftLevel('knife'), model: 'knife', rarity });
      Object.entries(range).forEach(([k, [a, b]]) => { if (it.stats[k] < a - 1e-9 || it.stats[k] > b + 1e-9) outside += 1; });
    }
  });
  assert(outside === 0, `製作出的裝備數值都在顯示的範圍內（超出 ${outside}）`);
}

// ---- 23. v8.5：遊戲一天 = 現實 1 小時，舊存檔維持生存天數（v9 起時刻改為世界時間） ----
{
  assert(DAY_REAL_MS === 90 * 60000, '遊戲一天為現實 90 分鐘');
  {
    // v15.7：改成 90 分鐘一天的那一刻，時間連續不跳；之前照舊 60 分鐘一天
    TimeSysT.switchAt = SWITCH_REAL;
    const h0 = TimeSysT.hoursAt(SWITCH_REAL - 1); const h1 = TimeSysT.hoursAt(SWITCH_REAL + 1);
    const hb = TimeSysT.hoursAt(SWITCH_REAL - 3600000); const ha = TimeSysT.hoursAt(SWITCH_REAL + 5400000);
    TimeSysT.switchAt = WORLD_EPOCH_MS;
    assert(Math.abs(h1 - h0) < 0.01 && Math.abs((h0 - hb) - 24) < 0.01 && Math.abs((ha - h1) - 24) < 0.01, `切換前 60 分鐘一天、切換後 90 分鐘一天，時刻連續（${h0.toFixed(3)} → ${h1.toFixed(3)}）`);
  }
  const gt = Game.newGame({ playerName: 'T', classId: 'warrior', lat: 25, lon: 121 });
  gt.state.createdAt = Date.now() - 5.5 * 30 * 60000; // 舊制（30 分鐘一天）下的第 6 天 20:00
  const old = JSON.parse(JSON.stringify(gt.state));
  old.version = 12;
  const mig = SaveManager.migrate(old);
  const gm = new Game(mig);
  // 舊制換算以 60 分鐘一天為準（v15.7 切換前）
  TimeSysT.switchAt = Date.now() + 86400000;
  const sd = gm.time.survivalDay();
  TimeSysT.switchAt = WORLD_EPOCH_MS;
  assert(sd === 6, `舊存檔換算後生存天數不變（第 ${sd} 天）`);
}

// ---- 24. v8.7：據點遭襲紀錄 ----
{
  const gl = Game.newGame({ playerName: 'L', classId: 'warrior', lat: 25, lon: 121 });
  gl.state.map.pois = fillPois([], 25, 121);
  gl.shelter.establish(gl.state.map.pois.find((p) => gl.shelter.canEstablish(p).ok));
  const base = gl.shelter.primary();
  // 屍潮突破 → 防禦失敗，記錄損失與毀損建築
  setHour(gl, 23);
  const sl = gl.siege.of();
  sl.update(0.1);
  gl.state.resources.food = 1000;
  base.wallHp = 1;
  // 圍牆被打破後，據點裡的人員會先迎戰：打贏就不算攻破
  sl.spawn('walker');
  Object.assign(sl.zombies[0], { x: 0, y: 40 });
  for (let i = 0; i < 100 && sl.zombies.length; i += 1) sl.update(0.1);
  assert(!sl.quiet() && !(gl.state.defenseLog || []).some((e) => !e.success), '圍牆被打破後人員打贏，防線沒有被攻破');
  assert(base.wallHp === 0 && gl.shelter.wallHp(base) === 0, `圍牆耐久最低為 0，不會變成負數（${base.wallHp}）`);
  // 沒有人可以應戰時才被攻破
  gl.state.survivors.forEach((sv) => { sv.severe = true; });
  base.wallHp = 0;
  sl.spawn('walker');
  Object.assign(sl.zombies[0], { x: 0, y: 40 });
  for (let i = 0; i < 100 && !sl.quiet(); i += 1) sl.update(0.1);
  gl.state.survivors.forEach((sv) => { sv.severe = false; });
  const fail = gl.state.defenseLog[0];
  assert((fail?.damaged || []).length <= 2, `被攻破時最多損毀 2 棟建築（${(fail?.damaged || []).length}）`);
  assert(fail && !fail.success && fail.attacker === '屍潮' && fail.lost.food === 550 && fail.siege?.lossPct === 55, `屍潮突破時記錄防禦失敗與損失（${JSON.stringify(fail)}）`);
  // 撐過一夜 → 防禦成功
  const gl2 = Game.newGame({ playerName: 'L2', classId: 'warrior', lat: 25, lon: 121 });
  gl2.state.map.pois = fillPois([], 25, 121);
  gl2.shelter.establish(gl2.state.map.pois.find((p) => gl2.shelter.canEstablish(p).ok));
  gl2.shelter.primary().facilities.wall.level = 10;
  setHour(gl2, 23);
  const s2 = gl2.siege.of();
  for (let i = 0; i < 1200; i += 1) { s2.update(0.1); gl2.shelter.primary().wallHp = null; }
  setHour(gl2, 7);
  s2.update(0.1);
  const ok = gl2.state.defenseLog[0];
  assert(ok && ok.success && ok.waves >= 1, `天亮時記錄成功擋下屍潮（${JSON.stringify(ok)}）`);
  // NPC 掠奪成功 → 記錄損失與重傷
  const npcPoi = gl2.state.map.pois.find((p) => !gl2.shelter.baseAtPoi(p.id));
  const n = gl2.npcs.spawnAt(npcPoi, 'x', Date.now(), true);
  n.level = 40;
  const b2 = gl2.shelter.primary();
  gl2.state.resources.food = 1000;
  n.trip = { kind: 'raid', baseId: b2.id, startAt: Date.now() - 1000, travelMs: 0, endAt: Date.now() + 1000 };
  setHour(gl2, 10);
  gl2.npcs.resolveIncoming(n, n.trip, Date.now());
  const raid = gl2.state.defenseLog[0];
  assert(raid && raid.attacker.includes(n.name) && (raid.success || raid.lost.food > 0), `NPC 掠奪記錄結果與損失（${JSON.stringify(raid)}）`);
  assert(!raid.success ? raid.injured.length >= 0 : true, 'NPC 掠奪紀錄包含重傷名單');
}

// ---- 25. v9：黑市（全體共用、先到先得；取代流浪商人） ----
{
  const { BLACK_MARKET } = await import('../src/systems/BlackMarketSystem.js');
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon: 121 });
    gx.state.map.pois = fillPois([], 25, 121);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    return gx;
  };
  const gt = mk('T');
  const gu = mk('U');
  const store = new MemoryObjects();
  gt.shared.backend = store;
  gu.shared.backend = store;
  const shelfT = gt.blackMarket.shelf();
  const shelfU = gu.blackMarket.shelf();
  assert(shelfT.length === BLACK_MARKET.slots, `黑市有 ${BLACK_MARKET.slots} 項商品`);
  assert(JSON.stringify(shelfT.map((x) => [x.id, x.kind, x.key || x.item.model, x.qty || 1, x.price])) === JSON.stringify(shelfU.map((x) => [x.id, x.kind, x.key || x.item.model, x.qty || 1, x.price])), '所有玩家看到的黑市商品完全相同');
  // 每 10 分鐘全部一起換新
  const t0 = Date.now();
  const later = gt.blackMarket.shelf(t0 + BLACK_MARKET.rotateMs).map((x) => x.id);
  const diff = shelfT.filter((x, i) => x.id !== later[i]).length;
  assert(diff === BLACK_MARKET.slots, `每 10 分鐘 ${BLACK_MARKET.slots} 件全部換新（換了 ${diff} 件）`);
  // 比例與品級：大量取樣
  let gearN = 0;
  let legend = 0;
  let poor = 0;
  const N = 3000;
  for (let i = 0; i < N; i += 1) {
    const x = gt.blackMarket.good(i % 20, 100000 + i);
    if (x.kind === 'gear') gearN += 1;
    const r = x.kind === 'gear' ? x.item.rarity : x.rarity;
    if (r === 'legendary') legend += 1;
    if (r === 'poor') poor += 1;
  }
  assert(gearN / N > 0.11 && gearN / N < 0.19, `裝備約占 15%（${((gearN / N) * 100).toFixed(1)}%）`);
  assert(poor / N > 0.35 && poor / N < 0.45 && legend / N < 0.015, `品級機率：劣質約 40%、傳奇約 0.5%（${((poor / N) * 100).toFixed(1)}% / ${((legend / N) * 100).toFixed(2)}%）`);
  // 價格高於過去的流浪商人
  const gx = shelfT.find((x) => x.kind === 'supply');
  assert(gx.price >= Math.round(gt.blackMarket.supplyPrice(gx.key) * gx.qty * 1.5), '黑市價格高於過去的商人');
  const legendaryPrice = gt.blackMarket.gearPrice(gt.equipment.generate({ level: 5, model: 'm1911', rarity: 'legendary' }));
  const poorPrice = gt.blackMarket.gearPrice(gt.equipment.generate({ level: 5, model: 'm1911', rarity: 'poor' }));
  assert(legendaryPrice > poorPrice * 10, '越稀有越貴');
  // 購買：金錢不足、同時搶購只有一人成功、另一人退錢
  const good = shelfT.find((x) => x.kind === 'supply');
  gt.state.player.coins = 0;
  assert(!(await gt.blackMarket.buy(good.id)).ok && gt.state.player.coins === 0, '金錢不足不能購買');
  gt.state.player.coins = 1e6;
  gu.state.player.coins = 1e6;
  const before = gt.state.supplies[good.key] || 0;
  const beforeU = gu.state.supplies[good.key] || 0;
  const [rt, ru] = await Promise.all([gt.blackMarket.buy(good.id), gu.blackMarket.buy(good.id)]);
  assert(rt.ok !== ru.ok, `兩人同時購買同一項只有一人成功（${rt.ok}/${ru.ok}）`);
  const [win, lose] = rt.ok ? [gt, gu] : [gu, gt];
  assert(win.state.player.coins === 1e6 - good.price && lose.state.player.coins === 1e6, '買到的人扣錢，沒買到的人全額退還');
  assert((gt.state.supplies[good.key] || 0) + (gu.state.supplies[good.key] || 0) === before + beforeU + good.qty, '商品只交付一次');
  await lose.blackMarket.refresh();
  assert(lose.blackMarket.shelf().find((x) => x.id === good.id).soldTo, '另一位玩家立即看到已售出');
  // 每輪限買 1 件：買到的人這一輪不能再買；沒買到（被搶走）的人仍可以買別件
  assert(BLACK_MARKET.rotateMs === 30 * 60000 && BLACK_MARKET.perRound === 1, '黑市每 30 分鐘換新、每輪限買 1 件');
  const other = win.blackMarket.shelf().find((x) => !x.soldTo && x.id !== good.id && x.kind === 'supply');
  const coinsW = win.state.player.coins;
  const rAgain = await win.blackMarket.buy(other.id);
  assert(!rAgain.ok && rAgain.reason.includes('這一輪') && win.state.player.coins === coinsW, '每位玩家每一輪只能買 1 件（不扣錢）');
  assert(!lose.blackMarket.boughtThisRound(), '被別人搶先買走時，不算用掉自己的購買次數');
  win.state.bmBought.tick -= 1;
  assert(!win.blackMarket.boughtThisRound(), '下一輪換貨後可以再買');
  assert(!(await lose.blackMarket.buy(good.id)).ok, '已售出的商品不能再買');
  // 離線玩家：關閉遊戲期間別人買走，回來後同步看到已售出（不會因為沒有快取而重複購買）
  const go = mk('O');
  go.shared.backend = store;
  go.state.player.coins = 1e6;
  const r2 = await go.blackMarket.buy(good.id);
  assert(!r2.ok && go.state.player.coins === 1e6, '剛上線（沒有快取）的玩家也不能買到已售出的商品，金錢不變');
  // 連線失敗：退錢
  const gn = mk('N');
  gn.shared.backend = { objList: async () => [], objPut: async () => { const e = new Error('x'); e.kind = 'network'; throw e; } };
  gn.state.player.coins = 1e6;
  const g2 = shelfT.find((x) => x.kind === 'supply' && x.id !== good.id);
  const nBefore = gn.state.supplies[g2.key] || 0;
  const rn = await gn.blackMarket.buy(g2.id);
  assert(!rn.ok && gn.state.player.coins === 1e6 && (gn.state.supplies[g2.key] || 0) === nBefore, '連線失敗時購買取消並退錢');
  // 回收：沿用商人回收價，不需要商人在場
  gt.state.supplies.nail = 100;
  gt.state.supplies.titanium = 10;
  const c1 = gt.state.player.coins;
  assert(gt.blackMarket.sell('nail', 100).ok && !gt.state.supplies.nail && gt.state.player.coins === c1 + gt.blackMarket.buybackPrice('nail', 100), '可以把物資賣到黑市');
  const rN = gt.blackMarket.buybackRate('nail');
  const rT = gt.blackMarket.buybackRate('titanium');
  assert(rN >= 0.09 && rN <= 0.14 && rT > rN && rT <= 0.16, `回收價比例（${rN.toFixed(3)} / ${rT.toFixed(3)}）`);
  assert(!gt.blackMarket.sell('nail', 5).ok, '沒有的物資不能賣');
  const gi = gt.equipment.generate({ level: 5, model: 'm1911', rarity: 'rare' });
  gt.equipment.addItem(gi, 't');
  const c2 = gt.state.player.coins;
  const gp = gt.blackMarket.gearBuyback(gi);
  assert(gp > 0 && gt.blackMarket.sellItem(gi.id).ok && gt.state.player.coins === c2 + gp && !gt.equipment.getItem(gi.id), `裝備可以賣到黑市（💰${gp}）`);
}

// ---- 25c. v9／v18：NPC 據點所有玩家共用（全地圖 3 個名額，位置由第一位玩家寫入）、狀態同步（含對方離線） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const { NPC_BASE: NB } = await import('../src/config/npcs.js');
  const store = new MemoryObjects();
  const pois = fillPois([], 25.03, 121.565);
  const mk = (name, idx) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.565 });
    gx.state.map.pois = JSON.parse(JSON.stringify(pois));
    gx.shelter.establish(gx.state.map.pois[idx]);
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    return gx;
  };
  const sleep = (ms = 10) => new Promise((r) => { setTimeout(r, ms); });
  // 補齊名額：選位置寫入共用資料後再同步一次
  const sync = async (gx, t) => { gx.state.npcs.nextSpawnAt = 0; gx.npcs.update(t); await sleep(); await gx.shared.poll(); gx.state.npcs.nextSpawnAt = 0; gx.npcs.update(t); };
  const A = mk('A', 0);
  const B = mk('B', 0);
  setHour(A, 10);
  setHour(B, 10);
  const t0 = Date.now();
  // 連線到伺服器時：先讀到共用 NPC 資料才會顯示
  {
    const gw = Game.newGame({ playerName: 'W', classId: 'warrior', lat: 25.03, lon: 121.565 });
    gw.state.map.pois = JSON.parse(JSON.stringify(pois));
    gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
    gw.world = { myId: 'W', identity: () => ({ id: 'W', token: 't' }), provider: { objPut: store.objPut.bind(store), objList: store.objList.bind(store), objListMany: store.objListMany.bind(store) } };
    setHour(gw, 10);
    gw.npcs.update(t0);
    assert(gw.npcs.list.length === 0, '連線中尚未讀到共用 NPC 資料前不顯示 NPC');
    await gw.shared.poll();
    await sync(gw, t0);
    assert(gw.npcs.list.length === NB.max, `讀到共用資料後才顯示 NPC，全地圖 ${NB.max} 個（${gw.npcs.list.length}）`);
  }
  await A.shared.poll();
  await B.shared.poll();
  await sync(A, t0);
  await sync(B, t0);
  const ids = (gx) => gx.npcs.list.filter((n) => n.sid).map((n) => `${n.id}@${n.lat.toFixed(5)},${n.lon.toFixed(5)}:${n.level}:${n.name}`).sort().join('|');
  assert(A.npcs.list.length === NB.max && ids(A) === ids(B), `兩位玩家看到相同的 NPC 據點（位置、名稱、等級）（${A.npcs.list.length} 個）`);
  const sh = A.shelter.primary();
  assert(A.npcs.list.every((n) => haversine(n.lat, n.lon, sh.lat, sh.lon) >= NB.minFromShelterM), `NPC 據點離避難所至少 ${NB.minFromShelterM} 公尺`);
  assert(A.npcs.list.every((n, i) => A.npcs.list.every((m, j) => i === j || haversine(n.lat, n.lon, m.lat, m.lon) >= NB.apartM)), `NPC 據點之間至少 ${NB.apartM} 公尺`);
  // 位置已經寫入共用資料：之後的玩家（避難所不同）看到的位置也一樣
  const nA = A.npcs.list[0];
  const C = mk('C', 5);
  C.world.others = [{ id: 'X', bases: [{ lat: nA.lat, lon: nA.lon, alert: 120 }], trips: [] }];
  setHour(C, 10);
  await C.shared.poll();
  await sync(C, t0);
  assert(ids(C) === ids(A), '位置已經寫入共用資料：所有玩家看到相同的位置');
  // 新選的位置會避開其他玩家的據點
  {
    const pos = C.npcs.choosePos(0, 7, t0);
    const pos2 = (() => { C.world.others = [{ id: 'Y', bases: [{ lat: pos.lat, lon: pos.lon }], trips: [] }]; return C.npcs.choosePos(0, 7, t0); })();
    assert(haversine(pos.lat, pos.lon, pos2.lat, pos2.lon) >= NB.minFromShelterM, '選位置時避開其他玩家的據點（離所有避難所 400 公尺以上）');
    C.world.others = [];
  }
  // A 讓 NPC 受傷、擊退掠奪隊（v18 等級固定，改為損失人手）；B 同步後相同
  A.npcs.wound(nA, 2, t0);
  A.npcs.levelDown(nA);
  await sleep(5);
  await B.shared.poll();
  const nB = B.npcs.get(nA.id);
  assert(nB && nB.wounded === 3 && nB.level === NB.level && nA.level === NB.level, `NPC 的傷亡同步給其他玩家、等級固定（${nB?.wounded} / ${nB?.level}）`);
  // 兩人同時造成傷亡：累加，不會互相覆蓋
  await Promise.all([A.npcs.wound(nA, 1, t0), B.npcs.wound(nB, 1, t0)]);
  await A.shared.poll();
  await B.shared.poll();
  assert(A.npcs.get(nA.id)?.wounded === 5 && B.npcs.get(nA.id)?.wounded === 5, `兩位玩家同時造成的傷亡會累加（${A.npcs.get(nA.id)?.wounded}/${B.npcs.get(nA.id)?.wounded}）`);
  // 物資增減（例如掠奪玩家搶到的）寫入共用資料，兩人相同
  A.npcs.addResources(A.npcs.get(nA.id), { wood: 500 }, 300);
  await sleep(5);
  await B.shared.poll();
  assert((B.npcs.get(nA.id)?.resources.wood || 0) >= 500 && B.npcs.get(nA.id).coins >= 300, '掠奪玩家搶到的物資同步到共用資料');
  // B 離線（不執行）；A 摧毀 NPC；B 之後上線：該 NPC 已消失
  A.npcs.destroy(A.npcs.get(nA.id), t0);
  await sleep(5);
  assert(!A.npcs.get(nA.id), '摧毀後從自己的地圖消失');
  await B.shared.poll();
  assert(!B.npcs.get(nA.id), '離線的玩家上線同步後，被別人摧毀的 NPC 也消失');
  B.state.npcs.nextSpawnAt = 0;
  B.npcs.update(t0 + 1000);
  assert(!B.npcs.list.some((n) => n.sid === nA.sid) && B.npcs.list.length === NB.max - 1, '重生時間（24 小時）前同一個名額不會重新出現');
  // 24 小時後在別處出現新的據點（兩人相同）
  const later = t0 + NB.respawnMs + 60000;
  await sync(A, later);
  await B.shared.poll();
  await sync(B, later);
  const reA = A.npcs.list.find((n) => n.sid === nA.sid);
  assert(reA && reA.dc === 1 && haversine(reA.lat, reA.lon, nA.lat, nA.lon) > 1 && ids(A) === ids(B), '24 小時後在別處重新出現，兩位玩家看到的仍然相同');
  // 單機（沒有伺服器）：摧毀的 NPC 重新開啟後仍然消失
  const S = Game.newGame({ playerName: 'S', classId: 'warrior', lat: 25.03, lon: 121.565 });
  S.state.map.pois = JSON.parse(JSON.stringify(pois));
  S.shelter.establish(S.state.map.pois.find((p) => S.shelter.canEstablish(p).ok));
  await sync(S, t0);
  const ns = S.npcs.list.find((n) => n.sid);
  S.npcs.destroy(ns, t0);
  await sleep(5);
  const S2 = new Game(JSON.parse(JSON.stringify(S.state)));
  await S2.shared.poll();
  S2.npcs.update(t0 + 1000);
  assert(ns && !S2.npcs.list.some((n) => n.sid === ns.sid), '單機時共用狀態存在存檔中');
}

// ---- 25d. v9：夜晚殭屍群與 Boss 所有玩家共用、擊倒同步（含對方離線） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const store = new MemoryObjects();
  const pois = fillPois([], 25.05, 121.05);
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.05, lon: 121.05 });
    gx.state.map.pois = JSON.parse(JSON.stringify(pois));
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    setHour(gx, 22);
    return gx;
  };
  const A = mk('A');
  const B = mk('B');
  A.zombies.refresh();
  B.zombies.refresh();
  const sig = (gx) => gx.state.map.zombieGroups.map((z) => `${z.id}:${z.enemyId}:${z.count}:${z.level}:${z.lat.toFixed(5)}`).sort().join('|');
  assert(A.state.map.zombieGroups.length > 0 && sig(A) === sig(B), `兩位玩家看到相同的夜晚殭屍群（${A.state.map.zombieGroups.length} 群）`);
  const gr = A.state.map.zombieGroups[0];
  await A.zombies.killGroup(gr, 'A');
  assert(!A.state.map.zombieGroups.some((z) => z.id === gr.id), '擊倒後從自己的地圖消失');
  // B 一直沒上線；之後上線同步：該殭屍群消失
  await B.shared.poll();
  assert(!B.state.map.zombieGroups.some((z) => z.id === gr.id), '其他玩家（包含剛上線的）同步後也看不到被擊倒的殭屍群');
  const g2 = A.state.map.zombieGroups.find((z) => z.count >= 2);
  if (g2) {
    await A.zombies.hurtGroup(g2, 1);
    await B.shared.poll();
    assert(B.state.map.zombieGroups.find((z) => z.id === g2.id).count === g2.count, '殭屍群的傷亡（剩餘數量）同步');
  }
  // 新玩家當晚才開啟遊戲：同樣看不到被擊倒的
  const C = mk('C');
  await C.shared.poll();
  C.zombies.refresh();
  assert(!C.state.map.zombieGroups.some((z) => z.id === gr.id), '當晚才開啟遊戲的玩家也看不到已被擊倒的殭屍群');
}

// ---- 25e. v9：重度感染據點（共用淨化度、緩慢回復、消滅獎勵只發一次） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const { INFECTED } = await import('../src/systems/InfectedSystem.js');
  const store = new MemoryObjects();
  const pois = fillPois([], 25.1, 121.1);
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.1, lon: 121.1 });
    gx.state.map.pois = JSON.parse(JSON.stringify(pois));
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    return gx;
  };
  const A = mk('A');
  const B = mk('B');
  const la = A.infected.list();
  assert(la.length > 0 && la.map((x) => `${x.id}${x.lat}${x.level}`).join() === B.infected.list().map((x) => `${x.id}${x.lat}${x.level}`).join(), `重度感染據點位置與強度所有玩家相同（${la.length} 座）`);
  const s = la[0];
  const t0 = Date.now();
  const r1 = await A.infected.addPurity(s, 30, t0);
  assert(r1.ok && Math.round(r1.purity) === 30, '淨化度累積');
  await B.shared.poll();
  assert(Math.round(B.infected.purity(s, t0)) === 30, '其他玩家（包含之前離線的）同步看到淨化度');
  assert(Math.abs(B.infected.purity(s, t0 + 600000) - (30 - INFECTED.decayPerHour / 6)) < 0.01, '未清除時淨化度緩慢回復感染');
  {
    const h3 = t0 + 3 * 3600000; // 經過好幾個遊戲日（每天 12:00）
    assert(Math.abs(B.infected.purity(s, h3) - (30 - INFECTED.decayPerHour * 3)) < 0.01, `v13：淨化度不會每天 12:00 歸零，只會緩慢回復（${B.infected.purity(s, h3).toFixed(1)}%）`);
  }
  // 單一隊伍很難清除
  const one = A.infected.battle(A.infected.get(s.id, t0), A.state.survivors, [], t0);
  assert(!one.result.victory && one.gain < 40, `單人隊伍無法一次清除（淨化 +${one.gain.toFixed(1)}%）`);
  // 兩人同時把淨化度推到 100%：只有一人負責發獎勵
  const [ka, kb] = await Promise.all([A.infected.addPurity(s, 80, t0), B.infected.addPurity(s, 80, t0)]);
  assert((ka.killed ? 1 : 0) + (kb.killed ? 1 : 0) === 1, '同時淨化到 100% 時只有一人取得消滅獎勵');
  await A.shared.poll();
  await B.shared.poll();
  assert(!A.infected.get(s.id, t0) && !B.infected.get(s.id, t0), '消滅後所有玩家的地圖上都消失');
  // v13：消滅後 3 天（遊戲日）在原地重新出現，淨化度從 0 開始
  {
    const DRM = 3600000; // 遊戲 1 天
    const back = t0 + INFECTED.respawnDays * 86400000; // v13：現實 3 天
    assert(!A.infected.list(back - 60000).some((x) => x.id === s.id) && !A.infected.list(t0 + DRM * 1.5).some((x) => x.id === s.id), '消滅後隔天中午不會重新出現（要等現實 3 天）');
    const re = A.infected.list(back + 1000).find((x) => x.id === s.id);
    assert(re && re.lat === s.lat && re.lon === s.lon && re.purity === 0, `消滅 3 天後在原地重新出現，淨化度歸零（${re?.purity}）`);
    assert(!(await A.infected.addPurity(s, 5, back - 60000)).ok && (await A.infected.addPurity(s, 5, back + 1000)).ok, '重生前不能淨化，重生後可以重新淨化');
  }
  // v13：固定 5 座（E4 沿用原本位置，其他在指定格子）
  {
    const { gridCenter, inWorld } = await import('../src/config/world.js');
    const all = A.infected.sites();
    assert(all.length === 5 && all.every((x) => inWorld(x.lat, x.lon)), `重度感染據點固定 5 座，都在地圖範圍內（${all.map((x) => x.code).join('、')}）`);
    const e4 = all.find((x) => x.code === 'E4');
    assert(e4 && e4.id === 'inf_1970_8670', 'E4 沿用原本的重度感染據點（編號、位置不變）');
    const b2 = all.find((x) => x.code === 'B2');
    assert(b2 && haversine(b2.lat, b2.lon, gridCenter('B2').lat, gridCenter('B2').lon) < 1, 'B2 的重度感染據點在 B2 格中心');
  }
  // 消滅時的獎勵會補進那一場的探索報告（不會顯示「無」）
  {
    const s2 = la.find((x) => x.id !== s.id && A.infected.get(x.id, t0));
    if (s2) {
      await A.infected.addPurity(s2, 99.9, t0);
      const exp = { poiId: s2.id, endAt: t0, memberIds: A.state.survivors.map((x) => x.id), travelEvents: [] };
      const orig = A.infected.battle.bind(A.infected);
      A.infected.battle = (...a) => { const o = orig(...a); return { ...o, gain: Math.max(o.gain, 1) }; }; // 確保這一場把淨化度推到 100%
      const rep = A.infected.resolveAttack(exp);
      A.infected.battle = orig;
      for (let i = 0; i < 50 && !rep.events.some((t) => t.includes('消滅')); i += 1) await new Promise((r) => setTimeout(r, 5));
      assert(rep.events.some((t) => t.includes('消滅')) && (rep.items.length > 0 || Object.keys(rep.resources).length > 0), `消滅獎勵顯示在探索報告（裝備 ${rep.items.length}、物資 ${Object.keys(rep.resources).length} 種）`);
    }
  }
  // 獎勵：1 人 3～4 種，每多 1 人上下限 +2，最低優良
  const rw1 = A.infected.rewards(s, 1);
  const n1 = rw1.items.length + Object.keys(rw1.mats).length;
  const rw3 = A.infected.rewards(s, 3);
  const n3 = rw3.items.length + Object.values(rw3.mats).length;
  assert(n1 >= 3 && n1 <= 8 && rw3.items.every((it) => ['rare', 'epic', 'legendary'].includes(it.rarity)) && rw3.coins >= 1800, `消滅獎勵：1 人最多 8 種、裝備最低精良、金錢 ×3（1 人 ${n1} 種，3 人 💰${rw3.coins}）`);
  void n3;
  const fr = A.infected.fightRewards(s, 30);
  assert(fr.coins === 450 && Object.values(fr.mats).reduce((a, v) => a + v, 0) >= 6 && fr.items.every((it) => ['rare', 'epic', 'legendary'].includes(it.rarity)), `每場依淨化度給獎勵：+30% 得到 💰${fr.coins} 與 ${Object.keys(fr.mats).length} 種材料`);
  // v13：位置固定，新的據點不能蓋在重度感染據點附近
  {
    const s0 = A.infected.sites()[0];
    A.testInfBlock = true;
    assert(!!A.infected.blocking({ lat: s0.lat + 0.0005, lon: s0.lon }, 80), '新的據點不能蓋在重度感染據點附近');
    A.testInfBlock = false;
  }
  // 偵查等級可得知更多情報
  assert(!A.infected.intelView(s).boss, '偵查 0 級不知道首領');
  A.state.research.levels = { ...(A.state.research.levels || {}), s_recon: 6 };
  const iv = A.infected.intelView(s);
  assert(iv.boss && iv.roster && iv.power > 0, '偵查等級越高情報越完整');
}

// ---- 25f. v9：集結（廣播塔、好友參加、發起人離線也能結算） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const store = new MemoryObjects();
  const pois = fillPois([], 25.15, 121.15);
  let firstHome = null;
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.15, lon: 121.15 });
    gx.state.map.pois = JSON.parse(JSON.stringify(pois));
    // v12.1：參加者要先走到發起人的避難所，兩位玩家的避難所分開一段距離
    const ok = gx.state.map.pois.filter((p) => gx.shelter.canEstablish(p).ok);
    const pick = firstHome ? ok.find((p) => haversine(p.lat, p.lon, firstHome.lat, firstHome.lon) > 400) || ok[0] : ok[0];
    gx.shelter.establish(pick);
    firstHome = firstHome || pick;
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    setHour(gx, 10);
    gx.survivors.leader().level = 60;
    return gx;
  };
  const A = mk('A');
  const B = mk('B');
  A.state.relations.players.B = { status: 'friend', name: 'B' };
  B.state.relations.players.A = { status: 'friend', name: 'A' };
  await A.shared.poll();
  await npcFill(A);
  await A.shared.poll();
  await npcFill(A);
  await B.shared.poll();
  await npcFill(B);
  const n = [...A.npcs.list].filter((x) => x.sid)[0];
  n.level = 1; n.wounded = n.wounded || 0;
  n.bornAt = Date.now() - 86400e3; // 已累積 1 天的物資與金錢
  // 這裡測集結流程：守軍強度暫時調低（v18 攻打強度另外測試）
  const { NPC_ASSAULT: NA, NPC_BASE: NBR } = await import('../src/config/npcs.js');
  const naBak = { ...NA };
  const nbrPower = NBR.power;
  NBR.power = 3000;
  Object.assign(NA, { hp: 1, atk: 1, count: 1, wall: 1, dps: 1 });
  // 兩位玩家各自的 NPC 資料都設成弱小（結算可能由任一位玩家執行）
  const nb = B.npcs.get(n.id);
  if (nb) { nb.level = 1; nb.wounded = 0; nb.bornAt = n.bornAt; }
  const target = { kind: 'npc', id: n.id, ident: n.ident, name: n.name, lat: n.lat, lon: n.lon };
  assert(!A.rally.canStart(target).ok, '沒有廣播塔不能發起集結');
  A.shelter.primary().facilities.broadcast.level = 1;
  assert(A.rally.maxTeams() === 2, '廣播塔 Lv1 可集結 2 支隊伍');
  const lead = A.survivors.leader();
  const st = await A.rally.start(target, 5, [lead.id]);
  assert(st.ok && lead.status === 'exploring', `發起集結，自己的隊伍加入（${st.reason || ''}）`);
  {
    const ex0 = A.rally.trips()[0];
    const dd = A.rally.get(st.id);
    assert(ex0 && dd && dd.home && dd.status === 'gathering' && dd.departAt > Date.now() + 60000 && dd.teams[0].arriveAt <= Date.now(), '發起集結：發起人的避難所就是集結點，倒數結束才出發');
    assert(A.rally.statusOf(ex0).tag === '集結' && A.rally.statusOf(ex0).line1.includes('集結點'), `發起人的隊伍顯示「集結」（${A.rally.statusOf(ex0).line1}）`);
  }
  {
    // v15.6：同時可以發起多個集結（上限依廣播塔等級）；同一個目標不能重複發起
    const r2 = await A.rally.start(target, 5, []);
    assert(!r2.ok && /上限/.test(r2.reason || ''), `廣播塔 Lv1：同時只能發起 1 個集結（${r2.reason || ''}）`);
    assert(A.rally.maxConcurrent(1) === 1 && A.rally.maxConcurrent(5) === 2 && A.rally.maxConcurrent(10) === 3, '同時可發起的集結：Lv1 1 個、Lv5 2 個、Lv10 3 個');
    A.shelter.primary().facilities.broadcast.level = 5;
    const r3 = A.rally.canStart(target);
    assert(!r3.ok && /這個目標/.test(r3.reason || ''), '同一個目標不能重複發起集結');
    const other = { kind: 'npc', id: 'npc_other', name: '另一個據點', lat: n.lat, lon: n.lon };
    assert(A.rally.canStart(other).ok, '廣播塔 Lv5：可以對另一個目標再發起一個集結');
    A.shelter.primary().facilities.broadcast.level = 1;
  }
  await B.shared.poll();
  B.rally.lastAt = 0;
  B.rally.update(Date.now());
  assert(B.rally.invites().length === 1 && B.state.log.some((l) => l.msg.includes('發起集結')), '好友收到集結通知');
  const C = mk('C');
  await C.shared.poll();
  assert(!C.rally.invites().length && !(await C.rally.join(st.id, [C.survivors.leader().id])).ok, '不是好友不能參加');
  // 加入時共用資料還是舊的（名單裡還沒有自己）：隊伍不會被誤判成被移出而回家
  const staleRally = JSON.parse(JSON.stringify(B.shared.get('rally', st.id)));
  const jb = await B.rally.join(st.id, [B.survivors.leader().id]);
  assert(jb.ok, `好友參加集結（${jb.reason || ''}）`);
  {
    const realRally = B.shared.get('rally', st.id);
    const key = [...B.shared.cache.keys()].find((k) => B.shared.cache.get(k) === realRally || (B.shared.cache.get(k)?.data === realRally));
    const exB = B.rally.trips()[0];
    if (key) {
      const saved = B.shared.cache.get(key);
      B.shared.cache.set(key, saved?.data ? { ...saved, data: staleRally } : staleRally);
      await B.rally.step(exB, Date.now());
      assert(B.state.expeditions.includes(exB), '加入集結後即使資料還沒更新，隊伍也不會回家');
      const bl = B.survivors.leader();
      const poiB = B.state.map.pois.find((p) => B.exploration.poi(p.id));
      assert(!B.survivors.isAvailable(bl) && (!poiB || !B.exploration.start(poiB.id, [bl.id], 5, true).ok), '集結成員在倒數期間不能再派出去探索');
      B.shared.cache.set(key, saved);
    } else assert(!!exB, '加入集結後隊伍在集結中');
  }
  // v12.1：滿員後等參加者走到集結點才一起出發；A 之後離線
  await A.shared.poll();
  {
    const d0 = A.rally.get(st.id);
    const tb = d0.teams.find((t) => t.player !== d0.owner);
    const exB = B.rally.trips()[0];
    assert(tb && tb.from && tb.arriveAt > Date.now() && exB.rallyGatherMs > 0, `參加者先走到發起人的避難所（約 ${Math.round((tb?.arriveAt - Date.now()) / 1000)} 秒）`);
    assert(B.rally.statusOf(exB).line1.includes('前往集結點'), `參加者顯示「前往集結點」（${B.rally.statusOf(exB).line1}）`);
    await A.rally.step(A.rally.trips()[0], Date.now());
    await A.shared.poll();
    assert(A.rally.get(st.id).status === 'gathering', '滿員但參加者還沒到集結點：先不出發');
    const midPos = B.rally.position(exB, (tb.at + tb.arriveAt) / 2);
    const bh = B.shelter.primary();
    assert(midPos && haversine(midPos.lat, midPos.lon, bh.lat, bh.lon) > 5, '前往集結點途中的位置在路上');
    await A.rally.step(A.rally.trips()[0], tb.arriveAt + 1);
  }
  await B.shared.poll();
  const d1 = B.rally.get(st.id);
  assert(d1.status === 'departed' && d1.departedAt === Math.max(...d1.teams.map((t) => t.arriveAt)), `所有隊伍到齊後一起出發（${d1.status}）`);
  assert(d1.fightAt === d1.departedAt + d1.travelMs, '部隊從集結點出發，路程以集結點到目標計算');
  {
    const mid = RallySys.phaseOf(d1, (d1.departedAt + d1.fightAt) / 2);
    assert(mid.phase === 'march' && RallySys.phaseOf(d1, d1.fightAt + 1).phase === 'fight', '地圖上只有一支集結部隊：行軍 → 交戰');
    assert(!(await B.rally.withdraw(B.rally.trips()[0], d1.departedAt + 10)), '部隊出發後不能單獨脫隊');
  }
  // 發起人 A 離線（不再執行）；B 到時間自己結算
  await B.rally.step(B.rally.trips()[0], d1.fightAt + 1);
  await B.shared.poll();
  const d2 = B.rally.get(st.id);
  assert(d2.status === 'done' && d2.result, `發起人離線時，其他參加者也能結算（${d2.status}）`);
  await B.rally.step(B.rally.trips()[0], d1.fightAt + 2);
  const eb = B.rally.trips()[0];
  {
    const pb = B.exploration.progress(eb, d1.fightAt + 2);
    assert(pb.phase === 'returning' && eb.endAt === Math.max(d1.fightAt + 2, d1.fightAt + eb.travelMs) && B.rally.statusOf(eb).tag === '返程', `打完從目標各自回家（${pb.phase}・${B.rally.statusOf(eb).tag}）`);
  }
  const cb0 = B.state.player.coins;
  const reps = B.exploration.update(eb.endAt + 1, { silent: true });
  assert(reps.some((r) => r.poiName.includes('集結')) && !B.rally.trips().length, 'B 的隊伍帶著結果回家');
  {
    const rr = reps.find((r) => r.poiName.includes('集結'));
    assert(rr && rr.events.some((e) => e.includes('攻擊圍牆')) && rr.events.some((e) => e.includes('造成') && e.includes('傷害')), `集結戰報列出攻牆、交戰與每位隊員的戰果（${rr?.events.slice(0, 4).join(' / ')}）`);
  }
  // A 之後上線：同步並收到自己的那一份
  await A.shared.poll();
  await A.rally.step(A.rally.trips()[0], d1.fightAt + 5);
  const ea = A.rally.trips()[0];
  const ca0 = A.state.player.coins;
  const repsA = A.exploration.update(ea.endAt + 1, { silent: true });
  assert(!A.rally.trips().length && lead.status === 'idle', '離線的發起人上線後隊伍回家並結算');
  {
    const ra = repsA.find((r) => r.poiName.includes('集結'));
    assert(ra && ra.events.some((e) => e.includes('攻擊圍牆')) && ra.events.some((e) => e.includes('👥')) && ra.events.some((e) => e.includes(lead.name) && e.includes('傷害')), `沒有計算戰鬥的參加者（離線後上線）也拿到完整集結戰報（${ra?.events.slice(0, 5).join(' / ')}）`);
    {
      const big = { result: { detail: [], battle: { team: [], foes: [], log: Array.from({ length: 200 }, (_, i) => ({ t: i, msg: `測試紀錄第 ${i} 筆，造成大量傷害`, type: 'hit' })) } } };
      RallySys.fitBattle(big);
      const bytes = new TextEncoder().encode(JSON.stringify(big)).length;
      assert(bytes <= 14000 && big.result.battle && big.result.battle.log.length >= 10, `集結戰鬥詳細太長時會縮短，不會超過共用資料上限（${bytes} 位元組・${big.result.battle?.log.length} 筆）`);
    }
    const rb = reps.find((r) => r.poiName.includes('集結'));
    const bta = A.combat.battle(ra?.battleIds?.[0]);
    const btb = B.combat.battle(rb?.battleIds?.[0]);
    assert(bta && btb && bta.log.length > 0 && bta.team.length === btb.team.length && bta.team.length >= 2, `集結的每位參加者都收到戰鬥詳細（逐筆紀錄與每人統計）（${bta?.team.length}/${btb?.team.length} 人・${bta?.log.length} 筆）`);
  }
  assert(d2.result.victory, `強大的集結隊伍攻陷弱小的 NPC（${d2.result.summary}）`);
  {
    // v15.6.1：集結打贏有經驗（倒下的人沒有）
    const xe = Object.values(d2.result.teams || {})[0]?.xpEach || 0;
    const ra2 = repsA.find((r) => r.poiName.includes('集結'));
    assert(xe > 0 && ra2 && ra2.xp > 0 && ra2.events.some((e) => /集結戰鬥經驗/.test(e)), `集結打贏：參戰隊員獲得經驗（每人 ${xe}，報告 +${ra2?.xp}）`);
  }
  {
    // v15.7：集結打贏另外獲得升級所需經驗的 RALLY_XP.winPct；倒下只扣 RALLY_XP.downPct
    const { RALLY_XP } = await import('../src/config/npcs.js');
    const { xpToNext } = await import('../src/config/survivors.js');
    const s1 = A.survivors.leader();
    const lv0 = s1.level; const xp00 = s1.xp;
    s1.severe = false; s1.level = 30; s1.xp = 0; A.survivors.setHp(s1, A.survivors.maxHp(s1));
    const need = xpToNext(30);
    const fk = (id, win, down) => ({ id, kind: 'rally', memberIds: [s1.id], endAt: Date.now(), rallyVictory: win, rallyTarget: { name: '測試' }, rallyResult: { units: [{ i: 0, hp: down ? 0 : 50, down, dealt: 1, kills: 0 }], coins: 0, items: [], mats: {}, xpEach: 0 } });
    const rpX = A.rally.report(fk('rxp1', true, false));
    const got = s1.xp;
    assert(got >= Math.round(need * RALLY_XP.winPct) && rpX.events.some((e) => /集結勝利經驗/.test(e)), `集結打贏：沒倒下的隊員另外獲得升級所需經驗的 ${RALLY_XP.winPct * 100}%（+${got}）`);
    A.rally.report(fk('rxp2', false, false));
    assert(s1.xp === got, '集結打輸沒有勝利經驗');
    s1.xp = Math.round(need * 0.5); const xb = s1.xp;
    A.rally.report(fk('rxp3', true, true));
    assert(xb - s1.xp === Math.round(need * RALLY_XP.downPct), `集結倒下只扣升級所需經驗的 ${RALLY_XP.downPct * 100}%（-${xb - s1.xp}）`);
    s1.severe = false; s1.level = lv0; s1.xp = xp00; A.survivors.setHp(s1, A.survivors.maxHp(s1));
  }
  {
    // v18：控制點已移除：舊版遊戲送出的控制點行程一律當成一般行程（不再顯示駐防）
    const { cleanPlayer } = await import('../src/multiplayer/WorldSync.js');
    const base = { from: { lat: 25, lon: 121 }, to: { lat: 25.01, lon: 121.01 }, startAt: 1, travelMs: 1000, target: '🚩 控制點 #3' };
    const pl = cleanPlayer({ id: 'x', name: 'x', bases: [{ lat: 25, lon: 121, name: 'b' }], trips: [{ ...base, searchMs: 7 * 24 * 3600000, endAt: 7 * 24 * 3600000 + 3000 }, { ...base, searchMs: 60000, endAt: 70000 }, { ...base, target: '超市', searchMs: 9e8, endAt: 9e8 + 3000 }] });
    assert(pl.trips.every((t) => !['cpGuard', 'cp'].includes(t.kind)), `舊版玩家的控制點行程不再顯示為駐防或攻打（${pl.trips.map((t) => t.kind).join(',')}）`);
  }
  {
    // v15.6.1：集結結束後比照一般戰鬥：生命低於 70% 的人從藥品欄吃藥補血
    const sv = A.survivors.leader();
    const SUP = await import('../src/config/supplies.js');
    const mk = Object.keys(SUP.SUPPLIES).find((k) => A.survivors.healAmount(sv, k) > 0);
    const lo = A.survivors.loadout(sv);
    lo.med = { key: mk, qty: 5 };
    A.survivors.setHp(sv, A.survivors.maxHp(sv) * 0.3);
    const fake = { id: 'rx', kind: 'rally', memberIds: [sv.id], endAt: Date.now(), rallyVictory: true, rallyTarget: { name: '測試' }, rallyResult: { units: [{ i: 0, hp: Math.round(A.survivors.maxHp(sv) * 0.3), down: false, dealt: 1, kills: 0 }], coins: 0, items: [], mats: {}, xpEach: 0 } };
    const rpH = A.rally.report(fake);
    assert(A.survivors.hpOf(sv) > A.survivors.maxHp(sv) * 0.3 && rpH.events.some((e) => /戰後使用/.test(e)), `集結結束後生命低於 70% 的人自動吃藥補血（${rpH.events.slice(-1)}）`);
  }
  {
    assert(A.state.player.coins > ca0 && B.state.player.coins > cb0, `勝利時依貢獻分配金錢，每支隊伍都有保底（${A.state.player.coins - ca0} / ${B.state.player.coins - cb0}）`);
    Object.assign(NA, naBak);
    NBR.power = nbrPower;
    await B.shared.poll();
    assert(!B.npcs.get(n.id), '集結攻陷的 NPC 據點在所有人地圖上消失');
  }
  // 取消：出發前發起人取消，參加者的隊員留在家裡
  const n2 = [...A.npcs.list].find((x) => x.sid && x.id !== n.id);
  const t2 = { kind: 'npc', id: n2.id, ident: n2.ident, name: n2.name, lat: n2.lat, lon: n2.lon };
  A.shelter.primary().facilities.broadcast.level = 3;
  lead.severe = false;
  A.survivors.setHp(lead, 99999);
  B.survivors.leader().severe = false;
  const s2 = await A.rally.start(t2, 10, [lead.id]);
  await B.shared.poll();
  const j2 = await B.rally.join(s2.id, [B.survivors.leader().id]);
  assert(s2.ok && j2.ok, `第二次集結（${s2.reason || j2.reason || ''}）`);
  assert((await A.rally.leave(s2.id)).ok && lead.status === 'idle', '發起人可以在出發前取消');
  await B.shared.poll();
  await B.rally.step(B.rally.trips()[0], Date.now() + 1000);
  {
    const eb2 = B.state.expeditions.find((e) => e.kind === 'rally');
    assert(eb2 && eb2.recalled && eb2.endAt > Date.now(), '集結取消時，正在前往集結點的參加者從目前位置走回家');
    B.exploration.update(eb2.endAt + 1, { silent: true });
    assert(!B.rally.trips().length && B.survivors.leader().status === 'idle', '參加者走回避難所後隊員回到家');
  }
  // v12.2：發起人提前出發，等最後一位抵達集結點才出發；之後不能再參加、不能取消或退出
  {
    A.survivors.setHp(lead, 99999);
    B.survivors.leader().severe = false;
    const s4 = await A.rally.start(t2, 20, [lead.id]);
    await B.shared.poll();
    const j4 = await B.rally.join(s4.id, [B.survivors.leader().id]);
    await A.shared.poll();
    assert(!(await B.rally.departNow(s4.id)).ok, '只有發起人可以提前出發');
    const e4 = await A.rally.departNow(s4.id);
    await A.shared.poll();
    const d4 = A.rally.get(s4.id);
    const tb4 = d4.teams.find((t) => t.player !== d4.owner);
    const sc4 = RallySys.schedule(d4);
    assert(j4.ok && e4.ok && d4.early && d4.departAt <= Date.now() && sc4.go === tb4.arriveAt && sc4.waitFor?.player === tb4.player, `提前出發：倒數結束，等參加者抵達集結點（${e4.msg}）`);
    assert(!(await A.rally.leave(s4.id)).ok && !(await B.rally.leave(s4.id)).ok, '提前出發後不能取消或退出');
    const C4 = mk('C4');
    C4.state.relations.players.A = { status: 'friend', name: 'A' };
    A.state.relations.players.C4 = { status: 'friend', name: 'C4' };
    await C4.shared.poll();
    assert(!(await C4.rally.join(s4.id, [C4.survivors.leader().id])).ok, '提前出發後不能再參加');
    await A.rally.step(A.rally.trips()[0], tb4.arriveAt - 1000);
    await A.shared.poll();
    assert(A.rally.get(s4.id).status === 'gathering', '最後一位還沒抵達前不出發');
    await A.rally.step(A.rally.trips()[0], tb4.arriveAt + 1);
    await A.shared.poll();
    assert(A.rally.get(s4.id).status === 'departed' && A.rally.get(s4.id).departedAt === tb4.arriveAt, '最後一位抵達後部隊出發');
    A.state.expeditions = A.state.expeditions.filter((e) => e.rallyId !== s4.id);
    B.state.expeditions = B.state.expeditions.filter((e) => e.rallyId !== s4.id);
    A.survivors.leader().status = 'idle';
    B.survivors.leader().status = 'idle';
  }
  // 倒數結束後不能再參加
  {
    A.survivors.setHp(lead, 99999);
    const s3 = await A.rally.start(t2, 5, [lead.id]);
    await B.shared.poll();
    const key = [...A.shared.cache.keys()].find((k) => k.includes(s3.id));
    const dB = B.rally.get(s3.id);
    if (dB) {
      const realNow = Date.now;
      Date.now = () => dB.departAt + 1000;
      const late = await B.rally.join(s3.id, [B.survivors.leader().id]);
      Date.now = realNow;
      assert(!late.ok, `倒數結束後不能再參加（${late.reason}）`);
    }
    void key;
    await A.rally.leave(s3.id);
  }
  // 目標已被攻陷：不能再發起；集結途中目標被另一個集結攻陷時，隊伍取消並回家
  {
    A.survivors.setHp(lead, 99999);
    B.survivors.leader().severe = false;
    const again = await A.rally.start(target, 5, [lead.id]);
    assert(!again.ok, `已被攻陷的目標不能再發起集結（${again.reason}）`);
    const s5 = await A.rally.start(t2, 10, [lead.id]);
    await B.shared.poll();
    const j5 = await B.rally.join(s5.id, [B.survivors.leader().id]);
    assert(s5.ok && j5.ok, `集結 5 開始（${s5.reason || j5.reason || ''}）`);
    const nB = B.npcs.byIdent(n2.ident);
    B.npcs.destroy(nB || n2);
    await B.shared.flush?.();
    await A.shared.poll();
    assert(A.rally.targetGone(t2), '別人攻陷後，從共用資料就能知道目標已不在');
    await A.rally.step(A.rally.trips()[0], Date.now() + 1000);
    await B.rally.step(B.rally.trips()[0], Date.now() + 1000);
    const ea5 = A.state.expeditions.find((e) => e.rallyId === s5.id);
    const eb5 = B.state.expeditions.find((e) => e.rallyId === s5.id);
    assert((!ea5 || ea5.recalled) && (!eb5 || eb5.recalled), '集結途中目標被攻陷：發起人與參加者的隊伍都取消回家');
    const C0 = A.rally.invites().some((d) => d.id === s5.id);
    assert(!C0, '目標已被攻陷的集結不會出現在邀請裡');
    A.state.expeditions = A.state.expeditions.filter((e) => e.rallyId !== s5.id);
    B.state.expeditions = B.state.expeditions.filter((e) => e.rallyId !== s5.id);
  }
}

// ---- 25g. v9.0.1：帶不走的物資留在建築裡，重複探索不會越變越多 ----
{
  const gf = Game.newGame({ playerName: 'F', classId: 'warrior', lat: 25, lon: 121 });
  gf.state.map.pois = fillPois([], 25, 121);
  gf.shelter.establish(gf.state.map.pois.find((p) => gf.shelter.canEstablish(p).ok));
  setHour(gf, 10);
  gf.survivors.leader().level = 60;
  const forest = gf.state.map.pois.find((p) => p.type === 'forest' && !gf.shelter.baseAtPoi(p.id));
  const ex = gf.exploration;
  const orig = ex.exploreContext.bind(ex);
  ex.exploreContext = (e) => { const c = orig(e); if (c) c.lootMul = 3; return c; };
  let maxLeft = 0;
  const firstLeft = [];
  for (let i = 0; i < 12; i += 1) {
    const r = ex.start(forest.id, [gf.survivors.leader().id], 5);
    if (!r.ok) break;
    const reps = ex.update(r.exp.endAt + 1, { silent: true });
    const left = Object.values(gf.state.map.remain?.[forest.id]?.res || {}).reduce((a, b) => a + b, 0);
    if (i === 0) firstLeft.push(left);
    maxLeft = Math.max(maxLeft, left);
    const ev = reps.flatMap((x) => x.events).join(' ');
    const m = /留下約 (\d+) 重量/.exec(ev);
    assert(!m || Number(m[1]) < 5000, `重複探索時留下的數量合理（第 ${i + 1} 次：${m?.[1]}）`);
    assert(!/[0-9]\.[0-9]+ 個物資/.test(ev), `倉庫已滿的提示是整數（${ev.match(/倉庫已滿[^，]*/)?.[0] || '無'}）`);
    gf.survivors.leader().severe = false;
    gf.survivors.setHp(gf.survivors.leader(), 1e6);
  }
  // 舊版每次再訪都 ×3，12 次後會變成天文數字；跨過 06:00／18:00 刷新時可能多一批新物資
  assert(maxLeft <= (firstLeft[0] || 0) * 2 + 200, `加成不會重複套用在留下的物資上（第一次 ${firstLeft[0]}、最多 ${maxLeft}）`);
  const { remainOf } = await import('../src/systems/LootStock.js');
  const fake = { [forest.id]: { day: gf.state.map.remain?.[forest.id]?.day ?? '', res: { wood: 2417840409538 } } };
  const got = remainOf(forest, fake, Date.now());
  assert(!got || got.wood <= 2000, '舊存檔中異常的殘留數量會被限制');
}

// ---- 25h. v9.2.1：背包裡不足 1 個的零頭不顯示、不佔格子 ----
{
  const gb = Game.newGame({ playerName: 'B', classId: 'warrior', lat: 25, lon: 121 });
  const sv = gb.survivors.leader();
  sv.bag = { wood: 3.4, nail: 2 };
  const used0 = gb.equipment.bagSlotsUsed(sv);
  sv.bag.wood -= 3; // 例如建造時扣掉 3 個，剩下 0.4
  assert(gb.equipment.bagSlotsUsed(sv) === used0 - 1 && !('wood' in gb.survivors.bagOf(sv)), '消耗後只剩零頭的物資會從背包消失，不佔格子');
  sv.bag.nail = 0;
  assert(!('nail' in gb.survivors.bagOf(sv)), '數量為 0 的物資從背包移除');
}

// ---- 25b. v9：共用物件伺服器（版本號先到先得） ----
{
  const os = await import('node:os');
  const fsm = await import('node:fs');
  const pathm = await import('node:path');
  const { WorldStore } = await import('../server/WorldStore.js');
  const dir = fsm.mkdtempSync(pathm.join(os.tmpdir(), 'jdqs-obj-'));
  const ws = new WorldStore(dir);
  const tok = 'ab'.repeat(32);
  const pres = { name: 'A', bases: [{ lat: 25, lon: 121, name: 'x' }], trips: [] };
  assert(ws.put('a'.repeat(32), tok, pres) === 'ok', '伺服器：登記玩家');
  assert(ws.objPut('b'.repeat(32), tok, 'bm', 'sold', { data: {}, ver: 0 }).status === 'forbidden', '伺服器：未登記的玩家不能寫入共用物件');
  const r1 = ws.objPut('a'.repeat(32), tok, 'bm', 'sold', { data: { sold: { x: 1 } }, ver: 0 });
  assert(r1.status === 'ok' && r1.obj.ver === 1, '伺服器：新建物件版本 1');
  const r2 = ws.objPut('a'.repeat(32), tok, 'bm', 'sold', { data: { sold: {} }, ver: 0 });
  assert(r2.status === 'conflict' && r2.obj.data.sold.x === 1, '伺服器：版本不符回傳衝突與最新資料');
  assert(ws.objPut('a'.repeat(32), tok, 'bm', 'sold', { data: { sold: { y: 1 } }, ver: 1 }).status === 'ok', '伺服器：版本相符才寫入');
  assert(ws.objList('bm', 0, 0, 1).length === 1 && ws.objList('npc', 25, 121, 1).length === 0, '伺服器：全域物件不受位置限制');
  ws.objPut('a'.repeat(32), tok, 'npc', 'c1', { lat: 25, lon: 121, data: {}, ver: 0 });
  assert(ws.objList('npc', 25, 121, 1).length === 1 && ws.objList('npc', 26, 121, 1).length === 0, '伺服器：依位置範圍查詢');
  assert(ws.objPut('a'.repeat(32), tok, 'BAD', 'x', { data: {}, ver: 0 }).status === 'invalid', '伺服器：不合法的種類');
  clearTimeout(ws.objTimer);
  clearTimeout(ws.timer);
}

// ---- 26. v8.8：施工佇列 3 條、同時最多 5 支隊伍 ----
{
  const { BUILD_QUEUE_SIZE, MAX_EXPEDITIONS } = await import('../src/config/constants.js');
  assert(BUILD_QUEUE_SIZE === 3 && MAX_EXPEDITIONS === 5, '施工佇列 3 條、隊伍上限 5 組');
  const gq3 = Game.newGame({ playerName: 'Q3', classId: 'warrior', lat: 25, lon: 121 });
  gq3.state.map.pois = fillPois([], 25, 121);
  gq3.shelter.establish(gq3.state.map.pois.find((p) => gq3.shelter.canEstablish(p).ok));
  fillSupplies(gq3);
  Object.keys(gq3.state.resources).forEach((k) => { gq3.state.resources[k] = 1e5; });
  gq3.state.player.coins = 1e6;
  const ups = ['farm', 'workbench', 'generator', 'lumberMill'].map((id) => gq3.shelter.upgradeFacility(null, id).ok);
  assert(ups[0] && ups[1] && ups[2] && !ups[3], `施工佇列最多 3 條（${ups}）`);
  for (let i = 0; i < 6; i += 1) gq3.state.survivors.push(gq3.survivors.makeCandidate(3));
  const targets = gq3.state.map.pois.filter((p) => !gq3.shelter.baseAtPoi(p.id));
  const res = gq3.state.survivors.slice(0, 7).map((sv, i) => gq3.exploration.start(targets[i].id, [sv.id], 5).ok);
  assert(res.filter(Boolean).length === 5 && !res[5], `同時最多派出 5 支隊伍（${res}）`);
}

// ---- 27. v8.9：藥局、回收站、麵包店 ----
{
  const sup = await import('../src/config/supplies.js');
  const { stockOf: stock } = await import('../src/systems/LootStock.js');
  assert(classify({ amenity: 'pharmacy' }) === 'pharmacy' && classify({ shop: 'chemist' }) === 'pharmacy', 'OSM 藥局分類');
  assert(classify({ amenity: 'recycling', recycling_type: 'centre' }) === 'recycling' && classify({ amenity: 'recycling', recycling_type: 'container' }) !== 'recycling', 'OSM 回收站分類（回收桶不算）');
  assert(classify({ shop: 'bakery' }) === 'bakery', 'OSM 麵包店分類');
  const days = Array.from({ length: 120 }, (_, i) => Date.UTC(2026, 0, 1 + i));
  const tally = (type) => {
    const out = { cats: new Set(), medTier: 0, med: 0, food: 0 };
    days.forEach((d, i) => Object.entries(stock({ id: `x_${type}_${i % 7}`, type, lat: 25, lon: 121 }, d).resources).forEach(([k, v]) => {
      const sp = sup.SUPPLIES[k];
      out.cats.add(sp ? sp.cat : k);
      if (sp?.cat === 'med') { out.medTier = Math.max(out.medTier, sp.tier); out.med += v; }
      if (k === 'food') out.food += v;
    }));
    return out;
  };
  const ph = tally('pharmacy'); const shop = tally('shop'); const hosp = tally('hospital');
  assert([...ph.cats].every((c) => c === 'med') && ph.medTier <= 3 && hosp.medTier > ph.medTier, `藥局只有藥品，種類比醫院少（最高 ${ph.medTier} 階，醫院 ${hosp.medTier} 階）`);
  assert(ph.med > shop.med * 3, `藥局的低階藥品比商店多很多（${ph.med} vs ${shop.med}）`);
  assert(hosp.med > ph.med, `醫院的藥品數量比藥局多（${hosp.med} vs ${ph.med}）`);
  {
    // 醫院一定有藥品、藥品種類比藥局多；區域越危險，高階藥品越容易出現
    const { pickSupply } = await import('../src/systems/LootStock.js');
    const kindsOf = (type) => { const ks = new Set(); days.forEach((d, i) => Object.keys(stock({ id: `k_${type}_${i}`, type, lat: 25, lon: 121 }, d).resources).forEach((k) => { if (sup.SUPPLIES[k]?.cat === 'med') ks.add(k); })); return ks.size; };
    assert(kindsOf('hospital') > kindsOf('pharmacy'), '醫院的藥品種類比藥局多');
    assert(days.every((d, i) => Object.keys(stock({ id: `g_${i}`, type: 'hospital', lat: 25, lon: 121 }, d).resources).some((k) => sup.SUPPLIES[k]?.cat === 'med')), '醫院每次刷新一定有藥品');
    const highRate = (danger) => { let a = 0; let s0 = 7; const rnd = () => { s0 = (s0 * 16807) % 2147483647; return s0 / 2147483647; }; for (let i = 0; i < 4000; i += 1) if (sup.SUPPLIES[pickSupply('med', rnd, danger)].tier >= 4) a += 1; return a / 4000; };
    assert(highRate(9) > highRate(4) * 1.5, `危險度越高越容易找到中大型醫藥箱（${highRate(4)} → ${highRate(9)}）`);
  }
  const rc = tally('recycling');
  assert([...rc.cats].every((c) => c === 'part' || c === 'fabric') && rc.cats.size === 2, `回收站可搜到布料與零件（${[...rc.cats]}）`);
  const bk = tally('bakery'); const res = tally('residential');
  assert([...bk.cats].every((c) => c === 'food') && bk.food > res.food * 1.5, `麵包店只有食物，比住宅多（${bk.food} vs ${res.food}）`);
}

// ---- 28. v8.10：在線食物消耗較高、離線較低 ----
{
  const gf = Game.newGame({ playerName: 'F', classId: 'warrior', lat: 25, lon: 121 });
  gf.state.map.pois = fillPois([], 25, 121);
  gf.shelter.establish(gf.state.map.pois.find((p) => gf.shelter.canEstablish(p).ok));
  const on = gf.resources.rates().upkeep.food;
  const off = gf.resources.rates({ offline: true }).upkeep.food;
  assert(on > off && on === 5 * gf.state.survivors.length, `在線每人吃 5、離線吃較少（${on} / ${off}）`);
  gf.state.resources.food = 1000;
  gf.resources.apply(3600000, { offline: true });
  const afterOff = gf.state.resources.food;
  gf.state.resources.food = 1000;
  gf.resources.apply(3600000);
  assert(afterOff > gf.state.resources.food, '離線一小時消耗的食物比在線少');
}

// ---- 29. v8.11：攻擊殭屍群需要移動時間 ----
{
  const gh = Game.newGame({ playerName: 'H', classId: 'warrior', lat: 25, lon: 121 });
  gh.state.map.pois = fillPois([], 25, 121);
  gh.shelter.establish(gh.state.map.pois.find((p) => gh.shelter.canEstablish(p).ok));
  setHour(gh, 23);
  gh.zombies.refresh();
  const grp = gh.state.map.zombieGroups[0];
  Object.assign(grp, { count: 1, elite: false, boss: false, minions: 0, enemyId: 'walker' }); // 固定成一隻弱小殭屍（可能抽到合併或首領的屍群）
  delete grp.parts;
  grp.level = 1;
  Object.assign(gh.survivors.leader(), { level: 30, hp: null, severe: false });
  const r = gh.exploration.startHunt(grp.id, ['leader']);
  assert(r.ok && r.exp.kind === 'hunt' && r.exp.travelMs > 0 && gh.survivors.leader().status === 'exploring', '派隊攻擊殭屍群會先移動');
  assert(gh.state.map.zombieGroups.some((x) => x.id === grp.id), '出發時還沒有交戰');
  gh.exploration.checkHunts(r.exp.startAt + r.exp.travelMs + 1);
  assert(r.exp.huntDone && r.exp.huntResult.win && !gh.state.map.zombieGroups.some((x) => x.id === grp.id), `抵達後交戰並擊退殭屍群（${r.exp.huntResult.events}）`);
  assert(gh.survivors.leader().status === 'exploring', '交戰後還要走回避難所');
  const rep = gh.exploration.update(r.exp.endAt + 1, { silent: true })[0];
  assert(rep && rep.success && gh.survivors.leader().status === 'idle', '返回避難所後結算報告');
}

// ---- 30. v8.12：召回需要移動時間 ----
{
  const gr3 = Game.newGame({ playerName: 'R3', classId: 'warrior', lat: 25, lon: 121 });
  gr3.state.map.pois = fillPois([], 25, 121);
  gr3.shelter.establish(gr3.state.map.pois.find((p) => gr3.shelter.canEstablish(p).ok));
  setHour(gr3, 10);
  const sh3 = gr3.shelter.primary();
  const far3 = gr3.state.map.pois.filter((p) => !gr3.shelter.baseAtPoi(p.id)).sort((a, b) => haversine(sh3.lat, sh3.lon, b.lat, b.lon) - haversine(sh3.lat, sh3.lon, a.lat, a.lon))[0];
  const r3 = gr3.exploration.start(far3.id, ['leader'], 5);
  const half = r3.exp.startAt + r3.exp.travelMs * 0.5;
  const rc = gr3.exploration.recall(r3.exp.id, half);
  assert(rc.ok && gr3.state.expeditions.length === 1 && gr3.survivors.leader().status === 'exploring', '召回後隊伍還在外面，要走回避難所');
  assert(Math.abs(r3.exp.endAt - half - r3.exp.travelMs) < 2000 && r3.exp.recalled, `折返時間約等於已走的路程（${Math.round((r3.exp.endAt - half) / 1000)} 秒）`);
  assert(!gr3.exploration.canRecall(r3.exp, half + 1000), '召回中不能再召回');
  const rep3 = gr3.exploration.update(r3.exp.endAt + 1, { silent: true })[0];
  assert(rep3 && !rep3.success && !Object.keys(rep3.resources).length && gr3.survivors.leader().status === 'idle', '回到避難所後結算，沒有收穫');
}

// ---- 31. v8.14：雨水收集器改為伐木場 ----
{
  const gl = Game.newGame({ playerName: 'L1', classId: 'warrior', lat: 25, lon: 121 });
  gl.state.map.pois = fillPois([], 25, 121);
  gl.shelter.establish(gl.state.map.pois.find((p) => gl.shelter.canEstablish(p).ok));
  const base = gl.shelter.primary();
  const w0 = gl.resources.rates().gross.wood;
  base.facilities.lumberMill.level = 2;
  const w1 = gl.resources.rates().gross.wood;
  assert(Math.abs(w1 - w0 - 2 * LUMBER_WOOD) < 0.01, `伐木場每級產出木材（+${(w1 - w0).toFixed(1)}/時）`);
  gl.state.research.levels.a_lumber = 10;
  gl.research._cache = null;
  assert(gl.resources.rates().gross.wood > w1, '伐木技術提升伐木場產量');
  assert(LUMBER_WOOD * 10 < 60, '伐木場滿級產量仍低於探索樹林');
  const old = JSON.parse(JSON.stringify(gl.state));
  old.version = 13;
  old.bases[0].facilities.rainCollector = { level: 3 };
  delete old.bases[0].facilities.lumberMill;
  old.research.levels = { a_rain: 4 };
  const mg = SaveManager.migrate(old);
  assert(mg.bases[0].facilities.lumberMill.level === 3 && !mg.bases[0].facilities.rainCollector && mg.research.levels.a_lumber === 4 && !('a_rain' in mg.research.levels), '舊存檔的雨水收集器與淨水科技換成伐木場與伐木技術');
  assert(!FACILITIES.rainCollector && !RESEARCH.a_rain, '雨水收集器與淨水科技已移除');
}

// ---- 32. v8.17.2：缺零件時改用純木材修繕圍牆 ----
{
  const gw = Game.newGame({ playerName: 'W1', classId: 'warrior', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  const bw = gw.shelter.primary();
  bw.wallHp = 0;
  gw.survivors.setJob(gw.survivors.leader().id, 'repair');
  delete gw.state.supplies.nail;
  delete gw.state.supplies.scrap;
  gw.state.resources.wood = 100;
  assert(gw.shelter.repairStatus().mode === 'woodOnly', '缺零件時顯示改用純木材修繕');
  gw.shelter.update(Date.now(), 10000);
  assert(gw.shelter.wallHp(bw) > 0 && gw.state.resources.wood < 100, `缺零件仍可用木材修繕圍牆（+${gw.shelter.wallHp(bw).toFixed(1)}）`);
  gw.state.resources.wood = 0;
  const h = gw.shelter.wallHp(bw);
  gw.shelter.update(Date.now(), 10000);
  assert(gw.shelter.repairStatus().mode === 'noWood' && gw.shelter.wallHp(bw) === h, '沒有木材時無法修繕');
}

// ---- 33. v8.17.3：重新整理後屍潮波數不重算 ----
{
  const gn = Game.newGame({ playerName: 'N1', classId: 'warrior', lat: 25, lon: 121 });
  gn.state.map.pois = fillPois([], 25, 121);
  gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
  setHour(gn, 22);
  const max = gn.civilization.maxWaves();
  let seen = 0;
  gn.bus.on('siege:wave', () => { seen += 1; });
  for (let r = 0; r < 4; r += 1) {
    for (let i = 0; i < 1200; i += 1) gn.siege.update(0.5);
    // 模擬重新整理：屍潮狀態重建
    gn.siege.sieges.clear();
    const re = SaveManager.migrate(JSON.parse(JSON.stringify(gn.state)));
    gn.state.bases = re.bases;
  }
  assert(seen <= max, `重新整理後同一晚的屍潮波數不重算（${seen}/${max} 波）`);
}

// ---- 34. v19.28：遊蕩屍群（沿道路移動、合併） ----
{
  const { HORDE } = await import('../src/config/roads.js');
  const { ZombieSpawnSystem: ZS28 } = await import('../src/systems/ZombieSpawnSystem.js');
  const { HordeSim, hordeGraph, hordeLegs, legPos } = await import('../src/systems/hordeSim.js');
  const gz = Game.newGame({ playerName: 'Z1', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gz.genMap();
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  const phz = gz.time.phase.bind(gz.time);
  let isNight = false;
  gz.time.phase = (...x) => ({ ...phz(...x), zombies: isNight });
  const R0 = ZS28.hordeRound(Date.now());
  const at0 = R0.start + 1000;
  const day = gz.zombies.hordes(at0);
  isNight = true;
  const night = gz.zombies.hordes(at0);
  assert(day.length >= HORDE.count - 3 && day.length <= HORDE.count && night.length <= HORDE.count, `每輪開始時全圖約 ${HORDE.count} 群（白天 ${day.length}、夜晚 ${night.length}）`);
  const cnt = (l) => l.reduce((t, z) => t + (z.boss ? 0 : z.count), 0);
  assert(cnt(night.filter((z) => !z.boss)) > cnt(day.filter((z) => night.some((n) => n.id === z.id && !n.boss))), '夜晚屍群人數增加');
  isNight = false;
  // 沿道路移動：速度正確、不離開道路、不闖進安全很多的區域
  const { nodes, danger, net } = hordeGraph();
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let okRoad = true;
  let okZone = true;
  nodes.slice(0, 60).forEach((n) => {
    const legs = hordeLegs(n.key, 0, HORDE.lastMs, rnd);
    legs.forEach((l, i) => {
      if (!net.edges.has(l.e) || (i && legs[i - 1].b !== l.a)) okRoad = false;
      if (danger.get(l.b) < danger.get(n.key) - HORDE.zoneDrop) okZone = false;
    });
  });
  const lg = { node: nodes[5].key, legs: hordeLegs(nodes[5].key, 0, HORDE.lastMs, rnd) };
  const p1 = legPos(lg, 1000);
  const p2 = legPos(lg, 61000);
  assert(okRoad && okZone, '屍群只沿著相連的道路移動，且不會走進比出生地安全兩級以上的區域');
  assert(Math.abs(Math.hypot(p2.x - p1.x, p2.y - p1.y) - HORDE.speedMps * 60) < 0.5, '屍群每小時移動 360 公尺');
  // 合併：兩群靠近變一群、超過上限與首領帶隊的不合併、合併與擊退後補充
  const nk = nodes[5].key;
  const mk = (bases, { solo = false, kills = {} } = {}) => new HordeSim({
    start: 0, end: HORDE.lastMs, night: () => false, kills: (slot) => kills[slot],
    spawn: (slot, gen) => ({ id: `t_${slot}_${gen}`, node: slot < bases.length && !gen ? nk : nodes[20 + slot * 6 + gen].key, base: slot < bases.length ? bases[slot] : 1, solo: solo || slot >= bases.length, rnd: () => 0 }),
  });
  const m1 = mk([10, 15]).run(1000);
  const big = m1.groups.find((x) => x.id === 't_1_0');
  assert(big && big.parts.length === 2 && !m1.groups.some((x) => x.id === 't_0_0') && m1.owner.get('t_0_0') === big, '兩群靠近時合併，人數多的留下');
  assert(!m1.groups.some((x) => x.id === 't_0_1') && m1.run(HORDE.refillMs + 60000).groups.some((x) => x.id === 't_0_1'), '合併 60 分鐘後補一群新的');
  assert(mk([26, 26, 26]).run(1000).groups.filter((x) => ['t_0_0', 't_1_0', 't_2_0'].includes(x.id)).length === 2, `合併後不超過 ${HORDE.mergeMax} 隻`);
  assert(mk([10, 15], { solo: true }).run(1000).groups.length === HORDE.count, '首領帶隊的屍群不合併');
  const k1 = mk([5], { kills: { 0: { t_0_0: 50000 } } });
  assert(k1.run(45000).groups.some((x) => x.id === 't_0_0') && !k1.run(90000).groups.some((x) => x.id === 't_0_0') && k1.run(50000 + HORDE.respawnMs + 60000).groups.some((x) => x.id === 't_0_1'), '擊退後消失，30 分鐘後在別處出現新的一群');
  // 逐步推算與一次推算的結果相同（每位玩家開啟遊戲的時間不同也看到一樣的屍群）
  const sigOf = (l) => l.map((x) => `${x.id}:${x.count}:${x.lat.toFixed(6)}:${(x.ids || []).join()}`).join('|');
  const gz2 = Game.newGame({ playerName: 'Z2', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gz2.genMap();
  gz2.time.phase = gz.time.phase;
  for (let t = R0.start; t < R0.start + 3 * 3600000; t += 7 * 60000) gz.zombies.hordes(t);
  const at3 = R0.start + 3 * 3600000;
  const h3 = gz.zombies.hordes(at3);
  assert(sigOf(h3) === sigOf(gz2.zombies.hordes(at3)), '不同時間上線的玩家看到相同的位置與合併');
  const merged = [];
  for (let n = 0; n < 6 && merged.length < 3; n += 1) merged.push(...gz.zombies.hordes(at3 + n * HORDE.lastMs).filter((x) => x.ids && !x.boss));
  assert(merged.length >= 3 && merged.every((x) => x.count <= HORDE.mergeMax && (!x.parts || x.parts.reduce((t, q) => t + q.count, 0) === x.count) && gz.zombies.enemiesOf(x).length === x.count), `合併的屍群保留各自的種類與等級（${merged.slice(0, 2).map((x) => gz.zombies.groupLabel(x)).join('、')}）`);
  // 大小與獎勵
  const sz = (count) => ({ id: 'x', node: nk, count, level: 30, enemyId: 'walker', poiId: null });
  assert(!ZS28.tierOf(sz(26)) && ZS28.tierOf(sz(27)).id === 'big' && ZS28.tierOf(sz(41)).id === 'huge' && gz.zombies.rewardMul(sz(50)) > gz.zombies.rewardMul(sz(30)) && gz.zombies.rewardMul(sz(20)) === 1, '大型、巨型屍群的獎勵較高');
  const pw = [20, 30, 40, 60].map((n) => gz.zombies.powerOf(sz(n)));
  assert(pw.every((x, i) => !i || x / pw[i - 1] >= [0, 1.5, 4 / 3, 1.5][i] * 1.1) && ZS28.crowdMul(sz(20)) === 1 && Math.abs(ZS28.crowdMul(sz(60)) - 1.8) < 1e-9, `屍群越大，危險度成長越明顯（${pw.map((x) => Math.round(x)).join(' → ')}）`);
  // 派隊攔截：前往預計會合的位置，途中被合併會遇到合併後的屍群
  gz.zombies.refresh();
  const lead = gz.survivors.leader();
  const tg = gz.state.map.zombieGroups.find((x) => gz.zombies.posAt(x.id, Date.now() + 40 * 60000));
  if (tg) {
    const hr = gz.exploration.startHunt(tg.id, [lead.id], {});
    if (hr.ok) {
      const pp = gz.zombies.posAt(tg.id, hr.exp.startAt + hr.exp.travelMs);
      const { haversine: hv } = await import('../src/utils/math.js');
      assert(pp && hv(pp.lat, pp.lon, hr.exp.huntTarget.lat ?? gz.exploration.poi(hr.exp.poiId).lat, hr.exp.huntTarget.lon ?? gz.exploration.poi(hr.exp.poiId).lon) < 60, '攔截隊前往抵達時屍群所在的位置');
    }
  }
  const [ga1, gb1] = merged[0].ids;
  gz.state.map.zombieGroups = [merged[0]];
  assert(gz.zombies.groupAt(gb1) === merged[0] && gz.zombies.groupAt(ga1) === merged[0], '被合併的屍群會對應到合併後的屍群');
  // 擊退後消失、打傷後人數減少
  gz.zombies.refresh();
  const victim = gz.state.map.zombieGroups[0];
  gz.zombies.killGroup(victim, 'me');
  gz.zombies.refresh();
  assert(!gz.state.map.zombieGroups.some((z) => z.id === victim.id), '擊退後屍群消失');
  // 會遇到屍群的路線可以選擇避開（依經過的時間判斷）
  const rd = await import('../src/map/roads.js');
  const hs = gz.zombies.forecast(Date.now(), 50);
  const pois = gz.state.map.pois;
  let found = null;
  let passing = 0;
  for (let i = 0; i < pois.length && !found; i += 7) {
    for (let j = 1; j < pois.length && !found; j += 13) {
      const r1 = rd.roadRoute(pois[i], pois[j], { hordes: hs });
      if (!r1.hordes.length) continue;
      passing += 1;
      const r2 = rd.roadRoute(pois[i], pois[j], { hordes: hs, avoidHorde: true });
      if (r2.hordes.length < r1.hordes.length) found = [r1, r2];
    }
  }
  assert(found && found[1].costM >= found[0].costM - 1, `勾選避開屍群會繞路（${found?.[0].hordes.length} → ${found?.[1].hordes.length} 群，${Math.round(found?.[0].lengthM)} → ${Math.round(found?.[1].lengthM)} m）`);
  void passing;
  // v19.2：路線不會跑到地圖範圍外
  const { inWorld } = await import('../src/config/world.js');
  let outN = 0;
  for (let i = 0; i < pois.length; i += 11) {
    for (let j = 3; j < pois.length; j += 37) {
      if (rd.roadRoute(pois[i], pois[j], { hordes: hs }).path.some((q) => !inWorld(q.lat, q.lon, -1))) outN += 1;
    }
  }
  assert(outN === 0, `路線不會超出地圖範圍（超出 ${outN} 條）`);
}

// ---- 34b. v19：道路事件（路障、車禍、損壞路段） ----
{
  const { ROAD_EVENT, ROAD_EVENT_TYPES, ROAD_REPAIR } = await import('../src/config/roads.js');
  const rd = await import('../src/map/roads.js');
  const gr = Game.newGame({ playerName: 'R19', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gr.genMap();
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  const now = Date.now();
  const list = gr.roadEvents.list(now);
  const by = (t) => list.filter((e) => e.type === t);
  assert(by('block').length === ROAD_EVENT_TYPES.block.count && by('crash').length === ROAD_EVENT_TYPES.crash.count && by('damage').length === ROAD_EVENT_TYPES.damage.count, `道路事件：路障 ${by('block').length}、車禍 ${by('crash').length}、損壞 ${by('damage').length}`);
  assert(new Set(list.map((e) => e.edge)).size === list.length, '每個道路事件在不同路段');
  const net = rd.roadNet();
  assert(list.every((e) => !net.edges.get(e.edge).bridge), '道路事件不會出現在橋上');
  const gr2 = Game.newGame({ playerName: 'R19b', classId: 'warrior', lat: 25, lon: 121 });
  assert(JSON.stringify(gr2.roadEvents.list(now).map((e) => e.edge)) === JSON.stringify(list.map((e) => e.edge)), '所有玩家看到相同的道路事件');
  // 封住的路段：路線會繞開
  const rs = gr.roadEvents.routeState(now);
  const pois = gr.state.map.pois;
  let crossed = 0;
  for (let i = 0; i < pois.length; i += 11) {
    for (let j = 3; j < pois.length; j += 29) {
      const r = gr.territory.routeInfo(pois[i], pois[j], {});
      if ((r.edges || []).some((x) => rs.blocked.has(x))) crossed += 1;
    }
  }
  assert(crossed === 0, `路線不會經過路障、車禍封住的路段（經過 ${crossed} 條）`);
  // 損壞路段：載具較慢
  const dm = by('damage')[0];
  const ln = rd.edgeLine(dm.edge);
  assert(rd.lineRises([{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }]) && rd.lineRises([{ lat: 1, lon: 1 }, { lat: 0, lon: 0 }]) && !rd.lineRises([{ lat: 1, lon: 0 }, { lat: 0, lon: 1 }]), '道路事件圖示方向與道路一致');
  const fast = rd.roadRoute(ln[0], ln[1], { vehicle: true });
  const slow = rd.roadRoute(ln[0], ln[1], { vehicle: true, damaged: new Set([dm.edge]) });
  assert(slow.costM > fast.costM || slow.lengthM > fast.lengthM, `損壞路段載具較慢（${Math.round(fast.costM)} → ${Math.round(slow.costM)}）`);
  const walk0 = rd.roadRoute(ln[0], ln[1], {});
  const walk1 = rd.roadRoute(ln[0], ln[1], { damaged: new Set([dm.edge]) });
  assert(walk1.costM > walk0.costM || walk1.lengthM > walk0.lengthM, `損壞路段步行也較慢（${Math.round(walk0.costM)} → ${Math.round(walk1.costM)}）`);
  // 派隊清除路障：抵達後 1 分鐘清除，得到獎勵，路段恢復通行
  const blk = by('block')[0];
  const ids = [gr.survivors.leader().id];
  const st = gr.roadEvents.start(blk.id, ids, {}, now);
  assert(st.ok && st.exp.kind === 'rev' && st.exp.searchMs === ROAD_EVENT.clearMs, `派隊清除路障（${st.reason || '出發'}）`);
  const wood0 = gr.state.resources.wood || 0;
  const coins0 = gr.state.player.coins;
  gr.roadEvents.check(st.exp.endAt);
  await new Promise((r) => { setTimeout(r, 0); });
  const [rep] = gr.exploration.update(st.exp.endAt + 1, { silent: true });
  assert(rep?.success && gr.state.player.coins > coins0 && (gr.state.resources.wood || 0) > wood0, `清除路障得到木材與金錢（${rep?.events?.join('／')}）`);
  assert(!gr.roadEvents.list(st.exp.endAt + 2).some((e) => e.id === blk.id) && !gr.roadEvents.routeState(st.exp.endAt + 2).blocked.has(blk.edge), '清除後路段恢復通行');
  const back = gr.roadEvents.list(now + 31 * 60000).find((e) => e.type === 'block' && e.slot === blk.slot);
  assert(!back || back.id !== blk.id, '清除後 30 分鐘在別的路段出現新的路障');
  // v19.23.1：清除任何一個路障、車禍時，其他事件不會移到剛清好的路段
  {
    const re = gr2.roadEvents; const rec0 = re.record; let moved = 0; let tested = 0;
    for (let k = 0; k < 12; k += 1) {
      const t = now + k * 5 * 3600000; const recs = {};
      re.record = (id) => recs[id] || null; re.cache = null;
      const base = re.list(t);
      base.filter((e) => e.type !== 'damage').forEach((e) => {
        recs[e.rec] = { c: { [e.gen]: { by: 'x', at: t } } }; re.cache = null;
        const after = re.list(t); tested += 1;
        if (after.length !== base.length - 1 || after.some((x) => x.edge === e.edge) || after.some((x) => base.find((y) => y.id === x.id)?.edge !== x.edge)) moved += 1;
        delete recs[e.rec];
      });
    }
    re.record = rec0; re.cache = null;
    assert(tested > 100 && moved === 0, `清除路障後，其他道路事件不會移位（${moved}/${tested}）`);
  }
  // 損壞路段：全服捐獻修復
  gr.state.resources.wood = 5000;
  gr.grant({ scrap: 5000, rebar: 5000 }, true);
  const c1 = gr.state.player.coins;
  const d1 = await gr.roadEvents.donate(dm.id, 'wood', 100);
  assert(d1.ok && d1.u === 100 && gr.state.player.coins === c1 + 100 * ROAD_REPAIR.coinPer.wood && gr.state.resources.wood === 4900, '捐獻材料修復道路並得到金錢');
  assert(gr.roadEvents.repair(dm).got.wood === 100, '捐獻進度全服共用');
  // 一鍵捐獻：依缺口與倉庫計算、可排除材料、一次捐滿
  const half = gr.roadEvents.donatePlan(dm, 0.5, new Set(['rebar']));
  assert(half.use.wood === 250 && half.use.scrap === 100 && !half.use.rebar, '修路捐一半並可排除材料');
  gr.roadEvents.toggleSkip('rebar');
  assert(JSON.parse(JSON.stringify(gr.state.rev)).skip.join() === 'rebar' && gr.roadEvents.skipped().has('rebar'), '修路排除的材料存在存檔');
  gr.roadEvents.toggleSkip('rebar');
  assert(!gr.roadEvents.skipped().size, '修路可以取消排除');
  gr.state.resources.wood = 30;
  assert(gr.roadEvents.donatePlan(dm).use.wood === 30, '倉庫不夠時有多少捐多少');
  gr.state.resources.wood = 4900;
  const pl = gr.roadEvents.donatePlan(dm);
  const c2 = gr.state.player.coins;
  const dAll = await gr.roadEvents.donateMany(dm.id, pl.use);
  const full = dAll.full;
  assert(dAll.coins === pl.coins && gr.state.player.coins === c2 + pl.coins + ROAD_REPAIR.done.coins && gr.state.resources.wood === 4400, '一鍵捐滿的金錢與扣除的材料正確');
  assert(full && !gr.roadEvents.list(Date.now() + 1000).some((e) => e.id === dm.id), '材料捐滿後路段修好');
  assert(gr.roadEvents.st.claimed.length === 1 && gr.roadEvents.claimDone() === 0, '修好時捐獻者領一次完成獎勵');
  const next = gr.roadEvents.list(Date.now() + 61 * 60000).find((e) => e.type === 'damage' && e.slot === dm.slot);
  assert(next && next.id !== dm.id, '修好 1 小時後在別處出現新的損壞路段');
}

// ---- 34c. v19：沿道路移動、地點移到路邊、存檔 48、寵物升級經驗 ----
{
  const rd = await import('../src/map/roads.js');
  const { generateWorldPois: gwp } = await import('../src/map/WorldGen.js');
  const { ROADS } = await import('../src/config/roads.js');
  const { petXpToNext: pxn } = await import('../src/config/pets.js');
  const wp = gwp();
  const inside = wp.filter((p) => { const [x, y] = rd.toM(p.lat, p.lon); return x > 200 && y > 200 && x < rd.WORLD_W - 200 && y < rd.WORLD_H - 200; });
  const offs = inside.map((p) => rd.nearestRoad(rd.toM(p.lat, p.lon))?.off ?? 999);
  const avg = offs.reduce((t, v) => t + v, 0) / offs.length;
  assert(avg < 60 && offs.filter((o) => o > 120).length < inside.length * 0.03, `地點都在路邊（平均離道路中心 ${Math.round(avg)} 公尺）`);
  assert(inside.every((p) => rd.riverDist(rd.toM(p.lat, p.lon)) > 20), '地點不會在河裡');
  // 沿道路尋路：主幹道、橋、路線長度
  const gR = Game.newGame({ playerName: 'R19c', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gR.genMap();
  gR.shelter.establish(gR.state.map.pois.find((p) => gR.shelter.canEstablish(p).ok));
  const ps = gR.state.map.pois;
  let ratio = 0; let n = 0; let bridges = 0;
  for (let i = 0; i < ps.length; i += 37) {
    const r = rd.roadRoute(ps[i], ps[(i * 7 + 101) % ps.length], {});
    if (!r.road) continue;
    const st = haversine(ps[i].lat, ps[i].lon, ps[(i * 7 + 101) % ps.length].lat, ps[(i * 7 + 101) % ps.length].lon);
    if (st > 300) { ratio += r.lengthM / st; n += 1; }
    bridges += r.bridges.length;
  }
  assert(n > 10 && ratio / n > 1.05 && ratio / n < 2, `沿道路的路線比直線長（平均 ×${(ratio / n).toFixed(2)}）`);
  assert(bridges > 0, '跨河路線會經過橋');
  {
    const net = rd.roadNet();
    const ys = [...net.edges.values()].filter((e) => e.bridge).map((e) => { const p = net.nodes.get(e.a); const q = net.nodes.get(e.b); return p.y + (q.y - p.y) * e.bt; }).sort((x, y) => x - y);
    assert(ys.every((y, i) => !i || y - ys[i - 1] < 300), `相鄰的橋不會相距太遠（${ys.length} 座橋）`);
    assert([...net.edges.values()].every((e) => { const p = net.nodes.get(e.a); const q = net.nodes.get(e.b); return e.bridge || net.crossT([p.x, p.y], [q.x, q.y]) == null; }), '跨河的路都有橋');
  }
  const target = ps.find((p) => haversine(p.lat, p.lon, gR.shelter.primary().lat, gR.shelter.primary().lon) > 900 && gR.exploration.validate(p.id, [gR.survivors.leader().id]).ok);
  const lead = [gR.survivors.leader()];
  const road = gR.exploration.plan(target, lead, 4, Date.now(), [], { routeMode: 'road' });
  const cut = gR.exploration.plan(target, lead, 4, Date.now(), [], { routeMode: 'cut' });
  assert(road.routeMode === 'road' && cut.routeMode === 'cut' && road.distanceM > cut.distanceM, `抄捷徑距離較短（${Math.round(cut.distanceM)} < ${Math.round(road.distanceM)} 公尺）`);
  assert(road.travelMs < cut.travelMs * 1.4, `沿道路每公里時間較短，整體不會比抄捷徑慢太多（${Math.round(road.travelMs / 1000)} 秒、捷徑 ${Math.round(cut.travelMs / 1000)} 秒）`);
  void ROADS;
  // v19.23：路網更密、各區互通，地點不壓在路上，從最近的路進出
  {
    const net = rd.roadNet(); const wn = rd.worldNodes();
    const deg = wn.map((x) => (net.adj.get(x.key) || []).length);
    assert(wn.length > 180 && deg.filter((d) => d === 3).length > 40 && deg.filter((d) => d === 1).length >= 1, `路口 ${wn.length} 個，有丁字路口與死巷`);
    assert(offs.filter((o) => o < 9).length < inside.length * 0.01, '地點不會壓在道路上');
    let bad = 0; let tot = 0; let edge = 0;
    for (let i = 0; i < ps.length; i += 9) {
      const a = ps[i]; const b = ps[(i * 13 + 211) % ps.length]; const r = rd.roadRoute(a, b, { vehicle: true });
      if (a === b || haversine(a.lat, a.lon, b.lat, b.lon) < 300) continue;
      tot += 1; if (!r.road) bad += 1; else edge += haversine(r.path[0].lat, r.path[0].lon, r.path[1].lat, r.path[1].lon);
    }
    assert(tot > 80 && bad === 0, `任兩個地點都有道路相通（${bad}/${tot} 走不到）`);
    assert(edge / tot < 45, `隊伍從最近的路進出，不斜切街廓（平均 ${Math.round(edge / tot)} 公尺）`);
    const v59 = JSON.parse(JSON.stringify(gR.state)); v59.version = 59; v59.bases[0].lat += 0.0004;
    const m60 = SaveManager.migrate(v59); const w0 = wp.find((p) => p.id === v59.bases[0].poiId);
    assert(m60.version === SAVE_VERSION_NOW && m60.bases[0].lat === w0.lat && m60.bases[0].lon === w0.lon, '存檔 60：避難所跟著地點移到新路邊');
  }
  // 存檔 48：避難所跟著地點移到路邊
  const old = JSON.parse(JSON.stringify(gR.state));
  old.version = 47;
  const b0 = old.bases[0];
  b0.lat += 0.0004; b0.lon -= 0.0004;
  const mig = SaveManager.migrate(old);
  const wpById = new Map(wp.map((p) => [p.id, p]));
  assert(mig.version === SAVE_VERSION_NOW && mig.bases[0].lat === wpById.get(b0.poiId).lat && mig.bases[0].lon === wpById.get(b0.poiId).lon, '存檔 48：避難所移到路邊的新位置');
  assert(Array.isArray(mig.map.zombieGroups) && !mig.map.zombieGroups.length, '存檔 48：舊的夜間殭屍群清除');
  // 寵物升級經驗 ×5
  assert([1, 10, 30].every((lv) => Math.abs(pxn(lv) - 5 * 30 * lv ** 1.7 * (1 + (lv / 15) ** 2)) <= 1), `寵物升級所需經驗提高為 5 倍（Lv1→2 需要 ${pxn(1)}）`);
}

// ---- 34d. v19.1.1：途中遭遇戰打贏有戰利品與即時戰報 ----
{
  const { HORDE: H2 } = await import('../src/config/roads.js');
  const ga = Game.newGame({ playerName: 'Amb', classId: 'warrior', lat: 25.03, lon: 121.56 });
  ga.genMap();
  // 固定白天條件（夜晚的殭屍加成會讓測試結果依執行時段而不同）
  const phase0 = ga.time.phase.bind(ga.time);
  ga.time.phase = (...x) => ({ ...phase0(...x), zombies: false });
  // 不被 NPC 據點的駐守人員攔截（據點位置隨機，路線偶爾會經過）
  ga.territory.noticed = () => false;
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  ga.zombies.refresh();
  const lead = ga.survivors.leader();
  let tgt = null;
  for (const p of ga.state.map.pois) {
    if (!ga.exploration.validate(p.id, [lead.id]).ok) continue;
    if ((ga.exploration.plan(p, [lead], 4, Date.now(), [], {}).hordes || []).length) { tgt = p; break; }
  }
  const keep = H2.ambushChance;
  H2.ambushChance = 5;
  const t0 = Date.now();
  const st = ga.exploration.start(tgt.id, [lead.id], 0, false, t0, {});
  ga.state.map.zombieGroups.forEach((z) => { z.count = 3; delete z.parts; z.level = 1; z.elite = false; z.boss = false; z.minions = 0; z.moon = false; });
  lead.level = 60;
  ga.survivors.setHp(lead, ga.survivors.maxHp(lead));
  const r0 = ga.state.reports.length;
  let fights = [];
  // 伏擊機率上限 95%：沒遇到就重走一次（避免偶發失敗）
  // 測試期間路上可能新生成較強的屍群：每次檢查前都把屍群固定為弱小、隊長補滿血（避免先被別的屍群打倒）
  const weaken = () => {
    ga.state.map.zombieGroups.forEach((z) => { z.count = 3; delete z.parts; z.level = 1; z.elite = false; z.boss = false; z.minions = 0; z.moon = false; });
    ga.survivors.setHp(lead, ga.survivors.maxHp(lead));
  };
  for (let pass = 0; pass < 20 && !fights.length; pass += 1) {
    st.exp.encountered = [];
    for (let s2 = t0; s2 < st.exp.endAt && !fights.length; s2 += 1000) { weaken(); fights = ga.exploration.checkAmbush(s2); }
  }
  H2.ambushChance = keep;
  const rep = ga.state.reports[0];
  if (!fights[0]?.result.victory) console.log('路口遭遇戰測試失敗明細', fights.length, JSON.stringify(rep?.events), JSON.stringify((fights[0]?.result?.team || []).map((u) => [u.hp, u.maxHp, u.down])));
  assert(fights[0]?.result.victory && ga.state.reports.length === r0 + 1 && rep.poiName.includes('途中遭遇戰'), `路口遭遇戰打贏立刻寫入戰報（${rep?.poiName}）`);
  assert(rep.kills === 3 && Object.keys(rep.resources).some((k) => k !== 'coins'), `路口遭遇戰有零件、布料等戰利品（${JSON.stringify(rep.resources)}）`);
  assert(st.exp.travelEvents.some((e) => e.includes('戰利品已送回倉庫')), '探索報告也記下路口遭遇戰的戰利品');
  // 倉庫滿了：裝備放進隊員背包；背包也滿了才留下，戰報如實說明
  const cap0 = ga.equipment.storeCap;
  ga.equipment.storeCap = () => 0;
  const bossG = { ...ga.state.map.zombieGroups[0], boss: true, count: 1, level: 5 };
  const l1 = ga.zombies.victoryLoot(bossG, { coins: 0 }, [lead]);
  assert(l1.items.length >= 1 && l1.items.every((it) => it.loc === lead.id && ga.equipment.getItem(it.id)) && l1.notes.some((x) => x.includes('裝進背包')), '倉庫滿了，戰利品裝備由隊員裝進背包');
  assert(l1.notes.some((x) => x.includes('個材料被留下')), '倉庫滿了，戰報說明放不下的材料');
  const slot0 = ga.equipment.bagSlotCap;
  ga.equipment.bagSlotCap = () => 0;
  const l2 = ga.zombies.victoryLoot(bossG, { coins: 0 }, [lead]);
  assert(!l2.items.length && l2.notes.some((x) => x.includes('都放不下')), '倉庫與背包都滿了才留下，且不列入收穫');
  ga.equipment.storeCap = cap0;
  ga.equipment.bagSlotCap = slot0;
}

// ---- 35. v8.18：NPC 傷亡、NPC 抵禦屍群、偵查情報 ----
{
  const gq = Game.newGame({ playerName: 'Q8', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  const bq = gq.shelter.primary();
  const npcPoi = gq.state.map.pois.find((p) => !gq.shelter.baseAtPoi(p.id));
  const n = gq.npcs.spawnAt(npcPoi, 'x', Date.now(), true);
  n.level = 3;
  // 玩家防守成功：NPC 有傷亡、防守人員與圍牆也有損傷
  const lead = gq.survivors.leader();
  lead.level = 30;
  bq.facilities.wall.level = 5;
  bq.wallHp = null;
  setHour(gq, 10);
  const hp0 = gq.survivors.hpOf(lead);
  const wall0 = gq.shelter.wallHp(bq);
  n.trip = { kind: 'raid', baseId: bq.id, startAt: Date.now() - 1000, travelMs: 0, endAt: Date.now() + 1000 };
  gq.npcs.resolveIncoming(n, n.trip, Date.now());
  const rec = gq.state.defenseLog[0];
  assert(rec.success && n.wounded > 0, `NPC 掠奪失敗會有人員傷亡（${n.wounded} 人）`);
  assert(gq.shelter.wallHp(bq) < wall0 || gq.survivors.hpOf(lead) < hp0, `防守成功也有損傷：掠奪隊會先攻擊圍牆（生命 ${hp0}→${gq.survivors.hpOf(lead)}，圍牆 −${rec.wallLost}）`);
  const g0 = gq.npcs.garrison(n).length;
  n.trip = null;
  n.nextRaidAt = Date.now() + 3600e3;
  n.healAt = Date.now() - 10 * 20 * 60000;
  gq.npcs.update(Date.now());
  assert(!n.wounded && gq.npcs.garrison(n).length > g0, 'NPC 傷亡人員會隨時間補回');
  // v19.21：攻打據點只能一次打下：守軍傷亡不影響攻打時的守軍人數
  n.wounded = gq.npcs.fullCount(n) / 2;
  assert(gq.npcs.garrison(n, { assault: true, raw: true }).length === (await import('../src/config/npcs.js')).NPC_BASE.guards + 1, 'NPC 據點攻打時守軍永遠滿編（不能分次打下）');
  n.wounded = 0;
  // 夜晚：NPC 據點不再抵禦屍潮（v10.9 移除），等級不會因此下降
  setHour(gq, 22);
  n.wounded = 0;
  const lv22 = n.level;
  const loss22 = n.levelLoss || 0;
  gq.npcs.update(Date.now());
  assert(!n.lastSiege && (n.levelLoss || 0) === loss22 && n.level >= lv22 && !n.wounded, 'NPC 據點夜晚不會抵禦屍潮、等級不會下降');
  // 偵查情報
  gq.state.research.levels = {};
  gq.research._cache = null;
  let v = gq.npcs.intelView(n);
  assert(v.level === 'Lv?' && !v.garrison && !v.resources, '沒有偵查時只知道名稱');
  gq.state.research.levels = { s_recon: 3 };
  gq.research._cache = null;
  v = gq.npcs.intelView(n);
  assert(v.level === `Lv${n.level}` && v.garrison && !v.resources, '偵查 3 級可得知確切等級與守軍');
  gq.state.research.levels = { s_recon: 9 };
  gq.research._cache = null;
  v = gq.npcs.intelView(n);
  assert(v.resources && v.power > 0 && v.nextRaid != null, '偵查越高情報越詳細');
}

// ---- 36. v8.19：倉庫丟棄物品 ----
{
  const gd = Game.newGame({ playerName: 'D1', classId: 'warrior', lat: 25, lon: 121 });
  gd.state.map.pois = fillPois([], 25, 121);
  gd.shelter.establish(gd.state.map.pois.find((p) => gd.shelter.canEstablish(p).ok));
  gd.state.supplies.nail = 100;
  assert(gd.equipment.discardSupply('nail', 30).ok && gd.state.supplies.nail === 70, '可指定數量丟棄材料');
  assert(gd.equipment.discardSupply('nail', Infinity).ok && !gd.state.supplies.nail, '可全部丟棄材料');
  assert(!gd.equipment.discardSupply('nail', 1).ok, '沒有的材料不能丟棄');
  const it = gd.equipment.generate({ level: 3, rarity: 'common' });
  gd.equipment.addItem(it, 't');
  it.locked = true;
  assert(!gd.equipment.discardItem(it.id).ok, '上鎖的裝備不能丟棄');
  it.locked = false;
  assert(gd.equipment.discardItem(it.id).ok && !gd.equipment.getItem(it.id), '可以丟棄裝備');
}

// ---- 37. v8.20：宿舍 ----
{
  const gm = Game.newGame({ playerName: 'M1', classId: 'warrior', lat: 25, lon: 121 });
  gm.state.map.pois = fillPois([], 25, 121);
  gm.shelter.establish(gm.state.map.pois.find((p) => gm.shelter.canEstablish(p).ok));
  assert(gm.survivors.dormCap() === 3 && gm.survivors.housing() <= 3, '沒有宿舍最多 3 人');
  gm.shelter.primary().facilities.dormitory.level = 3;
  assert(gm.survivors.dormCap() === 6, '宿舍每升一級多住 1 人');
  const old = JSON.parse(JSON.stringify(gm.state));
  old.version = 14;
  delete old.bases[0].facilities.dormitory;
  old.survivors = [old.survivors[0], { ...old.survivors[0], id: 'a', isLeader: false }, { ...old.survivors[0], id: 'b', isLeader: false }, { ...old.survivors[0], id: 'c', isLeader: false }];
  const mg = SaveManager.migrate(old);
  const gm2 = new Game(mg);
  assert(mg.bases[0].facilities.dormitory.level === 2 && gm2.survivors.dormCap() >= 4, '舊存檔依現有人數給予宿舍等級，不會超過上限');
}

// ---- 38. v8.22：人數已滿也可招募，候選人停留 1 小時 ----
{
  const gc = Game.newGame({ playerName: 'C1', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  gc.state.player.coins = 1e5;
  Object.keys(gc.state.resources).forEach((k) => { gc.state.resources[k] = 1e5; });
  const lead = gc.survivors.leader();
  gc.state.survivors.push({ ...lead, id: 'x1', isLeader: false }, { ...lead, id: 'x2', isLeader: false });
  assert(gc.survivors.isFull(), '人數已滿（沒有宿舍 3 人）');
  const roll = gc.survivors.recruitRoll();
  assert(roll.ok && roll.offer.length === 3, '人數已滿也可以廣播招募');
  assert(!gc.survivors.pickRecruit(roll.offer[0].id).ok && gc.state.recruitOffer?.length === 3, '人數已滿無法雇用，但候選人仍會停留');
  gc.state.recruitPool.push({ ...gc.survivors.makeCandidate(1), leaveAt: Date.now() + 3600e3 });
  gc.survivors.updateBoard(Date.now() + 30 * 60000);
  assert(gc.state.recruitOffer?.length === 3 && gc.state.recruitPool.length === 1, '一小時內候選人不會離開');
  gc.shelter.primary().facilities.dormitory.level = 2;
  lead.level = 25;
  assert(gc.survivors.pickRecruit(roll.offer[0].id).ok, '擴充宿舍後可以雇用停留中的候選人');
  gc.survivors.recruitRoll();
  gc.survivors.updateBoard(Date.now() + 3600e3 + 1000);
  assert(!gc.state.recruitOffer && !gc.state.recruitPool.length, '超過一小時未招募的候選人會離開');
}

// ---- 39. v9：交易市場（刊登時保管、即時成交、離線玩家上線後收款） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const { LISTING_MS } = await import('../src/systems/MarketSystem.js');
  const store = new MemoryObjects();
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon: 121 });
    gx.state.map.pois = fillPois([], 25, 121);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    return gx;
  };
  const A = mk('A');
  const B = mk('B');
  const C = mk('C');
  A.state.supplies.nail = 50;
  assert(!(await A.market.post({ side: 'sell', key: 'nail', qty: 10, price: 3 })).ok, '沒有交易所不能刊登');
  [A, B, C].forEach((gx) => { gx.shelter.primary().facilities.exchange.level = 1; });
  assert(A.market.limit() === 2, '交易所 Lv1 可刊登賣單、收購各 2 筆');
  const p1 = await A.market.post({ side: 'sell', key: 'nail', qty: 20, price: 3 });
  assert(p1.ok && A.state.supplies.nail === 30, '刊登賣單時物品先移到市場保管');
  assert((await A.market.post({ side: 'sell', key: 'nail', qty: 5, price: 3 })).ok, '第 2 筆賣單');
  assert(!(await A.market.post({ side: 'sell', key: 'nail', qty: 5, price: 3 })).ok && A.state.supplies.nail === 25, '超過上限不能刊登，物品不會被扣');
  A.shelter.primary().facilities.exchange.level = 2;
  assert(A.market.limit() === 3, '每升一級 +1 筆');
  // A 下線（不再執行任何程式）；B、C 同時購買
  await B.market.refresh();
  await C.market.refresh();
  assert(B.market.listings().length === 2, '其他玩家看得到刊登');
  // 遠方的玩家（超過 20 公里）也看得到；自己的刊登也顯示在市場並標「我的」
  const far = Game.newGame({ playerName: 'Far', classId: 'warrior', lat: 35, lon: 139 });
  far.state.map.pois = fillPois([], 35, 139);
  far.shelter.establish(far.state.map.pois.find((p) => far.shelter.canEstablish(p).ok));
  far.shared.backend = store;
  far.world = { others: [], myId: 'Far', identity: () => ({ id: 'Far', token: 't' }) };
  await far.market.refresh();
  assert(far.market.listings().length === 2, '距離很遠的玩家也看得到刊登（全服市場）');
  await A.market.refresh();
  assert(A.market.listings().length === 2 && A.market.listings().every((d) => d.mine), '自己的刊登也顯示在市場，標記為我的');
  assert(B.market.listings().every((d) => !d.mine), '別人的刊登不會標成我的');
  B.state.player.coins = 1000;
  C.state.player.coins = 1000;
  const nb0 = B.state.supplies.nail || 0;
  const nc0 = C.state.supplies.nail || 0;
  const [rb, rc] = await Promise.all([B.market.buy(p1.id, 15), C.market.buy(p1.id, 15)]);
  assert(rb.ok !== rc.ok, `同時購買超過剩餘數量時只有一人成功（${rb.reason || 'ok'} / ${rc.reason || 'ok'}）`);
  const [w, l] = rb.ok ? [B, C] : [C, B];
  assert(w.state.player.coins === 1000 - 45 && l.state.player.coins === 1000, '成交的人付款，失敗的人退款');
  assert((B.state.supplies.nail || 0) + (C.state.supplies.nail || 0) === nb0 + nc0 + 15, '物品只交付一次');
  const r5 = await l.market.buy(p1.id, 5);
  assert(r5.ok, '剩下的數量可以繼續購買');
  assert(!(await l.market.buy(p1.id, 1)).ok, '賣完後不能再買');
  // A 離線期間的成交，上線後自動收款
  const coinsA = A.state.player.coins;
  await A.market.refresh();
  assert(A.state.player.coins === coinsA + 60, `離線玩家上線後收到全部貨款（+${A.state.player.coins - coinsA}）`);
  await A.market.refresh();
  assert(A.state.player.coins === coinsA + 60, '貨款不會重複收取');
  assert(!A.market.mine().find((m) => m.id === p1.id), '賣完且收款後從自己的刊登移除');
  // 收購單：保管金錢、別人賣給他、刊登者離線時也成立
  A.state.player.coins = 100;
  assert(!(await A.market.post({ side: 'buy', key: 'screw', qty: 30, price: 5 })).ok && A.state.player.coins === 100, '金錢不足不能刊登收購');
  const pb = await A.market.post({ side: 'buy', key: 'screw', qty: 10, price: 5 });
  assert(pb.ok && A.state.player.coins === 50, '刊登收購時先保管金錢');
  await B.market.refresh();
  B.state.supplies.screw = 6;
  const cb = B.state.player.coins;
  const sell = await B.market.sellTo(pb.id, 6);
  assert(sell.ok && !B.state.supplies.screw && B.state.player.coins === cb + 30, '賣給收購單：立即拿到錢');
  assert(!(await B.market.sellTo(pb.id, 6)).ok, '沒有物品不能賣');
  const sc0 = A.state.supplies.screw || 0;
  await A.market.refresh();
  assert((A.state.supplies.screw || 0) === sc0 + 6, '收購者上線後收到物品');
  // 下架：退還未成交部分
  const r = await A.market.cancel(pb.id);
  assert(r.ok && A.state.player.coins === 70, `下架退還未成交的保管金額（${A.state.player.coins}）`);
  await B.market.refresh();
  assert(!(await B.market.sellTo(pb.id, 1)).ok, '下架後不能成交');
  // 裝備刊登
  const gear = A.equipment.generate({ level: 5, model: 'knife', rarity: 'rare' });
  A.equipment.addItem(gear, 't');
  const pg = await A.market.post({ side: 'sell', itemId: gear.id, price: 200 });
  assert(pg.ok && !A.equipment.getItem(gear.id), '裝備刊登後移到市場保管');
  await B.market.refresh();
  B.state.player.coins = 500;
  assert((await B.market.buy(pg.id)).ok && B.state.player.coins === 300 && B.equipment.storeItems().some((i) => i.model === 'knife' && i.rarity === 'rare'), '買到裝備');
  assert(!(await A.market.buy(pg.id)).ok, '不能購買自己的刊登');
  // 到期自動下架退還
  A.state.supplies.wood = 0;
  A.state.resources.wood = 100;
  const pw = await A.market.post({ side: 'sell', key: 'wood', qty: 40, price: 1 });
  assert(pw.ok && A.state.resources.wood === 60, '基礎物資也能刊登');
  await A.shared.list('mk', 20);
  await A.market.settle(Date.now() + LISTING_MS + 1000);
  assert(A.state.resources.wood === 100 && !A.market.mine().find((m) => m.id === pw.id), '到期自動下架並退還');
  // 連線失敗：刊登取消、物品退回
  const N = mk('N');
  N.shelter.primary().facilities.exchange.level = 1;
  N.shared.backend = { objList: async () => [], objPut: async () => { const e = new Error('x'); e.kind = 'network'; throw e; } };
  N.state.supplies.nail = 10;
  assert(!(await N.market.post({ side: 'sell', key: 'nail', qty: 10, price: 1 })).ok && N.state.supplies.nail === 10, '連線失敗時刊登取消，物品退回');
}

// ---- 40. v8.24：探索檢核點 ----
{
  const { baseSizeOf: bso } = await import('../src/config/civilization.js');
  const ge = Game.newGame({ playerName: 'E1', classId: 'warrior', lat: 25, lon: 121 });
  ge.state.map.pois = fillPois([], 25, 121);
  ge.shelter.establish(ge.state.map.pois.find((p) => ge.shelter.canEstablish(p).ok));
  setHour(ge, 10);
  const lead = ge.survivors.leader();
  lead.level = 40;
  const free = ge.state.map.pois.filter((p) => !ge.shelter.baseAtPoi(p.id) && !ge.npcs.list.some((n) => n.poiId === p.id) && POI_TYPES[p.type].loot.food);
  const huge = free.find((p) => bso(p) === 'huge') || free.find((p) => bso(p) === 'large');
  const small = free.find((p) => bso(p) === 'small');
  assert(ge.exploration.checkpointCount(small) === 1 && ge.exploration.checkpointCount(huge) >= 3, '檢核點數量：小型 1、大型 3、巨型 4');
  // 大型／巨型：每到一個檢核點更新進度
  const reset = () => Object.assign(lead, { status: 'idle', severe: false, hp: null });
  const e1 = ge.exploration.start(huge.id, [lead.id], 5).exp;
  e1.cargo = 1e6;
  const n = ge.exploration.checkpointCount(huge);
  const seen = [];
  for (let k = 1; k < n; k += 1) {
    ge.exploration.runCheckpoints(e1, ge.exploration.checkpointAt({ ...e1, cp: { total: n, searchMs: e1.searchMs } }, k) + 1);
    seen.push(Math.round(ge.exploration.searchProgress(e1) * 100));
  }
  // 途中戰敗撤退時會提早結束（不列入進度檢查）
  assert(e1.cp.stopped || seen.join() === (n === 4 ? '25,50,75' : '33,67'), `搜索進度依檢核點更新（${seen.join('% ')}%）`);
  ge.exploration.runCheckpoints(e1, e1.endAt);
  assert((e1.cp.stopped || e1.cp.done === n) && ge.exploration.searchProgress(e1) == null, '完成時不顯示進度');
  ge.exploration.update(e1.endAt + 1, { silent: true });
  reset();
  // 小型：只有完成時才觸發
  const e2 = ge.exploration.start(small.id, [lead.id], 5).exp;
  ge.exploration.runCheckpoints(e2, e2.startAt + e2.travelMs + e2.searchMs - 1000);
  assert(!e2.cp || e2.cp.done === 0, '小型建築只有搜索完成才觸發檢核點');
  ge.exploration.update(e2.endAt + 1, { silent: true });
  reset();
  // 中途撤回：帶回已取得的物資，建築剩餘物資數量不顯示
  const big2 = free.filter((p) => ge.exploration.checkpointCount(p) >= 2 && p.id !== huge.id && p.id !== small.id)[0];
  const e3 = ge.exploration.start(big2.id, [lead.id], 5).exp;
  e3.cargo = 1e6;
  const t1 = ge.exploration.checkpointAt({ ...e3, cp: { total: ge.exploration.checkpointCount(big2), searchMs: e3.searchMs } }, 1) + 1;
  assert(ge.exploration.recall(e3.id, t1).ok && e3.cp?.done === 1, '撤回前先結算已經到的檢核點');
  const r3 = ge.exploration.update(e3.endAt + 1, { silent: true })[0];
  const r3got = Object.values(r3.resources).reduce((a2, b2) => a2 + b2, 0);
  const expect3 = Object.entries(e3.cp.gained).reduce((a2, [, v]) => a2 + Math.floor(v + 1e-9), 0);
  assert(r3.events.some((x) => x.includes('中途撤回')) && r3got >= expect3 && (expect3 > 0 || e3.cp.stock.empty || e3.cp.failed || Object.values(e3.cp.gained).every((v) => v < 1)), `中途撤回可帶回已取得的物資（${r3got}）`);
  const rem3 = ge.state.map.remain[big2.id];
  assert(!rem3 || rem3.hidden, '未完成探索不會顯示建築剩餘物資');
  reset();
  // 提早負重：停止探索直接回家
  const big3 = free.filter((p) => ge.exploration.checkpointCount(p) >= 2 && ![huge.id, small.id, big2.id].includes(p.id))[0];
  const e4 = ge.exploration.start(big3.id, [lead.id], 5).exp;
  e4.cargo = 0.5;
  const end0 = e4.endAt;
  ge.exploration.runCheckpoints(e4, end0);
  const early = e4.cp.overweight && e4.cp.done < e4.cp.total;
  assert(!early || (e4.cp.stopped && e4.endAt < end0), `背包提早裝滿就停止探索、直接回家（${e4.cp.done}/${e4.cp.total}）`);
  ge.exploration.update(e4.endAt + 1, { silent: true });
  assert(!early || !ge.state.map.remain[big3.id] || ge.state.map.remain[big3.id].hidden, '提早負重回家時不顯示剩餘物資');
}

// ---- 41. v8.25：地圖密度上限 ----
{
  const { thinPois } = await import('../src/map/OverpassService.js');
  const dense = Array.from({ length: 400 }, (_, i) => ({ id: `r${i}`, type: 'residential', name: '', lat: 25 + Math.random() * 0.001, lon: 121 + Math.random() * 0.001, osm: true }));
  dense.push({ id: 'ph', type: 'pharmacy', name: '藥局', lat: 25.0005, lon: 121.0005, osm: true });
  const out = thinPois(dense, 25, new Set(['r7']));
  assert(out.length <= 12 && out.some((p) => p.id === 'ph') && out.some((p) => p.id === 'r7'), `密集區每 50 公尺最多一個地點（400 → ${out.length}），稀有類型與保留地點優先`);
  const gt = Game.newGame({ playerName: 'T1', classId: 'warrior', lat: 25, lon: 121 });
  gt.state.map.pois = fillPois(dense, 25, 121);
  gt.shelter.establish(gt.state.map.pois.find((p) => p.id === 'r3'));
  // v10：舊地圖（真實建築）換成固定格子產生的地圖，據點所在的舊地點保留
  gt.genMap();
  assert(gt.state.map.pois.some((p) => p.id === 'r3') && gt.state.map.pois.filter((p) => p.id.startsWith('w_')).length > 950, '換成隨機地圖時保留據點所在的地點');
}

// ---- 42. v8.28：攻擊據點要先破牆、再打贏人員；威脅提示 ----
{
  const gw = Game.newGame({ playerName: 'W2', classId: 'warrior', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  setHour(gw, 10);
  const mk = () => Array.from({ length: 3 }, () => gw.combat.createEnemy('raider', 5));
  const hold = gw.combat.wallAssault(mk(), 1e6, 0);
  assert(!hold.breached && hold.alive.length === 3 && hold.wallLost > 0, '圍牆太堅固時攻擊者打不破（圍牆仍會受損）');
  const shot = gw.combat.wallAssault(mk(), 1e6, 1e4);
  assert(!shot.breached && shot.killed === 3, '破牆期間防禦設施會擊倒攻擊者');
  const open = gw.combat.wallAssault(mk(), 0, 0);
  assert(open.breached && open.alive.length === 3, '沒有圍牆時直接進入與人員交戰');
  // NPC 掠奪：圍牆守住就不會被搶
  const base = gw.shelter.primary();
  const n = gw.npcs.spawnAt(gw.state.map.pois.find((p) => !gw.shelter.baseAtPoi(p.id)), 'x', Date.now(), true);
  n.level = 1;
  base.facilities.wall.level = 15;
  base.wallHp = null;
  gw.state.resources.food = 500;
  n.trip = { kind: 'raid', baseId: base.id, startAt: Date.now() - 1000, travelMs: 0, endAt: Date.now() + 1000 };
  gw.npcs.resolveIncoming(n, n.trip, Date.now());
  assert(gw.state.defenseLog[0].success && gw.state.resources.food >= 499, '圍牆沒被打破就搶不到東西');
  // 圍牆破了、沒有人防守 → 被掠奪
  base.wallHp = 0;
  gw.survivors.leader().status = 'exploring';
  n.level = 3;
  gw.npcs.resolveIncoming(n, n.trip, Date.now());
  assert(!gw.state.defenseLog[0].success && gw.state.resources.food < 500, '圍牆被打破且沒人防守時才會被掠奪');
  gw.survivors.leader().status = 'idle';
  // 威脅提示：NPC 掠奪隊正在前來
  n.trip = { kind: 'raid', baseId: base.id, startAt: Date.now(), travelMs: 60000, endAt: Date.now() + 120000 };
  assert(gw.threats().some((t) => t.includes(n.name)), '掠奪隊前來時出現威脅提示');
  n.trip = null;
  assert(!gw.threats().length, '沒有威脅時不提示');
}

// ---- 43. v8.30：地窖 ----
{
  const { cellarCap, cellarCoins } = await import('../src/config/facilities.js');
  const gc = Game.newGame({ playerName: 'K1', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  setHour(gc, 10);
  const base = gc.shelter.primary();
  base.facilities.cellar.level = 3;
  const cap = cellarCap(3);
  assert(cap > 0 && cellarCap(4) > cap && cellarCoins(3) > 0, `地窖升級增加容量（Lv3 ${cap}）`);
  // 數量沒超過地窖容量：不會被掠奪
  gc.state.resources.food = cap;
  gc.state.player.coins = cellarCoins(3);
  base.wallHp = 0;
  gc.survivors.leader().status = 'exploring';
  const n = gc.npcs.spawnAt(gc.state.map.pois.find((p) => !gc.shelter.baseAtPoi(p.id)), 'x', Date.now(), true);
  n.trip = { kind: 'raid', baseId: base.id, startAt: Date.now() - 1000, travelMs: 0, endAt: Date.now() + 1000 };
  gc.npcs.resolveIncoming(n, n.trip, Date.now());
  assert(!gc.state.defenseLog[0].success && gc.state.resources.food === cap && gc.state.player.coins === cellarCoins(3), '地窖容量內的食物與金錢不會被掠奪');
  // 超過的部分才會被搶
  gc.state.resources.food = cap + 1000;
  base.wallHp = 0;
  gc.npcs.resolveIncoming(n, n.trip, Date.now());
  assert(gc.state.resources.food < cap + 1000 && gc.state.resources.food >= cap, '只有超過地窖容量的部分會被搶走');
  // 屍潮突破也一樣
  gc.state.resources.wood = cap;
  gc.siege.of(base.id).breach();
  assert(gc.state.resources.wood === cap, '屍潮突破時地窖裡的物資也不會損失');
}

// ---- 44. v9：移除派人交易／交付的存檔遷移 ----
{
  const old = Game.newGame({ playerName: 'M', classId: 'warrior', lat: 25, lon: 121 });
  const data = JSON.parse(JSON.stringify(old.state));
  data.version = 17;
  data.player.coins = 10;
  data.demands = { list: [{ id: 'd1', key: 'nail', qty: 10, filled: 4, price: 5 }] };
  const sv = data.survivors[0];
  sv.status = 'exploring';
  data.expeditions = [{ id: 'e1', kind: 'trade', memberIds: [sv.id], vehicleIds: [] }];
  data.trader = { day: 1, active: true };
  const m = SaveManager.migrate(data);
  assert(m.player.coins === 40 && !m.demands && !m.trader, '收購保留的金錢退還、流浪商人資料移除');
  assert(!m.expeditions.length && m.survivors[0].status === 'idle', '交易中的倖存者回到避難所');
}

// ---- 45. v8.34：區域安全程度影響夜間殭屍 ----
{
  const { zoneAt: za } = await import('../src/config/zones.js');
  const { TIME_PHASES: TP } = await import('../src/config/timePhases.js');
  const gz = Game.newGame({ playerName: 'Z2', classId: 'warrior', lat: 25, lon: 121 });
  gz.state.map.pois = fillPois([], 25, 121);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  const by = {};
  gz.state.map.pois.forEach((p) => { const id = za(p.lat, p.lon).id; (by[id] = by[id] || []).push(p); });
  const maxLv = (id, ph) => Math.max(...(by[id] || []).map((p) => gz.zombies.nightLevel(p, TP[ph])));
  if (by.safe) {
    assert(maxLv('safe', 'midnight') <= 4 + gz.civilization.levelBonus(), `安全區午夜也不會出現強殭屍（最高 Lv${maxLv('safe', 'midnight')}）`);
    assert(gz.zombies.encounterMul(by.safe[0].lat, by.safe[0].lon) < 0.5, '安全區遇到殭屍的機率較低');
  }
  const ids = ['safe', 'normal', 'alert', 'danger', 'lethal', 'abyss'].filter((id) => by[id]);
  const mids = ids.map((id) => maxLv(id, 'midnight'));
  assert(mids.every((v, i) => i === 0 || v >= mids[i - 1]), `午夜殭屍等級依區域危險程度拉開差距（${ids.map((id, i) => `${id} ${mids[i]}`).join('、')}）`);
  const p0 = gz.state.map.pois.find((p) => za(p.lat, p.lon).danger >= 1);
  if (p0) assert(gz.zombies.nightLevel(p0, TP.midnight) >= gz.zombies.nightLevel(p0, TP.night), '午夜比夜晚更危險');
  // 安全區不會出現夜行者
  if (by.safe) {
    let stalkers = 0;
    for (let i = 0; i < 200; i += 1) if (gz.zombies.makeGroup(by.safe[i % by.safe.length], TP.midnight, Date.now()).enemyId === 'nightStalker') stalkers += 1;
    assert(stalkers === 0, '安全區不會出現夜行者');
  }
}

// ---- 46. v8.35：最高 15 級、研究與建造時長、升級經驗 ----
{
  const { researchTime: rt, RESEARCH: RS, MAX_RESEARCH_LEVEL } = await import('../src/config/research.js');
  const { facilityBuildTime, FACILITY_MAX_LEVEL } = await import('../src/config/facilities.js');
  const { DEFENSE_MAX_LEVEL, defenseBuildTime } = await import('../src/config/defenses.js');
  const { xpToNext: xp } = await import('../src/config/survivors.js');
  assert(MAX_RESEARCH_LEVEL === 15 && FACILITY_MAX_LEVEL === 15 && DEFENSE_MAX_LEVEL === 15, '研究、設施、防禦最高 15 級');
  const day = 86400;
  const longest = Math.max(...Object.keys(RS).map((id) => rt(id, 15)));
  assert(Math.abs(longest / day - 5) < 0.4, `最難的研究 Lv15 約 5 天（${(longest / day).toFixed(1)} 天）`);
  assert(Math.abs(facilityBuildTime(15) / day - 20) < 1 && Math.abs(defenseBuildTime(15) / day - 20) < 1, `建築 Lv15 約 20 天（設施 ${(facilityBuildTime(15) / day).toFixed(1)}、防禦 ${(defenseBuildTime(15) / day).toFixed(1)} 天）`);
  // Lv4 以後升級難度大幅提高：費用與經驗
  const { FACILITIES: FC, storageCap: sc } = await import('../src/config/facilities.js');
  const parts = (c) => Object.entries(c).filter(([k]) => !['wood', 'food', 'fuel', 'coins', 'parts'].includes(k)).reduce((a2, [, v]) => a2 + v, 0);
  assert(parts(FC.wall.cost(10)) > parts(FC.wall.cost(4)) * 4, 'Lv4 以後的升級材料大幅增加');
  assert(xp(10) / xp(4) > 8, `倖存者 Lv4 以後升級所需經驗大幅增加（Lv4 ${xp(4)} → Lv10 ${xp(10)}）`);
  for (let l = 2; l <= 15; l += 1) assert(FC.warehouse.cost(l).wood <= sc(l - 1) * 1.1, `倉庫 Lv${l} 的木材費用在上一級倉庫容量內`);
  assert(Object.keys(RS).every((id) => [1, 2, 3, 4, 5, 6].every((l) => rt(id, l) <= day)) && [1, 2, 3, 4, 5, 6].every((l) => facilityBuildTime(l) <= day && defenseBuildTime(l) <= day), '前 6 級的研究與建造都不超過 1 天');
  const gaps = Array.from({ length: 14 }, (_, i) => facilityBuildTime(i + 2) - facilityBuildTime(i + 1));
  assert(gaps.every((v, i) => i === 0 || v >= gaps[i - 1]), '等級越高，每級增加的時長越多');
  const ratio = (l) => xp(l + 1) / xp(l);
  assert(xp(30) / xp(29) > 1 && xp(40) - xp(39) > xp(20) - xp(19) && ratio(40) > 1, '倖存者等級越高升級越困難');
}

// ---- 47. v8.36：NPC 很少同時攻打、受傷要先治療 ----
{
  const gn = Game.newGame({ playerName: 'N9', classId: 'warrior', lat: 25, lon: 121 });
  gn.state.map.pois = fillPois([], 25, 121);
  gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
  setHour(gn, 10);
  const free = gn.state.map.pois.filter((p) => !gn.shelter.baseAtPoi(p.id));
  const a1 = gn.npcs.spawnAt(free[1], 'x', Date.now(), true);
  const a2 = gn.npcs.spawnAt(free[2], 'y', Date.now(), true);
  gn.npcs.raidLevelCap = () => 99; // 這裡測試同時掠奪的機制，不受等級上限影響
  gn.npcs.launchRaid(a1, Date.now());
  assert(a1.trip?.kind === 'raid' && gn.npcs.activeRaids() === 1, 'NPC 發動掠奪');
  assert(a1.trip.travelMs >= 5 * 60000, `NPC 掠奪避難所的移動時間較長（${Math.round(a1.trip.travelMs / 60000)} 分鐘）`);
  const rr = gn.territory.incomingRaids(gn.shelter.primary());
  assert(rr.length === 1 && rr[0].kind === 'npc' && rr[0].at === a1.trip.startAt + a1.trip.travelMs, '正在前來的掠奪隊會公開給友好玩家');
  assert(rr[0].from && rr[0].startAt === a1.trip.startAt && rr[0].npc === a1.name, '公開掠奪隊的出發點與時間，友好玩家地圖可以畫出行軍路線');
  let extra = 0;
  for (let i = 0; i < 200; i += 1) { a2.trip = null; gn.npcs.launchRaid(a2, Date.now()); if (a2.trip?.kind === 'raid') extra += 1; }
  assert(extra < 30, `已有掠奪隊時，其他 NPC 很少同時攻打（200 次中 ${extra} 次）`);
  // 受傷的 NPC 不會外出
  a2.trip = null;
  a2.wounded = 1;
  a2.healAt = Date.now() + 3600e3;
  a2.nextRaidAt = 0;
  a2.nextExploreAt = 0;
  gn.npcs.update(Date.now());
  assert(!a2.trip, '有傷員的 NPC 要先治療才會外出探索或掠奪');
}

// ---- 48. v8.38：電網需要發電機運轉 ----
{
  const { DEFENSES: DF } = await import('../src/config/defenses.js');
  const ge = Game.newGame({ playerName: 'E9', classId: 'warrior', lat: 25, lon: 121 });
  ge.state.map.pois = fillPois([], 25, 121);
  ge.shelter.establish(ge.state.map.pois.find((p) => ge.shelter.canEstablish(p).ok));
  const base = ge.shelter.primary();
  assert(DF.trap.name === '尖刺陷阱' && DF.electricFence && DF.electricFence.requires === 'd_fence' && RESEARCH.d_fence && RESEARCH.d_volt, '陷阱改名尖刺陷阱，新增電網與相關科技');
  assert(!ge.shelter.isDefenseUnlocked('electricFence'), '電網需要研究解鎖');
  const s = ge.siege.of(base.id);
  const none = s.defenseDps();
  base.defenses[0].type = 'electricFence';
  base.defenses[0].level = 3;
  base.facilities.generator.level = 0;
  const off = s.defenseDps() - none;
  base.facilities.generator.level = 1;
  ge.state.resources.fuel = 100;
  const on = s.defenseDps() - none;
  assert(off === 0 && on > 0, `電網要有發電機運轉才有作用（沒電 +${off}／有電 +${on}）`);
  ge.state.resources.fuel = 0;
  assert(s.defenseDps() - none === 0, '發電機沒燃料時電網也不會作用');
}

// ---- 49. v8.39：NPC 不會生成在警戒範圍內 ----
{
  const gn = Game.newGame({ playerName: 'N8', classId: 'warrior', lat: 25, lon: 121 });
  gn.state.map.pois = fillPois([], 25, 121);
  gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
  await npcFill(gn);
  const base = gn.shelter.primary();
  const bad = gn.npcs.list.filter((n) => haversine(base.lat, base.lon, n.lat, n.lon) <= gn.territory.alertRadius(base));
  assert(gn.npcs.list.length > 0 && !bad.length, `NPC 據點不會生成在玩家據點的警戒範圍內（${gn.npcs.list.length} 個）`);
  const overlap = gn.npcs.list.some((a2) => gn.npcs.list.some((b2) => a2 !== b2 && haversine(a2.lat, a2.lon, b2.lat, b2.lon) <= 60 + b2.level));
  assert(!overlap, 'NPC 據點不會生成在其他 NPC 的警戒範圍內');
}

// ---- 50. v8.40：品級決定可解放的技能數與基礎能力 ----
{
  const gs2 = Game.newGame({ playerName: 'S1', classId: 'warrior', lat: 25, lon: 121 });
  const mk = (rarity) => ({ ...gs2.survivors.makeCandidate(1), classId: 'warrior', rarity, level: 30, isLeader: false });
  const poor = mk('poor');
  const leg = mk('legendary');
  assert(gs2.survivors.skillSlots(poor) === 1 && gs2.survivors.skillSlots(leg) === 6, '劣質只能解放 1 個技能，稀有可解放 6 個');
  assert(gs2.survivors.activeSkills(poor).length === 1 && gs2.survivors.activeSkills(leg).length === 6, '等級足夠時，品級越高解放的技能越多');
  const p1 = { ...poor, level: 1 };
  const l1 = { ...leg, level: 1 };
  assert(gs2.survivors.stats(l1).hp > gs2.survivors.stats(p1).hp && gs2.survivors.stats(l1).atk > gs2.survivors.stats(p1).atk, '同等級時，品級越高基礎能力越好');
  assert(Object.values((await import('../src/config/survivors.js')).CLASSES).every((c) => c.skills.length === 6), '每個職業有 6 個技能');
}

// ---- 51. v8.41：自動補給 ----
{
  const ga = Game.newGame({ playerName: 'A1', classId: 'warrior', lat: 25, lon: 121 });
  ga.state.map.pois = fillPois([], 25, 121);
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  setHour(ga, 10);
  const lead = ga.survivors.leader();
  ga.state.supplies.bandage = 30;
  assert(ga.survivors.setSupply(lead.id, 'med', 'bandage').ok && lead.loadout.med.qty === 10 && ga.state.supplies.bandage === 20, 'v9：設定自動補給後藥品欄立即補滿（最多 10）');
  assert(!ga.survivors.setSupply(lead.id, 'med', 'nail').ok, '藥品欄只能設定藥品');
  lead.loadout.med.qty = 4;
  const poi = ga.state.map.pois.find((p) => !ga.shelter.baseAtPoi(p.id));
  const ex = ga.exploration.start(poi.id, [lead.id], 5).exp;
  ga.exploration.update(ex.endAt + 1, { silent: true });
  assert(lead.loadout.med.qty === 10, `回到避難所時自動補滿藥品欄（${lead.loadout.med.qty}）`);
  assert(!ga.survivors.setSupply(lead.id, 'med', null).ok && lead.supply.med === 'bandage', 'v10.14.1：藥品一律自動補給（不能取消，只能換種類）');
  assert(!ga.survivors.setSupply(lead.id, 'ammo', 'ammo556').ok, 'v10.14.1：彈藥自動補給遠程武器使用的子彈，不能另外設定');
  // 彈藥欄：預設最多 300（可自選 100~300），戰鬥優先用遠程，沒彈藥改用近戰
  const gun = ga.equipment.generate({ level: 5, model: 'm1911', rarity: 'common' });
  const knife = ga.equipment.generate({ level: 5, model: 'knife', rarity: 'common' });
  [gun, knife].forEach((it) => { ga.equipment.addItem(it, 't'); ga.equipment.equip(lead.id, it.id); });
  assert(lead.equipment.weapon === gun.id && lead.equipment.melee === knife.id, '遠程武器與近戰武器分開兩欄');
  ga.state.supplies.ammo9 = 400;
  assert(ga.survivors.loadSlot(lead.id, 'ammo', 'ammo9').ok && lead.loadout.ammo.qty === 300, '彈藥欄預設最多 300');
  {
    const before = ga.state.supplies.ammo9;
    assert(ga.survivors.setAmmoCap(lead.id, 150).ok && lead.loadout.ammo.qty === 150 && ga.state.supplies.ammo9 === before + 150, '調低攜帶數量時多出的子彈放回倉庫');
    assert(!ga.survivors.setAmmoCap(lead.id, 120).ok && !ga.survivors.setAmmoCap(lead.id, 350).ok, '攜帶數量只能選 100~300、每 50 一級');
    assert(!ga.survivors.loadSlot(lead.id, 'ammo', 'ammo9').ok && lead.loadout.ammo.qty === 150, '補給不超過自選的攜帶數量');
    assert(ga.survivors.setAmmoCap(lead.id, 300).ok && lead.loadout.ammo.qty === 300, '調高攜帶數量時在避難所立即補滿');
  }
  const u1 = ga.combat.unitFromSurvivor(lead);
  assert(u1.weapon === 'ranged' && lead.loadout.ammo.qty === 300 - (await import('../src/config/supplies.js')).AMMO_FOR.pistol.perFight, '有彈藥時優先使用遠程武器並消耗彈藥欄');
  lead.loadout.ammo = null;
  delete ga.state.supplies.ammo9;
  const u2 = ga.combat.unitFromSurvivor(lead);
  assert(u2.weapon === 'melee', '沒有彈藥時自動改用近戰武器');
  // 戰鬥中自動用藥
  ga.state.supplies.bandage = 10;
  lead.loadout.med = null;
  ga.survivors.loadSlot(lead.id, 'med', 'bandage', 5);
  ga.survivors.setHp(lead, 1);
  const r = ga.combat.simulate([lead], [ga.combat.createEnemy('walker', 1)]);
  ga.combat.applyOutcome([lead], r);
  assert(r.log.some((l) => l.msg.includes('💊')) && (lead.loadout.med?.qty ?? 0) < 5, '生命過低時自動使用藥品欄的藥');
  lead.bag.nail = 10;
  assert(ga.survivors.discardBag(lead.id, 'nail', 4).ok && lead.bag.nail === 6, '背包物品可以指定數量丟棄');
  assert(ga.survivors.discardBag(lead.id, 'nail', Infinity).ok && !lead.bag.nail, '背包物品可以全部丟棄');
}

// ---- 52. v8.45：友好玩家屍潮協防 ----
{
  const { WorldSync: WS } = await import('../src/multiplayer/WorldSync.js');
  const mk = (name, lon) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon });
    gx.state.map.pois = fillPois([], 25, lon);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    return gx;
  };
  const A = mk('協防者', 121);
  const B = mk('被攻擊', 121.0004);
  B.state.bases[0].lat = A.state.bases[0].lat;
  B.state.bases[0].lon = A.state.bases[0].lon + 0.0003; // 約 30 公尺：警戒範圍相接
  const pres = (gx, id) => ({ id, ...JSON.parse(JSON.stringify(WS.prototype.presence.call({ game: gx }))) });
  A.world = { others: [], myId: 'A' };
  B.world = { others: [], myId: 'B' };
  [A, B].forEach((gx) => setHour(gx, 23));
  const sb = B.siege.of();
  sb.update(0.1);
  sb.startWave();
  for (let i = 0; i < 3; i += 1) sb.spawn('walker');
  const pb = pres(B, 'B');
  assert(pb.bases[0].siege && pb.bases[0].siege.wave === 1 && pb.bases[0].siege.left > 0, '被屍潮攻擊時公開資料附上屍潮狀況');
  A.world.others = [pb];
  assert(!A.assist.canAssist('B').ok, '不是友好玩家不能協防');
  A.state.relations.players.B = { status: 'friend', name: '被攻擊' };
  B.state.relations.players.A = { status: 'friend', name: '協防者' };
  const guard = A.survivors.leader();
  assert(A.assist.friendSieges().length === 1, '友好玩家的屍潮狀況看得到');
  B.state.bases[0].lon = A.state.bases[0].lon + 0.02; // 約 2 公里：警戒範圍不相接也能協防
  pb.bases[0].lon = B.state.bases[0].lon;
  const normalTravel = A.exploration.plan({ id: 'x', lat: pb.bases[0].lat, lon: pb.bases[0].lon, type: 'residential' }, [guard], 0).travelMs;
  const as = A.assist.start('B', [guard.id]);
  assert(as.ok && guard.status === 'exploring', `可以直接派隊協防（${as.reason || ''}）`);
  assert(as.exp.travelMs < normalTravel * 0.6, `協防隊移動較快（${Math.round(normalTravel / 1000)} → ${Math.round(as.exp.travelMs / 1000)} 秒）`);
  const early = pres(A, 'A');
  assert(early.assist && early.assist.at > Date.now() && early.assist.dps > 0, '出發時就公開協防火力與抵達時間（協防方離線也有效）');
  B.world.others = [early];
  assert(!B.assist.incoming().some((h) => h.kind === 'team'), '協防隊抵達前不算協防');
  const shift = as.exp.travelMs + 1000;
  as.exp.startAt -= shift; as.exp.endAt -= shift;
  const pa = pres(A, 'A');
  assert(pa.assist && pa.assist.to === 'B' && pa.assist.dps > 0, '抵達後協防火力寫在公開資料');
  assert(pa.trips.some((t) => t.kind === 'assist'), '協防隊在公開資料標示為協防（不會被當成突襲）');
  B.world.others = [pa];
  assert(B.assist.incoming().some((h) => h.kind === 'team'), '被協防的一方收到協防');
  B.assist.trackArrivals();
  sb.waveLeft = 0;
  const ids = new Set(sb.zombies.map((z) => z.id));
  const hpOf = () => sb.zombies.filter((z) => ids.has(z.id)).reduce((s, z) => s + z.hp, 0);
  const hp0 = hpOf();
  for (let i = 0; i < 12; i += 1) sb.step(0.1);
  const hp1 = hpOf();
  assert(hp1 < hp0, `協防火力會打殭屍（${hp0} → ${hp1}）`);
  const lg = B.state.bases[0].assistLog;
  assert(lg && lg.list.A && lg.list.A.dmg > 0, `記錄協防玩家的傷害（${JSON.stringify(lg?.list)}）`);
  sb.endNight();
  assert(B.state.defenseLog[0].assists?.some((x) => x.name === '協防者' && x.dmg > 0), `防守紀錄寫入協防標籤（${JSON.stringify(B.state.defenseLog[0].assists)}）`);
  assert(B.state.log.filter((l) => l.msg.includes('協防者') && /前來協防/.test(l.msg)).length <= 1, '好友協防隊抵達的事件不重複');
  {
    const others = B.world.others;
    B.world.others = [];
    B.assist.trackArrivals();
    assert(B.state.log.some((l) => /「協防者」的協防隊離開（傷害 [\d,]+/.test(l.msg)), '好友協防隊離開時記一筆事件（附上傷害與擊殺）');
    B.world.others = others;
  }
  A.world.others = [pres(B, 'B')];
  const mr = A.assist.myResult(A.world.others[0]);
  assert(mr && mr.result === 'ok' && mr.dmg > 0 && mr.team, `協防方看得到自己的戰果（${JSON.stringify(mr)}）`);
  A.assist.update();
  assert(A.state.log.some((l) => String(l.msg || l.text || l).includes('協防「被攻擊」戰報')), '協防方收到戰報');
  assert(A.exploration.recall(as.exp.id).ok && !pres(A, 'A').assist, '可以召回協防隊');
  // 防禦範圍涵蓋友好據點：防禦設施自動協助
  const cv = { r: 200, dps: 50 };
  B.world.others = [{ ...pa, assist: null, cover: cv }];
  assert(!B.assist.incoming().length, '防禦範圍沒有涵蓋就不會協助');
  B.state.bases[0].lon = A.state.bases[0].lon + 0.001; // 約 100 公尺
  assert(B.assist.incoming().some((h) => h.kind === 'cover' && h.dps === 50), '防禦範圍涵蓋友好據點時自動協助');
  A.shelter.primary().defenses[0] = { ...A.shelter.primary().defenses[0], type: 'machineGun', level: 1 };
  const pc = pres(A, 'A').cover;
  assert(pc && pc.r > 0 && pc.dps > 0, `公開防禦範圍與可分出的火力（${JSON.stringify(pc)}）`);
  // v15.3.1：公開涵蓋到的好友（玩家攻打好友時算進協防火力）；NPC 掠奪時防禦設施也會協助
  B.state.bases[0].lon = A.state.bases[0].lon + 0.0004; // 約 40 公尺（在防禦範圍內）
  A.world.others = [pres(B, 'B')];
  const pc2 = A.assist.publishedCover();
  assert((pc2.to || []).includes('B'), `防禦範圍涵蓋的好友會公開（${JSON.stringify(pc2)}）`);
  const { cleanPlayer: CPl } = await import('../src/multiplayer/WorldSync.js');
  assert((CPl({ id: 'A', name: 'A', bases: [{ lat: 25.03, lon: 121.56, name: 'x', primary: true }], cover: { r: 100, dps: 50, to: ['B'] } })?.cover?.to || []).includes('B'), '同步資料保留涵蓋的好友');
}

// ---- 53. v8.46：突襲避難所移動時間較長、載具仍加速 ----
{
  const gp = Game.newGame({ playerName: 'P', classId: 'warrior', lat: 25, lon: 121 });
  gp.state.map.pois = fillPois([], 25, 121);
  gp.shelter.establish(gp.state.map.pois.find((p) => gp.shelter.canEstablish(p).ok));
  setHour(gp, 10);
  const sh = gp.shelter.primary();
  const to = { id: 'x', lat: sh.lat, lon: sh.lon + 0.01, name: 'x', type: 'residential' };
  const m = [gp.survivors.leader()];
  const normal = gp.exploration.plan(to, m, 5).travelMs;
  const raid = gp.exploration.plan({ ...to, pvp: true, zoneId: 'z' }, m, 5).travelMs;
  assert(raid >= normal * 3.9 && raid >= 5 * 60000 / 2, `突襲玩家避難所的移動時間大幅拉長（${Math.round(normal / 1000)} 秒 → ${Math.round(raid / 1000)} 秒）`);
}

// ---- 54. v8.48：建造、升級、研究可使用待在避難所的倖存者背包物資 ----
{
  const { canAfford: ca, payCost: pc, amountOf: ao } = await import('../src/systems/costUtils.js');
  const gb = Game.newGame({ playerName: 'B', classId: 'warrior', lat: 25, lon: 121 });
  gb.state.map.pois = fillPois([], 25, 121);
  gb.shelter.establish(gb.state.map.pois.find((p) => gb.shelter.canEstablish(p).ok));
  const lead = gb.survivors.leader();
  gb.state.supplies.nail = 5;
  lead.bag = { ...(lead.bag || {}), nail: 10 };
  assert(ao(gb.state, 'nail') === 15 && ca(gb.state, { nail: 12 }), '可用數量包含待在避難所的倖存者背包');
  assert(pc(gb.state, { nail: 12 }) && !gb.state.supplies.nail && lead.bag.nail === 3, '先扣倉庫，不夠再從背包扣');
  lead.status = 'exploring';
  assert(!ca(gb.state, { nail: 2 }), '外出中的倖存者背包不能用');
  lead.status = 'idle';
}

// ---- 55. v8.49：等級越高吃得越多 ----
{
  const gf = Game.newGame({ playerName: 'F', classId: 'warrior', lat: 25, lon: 121 });
  const lead = gf.survivors.leader();
  lead.level = 1;
  const u1 = gf.resources.rates().upkeep.food;
  lead.level = 21;
  const u2 = gf.resources.rates().upkeep.food;
  assert(Math.abs(u2 / u1 - 1.6) < 0.01, `等級越高食物消耗越多（Lv1 ${u1.toFixed(1)} → Lv21 ${u2.toFixed(1)}）`);
}

// ---- 56. v9.2：自動探索把同一地點拿光才前往佇列的下一個地點；背包與倉庫都滿時停止所有佇列 ----
{
  const ga = Game.newGame({ playerName: 'Au', classId: 'scout', lat: 25.03, lon: 121.56 });
  ga.state.map.pois = fillPois([], 25.03, 121.56);
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  setHour(ga, 10);
  ga.state.research.levels.s_scout = 1;
  ga.research.invalidate();
  const ex = ga.exploration;
  const lead = ga.survivors.leader();
  lead.level = 40;
  const simA = ga.combat.simulate.bind(ga.combat);
  ga.combat.simulate = (sv, _en, o) => simA(sv, [], o);
  // 背包裝滿時隊伍會隨機提早回家、提早去下一站（下一站可能在檢查前就跑完而偶爾失敗）：運載量調大
  const pc0 = ga.vehicles.personCarry.bind(ga.vehicles);
  ga.vehicles.personCarry = () => 99999;
  const pois = ga.state.map.pois.filter((p) => !ga.shelter.baseAtPoi(p.id) && ex.hasStock(p)).slice(0, 3);
  const st = ex.start(pois[0].id, [lead.id], 5, true);
  assert(st.ok && ex.enqueue(st.exp.id, pois[1].id).ok, '自動探索並加入佇列');
  // 還有物資：回到同一個地點
  const orig = ex.hasStock.bind(ex);
  ex.hasStock = (p, at) => (p.id === pois[0].id ? true : orig(p, at));
  const origLeft = ex.leftAfterSearch.bind(ex);
  ex.leftAfterSearch = () => true; // 連續探索：搜完後建築裡還有剩
  ga.poiShare.blockerAt = () => null; // 這裡用替身模擬「還有物資」，不套用共用的搜空紀錄
  let reps = ex.update(st.exp.endAt + 1, { silent: true });
  let cur = ga.state.expeditions[0];
  assert(cur && cur.poiId === pois[0].id && cur.queue.length === 1, `還有物資時再搜同一個地點、佇列保留（${reps[0]?.events.slice(-1)}）`);
  // 拿光了：前往佇列的下一個地點（不會自己換到附近其他地點）
  ex.hasStock = (p, at) => (p.id === pois[0].id ? false : orig(p, at));
  ex.leftAfterSearch = () => false;
  reps = ex.update(cur.endAt + 1, { silent: true });
  cur = ga.state.expeditions[0];
  assert(cur && cur.poiId === pois[1].id && !cur.queue.length, `拿光後前往佇列的下一個地點（${reps[0]?.events.slice(-1)}）`);
  ex.hasStock = (p) => (p.id === pois[1].id ? false : true);
  reps = ex.update(cur.endAt + 1, { silent: true });
  assert(!ga.state.expeditions.length && reps[0].events.some((e) => e.includes('自動探索結束')), '佇列也沒有地點時自動探索結束，不會換到附近其他地點');
  // v19.23.2：抵達時有人正在搜索而折返：不會在對方離開前一直派回同一個地點
  {
    ex.hasStock = () => true;
    const blk0 = ga.poiShare.blockerAt;
    ga.poiShare.blockerAt = () => null;
    const t0 = Date.now() - 3 * 3600000;
    const loop = ex.start(pois[2].id, [lead.id], 5, true, t0);
    assert(loop.ok, `自動探索出發（${loop.reason || ''}）`);
    ga.poiShare.blockerAt = (p, at) => (p.id === pois[2].id && at < t0 + 2 * 3600000 ? { reason: 'busy', who: 'X', l: t0 + 2 * 3600000 } : null);
    const rs = ex.update(t0 + 90 * 60000, { silent: true });
    assert(rs.length === 1 && !ga.state.expeditions.length, `有人正在搜索時只白跑一趟（報告 ${rs.length} 份）`);
    assert(rs[0].busy?.includes('X') && !rs[0].emptied, '報告寫有人正在搜索，不寫成已被搜空');
    assert(rs[0].events.some((e) => e.includes('自動探索結束') && e.includes('正在搜索')), '自動探索結束的原因寫有人正在搜索');
    ga.poiShare.blockerAt = blk0;
  }
  ex.hasStock = orig;
  ex.leftAfterSearch = origLeft;
  ga.vehicles.personCarry = pc0;
  // 背包都滿、倉庫也滿：停止所有佇列並說明原因
  const st2 = ex.start(pois[2].id, [lead.id], 5, true);
  ex.enqueue(st2.exp.id, pois[0].id);
  ga.survivors.bagLoad = () => 1e9;
  ga.equipment.storeUsed = () => ga.equipment.storeCap();
  reps = ex.update(st2.exp.endAt + 1, { silent: true });
  assert(!ga.state.expeditions.length && reps[0].events.some((e) => e.includes('探索佇列停止') && e.includes('倉庫')), '背包與倉庫都滿時停止佇列，報告寫明原因');
  assert(ga.state.log.some((l) => l.msg.includes('探索佇列全部停止')), '訊息中記錄停止原因');
  // 舊存檔：移除「巡迴搜索」研究
  const old = JSON.parse(JSON.stringify(ga.state));
  old.version = 18;
  old.research.levels.s_route = 3;
  const m = SaveManager.migrate(old);
  assert(!('s_route' in m.research.levels), '移除巡迴搜索研究');
}

// ---- 58. v8.53：協防也參與 NPC 掠奪與玩家突襲的防守 ----
{
  const { WorldSync: WS3, cleanPlayer: cp3 } = await import('../src/multiplayer/WorldSync.js');
  const mk = (name, lon) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon });
    gx.state.map.pois = fillPois([], 25, lon);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    setHour(gx, 10);
    return gx;
  };
  const pres = (gx, id) => cp3({ id, ...JSON.parse(JSON.stringify(WS3.prototype.presence.call({ game: gx }))) });
  const H = mk('H', 121);
  const V = mk('V', 121.004);
  H.state.relations.players.V = { status: 'friend', name: 'V' };
  V.state.relations.players.H = { status: 'friend', name: 'H' };
  // V 被 NPC 掠奪隊盯上
  const free = V.state.map.pois.filter((p) => !V.shelter.baseAtPoi(p.id));
  const n = V.npcs.spawnAt(free[1], 'x', Date.now(), true);
  V.npcs.raidLevelCap = () => 99; // 這裡測試協防，不受等級上限影響
  V.npcs.launchRaid(n, Date.now());
  assert(n.trip?.kind === 'raid', 'NPC 發動掠奪');
  H.world.others = [pres(V, 'V')];
  const ca = H.assist.canAssist('V');
  assert(ca.ok, `白天有 NPC 前來攻打時也能派隊協防（${ca.reason || ''}）`);
  const helper = H.survivors.leader();
  const st = H.assist.start('V', [helper.id]);
  assert(st.ok, `派隊協防（${st.reason || ''}）`);
  const sh = st.exp.travelMs + 1000;
  st.exp.startAt -= sh; st.exp.endAt -= sh;
  const ph = pres(H, 'H');
  assert(ph.assist.units.length === 1 && ph.assist.units[0].atk > 0, '公開協防隊員的戰鬥數值');
  V.world.others = [ph];
  assert(V.assist.allyUnits().length === 1, '被攻打方取得協防隊員');
  // 圍牆已破：直接與守軍交戰
  V.shelter.primary().wallHp = 0;
  V.npcs.resolveIncoming(n, n.trip, Date.now());
  const log = V.state.defenseLog[0];
  assert(log && log.assists?.some((x) => x.name === 'H'), `防守紀錄寫入協防（${JSON.stringify(log?.assists)}）`);
  const ra = V.shelter.primary().raidAssist;
  assert(ra && ra.list.H && ra.list.H.units.length === 1, '記錄協防隊員的戰果與傷勢');
  H.world.others = [pres(V, 'V')];
  H.assist.update();
  assert(H.state.log.some((l) => l.msg.includes('戰報：抵禦')), '協防方收到防守戰報');
  // 玩家突襲：攻擊方會遇到對方的協防隊
  const C = mk('C', 121.008);
  C.world.others = [pres(V, 'V'), ph];
  assert(C.assist.defendersOf('V').length === 1, '突襲時對方的友好協防隊員也會迎戰');
  let sent = null;
  C.territory.send = async (_to, type, data) => { if (type === 'attack') sent = data; return true; };
  const rep = C.territory.resolvePvp({ poiId: 'pvp:V#0', memberIds: [C.survivors.leader().id], endAt: Date.now(), travelEvents: [], cargo: 40 });
  assert(rep.events.some((e) => e.includes('協防隊員')) && sent?.helpers?.H, `突襲結算包含協防隊員並回報給對方（${rep.events.slice(-2).join(' / ')}）`);
  V.territory.handleEvents([{ from: 'C', fromName: 'C', type: 'attack', data: sent }]);
  assert(V.state.defenseLog[0].assists?.length > 0, `被突襲方的防守紀錄寫入協防（${JSON.stringify(V.state.defenseLog[0].assists)}）`);
  // v15.4：好友的防禦範圍涵蓋這裡時，NPC 掠奪與玩家突襲也會加上防禦設施的火力
  {
    const COVER = 777;
    const hc = { ...pres(H, 'H'), assist: null, cover: { r: 99999, dps: COVER, to: ['V'] } };
    const hn = { ...pres(H, 'H'), assist: null, cover: null };
    // NPC 掠奪：守城火力 = 自己的防禦 + 好友防禦設施
    const capDps = (gx, fn) => { let cap = null; const orig = gx.combat.wallAssault.bind(gx.combat); gx.combat.wallAssault = (a, w, dps) => { cap = dps; return orig(a, w, dps); }; fn(); gx.combat.wallAssault = orig; return cap; };
    // 自己的防禦火力在每次掠奪後可能因建築受損而改變：每次都扣掉當下自己的火力再比較
    const ownDps = () => V.siege.of(V.shelter.primary().id).defenseDps({ raw: true }) * (1 + V.research.bonus('raidDefensePct'));
    V.shelter.primary().wallHp = null;
    V.world.others = [hn];
    const o0 = ownDps();
    const d0 = capDps(V, () => V.npcs.resolveIncoming(n, n.trip, Date.now())) - o0;
    V.world.others = [hc];
    assert(V.assist.incoming().some((h) => h.kind === 'cover' && h.dps === COVER), '好友的防禦範圍涵蓋這裡（cover）');
    const o1 = ownDps();
    const d1 = capDps(V, () => V.npcs.resolveIncoming(n, n.trip, Date.now())) - o1;
    assert(Math.abs(d0) < 1 && Math.abs(d1 - COVER) < 1, `NPC 掠奪時加上好友防禦設施的火力（額外火力 ${Math.round(d0)} → ${Math.round(d1)}）`);
    assert(V.state.defenseLog[0].assists?.some((x) => x.name === 'H') || /協防|H/.test(V.state.defenseLog[0].note || ''), `防守紀錄寫入好友防禦設施協防（${JSON.stringify(V.state.defenseLog[0].assists)}）`);
    // 玩家突襲：攻擊方把對方好友的防禦設施火力算進守城
    C.world.others = [pres(V, 'V'), hn];
    const p0 = capDps(C, () => C.territory.resolvePvp({ poiId: 'pvp:V#0', memberIds: [C.survivors.leader().id], endAt: Date.now(), travelEvents: [], cargo: 40 }));
    C.world.others = [pres(V, 'V'), hc];
    let rp = null;
    const p1 = capDps(C, () => { rp = C.territory.resolvePvp({ poiId: 'pvp:V#0', memberIds: [C.survivors.leader().id], endAt: Date.now(), travelEvents: [], cargo: 40 }); });
    assert(p0 != null && Math.abs(p1 - p0 - COVER) < 1, `玩家突襲時加上對方好友防禦設施的火力（${Math.round(p0)} → ${Math.round(p1)}）`);
    assert(rp.events.some((e) => /好友的防禦設施協助守城/.test(e)), '突襲戰報顯示對方好友的防禦設施協助');
    // 沒有涵蓋到被攻打的人：不算
    C.world.others = [pres(V, 'V'), { ...hc, cover: { r: 99999, dps: COVER, to: ['X'] } }];
    const p2 = capDps(C, () => C.territory.resolvePvp({ poiId: 'pvp:V#0', memberIds: [C.survivors.leader().id], endAt: Date.now(), travelEvents: [], cargo: 40 }));
    assert(Math.abs(p2 - p0) < 1, '好友的防禦範圍沒涵蓋被攻打的人時不加火力');
  }
}

// ---- 59. v9：NPC 據點大幅增強 ----
{
  const { createSurvivor: cs } = await import('../src/core/GameState.js');
  let wins = 0;
  for (let t = 0; t < 8; t += 1) {
    const gn = Game.newGame({ playerName: 'N', classId: 'warrior', lat: 25, lon: 121 });
    gn.state.map.pois = fillPois([], 25, 121);
    gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
    gn.survivors.leader().level = 10;
    ['scout', 'medic', 'warrior'].forEach((c) => gn.state.survivors.push(cs(`x${c}`, c, 8, 'rare')));
    gn.state.survivors.forEach((m) => ['weapon', 'armor', 'helmet', 'legs', 'boots', 'gloves'].forEach((slot) => {
      const it = gn.equipment.generate({ level: m.level + 2, rarity: 'epic', slot });
      gn.equipment.addItem(it, 't');
      try { gn.equipment.equip(m.id, it.id); } catch { /* 部位不符 */ }
    }));
    const n = gn.npcs.spawnAt(gn.state.map.pois[5], 'x', Date.now(), true);
    n.level = 21;
    const rep = gn.npcs.resolveRaid({ poiId: n.id, memberIds: gn.state.survivors.map((m) => m.id), endAt: Date.now(), travelEvents: [], cargo: 200 });
    if (rep.success) wins += 1;
  }
  assert(wins <= 1, `Lv10＋三名 Lv8 打 Lv21 NPC 據點不再輕鬆獲勝（8 場勝 ${wins}）`);
}

// ---- 60. v9 存檔遷移：近戰武器移到近戰欄、彈藥藥品欄 ----
{
  const go = Game.newGame({ playerName: 'O', classId: 'warrior', lat: 25, lon: 121 });
  const kn = go.equipment.generate({ level: 3, model: 'knife', rarity: 'common' });
  go.equipment.addItem(kn, 't');
  const old = JSON.parse(JSON.stringify(go.state));
  old.version = 17;
  old.survivors[0].equipment = { ...old.survivors[0].equipment, weapon: kn.id };
  delete old.survivors[0].equipment.melee;
  delete old.survivors[0].loadout;
  old.inventory.items.find((i) => i.id === kn.id).slot = 'weapon';
  const m = SaveManager.migrate(old);
  assert(m.survivors[0].equipment.melee === kn.id && !m.survivors[0].equipment.weapon && m.survivors[0].loadout, 'v9 遷移：原本拿在武器欄的近戰武器移到近戰欄');
}

// ---- 61. v9 快速換裝 ----
{
  const gq2 = Game.newGame({ playerName: 'Q', classId: 'warrior', lat: 25, lon: 121 });
  gq2.state.map.pois = fillPois([], 25, 121);
  gq2.shelter.establish(gq2.state.map.pois.find((p) => gq2.shelter.canEstablish(p).ok));
  const lead = gq2.survivors.leader();
  const weak = gq2.equipment.generate({ level: 3, model: 'knife', rarity: 'poor' });
  const strong = gq2.equipment.generate({ level: 10, model: 'knife', rarity: 'epic' });
  const gun = gq2.equipment.generate({ level: 10, model: 'ak47', rarity: 'epic' });
  [weak, strong, gun].forEach((it) => gq2.equipment.addItem(it, 't'));
  gq2.equipment.equip(lead.id, weak.id);
  delete gq2.state.supplies.ammo556;
  lead.bag = {};
  const r = gq2.equipment.quickEquip(lead.id);
  assert(r.ok && lead.equipment.melee === strong.id && lead.equipment.weapon === gun.id, `快速換裝換上戰力最高的近戰與遠程武器（遠程武器沒有彈藥也換）（${r.msg}）`);
  assert(r.warn && gq2.survivors.supplyRules(lead).ammo === 'ammo556' && gq2.equipment.ammoWarn(gun, lead)?.level === 'none', '沒有彈藥：自動補給仍設為武器的彈藥，武器標示無彈藥');
  // 原本裝著別種彈藥：放回倉庫，改裝新武器的彈藥
  const pistol = gq2.equipment.generate({ level: 1, model: 'm9', rarity: 'poor' });
  gq2.state.supplies.ammo9 = 30;
  gq2.survivors.loadSlot(lead.id, 'ammo', 'ammo9', 20);
  assert(gq2.survivors.loadout(lead).ammo?.key === 'ammo9', '先裝著 9mm 子彈');
  gq2.state.supplies.ammo556 = 50;
  const r2 = gq2.equipment.quickEquip(lead.id);
  const lo = gq2.survivors.loadout(lead);
  assert(lead.equipment.weapon === gun.id && lo.ammo?.key === 'ammo556' && lo.ammo.qty === 50 && gq2.state.supplies.ammo9 === 30 && !gq2.equipment.ammoWarn(gun, lead), `快速換裝：彈藥欄改裝新武器的彈藥，原本的彈藥放回倉庫（${r2.msg}）`);
  // v15.7：卸下槍械：彈藥欄的子彈放回倉庫；倉庫滿了放進背包
  gq2.equipment.addItem(pistol, 't');
  const a0 = gq2.state.supplies.ammo556 || 0;
  const ru = gq2.equipment.unequip(lead.id, 'weapon');
  assert(ru.ok && !gq2.survivors.loadout(lead).ammo && (gq2.state.supplies.ammo556 || 0) === a0 + 50 && /放回倉庫/.test(ru.msg || ''), `卸下槍械：子彈直接放回倉庫（${ru.msg}）`);
  // 換槍（不同子彈）：舊子彈放回倉庫；倉庫放不下時放進背包
  gq2.equipment.equip(lead.id, gun.id);
  gq2.survivors.loadSlot(lead.id, 'ammo', 'ammo556', 40);
  const room0 = gq2.survivors.storeRoom;
  gq2.survivors.storeRoom = () => 10;
  lead.bag = {};
  const re = gq2.equipment.equip(lead.id, pistol.id);
  gq2.survivors.storeRoom = room0;
  assert(re.ok && gq2.survivors.loadout(lead).ammo?.key !== 'ammo556' && (lead.bag.ammo556 || 0) === 30 && /放進背包/.test(re.msg || ''), `換槍：倉庫滿了，放不下的子彈放進背包（${re.msg}）`);
  // 換上用同樣子彈的槍：子彈不動
  gq2.survivors.loadSlot(lead.id, 'ammo', 'ammo9', 10);
  const same = gq2.equipment.generate({ level: 2, model: 'm9', rarity: 'common' });
  gq2.equipment.addItem(same, 't');
  gq2.equipment.equip(lead.id, same.id);
  assert(gq2.survivors.loadout(lead).ammo?.key === 'ammo9', '換上用同樣子彈的槍：彈藥欄不動');
}

// ---- 62. v9 警戒模式 ----
{
  const ga2 = Game.newGame({ playerName: 'AL', classId: 'warrior', lat: 25, lon: 121 });
  ga2.state.map.pois = fillPois([], 25, 121);
  ga2.shelter.establish(ga2.state.map.pois.find((p) => ga2.shelter.canEstablish(p).ok));
  const lead = ga2.survivors.leader();
  ga2.survivors.setJob(lead.id, 'scavenge');
  ga2.shelter.setAlert(true);
  assert(lead.job === 'guard' && ga2.shelter.alert, '警戒時全員改為防禦駐守');
  ga2.shelter.setAlert(false);
  assert(lead.job === 'scavenge' && !ga2.shelter.alert, '解除警戒後恢復原本的工作');
  // 近戰防守屍潮會受傷
  setHour(ga2, 23);
  const sx = ga2.siege.of();
  lead.job = 'guard';
  sx.update(0.1);
  sx.spawn('walker');
  Object.assign(sx.zombies[0], { x: 0, y: 40, hp: 1e6, maxHp: 1e6 });
  const hp0 = ga2.survivors.hpOf(lead);
  for (let i = 0; i < 40; i += 1) sx.step(0.1);
  assert(ga2.survivors.hpOf(lead) < hp0 || lead.severe, '近戰防守屍潮時會被殭屍反擊受傷');
}

// ---- 63. v9 臨時小隊探索佇列 ----
{
  const gq3 = Game.newGame({ playerName: 'QQ', classId: 'scout', lat: 25, lon: 121 });
  gq3.state.map.pois = fillPois([], 25, 121);
  gq3.shelter.establish(gq3.state.map.pois.find((p) => gq3.shelter.canEstablish(p).ok));
  setHour(gq3, 10);
  const ex = gq3.exploration;
  const pois = gq3.state.map.pois.filter((p) => !gq3.shelter.baseAtPoi(p.id) && p.type === 'residential').slice(0, 5);
  gq3.survivors.leader().level = 40;
  // 這裡只測佇列：途中戰鬥一律獲勝（避免隨機戰敗提早結束探索）
  const simQ = gq3.combat.simulate.bind(gq3.combat);
  gq3.combat.simulate = (sv, _en, o) => simQ(sv, [], o);
  const st = ex.start(pois[0].id, [gq3.survivors.leader().id], 5);
  assert(st.ok && ex.squads().length === 1, '派出後成為臨時小隊');
  assert(ex.queueLimit() === 2, '探索佇列基本 2 個');
  assert(ex.enqueue(st.exp.id, pois[1].id).ok && ex.enqueue(st.exp.id, pois[2].id).ok && !ex.enqueue(st.exp.id, pois[3].id).ok, '佇列滿了不能再加入');
  const rollQ = gq3.rebirth.rollSearch.bind(gq3.rebirth);
  gq3.rebirth.rollSearch = () => 1; // 每一格搜索都找到特殊物品
  const [rep] = ex.update(st.exp.endAt + 1, { silent: true });
  gq3.rebirth.rollSearch = rollQ;
  assert(!rep || !rep.carried || rep.locks > 0, `連續探索前往下一站的報告也標示找到的特殊物品（${rep?.locks}）`);
  const next = gq3.state.expeditions[0];
  // 出發時的 endAt 含回程時間；連續探索搜完就直接前往下一站，第二站很近又很小時可能在這段時間內也搜完，已在前往第三站
  const onQueue = next && ((next.poiId === pois[1].id && next.queue.length === 1) || (next.poiId === pois[2].id && next.queue.length === 0));
  assert(rep && onQueue, `完成後自動前往佇列中的下一個地點（${rep?.events.slice(-1)}）`);
  // 這一站沒有拿到任何經驗（例如沒有戰鬥、搜索經驗為 0）時本來就不顯示
  assert(!rep || rep.xpBy?.length || !(rep.xp > 0), `連續探索前往下一站的報告也顯示經驗（經驗 ${rep?.xp}）`);
  const { labLevelFor: llf } = await import('../src/config/research.js');
  assert(llf('s_queue', 1) === 4 && llf('s_queue', 3) === 10, '佇列科技依研究中心等級解鎖（最後一級需要 Lv10）');
}

// ---- 64. v9 世界時間 ----
{
  const w1 = Game.newGame({ playerName: 'W1', classId: 'warrior', lat: 25, lon: 121 });
  const w2 = Game.newGame({ playerName: 'W2', classId: 'warrior', lat: 30, lon: 100 });
  w2.state.createdAt = Date.now() - 5 * DAY_REAL_MS;
  const tw = Date.now();
  assert(w1.time.hour(tw) === w2.time.hour(tw) && w1.time.dateText(tw) === w2.time.dateText(tw), '所有玩家共用同一個世界時間與日期');
  assert(w1.time.dateText(WORLD_EPOCH_MS) === '2050/1/1' && Math.abs(w1.time.hour(WORLD_EPOCH_MS) - 6) < 1e-6, '世界時間從 2050/1/1 06:00 起算');
  assert(w1.time.survivalDay() === 1 && w2.time.survivalDay() === 6, '生存天數從自己開局算起');
}

// ---- 65. v9.6 全服聊天（單一頻道、冷卻、過濾、封鎖、檢舉、伺服器） ----
{
  const { MemoryChat, cleanChat, CHAT_MAX_LEN, CHAT_KEEP } = await import('../src/multiplayer/Chat.js');
  const mkc = (name, id) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon: 121 });
    gx.state.map.pois = fillPois([], 25, 121);
    gx.world = { myId: id };
    return gx;
  };
  const ca = mkc('阿傑', 'a'.repeat(32));
  const cb = mkc('小雨', 'b'.repeat(32));
  const cc = mkc('Kevin', 'c'.repeat(32));
  assert(!ca.chat.online && ca.chat.blockReason() === '離線中，無法使用聊天', '沒有伺服器時聊天顯示離線');
  const room = new MemoryChat();
  [ca, cb, cc].forEach((x) => { x.chat.backend = room; });
  assert(ca.chat.blockReason() === '建立避難所後才能發言' && !(await ca.chat.send('嗨')).ok, '沒有避難所不能發言');
  [ca, cb, cc].forEach((x) => x.shelter.establish(x.state.map.pois.find((p) => x.shelter.canEstablish(p).ok)));
  assert((await ca.chat.send('  信義區有人要一起打嗎？  ')).ok, '建立避難所後可以發言');
  const slow = await ca.chat.send('再一則');
  assert(!slow.ok && /秒後再試/.test(slow.reason), '每 5 秒最多 1 則');
  ca.chat.lastSentAt = 0;
  const srv = await room.chatSend('a'.repeat(32), 't', '繞過前端');
  assert(srv.status === 'slow', '伺服器端也限制發言頻率');
  await cb.chat.poll();
  assert(cb.chat.messages.length === 1 && cb.chat.messages[0].text === '信義區有人要一起打嗎？' && cb.chat.messages[0].name === '阿傑', '其他玩家都看得到訊息（去除前後空白）');
  assert(cb.chat.unread() === 1 && ca.chat.unread() === 0, '別人的訊息算未讀，自己的不算');
  cb.chat.setOpen(true);
  assert(cb.chat.unread() === 0 && cb.state.chat.seenId === cb.chat.lastId, '打開聊天後標為已讀並記在存檔');
  cb.chat.setOpen(false);
  const mine = ca.chat.visible()[0];
  assert(mine.mine && !cb.chat.visible()[0].mine, '自己的訊息標示為自己的（靠右顯示）');
  // 過濾
  assert(cleanChat('加我 line: abc123 或打 0912-345-678') === '加我 line: *** 或打 ***', '遮蔽 LINE ID 與手機號碼');
  assert(cleanChat('看 https://evil.example/x 跟 www.abc.com 跟 foo.tw') === '看 *** 跟 *** 跟 ***', '遮蔽網址');
  assert(cleanChat('我出 500 木材換 3000 金錢') === '我出 500 木材換 3000 金錢', '一般數字不會被誤判為電話');
  assert(cleanChat('幹你娘 fuck') === '＊＊＊ ＊＊＊＊', '過濾髒話');
  assert([...cleanChat('長'.repeat(300))].length === CHAT_MAX_LEN, `每則最多 ${CHAT_MAX_LEN} 字`);
  assert(cleanChat('a\n\n\tb​ c') === 'a b c', '去除換行、控制字元與零寬字元');
  // 封鎖：只對自己有效
  await cc.chat.poll();
  assert(cc.chat.block('a'.repeat(32), '阿傑') && cc.chat.visible().length === 0 && cc.chat.unread() === 0, '封鎖後看不到他的訊息也不算未讀');
  assert(cb.chat.visible().length === 1, '封鎖只對自己有效');
  assert(!cc.chat.block('c'.repeat(32), 'me'), '不能封鎖自己');
  const saved = SaveManager.migrate(JSON.parse(JSON.stringify(cc.state)));
  assert(saved.chat.blocked.length === 1, '封鎖名單存在存檔中');
  assert(cc.chat.unblock('a'.repeat(32)) && cc.chat.visible().length === 1, '可以解除封鎖');
  // 檢舉：3 人檢舉後自動隱藏；同一人只算一次；不能檢舉自己
  const dd = mkc('D', 'd'.repeat(32));
  dd.chat.backend = room;
  dd.shelter.establish(dd.state.map.pois.find((p) => dd.shelter.canEstablish(p).ok));
  await dd.chat.poll();
  const msgId = ca.chat.messages[0].id;
  assert(!(await ca.chat.report(msgId)).ok, '不能檢舉自己的訊息');
  await cb.chat.report(msgId);
  await cb.chat.report(msgId);
  await cc.chat.report(msgId);
  await dd.chat.poll();
  assert(dd.chat.messages.length === 1, '同一人重複檢舉只算一次（2 人檢舉還不會隱藏）');
  await dd.chat.report(msgId);
  await cb.chat.poll();
  assert(cb.chat.messages.length === 0, '被 3 位玩家檢舉的訊息自動對所有人隱藏');
  // 只保留最近 200 則
  for (let i = 0; i < CHAT_KEEP + 20; i += 1) {
    room.list.push({ id: room.nextId, from: 'x', name: 'x', civ: 0, text: `#${i}`, at: Date.now() - 60000, reports: 0 });
    room.nextId += 1;
  }
  await cb.chat.poll();
  assert(cb.chat.messages.length === CHAT_KEEP && cb.chat.messages[CHAT_KEEP - 1].text === `#${CHAT_KEEP + 19}`, '只保留最近 200 則');
  // 舊存檔遷移
  const old = JSON.parse(JSON.stringify(ca.state));
  delete old.chat;
  old.version = 19;
  assert(SaveManager.migrate(old).chat?.blocked?.length === 0, '舊存檔遷移後有空的封鎖名單');

  // 自架伺服器：驗證身分、冷卻、長度、檢舉與保存
  const { WorldStore } = await import('../server/WorldStore.js');
  const fsm = await import('node:fs');
  const pathm = await import('node:path');
  const os = await import('node:os');
  const cdir = fsm.mkdtempSync(pathm.join(os.tmpdir(), 'jdqs-chat-'));
  const wsc = new WorldStore(cdir);
  const pid = 'e'.repeat(32);
  const ptk = 'f'.repeat(64);
  wsc.players.set(pid, { id: pid, tokenHash: ptk, name: '伺服器玩家', civ: 42, bases: [], trips: [], updatedAt: Date.now() });
  wsc.players.set('9'.repeat(32), { id: '9'.repeat(32), tokenHash: '8'.repeat(64), name: 'X', civ: 1, bases: [], trips: [], updatedAt: Date.now() });
  assert(wsc.chatSend(pid, '0'.repeat(64), 'hi').status === 'forbidden', '伺服器驗證發言者身分');
  assert(wsc.chatSend(pid, ptk, '   ').status === 'invalid' && wsc.chatSend(pid, ptk, 'x'.repeat(121)).status === 'invalid', '伺服器拒絕空白與超過 120 字的訊息');
  const r1 = wsc.chatSend(pid, ptk, '大家好');
  assert(r1.status === 'ok' && r1.msg.name === '伺服器玩家' && r1.msg.civ === 42, '伺服器以公開資料的名字與文明值發言');
  assert(wsc.chatSend(pid, ptk, '再一則').status === 'slow', '伺服器限制每 5 秒 1 則');
  assert(wsc.chatList(0).messages.length === 1 && wsc.chatList(r1.msg.id).messages.length === 0, '伺服器只回傳新的訊息');
  wsc.chatReport(pid, ptk, r1.msg.id);
  assert(wsc.chatData().list[0].reports === 0, '伺服器不接受檢舉自己');
  wsc.chatReport('9'.repeat(32), '8'.repeat(64), r1.msg.id);
  wsc.chatReport('9'.repeat(32), '8'.repeat(64), r1.msg.id);
  assert(wsc.chatData().list[0].reports === 1, '伺服器同一人檢舉只算一次');
  clearTimeout(wsc.chatTimer);
  fsm.rmSync(cdir, { recursive: true, force: true });
}

// ---- 66. v9.7 物資數量依風險調降 ----
{
  const { riskAmountMul } = await import('../src/systems/LootStock.js');
  assert(riskAmountMul(0) === 0.45 && riskAmountMul(8) === 0.9 && riskAmountMul(20) === 0.9 && riskAmountMul(-1) === 0.45, '風險倍率介於 0.45～0.9');
  assert(riskAmountMul(2) < riskAmountMul(4) && riskAmountMul(4) < riskAmountMul(6), '風險越高保留越多物資');
}

// ---- 67. v9.8.1 臨時小隊指定載具 ----
{
  const gv2 = Game.newGame({ playerName: 'VV', classId: 'scout', lat: 25, lon: 121 });
  gv2.state.map.pois = fillPois([], 25, 121);
  gv2.shelter.establish(gv2.state.map.pois.find((p) => gv2.shelter.canEstablish(p).ok));
  setHour(gv2, 10);
  const ex = gv2.exploration;
  const vs = gv2.vehicles;
  const pois = gv2.state.map.pois.filter((p) => !gv2.shelter.baseAtPoi(p.id) && p.type === 'residential').slice(0, 3);
  gv2.survivors.leader().level = 40;
  const simV = gv2.combat.simulate.bind(gv2.combat);
  gv2.combat.simulate = (sv, _en, o) => simV(sv, [], o);
  gv2.state.resources.fuel = 9999;
  // 背包裝滿時隊伍會隨機提早回家、提早去下一站（下一站可能在檢查前就跑完而偶爾失敗）：測試用把運載量調大
  gv2.vehicles.personCarry = () => 99999;
  const types = Object.keys(VEHICLES_CFG);
  const car1 = vs.create(types[0]); vs.add(car1);
  const car2 = vs.create(types[1]); vs.add(car2);
  const st = ex.start(pois[0].id, [gv2.survivors.leader().id], 5);
  assert(st.ok, '派出一人小隊');
  const two = ex.assignVehicles(st.exp.id, [car1.id, car2.id], { dry: true });
  assert(!two.ok && /駕駛/.test(two.reason), '小隊 1 人不能指定 2 台載具（依小隊人數判定）');
  assert(ex.assignVehicles(st.exp.id, [car1.id], { dry: true }).ok && vs.isAvailable(car1), '試算不會佔用載具');
  assert(ex.enqueue(st.exp.id, pois[1].id).ok && ex.assignVehicles(st.exp.id, [car1.id]).ok, '小隊 1 人可以指定 1 台載具');
  assert(car1.status === 'reserved' && !vs.isAvailable(car1), '指定後其他人不能選用');
  assert(!vs.scrap(car1.id).ok, '指定的載具不能拆解');
  assert(!ex.assignVehicles(st.exp.id, [car2.id]).ok, '指定後不能變更');
  const other = ex.start(pois[2].id, [], 5, false, Date.now(), { vehicleIds: [car1.id] });
  assert(!other.ok, '其他隊伍不能使用已指定的載具');
  ex.update(st.exp.endAt + 1, { silent: true });
  const next = gv2.state.expeditions[0];
  assert(next && next.poiId === pois[1].id && (next.vehicleIds || []).includes(car1.id) && car1.status === 'out', '回到避難所後下一次出門自動帶上指定的載具');
  assert(!(next.nextVehicleIds || []).length, '生效後清除指定');
  assert(next.id !== st.exp.id && ex.squadNow(st.exp.id, st.exp.memberIds) === next && ex.assignVehicles(ex.squadNow(st.exp.id, st.exp.memberIds).id, [], { dry: true }).ok, '小隊前往下一站換了隊伍編號：開著的視窗仍能找回同一支小隊（指定載具、加入佇列不會失敗）');
  ex.update(next.endAt + 1, { silent: true });
  assert(!gv2.state.expeditions.length && car1.status === 'idle', '小隊結束後載具回到車庫');
  // 小隊沒有再出門：指定的載具歸還
  const st2 = ex.start(pois[2].id, [gv2.survivors.leader().id], 5);
  assert(st2.ok && ex.assignVehicles(st2.exp.id, [car2.id]).ok && car2.status === 'reserved', '再次指定');
  ex.update(st2.exp.endAt + 1, { silent: true });
  assert(car2.status === 'idle', '小隊沒有再出門時，指定的載具歸還車庫');
  // 存檔中殘留的指定（小隊已不存在）會歸還
  const d2 = JSON.parse(JSON.stringify(gv2.state));
  d2.vehicles[0].status = 'reserved'; d2.vehicles[0].reservedFor = 'gone';
  assert(SaveManager.migrate(d2).vehicles[0].status === 'idle', '讀檔時歸還失效的指定');
}

// ---- 68. 刪除進度時解除好友 ----
{
  const ga5 = Game.newGame({ playerName: 'A5', classId: 'warrior', lat: 25, lon: 121 });
  const sent = [];
  ga5.world = {
    provider: { worldSend: async (from, _t, to, type) => { sent.push([to, type]); } },
    identity: () => ({ id: 'me', token: 't' }),
  };
  ga5.state.relations.players = { f1: { status: 'friend', name: '好友1' }, h1: { status: 'hostile', name: '敵人' } };
  ga5.state.relations.requestsOut = { r1: { name: '待回覆' } };
  await ga5.territory.leaveAll();
  assert(sent.length === 2 && sent.every(([, t]) => t === 'friendRemove') && sent.some(([to]) => to === 'f1') && sent.some(([to]) => to === 'r1'), '刪除進度時通知所有好友與送出過請求的玩家解除關係');
  const gb5 = Game.newGame({ playerName: 'B5', classId: 'warrior', lat: 25, lon: 121 });
  gb5.state.relations.requestsIn = { me: { name: 'A5' } };
  gb5.territory.handleEvents([{ from: 'me', fromName: 'A5', type: 'friendRemove' }]);
  assert(!gb5.state.relations.requestsIn.me, '對方刪除進度後，收到的友好請求也一併移除');
  // 漏收通知：以對方的開局時間判斷是否已重新開始
  gb5.state.relations.players = { me: { status: 'friend', name: 'A5' } };
  gb5.territory.checkEpochs([{ id: 'me', name: 'A5', epoch: 1000 }]);
  assert(gb5.territory.relation('me') === 'friend' && gb5.state.relations.players.me.epoch === 1000, '第一次看到對方時記下開局時間');
  gb5.territory.checkEpochs([{ id: 'me', name: 'A5', epoch: 1000 }]);
  assert(gb5.territory.relation('me') === 'friend', '同一個角色維持好友');
  gb5.territory.checkEpochs([{ id: 'me', name: 'A5 新', epoch: 2000 }]);
  assert(gb5.territory.relation('me') !== 'friend', '對方重新開始（開局時間不同）時自動解除好友');
}

// ---- 69. 瞭望塔也抵禦 NPC 與玩家 ----
{
  const gw5 = Game.newGame({ playerName: 'W5', classId: 'warrior', lat: 25, lon: 121 });
  gw5.state.map.pois = fillPois([], 25, 121);
  gw5.shelter.establish(gw5.state.map.pois.find((p) => gw5.shelter.canEstablish(p).ok));
  const b5 = gw5.shelter.primary();
  b5.defenses[0] = { slot: 0, type: 'watchPost', level: 3, garrisonId: null };
  gw5.survivors.leader().job = 'scavenge';
  const sg = gw5.siege.of(b5.id);
  const none = sg.defenseDps();
  gw5.shelter.garrison(b5, 0, 'leader');
  // 設定駐守但工作不是防禦駐守、也沒有警戒：待命，不上塔、也不會被改工作
  assert(gw5.survivors.leader().job === 'scavenge' && !gw5.shelter.onTower('leader') && sg.defenseDps() === none && gw5.shelter.towerStatus(b5, b5.defenses[0]).state === 'standby', '瞭望塔設定駐守後不強制改工作；工作不是防禦駐守時待命、不射擊');
  gw5.shelter.setAlert(true);
  assert(gw5.shelter.onTower('leader') && sg.defenseDps() > none, '切換警戒：瞭望塔人員自動上塔');
  gw5.shelter.setAlert(false);
  assert(!gw5.shelter.onTower('leader'), '解除警戒且工作不是防禦駐守：離開瞭望塔');
  gw5.survivors.leader().job = 'guard';
  assert(sg.defenseDps() > none, '瞭望塔駐守人員計入守城火力（NPC 掠奪與玩家突襲破牆前都會射擊）');
  assert(gw5.territory.garrison(b5).count === 1 && gw5.npcs.defenders(b5).some((x) => x.id === 'leader'), '瞭望塔駐守人員算在警戒範圍駐守人數，破牆後也會迎戰 NPC');
  assert(gw5.world == null && gw5.npcs.baseDefense(b5) > 0, 'NPC 判斷防禦強度時計入瞭望塔');
  // 被驅逐：自動清除瞭望塔設定
  const { createSurvivor: mk69 } = await import('../src/core/GameState.js');
  const ext = mk69('外人', 'scout', 3, 'common');
  gw5.state.survivors.push(ext);
  gw5.shelter.garrison(b5, 0, ext.id);
  assert(b5.defenses[0].garrisonId === ext.id, '換人設定瞭望塔');
  gw5.survivors.dismiss(ext.id);
  assert(!b5.defenses[0].garrisonId, '被驅逐的人自動清除瞭望塔設定');
}

// ---- 70. v9.9 倖存者能力素質 ----
{
  const { QUALITY_KEYS, qualityMul, rollQuality } = await import('../src/config/survivors.js');
  const gq5 = Game.newGame({ playerName: 'Q5', classId: 'warrior', lat: 25, lon: 121 });
  const cand = gq5.survivors.makeCandidate(5);
  assert(QUALITY_KEYS.every((k) => Number.isInteger(cand.quality[k]) && cand.quality[k] >= 0 && cand.quality[k] <= 100), '新的倖存者每項能力都有 0～100% 素質');
  assert(gq5.survivors.qualityOf(gq5.survivors.leader(), 'atk') === 100 && gq5.survivors.avgQuality(gq5.survivors.leader()) === 100, '首領素質一律 100%');
  assert(Math.abs(qualityMul('atk', 0) - 0.88) < 1e-9 && qualityMul('atk', 50) === 1 && Math.abs(qualityMul('atk', 100) - 1.12) < 1e-9 && Math.abs(qualityMul('atkSpeed', 100) - 1.1) < 1e-9, '素質倍率 0% ×0.88、50% ×1、100% ×1.12（攻速 ×0.9～×1.1）');
  cand.quality = Object.fromEntries(QUALITY_KEYS.map((k) => [k, 0]));
  const lo = gq5.survivors.stats(cand);
  cand.quality = Object.fromEntries(QUALITY_KEYS.map((k) => [k, 100]));
  const hi = gq5.survivors.stats(cand);
  assert(hi.atk > lo.atk && hi.hp > lo.hp && hi.crit > lo.crit && hi.dodge > lo.dodge && hi.atkSpeed > lo.atkSpeed, '素質越高能力越好');
  assert(gq5.survivors.growthPerLevel(cand, 'hp') > 0, '每級成長也套用素質');
  const rolls = Array.from({ length: 4000 }, (_, i) => rollQuality(() => (i + 0.5) / 4000));
  assert(rolls.filter((q) => q >= 90).length < rolls.filter((q) => q <= 10).length, '越接近 100% 越少見');
  const old = JSON.parse(JSON.stringify(gq5.state));
  old.version = 20;
  old.survivors.push({ ...JSON.parse(JSON.stringify(cand)), id: 'sv_old', quality: undefined });
  const m1 = SaveManager.migrate(JSON.parse(JSON.stringify(old)));
  const m2 = SaveManager.migrate(JSON.parse(JSON.stringify(old)));
  const s1 = m1.survivors.find((x) => x.id === 'sv_old');
  assert(s1.quality && JSON.stringify(s1.quality) === JSON.stringify(m2.survivors.find((x) => x.id === 'sv_old').quality), '舊倖存者遷移時重新給素質（同一位每次相同）');
  assert(!m1.survivors.find((x) => x.isLeader).quality, '首領不需要素質資料');
}

// ---- 71. v9.9 指定載具鎖定 ----
{
  const gv3 = Game.newGame({ playerName: 'V3', classId: 'scout', lat: 25, lon: 121 });
  gv3.state.map.pois = fillPois([], 25, 121);
  gv3.shelter.establish(gv3.state.map.pois.find((p) => gv3.shelter.canEstablish(p).ok));
  setHour(gv3, 10);
  const simV3 = gv3.combat.simulate.bind(gv3.combat);
  gv3.combat.simulate = (sv, _en, o) => simV3(sv, [], o);
  gv3.state.resources.fuel = 9999;
  const vs3 = gv3.vehicles;
  const c3 = vs3.create(Object.keys(VEHICLES_CFG)[0], 0.5); vs3.add(c3);
  const pois3 = gv3.state.map.pois.filter((p) => !gv3.shelter.baseAtPoi(p.id) && p.type === 'residential').slice(0, 2);
  gv3.survivors.leader().level = 40;
  const e3 = gv3.exploration.start(pois3[0].id, ['leader'], 5);
  gv3.exploration.enqueue(e3.exp.id, pois3[1].id);
  gv3.exploration.assignVehicles(e3.exp.id, [c3.id]);
  assert(!vs3.repair(c3.id).ok, '指定給臨時小隊的載具不能維修');
  c3.durability = 0;
  gv3.exploration.update(e3.exp.endAt + 1, { silent: true });
  // 佇列的下一站可能因負重或已被搜空而沒有出發：只檢查載具沒有跟著出門、已解除鎖定
  assert(!gv3.state.expeditions.some((x) => (x.vehicleIds || []).includes(c3.id)) && c3.status === 'idle', '損壞的指定載具回程後自動解除鎖定，不會跟著出門');
}

// ---- 72. v9.10 設施等級依據點規模設上限 ----
{
  const { BASE_SIZES: BS } = await import('../src/config/civilization.js');
  const { baseSizeOf: bso } = await import('../src/config/civilization.js');
  assert(BS.small.facMax === 8 && BS.medium.facMax === 11 && BS.large.facMax === 13 && BS.huge.facMax === 15, '設施上限：小型 Lv8、中型 Lv11、大型 Lv13、巨型 Lv15');
  const gc6 = Game.newGame({ playerName: 'C6', classId: 'warrior', lat: 25, lon: 121 });
  gc6.state.map.pois = fillPois([], 25, 121);
  const big = gc6.state.map.pois.find((p) => bso(p) === 'large') || gc6.state.map.pois.find((p) => bso(p) === 'medium');
  const small = gc6.state.map.pois.find((p) => bso(p) === 'small');
  gc6.shelter.establish(big);
  const hb = gc6.shelter.primary();
  hb.facilities.farm.level = gc6.shelter.facilityCap(hb);
  Object.keys(gc6.state.resources).forEach((k) => { gc6.state.resources[k] = 1e7; });
  // v14：所有避難所的設施都能升到最高等級；搬到小地點也不會降級
  assert(gc6.shelter.facilityCap(hb) === 15, '避難所設施一律可升到 Lv15（v14）');
  hb.facilities.farm.level = 12;
  hb.facilities.workbench.level = 5;
  gc6.shelter.abandon(hb.id);
  const pv = gc6.shelter.relocationCapPreview(small);
  assert(!pv.changes.length, '搬到小地點不會降級設施（v14）');
  const nb6 = gc6.shelter.establish(small).base;
  assert(nb6.facilities.farm.level === 12 && nb6.defenses.length === 11, `搬到小地點：設施等級保留、防禦欄位一律 11 格（${nb6.facilities.farm.level}/${nb6.defenses.length}）`);
  // 舊存檔：超過上限的設施降級並退還
  const od = JSON.parse(JSON.stringify(gc6.state));
  od.version = 21;
  od.bases[0].facilities.farm.level = 12;
  od.bases[0].size = 'small'; // 舊版的小型據點
  const supBefore = JSON.stringify(od.supplies);
  const md = SaveManager.migrate(od);
  assert(md.bases[0].facilities.farm.level === 8 && JSON.stringify(md.supplies) !== supBefore, '舊存檔超過上限的設施降到上限並退還材料');
}

// ---- 73. 建築內遭遇依實際搜索時間判定日夜 ----
{
  const gp = Game.newGame({ playerName: 'P7', classId: 'warrior', lat: 25, lon: 121 });
  gp.state.map.pois = fillPois([], 25, 121);
  gp.shelter.establish(gp.state.map.pois.find((p) => gp.shelter.canEstablish(p).ok));
  const poi7 = gp.state.map.pois.find((p) => !gp.shelter.baseAtPoi(p.id) && p.type === 'residential');
  // 找一個白天的時間點與 6 小時後（夜晚）的時間點
  let tDay = Date.now();
  for (let i = 0; i < 200 && gp.time.phase(tDay).zombies; i += 1) tDay += 600000;
  let tNight = tDay;
  for (let i = 0; i < 400 && !gp.time.phase(tNight).zombies; i += 1) tNight += 600000;
  const st7 = gp.exploration.start(poi7.id, ['leader'], 5, false, tDay);
  const ctx7 = gp.exploration.exploreContext(st7.exp);
  const d7 = gp.exploration.atPhase(ctx7, tDay);
  const n7 = gp.exploration.atPhase(ctx7, tNight);
  assert(!d7.phase.zombies && n7.phase.zombies && n7.level >= d7.level && n7.zoneMul === gp.zombies.encounterMul(poi7.lat, poi7.lon), '出發時是白天，搜索時已入夜：依搜索當下判定為夜晚');
  assert(Math.abs(d7.lootMul / ctx7.lootBase - d7.phase.lootMul) < 1e-9, '物資倍率依搜索當下的時段');
}

// ---- 74. v9.11 平衡：防禦減傷、高危險區建築殭屍、彈藥製作與售價 ----
{
  const { COMBAT_TUNING, defReduce, BUILDING_ZONE } = await import('../src/config/enemies.js');
  const { AMMO_RECIPES: AR, SUPPLIES: SP } = await import('../src/config/supplies.js');
  assert(COMBAT_TUNING.defFactor === 0.5 && Math.abs(defReduce(302) - 100 / 251) < 1e-9, '防禦減傷：攻擊 × 100 ÷（100 + 防禦 × 0.5）');
  assert(BUILDING_ZONE.extraLevel[3] === 28 && BUILDING_ZONE.statMul[2] === 3.2 && BUILDING_ZONE.statMul[3] === 2.15 && !BUILDING_ZONE.extraLevel[0] && !BUILDING_ZONE.statMul[-1], '只有警戒區以上的建築殭屍加強');
  const gz9 = Game.newGame({ playerName: 'Z9', classId: 'warrior', lat: 25, lon: 121 });
  const ex9 = gz9.exploration;
  const m0 = ex9.encounterMul({ phase: { zombies: false }, zone: { danger: 0 } });
  const m3 = ex9.encounterMul({ phase: { zombies: false }, zone: { danger: 3 } });
  assert(Math.abs(m3.hp / m0.hp - 2.15) < 1e-9 && Math.abs(m3.atk / m0.atk - 2.15) < 1e-9, '致死區建築殭屍生命、攻擊 ×2.15');
  const bullets = Object.entries(AR).filter(([k]) => k !== 'arrow');
  assert(bullets.every(([, r]) => r.bench === 3 && r.gun === 1), '所有子彈只需要「槍械製造」Lv1 與工作台 Lv3');
  const bm = gz9.blackMarket;
  const prices = Object.keys(AR).map((k) => bm.supplyPrice(k));
  assert(Math.max(...prices) <= 6 && Math.min(...prices) >= 4, `彈藥售價不再依階級大幅提高（${prices.join('/')}）`);
  assert(bm.supplyPrice('ammo308') < 85 && SP.ammo308.cat === 'ammo', '.308 狙擊彈不再是高價');
}

// ---- 76. 屍潮平衡：前期加強、駐守倍率；天亮結算獎勵與突破懲罰 ----
{
  const { SIEGE_SCALING: SS, SIEGE_REWARD: SR, SIEGE_PENALTY: SPN } = await import('../src/config/civilization.js');
  const { SUPPLIES: SP } = await import('../src/config/supplies.js');
  const { xpToNext: xpn } = await import('../src/config/survivors.js');
  const { BOSSES } = await import('../src/config/enemies.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gs = Game.newGame({ playerName: 'S76', classId: 'warrior', lat: 25, lon: 121 });
  gs.state.map.pois = fillPois([], 25, 121);
  gs.shelter.establish(gs.state.map.pois.find((p) => !gs.shelter.baseAtPoi(p.id)));
  const b = gs.shelter.primary();
  const s = gs.siege.of(b.id);
  // 前期固定加強：文明 150（超過基準 130）時加滿
  gs.civilization.value = () => 150;
  const hp150 = gs.civilization.siegeHpMul();
  assert(Math.abs(hp150 - (1 + 130 * SS.hpPerCiv + SS.hpEarly)) < 1e-9, `文明 150 屍潮生命倍率含前期加強（${hp150.toFixed(3)}）`);
  gs.civilization.value = () => 566;
  assert(Math.abs(gs.civilization.siegeHpMul() - (1 + (530 + 16 * SS.softRate) * SS.hpPerCiv + SS.hpEarly)) < 0.01, '文明 566 屍潮生命倍率（超過 550 的部分只算一半）');
  // 駐守倍率只作用在屍潮；NPC／玩家攻打用原始火力
  const sv = gs.survivors.leader();
  sv.job = 'guard';
  const dSiege = s.defenseDps();
  const dRaw = s.defenseDps({ raw: true });
  assert(s.guardMul() === s.guardMul(true) * SS.guardDmgMul && dSiege > dRaw, `屍潮中駐守人員傷害 ×${SS.guardDmgMul}（${dSiege} > 原始 ${dRaw}）`);
  b.defenses[0] = { slot: 0, type: 'machineGun', level: 3, garrisonId: null };
  sv.job = 'farm';
  assert(Math.abs(s.defenseDps() / s.defenseDps({ raw: true }) - SS.towerDmgMul) < 0.02, '屍潮中防禦設施傷害 ×0.7');
  // Boss 生命、攻擊 ×0.5
  s.spawn('walker');
  s.spawn(Object.keys(BOSSES)[0], true);
  const bz = s.zombies[s.zombies.length - 1];
  const be = gs.combat.createEnemy(bz.enemyId, s.zombieLevel() + 3);
  assert(Math.abs(bz.maxHp / Math.round(be.maxHp * gs.civilization.siegeHpMul() * SS.bossMul * (SS.zombieMul?.hp || 1)) - 1) < 0.01, '屍潮 Boss 生命另乘 0.5');
  s.zombies = [];
  // 天亮結算：城牆 90% → 優秀 ×1.5
  sv.job = 'guard';
  s.startNight();
  s.wave = 4; s.nightKills = 50;
  s.markDefenders(); // 波次來襲時記錄參與防守的人
  b.wallHp = gs.shelter.wallMax(b) * 0.9;
  const coins0 = gs.state.player.coins;
  sv.level = Math.max(sv.level, 10); // v19.7：經驗 1%，Lv1 只有 0.4 點會被捨去
  const xp0 = sv.xp; const lv0 = sv.level;
  s.endNight();
  const ok = gs.state.defenseLog[0];
  assert(ok.success && ok.siege?.grade === 'excellent' && ok.siege.coins === Math.round(50 * SR.coinsPerKill * 1.5), `天亮守住：評價優秀，金幣 擊殺×2×1.5（${ok.siege?.coins}）`);
  assert(gs.state.player.coins - coins0 >= ok.siege.coins, '天亮結算的金幣已入帳');
  const nParts = Object.entries(ok.siege.items).filter(([k]) => SP[k].cat === 'part').reduce((a, [, v]) => a + v, 0);
  const nAmmo = Object.entries(ok.siege.items).filter(([k]) => SP[k].cat === 'ammo').reduce((a, [, v]) => a + v, 0);
  assert(nParts === Math.round(4 * SR.partsPerWave * 1.5) && nAmmo === Math.round(4 * SR.ammoPerWave * 1.5), `物資箱：零件 ${nParts}、彈藥 ${nAmmo}`);
  assert(ok.siege.xp.length === 1 && ok.siege.xp[0].xp === Math.round(xpn(lv0) * SR.guardXpPct) && (sv.level > lv0 || sv.xp > xp0), '整晚駐守的人獲得升級所需 1% 經驗');
  // v10.16：天亮後才補結算、駐守的人已經出門探索：仍然拿到駐守經驗
  s.startNight(); s.wave = 3; s.nightKills = 30;
  s.markDefenders();
  sv.status = 'exploring';
  s.endNight();
  assert(gs.state.defenseLog[0].siege.xp.some((x) => x.name === sv.name), '結算時駐守的人已出門探索：參與防守的人仍有駐守經驗');
  sv.status = 'idle';
  // 城牆 30% → 普通 ×1.0
  s.startNight(); s.wave = 2; s.nightKills = 10;
  b.wallHp = gs.shelter.wallMax(b) * 0.3;
  s.endNight();
  assert(gs.state.defenseLog[0].siege.grade === 'normal' && gs.state.defenseLog[0].siege.coins === 20, '城牆剩 30%：評價普通 ×1.0');
  // 中途才開始駐守的人沒有駐守經驗
  s.base.nightDefenders = null;
  s.startNight(); s.wave = 1; s.nightKills = 1;
  s.markDefenders();
  const late = createSurvivor('晚到', 'scout', 5, 'common');
  gs.state.survivors.push(late);
  late.job = 'guard';
  s.endNight();
  assert(!gs.state.defenseLog[0].siege.xp.some((x) => x.name === '晚到'), '屍潮都打完才開始駐守的人不給駐守經驗');
  // v10.16：中途才開始駐守，但殭屍還在場上（有參與迎戰）：給駐守經驗
  s.base.nightDefenders = null;
  s.startNight(); s.wave = 1; s.nightKills = 5;
  s.markDefenders();
  const mid = createSurvivor('中途', 'scout', 5, 'common');
  gs.state.survivors.push(mid);
  mid.job = 'guard';
  s.zombies.push({ x: 0, y: 0, hp: 1, maxHp: 1 });
  s.markAt = -10; s.clock = 0;
  s.markDefenders();
  s.zombies.length = 0;
  s.endNight();
  assert(gs.state.defenseLog[0].siege.xp.some((x) => x.name === '中途'), '中途開始駐守、殭屍還在場上：給駐守經驗');
  mid.job = 'scavenge';
  // 警戒中全部倖存者都防守：來襲時都在防守的人都有經驗（不是只有遊戲開啟時在駐守的人）
  const others = [createSurvivor('甲', 'scout', 5, 'common'), createSurvivor('乙', 'medic', 5, 'common')];
  others.forEach((x) => { x.job = 'scavenge'; gs.state.survivors.push(x); });
  s.base.nightDefenders = null;
  s.startNight(); s.wave = 2; s.nightKills = 20;
  gs.shelter.setAlert(true);
  s.markDefenders();
  s.endNight();
  const names = gs.state.defenseLog[0].siege.xp.map((x) => x.name);
  gs.shelter.setAlert(false);
  assert(['甲', '乙', '晚到'].every((n) => names.includes(n)), `警戒中全員防守：參與的人都有駐守經驗（${names.join('、')}）`);
  // 瞭望塔上的人也有駐守經驗
  b.defenses[0] = { slot: 0, type: 'watchPost', level: 2, garrisonId: null };
  gs.shelter.garrison(b, 0, others[0].id);
  others[0].job = 'guard';
  s.base.nightDefenders = null;
  s.startNight(); s.wave = 1; s.nightKills = 5;
  s.markDefenders();
  s.endNight();
  assert(gs.state.defenseLog[0].siege.xp.some((x) => x.name === '甲'), '瞭望塔上的人也有駐守經驗');
  // Boss 戰利品：必得 8 個高階零件
  s.startNight();
  gs.state.supplies = {}; // 倉庫有空間
  s.bossLoot({ enemyId: Object.keys(BOSSES)[0] });
  const bossParts = Object.values(s.nightBoss.items).reduce((a, v) => a + v, 0);
  assert(bossParts === SR.boss.parts && Object.keys(s.nightBoss.items).every((k) => SP[k].tier >= 3), `擊殺 Boss 必得 ${SR.boss.parts} 個高階零件`);
  // 突破：撐到最後一波損失較少，並記錄材料與傷勢
  Object.keys(gs.state.resources).forEach((k) => { gs.state.resources[k] = 1000; });
  gs.state.supplies = { ...(gs.state.supplies || {}), nail: 200, screw: 200, linen: 200, bolt: 200, ironPlate: 200, gear: 200 };
  const cellar = b.facilities.cellar?.level || 0;
  if (b.facilities.cellar) b.facilities.cellar.level = 0;
  s.startNight();
  const max = s.maxWaves();
  s.wave = max;
  let matLost = 0;
  let tries = 0;
  s.breach();
  const late1 = gs.state.defenseLog[0];
  const expect = Math.round((SPN.lossMax - SPN.lossSpan * ((max - 1) / max)) * 100);
  assert(!late1.success && late1.siege.lossPct === expect && late1.siege.wave === max, `最後一波才被突破：資源損失 ${late1.siege.lossPct}%（預期 ${expect}%）`);
  assert(Array.isArray(late1.siege.injuries) && late1.siege.injuries.length >= 1, '突破時記錄駐守人員傷勢');
  matLost += Object.keys(late1.siege.materials).length;
  // 材料損失有機率：多試幾次一定會發生，且只扣零件與布料、每種最多 15%
  while (!matLost && tries < 20) {
    tries += 1;
    gs.state.survivors.forEach((x) => { x.severe = false; x.hp = null; });
    s.startNight(); s.wave = 1; s.breach();
    matLost += Object.keys(gs.state.defenseLog[0].siege.materials).length;
  }
  const mats = gs.state.defenseLog[0].siege.materials;
  assert(matLost > 0 && Object.entries(mats).every(([k, v]) => ['part', 'fabric'].includes(SP[k].cat) && v <= Math.ceil(200 * SPN.materialMax)), '突破時有機率損失少量零件、布料');
  if (b.facilities.cellar) b.facilities.cellar.level = cellar;
  // 紀錄與結算視窗顯示獎勵與損失
  const { siegeDetailHtml } = await import('../src/ui/SiegeResult.js');
  const okHtml = siegeDetailHtml(ok);
  const failHtml = siegeDetailHtml(late1);
  assert(okHtml.includes('防守物資箱') && okHtml.includes('駐守經驗') && siegeDetailHtml(ok, true).includes('評價'), '紀錄顯示守住的獎勵');
  assert(failHtml.includes('資源損失') && failHtml.includes('駐守人員傷勢') && siegeDetailHtml(late1, true).includes('資源 −'), '紀錄顯示被突破的損失');
  gs.state.survivors.forEach((x) => { x.severe = false; });
}

// ---- 77. 據點防守戰倒下的人只有部分重傷 ----
{
  const { HOME_DEFENSE_DOWN: HD } = await import('../src/config/enemies.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gh = Game.newGame({ playerName: 'H77', classId: 'warrior', lat: 25, lon: 121 });
  const svs = Array.from({ length: 40 }, (_, i) => createSurvivor(`h${i}`, 'warrior', 5, 'common'));
  gh.state.survivors.push(...svs);
  const result = { team: svs.map((sv) => ({ id: sv.id, down: true, hp: 0 })), kills: [], bossKills: 0, eliteKills: 0, xp: 0, coins: 0, parts: 0, victory: false };
  gh.combat.applyOutcome(svs, result, Date.now(), { homeDefense: true });
  const sev = svs.filter((sv) => sv.severe).length;
  const ok = svs.filter((sv) => !sv.severe);
  assert(sev > 0 && sev < 30 && ok.every((sv) => Math.abs(gh.survivors.hpOf(sv) - gh.survivors.maxHp(sv) * HD.hpPct) < 1), `據點防守戰倒下的人約 30% 重傷，其餘剩 20% 生命（重傷 ${sev}/40）`);
  const svs2 = Array.from({ length: 5 }, (_, i) => createSurvivor(`e${i}`, 'warrior', 5, 'common'));
  gh.combat.applyOutcome(svs2, { ...result, team: svs2.map((sv) => ({ id: sv.id, down: true, hp: 0 })) }, Date.now());
  assert(svs2.every((sv) => sv.severe), '其他戰鬥倒下的人仍然重傷');
  // 玩家突襲：對方回報擊倒的駐守人數，隨機挑在家駐守的人套用同樣規則
  gh.state.map.pois = fillPois([], 25, 121);
  gh.shelter.establish(gh.state.map.pois.find((p) => !gh.shelter.baseAtPoi(p.id)));
  const hb = gh.shelter.primary();
  const guards = Array.from({ length: 30 }, (_, i) => createSurvivor(`g${i}`, 'warrior', 5, 'common'));
  gh.state.survivors.forEach((sv) => { sv.job = 'farm'; });
  guards.forEach((sv) => { sv.job = 'guard'; });
  gh.state.survivors.push(...guards);
  const inj = gh.territory.applyRaidDowns(hb, 20);
  const hit = guards.filter((sv) => sv.severe || gh.survivors.hpOf(sv) < gh.survivors.maxHp(sv));
  assert(hit.length === 20 && inj.length === guards.filter((sv) => sv.severe).length && inj.length > 0 && inj.length < 20, `玩家突襲擊倒 20 名駐守：全部受傷，其中 ${inj.length} 人重傷`);
  assert(gh.territory.applyRaidDowns(hb, 'x').length === 0 && gh.territory.applyRaidDowns(hb, -3).length === 0, '突襲事件的擊倒人數不合法時不處理');
}

// ---- 78. 後期 NPC 人數增加 ----
{
  const g78 = Game.newGame({ playerName: 'N78', classId: 'warrior', lat: 25, lon: 121 });
  const fc = (lv) => g78.npcs.fullCount({ level: lv, wounded: 0 });
  assert(fc(20) === 8 && fc(27) === 8 && fc(28) === 9 && fc(33) === 11 && fc(40) === 15, `Lv28 起每 2 級多 1 人（Lv27 ${fc(27)}、Lv28 ${fc(28)}、Lv33 ${fc(33)}、Lv40 ${fc(40)}）`);
}

// ---- 79. NPC：擊退掠奪隊的獎勵、只出現在可視範圍、隔天中午刷新 ----
{
  const { NPC_CONFIG: NC } = await import('../src/config/npcs.js');
  const { POI_SCAN_RADIUS: PSR } = await import('../src/config/constants.js');
  const g79 = Game.newGame({ playerName: 'N79', classId: 'warrior', lat: 25, lon: 121 });
  g79.state.map.pois = fillPois([], 25, 121);
  g79.shelter.establish(g79.state.map.pois.find((p) => g79.shelter.canEstablish(p).ok));
  const b79 = g79.shelter.primary();
  await npcFill(g79);
  {
    const n0 = g79.npcs.list[0];
    const t0 = Date.now();
    g79.npcs.destroy(n0, t0);
    await npcFill(g79);
    assert(g79.npcs.list.length === 2 && !g79.npcs.get(n0.id), '消滅後地圖上剩 2 個 NPC 據點，24 小時內不會重新出現');
    await npcFill(g79, t0 + 24 * 3600000 + 1000);
    const re79 = g79.npcs.list.find((n) => n.sid === n0.sid);
    assert(g79.npcs.list.length === 3 && re79 && re79.dc === 1 && haversine(re79.lat, re79.lon, n0.lat, n0.lon) > 1, '24 小時後同一個名額在別處重新出現');
  }
  {
    const { inWorld } = await import('../src/config/world.js');
    assert(g79.npcs.list.length > 0 && g79.npcs.list.every((n) => inWorld(n.lat, n.lon)), `v13：NPC 據點只出現在固定地圖範圍內（${g79.npcs.list.length} 個）`);
    void b79; void PSR;
  }
  // 擊退掠奪隊：賞金、裝備、經驗
  const all = Array.from({ length: 6 }, () => g79.combat.createEnemy('raider', 20));
  all.push(g79.combat.createEnemy('raiderChief', 20));
  const L = g79.survivors.leader();
  L.level = Math.max(L.level, 10);
  const xp0 = L.xp; const lv0 = L.level; const c0 = g79.state.player.coins;
  const R = NC.raidReward;
  let drops = 0; let chiefDrops = 0;
  for (let i = 0; i < 200; i += 1) {
    const rw = g79.npcs.raidReward({ name: '測試', level: 20, lat: b79.lat, lon: b79.lon }, all, { alive: [] }, { kills: [] }, i === 0 ? [L] : [], new Set());
    drops += rw.gear.length;
    chiefDrops += rw.gear.filter((x) => x.chief).length;
    if (i === 0) assert(rw.coins === Math.round(7 * 20 * R.bounty) && g79.state.player.coins - c0 === rw.coins && rw.downed === 7, `賞金 = 擊倒人數 × NPC 等級 × 0.5（${rw.coins}）`);
    if (i === 0) assert(rw.xp.length === 1 && (L.level > lv0 || L.xp > xp0), '參與防守的人獲得經驗');
  }
  const expect = 200 * (R.chiefGear + 6 * R.raiderGear);
  assert(drops > expect * 0.6 && drops < expect * 1.4 && chiefDrops > 200 * R.chiefGear * 0.6, `遺落裝備：首領 30%、每名掠奪者 5%（200 次共 ${drops} 件，預期約 ${expect}）`);
  const none = g79.npcs.raidReward({ name: '測試', level: 20, lat: b79.lat, lon: b79.lon }, all, { alive: [...all] }, null, [], new Set());
  assert(none.coins === 0 && none.gear.length === 0, '沒有擊倒掠奪者就沒有賞金與裝備');
  const { raidRewardHtml } = await import('../src/ui/SiegeResult.js');
  const fake = { reward: { npc: '測試', level: 20, raiders: 7, downed: 7, coins: 70, gear: [{ name: '步槍', rarity: 'epic', chief: true, kept: true }], xp: [{ name: 'A', level: 5, xp: 10 }], hurt: [] } };
  assert(raidRewardHtml(fake).includes('賞金') && raidRewardHtml(fake, 'summary').includes('裝備 ×1') && raidRewardHtml(fake, 'detail').includes('防守經驗'), '結算視窗與紀錄顯示擊退掠奪隊的獎勵');
}

// ---- 80. 研究佇列 ----
{
  const { SUPPLIES } = await import('../src/config/supplies.js');
  const gq = Game.newGame({ playerName: 'Q80', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  const bq = gq.shelter.primary();
  const rs = gq.research;
  // 這裡測試單一研究位的佇列規則（研究中心 Lv10 的第二研究位另見第 131 節）
  rs.parallel = () => 1;
  bq.facilities.researchCenter.level = 4;
  assert(rs.slots() === 1, '研究中心 Lv4：1 格');
  bq.facilities.researchCenter.level = 10;
  assert(rs.slots() === 3 && rs.slots(5) === 2 && rs.slots(15) === 4, '每 5 級多 1 格（Lv5 2 格、Lv10 3 格、Lv15 4 格）');
  // 材料充足
  Object.keys(gq.state.resources).forEach((k) => { gq.state.resources[k] = 1e6; });
  gq.resources.storageCap = () => 1e9;
  gq.state.supplies = Object.fromEntries(Object.keys(SUPPLIES).map((k) => [k, 5000]));
  gq.equipment.supplyRoom = () => 1e6;
  const free = ['w_atk', 'w_crit', 'w_melee', 'w_pistol'].filter((id) => RESEARCH[id] && !RESEARCH[id].requires.length);
  const a1 = free[0]; const a2 = free[1];
  assert(rs.start(a1).ok && gq.state.research.active?.id === a1, '開始研究第 1 項');
  const before = JSON.stringify(gq.state.supplies);
  const r2 = rs.start(a2);
  assert(r2.ok && rs.queue.length === 1 && rs.queue[0].id === a2 && JSON.stringify(gq.state.supplies) !== before, '已有研究時加入佇列，並在加入時扣除材料');
  const r3 = rs.start(a1);
  assert(r3.ok && rs.queue[1].id === a1 && rs.queue[1].level === 2, '同一項科技可以排下一級（Lv2）');
  assert(!rs.start(a2).ok, '佇列已滿（3/3）時不能再加入');
  // 調整順序：Lv2 不能排到自己的 Lv1 前面（Lv1 正在研究，所以可以往前）
  assert(rs.move(1, -1).ok && rs.queue[0].id === a1, '排隊項目可以往前');
  assert(rs.move(0, 1).ok && rs.queue[0].id === a2, '排隊項目可以往後');
  // 取消排隊中的項目：全額退還
  const supBefore = { ...gq.state.supplies };
  const cost2 = rs.queue[0].cost;
  const c = rs.cancelQueued(0);
  assert(c.ok && rs.queue.length === 1 && Object.entries(cost2).every(([k, v]) => !SUPPLIES[k] || gq.state.supplies[k] === (supBefore[k] || 0) + v), '取消排隊中的項目全額退還');
  rs.start(a2);
  // 依序完成：上一項完成後自動開始下一項（離線一次跑完）
  const t1 = gq.state.research.active.endAt;
  const total = rs.queue.reduce((s2, q) => s2 + rs.researchTime(q.id, q.level) * 1000, 0);
  rs.update(t1 + total + 1000);
  assert(rs.level(a1) === 2 && rs.level(a2) === 1 && !gq.state.research.active && rs.queue.length === 0, `離線期間佇列依序全部完成（${a1} Lv${rs.level(a1)}、${a2} Lv${rs.level(a2)}）`);
  // 取消研究中的項目：依賴它的排隊項目（同一科技下一級）一併取消、全額退還
  rs.start(a1); rs.start(a1); rs.start(a2);
  assert(rs.queue.length === 2 && rs.queue[0].id === a1, '排入同一科技的 Lv3、Lv4');
  rs.cancel();
  assert(gq.state.research.active?.id === a2 && rs.queue.length === 0, '取消研究中的 Lv3：Lv4 一併取消，下一項自動開始');
  // 研究中心降級：超出格數的排隊項目取消並退還
  rs.start(a1); rs.start(a1);
  assert(rs.queue.length === 2, '佇列 3/3');
  bq.facilities.researchCenter.level = 4;
  rs.update(Date.now());
  assert(rs.queue.length === 0 && gq.state.research.active, '研究中心降到 Lv4（1 格）：排隊項目取消並退還');
  // 搬遷：研究中與排隊中的研究都取消
  bq.facilities.researchCenter.level = 10;
  rs.start(a1);
  assert(rs.queue.length === 1, '再排一項');
  gq.state.expeditions = [];
  gq.shelter.abandon(bq.id);
  assert(!gq.state.research.active && rs.queue.length === 0, '搬遷時取消研究中與排隊中的研究');
}

// ---- 81. 連續探索：背包有空間就直接前往下一個地點；戰鬥後自動補滿藥品欄 ----
{
  const { CHAIN_RETURN_LOAD } = await import('../src/systems/ExplorationSystem.js');
  const { SUPPLIES } = await import('../src/config/supplies.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gc = Game.newGame({ playerName: 'C81', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  setHour(gc, 10);
  const ex = gc.exploration;
  const home = gc.shelter.primary();
  const near = gc.state.map.pois.filter((p) => !gc.shelter.baseAtPoi(p.id) && !p.npc && haversine(p.lat, p.lon, home.lat, home.lon) < 700).slice(0, 3);
  const L = gc.survivors.leader();
  // 這裡測試路線與物資，不讓建築內的戰鬥造成重傷
  L.level = 60;
  gc.survivors.becomeSevere = () => {};
  // 建築內遭遇的勝負是隨機的，這裡固定勝利（戰敗撤退另有測試）
  const sim81 = gc.combat.simulate.bind(gc.combat);
  gc.combat.simulate = (...a) => ({ ...sim81(...a), victory: true });
  const r1 = ex.start(near[0].id, [L.id], 1, false, Date.now());
  assert(r1.ok, '派出探索');
  const e1 = r1.exp;
  e1.cargo = 1e6; // 運載量足夠：測試直接前往下一站（第一站找到的物資多寡是隨機的）
  ex.enqueue(e1.id, near[1].id);
  // 背包幾乎沒東西：搜索完直接前往下一個地點（不回家）
  const searchEnd = e1.startAt + e1.travelMs + e1.searchMs;
  const woodBefore = gc.state.resources.wood;
  ex.update(searchEnd + 1);
  const e2 = ex.list.find((e) => e.poiId === near[1].id);
  assert(e2 && !ex.list.includes(e1), '探索完第一個地點後直接前往佇列中的下一個地點');
  assert(Math.abs(e2.from.lat - near[0].lat) < 1e-9 && e2.backPath && e2.backMs > 0 && e2.endAt === e2.startAt + e2.travelMs + e2.searchMs + e2.backMs, '從上一個地點出發，回程直接回避難所');
  assert(gc.state.resources.wood === woodBefore, '途中取得的物資先背著，還沒入庫');
  const tr = e2.trail || [];
  assert(tr.length >= 2 && Math.abs(tr[0].lat - home.lat) < 1e-6 && Math.abs(tr[tr.length - 1].lat - near[0].lat) < 1e-6 && (e2.stops || []).includes(near[0].id), `地圖顯示：記下已走過的路線（避難所→第一站）與搜索過的地點（${tr.length} 點，起點差 ${tr[0]?.lat - home.lat}，終點差 ${tr[tr.length - 1]?.lat - near[0].lat}，停留 ${(e2.stops || []).length}）`);
  const rep1 = gc.state.reports[0];
  assert(rep1?.carried && rep1.events.some((t) => t.includes('直接前往')), '探索報告寫出背包還有空間、直接前往下一個地點');
  // 回到避難所：背著的物資一起入庫
  const carriedNow = { ...(e2.carried?.gained || {}) };
  // 前一站撿到、背在身上的裝備：回家後入庫一次，最後一站的報告不重複列在收穫裡
  const helm99 = gc.equipment.generate({ level: 5, type: 'helmet' });
  e2.carried = e2.carried || { gained: {}, items: [], blueprints: [], vehicles: [] };
  e2.carried.items.push(helm99);
  e2.carried.gained.wood = (e2.carried.gained.wood || 0) + 7777; // 前幾站背著的物資（容易辨識的數量）
  const wood99 = gc.state.resources.wood;
  ex.update(e2.endAt + 1);
  const rep99 = gc.state.reports[0];
  assert(gc.equipment.items.filter((i) => i.id === helm99.id).length === 1 && !rep99.items.some((i) => i.id === helm99.id) && rep99.events.some((t) => t.includes(helm99.name)), '前幾站背回的裝備入庫一次，最後一站報告不重複列出（事件中說明）');
  assert(!ex.list.includes(e2) && Object.keys(carriedNow).every((k) => !['food', 'wood', 'fuel'].includes(k) || gc.state.resources[k] >= woodBefore * 0 ), '最後一站回到避難所');
  assert(gc.state.reports[0].events.some((t) => t.includes('前幾站背回的物資一起入庫')), '回到避難所時背著的物資入庫');
  assert((rep99.resources?.wood || 0) < 7777 && gc.state.resources.wood > wood99, `最後一站報告只列這一站的收穫，前幾站背回的物資照樣入庫（報告木材 ${rep99.resources?.wood || 0}）`);

  // 負重達 90%：回家卸貨（探索途中可能受傷，先治好）
  const heal = () => { L.severe = false; L.hp = null; L.status = 'idle'; };
  heal();
  const r3 = ex.start(near[0].id, [L.id], 1, false, Date.now());
  const e3 = r3.exp;
  ex.enqueue(e3.id, near[2].id);
  e3.carried = { gained: { wood: Math.ceil(e3.cargo * CHAIN_RETURN_LOAD) + 1 }, items: [], blueprints: [], vehicles: [] };
  ex.update(e3.startAt + e3.travelMs + e3.searchMs + 1);
  // 背包一開始就很重時，搜索途中可能已經停止回家（甚至已經到家）；重點是沒有前往下一站
  // 只看這支隊伍（e3）：其他先前留下的隊伍可能剛好前往同一個地點
  assert(!(ex.list.includes(e3) && e3.poiId === near[2].id) && (!ex.list.includes(e3) || e3.travelEvents.some((t) => t.includes('返回避難所卸貨')) || e3.cp?.stopped), `負重達 90% 時返回避難所（不前往下一站）（${ex.list.map((e) => `${e === e3 ? 'e3' : 'x'}:${e.poiId === near[2].id ? 'n2' : e.poiId === near[0].id ? 'n0' : '?'}:${e.recalled ? 'R' : ''}${e.defeated ? 'D' : ''}:${(e.travelEvents || []).slice(-2).join('|')}`).join(' ; ')}）`);
  if (ex.list.includes(e3)) ex.update(e3.endAt + 1);
  // 關閉開關：每個地點探索完都先回家
  heal();
  const r4 = ex.start(near[0].id, [L.id], 1, false, Date.now());
  const e4 = r4.exp;
  ex.enqueue(e4.id, near[1].id);
  assert(ex.toggleChain(e4.id).ok && e4.chain === false, '可以關閉連續探索');
  ex.update(e4.startAt + e4.travelMs + e4.searchMs + 1);
  assert(ex.list.includes(e4), '關閉時探索完照常回家');
  ex.update(e4.endAt + 1);
  // 戰鬥後補滿藥品欄：從缺最多的隊員開始，先用自己的背包，再用隊友的
  const med = Object.keys(SUPPLIES).find((k) => SUPPLIES[k].cat === 'med' && SUPPLIES[k].heal > 0);
  const a = createSurvivor('甲', 'warrior', 5, 'common');
  const b = createSurvivor('乙', 'medic', 5, 'common');
  gc.state.survivors.push(a, b);
  [a, b].forEach((sv) => { gc.survivors.supplyRules(sv).med = med; });
  gc.survivors.loadout(a).med = { key: med, qty: 2 };
  gc.survivors.loadout(b).med = { key: med, qty: 7 };
  a.bag = {}; b.bag = { [med]: 5 };
  const notes = gc.survivors.refillMeds([b, a]);
  const maxMed = gc.survivors.loadout(a).med.qty;
  assert(notes[0]?.startsWith('甲') && gc.survivors.loadout(a).med.qty === 7 && !b.bag[med] && gc.survivors.loadout(b).med.qty === 7, `缺最多的隊員先補，從隊友背包拿相同藥品（${notes.join('；')}）`);
  void maxMed;
}

// ---- 82. 存檔保留研究佇列；情報網改為 3 級 ----
{
  const { SaveManager } = await import('../src/core/SaveManager.js');
  const gs = Game.newGame({ playerName: 'S82', classId: 'warrior', lat: 25, lon: 121 });
  gs.state.research.active = { id: 'w_atk', level: 1, startAt: Date.now(), endAt: Date.now() + 60000, cost: {} };
  gs.state.research.queue = [{ id: 'w_crit', level: 1, cost: { wood: 10 } }];
  gs.state.research.fresh = { w_atk: { level: 1, at: Date.now() } };
  const loaded = SaveManager.migrate(JSON.parse(JSON.stringify(gs.state)));
  assert(loaded.research.queue.length === 1 && loaded.research.queue[0].id === 'w_crit' && loaded.research.fresh?.w_atk, '讀取存檔時保留研究佇列與剛完成標示');
  assert(RESEARCH.r_board.maxLevel === 3 && RESEARCH.r_board.labReq.join() === '5,10,15', '情報網最多 3 級，需要研究中心 Lv5／10／15');
  const old = JSON.parse(JSON.stringify(gs.state));
  old.version = 22;
  old.research.levels.r_board = 12;
  const mig = SaveManager.migrate(old);
  assert(mig.research.levels.r_board === 2, `舊存檔情報網 Lv12 換算為 Lv2（效果不變：${mig.research.levels.r_board}）`);
}

// ---- 83. 快速拆解：一次拆解多件倉庫裝備 ----
{
  const gd = Game.newGame({ playerName: 'D83', classId: 'warrior', lat: 25, lon: 121 });
  const eq = gd.equipment;
  const made = Array.from({ length: 4 }, (_, i) => { const it = eq.generate({ level: 5, rarity: i === 3 ? 'rare' : 'poor' }); it.loc = 'store'; gd.state.inventory.items.push(it); return it; });
  made[2].locked = true;
  const prev = eq.dismantlePreview(made.map((i) => i.id));
  const expect = {};
  [made[0], made[1], made[3]].forEach((it) => Object.entries(eq.dismantleValue(it)).forEach(([k, v]) => { expect[k] = (expect[k] || 0) + v; }));
  assert(JSON.stringify(Object.keys(prev).sort()) === JSON.stringify(Object.keys(expect).sort()) && Object.entries(expect).every(([k, v]) => prev[k] === v), '快速拆解的預計回收＝各件單獨拆解的合計（上鎖的不算）');
  const r = eq.dismantleMany(made.map((i) => i.id));
  assert(r.ok && r.n === 3 && eq.getItem(made[2].id) && !eq.getItem(made[0].id) && !eq.getItem(made[3].id), '一次拆解多件，上鎖的保留');
  assert(!eq.dismantleMany([made[2].id]).ok, '只選到上鎖的裝備時不能拆解');
  // v19.4：快速拆解改用品級下拉（預設一般以下，會記住），只挑倉庫裡未上鎖的裝備
  const { InventoryPanel } = await import('../src/ui/panels/InventoryPanel.js');
  const ip = new InventoryPanel({ game: gd });
  ['poor', 'common', 'uncommon', 'epic'].forEach((r, i) => { const it = eq.generate({ level: 5, rarity: r }); it.loc = 'store'; gd.state.inventory.items.push(it); });
  const lockC = eq.generate({ level: 5, rarity: 'common' }); lockC.loc = 'store'; lockC.locked = true; gd.state.inventory.items.push(lockC);
  const rs = () => ip.qdTargets().map((i) => i.rarity).sort().join(',');
  assert(ip.qdMax() === 'common' && rs() === 'common,poor', `快速拆解預設「一般以下」，上鎖的不算（${rs()}）`);
  gd.state.settings.qdMax = 'uncommon';
  assert(rs() === 'common,poor,uncommon' && ip.qdToolHtml().includes('優良以下'), '選擇的品級會記住，拆解該品級以下的裝備');
  // v19.28：在避難所的倖存者背包一起拆；外出、穿戴中、上鎖的不拆
  gd.genMap();
  gd.shelter.establish(gd.state.map.pois.find((p) => gd.shelter.canEstablish(p).ok));
  const ld = gd.survivors.leader();
  const inBag = (o) => { const it = eq.generate({ level: 5, rarity: 'poor' }); it.loc = ld.id; Object.assign(it, o); gd.state.inventory.items.push(it); return it; };
  const b1 = inBag({});
  const b2 = inBag({ locked: true });
  const has = (it) => ip.qdTargets().some((x) => x.id === it.id);
  assert(has(b1) && !has(b2), '快速拆解包含在避難所的倖存者背包，上鎖的不算');
  ld.status = 'exploring';
  assert(!has(b1) && !eq.dismantleMany([b1.id]).ok, '外出倖存者背包裡的裝備不會拆解');
  ld.status = 'idle';
  assert(eq.dismantleMany([b1.id, b2.id]).n === 1 && !eq.getItem(b1.id) && eq.getItem(b2.id), '背包裡的裝備可以一起拆解');
}

// ---- 84. 召回需要回程時間（連續探索在同一地點再搜索時也一樣）----
{
  const gr = Game.newGame({ playerName: 'R84', classId: 'warrior', lat: 25, lon: 121 });
  gr.state.map.pois = fillPois([], 25, 121);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  setHour(gr, 10);
  const ex = gr.exploration;
  const home = gr.shelter.primary();
  const poi = gr.state.map.pois.filter((p) => !gr.shelter.baseAtPoi(p.id) && !p.npc && haversine(p.lat, p.lon, home.lat, home.lon) > 300)[0];
  const L = gr.survivors.leader();
  // 這裡只測回程時間，不讓建築內的戰鬥影響隊員狀態
  gr.survivors.becomeSevere = () => {};
  const sim84 = gr.combat.simulate.bind(gr.combat);
  gr.combat.simulate = (...a) => ({ ...sim84(...a), victory: true });
  const t0 = Date.now();
  // 一般探索：搜索途中召回
  const r = ex.start(poi.id, [L.id], 1, false, t0);
  const e = r.exp;
  // 抵達後 1 秒召回：一定還在搜索中（搜索到一半時可能已因背包滿了提早回家）
  const mid = e.startAt + e.travelMs + 1000;
  assert(ex.recall(e.id, mid).ok && e.endAt - mid > 0 && Math.abs((e.endAt - mid) - e.travelMs) < 5, `搜索途中召回：需要走回避難所（回程 ${Math.round((e.endAt - mid) / 1000)} 秒）`);
  ex.list.splice(ex.list.indexOf(e), 1); L.status = 'idle'; L.hp = gr.survivors.maxHp(L);
  // 連續探索在同一地點再搜索：這一段去程距離為 0
  const r2 = ex.start(poi.id, [L.id], 1, false, t0, { from: { lat: poi.lat, lon: poi.lon } });
  const e2 = r2.exp;
  assert(r2.ok && e2.distanceM < 5 && e2.backMs > 0, '同一地點再搜索：去程為 0、回程直接回避難所');
  const mid2 = e2.startAt + e2.travelMs + 1000;
  const back2 = e2.backMs;
  // 重點是「不會瞬間回家」：回程至少要回程時間的一半（執行速度、日夜交界會讓時間略有差異）
  assert(ex.recall(e2.id, mid2).ok && e2.endAt - mid2 >= Math.min(back2 * 0.5, 5000), `同一地點再搜索時召回：仍需要回程時間（${Math.round((e2.endAt - mid2) / 1000)} 秒，不會瞬間回家）`);
  ex.update(mid2 + Math.min(1000, Math.max(1, (e2.endAt - mid2) / 2)));
  assert(ex.list.includes(e2), '召回後隊伍還在回程中');
}

// ---- 85. 快速佇列、穿脫裝維持生命百分比、快速脫裝、倖存者排序 ----
{
  const gq = Game.newGame({ playerName: 'Q85', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  setHour(gq, 10);
  const ex = gq.exploration;
  assert(!ex.quickQueueOn(), '快速佇列預設關閉');
  ex.setQuickQueue(true);
  const loaded = SaveManager.migrate(JSON.parse(JSON.stringify(gq.state)));
  assert(loaded.settings.quickQueue === true, '快速佇列開關會存檔');
  const home = gq.shelter.primary();
  const poi = gq.state.map.pois.find((p) => !gq.shelter.baseAtPoi(p.id) && !p.npc && haversine(p.lat, p.lon, home.lat, home.lon) < 800);
  const L = gq.survivors.leader();
  const r = ex.start(poi.id, [L.id], 1, false, Date.now());
  const qf = ex.quickFill(r.exp.id);
  const zones = gq.territory.zones().filter((z) => z.relation !== 'friend');
  assert(qf.ok && r.exp.queue.length === Math.min(ex.queueLimit(), qf.added.length) && qf.added.length > 0, `快速佇列：自動加入附近地點（${qf.added.length}/${ex.queueLimit()}）`);
  assert(qf.added.every((p) => ex.hasStock(p) && !zones.some((z) => haversine(p.lat, p.lon, z.lat, z.lon) <= z.r)) && new Set(r.exp.queue).size === r.exp.queue.length && !r.exp.queue.includes(poi.id), '快速佇列：只加入有物資、不在警戒範圍、不重複的地點');
  assert(ex.quickFill(r.exp.id).added.length === 0 || r.exp.queue.length <= ex.queueLimit(), '快速佇列不超過上限');
  {
    // v15.10：其他玩家或 NPC 正在探索的地點，快速佇列不選
    const busy = qf.added[0];
    const v0 = gq.poiShare.view.bind(gq.poiShare);
    gq.poiShare.view = (p, at) => (p?.id === busy.id ? { ...v0(p, at), occ: [{ n: '玩家「X」', p: 'X', rel: 'other', a: Date.now() - 1000, l: Date.now() + 600000 }] } : v0(p, at));
    r.exp.queue = [];
    const qf2 = ex.quickFill(r.exp.id);
    assert(qf2.added.length > 0 && !qf2.added.some((p) => p.id === busy.id), '快速佇列：其他人正在探索的地點不選');
    gq.poiShare.view = (p, at) => (p?.id === busy.id ? { ...v0(p, at), occ: [{ n: '我', p: 'me', rel: 'me', a: Date.now() - 1000, l: Date.now() + 600000 }] } : v0(p, at));
    assert(ex.othersThere(busy) === false, '自己的隊伍不算其他人');
    gq.poiShare.view = v0;
  }
  const { zoneAt: zoneAt85 } = await import('../src/config/zones.js');
  assert(qf.added.every((p) => zoneAt85(p.lat, p.lon).id === zoneAt85(poi.lat, poi.lon).id), '快速佇列只加入與選定建築同一個區域的建築（不跨區）');
  ex.list.length = 0; L.status = 'idle';
  // 穿脫裝備：維持生命百分比
  const eq = gq.equipment;
  const armor = eq.generate({ level: 5, rarity: 'rare', type: 'armor' });
  armor.loc = 'store'; gq.state.inventory.items.push(armor);
  const sv = gq.survivors;
  Object.keys(L.equipment).forEach((k) => { L.equipment[k] = null; });
  const max0 = sv.maxHp(L);
  sv.setHp(L, max0 * 0.8);
  assert(eq.equip(L.id, armor.id).ok && max0 !== sv.maxHp(L), '穿上裝備（生命上限改變）');
  const max1 = sv.maxHp(L);
  assert(Math.abs(sv.hpOf(L) / max1 - 0.8) < 0.01, `穿上裝備後維持 80% 生命（${Math.round(sv.hpOf(L))}/${max1}）`);
  assert(eq.unequip(L.id, armor.slot).ok && Math.abs(sv.hpOf(L) / sv.maxHp(L) - 0.8) < 0.01, '脫下裝備後仍是 80%，不會變滿血');
  L.hp = null;
  eq.equip(L.id, armor.id);
  assert(L.hp == null, '滿血的人穿上裝備仍是滿血');
  // 快速脫裝
  sv.setHp(L, sv.maxHp(L) * 0.5);
  const u = eq.unequipAll(L.id);
  assert(u.ok && u.n >= 1 && !Object.values(L.equipment).some(Boolean) && Math.abs(sv.hpOf(L) / sv.maxHp(L) - 0.5) < 0.01, '快速脫裝：卸下全部裝備且維持生命百分比');
  assert(!eq.unequipAll(L.id).ok, '身上沒有裝備時不能快速脫裝');
  // 倖存者排序
  const { createSurvivor: mk85 } = await import('../src/core/GameState.js');
  const a = mk85('A85', 'scout', 3, 'common'); const b = mk85('B85', 'scout', 3, 'common');
  gq.state.survivors.push(a, b);
  const ids = () => gq.state.survivors.map((x) => x.id);
  assert(sv.move(b.id, L.id).ok && ids()[0] === b.id, '拖移排序：移到最前面');
  assert(sv.move(b.id, a.id, true).ok && ids().indexOf(b.id) === ids().indexOf(a.id) + 1, '拖移排序：移到指定隊員後面');
  const order = ids();
  const reloaded = SaveManager.migrate(JSON.parse(JSON.stringify(gq.state)));
  assert(JSON.stringify(reloaded.survivors.map((x) => x.id)) === JSON.stringify(order), '拖移後的順序會存檔，讀檔後維持');
}

// ---- 86. 分享報告到聊天室：摘要不超過 120 字、可辨識成卡片、每份只分享一次 ----
{
  const { shareReportText, shareDefenseText, parseShare, isShared, markShared } = await import('../src/multiplayer/ReportShare.js');
  const { CHAT_MAX_LEN, cleanChat } = await import('../src/multiplayer/Chat.js');
  const gs = Game.newGame({ playerName: 'S86', classId: 'warrior', lat: 25, lon: 121 });
  const rep = {
    id: 'rp_x', poiName: '倒塌的工廠 12號', success: true, zone: 'alert', kills: 6,
    resources: { screw: 12, wood: 80, painkiller: 3, nail: 40, bolt: 9, gear: 4 }, items: [{ rarity: 'rare', name: '戰術背心' }, { rarity: 'poor', name: '拖鞋' }, { rarity: 'legendary', name: '黃金步槍' }],
  };
  const t1 = shareReportText(rep, '運氣不錯！這次收穫很多真的很開心哈哈哈哈哈');
  const p1 = parseShare(t1);
  assert([...t1].length <= CHAT_MAX_LEN && cleanChat(t1) === t1, `探索報告分享文字不超過 ${CHAT_MAX_LEN} 字、不會被聊天過濾改掉（${[...t1].length} 字）`);
  assert(p1 && p1.cls === 'explore' && p1.title.includes('倒塌的工廠') && p1.lines.some((l) => l.includes('擊殺6')) && p1.note.length <= 20 && t1.includes('黃金步槍'), '分享文字可辨識成探索卡片（含擊殺、附加的話、高品級裝備優先）');
  const siege = { id: 'df_x', success: true, attacker: '屍潮', waves: 5, kills: 142, siege: { wallPct: 82, coins: 320, items: { screw: 40 } } };
  const p2 = parseShare(shareDefenseText(siege));
  assert(p2 && p2.cls === 'siege' && p2.title.includes('守住了') && p2.lines.join(' ').includes('5波'), '屍潮防守紀錄可分享成卡片');
  const raid = { id: 'df_y', success: true, attacker: 'NPC 鐵拳幫', kills: 4, reward: { coins: 76, gear: [{}], xp: [], hurt: [] } };
  assert(parseShare(shareDefenseText(raid))?.title.includes('擊退NPC 鐵拳幫'), 'NPC 掠奪防守紀錄可分享');
  const lostSiege = { id: 'df_y', success: false, attacker: '屍潮', baseName: '倒塌的工廠 57號', kills: 8, wallLost: 2083, damaged: ['尖刺陷阱'], siege: { wave: 1, maxWaves: 4, lossPct: 55, materials: { screw: 213 } } };
  const p3 = parseShare(shareDefenseText(lostSiege, '慘'));
  assert(p3 && p3.lines.join(' ').includes('倒塌的工廠') && p3.lines.join(' ').includes('資源−55%') && p3.lines.join(' ').includes('材料−213') && p3.lines.join(' ').includes('設施損毀1') && p3.lines.join(' ').includes('圍牆−2083'), '防守失敗的分享包含據點、圍牆與損失');
  assert(parseShare('大家好｜我是新手') === null, '一般訊息不會被當成分享卡片');
  assert(!isShared(gs, 'rp_x'), '尚未分享');
  markShared(gs, 'rp_x');
  assert(isShared(gs, 'rp_x') && SaveManager.migrate(JSON.parse(JSON.stringify(gs.state))).sharedReports?.rp_x, '分享過的紀錄會存檔（每份只能分享一次）');
}

// ---- 87. 已被搜空的建築：報告寫出原因、佇列自動跳過 ----
{
  const { dayKey } = await import('../src/systems/LootStock.js');
  const ge = Game.newGame({ playerName: 'E87', classId: 'warrior', lat: 25, lon: 121 });
  ge.state.map.pois = fillPois([], 25, 121);
  ge.shelter.establish(ge.state.map.pois.find((p) => ge.shelter.canEstablish(p).ok));
  setHour(ge, 10);
  const ex = ge.exploration;
  const home = ge.shelter.primary();
  const near = ge.state.map.pois.filter((p) => !ge.shelter.baseAtPoi(p.id) && !p.npc && haversine(p.lat, p.lon, home.lat, home.lon) < 700).slice(0, 3);
  const L = ge.survivors.leader();
  L.level = 60;
  ge.survivors.becomeSevere = () => {};
  const sim87 = ge.combat.simulate.bind(ge.combat);
  ge.combat.simulate = (...a) => ({ ...sim87(...a), victory: true });
  const now = Date.now();
  // 第二個地點被 NPC 搜空
  ge.poiShare.markNpc(near[1], now - 1000, '鐵拳幫');
  assert(!ex.hasStock(near[1], now) && ex.emptyReason(near[1], now).includes('鐵拳幫'), '被 NPC 搜空的建築記下 NPC 名稱');
  const r1 = ex.start(near[0].id, [L.id], 1, false, now);
  r1.exp.cargo = 1e6;
  ex.enqueue(r1.exp.id, near[1].id);
  ex.enqueue(r1.exp.id, near[2].id);
  ex.update(r1.exp.startAt + r1.exp.travelMs + r1.exp.searchMs + 1);
  const e2 = ex.list.find((e) => e.poiId === near[2].id);
  assert(e2 && !ex.list.some((e) => e.poiId === near[1].id), '連續探索：已被搜空的佇列地點自動跳過，直接前往下一個');
  assert(ge.state.reports[0]?.events.some((t) => t.includes('跳過') && t.includes('鐵拳幫')), '報告寫出跳過的地點與被誰搜空');
  ex.list.length = 0; L.status = 'idle'; L.hp = null;
  // 直接派遣到已被搜空的建築：不能出發（避免白跑），並說明恢復時間
  const r2 = ex.start(near[1].id, [L.id], 1, false, Date.now());
  assert(!r2.ok && r2.reason.includes('已被搜空'), `派遣到已被搜空的建築會被擋下（${r2.reason}）`);
  // 自己搜過（全部帶走）：原因顯示玩家名稱（所有玩家看到的相同）
  assert(!ex.hasStock(near[0], now + 3600e3) && ex.emptyReason(near[0], now + 3600e3).includes('E87'), `自己搜過的建築記下搜空的玩家（${ex.emptyReason(near[0], now + 3600e3)}）`);
}

// ---- 88. 自動探索＋連續探索：搜完沒有剩下物資時，不會「再搜索一次」同一個地點 ----
{
  const ga = Game.newGame({ playerName: 'A88', classId: 'warrior', lat: 25, lon: 121 });
  ga.state.map.pois = fillPois([], 25, 121);
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  setHour(ga, 10);
  const ex = ga.exploration;
  const home = ga.shelter.primary();
  const near = ga.state.map.pois.filter((p) => !ga.shelter.baseAtPoi(p.id) && !p.npc && ex.hasStock(p) && haversine(p.lat, p.lon, home.lat, home.lon) < 700).slice(0, 2);
  const L = ga.survivors.leader();
  L.level = 60;
  ga.survivors.becomeSevere = () => {};
  const sim88 = ga.combat.simulate.bind(ga.combat);
  ga.combat.simulate = (...a) => ({ ...sim88(...a), victory: true });
  ga.research.hasUnlock = () => true;
  const r = ex.start(near[0].id, [L.id], 1, true, Date.now());
  r.exp.cargo = 1e6; // 全部帶得走：搜完就沒有剩下
  ex.enqueue(r.exp.id, near[1].id);
  ex.update(r.exp.startAt + r.exp.travelMs + r.exp.searchMs + 1);
  const again = ex.list.find((e) => e.poiId === near[0].id);
  const next = ex.list.find((e) => e.poiId === near[1].id);
  assert(!again && next && !ex.hasStock(near[0], r.exp.startAt + r.exp.travelMs + r.exp.searchMs + 2), '搜完全部帶走：不會再搜索同一個地點，改前往佇列下一站');
  assert(!ga.state.reports[0].events.some((t) => t.includes('直接再搜索一次')), '報告不會寫「還有物資，直接再搜索一次」');
}

// ---- 89. 彈藥批量製作：材料依批數相乘、最多批數依材料與倉庫空間、批數會記住 ----
{
  const gb = Game.newGame({ playerName: 'A89', classId: 'warrior', lat: 25, lon: 121 });
  const eq = gb.equipment;
  const sup = await import('../src/config/supplies.js');
  const rc = sup.AMMO_RECIPES.arrow;
  const setMat = (m) => Object.entries(rc.cost).forEach(([k, v]) => { if (k in gb.state.resources) gb.state.resources[k] = v * m; else gb.state.supplies[k] = v * m; });
  (gb.state.survivors || []).forEach((s) => { s.bag = {}; });
  setMat(4);
  gb.state.supplies.arrow = 0;
  assert(eq.ammoMaxBatches('arrow').max === 4, '最多批數依材料計算');
  assert(eq.ammoBatch('arrow') === 1, '批數預設 ×1');
  eq.setAmmoBatch('arrow', 5);
  assert(eq.ammoBatch('arrow') === 5 && gb.state.settings.ammoBatch.arrow === 5, '批數記在存檔設定');
  const over = eq.craftAmmo('arrow', 5);
  assert(!over.ok && !gb.state.supplies.arrow, '材料不足時不會製作');
  const r = eq.craftAmmo('arrow', 3);
  assert(r.ok && gb.state.supplies.arrow === rc.batch * 3 && r.msg.includes('3 批'), '一次製作 3 批');
  assert(eq.ammoMaxBatches('arrow').max === 1, '扣除 3 批材料後剩 1 批');
  const room0 = eq.supplyRoom;
  eq.supplyRoom = () => rc.batch * 1;
  setMat(10);
  const mb = eq.ammoMaxBatches('arrow');
  assert(mb.max === 1 && mb.limit === 'room', '倉庫空間限制最多批數');
  assert(!eq.craftAmmo('arrow', 2).ok, '倉庫放不下時不能製作');
  eq.supplyRoom = room0;
}

// ---- 90. 彈殼：戰鬥勝利後回收、子彈配方用彈殼、彈殼不會出現在一般零件 ----
{
  const sup = await import('../src/config/supplies.js');
  const { pickSupply } = await import('../src/systems/LootStock.js');
  const gc = Game.newGame({ playerName: 'A90', classId: 'warrior', lat: 25, lon: 121 });
  const lead = gc.survivors.leader();
  const gun = gc.equipment.generate({ level: 5, model: 'm1911', rarity: 'common' });
  gc.equipment.addItem(gun, 't');
  gc.equipment.equip(lead.id, gun.id);
  gc.survivors.loadout(lead).ammo = { key: 'ammo9', qty: 100 };
  const pool = {};
  gc.combat.fightUse = null;
  const sim = gc.combat.simulate.bind(gc.combat);
  let rec = 0;
  for (let i = 0; i < 20; i += 1) {
    gc.survivors.loadout(lead).ammo = { key: 'ammo9', qty: 100 };
    const enemies = [gc.combat.createEnemy('walker', 1, false)];
    const r = sim([lead], enemies, { recoverTo: pool, record: false });
    if (r.victory) rec += 1;
    gc.survivors.setHp(lead, gc.survivors.maxHp(lead));
    lead.severe = false;
  }
  const per = sup.AMMO_FOR.pistol.perFight * sup.AMMO_RECOVER;
  assert(rec > 0 && pool.casing > 0 && pool.casing <= Math.ceil(per) * rec, `勝利後回收彈殼（${rec} 場勝利，回收 ${pool.casing}）`);
  assert(Object.values(sup.AMMO_RECIPES).filter((r) => r.batch >= 30).length === 3 && sup.AMMO_RECIPES.ammo9.cost.casing > 0, '子彈每批產量提高並使用彈殼');
  assert(!sup.AMMO_RECIPES.ammo556.cost.firingPin && sup.AMMO_RECIPES.ammo308.cost.firingPin, '只有 .308 需要擊針');
  let seen = false;
  for (let i = 0; i < 3000; i += 1) if (pickSupply('part', Math.random, 0) === 'casing') seen = true;
  assert(!seen && sup.materialize({ metal: 50 }, { tier: 1, tags: ['struct', 'mech', 'elec', 'gun'] }).casing === undefined, '彈殼不會出現在一般零件與建造成本');
  const sg = gc.siege.of ? gc.siege.of(gc.state.primaryBaseId || 'x') : null;
  if (sg) {
    sg.nightRecover = { casing: 10.0, arrow: 3.0 };
    const got = sg.collectRecovered();
    assert(got.casing === 10 && got.arrow === 3 && gc.state.supplies.casing >= 10, '屍潮防守射擊後回收的彈殼放回倉庫');
  }
}

// ---- 91. 藥品製作：依診療室等級解鎖、前一階藥品投入不超過產出的 6 成 ----
{
  const sup = await import('../src/config/supplies.js');
  const gm = Game.newGame({ playerName: 'A91', classId: 'warrior', lat: 25, lon: 121 });
  const eq = gm.equipment;
  let lv = 0;
  eq.clinicLevel = () => lv;
  assert(!eq.canCraftAmmo('gauze').ok && eq.canCraftAmmo('gauze').reason.includes('醫療站'), '沒有醫療站不能製作藥品');
  lv = 1;
  assert(eq.canCraftAmmo('gauze').ok && !eq.canCraftAmmo('vitamin').ok, '診療室 Lv1 可做紗布，維他命需要更高等級');
  (gm.state.survivors || []).forEach((s) => { s.bag = {}; });
  gm.state.supplies.cotton = 8;
  const g0 = gm.state.supplies.gauze || 0;
  const r = eq.craftAmmo('gauze', 4);
  assert(r.ok && gm.state.supplies.gauze === g0 + 20 && !gm.state.supplies.cotton, '藥品可以批量製作並扣除材料');
  assert(!sup.MED_RECIPES.largeKit, '大型醫藥箱不能製作');
  const ok = Object.entries(sup.MED_RECIPES).every(([k, rc]) => {
    const meds = Object.entries(rc.cost).filter(([m]) => sup.SUPPLIES[m]?.cat === 'med');
    const input = meds.reduce((a, [m, v]) => a + sup.SUPPLIES[m].heal * v, 0);
    return input <= sup.SUPPLIES[k].heal * rc.batch * 0.6;
  });
  assert(ok, '每種藥品配方都划算：投入藥品的回復量不超過產出 6 成');
}

// ---- 92. 自然回復：每秒更新也會累積（不會被四捨五入吃掉） ----
{
  const gr = Game.newGame({ playerName: 'A92', classId: 'warrior', lat: 25, lon: 121 });
  gr.state.map.pois = fillPois([], 25, 121);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  gr.shelter.primary().facilities.clinic.level = 1;
  gr.state.resources.food = 99999;
  gr.state.starving = false;
  const sv = gr.survivors.leader();
  gr.survivors.setHp(sv, 3);
  const t0 = Date.now();
  for (let i = 1; i <= 600; i += 1) gr.survivors.updateVitals(t0 + i * 1000, 1000, 0);
  const hp = gr.survivors.hpOf(sv);
  const expect = 3 + gr.survivors.maxHp(sv) * gr.survivors.healRate(sv) * gr.survivors.regenMul() * 10;
  assert(hp > 3.5 && Math.abs(hp - expect) < 0.2, `診療室 Lv1 每秒回復 10 分鐘後生命會增加（3 → ${hp.toFixed(2)}，預期約 ${expect.toFixed(2)}）`);
}

// ---- 93. 宿舍住滿後（Lv8～15）：人數維持 10、休息回復加快、食物消耗減少、招募候選人增加 ----
{
  const fac = await import('../src/config/facilities.js');
  const gd = Game.newGame({ playerName: 'A93', classId: 'warrior', lat: 25, lon: 121 });
  gd.state.map.pois = fillPois([], 25, 121);
  gd.shelter.establish(gd.state.map.pois.find((p) => gd.shelter.canEstablish(p).ok));
  const dorm = gd.shelter.primary().facilities.dormitory;
  dorm.level = 9; // v14：宿舍 Lv9 住滿 12 人
  const cap7 = gd.survivors.dormCap(); const mul7 = gd.survivors.regenMul(); const food7 = gd.resources.rates().upkeep.food; const board7 = gd.survivors.boardSize();
  dorm.level = 15;
  const cap15 = gd.survivors.dormCap(); const mul15 = gd.survivors.regenMul(); const food15 = gd.resources.rates().upkeep.food; const board15 = gd.survivors.boardSize();
  dorm.level = 10;
  const board10 = gd.survivors.boardSize();
  assert(cap7 === 12 && cap15 === 12 && fac.dormCap(3) === 6, `宿舍 Lv9 住滿 12 人，之後不再增加（${cap7}/${cap15}）`);
  assert(Math.abs(mul15 - mul7 - 0.48) < 1e-9, `宿舍 Lv15 休息回復 +48%（${mul7.toFixed(2)} → ${mul15.toFixed(2)}）`);
  assert(Math.abs(food15 / food7 - 0.84) < 0.001, `宿舍 Lv15 食物消耗 −16%（${food7.toFixed(2)} → ${food15.toFixed(2)}）`);
  assert(board10 === board7 + 1 && board15 === board7 + 2, `宿舍 Lv10、Lv15 招募候選人各 +1（${board7} → ${board10} → ${board15}）`);
  assert(fac.FACILITIES.dormitory.effectText(12).includes('休息回復 +24%') && fac.FACILITIES.dormitory.effectText(5).includes('8 人'), '宿舍效果說明顯示對應等級的效果');
}

// ---- 94. 探索遇到的倖存者：等級依自己隊伍的平均等級，不會因建築殭屍等級過高 ----
{
  const ge = Game.newGame({ playerName: 'A94', classId: 'warrior', lat: 25, lon: 121 });
  ge.state.map.pois = fillPois([], 25, 121);
  ge.shelter.establish(ge.state.map.pois.find((p) => ge.shelter.canEstablish(p).ok));
  ge.survivors.leader().level = 5;
  const src = (await import('node:fs')).readFileSync(new URL('../src/systems/ExplorationSystem.js', import.meta.url), 'utf8');
  assert(src.includes('makeCandidate(this.game.survivors.candidateLevel())'), '探索遇到的倖存者和招募一樣從 Lv1 起步');
  assert(ge.survivors.candidateLevel() === 1, 'v19.11：待招募倖存者從 Lv1 起步');
}

// ---- 95. 移除黑市專屬保留區：舊存檔全額退還「黑市商人的厚愛」研究材料 ----
{
  const { REMOVED_RESEARCH, researchCost } = await import('../src/config/research.js');
  const gv = Game.newGame({ playerName: 'A95', classId: 'warrior', lat: 25, lon: 121 });
  const st = JSON.parse(JSON.stringify(gv.state));
  st.version = 24;
  st.research.levels.t_bm_vip = 2;
  st.bmVip = { slots: [], hour: 1 };
  const c1 = researchCost('t_bm_vip', 1, REMOVED_RESEARCH.t_bm_vip);
  const c2 = researchCost('t_bm_vip', 2, REMOVED_RESEARCH.t_bm_vip);
  const key = Object.keys(c1).find((k) => k !== 'coins' && k !== 'parts');
  const pool = (d) => (d.resources && key in d.resources ? d.resources : d.supplies || {});
  const before = pool(st)[key] || 0;
  const mig = SaveManager.migrate(st);
  assert(!mig.research.levels.t_bm_vip && !mig.bmVip && (pool(mig)[key] || 0) === before + c1[key] + (c2[key] || 0), `舊存檔移除「黑市商人的厚愛」並全額退還材料（${key} +${c1[key] + (c2[key] || 0)}）`);
}

// ---- 96. 協防：召回的協防隊也顯示協防戰果；回家後才收到的戰果會補進報告 ----
{
  const ga = Game.newGame({ playerName: 'A96', classId: 'warrior', lat: 25, lon: 121 });
  const L = ga.survivors.leader();
  const exp = { kind: 'assist', recalled: true, assistTarget: { playerId: 'P96', name: '胖胖' }, memberIds: [L.id], travelEvents: ['↩️ 收到召回命令，隊伍折返避難所'], endAt: Date.now() };
  const rep = ga.assist.report(exp);
  assert(rep.success && rep.events.some((e) => e.includes('對方尚未回報戰果')) && !rep.events.some((e) => e.includes('沒有收穫')), '召回的協防隊使用協防報告（不再寫「這趟沒有收穫」）');
  ga.state.reports = [rep, ...(ga.state.reports || [])];
  assert(ga.assist.patchReport('P96', '🛡️ 協防「胖胖」戰報：擊殺 12 隻；✅ 成功守住', 12) && rep.events.some((e) => e.includes('成功守住')) && !rep.events.some((e) => e.includes('尚未回報')) && rep.kills === 12, '回家後收到的協防戰果補進報告');
  assert(!ga.assist.patchReport('P96', '🛡️ 協防「胖胖」戰報：擊殺 12 隻；✅ 成功守住', 12), '同一段戰果不會重複補上');
  // 同一趟協防同時有屍潮與 NPC 攻打：之後收到的 NPC 戰果也會補進同一份報告
  const npcText = '🛡️ 協防「胖胖」戰報：抵禦 NPC「禿鷹隊」的攻打，你的協防隊擊倒 3 人；✅ 成功守住';
  assert(ga.assist.patchReport('P96', npcText, 3) && rep.events.includes(npcText) && rep.events.some((e) => e.includes('擊殺 12 隻')) && rep.events[rep.events.length - 1].includes('回到避難所'), '屍潮與 NPC 的協防戰果都會出現在協防報告裡');
}

// ---- 97. 戰鬥明細跟著探索報告、避難所紀錄與事件紀錄保存 ----
{
  const g97 = Game.newGame({ playerName: 'A97', classId: 'warrior', lat: 25, lon: 121 });
  const L = g97.survivors.leader();
  const exp = { kind: 'explore', poiId: 'x', memberIds: [L.id] };
  g97.combat.simulate([L], [g97.combat.createEnemy('walker', 1)], { title: '途中', ref: exp });
  g97.combat.within(exp, () => g97.combat.simulate([L], [g97.combat.createEnemy('walker', 1)], { title: '檢核點' }));
  const rep = { id: 'rp97', events: [], resources: {}, items: [], blueprints: [], members: [] };
  g97.exploration.tagZone(rep, exp);
  g97.state.reports = [rep];
  assert(rep.battleIds?.length === 2 && rep.battleIds.every((id) => g97.combat.battle(id)), '探索中的戰鬥都記在該次探索報告裡');
  // 不屬於探索或防守的戰鬥：附在接著的事件紀錄上
  g97.combat.simulate([L], [g97.combat.createEnemy('walker', 1)], { title: '駐守攔截' });
  g97.log('🛡️ 擊退路過的隊伍', 'success');
  assert(g97.state.log[0].battleId && g97.combat.battle(g97.state.log[0].battleId)?.title === '駐守攔截', '其他戰鬥附在事件紀錄上');
  // 防守紀錄
  const holder = { battleIds: [] };
  g97.combat.within(holder, () => g97.combat.simulate([L], [g97.combat.createEnemy('walker', 1)], { title: '防守' }));
  g97.shelter.recordDefense({ attacker: 'NPC', success: true, battleIds: holder.battleIds });
  assert(g97.state.defenseLog[0].battleIds?.length === 1 && g97.combat.battle(g97.state.defenseLog[0].battleIds[0]), '防守的戰鬥記在避難所紀錄裡');
  // 報告被移除後，對應的戰鬥也一起清掉
  g97.state.reports = [];
  g97.combat.pruneBattles();
  assert(!rep.battleIds.some((id) => g97.combat.battle(id)) && g97.state.battles.length === 2, '沒有報告引用的戰鬥會被清掉');
  const old = JSON.parse(JSON.stringify(g97.state));
  old.version = 24;
  old.battles = [{ id: 'bt_old', title: 'x' }];
  assert(SaveManager.migrate(old).battles.length === 0, '舊存檔的戰鬥紀錄（無法對應）不保留');
}

// ---- 97b. 同一波屍潮的多次交戰合併成一場戰鬥紀錄 ----
{
  const gw = Game.newGame({ playerName: 'W97', classId: 'warrior', lat: 25, lon: 121 });
  const L = gw.survivors.leader();
  const night = { battleIds: [] };
  for (let i = 0; i < 4; i += 1) gw.combat.simulate([L], [gw.combat.createEnemy('walker', 1)], { title: '第 2 波', ref: night, merge: 'wave2' });
  gw.combat.simulate([L], [gw.combat.createEnemy('walker', 1)], { title: '第 3 波', ref: night, merge: 'wave3' });
  const b2 = gw.combat.battle(night.battleIds[0]);
  assert(night.battleIds.length === 2 && b2.fights === 4 && b2.foes.length === 4, `同一波屍潮的多次交戰合併成一場（${night.battleIds.length} 場）`);
}

// ---- 98. 地窖：零件與布料每種藏起一定數量，屍潮突破時不會損失 ----
{
  const { cellarMatCap } = await import('../src/config/facilities.js');
  const gc = Game.newGame({ playerName: 'K98', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  const base = gc.shelter.primary();
  base.facilities.cellar.level = 5;
  const cap = cellarMatCap(5);
  assert(cap > 0 && cellarMatCap(6) > cap && gc.shelter.cellarProtect('nail') === cap, `地窖保護每種零件 ${cap} 個`);
  const sup = gc.state.supplies;
  Object.keys(sup).forEach((k) => { delete sup[k]; });
  sup.nail = cap;
  sup.screw = cap + 200;
  const S = gc.siege.of();
  let lostNail = 0;
  let lostScrew = 0;
  for (let i = 0; i < 40; i += 1) {
    const out = S.loseMaterials();
    lostNail += out.nail || 0;
    lostScrew += out.screw || 0;
  }
  assert(lostNail === 0 && sup.nail === cap && lostScrew > 0 && sup.screw >= cap, '地窖容量內的零件不會損失，超過的部分才會');
  const c = gc.shelter.cellarStatus();
  assert(c.lv === 5 && c.matKinds === 2 && c.mats === cap * 2, '地窖顯示目前藏起的零件數量');
}

// ---- 99. 重度感染據點不會和玩家據點重疊（據點建立或附近玩家載入後換位置） ----
{
  const { INFECTED } = await import('../src/systems/InfectedSystem.js');
  const gi = Game.newGame({ playerName: 'I99', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gi.testInfBlock = true;
  gi.state.map.pois = fillPois([], 25.0339, 121.5645);
  gi.shelter.establish(gi.state.map.pois.find((p) => gi.shelter.canEstablish(p).ok));
  const s0 = gi.infected.list()[0];
  assert(s0, '附近有重度感染據點');
  if (s0) {
    // v10：位置固定，不會因附近玩家據點載入而移動；更新前就重疊的玩家據點：這一格改為沒有感染據點
    const s1 = gi.infected.list().find((x) => x.id === s0.id);
    assert(s1 && s1.lat === s0.lat && s1.lon === s0.lon, '重度感染據點位置固定');

    // 新據點不能蓋在感染據點範圍內
    const nearPoi = { id: 'near99', type: 'residential', name: 'x', lat: s0.lat, lon: s0.lon };
    const ce = gi.shelter.canEstablish(nearPoi);
    assert(!ce.ok && ce.reason.includes('重度感染'), '新據點不能蓋在重度感染據點範圍內');
    const near = gi.infected.list().every((x) => gi.state.bases.every((b) => haversine(b.lat, b.lon, x.lat, x.lon) > gi.territory.alertRadius(b) + INFECTED.clearM));
    assert(near, '重度感染據點避開自己的據點與警戒範圍');
  }
}

// ---- 100. v10 隨機地圖：固定格子產生、所有玩家相同、比例與區域限定 ----
{
  const { generatePois } = await import('../src/map/WorldGen.js');
  const { zoneIndexAt } = await import('../src/config/zones.js');
  const a = generatePois(25.0339, 121.5645, 1200);
  const b = generatePois(25.0339, 121.5645, 1200);
  assert(a.length > 850 && a.length < 1100, `v18：避難所周圍 1.2 公里約 950 個地點（${a.length}）`);
  assert(JSON.stringify(a) === JSON.stringify(b), '同一位置每次（每位玩家）產生的地點完全相同');
  const big = [[25.03, 121.56], [24.8, 121.0], [23.0, 120.2], [22.6, 120.3], [24.15, 120.67]].flatMap(([la, lo]) => generatePois(la, lo, 2500));
  const share = (t) => big.filter((p) => p.type === t).length / big.length;
  const food = share('residential') + share('shop') + share('supermarket');
  assert(Math.abs(food - 0.24) < 0.04 && Math.abs(share('forest') - 0.18) < 0.03, `比例接近目標（食物 ${(food * 100).toFixed(0)}%、樹林 ${(share('forest') * 100).toFixed(0)}%）`);
  assert(!big.some((p) => p.type === 'bakery'), '不再產生麵包店');
  assert(big.filter((p) => p.type === 'pharmacy').every((p) => zoneIndexAt(p.lat, p.lon) <= 2), '藥局只出現在警戒區以下');
  assert(big.filter((p) => p.type === 'hospital').every((p) => zoneIndexAt(p.lat, p.lon) >= 2), '醫院只出現在警戒區以上');
  assert(big.filter((p) => p.type === 'military').every((p) => zoneIndexAt(p.lat, p.lon) === 5), '軍事基地只出現在深淵區');
  // 遊戲中的地圖：避難所與前哨站周圍，保留搜刮紀錄；舊存檔的麵包店據點改為商店
  const gm = Game.newGame({ playerName: 'M100', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gm.genMap(25.0339, 121.5645);
  const home = gm.state.map.pois.find((p) => gm.shelter.canEstablish(p).ok);
  gm.shelter.establish(home);
  const p0 = gm.state.map.pois.find((p) => p.id !== home.id);
  p0.lootedDay = 123;
  gm.genMap();
  assert(gm.state.map.pois.find((p) => p.id === p0.id)?.lootedDay === 123 && gm.state.map.source === 'generated', '重新產生地圖時保留每個地點的搜刮紀錄');
}

// ---- 101. v10 地點探索佔用規則（多人共用）：先到先探索、晚到跳下一站、接續檢核點、搜空 90 分鐘恢復 ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const { POI_SHARE } = await import('../src/systems/PoiShareSystem.js');
  const { generatePois } = await import('../src/map/WorldGen.js');
  const store = new MemoryObjects();
  const LAT = 25.0339;
  const LON = 121.5645;
  const pois = generatePois(LAT, LON, 1200);
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: LAT, lon: LON });
    gx.state.map.pois = JSON.parse(JSON.stringify(pois));
    gx.shared.backend = store;
    gx.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    setHour(gx, 10);
    // 這段測試共用地點，不測 NPC 封鎖（NPC 隨機出現會讓測試地點被封鎖）
    gx.npcs.blockerOf = () => null;
    const L = gx.survivors.leader();
    L.level = 60;
    gx.survivors.becomeSevere = () => {};
    const sim = gx.combat.simulate.bind(gx.combat);
    gx.combat.simulate = (...a) => ({ ...sim(...a), victory: true });
    return gx;
  };
  const A = mk('A101');
  const B = mk('B101');
  const C = mk('C101');
  // 三人的避難所在同一個地點附近（各自建立在不同的地點）
  const homes = pois.filter((p) => haversine(p.lat, p.lon, LAT, LON) < 150).slice(0, 3);
  [A, B, C].forEach((gx, i) => gx.shelter.establish(gx.state.map.pois.find((p) => p.id === homes[i].id)));
  const big = pois.filter((p) => !homes.includes(p) && haversine(p.lat, p.lon, LAT, LON) < 600 && A.exploration.checkpointCount(p) >= 2 && [A, B, C].every((gx) => gx.exploration.canExplore(gx.state.map.pois.find((q) => q.id === p.id) || p).ok));
  const T = big[0];
  const T2 = big[1];
  const T3 = big[2];
  const reset = (gx) => { const L = gx.survivors.leader(); Object.assign(L, { status: 'idle', hp: null, severe: false }); gx.state.expeditions = []; };
  // 1. B 先出發、先抵達；A 晚出發、晚抵達：A 抵達時 B 還在搜索 → A 讓給 B，前往佇列下一站
  const now = Date.now();
  // B 比 A 早幾分鐘出發（一定比 A 早抵達）
  const rb = B.exploration.start(T.id, ['leader'], 1, false, now - 120000);
  assert(rb.ok, `B 出發（${rb.reason || ''}）`);
  await tick();
  await A.shared.poll();
  const vA = A.poiShare.view(T, now);
  assert(vA.occ.some((x) => x.n === 'B101'), '其他玩家看得到誰正在前往／探索這個地點');
  // A 若現在手動派遣會在 B 搜索中抵達 → 不能出發（避免白跑）
  const blocked = A.exploration.start(T.id, ['leader'], 1, false, Date.now());
  assert(!blocked.ok && blocked.reason.includes('B101'), `抵達時有人在探索：手動派遣會被擋下（${blocked.reason}）`);
  // 用小隊佇列（不檢查）讓 A 晚一點抵達：A 先去 T2，佇列下一站是 T
  const ra = A.exploration.start(T2.id, ['leader'], 1, false, now);
  assert(ra.ok, `A 出發（${ra.reason || ''}）`);
  ra.exp.cargo = 1e6;
  A.exploration.enqueue(ra.exp.id, T.id);
  A.exploration.enqueue(ra.exp.id, T3.id);
  await tick();
  // A 先上線結算（B 還沒結算）：A 抵達 T 時 B 已經在搜索（依抵達時間判斷，不看誰先結算）
  const eB = rb.exp;
  const bLeave = eB.startAt + eB.travelMs + eB.searchMs;
  let guard = 0;
  let aT = null;
  while (guard < 40) {
    guard += 1;
    const cur = A.state.expeditions.find((e) => e.poiId === T.id);
    if (cur && cur.cp) { aT = cur; break; }
    const nx = A.state.expeditions[0];
    if (!nx) break;
    A.exploration.update(Math.min(nx.endAt, nx.startAt + nx.travelMs + nx.searchMs) + 1, { silent: true });
  }
  const arriveA = aT ? aT.startAt + aT.travelMs : 0;
  if (aT && arriveA < bLeave) {
    assert(aT.cp.bumped && aT.cp.bumped.includes('B101'), `晚到的隊伍讓給先到的人（${aT.cp.bumped || '沒有讓'}）`);
    A.exploration.update(aT.endAt + 1, { silent: true });
    assert(A.state.expeditions.some((e) => e.poiId === T3.id) || A.state.reports.some((r) => r.events.some((t) => t.includes('B101'))), '被搶先後自動前往佇列下一站（或回家），報告寫出原因');
    const nxt = A.state.expeditions.find((e) => e.poiId === T3.id);
    if (nxt) assert(!(nxt.stops || []).includes(T.id), '被搶先而跳過的地點不會在地圖標成已搜索（✓）');
  } else assert(true, '（A 抵達時 B 已離開，跳過讓位檢查）');
  // 2. B 搜索到一半就召回：剩下的檢核點與物資留給下一位
  reset(A);
  const cpT = B.exploration.checkpointCount(T);
  const t1 = eB.startAt + eB.travelMs + eB.searchMs / cpT + 1;
  B.exploration.runCheckpoints(eB, t1);
  assert(eB.cp && eB.cp.done === 1, `B 搜完第 1 個檢核點（${eB.cp?.done}/${cpT}）`);
  B.exploration.recall(eB.id, t1 + 1);
  B.exploration.update(eB.endAt + 1, { silent: true });
  await tick();
  await C.shared.poll();
  const vC = C.poiShare.view(T);
  assert(vC.left && vC.left.done === 1 && vC.left.total === A.exploration.checkpointCount(T), `探索到一半離開：其他玩家看到剩下的檢核點（${vC.left?.done}/${vC.left?.total}）`);
  assert(!vC.occ.some((x) => x.n === 'B101' && x.l > Date.now() + 60000), '離開後移除自己的佔用紀錄');
  // C 接著探索：從第 2 個檢核點繼續，搜索時間較短
  // 同規模的另一棟（v14：規模依區域與建築 ID 決定）
  const { baseSizeOf: bso } = await import('../src/config/civilization.js');
  let copyId = 'fresh-copy';
  for (let k = 0; k < 200 && bso({ ...T, id: copyId }) !== bso(T); k += 1) copyId = `fresh-copy-${k}`;
  const fullMin = C.exploration.searchMinutes({ ...T, id: copyId });
  assert(C.exploration.searchMinutes(T) < fullMin, '接續探索只需剩餘的搜索時間');
  const rc = C.exploration.start(T.id, ['leader'], 1, false, Date.now());
  assert(rc.ok, `C 繼續探索（${rc.reason || ''}）`);
  rc.exp.cargo = 1e6;
  C.exploration.runCheckpoints(rc.exp, rc.exp.startAt + rc.exp.travelMs + 1);
  assert(rc.exp.cp && rc.exp.cp.offset === 1 && rc.exp.cp.total === vC.left.total - 1 && rc.exp.cp.stock.partial, '從剩下的檢核點繼續，只找得到剩下的物資');
  C.exploration.update(rc.exp.endAt + 1, { silent: true });
  await tick();
  await A.shared.poll();
  const after = rc.exp.startAt + rc.exp.travelMs + rc.exp.searchMs + 1000;
  const vE = A.poiShare.view(T, after);
  assert(vE.empty && vE.by && vE.by.includes('C101'), `全部搜完：所有玩家看到已被搜空（${vE.by}）`);
  assert(!A.exploration.hasStock(T, after) && A.exploration.emptyReason(T, after).includes('恢復'), '已搜空的地點沒有物資，並顯示恢復時間');
  // 3. 90 分鐘後恢復：物資重新產生（下一個世代）
  const later = vE.until + 1000;
  const vR = A.poiShare.view(T, later);
  assert(POI_SHARE.recoverMs === 90 * 60000, '資源點搜空後 90 分鐘恢復');
  assert(!vR.empty && vR.gen === (store.get ? vR.gen : vR.gen) && A.exploration.hasStock(T, later) && vE.until - (rc.exp.startAt + rc.exp.travelMs + rc.exp.searchMs) <= POI_SHARE.recoverMs + 1000, '搜空 90 分鐘後恢復');
  // 4. 兩人前往同一個地點：先抵達的人探索；晚抵達的人手動派遣會被擋下，或抵達時讓位
  const T4 = big.slice(3).find((p) => A.exploration.canExplore(p).ok && B.exploration.canExplore(p).ok) || big[3];
  reset(A); reset(B);
  const t4 = Date.now();
  const r4a = A.exploration.start(T4.id, ['leader'], 1, false, t4);
  await tick();
  await B.shared.poll();
  const r4b = B.exploration.start(T4.id, ['leader'], 1, false, t4);
  assert(r4a.ok, 'A 先派遣');
  if (!r4b.ok) assert(r4b.reason.includes('A101'), `B 比 A 晚抵達：派遣時就被擋下（${r4b.reason}）`);
  else {
    // B 比較近、先抵達：A 抵達時讓給 B
    await tick();
    await A.shared.poll();
    A.exploration.runCheckpoints(r4a.exp, r4a.exp.startAt + r4a.exp.travelMs + 1);
    assert(r4a.exp.cp?.bumped?.includes('B101'), `B 比 A 早抵達：A 抵達時讓給 B（${r4a.exp.cp?.bumped}）`);
  }
}

// ---- 102. v10 舊存檔遷移：真實建築地圖換成隨機地圖，據點（麵包店）與探索目的地保留 ----
{
  const go = Game.newGame({ playerName: 'O102', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  const osm = [
    { id: 'osm_n1', type: 'bakery', name: '老麵包店', lat: 25.0339, lon: 121.5645, osm: true },
    { id: 'osm_n2', type: 'shop', name: '便利商店', lat: 25.0349, lon: 121.5655, osm: true },
    { id: 'osm_n3', type: 'residential', name: '住宅', lat: 25.0359, lon: 121.5665, osm: true },
  ];
  go.state.map.pois = osm;
  go.state.map.source = 'overpass';
  go.state.map.remain = { osm_n3: { day: 1, res: { food: 3 } } };
  go.shelter.establish(osm[0]);
  go.state.version = 26;
  const data = SaveManager.migrate(JSON.parse(JSON.stringify(SaveManager.pack(go.state))));
  assert(!data.map.remain && data.version === SAVE_VERSION_NOW, '舊存檔遷移：移除舊的建築殘留物資');
  go.state = data;
  go.genMap();
  const pois = go.state.map.pois;
  const home = pois.find((p) => p.id === 'osm_n1');
  assert(home && home.type === 'shop' && go.shelter.primary().poiId === 'osm_n1', '據點所在的麵包店保留下來並改為商店');
  assert(!pois.some((p) => p.id === 'osm_n3') && pois.filter((p) => p.id.startsWith('w_')).length > 950 && go.state.map.source === 'generated', '其他真實建築換成隨機產生的地點');
  assert(!pois.some((p) => p.type === 'bakery'), '地圖上不再有麵包店');
}

// ---- 103. 自動回家：遊戲時間 21:50 所有外派隊伍回家、清空探索佇列；每天只觸發一次；可關閉；離線照 21:50 結算 ----
{
  const mkH = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon: 121 });
    gx.state.map.pois = fillPois([], 25, 121);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    Object.assign(gx.survivors.leader(), { level: 40, hp: null, severe: false });
    const sim = gx.combat.simulate.bind(gx.combat);
    gx.combat.simulate = (...a) => ({ ...sim(...a), victory: true });
    return gx;
  };
  const gh = mkH('H103');
  assert(gh.autoHome.on(), '自動回家預設打開');
  setHour(gh, 20.5);
  gh.autoHome.check(Date.now());
  const home = gh.shelter.primary();
  const far = gh.state.map.pois.filter((p) => !gh.shelter.baseAtPoi(p.id) && haversine(p.lat, p.lon, home.lat, home.lon) > 600).slice(0, 3);
  const r = gh.exploration.start(far[0].id, ['leader'], 1, false, Date.now());
  assert(r.ok, `派遣探索（${r.reason || ''}）`);
  gh.exploration.enqueue(r.exp.id, far[1].id);
  gh.exploration.enqueue(r.exp.id, far[2].id);
  assert(!gh.autoHome.check(Date.now()), '21:50 以前不會觸發');
  setHour(gh, 21 + 50 / 60); // 現在剛好 21:50（派遣在 21:50 之前）
  const res = gh.autoHome.check(Date.now() + 2000);
  assert(res && res.recalled === 1 && res.queued === 2 && r.exp.recalled && !r.exp.queue.length, `21:50 外派隊伍收到召回命令、清空探索佇列（召回 ${res?.recalled}、佇列 ${res?.queued}）`);
  assert(r.exp.travelEvents.some((t) => t.includes('21:50 自動回家')), '報告寫出 21:50 自動回家');
  assert(!gh.autoHome.check(Date.now() + 60000), '同一天只觸發一次');
  gh.exploration.update(r.exp.endAt + 1, { silent: true });
  // 回家後可以再派出，當天不會再被召回
  Object.assign(gh.survivors.leader(), { status: 'idle', hp: null, severe: false });
  const r2 = gh.exploration.start(far[1].id, ['leader'], 1, false, Date.now());
  assert(r2.ok && !gh.autoHome.check(Date.now()) && !r2.exp.recalled, '回家後可以再派出，當天不會再被召回');
  {
    // v15.11.1：存檔裡的紀錄比現在還新（舊版計時超前）：不再卡住好幾天，下一個 21:50 照常觸發
    const k0 = gh.autoHome.keyAt(Date.now());
    gh.state.autoHomeKey = k0 + 5;
    assert(!gh.autoHome.check(Date.now()) && gh.state.autoHomeKey === k0, '紀錄超前時改為從現在重新計算');
    const next = Date.now() + 90 * 60000; // 下一個遊戲日的同一時刻（已過 21:50）
    const res2 = gh.autoHome.check(next);
    assert(res2 && gh.state.autoHomeKey === k0 + 1, '紀錄超前修正後，下一個 21:50 照常自動回家');
  }
  // 關閉時不召回
  gh.exploration.update(r2.exp.endAt + 1, { silent: true });
  assert(gh.autoHome.toggle().ok && !gh.autoHome.on(), '可以關閉自動回家');
  const gk = mkH('K103');
  gk.state.settings.autoHome = false;
  setHour(gk, 20.5); gk.autoHome.check(Date.now());
  const rk = gk.exploration.start(gk.state.map.pois.find((p) => !gk.shelter.baseAtPoi(p.id)).id, ['leader'], 1, false, Date.now());
  setHour(gk, 21 + 50 / 60);
  assert(!gk.autoHome.check(Date.now() + 2000) && !rk.exp.recalled, '關閉時 21:50 不會召回');
  // 離線：21:50 前出發、21:50 後才上線結算 → 照 21:50 當下召回（不是上線的時間）
  const go = mkH('O103');
  setHour(go, 20.9); go.autoHome.check(Date.now());
  const fo = go.state.map.pois.filter((p) => !go.shelter.baseAtPoi(p.id) && haversine(p.lat, p.lon, go.shelter.primary().lat, go.shelter.primary().lon) > 700)[0];
  const ro = go.exploration.start(fo.id, ['leader'], 1, false, Date.now());
  setHour(go, 21 + 50 / 60);
  const later = Date.now() + 120000; // 21:50 之後兩分鐘才上線
  const at19 = go.autoHome.triggerAt(later);
  go.autoHome.check(later, { silent: true });
  assert(ro.exp.recalled && at19 < later - 100000 && Math.abs(ro.exp.endAt - (at19 + ro.exp.travelMs)) < 5, '離線時照 21:50 當下的位置召回');
  // 協防也召回
  const ga = mkH('A103');
  setHour(ga, 20.9); ga.autoHome.check(Date.now());
  const tgtA = ga.state.map.pois.find((p) => !ga.shelter.baseAtPoi(p.id));
  const ea = { id: 'ex_a103', kind: 'assist', poiId: tgtA.id, memberIds: [ga.survivors.leader().id], startAt: Date.now() - 1000, travelMs: 600000, searchMs: 0, endAt: Date.now() + 3600e3, distanceM: 800, from: { lat: 25, lon: 121 }, path: [{ lat: 25, lon: 121 }, { lat: 25.007, lon: 121 }], travelEvents: [], vehicleIds: [] };
  ga.state.expeditions.push(ea);
  ga.survivors.leader().status = 'exploring';
  setHour(ga, 21 + 50 / 60);
  ga.autoHome.check(Date.now() + 2000);
  assert(ea.recalled, '協防隊伍也會自動回家');
}

// ---- 104. 自動回家：集結隊伍一樣召回（出發前退出／取消集結） ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const store = new MemoryObjects();
  const gr = Game.newGame({ playerName: 'R104', classId: 'warrior', lat: 25.15, lon: 121.15 });
  gr.state.map.pois = fillPois([], 25.15, 121.15);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  gr.shared.backend = store;
  gr.world = { others: [], myId: 'R104', identity: () => ({ id: 'R104', token: 't' }) };
  setHour(gr, 10);
  await npcFill(gr);
  const n = gr.npcs.list.find((x) => x.sid);
  gr.shelter.primary().facilities.broadcast.level = 1;
  const st = await gr.rally.start({ kind: 'npc', id: n.id, ident: n.ident, name: n.name, lat: n.lat, lon: n.lon }, 5, [gr.survivors.leader().id]);
  assert(st.ok && gr.rally.trips().length === 1, `發起集結（${st.reason || ''}）`);
  const res = gr.autoHome.run(Date.now());
  await new Promise((r) => setTimeout(r, 10));
  await gr.shared.poll();
  assert(res.recalled === 1 && !gr.rally.trips().length && gr.survivors.leader().status === 'idle', '21:50 集結隊伍也會召回（出發前直接留在避難所）');
  assert(gr.rally.get(st.id || st.rally?.id || gr.shared.all('rally')[0]?.id)?.status === 'cancelled' || gr.shared.all('rally').every((o) => o.data.status === 'cancelled'), '自己發起的集結會取消');
}

// ---- 105. 屍潮強度：文明度超過新文明（550）的部分只算一半；屍潮殭屍最高 Lv75 ----
{
  const gz = Game.newGame({ playerName: 'Z105', classId: 'warrior', lat: 25, lon: 121 });
  gz.state.map.pois = fillPois([], 25, 121);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  const civ = gz.civilization;
  civ.value = () => 550;
  const e550 = civ.effective();
  civ.value = () => 1300;
  const e1300 = civ.effective();
  assert(e550 === 530 && e1300 === 530 + (1300 - 550) * 0.5, `文明度 550 以上的部分只算一半（${e550} / ${e1300}）`);
  civ.value = () => 300;
  assert(civ.effective() === 280, '文明度 550 以下不受影響');
  civ.value = () => 5000;
  setHour(gz, 23);
  assert(gz.siege.of().zombieLevel() === 75, `屍潮殭屍最高 Lv75（${gz.siege.of().zombieLevel()}）`);
}

// ---- 106. 電磁塔、電網每個據點限 1 座；舊存檔多出的拆除並全額退還材料 ----
{
  const gd = Game.newGame({ playerName: 'D106', classId: 'warrior', lat: 25, lon: 121 });
  gd.state.map.pois = fillPois([], 25, 121);
  gd.shelter.establish(gd.state.map.pois.find((p) => gd.shelter.canEstablish(p).ok));
  const b = gd.shelter.primary();
  gd.research.isDone = () => true;
  gd.research.hasUnlock = () => true;
  fillSupplies(gd);
  Object.keys(gd.state.resources).forEach((k) => { gd.state.resources[k] = 1e6; });
  gd.state.player.coins = 1e7;
  gd.state.player.parts = 1e6;
  b.facilities.generator && (b.facilities.generator.level = 1);
  const r1 = gd.shelter.buildDefense(b, 0, 'emTower');
  b.buildQueue = [];
  const r2 = gd.shelter.buildDefense(b, 1, 'emTower');
  assert(r1.ok && !r2.ok && r2.reason.includes('最多 1 座'), `電磁塔每個據點只能一座（${r2.reason}）`);
  const r3 = gd.shelter.buildDefense(b, 1, 'electricFence');
  b.buildQueue = [];
  const r4 = gd.shelter.buildDefense(b, 2, 'electricFence');
  assert(r3.ok && !r4.ok, '電網每個據點只能一座');
  assert(gd.shelter.buildDefense(b, 2, 'machineGun').ok, '其他防禦建築沒有數量限制');
  b.buildQueue = [];
  // 舊存檔：3 座電磁塔 → 保留等級最高的一座，其餘拆除並退還
  while (b.defenses.length < 5) b.defenses.push({ slot: b.defenses.length, type: null, level: 0, garrisonId: null });
  b.defenses[0].level = 2;
  Object.assign(b.defenses[3], { type: 'emTower', level: 5 });
  Object.assign(b.defenses[4], { type: 'emTower', level: 1 });
  const nail0 = gd.state.supplies.nail || 0;
  const notes = gd.shelter.enforceDefenseLimits();
  const ems = b.defenses.filter((d) => d.type === 'emTower');
  assert(notes.length === 2 && ems.length === 1 && ems[0].level === 5, '舊存檔多出的電磁塔只保留等級最高的一座');
  assert(gd.state.log.some((l) => l.msg.includes('全額退還')), '拆除時記錄並退還材料');
}

// ---- 107. 全員治療：在家、生命沒滿的人用倉庫藥品從低階開始治療（不溢出、重傷優先）；飢餓時也能治療 ----
{
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gh = Game.newGame({ playerName: 'H107', classId: 'warrior', lat: 25, lon: 121 });
  gh.state.map.pois = fillPois([], 25, 121);
  gh.shelter.establish(gh.state.map.pois.find((p) => gh.shelter.canEstablish(p).ok));
  const a = createSurvivor('甲', 'warrior', 10, 'rare');
  const b = createSurvivor('乙', 'medic', 10, 'rare');
  const c = createSurvivor('丙', 'scout', 10, 'rare');
  gh.state.survivors.push(a, b, c);
  gh.survivors.setHp(a, gh.survivors.maxHp(a) * 0.5);
  gh.survivors.setHp(b, gh.survivors.maxHp(b) * 0.05);
  b.severe = true;
  c.status = 'exploring';
  gh.survivors.setHp(c, gh.survivors.maxHp(c) * 0.3);
  Object.keys(gh.state.supplies).forEach((k) => { delete gh.state.supplies[k]; });
  gh.state.supplies.gauze = 12;
  gh.state.supplies.bandage = 6;
  gh.state.supplies.largeKit = 2;
  gh.state.research.levels = {};
  gh.research.invalidate();
  const r = gh.exploration && gh.survivors.healAll();
  const ha = gh.survivors.hpOf(a) / gh.survivors.maxHp(a);
  const hb = gh.survivors.hpOf(b) / gh.survivors.maxHp(b);
  assert(r.ok && r.healed >= 2 && gh.survivors.hpOf(c) / gh.survivors.maxHp(c) < 0.31, `全員治療只治療在家的人（${r.msg || r.reason}）`);
  assert(hb > 0.3 && !b.severe, `重傷的人優先治療並解除重傷（${Math.round(hb * 100)}%）`);
  assert(ha <= 1 && gh.survivors.hpOf(a) <= gh.survivors.maxHp(a), '不會溢出');
  assert((gh.state.supplies.gauze || 0) < 12 && (gh.state.supplies.largeKit || 0) === 2, `先用低階藥品，大型醫藥箱補了會溢出所以沒用（剩 ${gh.state.supplies.largeKit || 0}）`);
  // 飢餓時也能治療
  gh.state.resources.food = 0;
  gh.resources.lastStarvingMs = Date.now();
  const d = createSurvivor('丁', 'warrior', 10, 'rare');
  gh.state.survivors.push(d);
  gh.survivors.setHp(d, gh.survivors.maxHp(d) * 0.2);
  gh.state.supplies.painkiller = 2;
  const hs = gh.survivors.heal(d.id);
  assert(hs.ok, `飢餓時一樣可以治療（${hs.msg || hs.reason}）`);
}

// ---- 108. 攻打 NPC 失敗：守軍立即恢復（v19.21 只能一次打下） ----
{
  const { NPC_CONFIG, NPC_ASSAULT, NPC_REWARD_MUL } = await import('../src/config/npcs.js');
  const gn = Game.newGame({ playerName: 'N108', classId: 'warrior', lat: 25, lon: 121 });
  const n = { id: 'npc108', level: 33, wounded: 0, healAt: 0 };
  const full = gn.npcs.garrison(n, { assault: true }).length;
  const t0 = Date.now();
  // v19.21：據點只能一次打下：之前的傷亡不會削弱攻打時的守軍
  gn.npcs.assaultWound(n, 10, t0);
  assert(gn.npcs.garrison(n, { assault: true }).length === full, `攻打失敗擊倒的守軍不會保留到下次攻打（${full}→${gn.npcs.garrison(n, { assault: true }).length}）`);
  void NPC_CONFIG;
  void NPC_REWARD_MUL;
}

// ---- 109. 塑膠外殼較容易取得：出現機率提高、超市／住宅／學校有機會找到、回收站電子零件較多 ----
{
  const { pickSupply: ps, PLASTIC_SPOTS: spots } = await import('../src/systems/LootStock.js');
  const { SUPPLIES: SP } = await import('../src/config/supplies.js');
  let s1 = 11;
  const rnd = () => { s1 = (s1 * 16807) % 2147483647; return s1 / 2147483647; };
  const rate = (type, pred) => { let n = 0; for (let i = 0; i < 6000; i += 1) if (pred(ps('part', rnd, 1, type))) n += 1; return n / 6000; };
  const elecRec = rate('recycling', (k) => SP[k].tag === 'elec');
  const elecFac = rate('factory', (k) => SP[k].tag === 'elec');
  assert(elecRec > elecFac * 1.4, `資源回收站的電子零件比較多（${Math.round(elecRec * 100)}% vs ${Math.round(elecFac * 100)}%）`);
  const pl = rate('factory', (k) => k === 'plastic');
  assert(pl > 0.06, `塑膠外殼是常見的零件（${(pl * 100).toFixed(1)}%）`);
  assert(spots.supermarket > 0 && spots.residential > 0 && spots.school > 0, '超市、住宅、學校有機會找到塑膠外殼');
}

// ---- 110. 黑市交換：同價值 5 換 1（v13.3）、跨階 ×2、只能同階或低一階、★5 不開放、不到 1 個不換 ----
{
  const { EXCHANGE: EX } = await import('../src/systems/BlackMarketSystem.js');
  const gx = Game.newGame({ playerName: 'X110', classId: 'warrior', lat: 25, lon: 121 });
  const bm = gx.blackMarket;
  assert(EX.rate === 5, '黑市交換：同價值 5 換 1');
  const V = EX.value;
  const per1 = (V.valve / V.steelPlate) * 5;
  const per2 = (V.valve / V.spring) * 5 * 2;
  gx.state.supplies = { steelPlate: 400, spring: 1000, nail: 500, hinge: 1 };
  const q1 = bm.exchangeQuote('steelPlate', 'valve', 400);
  assert(q1.ok && q1.get === Math.floor(400 / per1 + 1e-9) && Math.abs(q1.per - per1) < 1e-9, `同階：依價值換算（鋼板 400 → 閥門 ${q1.get}，每個 ${per1}）`);
  const q2 = bm.exchangeQuote('spring', 'valve', 1000);
  assert(q2.ok && Math.abs(q2.per - per2) < 1e-9, `低一階：再 ×2（彈簧每 ${per2} 個換 1 個閥門）`);
  assert(!bm.exchangeQuote('nail', 'valve', 500).ok, '不能用低兩階的材料交換');
  assert(!bm.exchangeQuote('valve', 'spring', 10).ok, '不能用高階換低階');
  assert(!bm.exchangeable('precision') && !bm.exchangeable('kevlar'), '★5 最高階不開放');
  assert(!bm.exchangeQuote('nail', 'cotton', 100).ok, '零件與布料不能互換');
  assert(!bm.exchangeQuote('hinge', 'spring', 1).ok, '不到 1 個不能換');
  const r = bm.exchange('steelPlate', 'valve', 400);
  assert(r.ok && gx.state.supplies.valve === q1.get && gx.state.supplies.steelPlate === 400 - q1.used, `交換後倉庫正確（閥門 ${gx.state.supplies.valve}，鋼板 ${gx.state.supplies.steelPlate}）`);
  // 依配比表：比較缺的材料價值較高
  assert(V.valve > V.steelPipe && V.rubber > V.ironWire, `交換價值參考材料需求與掉落配比表（閥門 ${V.valve} > 鋼管 ${V.steelPipe}、橡膠 ${V.rubber} > 鐵絲 ${V.ironWire}）`);
}

// ---- v13.3：材料需求與掉落配比 ----
{
  const MB = await import('../src/systems/MaterialBalance.js');
  const { baseSupplyWeight: bw } = await import('../src/systems/LootStock.js');
  const mul = MB.balanceMultipliers(bw);
  const keep = new Set(MB.consumableMaterials());
  assert(Object.values(mul).every((m) => m >= MB.BALANCE.min - 1e-9 && m <= MB.BALANCE.max + 1e-9), '掉落倍率在 ×0.6～×2 之間');
  assert([...keep].every((k) => mul[k] >= 1 - 1e-9) && keep.has('plastic') && keep.has('nail'), '消耗品材料（子彈、藥品、修牆用）不會被降低');
  assert(mul.valve > 1.5 && mul.ironPlate < 0.8 && mul.sensor < 0.8, `需求高的材料掉落提高、需求低的降低（閥門 ×${mul.valve.toFixed(2)}、鐵板 ×${mul.ironPlate.toFixed(2)}、感測器 ×${mul.sensor.toFixed(2)}）`);
  const sc = MB.scarcity(bw);
  assert(sc.valve < 2.71 && sc.valve >= 1, `調整後閥門稀缺度下降（${sc.valve.toFixed(2)}）`);
}

// ---- 111. 快速換裝不會降低戰力；材料節約也套用到彈藥與藥品 ----
{
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gq = Game.newGame({ playerName: 'Q111', classId: 'warrior', lat: 25, lon: 121 });
  let drops = 0;
  for (let t = 0; t < 120; t += 1) {
    gq.state.survivors = gq.state.survivors.slice(0, 1);
    gq.equipment.items.length = 0;
    const sv = createSurvivor('q', ['warrior', 'scout', 'medic', 'engineer', 'farmer'][t % 5], 20, 'epic');
    gq.state.survivors.push(sv);
    for (let i = 0; i < 14; i += 1) gq.equipment.items.push({ ...gq.equipment.generate({ level: 10 + ((i * 3) % 25) }), loc: 'store' });
    gq.state.supplies = { ammo9: 500, shell12: 500, ammo556: 500, ammo762: 500, ammo308: 500, arrow: 500 };
    SLOT_KEYS.forEach((slot) => { const c = gq.equipment.items.find((i) => i.slot === slot); if (c) gq.equipment.equipRaw(sv.id, c.id); });
    const p0 = gq.survivors.stats(sv).power;
    gq.equipment.quickEquip(sv.id);
    if (gq.survivors.stats(sv).power < p0) drops += 1;
  }
  assert(drops === 0, `快速換裝不會降低戰力（120 次中降低 ${drops} 次）`);
  const base = gq.equipment.ammoCost('shell12', 10).plastic;
  gq.state.research.levels.c_cost = 10;
  gq.research.invalidate();
  const cut = gq.equipment.ammoCost('shell12', 10).plastic;
  assert(base === 10 && cut === 7, `材料節約 Lv10 套用到彈藥：10 批霰彈塑膠外殼 ${base}→${cut}`);
}

// ---- 112. 黑市子彈類數量 ×3（單價不變）----
{
  const { BLACK_MARKET: BMC } = await import('../src/systems/BlackMarketSystem.js');
  const { SUPPLIES } = await import('../src/config/supplies.js');
  const gb = Game.newGame({ playerName: 'B112', classId: 'warrior', lat: 25, lon: 121 });
  const ammo = [];
  for (let gen = 0; gen < 400 && ammo.length < 30; gen += 1) {
    for (let slot = 0; slot < BMC.slots; slot += 1) {
      const x = gb.blackMarket.good(slot, gen);
      if (x.kind === 'supply' && SUPPLIES[x.key]?.cat === 'ammo') ammo.push(x);
    }
  }
  assert(BMC.ammoQty === 90, '子彈類基礎數量為 90');
  assert(ammo.length > 0, '黑市會出現子彈');
  if (ammo.length) {
    const t1 = ammo.filter((x) => SUPPLIES[x.key].tier === 1);
    assert(!t1.length || t1.every((x) => x.qty >= 54), `★1 子彈每格至少 54 個（${t1.map((x) => x.qty).join('/')}）`);
    assert(ammo.every((x) => x.price === Math.max(1, Math.round(gb.blackMarket.supplyPrice(x.key) * x.qty * BMC.priceMul))), '單價不變，總價依數量計算');
  }
}

// ---- 113. 屍潮防守紀錄：夜裡重新整理不會讓擊殺歸零；天亮前離開，回來時補記防守成功與獎勵 ----
{
  const { BaseSiege } = await import('../src/systems/SiegeSystem.js');
  const gs = Game.newGame({ playerName: 'S113', classId: 'warrior', lat: 25, lon: 121 });
  gs.state.map.pois = fillPois([], 25, 121);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  gs.shelter.primary().facilities.wall.level = 10;
  setHour(gs, 23);
  const s1 = gs.siege.of();
  for (let i = 0; i < 1200; i += 1) { s1.update(0.1); gs.shelter.primary().wallHp = null; }
  const killsBefore = s1.nightKills;
  // 模擬重新整理：換一個新的屍潮物件（記憶體中的統計消失）
  const id = gs.shelter.primary().id;
  gs.siege.sieges.set(id, new BaseSiege(gs, id));
  const s2 = gs.siege.of();
  s2.update(0.1);
  assert(killsBefore > 0 && s2.nightKills >= killsBefore, `夜裡重新整理後擊殺數沿用（${killsBefore} → ${s2.nightKills}）`);
  // 模擬天亮前離開：再換一個新物件，直接到白天才回來
  gs.siege.sieges.set(id, new BaseSiege(gs, id));
  const logN = gs.state.defenseLog.length;
  setHour(gs, 9);
  gs.siege.of().update(0.1);
  const rec = gs.state.defenseLog[0];
  assert(gs.state.defenseLog.length === logN + 1 && rec.success && rec.kills >= killsBefore && rec.siege?.coins > 0, `回來時補記防守成功與獎勵（擊殺 ${rec?.kills}、金錢 ${rec?.siege?.coins}）`);
  gs.siege.of().update(0.1);
  assert(gs.state.defenseLog.length === logN + 1 && !gs.shelter.primary().nightStats, '同一晚只結算一次');
  // 被突破後重新整理：天亮時不會多出一筆「防守成功」
  gs.shelter.primary().nightStats = { night: 'x', kills: 5, recover: {}, wallStart: 100, breached: true, boss: null, waves: 2 };
  gs.siege.sieges.set(id, new BaseSiege(gs, id));
  const logM = gs.state.defenseLog.length;
  gs.siege.of().update(0.1);
  assert(gs.state.defenseLog.length === logM && !gs.shelter.primary().nightStats, '被突破的夜晚不會補記成防守成功');
}

// ---- 114. 剛開遊戲、還沒讀到共用 NPC 資料時，保留存檔裡的 NPC（不會先顯示錯的等級再突然下降）----
{
  const gn = Game.newGame({ playerName: 'N114', classId: 'warrior', lat: 25, lon: 121 });
  gn.state.map.pois = fillPois([], 25, 121);
  gn.shelter.establish(gn.state.map.pois.find((p) => gn.shelter.canEstablish(p).ok));
  await npcFill(gn);
  const saved = gn.npcs.list.map((n) => `${n.ident}:${n.level}`).join(',');
  Object.defineProperty(gn.shared, 'online', { get: () => true, configurable: true }); // 模擬連線中
  assert(gn.npcs.list.length > 0, '有存檔裡的 NPC');
  if (gn.npcs.list.length) {
    gn.shared.listedAt = {};
    gn.npcs.createdAt = Date.now();
    gn.npcs.list.forEach((n) => { n.level = 99; });
    assert(gn.npcs.waitingShared() && gn.npcs.fillSlots(Date.now(), { silent: true }) === 0 && gn.npcs.list.every((n) => n.level === 99), '還沒讀到共用 NPC 資料時，先保留存檔裡的 NPC');
    gn.shared.listedAt.npc = Date.now();
    assert(!gn.npcs.waitingShared(), '讀到共用資料後照常更新 NPC');
  }
  void saved;
}

// ---- 115. 戰鬥結束後生命低於 70%：從藥品欄吃藥補到不溢出 ----
{
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gh = Game.newGame({ playerName: 'H115', classId: 'warrior', lat: 25, lon: 121 });
  const sv = createSurvivor('傑', 'engineer', 20, 'rare');
  gh.state.survivors.push(sv);
  const max = gh.survivors.maxHp(sv);
  gh.survivors.setHp(sv, max * 0.43);
  sv.loadout = { ammo: null, med: { key: 'vitamin', qty: 10 } };
  const r1 = gh.survivors.postBattleHeal(sv);
  const hp1 = gh.survivors.hpOf(sv);
  const heal = gh.survivors.healAmount(sv, 'vitamin');
  assert(r1 && hp1 <= max + 1e-6 && hp1 + heal > max && sv.loadout.med.qty < 10, `生命 43% 戰後吃維他命補到不溢出（${Math.round(hp1)}/${Math.round(max)}，剩 ${sv.loadout.med.qty} 個）`);
  gh.survivors.setHp(sv, max * 0.75);
  const q = sv.loadout.med.qty;
  assert(!gh.survivors.postBattleHeal(sv) && sv.loadout.med.qty === q, '生命還有 70% 以上時不吃藥');
}

// ---- 116. 文明度新增 550 之後的階段（屍潮最多仍為 6 波）----
{
  const gt = Game.newGame({ playerName: 'T116', classId: 'warrior', lat: 25, lon: 121 });
  const c = gt.civilization;
  const at = (v) => { c.value = () => v; return { t: c.tier(), w: c.maxWaves ? c.maxWaves() : null }; };
  const a = at(1609);
  assert(a.t.name === '黎明之國' && a.t.next?.min === 2000, `文明度 1609 為「黎明之國」，下一階段 2000（${a.t.name}）`);
  const z = at(5000);
  assert(z.t.name === '重生紀元' && !z.t.next, '文明度 2800 以上為最高階段「重生紀元」');
  const waves = [600, 1000, 1609, 2500, 5000].map((v) => { c.value = () => v; return gt.siege.of ? gt.siege.of()?.maxWaves?.() : null; }).filter((x) => x != null);
  assert(waves.every((w) => w <= 6), `新文明之後每晚最多仍為 6 波（${waves.join('/')}）`);
}

// ---- 117. 共用物件清單被伺服器上限截斷時改為合併：已知的紀錄（例如已搜空的地點）不會時有時無 ----
{
  const { OBJ_LIST_LIMIT } = await import('../src/multiplayer/SharedWorld.js');
  const gw = Game.newGame({ playerName: 'W117', classId: 'warrior', lat: 25, lon: 121 });
  const sh = gw.shared;
  const now = Date.now();
  const mk = (i, ver = 1) => ({ kind: 'poi', id: `p${i}`, lat: 25, lon: 121, data: { e: now - 1000 }, ver, updatedAt: now });
  sh.replace(['poi'], [mk('empty')]);
  assert(!!sh.get('poi', 'pempty'), '讀到已搜空的地點紀錄');
  // 下一次同步回傳了 500 筆（達上限、被截斷），剛好沒有包含這一筆
  sh.replace(['poi'], Array.from({ length: OBJ_LIST_LIMIT }, (_, i) => mk(i)));
  assert(!!sh.get('poi', 'pempty'), '清單被截斷時保留已知的紀錄（不會讓已搜空的地點又變成可探索）');
  // 沒有被截斷時照常以伺服器結果為準
  sh.replace(['poi'], [mk(1)]);
  assert(!sh.get('poi', 'pempty') && !!sh.get('poi', 'p1'), '沒有截斷時以伺服器結果為準');
  // 已知的版本較新時不會被舊資料蓋掉
  sh.replace(['poi'], [mk('v', 5)]);
  sh.replace(['poi'], [mk('v', 3)]);
  assert(sh.cache.get(sh.key('poi', 'pv')).ver === 5, '伺服器回傳較舊的版本時保留較新的');
}

// ---- 118. 地圖頁屍潮提示：入夜後整晚顯示波數與剩餘波數，結束或被突破後顯示「今夜屍潮已結束」直到天亮 ----
{
  const gs = Game.newGame({ playerName: 'S118', classId: 'warrior', lat: 25, lon: 121 });
  gs.state.map.pois = fillPois([], 25, 121);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  gs.shelter.primary().facilities.wall.level = 10;
  setHour(gs, 9);
  const s = gs.siege.of();
  s.update(0.1);
  assert(s.nightState() === null, '白天沒有屍潮狀態');
  setHour(gs, 23);
  s.update(0.1);
  const w = s.nightState();
  assert(w?.state === 'wait' && w.maxWaves === s.maxWaves() && w.nextIn > 0, `入夜後第一波來襲前顯示倒數（${w?.state}）`);
  const seen = new Set();
  for (let i = 0; i < 20000 && s.nightState()?.state !== 'done'; i += 1) { s.update(0.1); gs.shelter.primary().wallHp = null; seen.add(s.nightState()?.state); if (s.waveLeft <= 0) s.zombies.length = 0; }
  const atk = seen.has('attack');
  assert(atk && s.nightState()?.state === 'done', `經歷進攻後顯示今夜結束（${[...seen].join(',')}）`);
  // 被突破：記錄波數並顯示到天亮
  const b = gs.shelter.primary();
  delete b.nightStats; s.wave = 2; s.breach();
  const br = s.nightState();
  assert(br?.state === 'broke' && br.wave === 2, `防線被突破後顯示被突破的波數（${br?.state} ${br?.wave}）`);
}

// ---- 119. 玩家突襲：駐守人員依公開的真實能力應戰（不限人數），戰報列出雙方等級、戰力與攻擊歷程 ----
{
  const { WorldSync: WS9, cleanPlayer: cp9 } = await import('../src/multiplayer/WorldSync.js');
  const { createSurvivor: cs9 } = await import('../src/core/GameState.js');
  const mk9 = (name, lon) => {
    const x = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon });
    x.state.map.pois = fillPois([], 25, lon);
    x.shelter.establish(x.state.map.pois.find((p) => x.shelter.canEstablish(p).ok));
    return x;
  };
  const V = mk9('V9', 121.02);
  V.shelter.primary().wallHp = 0;
  for (let i = 0; i < 9; i += 1) {
    const s = cs9(`守${i}`, 'warrior', 25, 'epic'); s.job = 'guard'; V.state.survivors.push(s);
    ['weapon', 'melee', 'helmet', 'armor', 'legs', 'gloves', 'boots'].forEach((type) => { try { const it = V.equipment.generate({ level: 25, type, rarity: 'epic' }); V.equipment.items.push({ ...it, loc: 'store' }); V.equipment.equipRaw(s.id, it.id); } catch {} });
  }
  const pres = WS9.prototype.presence.call({ game: V });
  const pb = pres.bases[0];
  const NG = V.territory.garrison(V.shelter.primary()).count;
  assert(NG >= 9 && pb.guardUnits.length === NG && pb.guardUnits[0].maxHp === Math.round(V.survivors.stats(V.state.survivors.find((x) => x.name === pb.guardUnits[0].name)).hp), `公開全部駐守人員的真實能力（${pb.guardUnits.length}/${NG}）`);
  assert(JSON.stringify(pres).length < 32768, `公開資料大小在上限內（${JSON.stringify(pres).length}）`);
  const other = cp9({ id: 'V9', ...pres });
  assert(other.bases[0].guardUnits.length === NG, '讀取時保留駐守人員數值');
  const C = mk9('C9', 121.0);
  C.world = { others: [other] };
  const zone = C.territory.zones().find((z) => z.id === 'V9#0');
  const foes = C.territory.defenders(zone, 20);
  assert(foes.length === NG && foes[0].maxHp === pb.guardUnits[0].maxHp && !foes[0].ally, `突襲時駐守人員全部以真實能力應戰（${foes.length}）`);
  // 攻擊方：1 名普通隊員打不贏 9 名罕見裝備的駐守人員
  const a = cs9('攻1', 'warrior', 25, 'rare'); C.state.survivors.push(a);
  let sent = null;
  C.territory.send = async (_to, type, data) => { if (type === 'attack') sent = data; return true; };
  const exp = { poiId: 'pvp:V9#0', memberIds: [a.id], endAt: Date.now(), travelEvents: [], cargo: 40 };
  const rep = C.territory.resolvePvp(exp);
  assert(!rep.success, '1 人打不贏 9 名駐守人員');
  assert(rep.events.some((e) => e.includes('對方駐守：') && e.includes('Lv25') && e.includes('合計戰力')), '戰報列出對方駐守人員的等級與戰力');
  assert(rep.events.some((e) => e.includes('我方出戰：')) && rep.events.some((e) => e.includes('造成')), '戰報列出我方戰力與每人戰果');
  assert(rep.battleIds?.length === 1 && C.combat.battle(rep.battleIds[0])?.log?.length > 0, '戰報附上逐筆攻擊歷程');
  assert(sent?.atkN === 1 && sent.atkPower > 0 && JSON.stringify(sent).length < 2000, '通知對方我方人數與戰力');
  V.territory.handleEvents([{ from: 'C9', fromName: 'C9', type: 'attack', data: sent }]);
  assert(V.state.defenseLog[0].note.includes('對方出戰 1 人'), `被突襲方的防守紀錄寫入對方人數與戰力（${V.state.defenseLog[0].note}）`);
  // 舊版玩家（沒有公開駐守數值）：以掠奪者代替，突襲時不限 6 人
  const old = cp9({ id: 'O9', ...pres, bases: pres.bases.map((b) => ({ ...b, guardUnits: undefined, guards: 9 })) });
  C.world = { others: [old] };
  const oz = C.territory.zones().find((z) => z.id === 'O9#0');
  assert(C.territory.defenders(oz, 20).length === 9 && C.territory.defenders(oz).length === 6, '舊版資料以掠奪者代替：突襲不限人數、經過警戒範圍仍為 6 人');
}

// ---- 120. 分頁切到背景時屍潮不會暫停：一次補算較長的時間，波次照常推進 ----
{
  const gs = Game.newGame({ playerName: 'S120', classId: 'warrior', lat: 25, lon: 121 });
  gs.state.map.pois = fillPois([], 25, 121);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  gs.shelter.primary().facilities.wall.level = 15;
  gs.civilization.maxWaves = () => 4;
  setHour(gs, 23);
  const s = gs.siege.of();
  s.update(0.1);
  assert(s.wave === 0, '入夜時第一波還沒來');
  s.update(120);
  assert(s.wave >= 2, `一次補算 120 秒後波次照常推進（第 ${s.wave} 波）`);
  assert(Math.abs(s.clock - 120.1) < 0.01, '模擬時鐘跟著補算推進');
{
  const { clock } = await import('../src/ui/ZombieRaceView.js');
  assert(clock((6 * 3600 + 59 * 60 + 58) * 1000) === '06:59:58' && clock(-5) === '00:00:00', '殭屍競賽報名倒數顯示為 HH:MM:SS，過了截止顯示 00:00:00');
}

// v19.7：建築與研究每一級都要有效果
{
  const { FACILITIES: FA, FACILITY_MAX_LEVEL: FML } = await import('../src/config/facilities.js');
  const { RESEARCH: RS, effectText: rsText } = await import('../src/config/research.js');
  const deadF = [];
  Object.entries(FA).forEach(([id, f]) => {
    if (typeof f.effectText !== 'function') return;
    const max = f.maxLevel || FML;
    for (let lv = 2; lv <= max; lv += 1) if (String(f.effectText(lv)) === String(f.effectText(lv - 1))) deadF.push(`${f.name} Lv${lv}`);
  });
  assert(!deadF.length, `每座建築每一級都有效果（${deadF.join('、') || '無'}）`);
  const deadR = [];
  Object.entries(RS).forEach(([id, d]) => {
    for (let lv = 2; lv <= d.maxLevel; lv += 1) if (String(rsText(id, lv)) === String(rsText(id, lv - 1))) deadR.push(`${d.name} Lv${lv}`);
  });
  assert(!deadR.length, `每項研究每一級都有效果（${deadR.join('、') || '無'}）`);
  const BC = await import('../src/config/broadcast.js');
  assert(BC.bcEarlyMs(5) === 15 * 60000 && BC.bcEarlyMs(6) === 20 * 60000 && BC.bcCmAdd(7) === 1 && BC.bcCmAdd(8) === 2
    && BC.bcRepMul(11) === 1.15 && BC.bcRepMul(12) === 1.25 && BC.bcRallyMul(13) === 1 && BC.bcRallyMul(14) === 1.05 && BC.bcRallyMul(15) === 1.1,
  '廣播塔 Lv6 提早 20 分鐘、Lv8 委託 +2、Lv12 聲望 +25%、Lv14 集結 +5%、Lv15 +10%');
  assert(RS.v_garage.maxLevel === 7 && RS.c_level.maxLevel === 10 && RS.r_level.maxLevel === 4, '車庫擴建 7 級、精工 10 級、老手 4 級');
  // v19.7：基因改造
  {
    const { Game: GG } = await import('../src/core/Game.js');
    const { GENE: GN } = await import('../src/config/gene.js');
    const { MAX_SURVIVOR_LEVEL: MXL } = await import('../src/config/survivors.js');
    const gg = GG.newGame({ playerName: 'gene', classId: 'warrior', lat: 25.04, lon: 121.52 });
    gg.shelter.hasShelter = () => true; // 測試用：視為已有避難所
    const sv = gg.survivors.leader();
    sv.status = 'idle';
    assert(!gg.survivors.canGene(sv).ok, '未滿級不能基因改造');
    sv.level = MXL; sv.xp = 0;
    gg.state.player.coins = GN.cost.coins * 3;
    gg.zpen.st.items.tissue = GN.cost.tissue * 3; gg.zpen.st.items.serum = GN.cost.serum * 3;
    const p0 = gg.survivors.stats(sv);
    // 已報名地下感染區：改造時自動取消
    let cancelled = 0;
    gg.dungeon.pendingDungeon = () => (cancelled ? null : 'subway');
    gg.dungeon.cancel = async () => { cancelled += 1; return { ok: true }; };
    const t0 = Date.now();
    const r = await gg.survivors.startGene(sv.id, t0);
    assert(r.ok && cancelled === 1 && sv.geneJob?.to === 1 && sv.geneJob.endAt === t0 + GN.hoursPerStar * 3600000, `開始基因改造：自動取消地下感染區報名，第 1 星 ${GN.hoursPerStar} 小時（${r.reason || ''}）`);
    assert(gg.state.player.coins === GN.cost.coins * 2 && gg.zpen.item('tissue') === GN.cost.tissue * 2 && gg.zpen.item('serum') === GN.cost.serum * 2, '基因改造扣除金錢、變異組織、突變血清');
    assert(!gg.survivors.isAvailable(sv) && !gg.survivors.setJob(sv.id, 'guard').ok && !gg.survivors.canGene(sv).ok, '改造中不能出門、指派工作或重複改造');
    gg.survivors.updateGene(t0 + GN.hoursPerStar * 3600000 - 1, true);
    assert(sv.level === MXL && sv.geneJob, '時間沒到不會完成');
    gg.survivors.updateGene(t0 + GN.hoursPerStar * 3600000, true);
    const p1 = gg.survivors.stats(sv);
    assert(sv.level === 1 && sv.xp === 0 && sv.gene === 1 && !sv.geneJob && gg.survivors.activeSkills(sv).length >= 3, `改造完成：回到 Lv1、經驗歸零、星數 1、技能保留（技能 ${gg.survivors.activeSkills(sv).length}）`);
    const hi0 = gg.survivors.stats({ ...sv, level: MXL, gene: 0 });
    const hi1 = gg.survivors.stats({ ...sv, level: MXL, gene: 1 });
    assert(Math.abs(hi1.atk / hi0.atk - 1.02) < 0.005 && Math.abs(hi1.hp / hi0.hp - 1.02) < 0.005 && Math.abs(hi1.crit / hi0.crit - 1.02) < 1e-6 && Math.abs(hi1.dodge / hi0.dodge - 1.02) < 1e-6, '基因改造 1 星：生命、攻擊、暴擊、閃避 +2%');
    assert(p1.power < p0.power, '改造後回到 Lv1，戰力下降');
    sv.level = MXL;
    const r2 = await gg.survivors.startGene(sv.id, t0);
    assert(r2.ok && sv.geneJob.endAt === t0 + 2 * GN.hoursPerStar * 3600000, '第 2 星需要 8 小時');
    sv.gene = GN.maxStars; delete sv.geneJob;
    assert(!gg.survivors.canGene(sv).ok, `最多改造 ${GN.maxStars} 次`);
  }
  // v19.7：寵物素質
  {
    const { Game: GP } = await import('../src/core/Game.js');
    const { PET_APT: PA, PET_APT_ODDS: PO, PET_SPECIES: PS } = await import('../src/config/pets.js');
    const gp = GP.newGame({ playerName: 'apt', classId: 'warrior', lat: 25.04, lon: 121.52 });
    const P = gp.pets;
    const pt = P.roll('danger');
    assert(Object.keys(pt.apt).join() === Object.keys(PS[pt.species].stats).join() && Object.values(pt.apt).every((a) => PA[a]), `寵物兩項能力各有天生素質（${JSON.stringify(pt.apt)}）`);
    const mean = Object.entries(PO).reduce((t, [k, w]) => t + PA[k] * w, 0) / Object.values(PO).reduce((t, w) => t + w, 0);
    assert(Math.abs(mean - 1) < 0.02, `寵物素質平均倍率約 1（${mean.toFixed(3)}）`);
    const old = { species: 'wolf', rarity: 'legendary', level: 30, name: 'x' };
    const sB = P.stats(old);
    const sS = P.stats({ ...old, apt: { atkPct: 'S', crit: 'D' } });
    assert(P.apt(old, 'atkPct') === 'B' && Math.abs(sS.atkPct / sB.atkPct - 1.15) < 1e-9 && Math.abs(sS.crit / sB.crit - 0.85) < 1e-9, '舊寵物素質視為 B；S ×1.15、D ×0.85');
    const sk1 = JSON.stringify(P.skills(old)); const sk2 = JSON.stringify(P.skills({ ...old, apt: { atkPct: 'S', crit: 'S' } }));
    assert(sk1 === sk2, '寵物技能強度不受素質影響');
    const put = P.put({ ...old, id: 'pz', apt: { atkPct: 'S', crit: 'X', hpPct: 'S' } }, true);
    assert(put.apt.atkPct === 'S' && put.apt.crit === 'B' && !('hpPct' in put.apt), '交易轉移時保留素質並清掉不合法資料');
  }
  // 舊存檔：超過新上限的等級降回上限並退還材料
  const { clampResearchLevels } = await import('../src/core/SaveManager.js');
  const { researchCost: rc } = await import('../src/config/research.js');
  const dm = { player: {}, resources: {}, research: { levels: { v_garage: 15, c_level: 12, r_level: 3 }, active: { id: 'c_level', level: 13, cost: { parts: 5 } }, queue: [{ id: 'v_garage', level: 16, cost: { parts: 7 } }, { id: 'r_level', level: 4, cost: { parts: 1 } }] }, log: [] };
  const want = {};
  const addW = (c) => Object.entries(c).forEach(([k, n]) => { want[k] = (want[k] || 0) + n; });
  for (let i = 8; i <= 15; i += 1) addW(rc('v_garage', i));
  for (let i = 11; i <= 12; i += 1) addW(rc('c_level', i));
  addW({ parts: 12 });
  clampResearchLevels(dm);
  const lv = dm.research.levels;
  assert(lv.v_garage === 7 && lv.c_level === 10 && lv.r_level === 3 && dm.research.active === null
    && dm.research.queue.length === 1 && dm.research.queue[0].id === 'r_level' && dm.log[0]?.msg.includes('退還'),
  `研究上限降低：等級降回上限、超過上限的進行中與排隊研究移除（${JSON.stringify(lv)}）`);
  const have = (k) => (k === 'parts' ? dm.player.parts : k === 'coins' ? dm.player.coins : (dm.resources[k] ?? dm.supplies?.[k])) || 0;
  const ok = Object.entries(want).every(([k, n]) => Math.abs(have(k) - Math.round(n)) <= 1);
  assert(ok, '多升的研究等級材料全額退還');
}
}

// ---- 123. 脫胎換骨還你漂漂重生器：超渡（洗鍊素質）、鎖定、費用、越洗越貴、快樂重生／還你原形、就是要鎖你取得 ----
{
  const { REBIRTH: RB, LOCK_ITEM: LI } = await import('../src/config/rebirth.js');
  const { SaveManager: SM } = await import('../src/core/SaveManager.js');
  const { createSurvivor: cs } = await import('../src/core/GameState.js');
  const gr = Game.newGame({ playerName: 'R123', classId: 'warrior', lat: 25, lon: 121 });
  gr.state.map.pois = fillPois([], 25, 121);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  const base = gr.shelter.primary();
  assert(base.facilities.rebirth?.level === 0, '新避難所有重生器（Lv0）');
  assert(!gr.shelter.canUpgradeFacility(base, 'rebirth').ok && /研究中心 Lv4/.test(gr.shelter.canUpgradeFacility(base, 'rebirth').reason), '重生器需要研究中心 Lv4');
  const sv = cs('洗洗', 'warrior', 20, 'rare'); gr.state.survivors.push(sv);
  assert(!gr.rebirth.canWash(sv).ok, '沒有重生器不能超渡');
  assert(!gr.rebirth.canWash(gr.survivors.leader()).ok, '首領不能超渡');
  base.facilities.rebirth.level = 1;
  gr.state.player.coins = 100000;
  assert(gr.rebirth.cost(sv) === Math.round(400 * 2.5 * 3 * (1 - 0.03)), `精良 Lv20 費用（${gr.rebirth.cost(sv)}）`);
  assert(!gr.rebirth.canWash(sv, ['hp']).ok, '沒有就是要鎖你不能鎖');
  gr.rebirth.addLocks(3);
  assert(!gr.rebirth.canWash(sv, ['hp', 'atk']).ok, '重生器 Lv1 只能鎖 1 種');
  const q0 = { ...sv.quality };
  const c1 = gr.rebirth.cost(sv, 1);
  const r1 = gr.rebirth.wash(sv.id, ['hp']);
  assert(r1.ok && r1.after.hp === q0.hp && gr.rebirth.locks() === 2 && gr.state.player.coins === 100000 - c1, '超渡：鎖住的素質不變、扣費與消耗就是要鎖你');
  assert(JSON.stringify(sv.quality) === JSON.stringify(q0), '選擇前素質還沒改變');
  gr.rebirth.decide(sv.id, false);
  assert(JSON.stringify(sv.quality) === JSON.stringify(q0), '還你原形：維持原本素質');
  assert(gr.rebirth.cost(sv) === Math.round(400 * 2.5 * 3 * 1.2 * 0.97), '同一位倖存者當天第 2 次 +20%');
  const r2 = gr.rebirth.wash(sv.id, [], () => 0.9);
  gr.rebirth.decide(sv.id, true);
  assert(r2.ok && JSON.stringify(sv.quality) === JSON.stringify(r2.after), '快樂重生：套用新素質');
  assert(gr.rebirth.cost(sv) === Math.round(400 * 2.5 * 3 * 1.4 * 0.97), '第 3 次 +40%');
  sv.wash = { day: '2000-01-01', n: 9 };
  assert(gr.rebirth.cost(sv) === Math.round(400 * 2.5 * 3 * 0.97), '隔天重置');
  base.facilities.rebirth.level = 6;
  assert(gr.rebirth.lockSlots() === 2 && gr.rebirth.canWash(sv, ['hp', 'atk']).ok, '重生器 Lv6 可鎖 2 種');
  base.facilities.rebirth.level = 14;
  assert(gr.rebirth.lockSlots() === 2, '重生器 Lv14 仍可鎖 2 種');
  base.facilities.rebirth.level = 15;
  const lk0 = gr.state.player.locks; gr.state.player.locks = 3;
  assert(gr.rebirth.lockSlots() === 3 && gr.rebirth.canWash(sv, ['hp', 'atk', 'def']).ok, 'v19.11：重生器 Lv15 可鎖 3 種');
  gr.state.player.locks = lk0;
  base.facilities.rebirth.level = 6;
  gr.state.research.levels = { ...(gr.state.research.levels || {}), r_eugen: 5, r_gene: 10 };
  gr.research._cache = null;
  const r3 = gr.rebirth.wash(sv.id, [], () => 0);
  assert(r3.ok && Object.values(r3.after).every((v) => v >= 10), `優生學滿級保底 10%（${JSON.stringify(r3.after)}）`);
  gr.rebirth.decide(sv.id, false);
  assert(Math.abs(gr.rebirth.discount() - 0.48) < 1e-9 && RB.maxDiscount === 0.7, `重生器 Lv6（−18%）＋基因調理滿級（−30%）＝ −48%，上限 −70%（${gr.rebirth.discount()}）`);
  // 搜索掉落率
  assert(gr.rebirth.rollSearch('normal', () => 0.0039) === 1 && gr.rebirth.rollSearch('normal', () => 0.0041) === 0, '一般區每棟 0.4%');
  assert(gr.rebirth.rollSearch('abyss', () => 0.0119) === 1 && gr.rebirth.rollSearch('abyss', () => 0.0121) === 0, '深淵區 ×3');
  assert(gr.rebirth.infectDrop(1) === 1 && gr.rebirth.infectDrop(3) === 2, '重度感染據點 1 個、3 人以上 2 個');
  // 黑市特殊品
  const coins0 = gr.state.player.coins;
  const b1 = gr.rebirth.buyLocks(2);
  assert(b1.ok && gr.state.player.coins === coins0 - 2 * LI.bmPrice && gr.rebirth.bmLeft() === 3, '黑市特殊品 1 萬一個、每天 5 個');
  assert(!gr.rebirth.buyLocks(4).ok, '超過每日限購不能買');
  // 存檔：就是要鎖你與重生器保留；舊存檔補上
  const old = JSON.parse(JSON.stringify(gr.state));
  old.version = 27; delete old.player.locks; delete old.bases[0].facilities.rebirth;
  const mig = SaveManager.migrate(old);
  assert(mig.player.locks === 0 && mig.bases[0].facilities.rebirth?.level === 0, '舊存檔補上就是要鎖你（0）與重生器 Lv0');
}

// ---- 124. 外出中的倖存者依任務顯示狀態（集結中、攻打中…），一般探索顯示探索中 ----
{
  const { outLabel } = await import('../src/ui/components.js');
  const go = Game.newGame({ playerName: 'O124', classId: 'warrior', lat: 25, lon: 121 });
  const lead = go.survivors.leader();
  go.state.expeditions = [{ id: 'x', kind: 'rally', memberIds: [lead.id] }];
  assert(outLabel(go, lead).includes('集結中') && outLabel(go, lead).includes('rally-flag'), '集結隊伍顯示戰旗＋集結中');
  go.state.expeditions = [{ id: 'x', kind: 'explore', memberIds: [lead.id] }];
  assert(outLabel(go, lead).endsWith(' 探索中') && outLabel(go, lead).startsWith('<img '), '一般探索顯示探索中（v18.13：前面加上探索中徽章）');
  go.state.expeditions = [];
}

// ---- 125. 其他玩家的集結隊伍：對方離線時依共用集結資料的交戰時間計算返程，回到家後不再顯示 ----
{
  const { WorldSync: WS5, cleanPlayer: cp5 } = await import('../src/multiplayer/WorldSync.js');
  const gw = Game.newGame({ playerName: 'W125', classId: 'warrior', lat: 25, lon: 121 });
  const now = Date.now();
  const raw = { id: 'p1', name: 'Y', bases: [{ lat: 25, lon: 121, name: 'b', primary: true, size: 'small' }],
    trips: [{ id: 't', from: { lat: 25, lon: 121 }, to: { lat: 25.01, lon: 121 }, startAt: now - 3600e3, endAt: now + 20 * 3600e3, travelMs: 600e3, searchMs: 0, members: 4, target: 'NPC', rally: 'r1' }] };
  const p = cp5(raw);
  assert(p.trips[0].rally === 'r1', '公開資料保留集結編號');
  gw.rally.get = () => ({ id: 'r1', status: 'done', fightAt: now - 1800e3 });
  WS5.prototype.fixRallyTrips.call({ game: gw }, [p], now);
  assert(!p.trips.length, '集結已交戰且返程時間已過：不再顯示（不會一直停在返程中）');
  const p2 = cp5(raw);
  gw.rally.get = () => ({ id: 'r1', status: 'done', fightAt: now - 300e3 });
  WS5.prototype.fixRallyTrips.call({ game: gw }, [p2], now);
  assert(p2.trips.length === 1 && p2.trips[0].endAt === now - 300e3 + 600e3, '返程中：依交戰時間＋路程計算回家時間');

  // v12.1：有集結點的集結，交戰前不顯示各隊（由集結圖示統一顯示），打完才從目標返程
  const mkp = () => ({ id: 'q', name: 'Q', trips: [{ id: 't', from: { lat: 25, lon: 121 }, to: { lat: 25.01, lon: 121 }, startAt: now - 100e3, endAt: now + 20 * 3600e3, travelMs: 600e3, searchMs: 0, members: 4, target: 'NPC', rally: 'r2' }] });
  const p3 = mkp();
  gw.rally.get = () => ({ id: 'r2', status: 'departed', home: { lat: 25, lon: 121 }, fightAt: now + 60e3 });
  WS5.prototype.fixRallyTrips.call({ game: gw }, [p3], now);
  const p4 = mkp();
  gw.rally.get = () => ({ id: 'r2', status: 'done', home: { lat: 25, lon: 121 }, fightAt: now - 60e3 });
  WS5.prototype.fixRallyTrips.call({ game: gw }, [p4], now);
  const { rallyTripView: RTV } = await import('../src/multiplayer/WorldSync.js');
  const dMarch = { id: 'r2', status: 'departed', home: { lat: 25, lon: 121 }, fightAt: now + 60e3 };
  const dDone = { id: 'r2', status: 'done', home: { lat: 25, lon: 121 }, fightAt: now - 60e3 };
  assert(p3.trips.length === 1 && RTV(p3.trips[0], dMarch, now) === null, '其他玩家看到的集結：行軍時不顯示各隊（只有集結戰旗），資料保留');
  const v4 = RTV(p4.trips[0], dDone, now);
  assert(v4 && tripProgress(v4, now).phase === 'returning', '打完各隊從目標返程');
  assert(RTV(p3.trips[0], dDone, now) && tripProgress(RTV(p3.trips[0], dDone, now), now).phase === 'returning', '同一份資料在交戰結束後立刻顯示返程（不用等下一次同步）');
  assert(RTV(p4.trips[0], dDone, now + 700e3) === null, '回到家後不再顯示');
}

// ---- 126. 白天高危區也有風險：遭遇率、殭屍等級、生命與攻擊依區域提高（一般區不變） ----
{
  const { DAY_ZONE: DZ } = await import('../src/config/enemies.js');
  const { zoneAt: za } = await import('../src/config/zones.js');
  const { TIME_PHASES: TP } = await import('../src/config/timePhases.js');
  const gd = Game.newGame({ playerName: 'D126', classId: 'warrior', lat: 25, lon: 121.5 });
  const spots = {};
  for (let i = 0; i < 4000 && Object.keys(spots).length < 6; i += 1) { const lat = 25 + (i % 63) * 0.0021; const lon = 121.5 + Math.floor(i / 63) * 0.0021; const z = za(lat, lon); if (!spots[z.id]) spots[z.id] = { lat, lon }; }
  const lv = (id, ph) => gd.zombies.buildingLevel({ id: 'p', type: 'factory', ...spots[id] }, ph);
  assert(spots.lethal && spots.normal, '找到測試用的區域座標');
  const lethalDay = lv('lethal', TP.day);
  DZ.level.lethal = 0;
  const lethalPlain = lv('lethal', TP.day);
  DZ.level.lethal = 4;
  assert(lethalDay === lethalPlain + 4, `致死區白天殭屍 +4 級（${lethalPlain} → ${lethalDay}）`);
  const m = (id, ph) => gd.exploration.encounterMul({ phase: ph, zone: za(spots[id].lat, spots[id].lon) });
  DZ.stat.lethal = 1; const base = m('lethal', TP.day).hp; DZ.stat.lethal = 1.2;
  assert(Math.abs(m('lethal', TP.day).hp / base - 1.2) < 1e-9, '致死區白天殭屍生命 ×1.2');
  assert(DZ.stat.normal === 1 && DZ.level.normal === 0 && DZ.encounter.normal === 1, '一般區白天不變');
  assert(DZ.encounter.lethal === 1.6 && DZ.encounter.abyss === 2 && DZ.stat.abyss === 1.3, '白天遭遇率與強化倍率');
}

// ---- 127. 集結／協防／駐守的公開戰鬥數值：保留技能、吸血、藥品欄，攻擊與生命不再被壓低（與自己出戰相同） ----
{
  const { AssistSystem: AS } = await import('../src/systems/AssistSystem.js');
  const { createSurvivor: cs } = await import('../src/core/GameState.js');
  const gu = Game.newGame({ playerName: 'U127', classId: 'warrior', lat: 25, lon: 121 });
  const sv = cs('強者', 'warrior', 30, 'legendary'); gu.state.survivors.push(sv);
  const base = gu.survivors.stats.bind(gu.survivors);
  gu.survivors.stats = (x, ...a) => { const st = base(x, ...a); return x === sv ? { ...st, atk: 9000, hp: 40000, lifeSteal: 0.05 } : st; };
  const d = AS.unitData(gu, sv, 0);
  const u = AS.unitOf({ id: 'p', name: 'P' }, d);
  assert(u.atk === 9000 && u.maxHp === 40000, `高攻擊、高生命不會被壓低（攻擊 ${u.atk}、生命 ${u.maxHp}）`);
  assert(u.skills.cleaveChance > 0 && u.lifeSteal === 0.05, '保留技能（橫掃）與吸血');
  const r = gu.combat.simulate([], [gu.combat.createEnemy('walker', 1)], { allies: [u], record: false });
  assert(r.victory, '集結隊員以完整能力出戰');
}

// ---- 128. 驅逐倖存者：彈藥欄、藥品欄歸還倉庫；彈藥一律自動補給遠程武器的子彈、藥品一律自動補給 ----
{
  const { createSurvivor: cs } = await import('../src/core/GameState.js');
  const gq = Game.newGame({ playerName: 'Q128', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  const sv = cs('走人', 'warrior', 5, 'common'); gq.state.survivors.push(sv); sv.status = 'idle';
  sv.loadout = { ammo: { key: 'ammo9', qty: 40 }, med: { key: 'bandage', qty: 7 } };
  const a0 = gq.state.supplies.ammo9 || 0; const b0 = gq.state.supplies.bandage || 0;
  assert(gq.survivors.dismiss(sv.id).ok, '可以驅逐');
  assert(gq.state.supplies.ammo9 === a0 + 40 && gq.state.supplies.bandage === b0 + 7, `驅逐時彈藥欄、藥品欄歸還倉庫（${gq.state.supplies.ammo9 - a0}／${gq.state.supplies.bandage - b0}）`);
  const lead = gq.survivors.leader();
  const gun = gq.equipment.generate({ level: 5, model: 'm1911', rarity: 'common' });
  gq.equipment.items.push({ ...gun, loc: 'store' }); gq.equipment.equipRaw(lead.id, gun.id);
  assert(gq.survivors.supplyRules(lead).ammo === 'ammo9' && gq.survivors.supplyRules(lead).med, '彈藥自動補給手槍子彈、藥品預設自動補給');
}

// ---- 129. 報告顯示經驗：每位隊員這趟實際拿到的經驗（含升級；重傷扣經驗為負） ----
{
  const gx = Game.newGame({ playerName: 'X129', classId: 'warrior', lat: 25, lon: 121 });
  const lead = gx.survivors.leader();
  const exp = { memberIds: [lead.id], xp0: { [lead.id]: gx.survivors.totalXp(lead) } };
  gx.survivors.gainXp(lead, 500);
  const rep = { events: [] };
  gx.exploration.attachXp(rep, exp);
  assert(rep.xpBy?.[0]?.d > 0 && lead.level > 1, `報告列出隊員拿到的經驗（含升級，+${rep.xpBy?.[0]?.d}）`);
  const rep2 = { events: [] };
  gx.exploration.attachXp(rep2, { memberIds: [lead.id], xp0: { [lead.id]: gx.survivors.totalXp(lead) } });
  assert(!rep2.xpBy, '沒有拿到經驗時不顯示');
}

// ---- 130. 地下感染區（多人副本）：報名、分團、鎖定、確定性計算、結算、離線補算、製作、設計圖交易 ----
{
  const { MemoryObjects } = await import('../src/multiplayer/SharedWorld.js');
  const { DungeonSystem } = await import('../src/systems/DungeonSystem.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  const DGC = await import('../src/config/dungeons.js');
  const store = new MemoryObjects();
  const GEAR = ['chainsaw', 'vector', 'titanHelmet', 'eodSuit', 'exoLegs', 'exoGloves', 'exoBoots', 'pack3', 'nvg'];
  const mkP = (name, cls, opt = {}) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    gx.state.map.pois = fillPois([], 25.03, 121.56);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shared.backend = store;
    gx.world = { myId: `dg_${name}` };
    const sv = createSurvivor(`${name}的倖存者`, cls, opt.level ?? 50, 'legendary');
    gx.state.survivors.push(sv);
    sv.status = 'idle';
    gx.state.supplies.mediumKit = opt.meds ?? 30;
    gx.state.supplies.ammo9 = 2000;
    GEAR.forEach((m) => { const it = gx.equipment.generate({ level: 60, model: m, rarity: 'legendary', qualityAdd: 0.5 }); gx.equipment.items.push({ ...it, loc: 'store' }); gx.equipment.equipRaw(sv.id, it.id); });
    sv.loadout = { ammo: { key: 'ammo9', qty: 300 }, med: { key: 'mediumKit', qty: 10 } };
    return { g: gx, sv };
  };
  const day0 = DungeonSystem.dayStart(Date.UTC(2099, 10, 12, 4)); // 固定在未來：倖存者是否鎖定是用現在時間判斷，寫死成過去的日期會在當天 17:50 之後一直失敗
  const T = DungeonSystem.times(day0);
  // 時程：台灣時間
  {
    const NPCC = await import('../src/systems/NpcSystem.js');
    const gq = Game.newGame({ playerName: 'NQ', classId: 'warrior', lat: 25.034, lon: 121.567 });
    gq.state.map.pois = fillPois([], 25.034, 121.567);
    gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
    await npcFill(gq);
    const near = gq.npcs.list.filter((n) => Object.values(DGC.DUNGEONS).some((d) => haversine(n.lat, n.lon, d.lat, d.lon) < DGC.DG_CLEAR_M - 1));
    assert(gq.npcs.list.length > 0 && !near.length && NPCC, `NPC 據點不會出現在副本入口 ${DGC.DG_CLEAR_M} 公尺內`);
  }
  assert(DungeonSystem.dayKey(day0) === '20991112' && new Date(T.start).getUTCHours() === 10 && T.end - T.start === 100 * 60000, '副本時程：台灣時間 18:00 開打、20 層共 100 分鐘');
  assert(DungeonSystem.phase(T.open - 1) === 'after' && DungeonSystem.phase(T.open) === 'signup' && DungeonSystem.phase(T.close) === 'closed' && DungeonSystem.phase(T.lock) === 'locked' && DungeonSystem.phase(T.depart) === 'gather' && DungeonSystem.phase(T.start) === 'run' && DungeonSystem.phase(T.end) === 'after', '副本各階段：00:00 換日後報名、17:40 截止、17:50 鎖定、17:55 集結、18:00 開打');
  // 分團：依報名先後平均分配，每團 3～8 人
  const fakeList = (n) => ({ list: Array.from({ length: n }, (_, i) => ({ p: `p${i}`, s: `s${i}`, c: 'warrior', at: 1000 - i, u: { maxHp: 100 } })) });
  const sizes = (n) => DungeonSystem.groupsOf(fakeList(n)).groups.map((x) => x.length).join('+');
  assert(DungeonSystem.groupsOf(fakeList(0)).cancelled && sizes(1) === '3' && sizes(2) === '3' && sizes(3) === '3' && sizes(8) === '8' && sizes(9) === '9' && sizes(12) === '12' && sizes(16) === '12', `不再分團：最多 12 人同一團（9→${sizes(9)}、12→${sizes(12)}、16→${sizes(16)}）、不到 3 人取消`);
  // v19.34：不足 3 人由 NPC 補滿：職業固定隨機、能力是隊員平均
  {
    const L = (d, us) => ({ dg: 'lab', day: `2099${d}`, list: us.map((u, i) => ({ p: `p${i}`, s: `s${i}`, c: 'warrior', lv: 10 + i * 10, pw: 100 + i * 100, at: i, u })) });
    const U = [{ maxHp: 100, atk: 10, def: 5, crit: 0.1, critDmg: 1.5, dodge: 0, atkSpeed: 1, skills: { lifesteal: 0.1 } }, { maxHp: 300, atk: 30, def: 15, crit: 0.3, critDmg: 2.5, dodge: 0.1, atkSpeed: 2 }];
    const [a, b, n] = DungeonSystem.groupsOf(L(1001, U)).groups[0];
    assert(!a.npc && !b.npc && n.npc && n.lv === 15 && n.pw === 150 && n.u.maxHp === 200 && n.u.atk === 20 && n.u.crit === 0.2 && n.u.skills.lifesteal === 0.05, '地下城：NPC 的能力是參賽隊員的平均');
    assert(DungeonSystem.groupsOf(L(1001, U.slice(0, 1))).groups[0].filter((e) => e.npc).length === 2 && !DungeonSystem.groupsOf(L(1001, [...U, U[0]])).groups[0].some((e) => e.npc), '地下城：NPC 只補到 3 人，滿 3 人就沒有 NPC');
    const x = L(1001, U); x.list[0].x = 'nomed'; x.list[1].x = 'nomed';
    assert(DungeonSystem.groupsOf(x).cancelled, '地下城：沒有玩家可以出擊時不開打');
    const cnt = {}; let same = 0;
    for (let i = 0; i < 1000; i += 1) { const [, p, q] = DungeonSystem.groupsOf(L(1000 + i, U.slice(0, 1))).groups[0]; cnt[p.c] = (cnt[p.c] || 0) + 1; same += p.c === q.c; }
    assert(Object.keys(cnt).length === 5 && Object.values(cnt).every((v) => v > 140 && v < 260) && same > 130 && same < 270, `地下城：NPC 職業隨機（${JSON.stringify(cnt)}，兩名相同 ${same}）`);
  }
  assert(DGC.DG_MAX_SIGNUPS === 12, '副本每天報名上限 12 人');
  assert(DungeonSystem.groupsOf(fakeList(9)).groups[0][0].p === 'p8', '分團依報名先後（最早報名的在第 1 團）');
  const ex = fakeList(4);
  ex.list[0].x = 'nomed';
  assert(DungeonSystem.groupsOf(ex).groups[0].length === 3 && DungeonSystem.groupsOf(ex).out.length === 1, '鎖定時無法出擊的人不分團');
  // 報名
  const CL = ['warrior', 'medic', 'engineer', 'scout', 'farmer'];
  const ps = CL.map((c, i) => mkP(`DG${i}`, c));
  const at = T.open + 3600e3;
  for (const [i, p] of ps.entries()) assert((await p.g.dungeon.signup('lab', p.sv.id, at + i)).ok, `玩家 ${i + 1} 報名副本`);
  const [a] = ps;
  assert(!(await a.g.dungeon.signup('lab', a.sv.id, at + 99)).ok, '每個副本每天只能報名一次');
  assert(!a.g.dungeon.canSignup('lab', a.g.survivors.leader().id, at).ok, '指揮官不能參加副本');
  assert(!a.g.dungeon.canSignup('bunker', a.sv.id, at).ok, '同一名倖存者一天只能參加一個副本');
  assert(!a.g.dungeon.canSignup('bunker', a.sv.id, T.close + 1).ok, '17:40 之後不能報名');
  const extra = mkP('DGX', 'medic');
  assert((await extra.g.dungeon.signup('lab', extra.sv.id, at + 50)).ok && (await extra.g.dungeon.cancel('lab', at + 60)).ok && !extra.g.dungeon.record('lab', at + 60), '截止前可以取消報名');
  assert(!(await a.g.dungeon.cancel('lab', T.close + 1)).ok, '截止後不能取消報名');
  {
    // v12.3.1：報名的倖存者被驅逐 → 截止前自動取消報名，可以改派其他人
    assert((await extra.g.dungeon.signup('lab', extra.sv.id, at + 70)).ok, '重新報名');
    extra.sv.isLeader = false;
    extra.g.survivors.dismiss(extra.sv.id);
    extra.g.dungeon.update(at + 80);
    await new Promise((r) => setTimeout(r, 20));
    const listed = (extra.g.dungeon.data('lab', DungeonSystem.dayKey(at)).list || []).some((e) => e.p === extra.g.dungeon.myId());
    assert(!extra.g.dungeon.record('lab', at + 90) && !listed, '報名的倖存者被驅逐後，自動取消報名（名單也移除）');
  }
  // 同時搶最後一個名額：只有一個人成功
  {
    const s2 = new MemoryObjects();
    const full = { dg: 'drain', day: DungeonSystem.dayKey(at), list: Array.from({ length: DGC.DG_MAX_SIGNUPS - 1 }, (_, i) => ({ p: `x${i}`, s: `s${i}`, c: 'scout', at: i, u: { maxHp: 1 } })) };
    await s2.objPut('x', 'x', 'dg', `drain-${full.day}`, { data: full, ver: 0 });
    const r1 = mkP('R1', 'scout');
    const r2 = mkP('R2', 'scout');
    r1.g.shared.backend = s2; r2.g.shared.backend = s2;
    await r1.g.shared.list('dg', 5); await r2.g.shared.list('dg', 5);
    const [x1, x2] = await Promise.all([r1.g.dungeon.signup('drain', r1.sv.id, at), r2.g.dungeon.signup('drain', r2.sv.id, at)]);
    const n = (await s2.objList('dg', 0, 0, 5))[0].data.list.length;
    assert((x1.ok ? 1 : 0) + (x2.ok ? 1 : 0) === 1 && n === DGC.DG_MAX_SIGNUPS, `同時搶最後名額只有一人成功（${x1.ok}/${x2.ok}，共 ${n} 人）`);
  }
  // 共用資料大小：報名額滿（40 人）時仍在伺服器上限 16KB 以內
  {
    const e = { ...a.g.dungeon.snapshot(a.sv), p: 'x'.repeat(36), n: '名'.repeat(8), sn: '名'.repeat(8), s: `sv_${'x'.repeat(14)}`, at: Date.now() };
    const size = new TextEncoder().encode(JSON.stringify({ dg: 'greenhouse', day: '20261112', list: Array(DGC.DG_MAX_SIGNUPS).fill(e) })).length;
    assert(size < 16000, `副本報名額滿時資料大小在上限內（${size} bytes）`);
  }
  // 報名後換裝備：名單上的戰力跟著更新
  {
    const day = DungeonSystem.dayKey(at);
    const before = a.g.dungeon.data('lab', day).list.find((e) => e.p === 'dg_DG0').pw;
    const weak = a.g.equipment.items.find((it) => a.sv.equipment.weapon === it.id);
    a.sv.equipment.weapon = null;
    a.g.dungeon.update(at + 20000);
    await new Promise((r) => setTimeout(r, 5));
    await a.g.shared.list('dg', 5);
    const after = a.g.dungeon.data('lab', day).list.find((e) => e.p === 'dg_DG0').pw;
    assert(after !== before, `報名後換裝備，名單上的戰力也會更新（${before} → ${after}）`);
    a.sv.equipment.weapon = weak.id;
    a.g.dungeon.update(at + 40000);
    await new Promise((r) => setTimeout(r, 5));
  }
  // 鎖定：外出中的小隊召回；鎖定後不能出發
  const b = ps[1];
  const poi = b.g.state.map.pois.find((p) => !b.g.shelter.baseAtPoi(p.id) && b.g.exploration.validate(p.id, [b.sv.id]).ok);
  // 鎖定前 5 秒出發：確保鎖定時還在去程（太早出發的小地點可能已經在返程，返程中不能召回）
  const trip = b.g.exploration.start(poi.id, [b.sv.id], 5, false, T.lock - 5000);
  assert(trip.ok, `報名的倖存者鎖定前可以外出（${trip.reason || ''}）`);
  for (const p of ps) { await p.g.shared.list('dg', 5); p.g.dungeon.update(T.lock + 1000); }
  assert(trip.exp.recalled, '17:50 鎖定時外出中的小隊自動召回');
  assert(b.g.dungeon.isLocked(b.sv, T.lock + 2000) && b.g.survivors.isAvailable(b.sv) === false, '鎖定後倖存者不能外出');
  // 集結、開打、結算
  for (const t of [T.depart + 1000, T.start + 1000, T.start + 60 * 60e3]) {
    for (const p of ps) { await p.g.shared.list('dg', 5); p.g.dungeon.update(t); }
  }
  assert(ps.every((p) => p.sv.status === 'exploring' && p.sv.dungeon), '17:55 起倖存者在副本中（不在家）');
  const day = DungeonSystem.dayKey(T.start);
  const sig = ps.map((p) => JSON.stringify(p.g.dungeon.results('lab', day).runs.map((r) => [r.result, r.endFloor, r.stat, r.rewards])));
  assert(sig.every((x) => x === sig[0]), '所有參加者算出的每層結果與每人獎勵完全相同');
  // 重新開啟（快取清空）結果一樣
  a.g.dungeon.cache.clear();
  assert(JSON.stringify(a.g.dungeon.results('lab', day).runs.map((r) => [r.result, r.endFloor, r.stat, r.rewards])) === sig[0], '重新計算（重新開啟遊戲）結果相同');
  const run = a.g.dungeon.results('lab', day).runs[0];
  {
    // v15.15.1：沒報名的玩家（左上角資訊框）也依實際戰況顯示：團打完（失敗）就是今日已結束，不會一直攻略中到 21:00
    const { hudHtml } = await import('../src/ui/DungeonView.js');
    const sid = DungeonSystem.objId('lab', day);
    const keep = a.g.dungeon.state.sign[sid];
    delete a.g.dungeon.state.sign[sid];
    const r0 = a.g.dungeon.results('lab', day).runs[0];
    const row = (t) => (hudHtml(a.g, t).match(/data-dg="lab">.*?<span class="tag [^"]*">([^<]*)</) || [])[1];
    assert(row(r0.start + 1000) === '攻略中', `沒報名的副本開打中顯示攻略中（${row(r0.start + 1000)}）`);
    if (r0.endAt < T.end) assert(row(r0.endAt + 1000) === '今日已結束', `沒報名的副本提早結束時顯示今日已結束（${row(r0.endAt + 1000)}）`);
    a.g.dungeon.state.sign[sid] = keep;
  }
  assert(run.floors.length === run.endFloor && run.floors.every((f) => f.obs.length >= 1 && f.obs.length <= 3), '每層 1～3 個障礙並記錄每一層');
  assert(run.floors.every((f) => f.waves.length >= 1) && run.mvp && run.stat.length === 5, '每層戰報、每人輸出／承傷／治療／障礙與 MVP');
  {
    // v15.9.1：開打後剛打開遊戲、還沒連線：不會誤判「沒有分配到隊伍」而提早結算
    const q = ps[1].g;
    const be = q.shared.backend; const pv = q.world.provider;
    q.shared.backend = null; q.world.provider = undefined;
    q.dungeon.update(T.start + 61 * 60e3);
    assert(!q.dungeon.record('lab', T.start).settled && ps[1].sv.dungeon && !q.state.reports.some((r) => r.kind === 'dungeon' && r.status === 'out'), '還沒連線時先等，不會誤判沒有分配到隊伍');
    q.shared.backend = be; q.world.provider = pv;
    // 舊版本已經誤判結算的：該團打完時補發獎勵、換成正式報告
    const w = ps[3].g;
    w.dungeon.settle(w.dungeon.record('lab', T.start), null, T.start + 62 * 60e3);
    const rw = w.dungeon.record('lab', T.start);
    delete rw.noRun; // 舊版本沒有這個標記：從報告判斷
    assert(w.state.reports.some((r) => r.kind === 'dungeon' && r.why === '沒有分配到隊伍') && !ps[3].sv.dungeon, '（模擬舊版本）誤判沒有分配到隊伍');
  }
  const coins0 = ps.map((p) => p.g.state.player.coins);
  for (const p of ps) { await p.g.shared.list('dg', 5); p.g.dungeon.update(T.end + 1000); }
  assert(!ps[3].g.state.reports.some((r) => r.kind === 'dungeon' && r.status === 'out') && ps[3].g.state.player.coins > coins0[3] && ps[3].g.state.log.some((l) => /補發副本結果/.test(l.msg)), '誤判的副本在該團打完時補發獎勵與正式報告');
  assert(ps.every((p) => p.g.dungeon.record('lab', T.start).settled && p.g.state.reports[0]?.kind === 'dungeon'), '結束時每位參加者各自結算並收到副本報告');
  assert(ps.every((p, i) => p.g.state.player.coins > coins0[i] && !p.sv.dungeon && (p.sv.status === 'idle' || p.g.state.expeditions.some((e) => e.memberIds.includes(p.sv.id)))), '結算後拿到金錢、倖存者回家');
  {
    // v19.16.1：戰報保存結算當下的快照；重算結果不同時不顯示逐層紀錄
    const rp = ps[0].g.state.reports.find((r) => r.kind === 'dungeon' && r.snap);
    const DS = ps[0].g.dungeon.constructor;
    const rr = ps[0].g.dungeon.reportRun(rp);
    assert(rp && rp.snap.stat.length === rr.members.length && DS.sameRun(rr, rp.snap), '副本戰報保存結算快照且與重算一致');
    const fake = { ...rp.snap, end: rp.snap.end + 1 };
    assert(!DS.sameRun(rr, fake), '規則更新導致重算不同時能偵測到');
    assert(rp.snap.drop.every((d, i) => d.bp === rr.rewards[i].bps.length), '快照的掉落與實際發放相同');
  }
  {
    // v19.16.1：離線很久才結算地下城時，補上結束後的休息回復（重傷也會依時間脫離）
    const G = ps[0].g;
    const sv = ps[0].sv;
    const st0 = G.state.starving;
    G.state.starving = false;
    const sev0 = sv.severe;
    const hp0 = sv.hp;
    const hr = G.survivors.healRate;
    G.survivors.healRate = () => 0.002; // 測試用：固定有醫療站的回復速度
    sv.severe = true;
    G.survivors.setHp(sv, 0);
    G.survivors.restHeal(sv, 60 * 60000);
    const hp1 = G.survivors.hpOf(sv);
    assert(hp1 > 0, '地下城延後結算會補算休息回復');
    G.survivors.restHeal(sv, 7 * 24 * 3600000);
    assert(!sv.severe && G.survivors.hpOf(sv) === G.survivors.maxHp(sv), '補算時間夠長會脫離重傷並回滿');
    sv.severe = sev0; sv.hp = hp0; G.state.starving = st0;
    G.survivors.healRate = hr;
  }
  {
    // v19.16.1：當天地下城已結算，基因改造不會再去取消報名
    const G = ps[0].g;
    const rec = G.dungeon.record('lab', T.start);
    assert(rec.settled && G.dungeon.signedDungeon(ps[0].sv.id, T.end + 1000) === 'lab', '結算後仍算今天報名過（不能再報其他副本）');
    assert(G.dungeon.pendingDungeon(ps[0].sv.id, T.end + 1000) === null, '已結算的副本不需要取消，基因改造不會被擋');
  }
  const coins1 = ps.map((p) => p.g.state.player.coins);
  for (const p of ps) p.g.dungeon.update(T.end + 5000);
  assert(ps.every((p, i) => p.g.state.player.coins === coins1[i]), '不會重複結算');
  const ri = run.stat.findIndex((s) => s.downs > 0);
  if (ri >= 0) assert(!ps[ri].g.state.reports[0].lost && ps[ri].sv.xp >= 0, '副本中重傷不扣經驗');
  {
    // 重傷不扣經驗：直接驗證結算前後經驗只增不減
    const t = ps.find((p, i) => run.stat[i].downs > 0) || ps[0];
    assert(!t.g.state.log.some((l) => /重傷.*經驗 -/.test(l.msg) && /副本/.test(l.msg)), '副本結算沒有重傷扣經驗的紀錄');
  }
  // 離線：報名後一直沒上線，隔天才開遊戲 → 依序鎖定、出發、結算
  {
    const s3 = new MemoryObjects();
    const off = CL.map((c, i) => mkP(`OF${i}`, c));
    off.forEach((p) => { p.g.shared.backend = s3; });
    for (const [i, p] of off.entries()) await p.g.dungeon.signup('bunker', p.sv.id, at + i);
    for (const p of off.slice(1)) { await p.g.shared.list('dg', 5); p.g.dungeon.update(T.lock + 1000); }
    const lone = off[0];
    await lone.g.shared.list('dg', 5);
    lone.g.dungeon.update(T.end + DGC.DG_TIME.floorMs);
    const rp = lone.g.state.reports[0];
    assert(rp?.kind === 'dungeon' && (rp.status === 'clear' || rp.status === 'fail') && !lone.sv.dungeon, `離線的玩家上線後補算並結算（${rp?.status}）`);
  }
  // v19.34：只有 2 人報名：NPC 補滿 3 人照常開打，兩人算出的結果相同；只有玩家拿獎勵
  {
    const s4 = new MemoryObjects();
    const two = ['warrior', 'medic'].map((c, i) => mkP(`TW${i}`, c));
    two.forEach((p) => { p.g.shared.backend = s4; });
    for (const p of two) await p.g.dungeon.signup('depot', p.sv.id, at);
    for (const t of [T.lock + 1000, T.depart + 1000, T.start + 1000]) for (const p of two) { await p.g.shared.list('dg', 5); p.g.dungeon.update(t); }
    const rs = two.map((p) => p.g.dungeon.results('depot', DungeonSystem.dayKey(at)));
    assert(rs.every((x) => !x.cancelled && x.runs[0].members.length === 3 && x.runs[0].members[2].npc) && JSON.stringify(rs[0].runs) === JSON.stringify(rs[1].runs), '報名 2 人：NPC 補滿 3 人開打，每個人看到的結果相同');
    for (const p of two) p.g.dungeon.update(T.end + 1000);
    assert(two.every((p) => ['clear', 'fail'].includes(p.g.state.reports[0]?.status) && !p.sv.dungeon), '報名 2 人：打完照常結算、倖存者回家');
  }
  // 鎖定時重傷：有藥治療後出擊；沒有藥無法出擊
  {
    const s5 = new MemoryObjects();
    const team = CL.map((c, i) => mkP(`SV${i}`, c, i === 0 ? { meds: 0 } : {}));
    team.forEach((p) => { p.g.shared.backend = s5; });
    for (const [i, p] of team.entries()) await p.g.dungeon.signup('greenhouse', p.sv.id, at + i);
    team[0].sv.severe = true; team[0].g.survivors.setHp(team[0].sv, 0); team[0].sv.loadout.med = null;
    Object.keys(team[0].g.state.supplies).filter((k) => SUPPLIES_ALL[k]?.cat === 'med').forEach((k) => { delete team[0].g.state.supplies[k]; });
    team[0].sv.bag = {};
    team[1].sv.severe = true; team[1].g.survivors.setHp(team[1].sv, 0);
    for (const p of team) { await p.g.shared.list('dg', 5); p.g.dungeon.update(T.lock + 1000); }
    assert(team[0].g.dungeon.record('greenhouse', T.lock).excluded === 'nomed', '鎖定時重傷又沒有藥品：無法出擊');
    assert(!team[1].sv.severe && !team[1].g.dungeon.record('greenhouse', T.lock).excluded, '鎖定時重傷：自動用藥治療後照常出擊');
    await team[2].g.shared.list('dg', 5);
    const gp = DungeonSystem.groupsOf(team[2].g.dungeon.data('greenhouse', DungeonSystem.dayKey(at)));
    assert(gp.groups.length === 1 && gp.groups[0].length === 4 && gp.out.length === 1, '無法出擊的人不分團，其他人照常出發');
  }
  // 副本裝備：副本品級、綁定、職業專用、套裝、製作
  {
    const { g: gx, sv } = mkP('CR', 'medic');
    const it = gx.dungeon.makeGear('lab_gloves');
    let dgP = 0;
    let legP = 0;
    for (let k = 0; k < 40; k += 1) {
      dgP += gx.dungeon.makeGear('lab_gloves').power;
      legP += gx.equipment.generate({ level: 60, model: 'exoGloves', rarity: 'legendary', qualityAdd: 0.5 }).power;
    }
    assert(it.rarity === 'dungeon' && it.bound && dgP / legP > 1.05 && dgP / legP < 1.4, `副本裝備：副本品級、綁定、平均強度約傳奇的 1.2 倍（${(dgP / legP).toFixed(2)}）`);
    gx.equipment.addItem(it, 't');
    const w = createSurvivor('戰士', 'warrior', 30, 'rare'); gx.state.survivors.push(w); w.status = 'idle';
    assert(!gx.equipment.equip(w.id, it.id).ok && gx.equipment.equip(sv.id, it.id).ok, '副本裝備只有對應職業可以穿');
    const hp0 = gx.survivors.stats(sv).hp;
    ['lab_helmet', 'lab_armor'].forEach((id) => { const x = gx.dungeon.makeGear(id); gx.equipment.addItem(x, 't'); gx.equipment.equip(sv.id, x.id); });
    const set = gx.dungeon.setBonus(sv);
    const withSet = gx.survivors.stats(sv).hp;
    const sb = gx.dungeon.setBonus.bind(gx.dungeon);
    gx.dungeon.setBonus = () => ({ stat: 'hp', pct: 0, inf: 0 });
    const noSet = gx.survivors.stats(sv).hp;
    gx.dungeon.setBonus = sb;
    assert(set.pct === DGC.DG_SET[0].pct && set.stat === 'hp' && hp0 > 0 && Math.abs(withSet / noSet - (1 + DGC.DG_SET[0].pct)) < 0.02, `套裝 3 件：醫生生命 +2%（${(withSet / noSet).toFixed(3)}）`);
    gx.market.level = () => 3;
    assert(!(await gx.market.post({ side: 'sell', itemId: it.id, price: 10 })).ok, '副本裝備綁定，不能在交易市場刊登');
    gx.state.inventory.blueprints.push({ id: 'dgbp', model: 'lab_weapon', rarity: 'dungeon', dg: true });
    assert(/工作台/.test(gx.dungeon.canCraft('lab_weapon').reason), '副本裝備需要 5 級工作台');
    gx.shelter.maxLevel = (k) => (k === 'workbench' ? DGC.DG_CRAFT.bench : 1);
    gx.equipment.storeCap = () => 999;
    assert(/核心/.test(gx.dungeon.canCraft('lab_weapon').reason), '副本裝備需要核心材料');
    gx.state.dgCores = { coreLab: DGC.DG_CRAFT.core.weapon };
    Object.entries(DGC.DG_RECIPES.lab_weapon).forEach(([k, v]) => { gx.state.supplies[k] = v; });
    gx.state.player.coins = DGC.DG_CRAFT.coins.weapon;
    const r = gx.dungeon.craft('lab_weapon');
    assert(r.ok && gx.state.dgCores.coreLab === 0 && gx.state.player.coins === 0 && !gx.state.inventory.blueprints.some((x) => x.id === 'dgbp') && r.item.bound, '製作副本裝備：消耗圖紙、核心材料、金錢與材料');
    assert(Object.values(DGC.DG_RECIPES).every((rc) => [1, 2, 3, 4, 5].every((t) => Object.keys(rc).filter((k) => SUPPLIES_T[k] === t).length === 3) && Object.entries(rc).filter(([k]) => SUPPLIES_T[k] === 1).every(([, v]) => v >= 800)), '配方：每件 5 個品級各 3 種材料，1 品材料上千');
    // 核心材料可以交易
    const buyer = mkP('CB', 'medic');
    buyer.g.market.level = () => 3;
    gx.state.dgCores.coreLab = 5;
    const post = await gx.market.post({ side: 'sell', key: 'coreLab', qty: 3, price: 100 });
    await buyer.g.shared.list('mk', 20);
    buyer.g.state.player.coins = 1000;
    const L = buyer.g.market.listings().find((d) => d.key === 'coreLab');
    assert(post.ok && L && (await buyer.g.market.buy(L.id, 2)).ok && buyer.g.state.dgCores.coreLab === 2, '核心材料可以在交易市場交易');
  }
  // 設計圖：賣黑市、丟棄、交易市場刊登與購買
  {
    const s6 = new MemoryObjects();
    const sell = mkP('BP1', 'medic');
    const buy = mkP('BP2', 'medic');
    sell.g.shared.backend = s6; buy.g.shared.backend = s6;
    sell.g.market.level = () => 3; buy.g.market.level = () => 3;
    sell.g.state.inventory.blueprints = [{ id: 'q1', model: 'hk416', rarity: 'rare' }, { id: 'q2', model: 'm1911', rarity: 'epic' }, { id: 'q3', model: 'lab_boots', rarity: 'dungeon', dg: true }, { id: 'q4', model: 'aug', rarity: 'rare' }];
    const c0 = sell.g.state.player.coins;
    const price = sell.g.blackMarket.blueprintBuyback({ model: 'm1911', rarity: 'epic' });
    assert(sell.g.blackMarket.sellBlueprint('q2').ok && sell.g.state.player.coins === c0 + price && price > 0, `設計圖可以賣給黑市（💰${price}）`);
    assert(sell.g.blackMarket.blueprintBuyback({ model: 'x', rarity: 'dungeon', dg: true }) >= 5000, '副本圖紙黑市回收 💰5000');
    assert(sell.g.equipment.discardBlueprint('q4').ok && !sell.g.state.inventory.blueprints.some((x) => x.id === 'q4'), '設計圖可以丟棄');
    const pp = await sell.g.market.post({ side: 'sell', bpId: 'q3', price: 30000 });
    await buy.g.shared.list('mk', 20);
    buy.g.state.player.coins = 40000;
    const BL = buy.g.market.listings().find((d) => d.bp);
    const br = BL && await buy.g.market.buy(BL.id, 1);
    assert(pp.ok && br?.ok && buy.g.state.inventory.blueprints.some((x) => x.dg && x.model === 'lab_boots') && buy.g.state.player.coins === 10000, '副本圖紙可以在交易市場賣給其他玩家');
    await sell.g.shared.list('mk', 20);
    const cBefore = sell.g.state.player.coins;
    await sell.g.market.settle();
    assert(sell.g.state.player.coins === cBefore + 30000, '賣出設計圖後收到貨款');
    const p2 = await sell.g.market.post({ side: 'sell', bpId: 'q1', price: 10 });
    const cc = await sell.g.market.cancel(p2.id);
    assert(cc.ok && sell.g.state.inventory.blueprints.some((x) => x.id === 'q1'), '設計圖刊登下架後退回');
  }
  // 存檔：v29 遷移
  {
    const data = JSON.parse(JSON.stringify(a.g.state));
    data.version = 28;
    delete data.dungeon;
    delete data.dgCores;
    const m = SaveManager.migrate(data);
    assert(m.dungeon?.sign && m.dgCores && typeof m.dgCores === 'object', '存檔遷移：副本報名紀錄與核心材料');
  }
}

// ---- 131. 研究中心 Lv10：同時進行兩項研究（共用佇列，先結束的研究位接佇列第一項） ----
{
  const gr = Game.newGame({ playerName: 'RS2', classId: 'warrior', lat: 25, lon: 121 });
  gr.state.map.pois = fillPois([], 25, 121);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  let lab = 9;
  gr.research.labLevel = () => lab;
  gr.game = gr;
  const rich = () => { Object.keys(gr.state.resources).forEach((k) => { gr.state.resources[k] = 1e7; }); SUPPLY_KEYS.forEach((k) => { gr.state.supplies[k] = 1e6; }); gr.state.player.coins = 1e8; gr.state.player.parts = 1e6; };
  rich();
  gr.resources.storageCap = () => 1e9;
  const ids = Object.keys(RESEARCH).filter((id) => !RESEARCH[id].requires.length && gr.research.canStart(id).ok).slice(0, 4);
  assert(ids.length === 4, '找到 4 項可以研究的科技');
  assert(gr.research.parallel() === 1 && gr.research.slots() === 2, `研究中心 Lv9：一次 1 項（佇列 ${gr.research.slots()} 格）`);
  lab = 10;
  assert(gr.research.parallel() === 2 && gr.research.slots() === 4, `研究中心 Lv10：同時 2 項、多一格（佇列 ${gr.research.slots()} 格）`);
  const t0 = Date.now();
  gr.research.start(ids[0]); gr.research.start(ids[1]); gr.research.start(ids[2]);
  const rs = gr.state.research;
  assert(rs.active?.id === ids[0] && rs.active2?.id === ids[1] && gr.research.queue.length === 1, '前兩項同時開始研究，第三項排隊');
  assert(gr.research.start(ids[0]).ok && gr.research.queue.at(-1).id === ids[0] && gr.research.queue.at(-1).level === 2, '同一科技的下一級只能排隊（不能同時研究）');
  // 先結束的研究位接佇列第一項
  const first = rs.active.endAt <= rs.active2.endAt ? 'active' : 'active2';
  const endFirst = rs[first].endAt;
  gr.research.update(endFirst + 1);
  assert(rs[first]?.id === ids[2] && rs[first].startAt === endFirst, '先結束的研究位接著研究佇列第一項（開始時間＝上一項完成時間）');
  // 離線很久：全部依序完成
  gr.research.update(t0 + 400 * 24 * 3600 * 1000);
  assert(!rs.active && !rs.active2 && !gr.research.queue.length && gr.research.level(ids[0]) === 2 && gr.research.level(ids[1]) === 1 && gr.research.level(ids[2]) === 1, '離線期間兩個研究位依序完成全部研究');
  // 存檔保留第二研究位
  gr.research.start(ids[3]); gr.research.start(ids[1]);
  const saved = SaveManager.migrate(JSON.parse(JSON.stringify(gr.state)));
  assert(saved.research.active && saved.research.active2, '存檔保留兩個研究位');
  // 降到 Lv9：第二研究位移回佇列
  lab = 9;
  gr.research.update(Date.now());
  assert(!rs.active2 && rs.active, '研究中心降到 Lv10 以下：第二研究位的研究移回佇列');
  // 搬遷等：全部取消
  lab = 10;
  gr.research.update(Date.now());
  gr.research.cancelAll(Date.now());
  assert(!rs.active && !rs.active2 && !gr.research.queue.length, '取消全部研究（兩個研究位都取消）');
}

// ---- 132. 路線規劃：多個警戒範圍重疊時不會來回折返、不會穿過範圍 ----
{
  const RT = await import('../src/map/routing.js');
  const from = { lat: 25.033, lon: 121.57 };
  const to = { lat: 25.036, lon: 121.574 };
  let seed = 7;
  const rnd = (a, b) => { seed = (seed * 16807) % 2147483647; return a + ((seed - 1) / 2147483646) * (b - a); };
  let maxPts = 0;
  let cross = 0;
  for (let k = 0; k < 300; k += 1) {
    const av = Array.from({ length: Math.floor(rnd(1, 7)) }, () => ({ lat: rnd(25.031, 25.036), lon: rnd(121.570, 121.575), r: rnd(40, 150) }));
    const p = RT.planRoute(from, to, av);
    maxPts = Math.max(maxPts, p.length);
    const usable = av.filter((c) => RT.distanceM(c, from) > c.r && RT.distanceM(c, to) > c.r).map((c) => ({ ...c, r: c.r * 0.98 }));
    if (RT.crossings(p, usable).length) cross += 1;
  }
  assert(maxPts <= 20 && cross === 0, `警戒範圍重疊時路線不會來回折返（最多 ${maxPts} 個點）、不會穿過範圍（${cross}）`);
}

// ---- 133. 探索到一半的地點：每天 00:00（台灣時間）重置 ----
{
  const PS = await import('../src/systems/PoiShareSystem.js');
  const gp = Game.newGame({ playerName: 'PS133', classId: 'warrior', lat: 25, lon: 121 });
  gp.state.map.pois = fillPois([], 25, 121);
  const poi = gp.state.map.pois[0];
  const midnight = PS.twDayStart(Date.UTC(2026, 10, 12, 4));
  gp.shared.cache.set(`poi:${poi.id}`, { kind: 'poi', id: poi.id, ver: 1, data: { g: 0, r: { g: 0, res: { scrap: 5 }, done: 1, total: 3, t: midnight - 3600000 } } });
  assert(!gp.poiShare.view(poi, midnight - 60000)?.left === false && !gp.poiShare.view(poi, midnight + 60000).left, '探索到一半的進度：當天保留、過了 00:00 重置成完整建築');
  assert(new Date(midnight).getUTCHours() === 16, '重置時間為台灣時間 00:00');
}

// ---- 134. 屍潮期間 NPC 掠奪隊撤退：據點紀錄多一筆撤退紀錄 ----
{
  const gr = Game.newGame({ playerName: 'R134', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gr.state.map.pois = fillPois([], 25.0339, 121.5645);
  gr.shelter.establish(gr.state.map.pois.find((p) => gr.shelter.canEstablish(p).ok));
  await npcFill(gr);
  const n = gr.npcs.list[0];
  const before = (gr.state.defenseLog || []).length;
  gr.time.siegeTime = () => true;
  gr.npcs.resolveIncoming(n, { kind: 'raid', baseId: gr.shelter.primary().id, startAt: Date.now(), travelMs: 0 }, Date.now());
  const e = gr.state.defenseLog[0];
  assert(gr.state.defenseLog.length === before + 1 && e.retreat && e.attacker.includes(n.name) && !e.kills, '屍潮期間 NPC 撤退：據點紀錄多一筆撤退紀錄（沒有交戰）');
  assert(gr.state.log.some((l) => l.msg.includes('見屍潮來襲，撤退了')), '事件紀錄仍保留撤退訊息');
}

// ---- 135. 擊退 NPC 掠奪隊：傷勢只列出這次真的受傷的人 ----
{
  const { xpToNext: xpn135 } = await import('../src/config/survivors.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  const gh = Game.newGame({ playerName: 'H135', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gh.state.map.pois = fillPois([], 25.0339, 121.5645);
  gh.shelter.establish(gh.state.map.pois.find((p) => gh.shelter.canEstablish(p).ok));
  await npcFill(gh);
  const n = gh.npcs.list[0];
  const a = gh.survivors.leader();
  a.level = Math.max(a.level, 10);
  a.xp = xpn135(a.level) - 1; // 這次經驗會升級（生命上限變高）
  const b = createSurvivor('受傷者', 'medic', 10);
  gh.state.survivors.push(b);
  const c = createSurvivor('原本沒滿', 'scout', 10);
  gh.state.survivors.push(c);
  gh.survivors.setHp(c, gh.survivors.maxHp(c) * 0.5);
  const before = new Map(gh.state.survivors.map((sv) => [sv.id, gh.survivors.hpOf(sv)]));
  gh.survivors.setHp(b, gh.survivors.hpOf(b) * 0.6);
  const lv0 = a.level;
  const r = gh.npcs.raidReward(n, [], { alive: [] }, null, [a, b, c], new Set(), before);
  assert(a.level > lv0 && !r.hurt.some((x) => x.name === a.name), '擊退掠奪隊：因升級而生命沒滿的人不列入傷勢');
  assert(!r.hurt.some((x) => x.name === c.name), '擊退掠奪隊：原本就沒滿血、這次沒受傷的人不列入傷勢');
  assert(r.hurt.length === 1 && r.hurt[0].name === b.name && r.hurt[0].down === false, '擊退掠奪隊：生命變少的人列入傷勢（標示受傷，不是被擊倒）');
}

// ---- 136. 協防隊在對方守住屍潮時獲得守城經驗（駐守的 40%，同一晚只給一次）----
{
  const { xpToNext: xpn136 } = await import('../src/config/survivors.js');
  const { ASSIST_GUARD_XP_PCT } = await import('../src/systems/AssistSystem.js');
  const ga = Game.newGame({ playerName: 'A136', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  const sv = ga.survivors.leader();
  sv.level = 30; sv.xp = 0;
  const want = Math.round(xpn136(30) * ASSIST_GUARD_XP_PCT);
  ga.assist.player = () => ({ id: 'p1', name: '阿許', bases: [] });
  let res = { night: 'n1', result: 'ok', team: true, cover: false, dmg: 100, kills: 5 };
  ga.assist.myResult = () => res;
  const exp = { assistTarget: { playerId: 'p1', name: '阿許' }, memberIds: [sv.id], endAt: Date.now(), travelEvents: [] };
  const x0 = ga.survivors.totalXp(sv);
  const rep = ga.assist.report(exp);
  const got = Math.round(ga.survivors.totalXp(sv) - x0);
  assert(ASSIST_GUARD_XP_PCT === 0.01 && got === want + 20, `協防守住：守城經驗 = 升級所需 1%＋擊殺經驗（${got} = ${want}+20）`);
  const x1 = ga.survivors.totalXp(sv);
  ga.assist.report(exp);
  assert(Math.round(ga.survivors.totalXp(sv) - x1) === 20, '同一晚的守城經驗只給一次');
  res = { night: 'n2', result: 'breached', team: true, dmg: 100, kills: 0 };
  const x2 = ga.survivors.totalXp(sv);
  ga.assist.report(exp);
  assert(ga.survivors.totalXp(sv) === x2, '對方被突破：沒有守城經驗');
  // 協防隊先回家、之後才收到「守住」的戰果：補發經驗並記到報告
  res = null;
  const pend = ga.assist.report({ ...exp, endAt: Date.now() });
  ga.state.reports = [pend, ...(ga.state.reports || [])];
  const x3 = ga.survivors.totalXp(sv);
  const r3 = { night: 'n3', result: 'ok', team: true, dmg: 50, kills: 2 };
  ga.assist.patchReport('p1', ga.assist.resultText('阿許', r3), 2, r3);
  assert(Math.round(ga.survivors.totalXp(sv) - x3) === Math.round(xpn136(sv.level === 30 ? 30 : 30) * 0.01) && pend.xpBy?.some((x) => x.n === sv.name && x.d > 0), '回家後才收到守住戰果：補發守城經驗並列在報告經驗');
  void rep;
}

// ---- 137. 分享卡片可點開詳細：連結編號、內容存放位置、長度上限 ----
{
  const RS = await import('../src/multiplayer/ReportShare.js');
  const { CHAT_MAX_LEN } = await import('../src/multiplayer/Chat.js');
  const rep = { poiName: '倒塌的住宅區 1號', success: true, kills: 12, resources: { food: 30, wood: 20, scrap: 9, fuel: 4 }, items: [{ name: '很長很長很長的裝備名稱一號', rarity: 'epic' }, { name: '很長很長很長的裝備名稱二號', rarity: 'rare' }], events: Array(80).fill('事件'), battleIds: ['bt1'], members: ['Leo'], blueprints: [] };
  const t = RS.shareReportText(rep, '運氣不錯唷唷唷唷唷唷唷唷唷唷唷唷唷', 'mbc123xyz9');
  const p = RS.parseShare(t);
  assert([...t].length <= CHAT_MAX_LEN && p.link === 'mbc123xyz9' && p.note.startsWith('運氣不錯'), `分享文字帶連結編號且不超過字數上限（${[...t].length}）`);
  assert(!p.lines.some((l) => l.includes('🔗')), '連結編號不會顯示成卡片內容');
  assert(!RS.parseShare(RS.shareReportText(rep)).link, '沒有連結時（舊版分享）不能點開');
  const c1 = RS.shareCoord('mbc123xyz9');
  const c2 = RS.shareCoord('mbc123xyz8');
  assert(JSON.stringify(c1) === JSON.stringify(RS.shareCoord('mbc123xyz9')) && c1.lat < -59 && (Math.abs(c1.lat - c2.lat) > 0.005 || Math.abs(c1.lon - c2.lon) > 0.005), '分享內容的存放位置固定、不同編號分開');
  const d = RS.shareDetail('report', rep);
  assert(d.t === 'report' && !d.x.battleIds && d.x.events.length <= 60 && JSON.stringify(d).length < 15000, '分享內容不含戰鬥明細編號、事件數有上限');
}

// ---- 138. 副本難度最多以 8 人計算（9～12 人與 8 人相同）----
{
  const gd = Game.newGame({ playerName: 'D138', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  const lead = gd.survivors.leader();
  const snap = gd.dungeon.snapshot(lead);
  const team = (n) => Array.from({ length: n }, (_, i) => ({ ...snap, p: `p${i}`, s: `s${i}`, sn: `隊員${i}`, c: ['warrior', 'medic', 'engineer', 'scout', 'farmer'][i % 5] }));
  const firstWave = (n) => gd.dungeon.runFloors('drain', team(n)).floors[0].waves[0]?.enemies;
  const e8 = firstWave(8);
  const e12 = firstWave(12);
  const e5 = firstWave(5);
  assert(e8 === 24 && e12 === 24 && e5 === 15, `副本每波敵人數最多以 8 人計算（5 人 ${e5}、8 人 ${e8}、12 人 ${e12}）`);
}

// ---- 139. 藥品欄「不攜帶」：新加入的倖存者預設不攜帶，可切換，不會被自動補給 ----
{
  const { MED_NONE } = await import('../src/systems/SurvivorSystem.js');
  const gm = Game.newGame({ playerName: 'M139', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gm.state.map.pois = fillPois([], 25.0339, 121.5645);
  gm.shelter.establish(gm.state.map.pois.find((p) => gm.shelter.canEstablish(p).ok));
  gm.state.supplies.bandage = 50;
  const lead = gm.survivors.leader();
  assert(gm.survivors.supplyRules(lead).med === 'bandage', '原本的倖存者維持帶藥（預設繃帶）');
  const nv = gm.survivors.makeCandidate(5);
  gm.survivors.addSurvivor(nv);
  nv.status = 'idle';
  gm.survivors.autoResupply(nv);
  assert(gm.survivors.supplyRules(nv).med === MED_NONE && !gm.survivors.loadout(nv).med, '新加入的倖存者預設不攜帶藥品，也不會被自動補給');
  gm.survivors.setSupply(nv.id, 'med', 'bandage');
  assert(gm.survivors.loadout(nv).med?.key === 'bandage', '改選藥品後會自動補進藥品欄');
  const before = gm.state.supplies.bandage;
  const r = gm.survivors.setSupply(nv.id, 'med', MED_NONE);
  assert(r.ok && !gm.survivors.loadout(nv).med && gm.state.supplies.bandage > before && gm.survivors.supplyRules(nv).med === MED_NONE, '改回不攜帶：藥品欄的藥放回倉庫');
  assert(gm.survivors.refillMeds([nv]).length === 0, '不攜帶時戰後不會從背包補藥');
}

// ---- 140. 副本難度曲線：越後面越難，第 20 層比原本低 5% ----
{
  const { DG_DIFF: DD } = await import('../src/config/dungeons.js');
  const mul = (f) => DD.atk0 * DD.atkGrow ** (19 * ((f - 1) / 19) ** DD.curve);
  assert(DD.curve === 2 && Math.abs(mul(20) / (16 * 1.14 ** 19) - 0.95) < 1e-9, `第 20 層敵人攻擊為原本的 95%（${(mul(20) / (16 * 1.14 ** 19)).toFixed(3)}）`);
  assert(mul(1) === 16 && mul(10) < 16 * 1.14 ** 9 * 0.6 && mul(15) < 16 * 1.14 ** 14, `前中段較原本簡單（第 10 層 ${mul(10).toFixed(0)}、原本 ${(16 * 1.14 ** 9).toFixed(0)}）`);
}

// ---- 141. 據點紀錄的協防名單只算當晚（前一晚協防的人不會出現在今晚的紀錄）----
{
  const gs = Game.newGame({ playerName: 'S141', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gs.state.map.pois = fillPois([], 25.0339, 121.5645);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  const sg = gs.siege.of();
  sg.base.assistLog = { night: 'n-old', result: 'ok', list: { p1: { name: '阿許', kind: 'team', dmg: 13440, kills: 0 } } };
  assert(sg.assistList('ok', 'n-new').length === 0 && sg.base.assistLog.result === 'ok', '前一晚的協防不會出現在今晚的防守紀錄');
  sg.base.assistLog = { night: 'n-new', result: 'ongoing', list: { p1: { name: '阿許', kind: 'team', dmg: 500, kills: 3 } } };
  const l = sg.assistList('ok', 'n-new');
  assert(l.length === 1 && l[0].dmg === 500 && sg.base.assistLog.result === 'ok', '當晚有協防時正常列出');
}

// ---- 142. 製作技術低時，高品級設計圖的數值範圍仍可計算（設計圖頁不會出錯）----
{
  const gb = Game.newGame({ playerName: 'B142', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  Object.keys(gb.state.research.levels).forEach((k) => { gb.state.research.levels[k] = 0; }); gb.research.invalidate();
  let ok = true;
  try { gb.equipment.craftStatRange('exoBoots', 'legendary'); } catch { ok = false; }
  assert(ok, '製作技術 0 級時，傳奇設計圖的數值範圍可以正常計算');
}

// ---- 143. v12 移除前哨站與擴張科技：舊存檔的前哨站拆除、建造與研究材料全額退還 ----
{
  const { researchCost: rc143, REMOVED_RESEARCH: RR143 } = await import('../src/config/research.js');
  const { baseEstablishCost: bec143 } = await import('../src/config/civilization.js');
  const { FACILITIES: F143 } = await import('../src/config/facilities.js');
  const { DEFENSES: D143 } = await import('../src/config/defenses.js');
  const go = Game.newGame({ playerName: 'O143', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  go.state.map.pois = fillPois([], 25.0339, 121.5645);
  go.shelter.establish(go.state.map.pois.find((p) => go.shelter.canEstablish(p).ok));
  const raw = JSON.parse(JSON.stringify(go.state));
  raw.version = 30;
  const home = raw.bases[0];
  const op = JSON.parse(JSON.stringify(home));
  op.id = 'b_out1'; op.kind = 'outpost'; op.name = '舊前哨站'; op.poiId = 'poi_x';
  Object.keys(op.facilities).forEach((k) => { op.facilities[k] = { level: 0 }; });
  op.facilities.wall = { level: 3 };
  op.facilities.watchtower = { level: 2 };
  const dType = Object.keys(D143)[0];
  op.defenses = [{ slot: 0, type: dType, level: 2, garrisonId: null }];
  op.buildQueue = [{ kind: 'facility', id: 'watchtower', targetLevel: 3, cost: { wood: 77 } }];
  raw.bases.push(op);
  raw.research.levels.e_outpost = 2;
  raw.research.levels.e_wall = 1;
  raw.research.queue = [{ id: 'e_cost', level: 1, cost: { wood: 11 } }];
  const want = {};
  const add = (c) => Object.entries(c).forEach(([k, n]) => { want[k] = (want[k] || 0) + n; });
  add(bec143(1));
  for (let lv = 2; lv <= 3; lv += 1) add(F143.wall.cost(lv));
  for (let lv = 1; lv <= 2; lv += 1) add(F143.watchtower.cost(lv));
  for (let lv = 1; lv <= 2; lv += 1) add(D143[dType].cost(lv));
  add({ wood: 77 });
  for (let lv = 1; lv <= 2; lv += 1) add(rc143('e_outpost', lv, RR143.e_outpost));
  add(rc143('e_wall', 1, RR143.e_wall));
  add({ wood: 11 });
  const before = JSON.parse(JSON.stringify({ r: raw.resources, s: raw.supplies, c: raw.player.coins, p: raw.player.parts || 0 }));
  const m = SaveManager.migrate(raw);
  const got = (k) => (k === 'coins' ? m.player.coins - before.c : k === 'parts' ? (m.player.parts || 0) - before.p : k in m.resources ? m.resources[k] - before.r[k] : (m.supplies[k] || 0) - (before.s[k] || 0));
  const bad = Object.entries(want).filter(([k, n]) => Math.abs(got(k) - Math.round(n)) > 1);
  assert(m.bases.length === 1 && m.bases[0].kind === 'shelter' && !m.bases.some((b) => b.kind === 'outpost'), '舊存檔的前哨站被拆除，只留下避難所');
  assert(!bad.length, `前哨站與擴張科技全額退還（不符：${bad.map(([k, n]) => `${k} ${got(k)}/${Math.round(n)}`).join('、') || '無'}）`);
  assert(!m.research.levels.e_outpost && !m.research.levels.e_wall && !m.research.queue.some((q) => q.id === 'e_cost'), '擴張科技等級與排隊中的擴張科技都移除');
  assert(m.log[0].msg.includes('前哨站與擴張科技已移除') && m.log[0].msg.includes('舊前哨站'), '事件紀錄說明前哨站已移除');
  const m2 = SaveManager.migrate(JSON.parse(JSON.stringify(m)));
  assert(m2.player.coins === m.player.coins && !m2.log[0].msg.includes('前哨站與擴張科技已移除，建造') || m2.log.length === m.log.length, '再次讀檔不會重複退還');
  const { RESEARCH_BRANCHES: RB143, RESEARCH: R143 } = await import('../src/config/research.js');
  assert(!RB143.expansion && !Object.values(R143).some((r) => r.branch === 'expansion'), '研究頁不再有擴張科技');
}

// ---- 144. v12 倖存者名單：至少 250 組、最多 6 個字；自己的倖存者不同名 ----
{
  const { SURVIVOR_NAMES: SN } = await import('../src/config/survivors.js');
  const { createSurvivor } = await import('../src/core/GameState.js');
  assert(SN.length >= 250 && new Set(SN).size === SN.length && SN.every((n) => [...n].length <= 6), `倖存者名單 ${SN.length} 組、不重複、最多 6 個字`);
  const gn = Game.newGame({ playerName: 'N144', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  ['阿傑', '阿傑', '小美', '阿傑'].forEach((n) => { const sv = createSurvivor(n, 'medic', 5); gn.state.survivors.push(sv); });
  const ren = gn.survivors.dedupeNames();
  const names = gn.state.survivors.map((x) => x.name);
  assert(ren.length === 2 && new Set(names).size === names.length && names.filter((n) => n === '阿傑').length === 1, `讀檔時同名的倖存者改名（${ren.join('、')}）`);
  const c = gn.survivors.makeCandidates(40, 5);
  const all = [...gn.state.survivors.map((x) => x.name), ...c.map((x) => x.name)];
  assert(new Set(all).size === all.length, '同一批候選人彼此不同名，也不和現有倖存者同名');
  const dup = createSurvivor(names[1], 'scout', 3);
  gn.survivors.addSurvivor(dup);
  assert(gn.state.survivors.filter((x) => x.name === names[1]).length === 1, '加入同名倖存者時自動改名');
}

// ---- 145. v12 NPC 名稱：中二風格、同一張地圖上不重複 ----
{
  const { NPC_NAMES: NN } = await import('../src/config/npcs.js');
  const { NpcSystem: NS } = await import('../src/systems/NpcSystem.js');
  assert(NN.length >= 300 && new Set(NN).size === NN.length, `NPC 名稱 ${NN.length} 種、不重複`);
  assert(typeof NS.prototype.nameFor === 'function', 'v18：NPC 名稱依名額與種子決定（所有玩家相同）');
  const g145 = Game.newGame({ playerName: 'N145', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  g145.state.map.pois = fillPois([], 25.0339, 121.5645);
  g145.shelter.establish(g145.state.map.pois.find((p) => g145.shelter.canEstablish(p).ok));
  await npcFill(g145);
  const names = g145.npcs.list.map((n) => n.name);
  assert(names.length > 0 && new Set(names).size === names.length && names.every((n) => NN.includes(n)), `地圖上的 NPC 名稱不重複（${names.length} 個：${names.slice(0, 4).join('、')}…）`);
}

// ---- 146. v12.0.1 集結隊伍戰力：與倖存者顯示的戰力相同 ----
{
  const { AssistSystem: AS } = await import('../src/systems/AssistSystem.js');
  const { DungeonSystem: DS } = await import('../src/systems/DungeonSystem.js');
  const g146 = Game.newGame({ playerName: 'R146', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  const sv = g146.survivors.list[0];
  const real = g146.survivors.stats(sv).power;
  const pw = DS.powerOf({ u: AS.unitData(g146, sv, 0, { withMeds: true }) });
  assert(Math.abs(pw - real) <= Math.max(3, real * 0.01), `集結隊員戰力 ${pw} ≈ 倖存者戰力 ${real}`);
  const { unitPower: UP } = await import('../src/utils/math.js');
  g146.state.map.pois = fillPois([], 25.0339, 121.5645);
  g146.shelter.establish(g146.state.map.pois.find((p) => g146.shelter.canEstablish(p).ok));
  await npcFill(g146);
  const n146 = g146.npcs.list[0];
  const want = g146.npcs.garrison(n146, { assault: true, raw: true }).reduce((x, e) => x + UP(e), 0);
  assert(n146 && g146.npcs.displayPower(n146) === want && want > g146.npcs.power(n146), `NPC 建議戰力改用同一套公式（${Math.round(g146.npcs.power(n146))} → ${want}）`);
}

// ---- 147. v12.2 高等裝備製作耗材加重、拆解固定回收三成 ----
{
  const { craftRecipe: CR, craftTierMul: CTM } = await import('../src/systems/EquipmentSystem.js');
  const { ITEM_MODELS: IM } = await import('../src/config/equipment.js');
  const total = (o) => Object.entries(o).filter(([k]) => k !== 'wood').reduce((a, [, v]) => a + v, 0);
  assert(CTM(5) === 1 && CTM(6) === 1.25 && CTM(10) === 2.25, 'T1～T5 耗材不變、T6 起逐級加重（T10 ×2.25）');
  const helm = Object.values(IM).find((m) => m.name === '鈦合金頭盔');
  assert(helm && total(CR(helm)) >= 45, `T10 鈦合金頭盔耗材加重（${total(CR(helm))}）`);
  const g147 = Game.newGame({ playerName: 'E147', classId: 'warrior', lat: 25, lon: 121 });
  const hid = Object.keys(IM).find((k) => IM[k] === helm);
  const it = g147.equipment.generate({ level: 50, model: hid, rarity: 'common' });
  const back = g147.equipment.dismantleValue(it);
  const rec = CR(helm);
  assert(Object.entries(back).filter(([k]) => k !== 'parts').every(([k, v]) => v <= rec[k] && v <= Math.max(1, Math.round(rec[k] * 0.3))), `拆解高等裝備只回收約三成材料（${total(back)}/${total(rec)}）`);
}

// ---- 148. v12.2 每日物資箱的彈藥至少夠打兩場戰鬥 ----
{
  const { QuestSystem: QS } = await import('../src/systems/QuestSystem.js');
  const { AMMO_FOR: AF, SUPPLIES: SP } = await import('../src/config/supplies.js');
  const ammoKeys = Object.keys(SP).filter((k) => SP[k].cat === 'ammo');
  assert(ammoKeys.every((k) => QS.ammoFloor(k) >= 2 * Math.max(0, ...Object.values(AF).filter((x) => x.ammo === k).map((x) => x.perFight))), `彈藥保底＝最耗彈武器兩場（${ammoKeys.map((k) => `${SP[k].name}${QS.ammoFloor(k)}`).join('、')}）`);
  let bad = 0; let seen = 0;
  for (let i = 0; i < 40; i += 1) {
    const gq = Game.newGame({ playerName: `Q${i}`, classId: 'warrior', lat: 25, lon: 121 });
    gq.state.rng = { seed: 1000 + i, n: 0 };
    const before = { ...(gq.state.supplies || {}) };
    gq.quests.openChestNow();
    ammoKeys.forEach((k) => { const got = (gq.state.supplies?.[k] || 0) - (before[k] || 0); if (got > 0) { seen += 1; if (got < QS.ammoFloor(k)) bad += 1; } });
  }
  assert(bad === 0, `每日物資箱開出的彈藥都夠打兩場（開出 ${seen} 次，不足 ${bad} 次）`);
  // v17.0.2：物資箱加強：金錢＝指揮官等級 × 50、Lv30 以上裝備至少優良
  {
    const { RARITY_ORDER: RO } = await import('../src/config/equipment.js');
    const gq = Game.newGame({ playerName: 'QC', classId: 'warrior', lat: 25, lon: 121 });
    gq.survivors.leader().level = 35;
    const c0 = gq.state.player.coins;
    const rar = [];
    gq.equipment.addItem = (it) => { rar.push(it.rarity); return true; };
    gq.quests.openChestNow();
    const coinsGot = gq.state.player.coins - c0;
    for (let i = 0; i < 30; i += 1) gq.quests.openChestNow();
    assert(coinsGot === 35 * 50 && rar.length > 0 && rar.every((r) => RO.indexOf(r) >= RO.indexOf('uncommon')), `每日物資箱：金錢 ${coinsGot}、Lv30 以上裝備至少優良（${[...new Set(rar)].join('、')}）`);
  }
}

// ---- 149. v12.2.1 分頁從背景回來：先結算隊伍返程（含 19:30 自動回家），再補算屍潮 ----
{
  const gb = Game.newGame({ playerName: 'BG149', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gb.state.map.pois = fillPois([], 25.0339, 121.5645);
  gb.shelter.establish(gb.state.map.pois.find((p) => gb.shelter.canEstablish(p).ok));
  const lead = gb.survivors.leader();
  const poi = gb.state.map.pois.find((p) => !gb.shelter.baseAtPoi(p.id) && gb.exploration.start(p.id, [lead.id], 5, false, Date.now() - 3600e3, {}).ok);
  const exp = gb.state.expeditions[0];
  assert(poi && exp, '派出一支隊伍');
  // 這支隊伍在背景期間已經回到家（行程結束時間已過），但遊戲還沒結算
  exp.endAt = Date.now() - 60e3;
  gb.state.lastTickAt = Date.now() - 10 * 60e3;
  let outWhenSiege = null;
  const realUpdate = gb.siege.update.bind(gb.siege);
  gb.siege.update = (dt) => { if (outWhenSiege == null) outWhenSiege = gb.state.expeditions.length; return realUpdate(dt); };
  gb.siegeCatchUp(5);
  assert(outWhenSiege === 0 && lead.status === 'idle', `補算屍潮之前，已經回到家的隊伍先回到避難所（補算時外出隊伍 ${outWhenSiege}）`);
}

// ---- 150. 快速換裝：遠程與近戰各自比較（不互相影響） ----
{
  for (const ammo of [0, 67]) {
    const gq = Game.newGame({ playerName: `QE150${ammo}`, classId: 'warrior', lat: 25, lon: 121 });
    const sv = gq.survivors.leader(); sv.level = 40;
    const mk = (type, level, rarity) => { const it = gq.equipment.generate({ level, type, rarity }); gq.equipment.addItem(it); return it; };
    gq.equipment.items.filter((i) => i.slot === 'weapon' || i.slot === 'melee').forEach((i) => { Object.keys(sv.equipment).forEach((k) => { if (sv.equipment[k] === i.id) sv.equipment[k] = null; }); gq.equipment.removeItem(i.id); });
    gq.state.supplies = { ...(gq.state.supplies || {}), ammo9: ammo, ammo556: ammo };
    const pistol = mk('pistol', 9, 'common'); gq.equipment.equip(sv.id, pistol.id);
    const knife = mk('melee', 60, 'legendary'); gq.equipment.equip(sv.id, knife.id);
    const rifle = mk('rifle', 40, 'legendary');
    const weakKnife = mk('melee', 5, 'poor');
    gq.equipment.quickEquip(sv.id);
    assert(sv.equipment.weapon === rifle.id && sv.equipment.melee === knife.id, `快速換裝：遠程換成較強的步槍、近戰保留較強的刀，互不影響（彈藥 ${ammo}）`);
    void weakKnife;
  }
}

// ---- 151. v12.2.1 超渡素質在保底～100% 之間重新分配 ----
{
  const { washQuality: WQ } = await import('../src/systems/RebirthSystem.js');
  let atF = 0; let min = 100; let max = 0; const N = 20000;
  for (let i = 0; i < N; i += 1) { const q = WQ(6); if (q === 6) atF += 1; min = Math.min(min, q); max = Math.max(max, q); }
  assert(min >= 6 && max <= 100 && atF / N < 0.1, `超渡素質不低於保底、也不會大量停在保底（停在保底 ${(atF / N * 100).toFixed(1)}%）`);
  assert(WQ(0, () => 0) === 0 && WQ(10, () => 0) === 10 && WQ(10, () => 0.9999999) === 100, '保底與上限正確');
}

// ---- 152. v12.3.1 參加集結的「前往集結點」預估依載具速度計算 ----
{
  const gv = Game.newGame({ playerName: 'RV152', classId: 'warrior', lat: 25, lon: 121 });
  gv.state.map.pois = fillPois([], 25, 121);
  gv.shelter.establish(gv.state.map.pois.find((p) => gv.shelter.canEstablish(p).ok));
  const sh = gv.shelter.primary();
  const d = { home: { lat: sh.lat + 0.02, lon: sh.lon } };
  const walk = gv.rally.gatherEstimate(d, [gv.survivors.leader().id], []);
  const car = gv.vehicles.create('car'); gv.vehicles.add(car);
  const fast = car ? gv.rally.gatherEstimate(d, [gv.survivors.leader().id], [car.id]) : walk;
  assert(walk > 0 && (!car || fast < walk), `前往集結點預估：步行 ${Math.round(walk / 1000)} 秒，載具 ${Math.round(fast / 1000)} 秒`);
}

// ---- 5. 通行碼雜湊（純 JS SHA-256 與 Node crypto 結果一致）----
let ref = 'jdqs-gate:密碼 test';
for (let i = 0; i < ACCESS_ITERATIONS; i += 1) ref = crypto.createHash('sha256').update(ref).digest('hex');
assert(hashAccessCode('  密碼 test ') === ref, '通行碼雜湊與 Node crypto 一致（並忽略前後空白）');

// ---- v13：固定方形世界地圖、指定深淵區、範圍外避難所搬進範圍 ----
{
  const W = await import('../src/config/world.js');
  const { generateWorldPois } = await import('../src/map/WorldGen.js');
  const Z = await import('../src/config/zones.js');
  const wp = generateWorldPois();
  assert(wp.length > 950 && wp.length < 1050 && wp.every((p) => W.inWorld(p.lat, p.lon)), `v18：整張地圖約 1,000 個地點、都在範圍內（${wp.length} 棟）`);
  {
    // v18：各區地點比例（安全 14%、一般 13%、警戒 15%、危險 16%、致死 16%、深淵 25%）
    const want = [14, 13, 15, 16, 16, 25];
    const got = want.map((_, z) => (wp.filter((p) => Z.zoneIndexAt(p.lat, p.lon) === z).length / wp.length) * 100);
    assert(got.every((v, z) => Math.abs(v - want[z]) <= 2), `v18：各區地點比例符合規劃（${got.map((v) => v.toFixed(1)).join('／')}）`);
  }
  {
    // v15：建築種類與規模依新地圖重新分配（整體比例、各區規模符合規劃）
    const CV = await import('../src/config/civilization.js');
    const T = { residential: 15.2, shop: 6.5, supermarket: 4.3, forest: 18, gasStation: 7, factory: 7, garage: 5, recycling: 6, pharmacy: 10, hospital: 3, warehouse: 6.5, school: 6.5, police: 4.4 };
    const nm = wp.filter((p) => p.type !== 'military');
    // v18：地點減為 1,000 個，比例的抽樣誤差較大：容許 3 個標準差
    const sd = (pct, n) => 3 * Math.sqrt(pct * (100 - pct) / n);
    const off = Object.entries(T).filter(([k, v]) => Math.abs(nm.filter((p) => p.type === k).length / nm.length * 100 - v) > Math.max(1, sd(v, nm.length))).map(([k]) => k);
    assert(!off.length, `v15：地圖建築種類比例符合規劃（偏差超過 3 個標準差：${off.join('、') || '無'}）`);
    const mil = wp.filter((p) => p.type === 'military').length / wp.length * 100;
    assert(mil > 0.3 && mil < 1, `v15：軍事基地約佔全部地點 0.6%（${mil.toFixed(2)}%）`);
    const K = ['small', 'medium', 'large', 'huge'];
    const bad = CV.SIZE_BY_ZONE.map((tgt, z) => {
      const zp = wp.filter((p) => Z.zoneIndexAt(p.lat, p.lon) === z);
      return K.some((k, i) => Math.abs(zp.filter((p) => CV.baseSizeOf(p) === k).length / zp.length * 100 - tgt[i]) > Math.max(3, sd(tgt[i], zp.length))) ? z : null;
    }).filter((z) => z != null);
    assert(!bad.length, `v15：各區建築規模比例符合規劃（偏差超過 3 個標準差：${bad.join('、') || '無'}）`);
  }
  assert(generateWorldPois().map((p) => p.id).join() === wp.map((p) => p.id).join(), '所有玩家的地圖建築相同');
  {
    // 依固定地圖重新校正：各類資源的建築比例符合規劃（食物 26、木材 18、燃料 7、零件布料 18、藥品 13、裝備彈藥 18）
    const cnt = {};
    wp.forEach((p) => { cnt[p.type] = (cnt[p.type] || 0) + 1; });
    const pct = (...ks) => (ks.reduce((a, k) => a + (cnt[k] || 0), 0) / wp.length) * 100;
    const got = { food: pct('residential', 'shop', 'supermarket'), wood: pct('forest'), fuel: pct('gasStation'), part: pct('factory', 'garage', 'recycling'), med: pct('pharmacy', 'hospital'), gear: pct('warehouse', 'school', 'police', 'military') };
    const want = { food: 26, wood: 18, fuel: 7, part: 18, med: 13, gear: 18 };
    assert(Object.keys(want).every((k) => Math.abs(got[k] - want[k]) <= 2.5), `固定地圖的資源建築比例符合規劃（${Object.entries(got).map(([k, v]) => `${k} ${v.toFixed(1)}%`).join('、')}）`);
  }
  for (let k = 0; k < 50; k += 1) {
    const r = W.randomInWorld();
    if (!W.inWorld(r.lat, r.lon)) { assert(false, '隨機起點在範圍內'); break; }
  }
  // v18：區域隨機分布在整張地圖：左、中、右三等分都有安全區與深淵區
  {
    const B = W.WORLD_BOUNDS;
    const third = (p) => Math.min(2, Math.floor(((p.lon - B.w) / (B.e - B.w)) * 3));
    const has = (z) => [0, 1, 2].every((t) => wp.some((p) => third(p) === t && Z.zoneIndexAt(p.lat, p.lon) === z));
    assert(has(0) && has(5), 'v18：區域隨機分布（地圖左、中、右都有安全區與深淵區）');
    const { baseSizeOf: bso } = await import('../src/config/civilization.js');
    const wp2 = generateWorldPois();
    const hugeLow = wp2.filter((p) => Z.zoneIndexAt(p.lat, p.lon) <= 3 && bso(p) === 'huge').length;
    const hugeAbyss = wp2.filter((p) => Z.zoneIndexAt(p.lat, p.lon) === 5 && bso(p) === 'huge').length;
    assert(hugeLow === 0 && hugeAbyss > 50, `巨型建築只在致死區與深淵區（危險區以下 ${hugeLow} 棟、深淵區 ${hugeAbyss} 棟）`);
  }
  // 範圍外的避難所：整座搬進範圍內，設施保留
  const gm = Game.newGame({ playerName: 'M13', classId: 'warrior', lat: 24.1, lon: 120.6 });
  gm.state.map.pois = fillPoisAt([], 24.1, 120.6);
  gm.shelter.establish(gm.state.map.pois.find((p) => gm.shelter.canEstablish(p).ok));
  const shm = gm.shelter.primary();
  shm.facilities.farm.level = 7;
  assert(!W.inWorld(shm.lat, shm.lon), '測試：避難所在範圍外');
  gm.genMap();
  const moved = gm.shelter.moveIntoWorld();
  assert(moved && W.inWorld(shm.lat, shm.lon) && shm.facilities.farm.level === 7 && gm.shelter.primary() === shm, `範圍外的避難所整座搬進範圍內，設施保留（${moved?.name}）`);
  assert(!gm.shelter.moveIntoWorld(), '已經在範圍內就不再搬');
  // 夜晚殭屍群只在範圍內
  setHour(gm, 22);
  gm.zombies.refresh();
  assert(gm.state.map.zombieGroups.length > 0 && gm.state.map.zombieGroups.every((z) => W.inWorld(z.lat, z.lon)), `夜晚殭屍群只出現在範圍內（${gm.state.map.zombieGroups.length} 群）`);
  // 舊存檔：地圖中心在範圍外時改到範圍中心
  const mig = SaveManager.migrate({ version: 31, player: { name: 'x' }, map: { center: { lat: 35, lon: 139 }, pois: [] } });
  assert(mig && W.inWorld(mig.map.center.lat, mig.map.center.lon), '舊存檔的地圖中心移到固定地圖範圍內');
}

// ---- v13.1：舊名單的倖存者換成新名單的名字 ----
{
  const { SURVIVOR_NAMES: SN } = await import('../src/config/survivors.js');
  const { SurvivorSystem: SS } = await import('../src/systems/SurvivorSystem.js');
  const gn = Game.newGame({ playerName: '老大', classId: 'warrior', lat: 25.03, lon: 121.57 });
  const a = gn.survivors.makeCandidate(5);
  const b = gn.survivors.makeCandidate(5);
  const c = gn.survivors.makeCandidate(5);
  a.name = '舊名字甲';
  b.name = '舊名字乙';
  c.name = SN[3];
  [a, b, c].forEach((x) => gn.state.survivors.push(x));
  const lvA = a.level;
  const mig = SaveManager.migrate({ ...JSON.parse(JSON.stringify(gn.state)), version: 32 });
  assert(mig.renameLegacy === true, '舊存檔標記要換成新名單名字');
  gn.state.renameLegacy = true;
  gn.survivors.renameLegacy();
  const names = gn.state.survivors.map((x) => x.name);
  assert(SS.isNewName(a.name) && SS.isNewName(b.name) && c.name === SN[3] && a.level === lvA, `舊名單的倖存者換成新名字，新名單的不變（${a.name}、${b.name}）`);
  assert(gn.survivors.leader().name === '老大', '領袖保留玩家自己取的名字');
  assert(new Set(names).size === names.length, '換名後不會重複');
  assert(gn.state.log.some((l) => l.msg.includes('舊名字甲 →')), '事件紀錄留下舊名與新名對照');
  assert(!gn.survivors.renameLegacy().length, '已經是新名字就不再更換');
}

// ---- v13.1：探索遇到的倖存者依品級（含以上）留下，其他自動婉拒 ----
{
  const gk = Game.newGame({ playerName: 'K', classId: 'warrior', lat: 25.03, lon: 121.57 });
  assert(gk.survivors.keepMin() === 'poor' && gk.survivors.keeps({ rarity: 'poor' }), '預設全部留下');
  assert(gk.survivors.setKeepMin('rare').ok && !gk.survivors.keeps({ rarity: 'uncommon' }) && gk.survivors.keeps({ rarity: 'rare' }) && gk.survivors.keeps({ rarity: 'legendary' }), '設定精良以上：精良含以上留下，優良以下婉拒');
  assert(!gk.survivors.setKeepMin('xx').ok, '不能設定不存在的品級');
}

// ---- v13.2：地窖提高倉庫上限、屍潮突破時駐守者撤進地窖 ----
{
  const { cellarShelter, cellarStoragePct } = await import('../src/config/facilities.js');
  assert([1, 5, 10, 15].map(cellarShelter).join() === '1,3,5,8' && cellarShelter(0) === 0, '地窖可躲人數：Lv1 1 人、Lv5 3 人、Lv10 5 人、Lv15 8 人');
  assert(Math.abs(cellarStoragePct(10) - 0.2) < 1e-9 && cellarStoragePct(0) === 0, '地窖每級倉庫上限 +2%');
  const gq = Game.newGame({ playerName: 'Q', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  const bq = gq.shelter.primary();
  const cap0 = gq.resources.storageCap();
  bq.facilities.cellar.level = 10;
  const cap1 = gq.resources.storageCap();
  assert(Math.abs(cap1 / cap0 - 1.2) < 0.01, `地窖 Lv10 倉庫上限 +20%（${cap0} → ${cap1}）`);
  // 駐守者：等級高的優先撤進地窖
  const gs = [0, 1, 2, 3, 4, 5, 6].map((i) => { const c = gq.survivors.makeCandidate(3); c.level = 10 + i; c.job = 'guard'; c.status = 'idle'; gq.state.survivors.push(c); return c; });
  gq.state.survivors.forEach((x) => { if (!gs.includes(x)) x.job = 'idle'; });
  const inj = gq.siege.of(bq.id).injureGuards();
  const top = [...gs].sort((a, b) => b.level - a.level).slice(0, 5).map((x) => x.name);
  assert(inj.filter((x) => x.cellar).map((x) => x.name).sort().join() === top.sort().join() && inj.filter((x) => x.cellar).every((x) => !x.severe && !x.light), `屍潮突破時等級最高的 5 位駐守者撤進地窖不受傷（Lv10 地窖）`);
}

// ---- v14：避難所只能建在左側安全區、改版後免費重選一次 ----
{
  const Z = await import('../src/config/zones.js');
  const gf = Game.newGame({ playerName: 'F14', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gf.genMap();
  const safe = gf.state.map.pois.filter((p) => Z.inPlayerSafe(p.lat, p.lon));
  const abyss = gf.state.map.pois.find((p) => Z.zoneIndexAt(p.lat, p.lon) === 5);
  assert(!gf.shelter.canEstablish(abyss).ok && gf.shelter.canEstablish(safe[0]).ok, '避難所只能建在左側安全區');
  gf.shelter.establish(abyss); // 不能建
  assert(!gf.shelter.primary(), '深淵區不能建立避難所');
  // 舊玩家：避難所在深淵區（舊地圖），改版後可免費重選
  const old = gf.shelter.establish({ ...safe[0] }).base;
  Object.assign(old, { lat: abyss.lat, lon: abyss.lon, poiId: abyss.id, name: abyss.name, size: 'huge' });
  old.facilities.farm.level = 14;
  gf.state.resources.food = 777;
  const mig = SaveManager.migrate({ ...JSON.parse(JSON.stringify(gf.state)), version: 33 });
  assert(!mig.freeRelocate && mig.guideSeen === 0, 'v19.27.1：舊存檔未使用的免費搬家取消，仍顯示新玩法說明');
  const { grantFreeMove, freeMoveLeft, FREE_MOVE_MS } = await import('../src/systems/freeMove.js');
  grantFreeMove(gf.state, Date.now() - FREE_MOVE_MS - 1000);
  assert(FREE_MOVE_MS === 3 * 86400000 && !freeMoveLeft(gf.state) && gf.shelter.canFreeMove(safe[2]).reason === '免費搬家已過期', '免費搬家超過 3 天自動失效');
  grantFreeMove(gf.state);
  // v18.2：免費重選不限區域，但不能搬進 NPC 據點的封鎖範圍
  const abyss2 = gf.state.map.pois.find((p) => Z.zoneIndexAt(p.lat, p.lon) === 5 && p.id !== abyss.id);
  gf.state.npcs.list.push({ id: 'npcB', name: '封鎖幫', lat: abyss2.lat, lon: abyss2.lon, level: 1, resources: {}, coins: 0 });
  const blockedMove = gf.shelter.canFreeMove(abyss2);
  assert(!blockedMove.ok && blockedMove.reason.includes('封鎖幫'), `v18.2：免費重選不能搬進 NPC 封鎖範圍（${blockedMove.reason}）`);
  gf.state.npcs.list = gf.state.npcs.list.filter((n) => n.id !== 'npcB');
  const r = gf.shelter.freeMove(abyss2);
  const nb = gf.shelter.primary();
  assert(r.ok && Z.zoneIndexAt(nb.lat, nb.lon) === 5 && nb.size === 'huge' && nb.facilities.farm.level === 14 && gf.state.resources.food === 777, 'v18.2：免費重選可以搬到深淵區，規模、設施、資源全部保留');
  assert(!gf.state.freeRelocate && !gf.shelter.canFreeMove(safe[2]).ok, '免費重選只能用一次');
  const { GUIDE_VERSION } = await import('../src/ui/GuideDialog.js');
  assert(GUIDE_VERSION === 17, 'v17：遊戲說明版本 17（改版後重新顯示）');
  // v15：地圖重劃後再給一次免費重選（沒用掉的不重複增加）；不在安全區的避難所自動搬進安全區
  const used = SaveManager.migrate({ ...JSON.parse(JSON.stringify(gf.state)), version: 34 });
  assert(!used.freeRelocate && used.guideSeen === 0, 'v19.27.1：舊存檔不再給免費搬家');
  const kept = SaveManager.migrate({ ...JSON.parse(JSON.stringify(gf.state)), version: 34, freeRelocate: true });
  assert(!kept.freeRelocate, 'v19.27.1：還沒用掉的免費搬家取消');
  assert(!SaveManager.migrate({ ...JSON.parse(JSON.stringify(gf.state)), version: 61, freeRelocate: true }).freeRelocate, '存檔 61 未使用的免費搬家取消');
  const mv = gf.shelter.primary();
  const normalPoi = gf.state.map.pois.find((p) => Z.zoneIndexAt(p.lat, p.lon) === 1);
  Object.assign(mv, { lat: normalPoi.lat, lon: normalPoi.lon, poiId: normalPoi.id, name: normalPoi.name });
  const moved = gf.shelter.moveIntoWorld();
  assert(!moved && mv.poiId === normalPoi.id, 'v18.2：地圖範圍內、不在安全區的避難所不會被強制搬回安全區');
  // v18.2：一般搬遷（放棄後重建）也不限區域；第一次建立仍只能在安全區（上面已測）
  const rl = gf.shelter.abandon(mv.id);
  const lethal = gf.state.map.pois.find((p) => Z.zoneIndexAt(p.lat, p.lon) === 4 && !gf.npcs.blockerOf(p));
  const re = gf.shelter.establish(lethal);
  const nb2 = gf.shelter.primary();
  assert(rl.ok !== false && re.ok && nb2.poiId === lethal.id && nb2.facilities.farm.level === 14, `v18.2：搬遷避難所可以搬到致死區，設施保留（${re.reason || ''}）`);
}

// ---- v15.7：屍潮波次間隔約 15 秒（每波數量不變） ----
{
  const gw = Game.newGame({ playerName: 'W', classId: 'warrior', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  const sg = gw.siege.of(gw.state.bases[0].id);
  const lulls = Array.from({ length: 20 }, () => { sg.startWave(); return sg.lull; });
  assert(lulls.every((x) => x >= 12 && x <= 18), `屍潮每波間隔約 15 秒（${Math.min(...lulls).toFixed(1)}～${Math.max(...lulls).toFixed(1)}）`);
}

// ---- v15.10：現實凌晨（台灣時間 00:00～08:00）：勢力合計、每位玩家被掠奪各 3 小時最多一次 ----
{
  Object.assign(NQ, NQ0);
  const tw = (h, m = 0) => Date.UTC(2026, 10, 10, h - 8, m); // 台灣時間 11/10 h:m
  assert(NQAt(tw(0)) && NQAt(tw(7, 59)) && !NQAt(tw(8)) && !NQAt(tw(23, 59)) && !NQAt(tw(12)) && NQ.gapMs === 3 * 3600000, '凌晨時段為台灣時間 00:00～08:00、間隔 3 小時');
  assert(NQSpan(tw(23, 30), tw(0, 30)) && NQSpan(tw(7, 30), tw(8, 30)) && !NQSpan(tw(8), tw(9)), '出發或抵達落在凌晨都算凌晨');
  const gz = Game.newGame({ playerName: 'Z', classId: 'warrior', lat: 25, lon: 121 });
  gz.state.map.pois = fillPois([], 25, 121);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  gz.time.phase = () => ({ zombies: false });
  gz.npcs.allowConcurrentRaid = () => true;
  gz.npcs.raidLevelCap = () => 99;
  const nz = gz.npcs.spawnAt(gz.state.map.pois.filter((p) => !gz.shelter.baseAtPoi(p.id))[1], 'q', Date.now(), true);
  const raid = (t) => { nz.trip = null; gz.npcs.launchRaid(nz, t); return nz.trip?.kind === 'raid'; };
  const r1 = raid(tw(1)); const r2 = raid(tw(2)); const r3 = raid(tw(4, 1)); const r4 = raid(tw(12)); const r5 = raid(tw(12, 30));
  assert(r1 && !r2 && r3 && r4 && r5, `NPC 掠奪：凌晨每位玩家 3 小時最多一次、白天不受限（${[r1, r2, r3, r4, r5].join('/')}）`);
  NQ.to = NQ.from;
}

// ---- v15.8.1：自己攻打控制點／NPC 據點：打贏沒倒下 +3%，倒下只扣 3% ----
{
  const { RALLY_XP: RX } = await import('../src/config/npcs.js');
  const { xpToNext: x2n } = await import('../src/config/survivors.js');
  const gx = Game.newGame({ playerName: 'X', classId: 'warrior', lat: 25, lon: 121 });
  const sv = gx.survivors.leader();
  sv.level = 20; sv.xp = Math.round(x2n(20) / 2);
  const tot0 = gx.survivors.totalXp(sv);
  const res = { kills: [], bossKills: 0, eliteKills: 0, xp: 0, coins: 0, parts: {}, victory: true, team: [{ id: sv.id, hp: 50, down: false }] };
  gx.combat.applyOutcome([sv], res, Date.now(), { attackXp: RX });
  const gain = gx.survivors.totalXp(sv) - tot0;
  assert(Math.abs(gain - (5 + Math.round(x2n(20) * 0.01))) <= 2 && res.winBonus?.length === 1, `攻打打贏：沒倒下的隊員另得升級所需經驗的 1%（+${gain}）`);
  const tot1 = gx.survivors.totalXp(sv);
  gx.combat.applyOutcome([sv], { ...res, victory: false, winBonus: null, team: [{ id: sv.id, hp: 0, down: true }] }, Date.now(), { attackXp: RX });
  const lost = tot1 - gx.survivors.totalXp(sv);
  assert(Math.abs(lost - Math.round(x2n(20) * 0.03)) <= 2, `攻打倒下只扣升級所需經驗的 3%（-${lost}）`);
  sv.severe = false;
  const tot2 = gx.survivors.totalXp(sv);
  gx.combat.applyOutcome([sv], { ...res, winBonus: null }, Date.now());
  assert(gx.survivors.totalXp(sv) - tot2 === 5, '探索等其他戰鬥不加勝利經驗');
}

// ---- v15.8.1：背包滿了先回家：總計包含返程＋之後每一站＋最後回家 ----
{
  const gi = Game.newGame({ playerName: 'I', classId: 'warrior', lat: 25, lon: 121 });
  gi.state.map.pois = fillPois([], 25, 121);
  gi.shelter.establish(gi.state.map.pois.find((p) => gi.shelter.canEstablish(p).ok));
  setHour(gi, 10);
  const home = gi.shelter.primary();
  const near = gi.state.map.pois.filter((p) => !gi.shelter.baseAtPoi(p.id) && !p.npc && haversine(p.lat, p.lon, home.lat, home.lon) < 900).slice(0, 3);
  const r = gi.exploration.start(near[0].id, [gi.survivors.leader().id], 1, false, Date.now());
  assert(r.ok, '派出探索');
  const e = r.exp;
  gi.exploration.enqueue(e.id, near[1].id);
  gi.exploration.enqueue(e.id, near[2].id);
  // 測試用：已經在返程（背包滿了：搜完時判定不前往下一站），佇列還在
  e.chainChecked = true;
  const now = e.startAt + e.travelMs + e.searchMs + Math.round(e.travelMs / 2);
  const it = gi.exploration.itinerary(e, now);
  const back = Math.max(0, e.endAt - now);
  assert(it.phase === 'returning' && it.queueOnHold && it.holdStops.length === 2 && !it.stops.length, '返程中、佇列等回家後再前往');
  const sum = back + it.holdStops.reduce((s, x) => s + x.totalMs, 0) + it.backMs;
  assert(Math.abs(it.currentMs - back) < 50 && Math.abs(it.totalMs - sum) < 50 && it.totalMs > back + it.holdStops[0].travelMs && it.backMs > 0, `總計＝返程＋之後每一站＋最後回家（${Math.round(back / 1000)} 秒 → 總計 ${Math.round(it.totalMs / 1000)} 秒）`);
  const p0 = gi.exploration.plan(near[1], [gi.survivors.leader()], gi.exploration.searchMinutes(near[1]), now + back);
  assert(Math.abs(it.holdStops[0].travelMs - p0.travelMs) < 50, '回家後的第一站從避難所出發計算');
  assert(Math.abs(it.endAt - (now + it.totalMs)) < 5, '預計回到避難所的時間＝最後一站回家');
  e.recalled = true;
  const itR = gi.exploration.itinerary(e, now);
  assert(!itR.queueOnHold && Math.abs(itR.totalMs - back) < 50, '召回的隊伍回家後不再前往佇列：總計只算返程');
}

// ---- v15.9.2：單人攻打 NPC 據點：沒有攻打倒數、抵達就交戰（同集結），走回家才收到報告 ----
{
  const gr2 = Game.newGame({ playerName: 'RA', classId: 'warrior', lat: 25, lon: 121 });
  gr2.state.map.pois = fillPois([], 25, 121);
  gr2.shelter.establish(gr2.state.map.pois.find((p) => gr2.shelter.canEstablish(p).ok));
  setHour(gr2, 10);
  const free = gr2.state.map.pois.filter((p) => !gr2.shelter.baseAtPoi(p.id));
  const nn = gr2.npcs.spawnAt(free[3], 'ra', Date.now(), true);
  const L2 = gr2.survivors.leader();
  const st = gr2.exploration.start(nn.id, [L2.id], 5, false, Date.now(), { kind: 'raid' });
  assert(st.ok && st.exp.searchMs === 0, `攻打 NPC 據點沒有攻打倒數（${st.reason || ''}）`);
  let calls = 0;
  const rr0 = gr2.npcs.resolveRaid.bind(gr2.npcs);
  gr2.npcs.resolveRaid = (...a) => { calls += 1; return rr0(...a); };
  const arr = st.exp.startAt + st.exp.travelMs;
  gr2.exploration.update(arr - 1, { silent: true });
  assert(!st.exp.raidReport && calls === 0, '還沒抵達不交戰');
  gr2.exploration.update(arr + 1, { silent: true });
  assert(st.exp.raidReport && calls === 1 && gr2.state.expeditions.includes(st.exp) && !(gr2.state.reports || []).some((r) => r === st.exp.raidReport), '抵達就交戰，隊伍還在回家路上（報告回家才收到）');
  const n0 = (gr2.state.reports || []).length;
  gr2.exploration.update(st.exp.endAt + 1, { silent: true });
  const rep = gr2.state.reports[0];
  assert(calls === 1 && gr2.state.reports.length === n0 + 1 && rep.poiName.includes(nn.name) && rep.at === st.exp.endAt, '回到避難所收到報告，交戰只結算一次');
}

// ---- v15.10：偵查 Lv11／Lv13／Lv15 新效果 ----
{
  const gk = Game.newGame({ playerName: 'RK', classId: 'warrior', lat: 25, lon: 121 });
  gk.state.map.pois = fillPois([], 25, 121);
  gk.shelter.establish(gk.state.map.pois.find((p) => gk.shelter.canEstablish(p).ok));
  setHour(gk, 10);
  const nk = gk.npcs.spawnAt(gk.state.map.pois.filter((p) => !gk.shelter.baseAtPoi(p.id))[2], 'rk', Date.now(), true);
  const setLv = (lv) => { gk.state.research.levels.s_recon = lv; gk.research.invalidate(); };
  setLv(10);
  assert(!gk.npcs.intelView(nk).defense, '偵查 Lv10：還看不到圍牆與防禦火力');
  setLv(11);
  const dv = gk.npcs.intelView(nk).defense;
  assert(dv && dv.wall === gk.npcs.defense(nk).wall && dv.dps > 0, '偵查 Lv11：看得到 NPC 據點的圍牆耐久與防禦火力');
  // Lv15：NPC 掠奪隊行軍時間 +10%
  gk.time.phase = () => ({ zombies: false });
  gk.npcs.allowConcurrentRaid = () => true;
  gk.npcs.raidLevelCap = () => 99;
  const t12 = Date.UTC(2026, 10, 11, 4); // 台灣時間 12:00
  setLv(14); nk.trip = null; gk.npcs.launchRaid(nk, t12); const m14 = nk.trip?.travelMs;
  setLv(15); nk.trip = null; gk.npcs.launchRaid(nk, t12); const m15 = nk.trip?.travelMs;
  assert(m14 && m15 && Math.abs(m15 / m14 - 1.1) < 0.01, `偵查 Lv15：NPC 掠奪隊行軍時間 +10%（${m14}→${m15}）`);
}

// ---- v15.10：不在線被掠奪損失減半 ----
{
  // 不在線超過 30 分鐘被掠奪：資源與圍牆損失減半
  const run = (offline) => {
    const g = Game.newGame({ playerName: 'O4', classId: 'warrior', lat: 25, lon: 121 });
    g.state.map.pois = fillPois([], 25, 121);
    g.shelter.establish(g.state.map.pois.find((p) => g.shelter.canEstablish(p).ok));
    g.time.phase = () => ({ zombies: false });
    const base = g.state.bases[0];
    g.state.survivors.forEach((s) => { s.status = 'exploring'; });
    const n = g.npcs.spawnAt(g.state.map.pois.filter((p) => !g.shelter.baseAtPoi(p.id))[2], 'o', Date.now(), true);
    n.level = 30;
    g.state.resources.food = 1000;
    const arrive = Date.now();
    g.state.activeAt = offline ? arrive - 3600000 : arrive - 60000;
    g.npcs.arriveAt = () => arrive;
    const wall0 = g.shelter.wallHp(base);
    g.npcs.resolveIncoming(n, { baseId: base.id }, arrive);
    return { food: 1000 - g.state.resources.food, wall: wall0 - g.shelter.wallHp(base) };
  };
  const on = run(false); const off = run(true);
  assert(on.food > 0 && Math.abs(off.food - on.food / 2) <= 2 && off.wall <= on.wall / 2 + 2, `不在線超過 30 分鐘被掠奪：資源與圍牆損失減半（在線 ${on.food}/${on.wall}、不在線 ${off.food}/${off.wall}）`);
}

// ---- v15.10：太久沒上線而從玩家名單消失的玩家：解除好友 ----
{
  const gf = Game.newGame({ playerName: 'GF', classId: 'warrior', lat: 25, lon: 121 });
  const r = gf.state.relations;
  r.players = { F1: { status: 'friend', name: '老朋友' }, F2: { status: 'friend', name: '常上線' }, H1: { status: 'hostile', name: '敵人' } };
  r.requestsIn = { Q1: { name: '請求者' } };
  r.requestsOut = {};
  const others = [{ id: 'F2' }, { id: 'X' }];
  gf.territory.pruneGone([]);
  assert(r.players.F1 && r.requestsIn.Q1, '玩家名單是空的（連線異常）時不判斷');
  gf.territory.pruneGone(others);
  assert(r.players.F1 && r.requestsIn.Q1, '只消失一次（可能剛好沒同步到）先不移除');
  gf.territory.pruneGone(others);
  assert(!r.players.F1 && !r.requestsIn.Q1 && r.players.F2?.status === 'friend' && r.players.H1, '連續兩次不在名單：解除好友、移除友好請求；還在線的好友與敵對關係不受影響');
  assert(gf.state.log.some((l) => /「老朋友」太久沒上線，暫時從好友名單隱藏/.test(l.msg)), '事件紀錄寫出隱藏的好友');
  r.players.F3 = { status: 'friend', name: 'F3' };
  gf.territory.pruneGone(others);
  gf.territory.pruneGone([...others, { id: 'F3' }]);
  gf.territory.pruneGone(others);
  assert(r.players.F3, '中間有回來過就重新計算');
  // v19.35.1：好友回來後自動恢復，雙方的關係一致
  const mail = {}; const box = {};
  const mk = (id, epoch) => {
    const x = Game.newGame({ playerName: id, classId: 'warrior', lat: 25, lon: 121 }); mail[id] = []; x.epoch0 = epoch;
    x.territory.send = async (to, type, data = {}) => { mail[to]?.push({ from: id, fromName: id, type, data }); return true; };
    box[id] = x; return x;
  };
  const read = async (id, now) => { box[id].territory.handleEvents(mail[id].splice(0)); await box[id].territory.syncFriends(now); };
  const seen = (id, epoch = 1) => ({ id, name: id, epoch });
  const see = (id, list) => { box[id].territory.checkEpochs(list); box[id].territory.pruneGone(list); };
  const rels = () => `${box.A.territory.relation('B')}/${box.B.territory.relation('A')}`;
  const T0 = Date.now(); const D3 = 3.5 * 86400000;
  mk('A'); mk('B'); const X = seen('X');
  const pair = () => { ['A', 'B'].forEach((k) => { const o = k === 'A' ? 'B' : 'A'; box[k].state.relations = { players: { [o]: { status: 'friend', name: o, epoch: 1 } }, requestsIn: {}, requestsOut: {}, seenAt: T0 }; mail[k].length = 0; }); };
  const gone = () => { see('A', [X]); see('A', [X]); };
  pair(); gone();
  assert(rels() === 'neutral/friend' && box.A.state.relations.away.B, '好友離線超過三天：先隱藏');
  see('A', [X, seen('B')]);
  assert(rels() === 'friend/friend' && !box.A.state.relations.away.B, '好友回來後自動恢復，雙方都是好友');
  pair(); gone(); see('A', [X, seen('B', 2)]);
  assert(rels().startsWith('neutral/'), '對方刪除進度重新開始：不恢復');
  pair(); gone(); await box.B.territory.removeFriend('A'); await read('A', T0); see('A', [X, seen('B')]);
  assert(rels() === 'neutral/neutral', '離線期間對方主動解除：不恢復');
  pair(); gone(); box.A.territory.setHostile('B', 'B'); see('A', [X, seen('B')]);
  assert(box.A.territory.relation('B') === 'hostile', '變成敵對：不恢復');
  // 舊版已經錯亂（甲沒有紀錄、乙還是好友）：乙核對後恢復
  pair(); delete box.A.state.relations.players.B; delete box.B.state.relations.seenAt;
  await read('B', T0); await read('A', T0);
  assert(rels() === 'friend/friend', '舊版造成的單方面好友：更新後自動修復');
  await read('B', T0 + 60000); assert(!mail.A.length, '平常不重複核對');
  await read('B', T0 + D3); assert(mail.A.length === 1, '離線超過 2 天回來時核對一次'); await read('A', T0 + 60000);
  // 主動解除但對方沒收到通知：核對後雙方都是中立
  pair(); await box.A.territory.removeFriend('B'); mail.B.length = 0;
  await read('B', T0 + D3); await read('A', T0); await read('B', T0 + D3 + 60000);
  assert(rels() === 'neutral/neutral', '主動解除過的好友：核對後雙方都解除');
  await box.A.territory.acceptFriend('B', 'B'); await read('B', T0 + D3 + 120000);
  assert(rels() === 'friend/friend' && !box.A.state.relations.cut.B, '重新加好友後恢復正常');
}

// ---- v15.11：夜間地圖殭屍群強度依區域、Boss 加強、獎勵依區域 ----
{
  const ZS = await import('../src/systems/ZombieSpawnSystem.js');
  const { zoneAt: zA } = await import('../src/config/zones.js');
  const gz = Game.newGame({ playerName: 'ZG', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gz.genMap();
  let groups = [];
  const { HORDE: HZ } = await import('../src/config/roads.js');
  gz.time.phase = () => ({ zombies: true, zombieMul: 1 });
  for (let n = 1; n < 40 && !groups.some((x) => x.boss); n += 1) groups = groups.concat(gz.zombies.hordes(Date.now() + n * HZ.lastMs));
  const normal = groups.filter((x) => !x.boss && !x.ids);
  const okLv = normal.every((x) => { const [lo, hi] = ZS.NIGHT_GROUP_LEVEL[x.zone]; return x.level >= lo + HZ.levelPlus && x.level <= hi + HZ.levelPlus; });
  assert(groups.every((x) => x.count <= (x.ids ? HZ.mergeMax : HZ.sizeMax)), `夜間殭屍群每群最多 ${HZ.sizeMax} 隻、合併後最多 ${HZ.mergeMax} 隻`);
  assert(normal.length > 3 && okLv, `夜間殭屍群等級依區域（${normal.length} 群）`);
  const boss = groups.find((x) => x.boss);
  assert(boss && boss.level === ZS.NIGHT_GROUP_LEVEL[boss.zone][1] + 5 + HZ.levelPlus && boss.minions >= 4 && boss.minions <= 6, `Boss：等級＝區域上限＋5、帶 4～6 隻小兵（${boss ? gz.zombies.groupLabel(boss) : '沒有 Boss'}）`);
  // 獎勵：打贏時材料依區域（不再只有廢鐵與粗布）
  const g0 = normal.find((x) => x.zone === 'alert') || normal[0];
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  gz.state.map.zombieGroups = [g0];
  gz.time.phase = () => ({ zombies: true, zombieMul: 1 });
  const sim0 = gz.combat.simulate.bind(gz.combat);
  gz.combat.simulate = (t, f, o) => { const r = sim0(t, f, { ...o, record: false }); r.victory = true; f.forEach((x) => { x.hp = 0; }); return r; };
  const r = gz.zombies.attack(g0.id, [gz.survivors.leader().id]);
  const keys = Object.keys(r.loot?.resources || {}).filter((k) => k !== 'bandage');
  assert(r.ok && keys.length > 0 && keys.some((k) => !['scrap', 'coarse'].includes(k)), `打贏殭屍群：材料依區域掉落（${keys.join('、')}）`);
}

// ---- v19.4：殭屍圈養欄（第一版：捕捉與培養） ----
{
  const ZP = await import('../src/config/zombiePen.js');
  const { RESOURCES: RS } = await import('../src/config/constants.js');
  const { SaveManager: SMZ } = await import('../src/core/SaveManager.js');
  const { zombieSvg } = await import('../src/ui/zombieArt.js');
  assert(Object.keys(RS).join(',') === 'food,wood,fuel,meat', '🍖腐肉是基礎資源，排在燃料之後');
  assert(ZP.ZSPECIES_KEYS.length === 8 && ZP.ZSPECIES_KEYS.every((k) => zombieSvg(k, 40).startsWith('<svg')), '8 種殭屍都有立體方塊風圖案');
  const gz = Game.newGame({ playerName: 'ZPN', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gz.state.map.pois = fillPois([], 25.03, 121.56);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  const P = gz.zpen;
  assert(gz.state.resources.meat === 0, '新遊戲腐肉 0');
  // 腐肉：打倒殭屍每隻 0.5（掠奪者不算）、屍潮每隻 0.1
  P.meatFromKills([{ enemyId: 'walker' }, { enemyId: 'walker' }, { enemyId: 'walker' }, { enemyId: 'walker' }, { enemyId: 'raider' }, {}]);
  assert(gz.state.resources.meat === 1, '打倒 4 隻殭屍得到 🍖1（掠奪者不掉腐肉）');
  P.meatFromSiege(20);
  assert(gz.state.resources.meat === 2, '屍潮守城擊殺 20 隻得到 🍖1');
  P.meatFromSiege(50, true);
  assert(gz.state.resources.meat === 3, '離線防守擊殺 50 隻得到 🍖1');
  // 沒有圈養欄或捕捉籠就不會抓到
  const poi = gz.state.map.pois.find((x) => x.type === 'military') || gz.state.map.pois[0];
  assert(!P.rollCapture(poi, 'danger', null, () => true), '沒有圈養欄不會抓殭屍');
  gz.shelter.maxLevel = (k) => (k === 'zombiePen' ? 2 : 1);
  assert(P.cap() === 4, '圈養欄 Lv2 可以養 4 隻');
  assert(!P.rollCapture(poi, 'danger', null, () => true), '沒有捕捉籠不會抓殭屍');
  // 捕捉籠：製作或黑市買（價格＝材料黑市售價）
  const cc = ZP.ZPEN.cageCost;
  assert(cc.scrap === 100 && cc.ironWire === 100 && cc.coarse === 50, '捕捉籠配方：廢鐵 100＋鐵絲 100＋粗布 50');
  const price = Object.entries(cc).reduce((a, [k, v]) => a + v * gz.blackMarket.supplyPrice(k), 0);
  assert(P.cagePrice() === Math.round(price), '黑市捕捉籠價格＝材料在黑市的售價總和');
  Object.entries(cc).forEach(([k, v]) => { gz.state.supplies[k] = v; });
  assert(P.craft('cage').ok && P.item('cage') === 1 && !gz.state.supplies.scrap, '製作捕捉籠會扣材料');
  gz.state.player.coins = P.cagePrice() * 3;
  assert(P.buyCage(2).ok && P.item('cage') === 3 && gz.state.player.coins === P.cagePrice(), '黑市買捕捉籠');
  // v19.5：捕捉籠由隊員攜帶（每人 1 個，在避難所自動補充），身上有籠子才能帶回
  const hunter = gz.state.survivors[0];
  assert(!P.rollCapture(poi, 'danger', null, () => true, Date.now(), [hunter]), '隊員身上沒有捕捉籠不會抓殭屍');
  assert(gz.survivors.autoResupply(hunter).includes('捕捉籠') && hunter.cage === 1 && P.item('cage') === 2, '在避難所自動從倉庫補 1 個捕捉籠到身上');
  gz.survivors.autoResupply(hunter);
  assert(hunter.cage === 1 && P.item('cage') === 2, '每人最多帶 1 個捕捉籠');
  const rep = { events: [] };
  const p1 = P.rollCapture(poi, 'danger', rep, () => true, Date.now(), [hunter]);
  assert(p1 && hunter.cage === 0 && P.item('cage') === 2 && P.pending().length === 1 && rep.events.some((e) => e.includes('捕捉籠')), '隊員帶著捕捉籠搜完地點有機會抓到殭屍，用掉身上的籠子，先放進待收容');
  assert(!P.rollCapture(poi, 'danger', null, () => true, Date.now(), [hunter]), '籠子用掉後同一趟不能再抓');
  assert(P.setCarry(hunter, false).ok && !P.carries(hunter) && !gz.survivors.autoResupply(hunter).includes('捕捉籠') && hunter.cage === 0, '設定不攜帶就不會補充捕捉籠');
  P.setCarry(hunter, true);
  assert(hunter.cage === 1 && P.item('cage') === 1, '改回攜帶時在避難所立刻補充');
  P.setCarry(hunter, false);
  assert(hunter.cage === 0 && P.item('cage') === 2, '改成不攜帶時身上的籠子放回倉庫');
  P.setCarry(hunter, true);
  // v19.5：低於留存品級的不帶回、不消耗捕捉籠
  P.setKeepMin('legendary');
  const r2 = { events: [] };
  const mk0 = P.make;
  P.make = (...a) => ({ ...mk0.apply(P, a), r: 'common' }); // 固定抓到一般品級，避免隨機抽到傳奇
  const kept = P.rollCapture(poi, 'danger', r2, () => true, Date.now(), [hunter]);
  P.make = mk0;
  assert(!kept && hunter.cage === 1 && r2.events.some((e) => e.includes('低於留存品級')), '低於留存品級的直接放生，不消耗捕捉籠');
  P.setKeepMin('common');
  // v19.5：黑市捕捉籠每天限購 10 個
  const tb = Date.now();
  gz.state.player.coins = P.cagePrice() * 20;
  const c0 = P.item('cage');
  assert(P.buyCage(8, tb).ok && P.cageBuyLeft(tb) === 0 && !P.buyCage(1, tb).ok && P.item('cage') === c0 + 8, '黑市捕捉籠每天最多買 10 個');
  assert(P.cageBuyLeft(tb + 86400000) === 10, '隔天 00:00 補貨');
  P.st.items.cage = c0;
  {
    const old = JSON.parse(JSON.stringify(gz.state));
    old.version = 51;
    old.survivors.forEach((x) => { delete x.cage; delete x.cageOff; });
    const mg = SaveManager.migrate(old);
    assert(mg.survivors.every((x) => x.cage === 0 && x.cageOff === undefined), '舊存檔轉換：倖存者預設攜帶捕捉籠、身上 0 個');
  }
  assert(ZP.ZSTAT_KEYS.every((k) => 'SABCD'.includes(p1.apt[k])), '每項能力都有 S～D 素質');
  assert(P.accept(p1.id).ok && P.list.length === 1, '收容殭屍');
  const z = P.list[0];
  z.sp = 'infected'; z.r = 'rare'; z.apt = { spd: 'S', sta: 'D', bur: 'B', fer: 'C' }; z.lv = 1; delete z.bias;
  assert(P.stat(z, 'spd') > P.stat(z, 'sta'), '感染者速度比耐力高');
  const s1 = P.stat(z, 'spd');
  // 餵食：每天最多 30 塊
  gz.state.resources.meat = 100;
  const f = P.feed(z.id, 'meat', 50);
  assert(f.ok && gz.state.resources.meat === 70 && P.feedLeft(z) === 0 && z.lv > 1, `每隻每天最多吃 🍖${ZP.ZPEN.feedDaily}，餵食增加經驗`);
  assert(!P.feed(z.id, 'meat', 1).ok, '吃滿了不能再餵');
  assert(P.stat(z, 'spd') > s1, '升級後能力提高');
  // 加工：🥫50＋粗布 2 → 🍖5
  gz.state.resources.food = 100; gz.state.supplies.coarse = 4;
  assert(P.process(2).ok && gz.state.resources.meat === 80 && gz.state.resources.food === 0, '圈養欄加工：🥫50＋粗布 2 → 🍖5');
  // 訓練與陪練
  P.st.pending.push({ ...P.make('normal', 'school'), at: Date.now() });
  P.accept(P.st.pending[0].id);
  const z2 = P.list.find((x) => x.id !== z.id);
  const t0 = Date.now();
  assert(P.train(z.id, 'spd', 2, z2.id, t0).ok && gz.state.resources.meat === 76, '訓練每小時花 🍖2');
  assert(!P.train(z2.id, 'sta', 1, null, t0).ok, '陪練中的殭屍不能同時訓練');
  P.update(t0 + 2 * 3600000 + 1);
  assert(z.tr.spd === 3 && !z.train, '陪練讓訓練效果 ×1.5（2 小時 +3）');
  // 突變血清：每隻 3 劑（傳奇 4 劑），每劑提升一級
  P.st.items.serum = 5;
  assert(P.useSerum(z.id, 'sta').ok && z.apt.sta === 'C', '突變血清讓素質提升一級');
  assert(!P.useSerum(z.id, 'spd').ok, '素質已經是 S 不能再提升');
  P.useSerum(z.id, 'sta'); P.useSerum(z.id, 'sta');
  assert(z.serum === 3 && !P.useSerum(z.id, 'fer').ok, '每隻最多 3 劑突變血清');
  assert(P.serumMax({ r: 'legendary' }) === 4, '傳奇殭屍可以用 4 劑');
  // 吞噬融合
  z2.sp = 'infected'; z2.apt = { spd: 'D', sta: 'D', bur: 'S', fer: 'D' }; z2.xpTot = 1000;
  const lv0 = z.lv;
  const fu = P.fuse(z.id, z2.id, () => true);
  assert(fu.ok && P.list.length === 1 && z.apt.bur === 'S' && z.lv >= lv0, '吞噬融合：被吞的殭屍消失，得到經驗並繼承較好的素質');
  {
    // v19.6：每隻最多透過融合繼承 2 次素質
    const mk = (apt) => { const x = P.make('normal', 'school'); x.sp = z.sp; x.apt = apt; P.st.list.push(x); return x; };
    z.inh = 1; z.apt.fer = 'D'; z.apt.sta = 'D';
    assert(P.fuse(z.id, mk({ spd: 'D', sta: 'D', bur: 'D', fer: 'S' }).id, () => true).inherited === 'fer' && z.inh === 2, '第 2 次融合仍可繼承素質');
    const f3 = P.fuse(z.id, mk({ spd: 'D', sta: 'S', bur: 'D', fer: 'D' }).id, () => true);
    assert(f3.ok && !f3.inherited && z.apt.sta === 'D' && z.inh === 2, `繼承 ${ZP.ZPEN.inheritMax} 次後融合只拿經驗、不再繼承素質`);
  }
  // 防腐劑與腐化死亡
  P.st.items.anti = 1;
  const left0 = P.daysLeft(z);
  assert(P.useAnti(z.id).ok && Math.round(P.daysLeft(z) - left0) === ZP.ZPEN.antiDays, `防腐劑延長 ${ZP.ZPEN.antiDays} 天`);
  P.update(z.born + z.life + z.pres + 1000);
  assert(!P.list.length && P.st.cores[z.r] === 1, '腐化滿了自然死亡，留下殭屍核心');
  // 變異組織
  P.tissueAirdrop('abyss');
  assert(P.item('tissue') === ZP.TISSUE.airdrop.abyss, '深淵空投得到變異組織');
  // 存檔遷移
  const old = { version: 49, resources: { food: 1, wood: 1, fuel: 1 } };
  const mig = SMZ.migrate ? SMZ.migrate(old) : new SMZ().migrate(old);
  assert(mig.resources.meat === 0 && mig.zpen && typeof mig.zpen === 'object', '舊存檔補上腐肉與圈養欄');
}

// ---- v19.4：殭屍競賽（第二版：報名、分組、比賽、下注） ----
{
  const ZP = await import('../src/config/zombiePen.js');
  const SIM = await import('../src/systems/zombieRaceSim.js');
  const { ZombieRaceSystem: ZRS } = await import('../src/systems/ZombieRaceSystem.js');
  const { MemoryObjects: MOZ } = await import('../src/multiplayer/SharedWorld.js');
  const { SaveManager: SMR } = await import('../src/core/SaveManager.js');
  const ZR = ZP.ZRACE;
  // 模擬是決定性的
  const mkE = (sp, i, r = 'rare', lv = 20, apt = 'B') => {
    const z = { sp, r, lv, apt: Object.fromEntries(ZP.ZSTAT_KEYS.map((k) => [k, apt])), tr: { spd: 5, sta: 5, bur: 5, fer: 5 } };
    if (sp === 'mutant') z.bias = { spd: 1.15, sta: 0.85, bur: 1.15, fer: 0.9 };
    return { key: `t:${sp}:${i}`, sp, r, lv, name: sp, s: Object.fromEntries(ZP.ZSTAT_KEYS.map((k) => [k, SIM.statOf(z, k)])), own: 'x', npc: false };
  };
  const field = ZP.ZSPECIES_KEYS.flatMap((sp) => [mkE(sp, 0), mkE(sp, 1)]);
  const r1 = SIM.simulate(field, 'chaos', 'seed-1');
  const r2 = SIM.simulate(field, 'chaos', 'seed-1');
  assert(JSON.stringify(r1) === JSON.stringify(r2) && r1.order.length === 16 && r1.dist[0].length === ZR.segs, '殭屍競賽：同樣的種子跑出同樣的結果（所有玩家看到的比賽相同）');
  assert(SIM.simulate(field, 'long', 'x').dist[0].length === 7, '長程賽道 7 段');
  // 平衡：同品級、同等級時，每種殭屍在擅長的賽道上奪冠率約 20%（每種 2 隻，平均 12.5%）
  // 每場的素質隨機（A～C），和校準時相同
  const fields = Array.from({ length: 600 }, (_, i) => {
    const rnd = SIM.rngOf(`balf:${i}`);
    return ZP.ZSPECIES_KEYS.flatMap((sp) => [0, 1].map((c) => {
      const apt = Object.fromEntries(ZP.ZSTAT_KEYS.map((k) => [k, ['A', 'B', 'C'][Math.floor(rnd() * 3)]]));
      const z = { sp, r: 'rare', lv: 20, apt, tr: { spd: 5, sta: 5, bur: 5, fer: 5 } };
      if (sp === 'mutant') { const ks = [...ZP.ZSTAT_KEYS].sort(() => rnd() - 0.5); z.bias = { [ks[0]]: 1.15, [ks[1]]: 1.15, [ks[2]]: 0.85, [ks[3]]: 0.9 }; }
      return { key: `${sp}${c}`, sp, r: 'rare', lv: 20, s: Object.fromEntries(ZP.ZSTAT_KEYS.map((k) => [k, SIM.statOf(z, k)])) };
    }));
  });
  const favRate = [];
  ZP.ZTRACK_KEYS.forEach((t) => {
    const w = {};
    for (let i = 0; i < 600; i += 1) {
      const res = SIM.simulate(fields[i], t, `bal:${t}:${i}`, { light: true });
      const sp = fields[i][res.order[0]].sp;
      w[sp] = (w[sp] || 0) + 1;
    }
    ZP.ZTRACKS[t].favSp.forEach((sp) => favRate.push([t, sp, (w[sp] || 0) / 600]));
  });
  assert(favRate.every(([, , r]) => r >= 0.14 && r <= 0.27), `每種殭屍在擅長的賽道奪冠率約 20%（${favRate.map(([t, sp, r]) => `${ZP.ZTRACKS[t].name}/${ZP.ZSPECIES[sp].name} ${Math.round(r * 100)}%`).join('、')}）`);
  // 帶傷出賽約 15% 死亡；坦克屍、裝甲殭屍不會受傷
  let dead = 0;
  for (let i = 0; i < 300; i += 1) dead += SIM.simulate(field.map((e) => ({ ...e, inj: true })), 'straight', `inj:${i}`, { light: true }).dead.length;
  const dr = dead / 300 / 16;
  assert(dr > 0.1 && dr < 0.2, `帶傷出賽約 ${Math.round(ZR.injuredDeathP * 100)}% 機率死亡（實際 ${Math.round(dr * 100)}%）`);
  let tankHurt = 0;
  for (let i = 0; i < 200; i += 1) {
    const res = SIM.simulate(field, 'chaos', `hurt:${i}`, { light: true });
    tankHurt += res.hurt.filter((x) => ['tank', 'armored'].includes(field[x].sp)).length;
  }
  assert(tankHurt === 0, '坦克屍、裝甲殭屍比賽中不會受傷');
  // 分組：20 人 → 2 組，每組 10 人＋6 隻 NPC；沒有人報名不開賽
  const ps = Array.from({ length: 20 }, (_, i) => ({ ...mkE(ZP.ZSPECIES_KEYS[i % 8], i), key: `p:${i}` }));
  const gs = SIM.groupsOf(123, ps);
  assert(gs.length === 2 && gs.every((x) => x.list.length === 16 && x.list.filter((e) => !e.npc).length === 10), '超過 16 人自動分組，每組不足 16 隻由 NPC 補滿');
  assert(SIM.groupsOf(123, []).length === 0, '沒有玩家報名不開賽');
  assert(JSON.stringify(SIM.groupsOf(123, [...ps].reverse())) === JSON.stringify(gs), '分組與報名順序無關（決定性）');
  const od = SIM.oddsOf(gs[0].list, 'straight', 'odds-t', 400);
  assert(od.every((o) => o.win >= ZR.winOdds[0] && o.win <= ZR.winOdds[1] && o.top3 >= ZR.top3Odds[0] && o.top3 <= ZR.top3Odds[1]), '賠率在範圍內（奪冠 ×1.2～×50、前三 ×1.05～×15）');

  // 兩位玩家報名、下注、結算
  const mkR = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    gx.state.map.pois = fillPois([], 25.03, 121.56);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shelter.maxLevel = (k) => (k === 'zombiePen' ? 3 : 1);
    return gx;
  };
  const gA = mkR('RaceA');
  const gB = mkR('RaceB');
  const storeR = new MOZ();
  gA.shared.backend = storeR;
  gB.shared.backend = storeR;
  if (gA.zrace.me() === gB.zrace.me()) { gA.world = { ...(gA.world || {}), myId: 'pA' }; gB.world = { ...(gB.world || {}), myId: 'pB' }; }
  assert(gA.zrace.me() !== gB.zrace.me(), '測試：兩位玩家身分不同');
  const day = ZRS.day(Date.now()) + 1;
  const T = ZRS.times(day);
  const t10 = T.start + 10 * 3600000;
  const zA = gA.zpen.make('danger', 'school', t10);
  const zB = gB.zpen.make('danger', 'factory', t10);
  gA.zpen.st.list.push(zA);
  gB.zpen.st.list.push(zB);
  const zA2 = gA.zpen.make('danger', 'school', t10);
  gA.zpen.st.list.push(zA2);
  assert(gA.zrace.phase(t10) === 'signup' && gA.zrace.phase(T.lock) === 'bet' && gA.zrace.phase(T.betEnd) === 'wait' && gA.zrace.phase(T.race) === 'race' && gA.zrace.phase(T.end) === 'done', '時程：00:00～17:00 報名、17:00～20:50 下注、21:00 開賽');
  assert(gA.zrace.signup(zA2.id, t10).ok, '報名殭屍競賽');
  await new Promise((r) => setTimeout(r, 0));
  assert(gA.zrace.signup(zA.id, t10).ok && gA.zrace.lockedId() === zA.id, '同一天再報名另一隻＝換一隻（每人 1 隻）');
  assert(gB.zrace.signup(zB.id, t10).ok, '另一位玩家報名');
  await new Promise((r) => setTimeout(r, 0));
  gA.state.resources.meat = 50;
  // v19.23：殭屍卡片自訂順序
  {
    const P = gA.zpen; const keep = { list: P.st.list, ordered: P.st.ordered };
    P.st.list = [['a', 'common', 9], ['b', 'legendary', 1], ['c', 'common', 20]].map(([id, r, lv]) => ({ ...zA, id, r, lv }));
    P.st.ordered = false; P.initOrder();
    const ids = () => P.list.map((z) => z.id).join('');
    assert(ids() === 'bca' && P.move('a', 'b') && ids() === 'abc' && P.move('a', 'c', true) && ids() === 'bca' && !P.move('a', 'a') && !P.move('x', 'b') && !P.move('a', 'x') && ids() === 'bca', '殭屍卡片：第一次沿用原排列，之後可自訂順序');
    P.get('a').lv = 50; P.initOrder();
    assert(ids() === 'bca', '殭屍卡片：升級後不會自動重新排序');
    P.st.list = keep.list; P.st.ordered = keep.ordered;
  }
  assert(!gA.zpen.feed(zA.id, 'meat', 1, t10).ok && !gA.zpen.train(zA.id, 'spd', 1, null, t10).ok && !gA.zpen.release(zA.id).ok, '已報名的殭屍不能餵食、訓練、放生');
  assert(gA.zpen.feed(zA2.id, 'meat', 1, t10).ok, '沒報名的殭屍照常餵食');
  assert(gA.zrace.st.sig.ok && gB.zrace.st.sig.ok, '報名寫進共用資料');
  assert(!gA.zrace.signup(zA.id, T.lock + 1000).ok, '17:00 截止後不能報名');
  await gA.shared.poll();
  await gB.shared.poll();
  assert(gA.zrace.players(day).length === 2 && gB.zrace.players(day).length === 2, '所有玩家都讀得到報名名單');
  const grpA = gA.zrace.groups(day);
  const grpB = gB.zrace.groups(day);
  assert(grpA.length === 1 && grpA[0].list.length === 16 && grpA[0].list.filter((e) => e.npc).length === 14, '2 人報名：1 組，NPC 補滿 16 隻');
  const sig = (gs2) => JSON.stringify(gs2.map((x) => x.list.map((e) => [e.key, e.name, e.lv, e.s])));
  assert(sig(grpA) === sig(grpB) && JSON.stringify(gA.zrace.result(day, 0).order) === JSON.stringify(gB.zrace.result(day, 0).order), '兩位玩家算出同樣的分組與比賽結果');
  // 下注
  const keyB = grpA[0].list.find((e) => e.key.startsWith('p:') && e.zid === zB.id).key;
  gA.state.player.coins = 20000;
  assert(!gA.zrace.bet(0, keyB, 'win', 1000, t10).ok, '17:00 前不能下注');
  const w0 = gA.casino.st.wagered;
  gA.casino.st.wagered = 1e9; // 小瑪莉額度用完也能押殭屍競賽
  const bt = gA.zrace.bet(0, keyB, 'win', 1000, T.lock + 60000);
  assert(bt.ok && gA.state.player.coins === 19000 && gA.casino.st.wagered === 1e9, '下注扣錢；殭屍競賽額度另計，不計入小瑪莉每日額度');
  gA.casino.st.wagered = w0;
  const keyA = grpA[0].list.find((e) => e.zid === zA.id).key;
  assert(gA.zrace.bet(0, keyA, 'top3', 500, T.lock + 60000).ok, '可以押自己的殭屍');
  assert(!gA.zrace.bet(0, keyB, 'win', ZR.betMax, T.lock + 60000).ok, `每場最多押 💰${ZR.betMax}`);
  assert(!gA.zrace.bet(0, keyB, 'win', 100, T.betEnd + 1000).ok, '20:50 後不能下注');
  // 21:00 開賽，動畫播完後結算
  gA.zrace.settle(T.race + 1000);
  assert(gA.zrace.st.done.length === 0, '賽跑動畫播完前不結算');
  const res = gA.zrace.result(day, 0);
  const iA = grpA[0].list.findIndex((e) => e.key === keyA);
  const iB = grpA[0].list.findIndex((e) => e.key === keyB);
  const rankA = res.order.indexOf(iA) + 1;
  const rankB = res.order.indexOf(iB) + 1;
  const odds = gA.zrace.odds(day, 0);
  // 名次獎勵發金錢、押中的獎金發代幣（1 代幣＝1000 金錢）
  const expect = ZP.zRaceReward(rankA).coins;
  const expectTok = ((rankB === 1 ? 1000 * odds[iB].win : 0) + (rankA <= 3 ? 500 * odds[iA].top3 : 0)) / 1000;
  const c0 = gA.state.player.coins;
  const k0 = gA.state.player.tokens || 0;
  const xp0 = zA.xpTot || 0;
  gA.zrace.settle(T.end + 1000);
  const rp = gA.state.reports[0];
  assert(rp?.zr && rp.poiName.includes('殭屍競賽') && rp.events.some((e) => e.includes(`第 ${rankA} 名`)), '結算：戰報列出名次，附重播資料');
  assert(gA.state.player.coins - c0 === expect && Math.abs((gA.state.player.tokens || 0) - k0 - expectTok) < 0.01, `名次獎勵＋下注一起入帳（第 ${rankA} 名、押的殭屍第 ${rankB} 名）`);
  assert(res.dead.includes(iA) || ((zA.xpTot || 0) > xp0 && gA.zpen.restDays(zA, T.end + 1000) >= 1), '參賽殭屍得到經驗並開始休息');
  assert(gA.zrace.lockedId() === null && gA.zrace.st.done.includes(day), '結算後解除鎖定，不會重複結算');
  gA.zrace.settle(T.end + 5000);
  assert(gA.state.reports[0] === rp, '同一天只結算一次');
  if (!res.dead.includes(iA)) assert(!!gA.zrace.canSignup(zA, ZRS.times(day + 1).start + 3600000), '比賽後休息中不能報名');
  // v19.13.1：剛開遊戲還沒讀到名單時，不誤判「報名沒有成功送到伺服器」
  const dropZr = () => [...gB.shared.cache.keys()].filter((k) => gB.shared.cache.get(k)?.kind === ZR.kind).forEach((k) => gB.shared.cache.delete(k));
  dropZr();
  gB.zrace.memo = null;
  gB.zrace.settle(T.end + 1000);
  assert(!gB.zrace.st.done.includes(day) && gB.zrace.st.sig?.ok, 'v19.13.1：已報名但名單還沒讀到：先不結算');
  await gB.shared.poll();
  gB.zrace.settle(T.end + 2000);
  const rpB = gB.state.reports[0];
  assert(gB.zrace.st.done.includes(day) && rpB?.events.some((e) => e.includes('跑出第')) && !rpB.events.some((e) => e.includes('報名沒有成功')), 'v19.13.1：讀到名單後正常結算名次');
  // v19.13.1：補發之前誤判的比賽（只補一次）
  const edB = ZRS.edition(day);
  gB.state.reports = [{ id: 'old', poiName: `🧟 殭屍競賽・第 ${edB} 屆`, events: ['⚠️ 報名沒有成功送到伺服器，這屆沒有參賽'], at: T.end }, ...gB.state.reports.filter((r) => r !== rpB)];
  const cB0 = gB.state.player.coins;
  gB.zrace.recover(T.end + 3000);
  const fixB = gB.state.reports[0];
  assert(fixB?.poiName === `🧟 殭屍競賽・第 ${edB} 屆（補發）` && fixB.events.some((e) => e.includes('跑出第')) && gB.state.player.coins > cB0, 'v19.13.1：補發誤判的殭屍競賽名次獎勵');
  gB.zrace.recover(T.end + 4000);
  assert(gB.state.reports[0] === fixB, 'v19.13.1：補發只會一次');
  // 治療：止痛藥 ×3
  zA2.inj = Date.now() + 86400000;
  gA.state.supplies.painkiller = 3;
  assert(gA.zpen.heal(zA2.id).ok && !gA.zpen.injDays(zA2) && !gA.state.supplies.painkiller, '受傷可以用止痛藥 ×3 治療');
  // 存檔遷移
  const oldR = JSON.parse(JSON.stringify(gA.state));
  delete oldR.zrace;
  oldR.version = 50;
  const migR = SMR.migrate(oldR);
  assert(migR.zrace && typeof migR.zrace === 'object' && migR.version >= 51, '存檔 v50 → v51：補上殭屍競賽資料');
}

// ---- v19.4：地下賭場・廢墟小瑪莉（v19.16：中獎改拿兌換幣、升級卡格、兌換所、升星） ----
{
  const { CASINO: CA, SLOT_SYMBOLS: SS, SLOT_KEYS: SK, SLOT_RING: SR, slotWeights, cardChance, STAR_UP: SU, starCost, CARD_KEYS: CK } = await import('../src/config/casino.js');
  const w = slotWeights(500);
  const pOf = (k, ww = w) => SR.reduce((a, x, i) => a + (x === k ? ww[i] : 0), 0);
  const pf = SK.reduce((a, k) => a + pOf(k), 0);
  const avgEx = (CA.luckyExtra[0] + CA.luckyExtra[1]) / 2;
  const rtps = SK.map((k) => SS[k].mul * pOf(k) * (1 + (pOf('lucky') * avgEx) / pf));
  assert(SR.length === 24 && Math.abs(w.reduce((a, x) => a + x, 0) - 1) < 1e-9 && rtps.every((r) => Math.abs(r - CA.rtp) < 1e-9), `小瑪莉：外圈 24 格，押每種圖案的返還率都是 ${CA.rtp * 100}%`);
  assert(Math.abs(pOf('card') - 0.001) < 1e-12 && Math.abs(pOf('card', slotWeights(4000)) - 0.008) < 1e-12 && Math.abs(pOf('lucky') - CA.luckyP) < 1e-9, '升級卡格機率依押注總額（每 💰1,000 0.2%），好運燈固定');
  assert(Math.abs(cardChance(1000) - 0.002) < 1e-12 && SR.includes('card') && !SR.includes('gear'), '裝備箱改成升級卡格');
  const gc = Game.newGame({ playerName: 'CAS', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gc.state.map.pois = fillPois([], 25.03, 121.56);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  const C = gc.casino;
  assert(!C.spin().ok, '沒押注不能開始');
  C.addBet('can', 600);
  assert(C.st.bets.can === CA.betMax, `每種圖案最多押 💰${CA.betMax}`);
  C.clearBets();
  {
    // v19.17：押注不能超過今日剩餘額度；清除會補回；全部押額度不夠就整次不押
    const w0 = C.st.wagered;
    C.st.wagered = CA.dailyMax - 300;
    C.addBet('gold', 200);
    assert(C.betRoom() === 100, '押注後剩餘額度立即扣掉這局已押的');
    const no = C.addBet('can', 200);
    assert(!no.ok && /只剩 💰100/.test(no.reason) && !C.st.bets.can, '超過剩餘額度不能押，提醒剩餘額度');
    assert(C.addBet('can', 100).ok && C.betRoom() === 0 && !C.addBet('radio', 10).ok, '剛好押滿額度後不能再押');
    C.clearBets();
    assert(C.betRoom() === 300, '清除押注後額度補回');
    const all = C.addAll(50);
    assert(!all.ok && C.betTotal() === 0, '全部押額度不夠時整次不押');
    assert(C.addAll(10).ok && C.betTotal() === 80, '額度夠時全部押正常');
    C.clearBets();
    C.st.wagered = w0;
  }
  // 固定停在罐頭格（權重依這局押注總額）
  const at = (k, total) => {
    const ww = slotWeights(total);
    const idx = SR.indexOf(k);
    let acc = 0;
    for (let i = 0; i < idx; i += 1) acc += ww[i];
    return () => acc + ww[idx] / 2;
  };
  gc.state.player.coins = 10000;
  C.addBet('can', 100); C.addBet('gold', 10);
  const r1 = C.spin(at('can', 110));
  assert(r1.ok && r1.kind === 'can' && r1.coinsWon === 500 && r1.win === 0.5 && gc.state.player.coins === 10000 - 110 && C.st.pending === 0.5, '中獎改拿兌換幣：💰500 獎金 = 🎟️0.5（先放待領）');
  C.collect();
  assert(gc.state.player.coins === 10000 - 110 && C.tokens === 0.5 && C.st.pending === 0 && C.st.wagered === 110, '收下兌換幣；金錢不會增加；今日下注額累計');
  C.spin(at('can', 110));
  const pd = C.st.pending;
  const d1 = C.double('big', () => 0.1);
  const d2 = C.double('small', () => 0.9);
  assert(d1.win && d1.die >= 4 && d1.pending === 1 && !d2.win && C.st.pending === 0 && pd === 0.5, '比大小：猜對加倍、猜錯歸零（兌換幣）');
  // 升級卡格：送 1 張隨機升級卡，沒有每日上限
  C.clearBets(); C.addBet('can', 500);
  gc.state.player.coins = 1e6;
  const cr = [1, 2, 3, 4, 5].map(() => C.spin(at('card', 500)));
  const nCards = CK.reduce((a, k) => a + (C.cards[k] || 0), 0);
  assert(cr.every((x) => x.kind === 'card' && CK.includes(x.card) && x.win === 0) && nCards === 5, '升級卡格：每次送 1 張隨機升級卡，沒有每日上限');
  C.st.wagered = CA.dailyMax - 100;
  assert(!C.spin().ok, `每天下注上限 💰${CA.dailyMax.toLocaleString()}`);
  // 兌換所
  gc.state.player.tokens = 250;
  assert(!C.buyCard('weapon', 3).ok && C.buyCard('weapon', 2).ok && C.tokens === 50 && C.cards.weapon >= 2, `兌換所：升級卡每張 🎟️${SU.cardPrice}，兌換幣不足不能換`);
  // 升星：裝備（全能力 +2%/星，自動上鎖）
  assert(starCost(0) === 10 && starCost(1) === 20 && starCost(4) === 50 && starCost(5) === Infinity, '升星卡片：★1 要 10 張、★2 要 20 張…★5 要 50 張');
  const it = gc.equipment.generate({ level: 20, rarity: 'rare', type: 'rifle' });
  gc.equipment.addItem(it, '測試');
  const s0 = gc.equipment.itemStats(it);
  C.cards.weapon = 9;
  assert(!C.starUp(it).ok, '卡片不足不能升星');
  C.cards.weapon = 35;
  assert(C.starUp(it).ok && C.starUp(it).ok && it.star === 2 && C.cards.weapon === 5 && it.locked, '升星消耗對應部位的卡片（10＋20 張），升星後自動上鎖');
  assert(it.power === gc.equipment.itemPower(it) && it.power > 0, '升星後裝備戰力跟著更新');
  const s2 = gc.equipment.itemStats(it);
  assert(Object.keys(s0).every((k) => Math.abs(s2[k] - s0[k] * 1.04) < 1e-9), '★2 裝備全能力 +4%');
  // 升星：載具（速度、運載、最大耐久 +2%/星，通用卡）
  const v = gc.vehicles.create('jeep');
  gc.vehicles.add(v);
  const d0 = v.durability;
  C.cards.vehicle = 10;
  assert(C.starUp(v, true).ok && v.star === 1 && gc.vehicles.maxDurability(v) === Math.round(320 * 1.02) && v.durability === d0 + (gc.vehicles.maxDurability(v) - 320)
    && gc.vehicles.speedOf(v) === +(3 * 1.02).toFixed(2) && gc.vehicles.cargoOf(v) === Math.round(600 * 1.02), '載具升星：速度、運載量、最大耐久 +2%');
  // 星級轉移：同部位、星數較少，每顆星 💰1 萬，星數互換
  const it2 = gc.equipment.generate({ level: 40, rarity: 'legendary', type: 'rifle' });
  gc.equipment.addItem(it2, '測試');
  const it3 = gc.equipment.generate({ level: 20, rarity: 'rare', type: 'helmet' });
  gc.equipment.addItem(it3, '測試');
  assert(C.moveTargets(it).includes(it2) && !C.moveTargets(it).includes(it3) && C.moveCost(it) === 20000, '星級轉移：只能轉給同部位、星數較少的裝備，每顆星 💰1 萬');
  gc.state.player.coins = 19999;
  assert(!C.moveStars(it.id, it2.id).ok, '金錢不足不能轉移');
  gc.state.player.coins = 50000;
  it2.star = 1;
  assert(C.moveStars(it.id, it2.id).ok && it2.star === 2 && it.star === 1 && it2.locked && gc.state.player.coins === 30000 && it2.power === gc.equipment.itemPower(it2), '轉移後兩件星數互換，收到星級的自動上鎖、戰力更新');
  assert(!C.moveStars(it.id, it2.id).ok, '不能轉給星數較多的裝備');
  // 快速換裝的轉移建議：身上 ★3 的低階武器，倉庫有基底更好的同部位武器
  const sv0 = gc.state.survivors[0];
  sv0.level = 40;
  const lo = gc.equipment.generate({ level: 5, rarity: 'common', type: 'pistol' });
  gc.equipment.addItem(lo, '測試');
  lo.star = 3; lo.power = gc.equipment.itemPower(lo);
  gc.state.inventory.items.filter((i) => i.slot === 'weapon' && i !== lo).forEach((i) => { i.star = 0; });
  gc.equipment.equip(sv0.id, lo.id);
  const plan = C.quickMovePlan(sv0.id);
  assert(plan.length === 1 && plan[0].from === lo.id && plan[0].star === 3 && plan[0].cost === 30000 && plan[0].gain > 0, '快速換裝：建議把星級轉到基底更好的同部位裝備');
  gc.state.player.coins = 1e6;
  const mv = C.applyMovePlan(plan);
  gc.equipment.quickEquip(sv0.id);
  const nowW = gc.equipment.getItem(sv0.equipment.weapon);
  assert(mv.n === 1 && nowW.id === plan[0].to && nowW.star === 3 && !lo.star, '轉移並換裝：換上基底更好的裝備，星級跟著過去');
  // 存檔遷移：舊的待領金錢收下、今天下注額度重置
  const old = JSON.parse(JSON.stringify(gc.state));
  old.version = 56;
  old.casino.pending = 300; old.casino.wagered = 12000; old.casino.gearN = 2;
  const coin0 = old.player.coins;
  const mig = SaveManager.migrate(old);
  assert(mig.casino.wagered === 0 && mig.casino.pending === 0 && mig.player.coins === coin0 + 300 && !('gearN' in mig.casino), '存檔 v56 → v57：舊待領金錢收下、今日小瑪莉下注額度重置');
  // 長期模擬：返還率接近 95%（以兌換幣換回金錢計）
  const g2 = Game.newGame({ playerName: 'CAS2', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const C2 = g2.casino;
  let bet = 0; let back = 0;
  for (let i = 0; i < 40000; i += 1) {
    C2.st.wagered = 0; C2.st.bets = {}; SK.forEach((k) => { C2.st.bets[k] = 10; });
    g2.state.player.coins = 1e9;
    const r = C2.spin();
    bet += r.total; back += r.coinsWon; C2.st.pending = 0;
  }
  assert(Math.abs(back / bet - CA.rtp) < 0.03, `模擬 4 萬局的返還率約 ${CA.rtp * 100}%（${(back / bet * 100).toFixed(1)}%）`);
}

// ---- v19.3：特殊蒐集品 ----
{
  const { COLLECT: CO, COLLECTIBLES: CL } = await import('../src/config/collectibles.js');
  const gc = Game.newGame({ playerName: 'COL', classId: 'warrior', lat: 25.0339, lon: 121.5645 });
  gc.state.map.pois = fillPois([], 25.0339, 121.5645);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  const C = gc.collect;
  assert(Object.keys(CL).length === 42 && C.summary().found === 0, '蒐集品共 42 件（14 種建築 × 3），一開始都沒有');
  assert(!C.roll('residential', 'alert', () => false), '沒抽中時沒有蒐集品');
  const r1 = C.roll('residential', 'alert', () => true);
  assert(r1?.id === 'residential_legendary' && C.star('residential_legendary') === 1, '一次最多 1 件，傳說先判定');
  for (let i = 0; i < 6; i += 1) C.add('residential_common');
  const c0 = gc.state.player.coins;
  const r2 = C.add('residential_common');
  assert(C.star('residential_common') === CO.maxStar && r2.coins === CO.dupeCoins.common && gc.state.player.coins - c0 === CO.dupeCoins.common, '重複找到升星，最高 ★5，滿星後改給金錢');
  assert(Math.abs(C.lootMul('residential', 'food') - 1.1) < 1e-9 && C.lootMul('shop', 'food') === 1, '普通蒐集品：同種建築物資量 +2%/星，其他建築不受影響');
  C.add('residential_rare'); C.add('residential_rare');
  assert(Math.abs(C.lootMul('residential', 'cotton') - 1.1 * 1.06) < 1e-9 && C.setDone('residential') && C.summary().sets === 1, '稀有蒐集品加成指定類別、3 件都有時完成套組');
  assert(C.chanceOf(CL.military_common, 'abyss') === CO.chance.common * CO.typeMul.military * CO.zoneMul.abyss, '機率依建築稀少度與區域加權');
  // 傳說：搜刮時間縮短
  const poi = gc.state.map.pois.find((p) => p.type === 'residential' && !gc.shelter.baseAtPoi(p.id));
  const lead = [gc.survivors.leader()];
  const t1 = gc.exploration.plan(poi, lead, 10).searchMs;
  C.st.residential_legendary = 5;
  const t2 = gc.exploration.plan(poi, lead, 10).searchMs;
  assert(t2 < t1 * 0.9 && t2 > t1 * 0.84, `傳說蒐集品 ★5：同種建築搜刮時間 −15%（${t1} → ${t2}）`);
  // 實際探索：找到蒐集品會寫進戰報
  C.chanceOf = () => 1;
  // 戰鬥固定打贏（避免隊伍半路撤退、到不了最後一個搜索點）
  const simOrig = gc.combat.simulate.bind(gc.combat);
  gc.combat.simulate = (m, en, o) => simOrig(m, en.map((x) => ({ ...x, hp: 1, maxHp: 1, atk: 0 })), o);
  const t0 = Date.now();
  // 只有 1 個搜索點的小建築：第一個搜索點就是最後一個（不會因背包裝滿提早回家）
  const poiS = gc.state.map.pois.find((p) => gc.exploration.checkpointCount(p) === 1 && CL[`${p.type}_common`] && !gc.shelter.baseAtPoi(p.id));
  const r = gc.exploration.start(poiS.id, ['leader'], 10, false, t0);
  gc.exploration.update(r.exp.endAt + 1, { silent: true });
  gc.combat.simulate = simOrig;
  const rep = gc.state.reports.find((x) => x.collect);
  assert(rep?.collect?.length === 1 && rep.events.some((e) => e.includes('✨ 蒐集品')), `戰報列出找到的蒐集品（${JSON.stringify(rep?.collect || null)}）`);
  // 存檔遷移
  const { default: SM } = await import('../src/core/SaveManager.js').then((m) => ({ default: m.SaveManager }));
  const mig = SM.migrate({ ...JSON.parse(JSON.stringify(gc.state)), version: 48, collect: undefined });
  assert(mig.collect && typeof mig.collect === 'object' && mig.version >= 49, '舊存檔遷移後有空的收藏冊');
}

// ---- v19.2：寵物的探索遇到留存品級 ----
{
  const gp = Game.newGame({ playerName: 'PK', classId: 'warrior', lat: 25, lon: 121 });
  const P = gp.pets;
  const mk = (r) => { const p = P.roll('danger'); p.rarity = r; return p; };
  const n0 = P.st.strays.length;
  assert(P.keepMin() === 'poor' && P.addStray(mk('poor'), 'A') && P.st.strays.length === n0 + 1, '寵物留存品級預設全部留下');
  assert(P.setKeepMin('rare').ok && !P.setKeepMin('x').ok && P.keepMin() === 'rare', '可以設定寵物留存品級');
  assert(P.addStray(mk('uncommon'), 'B') === null && P.st.strays.length === n0 + 1 && P.addStray(mk('epic'), 'C') && P.st.strays.length === n0 + 2, '品級不到的流浪動物自動放走，不進待收養名單');
}

// ---- v19.2：傳說候選人的發光提示：看過招募頁就不再發光，出現新的傳說才再亮 ----
{
  const gl = Game.newGame({ playerName: 'LG', classId: 'warrior', lat: 25, lon: 121 });
  const c1 = gl.survivors.makeCandidate(10); c1.rarity = 'legendary';
  gl.state.recruitPool = [c1];
  const on1 = gl.survivors.legendUnseen();
  gl.survivors.markLegendSeen();
  const off1 = !gl.survivors.legendUnseen();
  const c2 = gl.survivors.makeCandidate(10); c2.rarity = 'legendary';
  gl.state.recruitBoard = { list: [c2], refreshAt: Date.now() + 3600000 };
  assert(on1 && off1 && gl.survivors.legendUnseen(), '傳說候選人看過後不再發光，新的傳說出現才再發光');
}

// ---- v15.11：黑市收購基礎物資（每 100 個 💰10、燃料 💰15，每種每天最多 5,000 個） ----
{
  const { RESOURCE_BUYBACK: RB } = await import('../src/systems/BlackMarketSystem.js');
  const gb = Game.newGame({ playerName: 'BR', classId: 'warrior', lat: 25, lon: 121 });
  const bm = gb.blackMarket;
  gb.state.resources.food = 9000; gb.state.resources.fuel = 300;
  const c0 = gb.state.player.coins;
  const t = Date.UTC(2026, 10, 11, 4);
  const r1 = bm.sellResource('food', 1000, t);
  assert(r1.ok && gb.state.player.coins - c0 === 100 && gb.state.resources.food === 8000, `賣食物 1,000 個得到 💰100（${r1.msg || r1.reason}）`);
  const c1 = gb.state.player.coins;
  bm.sellResource('fuel', 300, t);
  assert(gb.state.player.coins - c1 === 45, '燃料每 100 個 💰15');
  bm.sellResource('food', 99999, t);
  // v19.2：取消每日上限
  assert(gb.state.resources.food === 0 && bm.resourceLeft('food', t) === Infinity && RB.dailyMax === Infinity, '基礎物資沒有每日上限，可以全部賣出');
  gb.state.resources.food = 1000;
  assert(!bm.sellResource('wood', 5, t).ok, '數量太少不收');
}

// ---- v15.11：研究「黑市人脈」降低交換倍率（每級 −3%，Lv10 為 3.5 換 1） ----
{
  const { RESEARCH: RS11 } = await import('../src/config/research.js');
  const { exchangePreview } = await import('../src/ui/BlackMarketView.js');
  const ge = Game.newGame({ playerName: 'EX', classId: 'warrior', lat: 25, lon: 121 });
  const t = RS11.t_exchange;
  assert(t && t.maxLevel === 10 && t.branch === 'trade' && t.tier === 2 && t.requires.some(([k, l]) => k === 'i_trade' && l === 3), '黑市人脈：交易科技第 2 階、最高 Lv10、需要以物易物 Lv3');
  const bm = ge.blackMarket;
  const keys = Object.keys((await import('../src/systems/BlackMarketSystem.js')).EXCHANGE.value).filter((k) => bm.exchangeable(k));
  const [a, b] = keys;
  const per0 = bm.exchangeCostPer(a, b);
  ge.state.research.levels.t_exchange = 10; ge.research.invalidate();
  const per10 = bm.exchangeCostPer(a, b);
  assert(Math.abs(bm.exchangeRate() - 3.5) < 1e-9 && Math.abs(per10 / per0 - 0.7) < 1e-9, `黑市人脈 Lv10：交換倍率 5 → 3.5（每換 1 個要 ${per0.toFixed(2)} → ${per10.toFixed(2)} 個）`);
  assert(/× 3\.5/.test(exchangePreview(ge, { want: b, give: a })), '交換說明顯示目前的倍率');
}

// ---- v19.23：市場改成圖示格＋詳細卡 ----
{
  const { blackMarketBody: bmBody, blackMarketAction: bmAct, sellGrid: bmGrid } = await import('../src/ui/BlackMarketView.js');
  const { cardShopBody: shopBody } = await import('../src/ui/CardShopView.js');
  const { pickOf } = await import('../src/ui/marketParts.js');
  const gm = Game.newGame({ playerName: 'MK', classId: 'warrior', lat: 25, lon: 121 });
  const uim = { game: gm, result: (r) => r, refresh() {}, renderBadges() {} };
  const count = (h) => (h.match(/data-action="bmPick"/g) || []).length;
  assert(count(bmBody(uim, 'buy')) === gm.blackMarket.shelf(Date.now()).length, '黑市購買：每件商品各一格');
  uim.bmPick = '已換貨的商品';
  assert(!/data-action="bmBuy"/.test(bmBody(uim, 'buy')), '黑市購買：選的商品換貨後不會自動換成別的商品');
  const [k1, k2] = Object.keys((await import('../src/config/supplies.js')).SUPPLIES).filter((k) => gm.blackMarket.buybackPrice(k, 100) > 0);
  Object.keys(gm.state.supplies).forEach((k) => { gm.state.supplies[k] = 0; });
  gm.state.supplies[k1] = 100; gm.state.supplies[k2] = 100;
  uim.bmSel = `s:${k1}`; uim.bmQty = { [k1]: 40 };
  const paid = gm.blackMarket.buybackPrice(k1, 40);
  const c0 = gm.state.player.coins;
  assert(bmBody(uim, 'sell').includes(`賣出 40 個　💰${paid.toLocaleString()}`), '黑市出售：詳細卡顯示數量與金額');
  bmAct(uim, 'bmSellQ', { kind: 's', key: k1 });
  assert(gm.state.supplies[k1] === 60 && gm.state.player.coins === c0 + paid, '黑市出售：只賣出選擇的數量');
  uim.bmSellCat = 'gear'; uim.bmSearch = (await import('../src/config/supplies.js')).SUPPLIES[k2].name;
  assert(bmGrid(uim).includes(`s:${k2}`), '黑市出售：搜尋時找全部分類');
  gm.casino.cards[(await import('../src/config/casino.js')).CARD_KEYS[0]] = 12;
  assert(/持有 <b>12<\/b>/.test(shopBody(uim)), '兌換所：卡片直接顯示持有數');
  assert(pickOf(undefined, ['a', 'b']) === 'a' && pickOf('a', ['b']) === null, '市場選取：賣完或下架後清空，不跳到下一項');
}

// ---- v15.11：研究「重傷護理」改版（倒下有機率只受輕傷、重傷扣經驗減少）、「戰利品搜刮」 ----
{
  const { RESEARCH: R11 } = await import('../src/config/research.js');
  const { xpToNext: x2 } = await import('../src/config/survivors.js');
  assert(R11.m_severe.effects.severeAvoid === 0.03 && R11.m_severe.effects.downXpReduce === 0.05, '重傷護理：每級倒下只受輕傷 +3%、重傷扣經驗 −5%');
  assert(R11.m_starve.name === '戰利品搜刮' && R11.m_starve.branch === 'survival' && R11.m_starve.requires.some(([k, l]) => k === 's_loot' && l === 3), '戰利品搜刮：生存科技、前置拾荒技巧 Lv3');
  const gr = Game.newGame({ playerName: 'RS', classId: 'warrior', lat: 25, lon: 121 });
  const sv = gr.survivors.leader();
  sv.level = 20; sv.xp = Math.round(x2(20) / 2);
  const b0 = gr.research.bonus.bind(gr.research);
  gr.research.bonus = (k) => (k === 'severeAvoid' ? 0.9 : k === 'downXpReduce' ? 0.5 : b0(k));
  let light = 0;
  for (let i = 0; i < 40; i += 1) { sv.severe = false; if (!gr.survivors.battleDown(sv, '測試', Date.now())) light += 1; }
  assert(light > 25, `倒下只受輕傷的機率生效（40 次中 ${light} 次輕傷）`);
  sv.severe = false;
  gr.research.bonus = (k) => (k === 'severeAvoid' ? 0 : k === 'downXpReduce' ? 0.5 : b0(k));
  sv.level = 20; sv.xp = Math.round(x2(20) / 2); // 前面 40 次倒下偶爾會扣到降級：重設後再量
  const t0 = gr.survivors.totalXp(sv);
  gr.survivors.battleDown(sv, '測試', Date.now(), 0.1);
  const lost = t0 - gr.survivors.totalXp(sv);
  assert(sv.severe && Math.abs(lost - Math.round(x2(20) * 0.05)) <= 2, `重傷扣經驗減少（10% × (1−50%) = 5%，扣 ${lost}）`);
}

// ---- v15.13：戰力＝戰鬥能力 ----
{
  const { unitPower: upN } = await import('../src/utils/math.js');
  const { AFFIXES } = await import('../src/config/equipment.js');
  const gp = Game.newGame({ playerName: 'PW', classId: 'warrior', lat: 25, lon: 121 });
  const base = { atk: 100, atkSpeed: 1, crit: 0.1, critDmg: 1.5, maxHp: 1000, def: 40, dodge: 0.05, lifeSteal: 0 };
  // 輸出與耐打相乘：只堆攻擊不如攻守平衡
  assert(upN({ ...base, atk: 200 }) > upN(base) && upN({ ...base, maxHp: 2000 }) > upN(base), '攻擊、生命越高戰力越高');
  assert(upN({ ...base, atk: 400, maxHp: 250 }) < upN({ ...base, atk: 200, maxHp: 500 }) * 1.01, '攻擊與生命要搭配（相乘）');
  // 職業戰鬥技能算進戰力
  assert(upN({ ...base, skills: { cleaveChance: 0.2 } }) > upN(base), '戰士橫掃提高戰力');
  assert(upN({ ...base, skills: { healEvery: 4, healPct: 0.12 } }) > upN(base), '醫生急救提高戰力');
  // 裝備戰力不含探索速度、搜刮加成、負重
  const it = gp.equipment.generate({ level: 10, model: 'knife', rarity: 'rare' });
  const p0 = gp.equipment.itemPower(it);
  it.affixes.push({ id: Object.keys(AFFIXES).find((k) => AFFIXES[k].stat === 'lootBonus'), value: 0.5 });
  assert(gp.equipment.itemPower(it) === p0 && gp.equipment.itemValue(it) > p0, '裝備戰力不含搜刮加成（文明度仍計入）');
  // 倖存者戰力含職業技能（戰士 Lv16 百戰老兵攻擊 +15%）
  const L = gp.survivors.leader();
  L.level = 15; const p15 = gp.survivors.stats(L).power;
  L.level = 16; const p16 = gp.survivors.stats(L).power;
  assert(p16 > p15 * 1.05, `解鎖戰鬥技能後戰力明顯提高（${p15} → ${p16}）`);
}

// ---- v15.13：換裝頁只列可以換上的裝備、比較顯示對這位倖存者的戰力變化 ----
{
  const { createSurvivor: cs13 } = await import('../src/core/GameState.js');
  const ge = Game.newGame({ playerName: 'EQ', classId: 'warrior', lat: 25, lon: 121 });
  const L = ge.survivors.leader(); L.level = 20;
  const other = cs13('小美', 'scout', 10, 'rare'); ge.state.survivors.push(other);
  const mk = () => { const it = ge.equipment.generate({ level: 20, model: 'knife', rarity: 'rare' }); ge.state.inventory.items.push(it); return it; };
  const free = mk(); const worn = mk(); const carried = mk();
  other.equipment.melee = worn.id;
  carried.loc = other.id;
  assert(ge.equipment.swappable(L, free) && !ge.equipment.swappable(L, worn), '別人身上穿著的裝備不能換');
  other.status = 'idle';
  assert(ge.equipment.swappable(L, carried), '在家的人背包裡的裝備可以換');
  other.status = 'exploring';
  assert(!ge.equipment.swappable(L, carried), '外出中的人背包裡的裝備不能換');
  const before = ge.survivors.stats(L, 'melee').power;
  const d = ge.equipment.powerDelta(L, free);
  L.equipment.melee = free.id;
  assert(ge.survivors.stats(L, 'melee').power - before === d && L.equipment.melee === free.id, `戰力變化等於實際換上後的差（${d}）`);
}

// ---- v15.13：第 3 階布料新增聚酯纖維，指定的研究與設施改用聚酯纖維 ----
{
  const { researchCost: rc13 } = await import('../src/config/research.js');
  const { FACILITIES: F13 } = await import('../src/config/facilities.js');
  const { SUPPLIES: SP13 } = await import('../src/config/supplies.js');
  assert(SP13.polyester?.cat === 'fabric' && SP13.polyester.tier === 3, '聚酯纖維是第 3 階布料');
  const lvOf = (f) => [...Array(15).keys()].map((i) => f(i + 1));
  const uses = (list, k) => list.some((c) => (c?.[k] || 0) > 0);
  assert(uses(lvOf((lv) => rc13('m_def', lv)), 'polyester') && !uses(lvOf((lv) => rc13('m_def', lv)), 'techCotton'), '抗打擊改用聚酯纖維');
  assert(uses(lvOf((lv) => rc13('m_dodge', lv)), 'techCotton') && !uses(lvOf((lv) => rc13('m_dodge', lv)), 'polyester'), '反應訓練維持科技棉');
  assert(uses(lvOf((lv) => F13.dormitory.cost(lv)), 'polyester') && uses(lvOf((lv) => F13.clinic.cost(lv)), 'techCotton'), '宿舍改用聚酯纖維、醫療站維持科技棉');
}

// ---- v15.13：同階總掉落量固定（新增材料不會擠壓其他階） ----
{
  const LS = await import('../src/systems/LootStock.js');
  const { SUPPLIES: SP, suppliesOf: so } = await import('../src/config/supplies.js');
  const groups = {};
  so('part').concat(so('fabric')).filter((k) => SP[k].tag !== 'ammo').forEach((k) => { (groups[`${SP[k].cat}:${SP[k].tier}`] = groups[`${SP[k].cat}:${SP[k].tier}`] || []).push(k); });
  Object.keys(groups).forEach((g) => assert(LS.TIER_BASE_KINDS[g] > 0, `掉落基準有列出 ${g}（新增一階時要補上）`));
  // 一階的總權重 = 基準種類數 × 該階倍率（不含個別材料的加成時）
  const t3 = groups['fabric:3'];
  const sum = t3.reduce((a, k) => a + LS.baseSupplyWeight(k), 0);
  assert(Math.abs(sum - LS.TIER_BASE_KINDS['fabric:3'] * (LS.TIER_DROP_BOOST['fabric:3'] ?? 1)) < 1e-9, `第 3 階布料總掉落權重固定（${sum.toFixed(2)}）`);
}

// ---- v15.13：屍潮 22:00 開始、自動回家 21:50 ----
{
  const gt = Game.newGame({ playerName: 'T22', classId: 'warrior', lat: 25, lon: 121 });
  gt.state.map.pois = fillPois([], 25, 121);
  gt.shelter.establish(gt.state.map.pois.find((p) => gt.shelter.canEstablish(p).ok));
  setHour(gt, 21);
  assert(gt.time.phase().zombies && !gt.time.siegeTime() && !gt.siege.of().active(), '21:00 已入夜（地圖殭屍出沒）但屍潮還沒開始');
  setHour(gt, 22.1);
  assert(gt.time.siegeTime() && gt.siege.of().active(), '22:00 屍潮開始');
  setHour(gt, 5.9);
  assert(gt.siege.of().active(), '屍潮持續到 06:00');
  setHour(gt, 6.1);
  assert(!gt.siege.of().active(), '06:00 天亮屍潮結束');
  const AH = await import('../src/systems/AutoHomeSystem.js');
  assert(Math.abs(AH.AUTO_HOME_HOUR - (21 + 50 / 60)) < 1e-9 && AH.AUTO_HOME_LABEL === '21:50', '自動回家改為 21:50');
}

// ---- v15.14：製作裝備最高 Lv70（工作台、精工都升滿），掉落最高 Lv60 ----
{
  const gc = Game.newGame({ playerName: 'C70', classId: 'warrior', lat: 25, lon: 121 });
  gc.state.map.pois = fillPois([], 25, 121);
  gc.shelter.establish(gc.state.map.pois.find((p) => gc.shelter.canEstablish(p).ok));
  const lvAt = (wb, fine, model = 'barrett') => {
    gc.equipment.workbench = () => wb;
    gc.state.research.levels.c_level = fine;
    gc.research.invalidate?.();
    return gc.equipment.craftLevel(model);
  };
  const { ITEM_MODELS: IM } = await import('../src/config/equipment.js');
  const top = Object.keys(IM).find((k) => !IM[k].simple && !IM[k].dg);
  const simple = Object.keys(IM).find((k) => IM[k].simple);
  assert(lvAt(15, 15, top) === 70, `工作台 Lv15＋精工 Lv15 做出 Lv70（${lvAt(15, 15, top)}）`);
  assert(lvAt(14, 10, top) < 70 && lvAt(15, 9, top) < 70 && lvAt(15, 10, top) === 70, '工作台 Lv15 與精工 Lv10（v19.7 上限）都升滿才到 Lv70');
  assert(lvAt(9, 5, top) === 50 && lvAt(10, 0, top) === 50 && lvAt(10, 1, top) === 51, `中期等級（工作台 9＋精工 5 → ${lvAt(9, 5, top)}，精工每級 +1）`);
  assert(lvAt(15, 15, simple) === 60, '簡易裝備最高 Lv60');
  const drop = gc.equipment.generate({ level: 80, model: top, rarity: 'rare' });
  assert(drop.level === 60, `掉落的裝備最高 Lv60（${drop.level}）`);
  const crafted = gc.equipment.generate({ level: 70, model: top, rarity: 'rare', maxLevel: 70 });
  const imported = gc.equipment.importItem(gc.equipment.exportItem(crafted));
  assert(crafted.level === 70 && imported?.level === 70, `交易取得的 Lv70 裝備保留等級（${imported?.level}）`);
}

// ---- v15.17：設計圖自動出售（品級＋星級都設定才啟用、只賣新拿到的；一鍵出售才賣現有的）與全部出售 ----
{
  const ga = Game.newGame({ playerName: 'AS', classId: 'warrior', lat: 25, lon: 121 });
  const BM = ga.blackMarket.constructor;
  const { ITEM_MODELS: IM2 } = await import('../src/config/equipment.js');
  const lo = Object.keys(IM2).find((k) => !IM2[k].dg && BM.bpStars({ model: k }) === 1);
  const hi = Object.keys(IM2).find((k) => !IM2[k].dg && BM.bpStars({ model: k }) === 3);
  const bps = () => ga.state.inventory.blueprints;
  const ids = () => bps().map((b) => b.id);
  bps().length = 0;
  bps().push({ id: 'old1', model: lo, rarity: 'common' }, { id: 'old2', model: hi, rarity: 'common' });
  assert(ga.blackMarket.bpAutoSell().r === null && ga.blackMarket.bpAutoSell().s === null, '預設品級、星級都是不設定');
  const c0 = ga.state.player.coins;
  ga.blackMarket.setBpAutoSell({ r: 'uncommon' });
  assert(ids().includes('old1') && ids().includes('old2') && ga.state.player.coins === c0, '改下拉選單不會賣掉現有的設計圖');
  bps().push({ id: 'n0', model: hi, rarity: 'common' }, { id: 'n0r', model: lo, rarity: 'rare' });
  ga.tick();
  assert(!ids().includes('n0') && ids().includes('n0r'), '只設定品級：之後拿到的優良以下設計圖就自動賣（不看星級）');
  ga.blackMarket.setBpAutoSell({ r: null, s: 1 });
  bps().push({ id: 'n0s', model: lo, rarity: 'epic' }, { id: 'n0h', model: hi, rarity: 'poor' });
  ga.tick();
  assert(!ids().includes('n0s') && ids().includes('n0h'), '只設定星級：之後拿到的 ★ 設計圖就自動賣（不看品級）');
  ga.blackMarket.setBpAutoSell({ r: 'uncommon', s: 2 });
  bps().push({ id: 'n1', model: lo, rarity: 'common', held: true });
  bps().push({ id: 'n2', model: lo, rarity: 'uncommon' }, { id: 'n3', model: hi, rarity: 'common' }, { id: 'n4', model: lo, rarity: 'rare' }, { id: 'n5', model: lo, rarity: 'common', keep: true }, { id: 'n6', model: 'x', rarity: 'dungeon', dg: true });
  ga.tick();
  assert(['n2', 'n3', 'n4'].every((x) => !ids().includes(x)) && ['n5', 'n6', 'old1', 'n1'].every((x) => ids().includes(x)), `兩項都設定：品級或星級符合其中一項就自動賣（剩 ${ids().join(',')}）`);
  const one = ga.blackMarket.blueprintBuyback({ model: lo, rarity: 'common' });
  const c1 = ga.state.player.coins;
  const rr = ga.blackMarket.sellBpByRule();
  assert(rr.ok && rr.n === 5 && ['old1', 'n1', 'old2', 'n0r', 'n0h'].every((x) => !ids().includes(x)), `一鍵出售：現有符合任一條件的一起賣（${rr.n} 張）`);
  // 全部出售：金額＝單張價格 × 張數
  bps().push({ id: 'a0', model: hi, rarity: 'common', held: true }, { id: 'a1', model: hi, rarity: 'common', held: true }, { id: 'a2', model: hi, rarity: 'common', held: true });
  const one2 = ga.blackMarket.blueprintBuyback({ model: hi, rarity: 'common' });
  const c2 = ga.state.player.coins;
  const ra = ga.blackMarket.sellBlueprints(['a0', 'a1', 'a2']);
  assert(ra.ok && ra.n === 3 && ga.state.player.coins - c2 === one2 * 3, `全部出售：3 張一起賣、金額是單張的 3 倍（💰${ga.state.player.coins - c2}）`);
  const SM = (await import('../src/core/SaveManager.js')).SaveManager;
  const mg = SM.migrate({ version: 37, bpAutoSell: ['poor', 'rare'], inventory: { blueprints: [{ id: 'z' }] } });
  const mg3 = SM.migrate({ version: 38, bpAutoSell: { r: 'rare', s: 3 } });
  assert(mg.bpAutoSell?.r === 'rare' && mg.bpAutoSell.s === null && mg.inventory.blueprints[0].held && mg3.bpAutoSell.s === 3, `舊存檔：勾選品級轉成最高品級以下、全部星級改成不設定、已選的星級保留（${JSON.stringify(mg.bpAutoSell)}）`);
}

// ---- v15.18：天候事件日 ----
{
  const { WORLD_EVENTS: WE } = await import('../src/config/worldEvents.js');
  const { npcAlert: npcAlertF } = await import('../src/systems/TerritorySystem.js');
  WXS.force = null;
  const t0 = Date.UTC(2026, 0, 1, 4);
  const seen = {};
  for (let d = 0; d < 730; d += 1) { const id = WXS.at(t0 + d * 864e5).id; seen[id] = (seen[id] || 0) + 1; }
  const totalW = Object.values(WE).reduce((s0, e) => s0 + e.weight, 0);
  assert(Object.keys(WE).every((k) => Math.abs(seen[k] / 730 - WE[k].weight / totalW) < 0.05), `每天抽一種天候，出現比例接近權重（${JSON.stringify(seen)}）`);
  assert(WXS.at(t0 + 3600e3).id === WXS.at(t0 + 10 * 3600e3).id, '同一天（台灣時間）天候相同，所有玩家算出一樣的結果');
  const gw = Game.newGame({ playerName: 'WX', classId: 'farmer', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  const at = Date.now();
  const with_ = (id, fn) => { WXS.force = id; try { return fn(); } finally { WXS.force = 'calm'; } };
  // 酸雨：搜刮量
  const ctx = { poi: gw.state.map.pois[0], lootBase: 1 };
  const l0 = with_('calm', () => gw.exploration.atPhase(ctx, at).lootMul);
  const l1 = with_('acidRain', () => gw.exploration.atPhase(ctx, at).lootMul);
  assert(Math.abs(l1 / l0 - 1.2) < 1e-9, `酸雨：探索搜刮量 +20%（${(l1 / l0).toFixed(2)}）`);
  // 酸雨：戰鬥受到的傷害
  const sv = gw.survivors.leader();
  const hurtTest = (id) => with_(id, () => {
    gw.survivors.setHp(sv, 100);
    gw.combat.applyOutcome([sv], { team: [{ id: sv.id, hp: 60, hpStart: 100 }], kills: [], bossKills: 0, eliteKills: 0, xp: 0, coins: 0, parts: 0, victory: true }, at);
    return gw.survivors.hp ? gw.survivors.hp(sv) : sv.hp;
  });
  const h0 = hurtTest('calm');
  const h1 = hurtTest('acidRain');
  assert(Math.round(h0) === 60 && Math.round(h1) === 48, `酸雨：探索戰鬥受到的傷害 +30%（失血 40 → ${Math.round(100 - h1)}）`);
  // 濃霧：警戒範圍
  const a0 = with_('calm', () => [npcAlertF({ level: 10 }), gw.territory?.alertRadius ? gw.territory.alertRadius(gw.shelter.primary()) : null]);
  const a1 = with_('fog', () => [npcAlertF({ level: 10 }), gw.territory?.alertRadius ? gw.territory.alertRadius(gw.shelter.primary()) : null]);
  assert(a0[0] === 200 && a1[0] === 200 && (a0[1] == null || a1[1] === Math.round(a0[1] * 0.7)), `濃霧：玩家警戒範圍 −30%，v18 NPC 封鎖範圍固定 200 公尺（${a0.join('/')} → ${a1.join('/')}）`);
  // 熱浪：食物消耗、移動速度
  const f0 = with_('calm', () => gw.resources.rates().upkeep.food);
  const f1 = with_('heatWave', () => gw.resources.rates().upkeep.food);
  const m0 = with_('calm', () => gw.time.exploreSpeedMul(at));
  const m1 = with_('heatWave', () => gw.time.exploreSpeedMul(at));
  assert(Math.abs(f1 / f0 - 1.25) < 1e-9 && Math.abs(m1 / m0 - 0.85) < 1e-9, `熱浪：食物消耗 +25%、移動速度 −15%（${(f1 / f0).toFixed(2)}、${(m1 / m0).toFixed(2)}）`);
  // 豐收：食物產量
  sv.job = 'farm';
  const p0 = with_('calm', () => gw.resources.rates().gross.food);
  const p1 = with_('harvest', () => gw.resources.rates().gross.food);
  assert(p1 > p0 * 1.15, `豐收：食物產量提高（${p0.toFixed(1)} → ${p1.toFixed(1)}）`);
  sv.job = 'idle';
  // 黑市大促
  const g0 = with_('calm', () => gw.blackMarket.shelf(at)[0].price);
  const g1 = with_('blackSale', () => gw.blackMarket.shelf(at)[0].price);
  const it = gw.equipment.generate({ level: 10, rarity: 'rare' });
  const b0 = with_('calm', () => gw.blackMarket.gearBuyback(it));
  const b1 = with_('blackSale', () => gw.blackMarket.gearBuyback(it));
  assert(Math.abs(g1 - g0 * 0.8) <= 1 && Math.abs(b1 - b0 * 1.2) <= 1, `黑市大促：售價 −20%、收購 +20%（${g0}→${g1}、${b0}→${b1}）`);
  // 血月：夜間殭屍群、獵殺獎勵、屍潮變種
  const night = gw.time.nightKey(at);
  void night;
  const ph0 = gw.time.phase;
  gw.time.phase = () => ({ zombies: true, zombieMul: 1 });
  const z0 = with_('calm', () => gw.zombies.hordes(at)).filter((x) => !x.ids);
  const z1 = with_('bloodMoon', () => gw.zombies.hordes(at)).filter((x) => !x.ids);
  gw.time.phase = ph0;
  const sum = (l, k) => l.reduce((s2, x) => s2 + x[k], 0);
  assert(z0.length === z1.length && sum(z1, 'count') > sum(z0, 'count') && sum(z1, 'level') === sum(z0, 'level') + 3 * z1.length && z1.every((x) => x.reward === 1.5 && x.moon) && z0.every((x) => !x.reward),
    `血月：同樣的殭屍群數量 +30%、等級 +3、獵殺獎勵 +50%（數量 ${sum(z0, 'count')} → ${sum(z1, 'count')}）`);
  assert(with_('bloodMoon', () => gw.siege.of().variantMul()) === 2 && with_('calm', () => gw.siege.of().variantMul()) === 1, '血月：屍潮變種出現權重加倍');
  WXS.force = 'calm';
}

// ---- v15.18：屍潮變種 ----
{
  const { SIEGE_VARIANTS: SV, SIEGE_VARIANT_KEYS: SVK } = await import('../src/config/enemies.js');
  const gv = Game.newGame({ playerName: 'VR', classId: 'warrior', lat: 25, lon: 121 });
  gv.state.map.pois = fillPois([], 25, 121);
  gv.shelter.establish(gv.state.map.pois.find((p) => gv.shelter.canEstablish(p).ok));
  setHour(gv, 23);
  const s = gv.siege.of();
  const civ = (v) => { gv.civilization.value = () => v; };
  civ(50);
  const pick50 = new Set(Array.from({ length: 400 }, () => s.pickEnemy()));
  civ(300);
  const pick300 = new Set(Array.from({ length: 1500 }, () => s.pickEnemy()));
  assert(SVK.every((k) => !pick50.has(k)) && SVK.every((k) => pick300.has(k)), `變種依文明度解鎖（文明 50 沒有、300 全部出現：${[...pick300].filter((k) => SV[k]).join('、')}）`);
  const base = gv.shelter.primary();
  const W = WORLDC.WALL_R;
  const fresh = (id) => { s.zombies = []; s.spawn(id); const z = s.zombies[0]; z.x = W + 1; z.y = 0; return z; };
  // 自爆者：碰到圍牆爆炸，扣牆血、不給獎勵
  base.wallHp = null;
  const w0 = gv.shelter.wallHp(base);
  const kills0 = s.nightKills;
  const ze = fresh('exploder');
  s.step(0.1);
  assert(gv.shelter.wallHp(base) < w0 - ze.atk * 2 && !s.zombies.includes(ze) && s.nightKills === kills0, `自爆者碰到圍牆自爆（牆 ${Math.round(w0)} → ${Math.round(gv.shelter.wallHp(base))}，不算擊殺獎勵）`);
  // 裝甲殭屍：一般傷害減半，火焰塔無視裝甲
  const za = fresh('armored');
  const hp0 = za.hp;
  s.src = 'machineGun'; s.damage(za, 100);
  const d1 = hp0 - za.hp;
  s.src = 'flameTower'; s.damage(za, 100);
  const d2 = hp0 - d1 - za.hp;
  assert(d1 === 50 && d2 === 100, `裝甲殭屍：機槍傷害 −50%、火焰塔無視裝甲（${d1}／${d2}）`);
  // 拆牆者：對牆傷害較高
  base.wallHp = null;
  const zb = fresh('breaker'); zb.atkCd = 0;
  const wb0 = gv.shelter.wallHp(base);
  s.step(0.1);
  const dmgB = wb0 - gv.shelter.wallHp(base);
  assert(Math.abs(dmgB - zb.atk * 0.25 * (1 - gv.shelter.wallReduction(base)) * SV.breaker.ability.wallMul) < 1, `拆牆者對圍牆傷害 ×${SV.breaker.ability.wallMul}`);
  // 爬牆者：貼牆幾秒後翻進圍牆
  base.wallHp = null;
  const zc = fresh('climber');
  for (let i = 0; i < 60 && !zc.inside; i += 1) s.step(0.1);
  assert(zc.inside && Math.hypot(zc.x, zc.y) < W, '爬牆者貼牆後翻進圍牆');
  // 尖叫者：周圍殭屍加速
  s.zombies = [];
  s.spawn('screamer'); s.spawn('walker');
  const [q, wk] = s.zombies;
  q.x = 120; q.y = 0; wk.x = 125; wk.y = 0; wk.speed = 10; q.speed = 0;
  s.step(0.1);
  const moved = 125 - Math.hypot(wk.x, wk.y);
  assert(Math.abs(moved - 10 * 1.15 * 0.1) < 0.02, `尖叫者讓附近殭屍加速 15%（移動 ${moved.toFixed(3)}）`);
  // 變種擊殺記錄在今晚統計，天亮寫進守城報告
  s.zombies = [];
  s.spawn('armored');
  s.zombies[0].hp = 0;
  s.collectDead();
  assert(s.nightVariants?.armored >= 1 && base.nightStats?.variants?.armored >= 1, '變種擊殺數記在據點的今晚統計（重新整理不會遺失）');
}

// ---- v15.19：全服空投 ----
{
  const { AIRDROP: AD, AIRDROP_ZONE: ADZ } = await import('../src/config/airdrops.js');
  const { AirdropSystem: ADS } = await import('../src/systems/AirdropSystem.js');
  const ga = Game.newGame({ playerName: 'AD', classId: 'warrior', lat: 25, lon: 121 });
  ga.state.map.pois = fillPois([], 25, 121);
  ga.shelter.establish(ga.state.map.pois.find((p) => ga.shelter.canEstablish(p).ok));
  const ad = ga.airdrop;
  const s0 = ADS.slotOf(Date.now());
  const cells = ad.cells().length;
  let n = 0;
  for (let k = 0; k < 80; k += 1) n += ad.slotDrops(s0 + k).length;
  const expect = cells * AD.chance * 80;
  assert(Math.abs(n - expect) < expect * 0.35, `每格每輪 ${AD.chance * 100}% 機率掉空投（80 輪 ${n} 箱，預期約 ${Math.round(expect)}）`);
  const ga2 = Game.newGame({ playerName: 'AD2', classId: 'warrior', lat: 25, lon: 121 });
  ga2.state.map.pois = ga.state.map.pois;
  assert(JSON.stringify(ga2.airdrop.slotDrops(s0 + 3)) === JSON.stringify(ad.slotDrops(s0 + 3)), '所有玩家算出的空投位置、時間、內容完全相同');
  WXS.force = 'supply';
  ad.slotCache.clear();
  let n2 = 0;
  for (let k = 0; k < 80; k += 1) n2 += ad.slotDrops(s0 + k).length;
  WXS.force = 'calm';
  ad.slotCache.clear();
  assert(n2 > n * 1.6, `補給日空投機率加倍（${n} → ${n2}）`);
  // 找一箱空投
  let d = null;
  for (let k = 0; !d && k < 50; k += 1) d = ad.slotDrops(s0 + k)[0];
  assert(d && d.announceAt < d.landAt && d.landAt < d.npcAt && d.npcAt < d.expireAt && Object.keys(d.mats).length > 0, '空投有預告、降落、NPC 拿走、消失的時間與內容');
  const Z = ADZ[d.zone];
  assert(ad.status(d, d.announceAt + 1).state === 'falling' && ad.status(d, d.landAt + 1).state === 'landed' && ad.status(d, d.npcAt + 1).state === 'npc' && ad.status(d, d.expireAt + 1).state === 'gone', '狀態：降落中 → 可搶 → 被 NPC 拿走 → 消失');
  assert(ad.guards(d).length === Z.guard.n, `守衛殭屍數量依區域（${d.zone} ${Z.guard.n} 隻）`);
  // 派隊搶奪：守衛換成空的（必勝），抵達後寫入共用資料、背著回家
  const realGuards = ad.guards.bind(ad);
  ad.guards = () => [];
  const sv = ga.survivors.leader();
  const t0 = d.landAt + 1000;
  const r0 = ga.exploration.start(`drop:${d.id}`, [sv.id], 0, false, t0, { kind: 'drop' });
  assert(r0.ok && r0.exp.kind === 'drop' && r0.exp.dropTarget?.id === d.id, `可以派隊搶空投（${r0.reason || ''}）`);
  const arrive = r0.exp.startAt + r0.exp.travelMs;
  const coins0 = ga.state.player.coins;
  ga.exploration.dropArrive(r0.exp, arrive);
  await new Promise((r) => setTimeout(r, 20));
  assert(r0.exp.dropResult?.win && !r0.exp.dropResult.pending && r0.exp.carried && ad.status(d, arrive).state === 'taken', '打贏守衛後搶下空投，戰利品背在身上');
  assert(ga.state.stats.airdrops === 1, '搶到空投計入本週目標統計');
  const rep = ga.exploration.dropReport(r0.exp);
  assert(rep.success && ga.state.player.coins > coins0 && Object.keys(rep.resources).some((k) => d.mats[k]), `回到避難所後空投物資入庫（金錢 +${ga.state.player.coins - coins0}）`);
  // 已被搶走：後到的隊伍撲空
  const r1 = ga2.exploration.start(`drop:${d.id}`, [ga2.survivors.leader().id], 0, false, t0, { kind: 'drop' });
  ga2.shared.cache = ga.shared.cache; // 共用同一份資料（測試用）
  if (r1.ok) {
    ga2.airdrop.guards = () => [];
    ga2.exploration.dropArrive(r1.exp, r1.exp.startAt + r1.exp.travelMs);
    assert(r1.exp.dropResult?.missed && !r1.exp.carried, '空投已被搶走：後到的隊伍撲空，不用交戰');
  }
  // 守衛強度：致死區守衛打得贏一般隊伍嗎（弱隊必輸）
  ad.guards = realGuards;
  const lethal = { ...d, zone: 'lethal' };
  const weak = ga.combat.simulate([sv], ad.guards(lethal), { record: false });
  assert(!weak.victory, '致死區空投守衛很強，新手隊伍打不贏');
}

// ---- v16.1：空投降落前抵達原地等待，降落時一起結算 ----
{
  const { AirdropSystem: ADS } = await import('../src/systems/AirdropSystem.js');
  const gw = Game.newGame({ playerName: 'WA', classId: 'warrior', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  const ad = gw.airdrop;
  ad.guards = () => [];
  const s0 = ADS.slotOf(Date.now());
  const drops = [];
  for (let k = 0; drops.length < 2 && k < 60; k += 1) drops.push(...ad.slotDrops(s0 + k));
  // 讓空投在 2 小時後降落（一定比隊伍先到）
  const shift = (d, landAt) => { const dt = landAt - d.landAt; ['announceAt', 'landAt', 'expireAt', 'npcAt'].forEach((k) => { d[k] += dt; }); };
  const d = drops[0];
  shift(d, Date.now() + 2 * 3600e3);
  const ld = gw.survivors.leader();
  const r = gw.exploration.startDrop(d.id, [ld.id]);
  await new Promise((res) => setTimeout(res, 20));
  const ex = r.exp;
  assert(r.ok && ex.dropWait && ex.searchMs > 0 && ex.startAt + ex.travelMs + ex.searchMs === d.landAt && ex.endAt === d.landAt + ex.travelMs, `降落前抵達：在落點等待到降落，回程順延（${r.reason || ''}）`);
  assert(ad.waiters(d).some((w) => w.k === ex.id && w.u?.length === 1), '等待的隊伍登記到共用資料');
  assert(gw.exploration.holdDrop(ex, d.landAt + 1000), '降落結算前隊伍不會先回報');
  gw.exploration.checkDrops(d.landAt + 1000);
  await new Promise((res) => setTimeout(res, 30));
  gw.exploration.checkDrops(d.landAt + 2000);
  assert(ex.dropDone && ex.dropResult?.win && ex.carried && ad.status(d, d.landAt + 5000).state === 'taken', '降落時結算：只有自己等待，打贏守衛搶到空投');
  // 召回：取消等待
  const d2 = drops[1];
  shift(d2, Date.now() + 2 * 3600e3);
  const sv2 = gw.state.survivors.find((x) => x.id !== ld.id) || null;
  if (sv2) {
    sv2.status = 'idle';
    const r2 = gw.exploration.startDrop(d2.id, [sv2.id]);
    await new Promise((res) => setTimeout(res, 20));
    gw.exploration.recall(r2.exp.id);
    await new Promise((res) => setTimeout(res, 20));
    assert(r2.ok && !ad.waiters(d2).length && r2.exp.dropDone, '召回等待中的隊伍：取消等待登記');
  }
  // 陣營與交戰：好友同陣營、不同陣營依抵達順序交戰、戰利品依人數平分、設計圖給最先抵達的玩家
  const { AssistSystem: AS } = await import('../src/systems/AssistSystem.js');
  const unit = (i, atk, hp) => ({ ...AS.unitData(gw, ld, i), atk, hp, maxHp: hp, def: 0, dodge: 0 });
  const d3 = { ...d, id: 'ad_test_3', bp: true };
  const W = (k, p, f, at, atk, hp) => ({ k, p, n: k, at, f, u: [unit(0, atk, hp)] });
  // A、B 互為好友且強，C 弱：A、B 勝出並平分
  let res = ad.landingFight(d3, { w: [W('A', 'pa', ['pb'], d3.landAt - 300, 900, 9000), W('C', 'pc', [], d3.landAt - 200, 5, 50), W('B', 'pb', ['pa'], d3.landAt - 100, 900, 9000)] });
  const oa = res.out.A; const ob = res.out.B; const oc = res.out.C;
  assert(res.win && oa.win && ob.win && !oc.win && oa.camp === ob.camp && oa.camp !== oc.camp, '互為好友的玩家同一陣營，打贏非好友陣營後搶到空投');
  assert(Math.abs(oa.coins - ob.coins) <= 1 && oa.bps.length === (d3.bp ? 1 : 0) && !ob.bps.length && oc.units[0].down, '戰利品依人數平分，設計圖給最先抵達的玩家，落敗方倒下');
  // C 很強：C 依抵達順序和 A、B 陣營交戰並勝出，拿走全部
  res = ad.landingFight(d3, { w: [W('A', 'pa', ['pb'], d3.landAt - 300, 5, 50), W('C', 'pc', [], d3.landAt - 200, 2000, 50000), W('B', 'pb', ['pa'], d3.landAt - 100, 5, 50)] });
  assert(res.win && res.out.C.win && !res.out.A.win && res.out.C.coins > 0 && res.byName === 'C', '非好友陣營較強時打贏後拿走全部');
  // 降落後才抵達的隊伍不列入降落結算
  res = ad.landingFight(d3, { w: [W('A', 'pa', [], d3.landAt - 300, 900, 9000), W('L', 'pl', [], d3.landAt + 60000, 900, 9000)] });
  assert(res.out.A.win && !res.out.L, '降落後才抵達的隊伍不列入降落結算（先到先得）');
}

// ---- v17：深淵區探索點的殭屍更強（v17.2 調整為生命、攻擊 ×5） ----
{
  const { ZONES: ZS } = await import('../src/config/zones.js');
  const { BUILDING_ZONE: BZ } = await import('../src/config/enemies.js');
  const ge = Game.newGame({ playerName: 'AB', classId: 'warrior', lat: 25, lon: 121 });
  const ph = { zombies: false };
  const ab = ZS.find((z) => z.id === 'abyss');
  const le = ZS.find((z) => z.id === 'lethal');
  const ma = ge.exploration.encounterMul({ phase: ph, zone: ab });
  const ml = ge.exploration.encounterMul({ phase: ph, zone: le });
  assert(BZ.abyssMul === 5 && ma.hp / ml.hp > 4.5 && ma.atk / ml.atk > 4.5, `深淵區建築內殭屍生命、攻擊 ×5（深淵 ${ma.hp.toFixed(1)}／致死 ${ml.hp.toFixed(1)}）`);
}

// ---- v17.0.1：共用資料種類名稱必須符合伺服器規則（2～12 個英文小寫字母），否則伺服器拒絕寫入 ----
{
  const { OLD_CP: OCP } = await import('../src/systems/CpRefundSystem.js');
  const { AIRDROP: ADK } = await import('../src/config/airdrops.js');
  const { MemoryObjects: MO } = await import('../src/multiplayer/SharedWorld.js');
  const kinds = [OCP.kind, ADK.kind, 'rally', 'dg', 'npc'];
  assert(kinds.every((k) => /^[a-z]{2,12}$/.test(k)), `共用資料種類名稱都符合伺服器規則（${kinds.join('、')}）`);
  const mo = new MO();
  const bad = await mo.objPut('a', 't', 'cp4', 'x', { data: {} });
  const ok = await mo.objPut('a', 't', OCP.kind, 'x', { data: {} });
  assert(bad.status === 'invalid' && ok.status === 'ok', '測試用的共用資料和伺服器一樣拒絕不合規的種類名稱');
}

// ---- v17.0.2：目的地消失（打掉的 NPC 據點）後，隊伍位置與回家路線照常 ----
{
  const Z = await import('../src/config/zones.js');
  const gq = Game.newGame({ playerName: 'TG', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gq.genMap();
  gq.shelter.establish(gq.state.map.pois.find((p) => Z.inPlayerSafe(p.lat, p.lon) && gq.shelter.canEstablish(p).ok));
  const tgt = gq.state.map.pois.find((p) => Z.inPlayerSafe(p.lat, p.lon) && !gq.shelter.baseAtPoi(p.id) && p.id !== gq.shelter.primary().poiId);
  const r = gq.exploration.start(tgt.id, [gq.survivors.leader().id], 5);
  const e = r.exp;
  e.poiId = 'npc_gone_test'; // 目的地消失
  const mid = e.startAt + e.travelMs + (e.searchMs || 0) + Math.round(e.travelMs / 2);
  const pr = gq.exploration.progress(e, mid);
  assert(r.ok && e.to && pr && pr.phase === 'returning' && Number.isFinite(pr.pos.lat), '目的地消失後，隊伍的位置與回家路線照常計算');
}

// ---- v16：倖存者特質、個人任務與轉職 ----
{
  SVS.disableTraits = false;
  const { TRAITS: TR, CLASS_QUESTS: CQ, rollTraits: rollT, traitRandom: trR } = await import('../src/config/traits.js');
  const { createSurvivor: mkSv } = await import('../src/core/GameState.js');
  // 抽特質：劣質～優良 1 個、精良以上 2 個（第 2 個不會是負面）
  let ok1 = true; let negSecond = 0; const typeCount = { pos: 0, mix: 0, neg: 0 };
  for (let i = 0; i < 600; i += 1) {
    const r = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'][i % 6];
    const t = rollT(r, trR(`x${i}`));
    if (t.length !== (['rare', 'epic', 'legendary'].includes(r) ? 2 : 1) || new Set(t).size !== t.length) ok1 = false;
    if (t[1] && TR[t[1]].type === 'neg') negSecond += 1;
    typeCount[TR[t[0]].type] += 1;
  }
  assert(ok1 && negSecond === 0, '特質數量：劣質～優良 1 個、精良以上 2 個，第 2 個不會是負面');
  assert(typeCount.pos > typeCount.mix && typeCount.mix > typeCount.neg && typeCount.neg > 0, `抽中比例接近 正面:混合:負面 = 3:2:1（${JSON.stringify(typeCount)}）`);
  assert(JSON.stringify(rollT('rare', trR('t:sv_1'))) === JSON.stringify(rollT('rare', trR('t:sv_1'))), '同一位倖存者的特質固定');
  const gt = Game.newGame({ playerName: 'TR', classId: 'warrior', lat: 25, lon: 121 });
  const ld = gt.survivors.leader();
  assert(gt.survivors.traitsOf(ld)[0] === 'leader' && TR[gt.survivors.traitsOf(ld)[1]].type === 'pos', `指揮官固定領袖氣質＋1 個正面特質（${gt.survivors.traitsOf(ld).join('、')}）`);
  // 特質效果併入能力
  const sv = mkSv('測試', 'warrior', 35, 'rare');
  gt.state.survivors.push(sv);
  sv.traits = [];
  const hp0 = gt.survivors.stats(sv).hp;
  sv.traits = ['sturdy'];
  const hpR = gt.survivors.stats(sv).hp / hp0;
  assert(hpR > 1.05 && hpR <= 1.081, `特質「壯碩」生命 +8%（與技能的生命加成相加，實際 ×${hpR.toFixed(3)}）`);
  // 戰鬥條件效果：領袖氣質（同隊）、獨行俠（單人）
  const unit = (id, sk) => ({ id, atk: 100, def: 100, maxHp: 1000, hp: 1000, skills: sk });
  const team = [unit('a', { teamAtk: 0.03, teamDef: 0.03 }), unit('b', {})];
  gt.combat.applyTeamTraits(team);
  const solo = [unit('c', { soloAll: 0.15, groupAll: -0.03 })];
  gt.combat.applyTeamTraits(solo);
  assert(Math.abs(team[1].atk - 103) < 1e-6 && Math.abs(solo[0].atk - 115) < 1e-6 && solo[0].maxHp === 1150, '領袖氣質讓同隊全員 +3%、獨行俠單人出隊 +15%');
  // 個人任務：未解鎖不計數；解鎖後三步驟同時計算；完成後轉職
  sv.traits = [];
  sv.level = 29;
  gt.survivors.pqAdd(sv, 'wins', 5);
  assert(!(sv.pq?.wins > 0), '精良以上 Lv30 才解鎖個人任務（之前不計數）');
  const sv2 = mkSv('一般', 'warrior', 35, 'common');
  assert(gt.survivors.questLevel(sv2) === 40 && gt.survivors.questLevel(sv) === 30, '劣質、一般、優良要 Lv40 解鎖');
  sv.level = 30;
  CQ.warrior.steps.forEach((st) => gt.survivors.pqAdd(sv, st.key, st.need));
  assert(gt.survivors.questDone(sv) && sv.pqDone, '三個步驟都完成：個人任務完成');
  const p0 = gt.survivors.stats(sv).power;
  const r = gt.survivors.chooseAdv(sv.id, 'tank');
  assert(r.ok && sv.adv === 'tank' && gt.survivors.classIcon(sv) === '🦾' && gt.survivors.className(sv) === '重裝兵' && gt.survivors.stats(sv).power > p0, `轉職為重裝兵：換圖示與名稱、能力提升（戰力 ${p0} → ${gt.survivors.stats(sv).power}）`);
  assert(!gt.survivors.chooseAdv(sv.id, 'berserker').ok, '轉職是永久的，不能再換');
  // 任務計數掛點：戰鬥（擊殺、打贏、沒倒下）、耕作時間
  const sv3 = mkSv('農', 'farmer', 40, 'rare'); sv3.traits = []; sv3.job = 'farm'; gt.state.survivors.push(sv3);
  gt.resources.apply(30 * 60000);
  assert(Math.round(sv3.pq.farmMin) === 30, `耕作累計時間依現實時間（${Math.round(sv3.pq.farmMin)} 分鐘）`);
  const sv4 = mkSv('醫', 'medic', 40, 'rare'); sv4.traits = []; gt.state.survivors.push(sv4);
  gt.combat.applyOutcome([sv4], { team: [{ id: sv4.id, hp: 100, hpStart: 100, kills: 3 }], kills: [], bossKills: 0, eliteKills: 0, xp: 0, coins: 0, parts: 0, victory: true }, Date.now());
  assert(sv4.pq.cleanWins === 1, '打贏且沒倒下：醫生任務計數');
  // 轉職：生產家所有產量 +20%（多位不疊加）、鐵胃食物消耗
  sv3.adv = null;
  const f0 = gt.resources.rates().gross.wood;
  sv3.adv = 'producer';
  const f1 = gt.resources.rates().gross.wood;
  assert(f0 > 0 && Math.abs(f1 / f0 - 1.2) < 1e-6, `生產家在家：所有產量 +20%（木材 ${f0.toFixed(1)} → ${f1.toFixed(1)}）`);
  sv3.adv = null;
  const u0 = gt.resources.rates().upkeep.food;
  sv3.traits = ['ironGut'];
  const u1 = gt.resources.rates().upkeep.food;
  assert(u1 < u0, '鐵胃：自己的食物消耗減少');
  // 舊存檔遷移：補上特質（依編號固定）
  const mg = SaveManager.migrate({ version: 39, survivors: [{ id: 'sv_x', rarity: 'epic', classId: 'scout' }, { id: 'leader', isLeader: true, name: '老大', classId: 'warrior' }] });
  assert(mg.survivors[0].traits.length === 2 && mg.survivors[1].traits[0] === 'leader' && mg.survivors[0].pq && mg.survivors[0].adv === null, '舊存檔遷移：補上特質、任務進度與轉職欄位');
  // v16.1：指揮官不能進地下城：第三步換成「打贏一次夜間 Boss 殭屍群」
  {
    const ldr = gt.survivors.leader();
    const keys = gt.survivors.questSteps(ldr).map((st) => st.key);
    const other = gt.state.survivors.find((x) => !x.isLeader && CQ[x.classId]);
    assert(keys.includes('nightBoss') && !keys.includes('dungeons') && (!other || gt.survivors.questSteps(other).some((st) => st.key === 'dungeons')), `指揮官的第三步是打贏夜間 Boss，其他倖存者仍是完成地下城（${keys.join('、')}）`);
  }
  // v16.1：轉職後地下城仍以原本的職業計算（隊伍職業加成、套裝、全職業齊全）
  {
    const med = mkSv('外科', 'medic', 35, 'rare');
    gt.state.survivors.push(med);
    med.adv = 'surgeon';
    const snap = gt.dungeon.snapshot(med);
    const U = gt.dungeon.constructor.unitOf(snap, 0);
    assert(snap.c === 'medic' && U.cls === 'medic' && gt.survivors.className(med) === '外科醫生', `轉職後地下城仍算原本職業（${gt.survivors.className(med)} → ${U.cls}）`);
  }
  SVS.disableTraits = true;
}

// ---- v16.1：報告依分頁各自保留 20 筆，地下城報告不會被探索報告擠掉 ----
{
  const { trimReports: tr, REPORT_KEEP: RK } = await import('../src/systems/reportList.js');
  const dg = Array.from({ length: 3 }, (_, i) => ({ id: `d${i}`, kind: 'dungeon' }));
  const ex = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, poiName: '超市' }));
  const out = tr([...ex, ...dg]);
  assert(out.filter((r) => r.kind === 'dungeon').length === 3, '探索報告很多時，地下城報告仍保留');
  assert(out.filter((r) => r.kind !== 'dungeon').length === RK && out.find((r) => r.kind !== 'dungeon').id === 'e0', '探索報告保留最新 20 筆');
  const many = tr(Array.from({ length: 30 }, (_, i) => ({ id: `d${i}`, kind: 'dungeon' })));
  assert(many.length === RK && many[0].id === 'd0', '地下城報告也最多保留最新 20 筆');
  // v19.30：競賽報告獨立，不佔探索的份數與未讀數
  const cp = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}`, at: 5, poiName: i % 2 ? '🧟 殭屍競賽・第 3 屆（補發）' : '🏟️ 屍鬥大競技場・12/25' }));
  const mix = tr([...cp, ...ex, ...dg]);
  assert(mix.filter((r) => r.id[0] === 'c').length === RK && mix.filter((r) => r.id[0] === 'e').length === RK && mix.filter((r) => r.id[0] === 'd').length === 3, '競賽、探索、地下城報告各自保留 20 筆');
  const { isCompReport: icr } = await import('../src/systems/reportList.js');
  assert(['🏰 陣地防線守住了（2 連勝）・第 1 / 5 名', '🏰 陣地防線失守・第 3 / 5 名'].every((n) => icr({ poiName: n })) && !icr({ poiName: '超市' }), '陣地防線報告也在競賽分頁');
  const { unreadCounts: uc, unreadCount: ut } = await import('../src/ui/MessageDialog.js');
  const fk = { state: { msgSeen: { reports: 1 }, defenseLog: [], reports: [...cp.slice(0, 3), { id: 'e', at: 5, poiName: '超市' }] } };
  assert(uc(fk).comp === 3 && uc(fk).reports === 1 && ut(fk) === 1, '競賽未讀數獨立，不計入探索與地圖戰報按鈕');
}

// ---- v19.31：設施、防禦、副本裝備都有手繪圖 ----
{
  const { existsSync } = await import('node:fs');
  const { DG_GEAR: DGG } = await import('../src/config/dungeons.js');
  const has = (f) => existsSync(new URL(`../src/assets/${f}.webp`, import.meta.url));
  const { FACILITIES: FC } = await import('../src/config/facilities.js');
  const { DEFENSES: DF } = await import('../src/config/defenses.js');
  const miss = [...Object.keys(DGG).map((k) => `gear/${k}`), ...Object.keys(FC).map((k) => `items/fac_${k}`), ...Object.keys(DF).map((k) => `items/def_${k}`)].filter((f) => !has(f));
  assert(!miss.length, `設施、防禦、副本裝備都有手繪圖（缺：${miss.join('、') || '無'}）`);

  // 寵物：每種 4 款外觀，收養、刊登、交易後都不變；舊寵物依名字固定一款
  const { PET_SPECIES_KEYS: PK, PET_LOOKS, petLook } = await import('../src/config/pets.js');
  const { PetSystem } = await import('../src/systems/PetSystem.js');
  const pm = PK.flatMap((k) => Array.from({ length: PET_LOOKS }, (_, i) => `items/pet_${k}${i + 1}`)).filter((f) => !has(f));
  const pg = { state: { pets: { list: [], strays: [] }, resources: { food: 1e9 }, stats: {}, facilities: {} }, log() {}, changed() {} };
  const ps = new PetSystem(pg);
  ps.houseLevel = () => 5; ps.room = () => 9; ps.keeps = () => true;
  const seen = new Set(Array.from({ length: 200 }, () => ps.roll('normal').look));
  const stray = ps.addStray({ ...ps.roll('normal'), look: 3 });
  const got = ps.adopt(stray.id).pet;
  const out = ps.takeForListing(got.id).pet;
  const back = ps.put(JSON.parse(JSON.stringify(out)), true);
  const old = { species: 'dog', name: '阿福' };
  assert(!pm.length && seen.size === PET_LOOKS && [stray, got, out, back].every((x) => petLook(x) === 3) && petLook(old) === petLook({ ...old }) && petLook(old) >= 1 && petLook(old) <= PET_LOOKS, `寵物 4 款外觀都有圖且會隨機出現，收養與交易後不變（缺：${pm.join('、') || '無'}）`);
}

// ---- v19.30：其他玩家的隊伍路線與狀態 ----
{
  const { shortPath, pathLength: plen } = await import('../src/map/routing.js');
  const { cleanPlayer: cpl, WorldSync: WSy } = await import('../src/multiplayer/WorldSync.js');
  const { tripProgress: tpg } = await import('../src/systems/ExplorationSystem.js');
  const zig = Array.from({ length: 60 }, (_, i) => ({ lat: 25 + i * 0.0002, lon: 121 + (i % 7) * 0.0001 }));
  const sp = shortPath(zig, 40);
  assert(sp.length === 40 && sp[0].lat === zig[0].lat && sp[39].lat === zig[59].lat && plen(sp) > plen(zig) * 0.9 && shortPath(zig.slice(0, 5)).length === 5, '路線精簡：保留起點終點與形狀');
  // 避難所位置是隨機的：重抽到有夠長的路線為止
  let gw; let ld; let far;
  for (let i = 0; i < 10 && !(far?.n > 20); i += 1) {
    gw = Game.newGame({ playerName: 'TP', classId: 'warrior', lat: 25, lon: 121 });
    gw.state.map.pois = fillPois([], 25, 121);
    gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
    ld = gw.survivors.leader();
    far = gw.state.map.pois.map((p) => ({ p, n: gw.exploration.plan(p, [ld], 5, Date.now(), []).path.length })).sort((a, b) => b.n - a.n)[0];
  }
  assert(far.n > 20, `有超過 20 個轉折點的路線（${far.n}）`);
  const go = gw.exploration.start(far.p.id, [ld.id], 5, false, Date.now());
  assert(go.ok, `路線測試：出發（${go.reason || ''}）`);
  const pres = JSON.parse(JSON.stringify(WSy.prototype.presence.call({ game: gw, identity: () => ({ id: 'me', token: 't' }) })));
  const seen = (tr) => { const c = cpl({ ...pres, id: 'zz', trips: [tr] }).trips[0]; const q = tpg(c, c.startAt + c.travelMs + 1000); return Math.abs(q.pos.lat - far.p.lat) + Math.abs(q.pos.lon - far.p.lon); };
  assert(seen(pres.trips[0]) < 1e-4, '其他玩家的地圖上，隊伍搜索時就在目的地');
  assert(seen({ ...pres.trips[0], path: go.exp.path.slice(0, 20) }) < 1e-4, '對方還是舊版（路線被截斷）時也補到目的地');
  go.exp.kind = 'bz';
  const pb = WSy.prototype.presence.call({ game: gw, identity: () => ({ id: 'me', token: 't' }) });
  assert(cpl({ ...pb, id: 'zz' }).trips[0].act === 'bz' && !cpl({ ...pb, id: 'zz' }).trips[0].kind, '封鎖區的隊伍標出正在做什麼');
}

// ---- v19.30：回到避難所後背包放回倉庫 ----
{
  const gu = Game.newGame({ playerName: 'UP', classId: 'warrior', lat: 25, lon: 121 });
  gu.state.map.pois = fillPois([], 25, 121);
  gu.shelter.establish(gu.state.map.pois.find((p) => gu.shelter.canEstablish(p).ok));
  const sv = gu.survivors.leader();
  const st = gu.state;
  st.resources.wood = 10; st.supplies = {};
  sv.loadout = { ammo: null, med: null };
  const it = gu.equipment.generate({ level: 1 }); it.loc = sv.id; gu.equipment.items.push(it);
  const worn = Object.values(sv.equipment).filter(Boolean).join();
  sv.bag = { wood: 7, nail: 4 };
  sv.status = 'exploring';
  assert(gu.survivors.unpack([sv]) === '' && sv.bag.wood === 7, '在外面時背包不會放回倉庫');
  const txt = gu.exploration.free({ memberIds: [sv.id], vehicleIds: [] });
  assert(sv.status === 'idle' && st.resources.wood === 17 && st.supplies.nail === 4 && !Object.keys(sv.bag).length && it.loc === 'store' && Object.values(sv.equipment).filter(Boolean).join() === worn && txt.includes('背包放回倉庫'), '回到避難所後，物資、材料、裝備放回倉庫，身上穿的不動');
  // 實際跑一趟探索：回家後背包清空，報告有列出
  const poiU = st.map.pois.map((p) => p.id).find((id) => gu.exploration.validate(id, [sv.id]).ok);
  sv.bag = { nail: 6 };
  const nl0 = st.supplies.nail;
  const go = gu.exploration.start(poiU, [sv.id], 10, false, Date.now());
  assert(go.ok, `背包測試：出發（${go.reason || ''}）`);
  gu.exploration.update(go.exp.endAt + 1, { silent: true });
  for (let i = 0; i < 5 && gu.exploration.list.length; i += 1) gu.exploration.update(Math.max(...gu.exploration.list.map((e) => e.endAt)) + 1, { silent: true });
  assert(sv.status === 'idle' && !Object.keys(gu.survivors.bagOf(sv)).length && st.supplies.nail >= nl0 + 6, '探索回家後背包清空，材料進倉庫');
  assert(st.reports.some((r) => (r.events || []).some((x) => String(x).includes('背包放回倉庫'))), '探索報告列出放回倉庫的東西');
  // 倉庫只剩一點空間：放得下的放回去，其餘留在背包，總數不變
  const cap = gu.resources.storageCap();
  st.resources.wood = cap - 3; sv.bag = { wood: 10 };
  const t2 = gu.survivors.unpack([sv]);
  assert(st.resources.wood === cap && sv.bag.wood === 7 && t2.includes('其餘留在背包'), '倉庫空間不足時，放不下的留在背包');
  st.resources.wood = cap + 5;
  assert(gu.survivors.unpack([sv]) === '' && sv.bag.wood === 7, '倉庫超過上限時不動');
  it.loc = sv.id; gu.equipment.storeCap = () => 0;
  gu.survivors.unpack([sv]);
  assert(it.loc === sv.id, '物品倉庫沒有格子時，裝備留在背包');
}

// ---- v19.22：全員換裝 ----
{
  const gq = Game.newGame({ playerName: 'EQ', classId: 'warrior', lat: 25, lon: 121 });
  gq.state.map.pois = fillPois([], 25, 121);
  gq.shelter.establish(gq.state.map.pois.find((p) => gq.shelter.canEstablish(p).ok));
  for (let i = 0; i < 3; i += 1) { const c = gq.survivors.makeCandidate(20); gq.survivors.addSurvivor(c); c.status = 'idle'; }
  const svs = gq.state.survivors;
  const out = svs[svs.length - 1];
  out.status = 'exploring';
  gq.equipment.storeCap = () => 999;
  const mk = (level) => { const it = gq.equipment.generate({ level, type: 'helmet', rarity: 'common' }); it.loc = 'store'; gq.state.inventory.items.push(it); return it; };
  for (let i = 0; i < 6; i += 1) mk(1);
  const first = gq.equipment.equipOrder()[0];
  const r = gq.equipment.quickEquipAll();
  const worn = svs.map((s) => s.equipment.helmet).filter(Boolean);
  assert(r.ok && r.people >= 3 && new Set(worn).size === worn.length && first.equipment.helmet, `全員換裝：在家的人都換上裝備，不會重複（${r.msg}）`);
  assert(!out.equipment.helmet, '全員換裝：外出的人不受影響');
  assert(gq.equipment.quickEquipAll().n === 0, '全員換裝：再按一次不會重複換');
  // 星級轉移：清單的目標不重複，花費與清單一致
  gq.state.player.coins = 1e9;
  svs.filter((s) => s.status === 'idle').forEach((s) => { gq.equipment.getItem(s.equipment.helmet).star = 2; });
  for (let i = 0; i < 2; i += 1) { const it = gq.equipment.generate({ level: 1, type: 'helmet', rarity: 'epic' }); it.loc = 'store'; gq.state.inventory.items.push(it); }
  const mv = gq.casino.allMovePlan();
  const tos = mv.flatMap((x) => x.plan.map((m) => m.to));
  const want = mv.reduce((a, x) => a + x.plan.reduce((t, m) => t + m.cost, 0), 0);
  const c0 = gq.state.player.coins;
  const r2 = gq.equipment.quickEquipAll(mv);
  assert(tos.length > 0 && new Set(tos).size === tos.length && r2.cost <= want && c0 - gq.state.player.coins === r2.cost, `全員換裝：星級轉移不重複、花費不超過預告（${r2.msg}）`);
  svs.forEach((s) => { s.status = 'exploring'; });
  assert(!gq.equipment.quickEquipAll().ok, '全員換裝：沒有人在家時提示');
}

// ---- v17.3：屍王降臨（全服共鬥世界王） ----
{
  const { WORLD_BOSS: WB, WORLD_BOSS_ROSTER: WBR, WORLD_BOSS_REWARD: WBRW } = await import('../src/config/eventModes.js');
  const { WorldBossSystem: WBS } = await import('../src/systems/WorldBossSystem.js');
  const gw = Game.newGame({ playerName: 'WB', classId: 'warrior', lat: 25, lon: 121 });
  gw.state.map.pois = fillPois([], 25, 121);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  for (let i = 0; i < 3; i += 1) { const c = gw.survivors.makeCandidate(30); gw.survivors.addSurvivor(c); c.status = 'idle'; }
  const ids = gw.state.survivors.slice(0, 4).map((s) => s.id);
  const wb = gw.worldBoss;
  const t0 = Date.UTC(2026, 10, 18, 12, 30); // 台灣 2026/11/18（三）20:30
  const b = wb.active(t0);
  assert(b && b.id === 'wb20261118' && b.name === '骷髏王' && b.icon === '💀' && b.start === Date.UTC(2026, 10, 18, 12, 0) && b.end - b.start === WB.stayMs, `第一隻屍王：週三 20:00 降臨的骷髏王，停留 24 小時（${b?.id} ${b?.name}）`);
  const b2 = wb.next(t0);
  const b3 = wb.next(b2.start + 1);
  assert(b2.id === 'wb20261121' && b2.name === WBR[1].name && b3.id === 'wb20261125' && b3.name === WBR[2].name, `每週三、六輪流出現不同屍王（${b2.name}、${b3.name}）`);
  assert(['alert', 'danger'].includes(b.zone) && JSON.stringify(Game.newGame({ playerName: 'X', classId: 'scout', lat: 25, lon: 121 }).worldBoss.get(b.id)) === JSON.stringify(b), '屍王地點在警戒區或危險區，所有玩家相同');
  assert(wb.maxHp(b) === WB.hp0 && wb.status(b, t0).state === 'active' && !wb.active(b.end + 1), '第一隻血量 1,800 萬；24 小時後離開地圖');
  assert(wb.phaseOf(0.9).id === 'smash' && wb.phaseOf(0.5).id === 'summon' && wb.phaseOf(0.1).id === 'rage' && wb.enemies(b, 1000, 0.5).list.length === 5, '三個階段依剩餘血量：重擊、召喚（多 4 隻屍群）、狂暴');
  // 出擊：用掉次數、同時只能一隊、召回退回次數
  const r1 = wb.start(ids.slice(0, 2), {}, t0);
  assert(r1.ok && r1.exp.kind === 'boss' && wb.triesLeft(b) === WB.tries - 1 && r1.exp.searchMs === WB.fightSec * 1000, `派隊挑戰：用掉 1 次出擊、戰鬥 ${WB.fightSec} 秒（${r1.reason || ''}）`);
  assert(!wb.start(ids.slice(2), {}, t0).ok, '已經有隊伍前往時不能再派第二隊');
  gw.exploration.recall(r1.exp.id, t0 + 1000);
  assert(wb.triesLeft(b) === WB.tries, '還沒交戰就召回：退回出擊次數');
  gw.exploration.update(r1.exp.endAt + 1, { silent: true });
  // 交戰：屍王改成很弱（必中傷害），傷害寫入共用血量
  gw.state.survivors.forEach((s) => { s.status = 'idle'; s.severe = 0; s.hp = gw.survivors.maxHp(s); });
  const realEn = wb.enemies.bind(wb);
  wb.enemies = (bb, left, pct) => { const e = realEn(bb, left, pct); e.boss.atk = 1; e.boss.def = 0; e.list = [e.boss]; return e; };
  const r2 = wb.start(ids, {}, t0);
  gw.exploration.update(r2.exp.startAt + r2.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  const rec = wb.record(b);
  const dmg = r2.exp.bossResult?.dmg || 0;
  assert(gw.state.stats.bossHits >= 1, '屍王出擊計入本週目標統計');
  assert(dmg > 0 && rec?.hp === WB.hp0 && rec.h?.local?.[1] === dmg && wb.status(b, t0).dealt === dmg, `造成的傷害寫入全服共用血量（${dmg}）`);
  const coins0 = gw.state.player.coins;
  gw.exploration.update(r2.exp.endAt + 1, { silent: true });
  const rep = gw.state.reports.find((x) => x.poiName.includes('骷髏王'));
  assert(rep && rep.success && rep.events.some((e) => e.includes('造成')), '回到避難所有屍王戰報');
  void coins0;
  // 擊倒：把血量改成只剩一點點
  await gw.shared.update(WB.kind, b.id, (cur) => ({ data: { ...cur, hp: dmg + 50 } }), { lat: null, lon: null });
  gw.state.survivors.forEach((s) => { s.status = 'idle'; s.severe = 0; s.hp = gw.survivors.maxHp(s); });
  const r3 = wb.start(ids, {}, t0 + 3600e3);
  gw.exploration.update(r3.exp.startAt + r3.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  const st = wb.status(b, t0 + 7200e3);
  assert(st.state === 'killed' && wb.record(b).k && !wb.active(t0 + 7200e3), '血量打光：屍王被擊倒，從地圖消失');
  gw.exploration.update(r3.exp.endAt + 1, { silent: true });
  // 結算：第 1 名金箱，只領一次
  const bp0 = gw.state.inventory.blueprints.length;
  const tk0 = gw.casino.tokens;
  const svIds = [...(wb.st.sv?.[b.id] || [])];
  const xpOf = () => svIds.map((id) => { const s = gw.survivors.get(id); return s.level * 1e9 + s.xp; });
  const xp0 = xpOf();
  const out = wb.settle(st.at + WB.settleMs + 1);
  assert(gw.casino.tokens === tk0 + WBRW.box.gold.tokens && out[0].events.some((e) => e.includes('兌換幣')), '結算：依箱子等級獲得兌換幣');
  assert(svIds.length > 0 && xpOf().every((v, i) => v > xp0[i]) && !wb.st.sv[b.id], '結算：參戰隊員獲得經驗，只給一次');
  assert(out.length === 1 && out[0].events.some((e) => e.includes('金箱')) && gw.state.inventory.blueprints.length === bp0 + 1, '結算：第 1 名獲得金箱（必定有設計圖）');
  assert(wb.settle(st.at + WB.settleMs + 2).length === 0, '每隻屍王的結算只領一次');
  // 下一隻血量依上一隻擊倒速度調整
  const hp2 = wb.maxHp(b2);
  assert(hp2 === Math.max(WB.hpMin, Math.round((dmg + 50) * WB.adjust.fast / 10000) * 10000), `12 小時內擊倒：下一隻血量 ×${WB.adjust.fast}（${hp2}）`);
  // 21:30 自動回家不叫回屍王與封鎖區的隊伍
  gw.state.survivors.forEach((s) => { s.status = 'idle'; s.severe = 0; s.hp = gw.survivors.maxHp(s); });
  const tb = wb.next(b.end).start + 60000;
  const r4 = wb.start(ids, {}, tb);
  gw.autoHome.run(r4.exp.startAt + 1000, { silent: true });
  assert(r4.ok && !r4.exp.recalled, '21:30 自動回家不會叫回挑戰屍王的隊伍');
  wb.enemies = realEn;
  void WBS;
}

// ---- v17.3：封鎖區撤離 ----
{
  const { BLOCKADE: BZ, BLOCKADE_ZONE: BZZ } = await import('../src/config/eventModes.js');
  const { SUPPLIES: SUP } = await import('../src/config/supplies.js');
  const gz = Game.newGame({ playerName: 'BZ', classId: 'warrior', lat: 25, lon: 121 });
  gz.state.map.pois = fillPois([], 25, 121);
  gz.shelter.establish(gz.state.map.pois.find((p) => gz.shelter.canEstablish(p).ok));
  for (let i = 0; i < 3; i += 1) { const c = gz.survivors.makeCandidate(30); gz.survivors.addSurvivor(c); c.status = 'idle'; }
  const ids = gz.state.survivors.slice(0, 4).map((s) => s.id);
  const heal = () => gz.state.survivors.forEach((s) => { s.status = 'idle'; s.severe = 0; s.hp = gz.survivors.maxHp(s); });
  const bz = gz.blockade;
  gz.vehicles.personCarry = () => 99999;
  const t12 = Date.UTC(2026, 10, 18, 4, 5); // 台灣 12:05
  const z = bz.current(t12);
  const z21 = bz.next(t12);
  assert(z && z.id === 'bz2026111812' && z.close - z.start === BZ.openMs && z21.id === 'bz2026111821' && !bz.current(z.close + 1), '封鎖區每天 12:00、21:00 開放 3 小時');
  assert(Object.keys(BZ.zones).includes(z.zone) && JSON.stringify(Game.newGame({ playerName: 'Y', classId: 'scout', lat: 25, lon: 121 }).blockade.get(z.id)) === JSON.stringify(z), '封鎖區在危險區以上，所有玩家看到的位置相同');
  // 必勝：每輪搜刮、威脅上升、達到自動撤離值就撤離並全部帶回
  bz.horde = () => [];
  const r = bz.start(ids, {}, t12);
  assert(r.ok && r.exp.kind === 'bz' && !bz.start(ids, {}, t12).ok, `派隊進入封鎖區；每次開放只能派 1 隊（${r.reason || ''}）`);
  const e = r.exp;
  const arrive = e.startAt + e.travelMs;
  gz.exploration.update(arrive + BZ.roundMs * 3 + 1, { silent: true });
  assert(e.bz.round === 3 && e.bz.threat >= 30 && Object.keys(e.bz.gained).length > 0, `每 10 分鐘搜刮一輪，威脅值上升（3 輪、威脅 ${e.bz.threat}%）`);
  gz.exploration.update(arrive + BZ.roundMs * 12, { silent: true });
  assert(e.bz.done && e.bz.result === 'ok' && e.bz.log.some((l) => l.includes('威脅值達 70%')), `威脅值達到自動撤離設定就撤離，打贏追擊戰（${e.bz.round} 輪）`);
  gz.exploration.update(e.endAt + 1, { silent: true });
  const rep = gz.state.reports[0];
  assert(rep.success && rep.poiName.includes('封鎖區') && Object.keys(rep.resources).length > 3 && rep.events.some((x) => x.includes('物資帶回避難所')), '回到避難所：封鎖區的物資入庫');
  assert(gz.state.stats.bzExtracts === 1, '封鎖區撤離成功計入本週目標統計');
  // 21:00 的封鎖區：手動撤離、追擊戰失敗丟一半
  heal();
  // v19.30：還沒抵達就召回：不算用掉、路上不會搜刮，可以再派
  {
    const r0 = bz.start(ids, {}, z21.start + 1000);
    r0.exp.travelMs = 60 * 60000; // 路程拉長，確認回程不會被當成搜刮
    r0.exp.endAt = z21.start + 4 * 3600000;
    assert(r0.ok && gz.exploration.recall(r0.exp.id, z21.start + 40 * 60000).ok && !bz.used(z21) && !bz.myTeam(z21) && bz.canEnter(z21, z21.start + 60000).ok, '封鎖區：還沒抵達就召回，可以再派隊');
    gz.exploration.update(r0.exp.endAt + 1, { silent: true });
    assert(!gz.state.expeditions.length && r0.exp.bz.round === 0 && gz.state.reports[0].recalled && !Object.keys(gz.state.reports[0].resources).length, '封鎖區：半路召回的隊伍沒有搜刮收穫');
    heal();
  }
  const r2 = bz.start(ids, {}, z21.start + 60000);
  const e2 = r2.exp;
  const a2 = e2.startAt + e2.travelMs;
  gz.autoHome.run(a2 + 1000, { silent: true });
  assert(!e2.recalled && !e2.bz.done, '21:30 自動回家不會叫回封鎖區的隊伍');
  gz.exploration.update(a2 + BZ.roundMs * 2 + 1, { silent: true });
  const half = Object.fromEntries(Object.entries(e2.bz.gained).map(([k, v]) => [k, Math.floor(v * BZ.chaseKeep)]));
  const rx = gz.exploration.recall(e2.id, a2 + BZ.roundMs * 2 + 2000);
  assert(rx.ok && e2.bz.exitAt != null && !e2.recalled, '召回＝撤離：要先打追擊戰');
  bz.horde = () => Array.from({ length: 6 }, () => gz.combat.createEnemy('mutant', 60, false, { hp: 500, atk: 500 }));
  gz.exploration.update(e2.bz.exitAt + BZ.exitMs + 1, { silent: true });
  assert(e2.bz.done && e2.bz.result === 'half' && JSON.stringify(e2.carried?.gained || {}) === JSON.stringify(Object.fromEntries(Object.entries(half).filter(([, v]) => v > 0))), '追擊戰失敗：丟失一半物資');
  gz.exploration.update(e2.endAt + 1, { silent: true });
  // 遭遇戰全滅：物資全部丟失
  heal();
  const zNext = bz.of(z.id === 'bz2026111812' ? Math.floor(Date.UTC(2026, 10, 19) / 86400000) : 0, 12);
  const r3 = bz.start(ids, {}, zNext.start + 60000);
  const e3 = r3.exp;
  e3.bz.threat = 100;
  gz.exploration.update(e3.startAt + e3.travelMs + BZ.roundMs + 1, { silent: true });
  assert(e3.bz.done && e3.bz.result === 'wiped' && !e3.carried, '遭遇屍群全隊被擊潰：這趟物資全部丟失');
  gz.exploration.update(e3.endAt + 1, { silent: true });
  // 每輪收穫：致死區平均約為設定量（每多一輪 +10%）
  const one = { bz: { zone: 'lethal', gained: {} }, memberIds: ids };
  let t4 = 0;
  for (let i = 0; i < 400; i += 1) {
    const { out } = bz.roundLoot(one, 1);
    Object.entries(out).forEach(([k, v]) => { if (SUP[k]?.cat === 'part' && SUP[k].tier === 4) t4 += v; });
  }
  assert(Math.abs(t4 / 400 - BZZ.lethal.part[4]) < BZZ.lethal.part[4] * 0.25, `致死區每輪 4 階零件平均約 ${BZZ.lethal.part[4]} 個（實測 ${(t4 / 400).toFixed(2)}）`);
  // 關閉前一定撤離
  heal();
  bz.horde = () => [];
  const zLast = bz.of(Math.floor(Date.UTC(2026, 10, 20) / 86400000), 12);
  const r5 = bz.start(ids, {}, zLast.start + 60000);
  r5.exp.bz.auto = { threat: 999, down: false, full: false };
  const realGain = bz.threatGain.bind(bz);
  bz.threatGain = () => 0;
  gz.exploration.update(zLast.close + 1, { silent: true });
  assert(r5.exp.bz.done && r5.exp.bz.result === 'ok' && r5.exp.bz.log.some((l) => l.includes('即將關閉')), '封鎖區關閉前自動撤離，不會被關在裡面');
  bz.threatGain = realGain;
}

// ---- v17.3.2：數量一律以整數顯示（倉庫資源帶小數時，入庫與文字不會出現浮點誤差） ----
{
  const { fmtQty: FQ, formatNumber: FN } = await import('../src/utils/math.js');
  const { grant: GR } = await import('../src/systems/costUtils.js');
  assert(FQ(180.00000000000023) === '180' && FQ(41.99999999999999) === '42' && FQ(3.7) === '3' && FQ(0) === '0' && FQ(undefined) === '0' && FN(41.99999999999999) === '42', '數量顯示：修正浮點誤差後取整數');
  const st0 = { resources: { fuel: 37.123456789, food: 10.3 }, player: { coins: 0, parts: 0 }, supplies: {} };
  const got0 = GR(st0, { fuel: 42, food: 100 }, 100);
  assert(got0.fuel === 42 && Number.isInteger(got0.food) && got0.food === 89, `入庫獲得量是整數（倉庫原本帶小數）：${JSON.stringify(got0)}`);
}

// ---- v17.3.3：共用資料同步：伺服器一次只回傳 10 種，種類超過時要分批查（屍王 wb 是第 11 種，以前每次同步都被清掉） ----
{
  const { MemoryObjects: MO, OBJ_KINDS_PER_QUERY: KPQ } = await import('../src/multiplayer/SharedWorld.js');
  const gs = Game.newGame({ playerName: 'SW', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const mem = new MO();
  gs.shared.backend = mem;
  const kinds = [...gs.shared.watched.keys()];
  assert(kinds.length > KPQ && kinds.includes('wb'), `同步的種類超過一次查詢上限（${kinds.length} 種，上限 ${KPQ}）`);
  for (const k of kinds) await gs.shared.update(k, `t_${k}`, () => ({ data: { v: 1 } }), { lat: null, lon: null });
  await gs.shared.poll();
  const miss = kinds.filter((k) => !gs.shared.get(k, `t_${k}`));
  assert(!miss.length, `每一種同步資料都會讀回來，不會被當成已刪除（漏掉：${miss.join('、') || '無'}）`);
  // 屍王：另一位玩家寫入的傷害，同步後看得到
  const gs2 = Game.newGame({ playerName: 'SW2', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gs2.shared.backend = mem;
  const b = gs2.worldBoss.bossOfDay(Math.floor(Date.UTC(2026, 10, 18) / 86400000));
  await gs2.shared.update('wb', b.id, () => ({ data: { hp: 15000000, s: b.start, h: { other: ['別人', 123456, 1] } } }), { lat: null, lon: null });
  await gs.shared.poll();
  await gs.shared.poll();
  assert(gs.worldBoss.status(b, b.start + 60000).dealt === 123456, '屍王的傷害同步後保留（不會像血量回復一樣消失）');
}

// ---- v17.4：共用資料只下載有變動的（省流量），每小時完整同步一次；資料庫還沒更新時退回完整同步 ----
{
  const { MemoryObjects: MO, FULL_SYNC_MS: FSM } = await import('../src/multiplayer/SharedWorld.js');
  const mem = new MO();
  let bytes = 0;
  let fullCalls = 0;
  let sinceCalls = 0;
  const realMany = mem.objListMany.bind(mem);
  const realSince = mem.objListSince.bind(mem);
  mem.objListMany = async (...a) => { fullCalls += 1; const r = await realMany(...a); bytes += JSON.stringify(r).length; return r; };
  mem.objListSince = async (...a) => { sinceCalls += 1; const r = await realSince(...a); bytes += JSON.stringify(r).length; return r; };
  const ga = Game.newGame({ playerName: 'IA', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const gb = Game.newGame({ playerName: 'IB', classId: 'warrior', lat: 25.03, lon: 121.56 });
  ga.shared.backend = mem;
  gb.shared.backend = mem;
  // 很多舊資料（例如 300 筆建築搜刮紀錄、更新時間在 1 分鐘以前）
  const old = Date.now() - 60000;
  for (let i = 0; i < 300; i += 1) mem.map.set(`poi:p${i}`, { kind: 'poi', id: `p${i}`, lat: null, lon: null, data: { g: 1, e: old, occ: [{ p: 'x', n: '玩家', a: old, l: old }] }, ver: 1, updatedAt: old - i * 10000 });
  await ga.shared.poll();
  const fullBytes = bytes;
  assert(fullCalls > 0 && ga.shared.get('poi', 'p7') && ga.shared.fullAt > 0, '第一次同步：完整下載');
  bytes = 0;
  fullCalls = 0;
  await gb.shared.update('poi', 'new1', () => ({ data: { g: 1 } }), { lat: null, lon: null });
  await ga.shared.poll();
  assert(sinceCalls > 0 && fullCalls === 0 && ga.shared.get('poi', 'new1') && ga.shared.get('poi', 'p7'), '之後只下載有變動的：讀到別人新寫的資料、舊資料保留');
  assert(bytes < fullBytes / 20, `只下載變動的資料量遠小於完整同步（${bytes} vs ${fullBytes} 字元）`);
  // 別人更新既有資料：讀到新版本
  await gb.shared.poll();
  await gb.shared.update('poi', 'p7', (cur) => ({ data: { ...cur, g: 2 } }), { lat: null, lon: null });
  await ga.shared.poll();
  assert(ga.shared.get('poi', 'p7')?.g === 2, '別人更新既有資料：只下載變動時也會讀到新內容');
  // 每小時完整同步一次
  fullCalls = 0;
  ga.shared.fullAt = Date.now() - FSM - 1;
  await ga.shared.poll();
  assert(fullCalls > 0, '超過 1 小時：完整同步一次');
  // 資料庫還沒有新的查詢函式（回傳 null）：退回完整同步
  const gc = Game.newGame({ playerName: 'IC', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const mem2 = new MO();
  mem2.objListSince = async () => null;
  gc.shared.backend = mem2;
  await gc.shared.poll();
  await gc.shared.update('poi', 'z1', () => ({ data: { g: 1 } }), { lat: null, lon: null });
  gc.shared.cache.delete(gc.shared.key('poi', 'z1'));
  await gc.shared.poll();
  assert(gc.shared.sinceOff && gc.shared.get('poi', 'z1'), '資料庫還沒更新：自動退回完整同步，資料照樣讀得到');
}

// ---- v17.5：其他玩家的資料只下載有變動的；自己的資料沒變動時不重複上傳（5 分鐘一次心跳） ----
{
  const { WorldSync: WS, PRESENCE_HEARTBEAT_MS: HB, WORLD_FULL_MS: WF } = await import('../src/multiplayer/WorldSync.js');
  const gw = Game.newGame({ playerName: 'WS', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gw.state.map.pois = fillPois([], 25.03, 121.56);
  gw.shelter.establish(gw.state.map.pois.find((p) => gw.shelter.canEstablish(p).ok));
  const base = (n) => ({ lat: 25.03, lon: 121.56, name: n, primary: true, size: 'medium' });
  const now = Date.now();
  const store = new Map([
    ['a'.repeat(32), { id: 'a'.repeat(32), name: '甲', bases: [base('甲家')], trips: [], updatedAt: now - 600000 }],
    ['b'.repeat(32), { id: 'b'.repeat(32), name: '乙', bases: [base('乙家')], trips: [], updatedAt: now - 500000 }],
  ]);
  let puts = 0;
  let fulls = 0;
  let sinces = 0;
  let bytes = 0;
  let lastN = 0;
  const provider = {
    worldPut: async () => { puts += 1; },
    worldDelete: async () => {},
    worldNearby: async () => { fulls += 1; const r = [...store.values()]; bytes += JSON.stringify(r).length; return r; },
    worldNearbySince: async (_a, _b, _c, _d, since) => {
      sinces += 1;
      const r = { ids: [...store.keys()], players: [...store.values()].filter((x) => x.updatedAt > since) };
      bytes += JSON.stringify(r).length;
      lastN = r.players.length;
      return r;
    },
  };
  const ws = new WS(gw, provider, { cfg: { auth: { id: 'acctW', token: 'tokW' } } });
  await ws.sync();
  assert(fulls === 1 && puts === 1 && ws.others.length === 2, '第一次同步：完整下載其他玩家、上傳自己的資料');
  const full = bytes;
  bytes = 0;
  await ws.sync();
  assert(puts === 1 && sinces === 1 && fulls === 1 && ws.others.length === 2 && lastN <= 1 && bytes < full, `自己的資料沒變動不重複上傳；其他玩家沒變動時只下載編號（重複下載 ${lastN} 位，${bytes} vs ${full}）`);
  // 乙更新、甲離開、丙加入
  store.get('b'.repeat(32)).name = '乙改名';
  store.get('b'.repeat(32)).updatedAt = Date.now();
  store.delete('a'.repeat(32));
  store.set('c'.repeat(32), { id: 'c'.repeat(32), name: '丙', bases: [base('丙家')], trips: [], updatedAt: Date.now() });
  await ws.sync();
  const names = ws.others.map((x) => x.name).sort().join(',');
  assert(names === '丙,乙改名', `只下載有變動的玩家：更新的讀到新資料、離開的移除、新加入的出現（${names}）`);
  // 自己的資料有變動才上傳；超過 5 分鐘一定上傳一次
  gw.state.player.name = 'WS2';
  await ws.sync();
  assert(puts === 2, '自己的資料有變動：上傳');
  ws.lastPutAt = Date.now() - HB - 1;
  await ws.sync();
  assert(puts === 3, '超過 5 分鐘沒上傳：上傳一次讓其他玩家知道還在');
  // 每小時完整下載一次
  ws.nearFullAt = Date.now() - WF - 1;
  await ws.sync();
  assert(fulls === 2, '超過 1 小時：完整下載一次');
  // 資料庫還沒有新函式：退回完整下載
  provider.worldNearbySince = async () => null;
  await ws.sync();
  await ws.sync();
  assert(ws.nearSinceOff && fulls >= 3, '資料庫還沒更新：自動退回完整下載');
  // 下載量依類別統計
  const { NET: N0, netCat: NC } = await import('../src/cloud/netStats.js');
  assert(NC('https://x.supabase.co/rest/v1/rpc/jdqs_world_nearby_since') === 'player' && NC('https://x/rest/v1/rpc/jdqs_obj_list_since') === 'shared'
    && NC('https://x/rest/v1/rpc/jdqs_save_get') === 'save' && NC('https://x/rest/v1/rpc/jdqs_chat_list') === 'chat' && NC('http://h/api/world/chat?after=1') === 'chat' && NC('http://h/api/world/nearby') === 'player' && NC('http://h/api/saves/abc') === 'save' && NC('https://x/other') === 'other' && N0.cat, '下載量依類別統計（玩家資料、共用資料、存檔、聊天、其他）');
}

// ---- v17.6：每週主題與本週目標 ----
{
  const { WEEK_THEMES: WT, WEEK_GOALS: WG, WEEK_GOAL_KEYS: WGK, WEEK_REWARD: WR } = await import('../src/config/weekly.js');
  const { weekIndex: WI, weekStart: WSt } = await import('../src/systems/weekTheme.js');
  const { WeeklySystem: WKS } = await import('../src/systems/WeeklySystem.js');
  const { RARITY_ORDER: RO } = await import('../src/config/equipment.js');
  // 週次：台灣時間週一 00:00 換週
  const mon = Date.UTC(2026, 11, 6, 16, 0); // 台灣 2026/12/7（一）00:00
  assert(WI(mon) === WI(mon - 1) + 1 && WSt(WI(mon)) === mon && WI(mon + 7 * 86400000 - 1) === WI(mon), '每週一 00:00（台灣時間）換週');
  // 主題輪替：8 週內每種各一次、不會連續兩週相同
  WKT.force = null;
  const ids = Array.from({ length: 16 }, (_, i) => WKT.at(mon + i * 7 * 86400000).id);
  assert(new Set(ids.slice(0, 8)).size === 8 && ids.every((x, i) => i === 0 || x !== ids[i - 1]), `主題 8 週內各出現一次、不會連續相同（${ids.slice(0, 8).join(',')}）`);
  assert(!WGK.includes('research') && !WGK.includes('upgrade') && WGK.length === 12 && WGK.includes('mapEvents') && WGK.includes('commissions'), '目標池 12 項（沒有完成研究、建築升級；有完成限時事件、NPC 委託）');
  // 效果和天候疊加
  WKT.force = 'siege';
  WXS.force = 'bloodMoon';
  assert(WXS.fx('variant') === 2 * WT.siege.fx.variant && WXS.fx('killReward') === 1.5 * 1.3, '主題效果和天候相乘（血月變種 ×2 × 屍潮週 ×1.5）');
  WXS.force = 'calm';
  WKT.force = 'hunt';
  assert(WXS.fx('bossTries') === 1 && WXS.fx('nightLevel') === 0, '加值類效果相加（獵王週屍王出擊 +1）');
  const gw = Game.newGame({ playerName: 'WK', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const b = gw.worldBoss.bossOfDay(Math.floor(Date.UTC(2026, 10, 18) / 86400000));
  assert(gw.worldBoss.maxTries(b) === 4, '獵王週：屍王每次降臨可出擊 4 次');
  WKT.force = 'none';
  assert(gw.worldBoss.maxTries(b) === 3 && WXS.fx('variant') === 1, '沒有主題時效果不變');
  // 本週 5 個目標：主題目標在第一個、所有玩家相同、不重複
  WKT.force = 'siege';
  const wk = gw.weekly;
  const gs = wk.goals();
  const gs2 = Game.newGame({ playerName: 'WK2', classId: 'warrior', lat: 25.03, lon: 121.56 }).weekly.goals();
  assert(gs.length === 5 && gs[0] === 'siegeKills' && new Set(gs).size === 5 && gs.join() === gs2.join(), `本週 5 個目標，主題目標在最前面，所有玩家相同（${gs.join(',')}）`);
  // 進度＝本週開始後增加的統計；探索與野外擊殺不含屍潮擊殺
  wk.ensure();
  const st = gw.state.stats;
  st.kills += 5000;
  st.siegeKills += 4000;
  assert(wk.progress('fieldKills').cur === 1000 && wk.progress('siegeKills').cur === 4000, '探索與野外擊殺＝全部擊殺 − 屍潮擊殺');
  assert(!wk.claim('siegeKills').ok, '還沒完成不能領取');
  st.siegeKills += WG.siegeKills.value;
  const c0 = gw.state.player.coins;
  const r1 = wk.claim('siegeKills');
  assert(r1.ok && gw.state.player.coins - c0 === WR.goal.themeCoins && !wk.claim('siegeKills').ok, `完成後領取（主題目標 💰${WR.goal.themeCoins}），不能重複領取`);
  assert(!wk.openChest().ok, '還沒全部完成不能開每週物資箱');
  gs.slice(1).forEach((id) => { const d = WG[id]; st[d.stat] = (st[d.stat] || 0) + d.value + (d.minus ? 0 : 0) + (id === 'fieldKills' ? 0 : 0); });
  if (gs.includes('fieldKills')) st.kills += 100000;
  gs.slice(1).forEach((id) => wk.claim(id));
  assert(wk.chestReady() && wk.claimableCount() === 1, '5 項都領取後可以開每週物資箱');
  const realAdd = gw.equipment.addItem.bind(gw.equipment);
  const got = [];
  gw.equipment.addItem = (it, ...a) => { got.push(it); return realAdd(it, ...a); };
  const rc = wk.openChest();
  gw.equipment.addItem = realAdd;
  assert(rc.ok && got.some((it) => RO.indexOf(it.rarity) >= RO.indexOf(WR.chest.floor)) && !wk.openChest().ok, '每週物資箱保底 1 件精良以上裝備，每週只能開一次');
  // 難度提高：從指定的週一 00:00（台灣時間）開始，當週維持原本數量
  {
    const { WEEK_HARDER_FROM: HF } = await import('../src/config/weekly.js');
    const t0 = Date.UTC(2026, 11, 27, 16, 0);
    assert(WSt(HF) === t0, '本週目標難度從 2026/12/28（一）00:00 開始提高');
    const gh = Game.newGame({ playerName: 'HARD', classId: 'warrior', lat: 25.03, lon: 121.56 }).weekly;
    gh.ensure(t0 - 1);
    const b0 = WGK.every((id) => gh.progress(id).max === (WG[id].before ?? WG[id].value));
    gh.ensure(t0);
    assert(b0 && WGK.every((id) => gh.progress(id).max === WG[id].value) && gh.progress('siegeKills').max === 30000 && gh.goalName('explore').includes('800'), '生效前沿用原本數量，生效後改用新數量');
  }
  // 任務頁「全部領取」：主線、每日、本週、成就一次領完（不含物資箱）；倉庫已滿時保留有裝備的獎勵
  {
    const ga = Game.newGame({ playerName: 'ALL', classId: 'warrior', lat: 25.03, lon: 121.56 });
    ga.quests.ensureDaily();
    assert(!ga.quests.claimAll().ok || ga.quests.bulkCount() === 0, '沒有可領的獎勵時不會重複領取');
    ga.state.stats.bossKills = 10;
    ga.state.stats.kills += 1000;
    const cap = ga.equipment.storeCap;
    ga.equipment.storeCap = () => 0;
    const full = ga.quests.claimAll();
    assert(full.ok && full.kept >= 1 && !ga.state.quests.achievements.a_boss10 && ga.state.quests.achievements.a_boss1, '倉庫已滿時全部領取會保留有裝備的獎勵，其他照領');
    ga.equipment.storeCap = cap;
    const rest = ga.quests.claimAll();
    assert(rest.ok && ga.state.quests.achievements.a_boss10 && ga.state.quests.achievements.a_legend && ga.quests.bulkCount() === 0, '全部領取後沒有剩下可領的獎勵（領到傳奇裝備而達成的成就也一併領取）');
  }
  // 換週：重置
  wk.ensure(Date.now() + 7 * 86400000);
  assert(wk.st.claimed.length === 0 && !wk.st.chest && wk.progress('siegeKills').cur === 0, '換週後目標、物資箱與進度重置');
  // 存檔遷移
  const { SaveManager: SM } = await import('../src/core/SaveManager.js');
  const old = JSON.parse(JSON.stringify(gw.state));
  old.version = 41;
  delete old.weekly;
  delete old.stats.airdrops;
  const mg = SM.migrate(old);
  assert(mg.weekly && mg.stats.airdrops === 0 && mg.stats.dgBossWins >= 0, `舊存檔加上本週目標與新的統計項目（${JSON.stringify(mg.weekly)} ${mg.stats.airdrops}）`);
  WKT.force = 'none';
  void WKS;
}

// ---- v17.7：地圖限時事件 ----
{
  const { MAP_EVENT: ME, NEST: NS, MAP_EVENT_GUARD: MG } = await import('../src/config/mapEvents.js');
  const { MemoryObjects: MO } = await import('../src/multiplayer/SharedWorld.js');
  const { MapEventSystem: MES } = await import('../src/systems/MapEventSystem.js');
  const mem = new MO();
  const mk = (name) => {
    const g = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    g.state.map.pois = fillPois([], 25.03, 121.56);
    g.shelter.establish(g.state.map.pois.find((p) => g.shelter.canEstablish(p).ok));
    for (let i = 0; i < 3; i += 1) { const c = g.survivors.makeCandidate(30); g.survivors.addSurvivor(c); c.status = 'idle'; }
    g.shared.backend = mem;
    g.mapEvents.guards = () => [];
    // 固定白天條件（夜晚的殭屍加成會讓測試結果依執行時段而不同）
    const ph0 = g.time.phase.bind(g.time);
    g.time.phase = (...x) => ({ ...ph0(...x), zombies: false });
    // 不被 NPC 據點的駐守人員攔截（據點位置隨機，路線偶爾會經過）
    g.territory.noticed = () => false;
    return g;
  };
  const ga = mk('MA');
  const gb = mk('MB');
  const ids = (g) => g.state.survivors.slice(0, 4).map((x) => x.id);
  const heal = (g) => g.state.survivors.forEach((x) => { x.status = 'idle'; x.severe = false; x.hp = null; });
  const s0 = MES.slotOf(Date.now()) + 5;
  // 排程：每輪 2～4 個、種類不重複、45 分鐘、所有玩家相同
  let okSlots = true;
  const found = {};
  for (let k = 0; k < 60; k += 1) {
    const l = ga.mapEvents.slotEvents(s0 + k);
    if (l.length < ME.count[0] || l.length > ME.count[1] || new Set(l.map((e) => e.type)).size !== l.length || l.some((e) => e.end - e.start !== ME.lastMs || e.start < (s0 + k) * ME.slotMs || e.end > (s0 + k + 1) * ME.slotMs || !ME.zones[e.zone])) okSlots = false;
    l.forEach((e) => { found[e.type] = found[e.type] || e; });
  }
  assert(okSlots && Object.keys(found).length === 5, '每 2 小時 2～4 個事件、種類不重複、45 分鐘、在警戒區到致死區');
  assert(JSON.stringify(gb.mapEvents.slotEvents(s0 + 3)) === JSON.stringify(ga.mapEvents.slotEvents(s0 + 3)), '所有玩家看到的事件相同');
  // 求救訊號：先到先得
  const sos = found.sos;
  const t1 = sos.start + 60000;
  const ra = ga.mapEvents.start(sos.id, ids(ga), {}, t1);
  const rb = gb.mapEvents.start(sos.id, ids(gb), {}, t1 + 1000);
  ga.exploration.update(ra.exp.startAt + ra.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  await gb.shared.poll();
  gb.exploration.update(rb.exp.startAt + rb.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  assert(ra.exp.mev.ok && !rb.exp.mev.ok && rb.exp.mev.events.some((x) => x.includes('搶先')), '求救訊號先到先得：第一個打贏的玩家拿到，後到的撲空');
  const n0 = ga.state.survivors.length;
  ga.exploration.update(ra.exp.endAt + 1, { silent: true });
  assert(ga.state.survivors.length === n0 + 1 || ga.state.reports[0].events.some((x) => x.includes('人數已滿')), '救出的倖存者加入（人數已滿改給物資）');
  gb.exploration.update(rb.exp.endAt + 1, { silent: true });
  // 流浪商隊：出發扣款、召回退款、抵達取貨、每人一次
  heal(ga);
  const cv = found.caravan;
  const offers = ga.mapEvents.offers(cv);
  ga.state.player.coins = 100000;
  const rc = ga.mapEvents.start(cv.id, ids(ga), { buy: [offers[0].id] }, cv.start + 60000);
  assert(rc.ok && ga.state.player.coins === 100000 - offers[0].price && !ga.mapEvents.start(cv.id, ids(ga), { buy: [offers[1].id] }, cv.start + 60000).ok, '商隊：出發時扣款，每人只能交易一次');
  ga.exploration.update(rc.exp.startAt + rc.exp.travelMs + 1, { silent: true });
  ga.exploration.update(rc.exp.endAt + 1, { silent: true });
  assert(ga.state.reports[0].success && ga.state.reports[0].resources[offers[0].key] === offers[0].qty, '商隊：抵達後取貨，帶回避難所');
  heal(gb);
  gb.state.player.coins = 100000;
  const rc2 = gb.mapEvents.start(cv.id, ids(gb), { buy: [offers[1].id] }, cv.start + 60000);
  gb.exploration.recall(rc2.exp.id, cv.start + 61000);
  assert(gb.state.player.coins === 100000, '商隊：還沒抵達就召回，貨款全額退回');
  gb.exploration.update(rc2.exp.endAt + 1, { silent: true });
  // 變異巢穴：共同耐久、每人 2 次、打掉後依傷害分獎勵
  heal(ga); heal(gb);
  const ns = found.nest;
  // v19.2：巢穴維持到打掉為止（以這個巢穴為第一個）
  const pf0 = MES.persistFrom;
  MES.persistFrom = ns.slot * ME.slotMs;
  const realStatus = ga.mapEvents.status.bind(ga.mapEvents);
  await ga.shared.update(ME.kind, ns.id, () => ({ data: { hp: 3000, h: {} } }), { lat: null, lon: null });
  await gb.shared.poll();
  const na = ga.mapEvents.start(ns.id, ids(ga), {}, ns.start + 60000);
  assert(na.ok && ga.mapEvents.triesUsed(ns, ns.start + 60000) === 1, '巢穴：出擊一次');
  ga.exploration.update(na.exp.startAt + na.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  const recN = ga.mapEvents.record(ns);
  assert(MES.total(recN) > 0, `巢穴：傷害寫入共同耐久（${MES.total(recN)}）`);
  ga.exploration.update(na.exp.endAt + 1, { silent: true });
  void realStatus;
  // v19.2：沒打掉的巢穴一直存在：同時只有 1 個、超過 45 分鐘附近殭屍群增加、每 2 小時重新計算出擊次數
  // 避開之前（不會一直存在的舊制）巢穴在 500 公尺內的情況，否則附近殭屍群本來就會增加（依日期隨機，偶爾會碰到）
  const { haversine: hv } = await import('../src/utils/math.js');
  const nearOld = (e) => { for (let k = e.slot - 6; k < e.slot; k += 1) { if (ga.mapEvents.slotEvents(k).some((x) => x.type === 'nest' && hv(x.lat, x.lon, e.lat, e.lon) <= NS.burst.radiusM + 50)) return true; } return false; };
  const nextNest = (n) => { for (let k = 1; k < 40; k += 1) { const e = ga.mapEvents.slotEvents(n.slot + k).find((x) => x.type === 'nest'); if (e) return e; } return null; };
  // 巢穴輪替每週一重新起算：挑下一個巢穴也在同一週的
  const sameWeek = (n) => { const e = nextNest(n); return e && MES.weekSlot(e.start + ME.slotMs) === MES.weekSlot(n.start); };
  const ns2 = (() => { for (let k = 0; k < 200; k += 1) { const e = ga.mapEvents.slotEvents(s0 + 70 + k).find((x) => x.type === 'nest'); if (e && !nearOld(e) && sameWeek(e)) return e; } return null; })();
  MES.persistFrom = ns2.slot * ME.slotMs;
  const later = nextNest(ns2);
  const t2 = later.start + 60000;
  assert(ga.mapEvents.status(ns2, t2).state === 'active' && ga.mapEvents.status(later, t2).state === 'gone' && ga.mapEvents.list(t2).filter((x) => x.type === 'nest').length === 1, '巢穴沒打掉會一直存在，期間不會出現新的巢穴');
  assert(ga.mapEvents.burstMul(ns2.lat, ns2.lon, ns2.start + 60000) === 1 && ga.mapEvents.burstMul(ns2.lat, ns2.lon, ns2.end + 60000) === NS.burst.count && ga.mapEvents.burstMul(ns2.lat, ns2.lon, t2) === NS.burst.count, '巢穴存在超過 45 分鐘，附近殭屍群數量增加');
  ga.mapEvents.st.tries[ga.mapEvents.triesKey(ns2, t2)] = NS.tries;
  assert(!ga.mapEvents.canGo(ns2, t2).ok && ga.mapEvents.triesUsed(ns2, t2 + ME.slotMs) === 0, '巢穴出擊次數每 2 小時重新計算');
  await ga.shared.update(ME.kind, ns2.id, () => ({ data: { hp: 10, h: { x: ['x', 10, 1] }, k: t2 } }), { lat: null, lon: null });
  assert(ga.mapEvents.burstMul(ns2.lat, ns2.lon, t2 + 60000) === 1 && ga.mapEvents.status(later, t2 + 60000).state === 'gone', '巢穴打掉後附近恢復，下一個巢穴之後才會出現');
  MES.persistFrom = ns.slot * ME.slotMs;
  // 打掉的巢穴：結算
  if (MES.total(ga.mapEvents.record(ns)) >= 3000) {
    const out = ga.mapEvents.settleNests(ns.end + 10 * 60000);
    assert(out.length === 1 && out[0].events.some((x) => x.includes('第 1 名')), '打掉的巢穴依傷害分配獎勵（傷害最高另外得到稀有材料）');
  }
  // v19.4：傷害寫入失敗會重試；其他玩家打掉後，攻擊時間在打掉之前的傷害仍列入結算
  {
    const nq = (() => { for (let k = 0; k < 80; k += 1) { const e = ga.mapEvents.slotEvents(s0 + 200 + k).find((x) => x.type === 'nest'); if (e) return e; } return null; })();
    MES.persistFrom = nq.slot * ME.slotMs;
    heal(ga); heal(gb);
    await ga.shared.update(ME.kind, nq.id, () => ({ data: { hp: 5000, h: {} } }), { lat: null, lon: null });
    await gb.shared.poll();
    const upd = ga.shared.update.bind(ga.shared);
    ga.shared.update = async () => ({ ok: false, net: true, reason: '無法連線到伺服器，請稍後再試' });
    const tq = nq.start + 60000;
    const rq = ga.mapEvents.start(nq.id, ids(ga), {}, tq);
    ga.exploration.update(rq.exp.startAt + rq.exp.travelMs + 1, { silent: true });
    await new Promise((r) => setTimeout(r, 20));
    ga.shared.update = upd;
    assert(ga.mapEvents.st.nestQ.length === 1 && ga.mapEvents.st.nestHit[nq.id], '巢穴傷害寫入失敗時先記下來，稍後重試');
    const kAt = rq.exp.startAt + rq.exp.travelMs + 30 * 60000;
    await gb.shared.update(ME.kind, nq.id, (cur) => ({ data: { ...cur, h: { ...(cur?.h || {}), other: ['別人', 5000, 1] }, k: kAt } }), { lat: null, lon: null });
    await ga.shared.poll();
    ga.mapEvents.retryAt = 0;
    ga.mapEvents.retryNests(kAt + 60000);
    await new Promise((r) => setTimeout(r, 20));
    const rkq = ga.mapEvents.ranking(nq);
    const outq = ga.mapEvents.settleNests(kAt + 5 * 60000);
    assert(!ga.mapEvents.st.nestQ.length && rkq.some((x) => x.p === ga.mapEvents.me()) && outq.length === 1 && outq[0].poiName.includes('結算'), `其他玩家打掉巢穴後補發結算（排名 ${rkq.length} 人）`);
    ga.exploration.update(rq.exp.endAt + 1, { silent: true });
  }
  MES.persistFrom = pf0;
  // v19.23.1：正在打的巢穴不會因為時間經過被換成另一個；沒滿血不會顯示 100%
  {
    const gN = Game.newGame({ playerName: 'NST', classId: 'warrior', lat: 25.03, lon: 121.56 }); gN.genMap();
    const mN = gN.mapEvents; const recs = {}; mN.record = (e) => (e ? recs[e.id] || null : null);
    const { NEST: NS } = await import('../src/config/mapEvents.js');
    const HR = 3600000; const w0 = MES.weekSlot(pf0 + 14 * 24 * HR) * ME.slotMs;
    let cur = null; let swapped = 0; let kills = 0;
    for (let t = w0; t < w0 + 21 * 24 * HR; t += HR) {
      const a = mN.nestChain(t).alive;
      if (cur && a?.id !== cur.id && MES.weekSlot(t) === MES.weekSlot(t - HR)) swapped += 1;
      if (a) {
        const r = recs[a.id] || (recs[a.id] = { hp: NS.hp, h: { p: ['p', 0, 0] } });
        r.h.p[1] += NS.hp / 14;
        if (MES.total(r) >= r.hp) { r.k = t + 1; kills += 1; }
      }
      cur = a && !recs[a.id].k ? a : null;
    }
    assert(swapped === 0 && kills > 8, `巢穴打到一半不會被換掉（三週打掉 ${kills} 個、被換掉 ${swapped} 次）`);
    const wd = new Date(w0 + 8 * HR);
    assert(wd.getUTCDay() === 1 && wd.getUTCHours() === 0, '巢穴每週一凌晨 0 點（台灣時間）重新起算');
    assert(MES.pctText(1) === '100%' && MES.pctText(0.9997) === '99.9%' && MES.pctText(0.9867) === '98.7%' && MES.pctText(0.0001) === '0.1%', '巢穴受傷後不會顯示 100%');
  }
  // 屍群遷徙：攔截點、越晚越強（隊員拉到高等級，避免戰鬥勝負隨機造成偶發失敗）
  ga.state.survivors.slice(0, 4).forEach((x) => { x.level = Math.max(x.level || 1, 60); });
  heal(ga);
  const mg = found.migrate;
  const g0 = ga.mapEvents.guardDef(mg, mg.start).power;
  const g1 = ga.mapEvents.guardDef(mg, mg.end - 1).power;
  assert(g1 > g0 && Math.abs(g1 / g0 - MG.migrateGrow) < 0.1, `屍群遷徙越晚越強（${g0} → ${g1}）`);
  // v19.30：還沒抵達就召回，參加資格要退回，可以再派隊
  {
    const r0 = ga.mapEvents.start(mg.id, ids(ga), {}, mg.start + 10000);
    assert(r0.ok && ga.mapEvents.st.used.includes(mg.id), `屍群遷徙：出發（${r0.reason || ''}）`);
    assert(ga.exploration.recall(r0.exp.id, mg.start + 20000).ok && !ga.mapEvents.st.used.includes(mg.id) && !ga.mapEvents.usedUp(mg, mg.start + 20000), '屍群遷徙：還沒打就召回，不算參加過');
    ga.exploration.update(r0.exp.endAt + 1, { silent: true });
    heal(ga);
    ga.mapEvents.st.used.push('cvx');
    ga.mapEvents.refund({ mev: { id: 'cvx', type: 'caravan', paid: 0 } });
    assert(!ga.mapEvents.st.used.includes('cvx'), '流浪商隊：還沒抵達就召回，可以再派隊');
  }
  const rm = ga.mapEvents.start(mg.id, ids(ga), {}, mg.start + 60000);
  assert(rm.ok && /@/.test(rm.exp.poiId) && !ga.mapEvents.start(mg.id, ids(ga), {}, mg.start + 60000).ok, '屍群遷徙：自動算出攔截點，每人攔截一次');
  ga.exploration.update(rm.exp.startAt + rm.exp.travelMs + 1, { silent: true });
  ga.exploration.update(rm.exp.endAt + 1, { silent: true });
  assert(ga.state.reports[0].success, '攔截遷徙的屍群，帶回戰利品');
  // 墜機殘骸：先到先得、可能有設計圖
  heal(ga);
  const cr = found.crash;
  const rr = ga.mapEvents.start(cr.id, ids(ga), {}, cr.start + 60000);
  ga.exploration.update(rr.exp.startAt + rr.exp.travelMs + 1, { silent: true });
  await new Promise((r) => setTimeout(r, 20));
  ga.exploration.update(rr.exp.endAt + 1, { silent: true });
  assert(ga.state.reports[0].success && Object.keys(ga.state.reports[0].resources).length > 1, '搶到墜機殘骸的物資');
  assert(ga.state.stats.mapEvents >= 4, `完成限時事件計入本週目標統計（${ga.state.stats.mapEvents}）`);
}

// ---- v18：地圖改版（移除控制點、NPC 據點、空投、世界王、更新說明） ----
{
  const { MemoryObjects: MO18 } = await import('../src/multiplayer/SharedWorld.js');
  const { CpRefundSystem: CRS, OLD_CP: OCP18 } = await import('../src/systems/CpRefundSystem.js');
  const { NPC_BASE: NB18 } = await import('../src/config/npcs.js');
  const { AIRDROP_ZONE: ADZ18 } = await import('../src/config/airdrops.js');
  const { MAP_EVENT_GUARD: MEG18 } = await import('../src/config/mapEvents.js');
  const { WORLD_BOSS: WB18 } = await import('../src/config/eventModes.js');
  const { v18Body } = await import('../src/ui/V18Notice.js');
  const { SUPPLIES: SP18 } = await import('../src/config/supplies.js');
  const mk = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25, lon: 121 });
    gx.state.map.pois = fillPois([], 25, 121);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    return gx;
  };

  // 1. 存檔遷移：控制點隊伍回家、報告移除、免費重選、退還待確認、顯示更新說明
  const gm = mk('M18');
  const sv = gm.survivors.leader();
  sv.status = 'exploring';
  const old = JSON.parse(JSON.stringify(gm.state));
  old.version = 42;
  old.expeditions = [{ id: 'e1', kind: 'cpGuard', memberIds: [sv.id] }];
  old.reports = [{ id: 'r1', cp: true }, { id: 'r2', poiName: '控制點 #3' }, { id: 'r3', poiName: '超市' }];
  old.research.levels = { ...(old.research.levels || {}), d_cpguard: 2 };
  const oldStr = JSON.stringify(old);
  const mg = SaveManager.migrate(old);
  const msv = mg.survivors.find((x) => x.id === sv.id);
  assert(!mg.expeditions.length && msv.status === 'idle', 'v18 遷移：駐防控制點的隊伍回家');
  assert(mg.reports.length === 1 && mg.reports[0].id === 'r3', 'v18 遷移：控制點報告移除，其他報告保留');
  assert(!mg.research.levels.d_cpguard, 'v18 遷移：「據點駐防」研究移除');
  assert(!mg.freeRelocate && mg.v18Notice === true && mg.cpRefund?.pending === true && !mg.cpRefund.done, 'v18 遷移：標記建築退還、顯示更新說明');
  const noBase = SaveManager.migrate({ ...JSON.parse(oldStr), bases: [] });
  assert(!noBase.freeRelocate, 'v18 遷移：沒有據點的玩家不需要免費重選');

  // 2. 控制點建築退還：依等級全額退還、只退一次、共用資料移除自己的紀錄
  const recs = [{ id: 'cp1', data: { bld: { me: { b: { barricade: 3, machineGun: 1 } }, other: { b: { barricade: 5 } } } } }, { id: 'cp2', data: null }];
  const rf = CRS.refundOf(recs, 'me');
  const want = {};
  [CRS.buildCost('barricade', 3), CRS.buildCost('machineGun', 1)].forEach((c) => Object.entries(c).forEach(([k, v]) => { want[k] = (want[k] || 0) + v; }));
  assert(rf.list.length === 2 && JSON.stringify(rf.total) === JSON.stringify(want) && Object.keys(want).length > 0, `控制點建築退還：只算自己的建築（${CRS.text(rf.total)}）`);
  assert(!CRS.refundOf(recs, 'nobody').list.length, '沒有蓋建築的玩家不退還');
  const gr = mk('R18');
  const store = new MO18();
  gr.shared.backend = store;
  await gr.shared.update(OCP18.kind, 'cp2', () => ({ data: { bld: { local: { b: { watchPost: 2 } } } } }), { lat: null, lon: null });
  gr.state.cpRefund = { pending: true, done: false, got: null };
  const before = JSON.stringify(gr.state.resources);
  const got = await gr.cpRefund.run();
  assert(got && gr.state.cpRefund.done && !gr.state.cpRefund.pending && JSON.stringify(gr.state.resources) !== before, `上線後讀到控制點資料並退還資源（${CRS.text(got)}）`);
  await new Promise((r) => { setTimeout(r, 20); });
  await gr.shared.list(OCP18.kind, 5);
  assert(!gr.shared.get(OCP18.kind, 'cp2')?.bld?.local, '退還後共用資料移除自己的建築紀錄（其他裝置不會重複退還）');
  const again = JSON.stringify(gr.state.resources);
  await gr.cpRefund.run();
  assert(JSON.stringify(gr.state.resources) === again, '建築退還只做一次');

  // 3. NPC 據點：數量上限、離避難所與彼此的距離、封鎖範圍不能採集
  const gn = mk('N18');
  await npcFill(gn);
  const ns = gn.npcs.list.filter((n) => n.sid);
  const sh = gn.shelter.primary();
  assert(ns.length === NB18.max, `全地圖 ${NB18.max} 個 NPC 據點（${ns.length}）`);
  assert(ns.every((n) => haversine(n.lat, n.lon, sh.lat, sh.lon) >= NB18.minFromShelterM), `NPC 據點離避難所至少 ${NB18.minFromShelterM} 公尺`);
  assert(ns.every((a, i) => ns.every((b, j) => i === j || haversine(a.lat, a.lon, b.lat, b.lon) >= NB18.apartM)), `NPC 據點彼此相距至少 ${NB18.apartM} 公尺`);
  const n0 = ns[0];
  const inside = { id: 'v18in', type: 'residential', name: '封鎖內', lat: n0.lat + 0.0009, lon: n0.lon }; // 約 100 公尺
  // 封鎖外：離 n0 約 445 公尺，並挑一個也不在其他 NPC 據點封鎖範圍內的方向（地圖隨機，避免剛好落在別的據點旁）
  const outs = Array.from({ length: 16 }, (_, k) => {
    const t = (k / 16) * Math.PI * 2;
    return { id: 'v18out', type: 'residential', name: '封鎖外', lat: n0.lat + 0.004 * Math.cos(t), lon: n0.lon + (0.004 * Math.sin(t)) / Math.cos((n0.lat * Math.PI) / 180) };
  });
  const outside = outs.find((o) => gn.npcs.list.every((n) => haversine(n.lat, n.lon, o.lat, o.lon) > NB18.blockM + 100)) || outs[0];
  const ce = gn.exploration.canExplore(inside);
  const co = gn.exploration.canExplore(outside);
  assert(!ce.ok && /封鎖範圍/.test(ce.reason) && co.ok, `NPC 據點 ${NB18.blockM} 公尺內的建築不能採集（${ce.reason}${co.ok ? '' : `；封鎖外：${co.reason}`}）`);
  assert(gn.npcs.displayPower(n0) >= NB18.power * 0.98 && gn.npcs.displayPower(n0) <= NB18.power * 1.02, `NPC 據點守軍戰力約 ${NB18.power / 10000} 萬（${gn.npcs.displayPower(n0)}）`);
  {
    // v19.6：攻打時守軍實際強度 ×assaultMul，每人帶藥品（首領多 1 個）；顯示的建議戰力不含這兩項
    const raw = gn.npcs.garrison(n0, { assault: true, raw: true });
    const real = gn.npcs.garrison(n0, { assault: true });
    assert(NB18.assaultMul === 1.1 && Math.abs(real[0].maxHp / raw[0].maxHp - NB18.assaultMul) < 0.01, 'NPC 據點守軍實際強度 ×1.1');
    assert(real.slice(0, -1).every((e) => e.meds?.qty === NB18.guardMeds.qty) && real[real.length - 1].meds.qty === NB18.chiefMeds.qty, `NPC 據點守軍每人帶 ${NB18.guardMeds.qty} 個藥品（首領 ${NB18.chiefMeds.qty} 個）`);
    const low = Math.floor(real[0].maxHp * 0.3); // 低於 35%，木樁攻擊 1 打不死
    const foe = { ...real[0], hp: low };
    const r = gn.combat.simulate([], [foe], { allies: [{ id: 'dummy', name: '木樁', maxHp: 1e9, hp: 1e9, atk: 1, def: 0, atkSpeed: 0.01, crit: 0, critDmg: 1.5, dodge: 0 }], record: false, maxTime: 3, keepFoeHp: true });
    assert(r.foes?.[0]?.hp > low, 'NPC 據點守軍生命偏低時會用藥品');
  }

  // 4. 累積資源：最多 3 天；消滅時掠奪 50%
  const t0 = n0.bornAt;
  gn.npcs.refreshStock(n0, t0 + 86400000);
  const day1 = n0.coins;
  gn.npcs.refreshStock(n0, t0 + 10 * 86400000);
  const capped = n0.coins;
  assert(Math.abs(n0.accum - NB18.accumDays) < 1e-9 && Math.abs(capped - day1 * NB18.accumDays) <= NB18.accumDays, `NPC 資源最多累積 ${NB18.accumDays} 天（1 天 💰${day1} → 上限 💰${capped}）`);
  const lt = gn.npcs.lootOf(n0, t0 + 10 * 86400000);
  assert(lt.coins === Math.floor(capped * NB18.lootPct) && Object.entries(lt.mats).every(([k, v]) => v === Math.floor((n0.resources[k] || 0) * NB18.lootPct)), `消滅 NPC 據點掠奪累積資源的 ${NB18.lootPct * 100}%（💰${lt.coins}）`);

  // 5. 偵查等級：越高看得越多
  const iv = (lv) => { gn.state.research.levels = { s_recon: lv }; gn.research._cache = null; return gn.npcs.intelView(n0); };
  const v0 = iv(0);
  const v3 = iv(3);
  const v7 = iv(7);
  assert(v0.accum == null && !v0.garrison && !v0.power, '沒有偵查時看不到 NPC 累積天數、守軍與戰力');
  assert(v3.accum != null && v3.garrison?.length === NB18.guards + 1 && !v3.resources, `偵查 3 級可看到累積天數與守軍（${NB18.guards} 名＋首領）`);
  assert(v7.resources && v7.power > 0, '偵查 7 級可看到確切資源與戰力');
  gn.state.research.levels = {};
  gn.research._cache = null;

  // 6. 空投：守衛強度、獎勵倍率、額外低階物品
  const pw = ['safe', 'normal', 'alert', 'danger', 'lethal', 'abyss'].map((z) => ADZ18[z].power / 10000);
  const rw = ['safe', 'normal', 'alert', 'danger', 'lethal', 'abyss'].map((z) => ADZ18[z].reward);
  assert(pw.join() === '10,15,25,35,45,60' && rw.join() === '1.6,1.6,1.7,1.7,1.8,1.8', `空投建議戰力（${pw.join('／')} 萬）與獎勵倍率（${rw.join('／')}）`);
  const ad = gn.airdrop;
  const s0 = Math.floor(Date.now() / 1e6);
  const drops = [];
  for (let k = 0; k < 60 && drops.length < 200; k += 1) drops.push(...ad.slotDrops(s0 + k));
  const abyss = drops.filter((d) => d.zone === 'abyss');
  const lowOk = abyss.length > 0 && abyss.every((d) => Object.keys(d.mats).some((k) => SP18[k].tier <= 3));
  assert(lowOk, `深淵區空投也有額外的低階物品（${abyss.length} 箱）`);
  const coinsOk = drops.every((d) => { const Z = ADZ18[d.zone]; return d.coins >= Math.round(Z.coins[0] * Z.reward) && d.coins <= Math.round(Z.coins[1] * Z.reward); });
  assert(drops.length > 0 && coinsOk, '空投金錢依獎勵倍率提高');

  // 7. 限時事件守衛強度不變（守衛倍率 × k 與改版前相同）
  const OLD = { sos: { alert: 68.69, danger: 68.79, lethal: 69.92 }, crash: { alert: 121.4, danger: 114.45, lethal: 121.67 } };
  const evOk = Object.entries(OLD).every(([t, zs]) => Object.entries(zs).every(([z, v]) => Math.abs(ADZ18[z].guard.mul * MEG18[t][z].k / v - 1) < 0.01));
  assert(evOk, '求救訊號、墜機殘骸的守衛強度與改版前相同');

  // 8. 世界王：血量 1,800 萬、下限 500 萬；改版前的紀錄（較低血量）升級到新的初始血量
  assert(WB18.hp0 === 18000000 && WB18.hpMin === 5000000 && WB18.ver === 18, '世界王初始血量 1,800 萬、最低 500 萬');
  const gw = mk('W18');
  const wb = gw.worldBoss;
  const b = wb.active(Date.UTC(2026, 10, 18, 12, 30));
  const bn = wb.next(b.start + 1);
  const put = (x, data) => gw.shared.cache.set(`${WB18.kind}:${x.id}`, { kind: WB18.kind, id: x.id, data });
  put(b, { hp: 6000000, k: b.start + 3600000, h: {} });
  const hpOld = wb.maxHp(bn);
  put(b, { hp: 6000000, k: b.start + 3600000, h: {}, v: WB18.ver });
  const hpNew = wb.maxHp(bn);
  assert(hpOld === WB18.hp0 && hpNew === Math.round(6000000 * WB18.adjust.fast / 10000) * 10000, `改版前的世界王紀錄：下一隻從 1,800 萬開始（${hpOld}）；改版後照常依結果調整（${hpNew}）`);
  put(b, { hp: 3000000, h: { a: ['x', 1000] }, v: WB18.ver });
  assert(wb.maxHp(bn) === WB18.hpMin, '世界王血量最低 500 萬');

  // 9. 更新說明：所在區域、免費重選、退還狀態
  const ZN18 = await import('../src/config/zones.js');
  const gv = Game.newGame({ playerName: 'V18', classId: 'warrior', lat: 25, lon: 121 });
  gv.state.map.pois = fillPois([], 25, 121);
  gv.shelter.establish(gv.state.map.pois.find((p) => ZN18.inPlayerSafe(p.lat, p.lon) && gv.shelter.canEstablish(p).ok));
  (await import('../src/systems/freeMove.js')).grantFreeMove(gv.state);
  gv.state.cpRefund = { pending: true, done: false, got: null };
  const body = v18Body(gv);
  assert(/v18Go/.test(body) && /免費重選/.test(body) && /正在確認控制點/.test(body) && /屍潮強度和改版前相同/.test(body), '更新說明：顯示安全區屍潮不變、免費重選按鈕、退還確認中');
  gv.state.freeRelocate = false;
  gv.state.cpRefund = { pending: false, done: true, got: { wood: 120 } };
  const body2 = v18Body(gv);
  assert(!/v18Go/.test(body2) && /全額退還/.test(body2) && /120/.test(body2), '更新說明：用過免費重選後不再顯示按鈕，列出退還的資源');
  const dz = gv.state.map.pois.find((p) => ZN18.zoneAt(p.lat, p.lon).id === 'danger');
  Object.assign(gv.shelter.primary(), { lat: dz.lat, lon: dz.lon });
  const zd = ZN18.zoneAt(dz.lat, dz.lon);
  assert(new RegExp(`安全區的 ${(zd.siegeMul / ZN18.ZONES[0].siegeMul).toFixed(1)} 倍、殭屍等級 \\+${zd.siegeLevel}`).test(v18Body(gv)), '更新說明：避難所在危險區時顯示屍潮倍率與殭屍等級');
}

// ---- v18.1：NPC 委託與全服共同目標 ----
{
  const C18 = await import('../src/config/commissions.js');
  const { MemoryObjects: MO181 } = await import('../src/multiplayer/SharedWorld.js');
  const { GoalSystem: GLS } = await import('../src/systems/GoalSystem.js');
  const { CommissionSystem: CMS } = await import('../src/systems/CommissionSystem.js');
  const { amountOf: amountOfC } = await import('../src/systems/costUtils.js');
  const { weekIndex: wkIdx, weekStart: wkStart } = await import('../src/systems/weekTheme.js');
  const { WeeklySystem: WKS } = await import('../src/systems/WeeklySystem.js');
  const { WEEK_GOALS: WG } = await import('../src/config/weekly.js');
  const ZC = await import('../src/config/zones.js');
  const { AIRDROP_ZONE: ADZ18c, AIRDROP_GUARD_MIX: AGM18 } = await import('../src/config/airdrops.js');
  const mem = new MO181();
  const mk = (name) => {
    const g = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    g.state.map.pois = fillPois([], 25.03, 121.56);
    g.shelter.establish(g.state.map.pois.find((p) => ZC.inPlayerSafe(p.lat, p.lon) && g.shelter.canEstablish(p).ok));
    for (let i = 0; i < 3; i += 1) { const c = g.survivors.makeCandidate(30); g.survivors.addSurvivor(c); c.status = 'idle'; }
    g.shared.backend = mem;
    g.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    return g;
  };
  const ga = mk('CA');
  const cm = ga.commissions;
  const now = Date.now();
  cm.ensure(now);
  const offers = cm.list();
  assert(offers.length === C18.CM.daily && new Set(offers.map((c) => c.fac)).size === 3, `每天 ${C18.CM.daily} 個委託，3 個聚落各 1 個`);
  assert(offers.every((c) => c.star <= 2 && C18.CM_TYPES[c.type] && c.reward.coins > 0), '聲望 1 級沒有 ★3 委託');
  assert(!cm.ensure(now) && cm.list().length === offers.length, '同一天不會重複刷新');
  // 酬勞：金錢 ★1 800、★2 1,400、★3 2,000（鐵輪商隊 +20%）；聲望倍率
  assert(C18.CM_STAR[1].coins === 800 && C18.CM_STAR[2].coins === 1400 && C18.CM_STAR[3].coins === 2000, '委託金錢酬勞：★1 800、★2 1,400、★3 2,000');
  const r1 = cm.makeReward('militia', 2);
  const rt = cm.makeReward('trade', 2);
  assert(r1.coins === 1400 && rt.coins === 1680 && Object.keys(r1.mats).some((k) => SUPPLIES_ALL[k].cat === 'ammo'), `灰狼民兵附贈彈藥、鐵輪商隊金錢 +20%（${r1.coins}／${rt.coins}）`);
  const val = (m) => Object.entries(m).reduce((s, [k, v]) => s + (['part', 'fabric'].includes(SUPPLIES_ALL[k].cat) ? v * C18.TIER_VALUE[SUPPLIES_ALL[k].tier] : 0), 0);
  let vs = 0; for (let i = 0; i < 40; i += 1) vs += val(cm.makeReward('trade', 3).mats);
  assert(Math.abs(vs / 40 / C18.CM_STAR[3].value - 1) < 0.15, `★3 酬勞材料價值約 ${C18.CM_STAR[3].value}（${Math.round(vs / 40)}）`);
  // v18.3：聲望門檻 150／450／1,000／1,800
  const lvAt = (v) => { ga.state.cm.rep.trade = v; return cm.repLevel('trade'); };
  assert([149, 150, 449, 450, 999, 1000, 1799].map(lvAt).join() === '1,2,2,3,3,4,4', 'v18.3：聲望門檻 Lv2 150、Lv3 450、Lv4 1,000、Lv5 1,800');
  ga.state.cm.rep.trade = 1800;
  assert(cm.repLevel('trade') === 5 && cm.repMul('trade') === 1.2 && cm.repLevel('med') === 1, '聲望 1,800 以上 Lv5、酬勞 ×1.2');
  let has3 = false; for (let i = 0; i < 30; i += 1) if (cm.make('trade').star === 3) has3 = true;
  assert(has3, '聲望 3 級以上會出現 ★3 委託');
  ga.state.cm.rep.trade = 0;
  // 收集交付：交出材料立即完成並領取
  const col = cm.make('trade');
  col.type = 'collect';
  const ck = CMS.surplus(1);
  col.give = { [ck]: Math.floor(amountOfC(ga.state, ck)) + 10 };
  ga.state.cm.offers.push(col);
  assert(!cm.deliver(col.id).ok, '材料不足不能交付');
  ga.grant(col.give, true);
  const c0 = ga.state.player.coins;
  const dv = cm.deliver(col.id);
  assert(dv.ok && ga.state.player.coins === c0 + col.reward.coins && cm.repOf('trade') === col.reward.rep && ga.state.stats.commissions === 1, `交付材料完成委託：金錢 +${col.reward.coins}、聲望 +${col.reward.rep}`);
  // 接受上限、換一個
  const fresh = () => { const c = cm.make('militia'); c.type = 'hunt'; c.star = 2; c.hunt = { n: 1 }; ga.state.cm.offers.push(c); return c; };
  const h1 = fresh(); const h2 = fresh(); const h3 = fresh();
  assert(cm.accept(h1.id).ok && cm.accept(h2.id).ok && !cm.accept(h3.id).ok, `同時最多進行 ${C18.CM.active} 個委託`);
  const rr = cm.reroll(h3.id);
  assert(rr.ok && !cm.get(h3.id) && !cm.reroll(fresh().id).ok, '每天免費換 1 次');
  // 獵殺掠奪者：統計達到就完成
  ga.state.stats.npcHunts = (ga.state.stats.npcHunts || 0) + 1;
  cm.checkHunts();
  assert(h1.state === 'done' && h2.state === 'done', '攔截或擊退 NPC 勢力 1 次：獵殺掠奪者完成');
  cm.claim(h1.id); cm.claim(h2.id);
  // 偵察：探索指定區域的建築
  const sc = cm.make('med');
  const poi = ga.state.map.pois.find((p) => ZC.zoneAt(p.lat, p.lon).id === 'normal' && !ga.npcs.blockerOf(p));
  Object.assign(sc, { type: 'scout', scout: { zone: 'normal', poiType: poi.type, n: 2, done: 0 } });
  ga.state.cm.offers.push(sc);
  cm.accept(sc.id);
  cm.onExplore({ ...poi, type: poi.type === 'forest' ? 'shop' : 'forest' });
  cm.onExplore(poi);
  assert(sc.state === 'active' && cm.progress(sc).cur === 1, '偵察：只算指定區域的指定建築');
  cm.onExplore(poi);
  assert(sc.state === 'done', '偵察：次數達到就完成');
  cm.claim(sc.id);
  // 清剿：派隊、守衛強度、打贏完成
  const cl = cm.make('militia');
  const tgt = cm.pickTarget('danger');
  Object.assign(cl, { type: 'clear', star: 2, target: tgt });
  ga.state.cm.offers.push(cl);
  assert(!cm.start(cl.id, [ga.survivors.leader().id]).ok, '要先接受委託才能派隊');
  cm.accept(cl.id);
  const G = ADZ18c.danger.guard;
  const gs = cm.guards(cl);
  const kk = G.mul * C18.CM_STAR[2].k;
  const ref = ga.combat.createEnemy(AGM18[0], G.lv, false, { hp: kk, atk: kk });
  assert(gs.length === G.n && gs[0].maxHp === ref.maxHp && gs[0].atk === ref.atk, `清剿守衛＝同區空投守衛 × ${C18.CM_STAR[2].k}`);
  cm.guards = () => [];
  const team = ga.state.survivors.slice(0, 4).map((x) => x.id);
  const rs = cm.start(cl.id, team);
  assert(rs.ok && rs.exp.kind === 'cm' && !cm.start(cl.id, team).ok, `派隊前往清剿（${rs.reason || ''}）`);
  ga.exploration.update(rs.exp.startAt + rs.exp.travelMs + 1, { silent: true });
  assert(cl.state === 'done', '抵達打贏：清剿完成');
  ga.exploration.update(rs.exp.endAt + 1, { silent: true });
  assert(ga.state.reports.some((r) => r.poiName.includes('委託') && r.success), '清剿隊伍回家的報告');
  // 運送：出發交出貨物、召回退回
  ga.state.survivors.forEach((x) => { x.status = 'idle'; x.severe = false; x.hp = null; });
  const dl = cm.make('med');
  Object.assign(dl, { type: 'deliver', give: { bandage: 20 }, target: cm.pickTarget('normal') });
  ga.state.cm.offers.push(dl);
  cm.accept(dl.id);
  ga.state.supplies.bandage = 25;
  const allBand = () => (ga.state.supplies.bandage || 0) + ga.state.survivors.reduce((x, sv) => x + (sv.bag?.bandage || 0), 0);
  const b0 = allBand();
  const rd = cm.start(dl.id, team);
  const b1 = allBand();
  // 隊員出發時可能另外帶走剩下的藥品當隨身藥品，所以至少少了貨物的量
  assert(rd.ok && rd.exp.cm.goods.bandage === 20 && b0 - b1 >= 20, `運送：出發時交出貨物（${rd.reason || ''} ${b0}→${b1}）`);
  ga.exploration.recall(rd.exp.id, rd.exp.startAt + 1000);
  assert(allBand() - b1 >= 20 && dl.state === 'active', '運送：還沒送達就召回，貨物退回');
  // 全服共同目標：捐獻點數、每日上限、兩位玩家共同累積
  const gb = mk('CB');
  const key1 = CMS.surplus(1);
  const v1 = CMS.valueOf(key1);
  ga.grant({ [key1]: 2000 }, true);
  gb.grant({ [key1]: 2000 }, true);
  const n1 = Math.floor(100 / v1);
  const d1 = ga.goal.donate({ [key1]: n1 });
  assert(d1.ok && d1.pts === Math.floor(n1 * v1), `捐材料換算 💠 點數（${d1.pts}）`);
  assert(!ga.goal.donate({ [key1]: Math.ceil(400 / v1) }).ok, `每天最多捐 ${C18.GOAL.dailyCap} 點`);
  const plAll = ga.goal.donatePlan(1);
  const plHalf = ga.goal.donatePlan(0.5);
  ga.goal.toggleGive(key1);
  const plEx = ga.goal.donatePlan(1);
  ga.goal.giveAll(false);
  const plNone = ga.goal.donatePlan(1);
  ga.goal.toggleGive(key1);
  const saved = JSON.parse(JSON.stringify(ga.state.goal.give));
  const plOne = ga.goal.donatePlan(1);
  assert(plNone.pts === 0 && saved.length === 1 && saved[0] === key1 && Object.keys(plOne.mats).join() === key1, '無線電塔：全不選後只捐點選的材料，選擇存在存檔');
  ga.goal.giveAll(true);
  const have1 = Object.fromEntries(ga.goal.donatable().map((x) => [x.key, x.have]));
  assert(plAll.pts > 0 && plAll.pts <= ga.goal.dayLeft() && plHalf.pts <= ga.goal.dayLeft() / 2 && plHalf.pts < plAll.pts && !plEx.mats[key1] && Object.entries(plAll.mats).every(([k, n]) => n <= have1[k]), `無線電塔自動分配材料：不超過額度與庫存、可排除（全部 ${plAll.pts}、一半 ${plHalf.pts}）`);
  const d2 = gb.goal.donate({ [key1]: n1 });
  assert(d2.ok, `第二位玩家捐獻（${d2.reason || ''}）`);
  await gb.goal.queue;
  await ga.goal.queue;
  await new Promise((r) => { setTimeout(r, 30); });
  await ga.shared.poll();
  const st = ga.goal.status();
  assert(st.players === 2 && st.pts >= d1.pts * 2, `兩位玩家的捐獻累積在同一個目標（💠${st.pts}、${st.players} 人）`);
  // 完成委託也加點數
  const before = ga.goal.status().mine;
  await ga.goal.add(20);
  assert(ga.goal.status().mine === before + 20, '完成委託為全服目標加點數');
  // 下週生效的加成與貢獻獎勵
  const wNow = wkIdx(now);
  const gc = mk('CC');
  gc.shared.cache.set(`goal:w${wNow - 1}`, { kind: 'goal', id: `w${wNow - 1}`, data: { pts: 5000, h: { CC: ['CC', 600], x: ['X', 4400] } } });
  gc.state.goal = {};
  assert(gc.goal.buff('loot') === 1.05 && gc.goal.buff('speed') === 1.05 && gc.goal.buff('chest') === 1, '上週達到第 ② 階：本週探索物資、研究與建造速度 +5%');
  const t0r = gc.research.researchTime('s_recon', 1);
  gc.state.goal.last = { week: wNow - 1, pts: 0, mine: 600, rank: 2 };
  assert(gc.research.researchTime('s_recon', 1) > t0r, '研究速度加成生效（沒有加成時較慢）');
  gc.state.goal.last = null;
  gc.goal.last();
  const coinsB = gc.state.player.coins;
  const rw = gc.goal.claimReward();
  assert(rw.ok && gc.state.player.coins >= coinsB + C18.GOAL.topCoins && !gc.goal.claimReward().ok, '上週貢獻 200 點以上：領取貢獻獎勵（前 3 名另外 +💰1,000），只能領一次');
  // 本週目標：完成 NPC 委託（改版下一週才會被抽到）
  const goalsOk = Array.from({ length: 30 }, (_, i) => WKS.goalsOf(WG.commissions.from - 1 - i, null)).every((l) => !l.includes('commissions'));
  const appears = Array.from({ length: 30 }, (_, i) => WKS.goalsOf(WG.commissions.from + i, null)).some((l) => l.includes('commissions'));
  assert(goalsOk && appears, '本週目標「完成 NPC 委託」從改版下一週開始');
  // 存檔遷移
  const mg = SaveManager.migrate({ ...JSON.parse(JSON.stringify(ga.state)), version: 43, cm: undefined, goal: undefined });
  assert(Array.isArray(mg.cm.offers) && mg.goal && mg.version >= 44, '存檔 44：委託與全服目標欄位');
  const kept = SaveManager.migrate(JSON.parse(JSON.stringify(ga.state)));
  assert(kept.cm.rep.trade === ga.state.cm.rep.trade && kept.cm.offers.length === ga.state.cm.offers.length, '委託與聲望會存檔');
}

// ---- v18.4：廣播塔（無線電中心）、交易所（商隊貿易站）、地窖容量 ----
{
  const BC = await import('../src/config/broadcast.js');
  const FC = await import('../src/config/facilities.js');
  const ZC = await import('../src/config/zones.js');
  const { MemoryObjects: MO184 } = await import('../src/multiplayer/SharedWorld.js');
  const { CommissionSystem: CMS4 } = await import('../src/systems/CommissionSystem.js');
  const { amountOf: amountOf4 } = await import('../src/systems/costUtils.js');
  const { listingEnd: lEnd, LISTING_MS: LMS } = await import('../src/systems/MarketSystem.js');
  const { quoteOf } = await import('../src/ui/ExchangeDialog.js');
  const { SUPPLIES: SP4 } = await import('../src/config/supplies.js');
  const mem = new MO184();
  const mk = (name) => {
    const g = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    g.state.map.pois = fillPois([], 25.03, 121.56);
    g.shelter.establish(g.state.map.pois.find((p) => ZC.inPlayerSafe(p.lat, p.lon) && g.shelter.canEstablish(p).ok));
    g.shared.backend = mem;
    g.world = { others: [], myId: name, identity: () => ({ id: name, token: 't' }) };
    return g;
  };
  const g = mk('BC1');
  const sh = g.shelter.primary();
  const setBc = (lv) => { sh.facilities.broadcast.level = lv; };
  const setEx = (lv) => { sh.facilities.exchange.level = lv; };
  // 集結隊伍上限：等級 +1，最多 6 支
  assert([1, 4, 5, 9, 15].map((lv) => g.rally.maxTeams(lv)).join() === '2,5,6,6,6', 'v18.4：集結隊伍數 = 廣播塔等級 + 1，最多 6 支');
  // 委託：Lv3 每天 +1、Lv7 換委託 +1、Lv13 同時進行 +1
  const cm = g.commissions;
  const day0 = Date.now();
  setBc(2); cm.ensure(day0);
  assert(cm.list().length === 3 && cm.maxRerolls() === 1 && cm.maxActive() === 2, '廣播塔 Lv2：每天 3 個委託、換 1 次、同時 2 個');
  setBc(3); g.state.cm.day = null; g.state.cm.offers = []; cm.ensure(day0);
  assert(cm.list().length === 4 && cm.dailyCount() === 4, `廣播塔 Lv3：每天 4 個委託（${cm.list().length}）`);
  setBc(7);
  assert(cm.maxRerolls() === 2 && cm.maxActive() === 2, '廣播塔 Lv7：每天免費換委託 2 次');
  const ids = cm.list().filter((c) => c.state === 'open' && !c.special).map((c) => c.id);
  assert(cm.reroll(ids[0]).ok && cm.reroll(ids[1]).ok && !cm.reroll(ids[2]).ok, '廣播塔 Lv7：可以換 2 次，第 3 次不行');
  setBc(13);
  assert(cm.maxActive() === 3, '廣播塔 Lv13：同時進行 3 個委託');
  // Lv11：委託聲望 +15%
  setBc(11);
  const col = cm.make('trade');
  col.type = 'collect';
  col.star = 3;
  col.reward.rep = 35;
  const ck = CMS4.surplus(1);
  col.give = { [ck]: 5 };
  g.state.cm.offers.push(col);
  g.grant(col.give, true);
  const rep0 = cm.repOf('trade');
  assert(cm.deliver(col.id).ok && cm.repOf('trade') - rep0 === Math.round(35 * BC.BROADCAST.repMul), `廣播塔 Lv11：委託聲望 +15%（+${cm.repOf('trade') - rep0}）`);
  // Lv15：集結全隊攻擊、生命 ×1.1
  const team = [{ player: 'BC1', name: 'A', units: [{ i: 0, name: 'x', maxHp: 1000, hp: 1000, atk: 100, def: 5 }] }];
  const u0 = g.rally.fightUnits({ teams: team })[0];
  const u1 = g.rally.fightUnits({ teams: team, boost: 1 })[0];
  assert(u0.atk === 100 && u1.atk === 110 && u1.maxHp === 1100 && u1.hp === 1100, '廣播塔 Lv15：集結全隊攻擊、生命 +10%');
  // 設施說明
  setBc(1);
  assert(!/預警/.test(FC.FACILITIES.broadcast.effectText(8)) && /屍潮預警/.test(FC.FACILITIES.broadcast.effectText(9)) && /集結戰力/.test(FC.FACILITIES.broadcast.effectText(15)), '廣播塔效果文字依等級列出已開啟的項目');
  // Lv5：空投、限時事件提早 15 分鐘出現
  const AD = g.airdrop;
  let drop = null;
  for (let k = 0; k < 40 && !drop; k += 1) {
    const slot = Math.floor(Date.now() / 10800000) + k;
    drop = AD.slotDrops(slot).find((d) => Math.floor((d.announceAt - BC.BROADCAST.earlyMs + 60000) / 10800000) >= slot - 1) || null;
  }
  const tA = drop.announceAt - 5 * 60000;
  setBc(4);
  const seen4 = AD.list(tA).some((d) => d.id === drop.id);
  setBc(5);
  const seen5 = AD.list(tA).some((d) => d.id === drop.id);
  assert(drop && !seen4 && seen5 && !AD.list(drop.announceAt - BC.BROADCAST.earlyMs - 60000).some((d) => d.id === drop.id), '廣播塔 Lv5：空投落點提早 15 分鐘出現在地圖上');
  const MV = g.mapEvents;
  const ev = MV.slotEvents(Math.floor(Date.now() / 7200000) + 2).find((e) => e.type !== 'nest'); // 巢穴在前一個還沒打掉時不會出現
  const tE = ev.start - 5 * 60000;
  setBc(4);
  const up4 = MV.upcoming(tE).some((e) => e.id === ev.id);
  setBc(5);
  const up5 = MV.upcoming(tE).some((e) => e.id === ev.id);
  const goEarly = MV.canGo(ev, tE);
  assert(!up4 && up5 && !MV.upcoming(ev.start - 20 * 60000).some((e) => e.id === ev.id), '廣播塔 Lv5：限時事件提早 15 分鐘看到（20 分鐘前還看不到）');
  assert(!up4 && up5 && !goEarly.ok && goEarly.reason.includes('還沒開始'), `即將出現的事件還不能派隊（${goEarly.reason}）`);
  // Lv9：屍潮預警
  setHour(g, 10);
  const f = g.siege.of(sh.id).forecast();
  assert(f.waves === g.siege.of(sh.id).maxWaves() && f.level >= 2 && f.total >= f.waves * 2 && f.last >= f.first, `屍潮預警：${f.waves} 波、Lv${f.level}、每波 ${f.first}～${f.last} 隻`);
  const SP = (await import('../src/ui/panels/ShelterPanel.js')).ShelterPanel;
  const fakePanel = Object.create(SP.prototype);
  fakePanel.game = g;
  setBc(8);
  const noWarn = fakePanel.waveTile(sh, g.siege.of(sh.id));
  setBc(9);
  const warn = fakePanel.waveTile(sh, g.siege.of(sh.id));
  assert(!/波/.test(noWarn.value) && /^約 Lv/.test(noWarn.value) && warn.value === `${f.waves} 波` && warn.sub.includes(`${f.total} 隻`), '廣播塔 Lv9：避難所總覽顯示今晚屍潮預警');
  // 交易所：掛單期限、黑市回收價
  assert([1, 8, 15].map((lv) => BC.TRADE_POST.listDays(lv)).join() === '3,5,7', '交易所：掛單期限 3 天起，Lv8 5 天、Lv15 7 天');
  assert(lEnd({ at: 0 }) === LMS && lEnd({ at: 0, life: 99 * 86400000 }) === 7 * 86400000, '舊刊登沒有期限欄位：3 天；最長 7 天');
  setEx(0);
  const bb0 = g.blackMarket.buybackUnit('nail');
  setEx(10);
  assert(Math.abs(g.blackMarket.buybackUnit('nail') / bb0 - 1.1) < 1e-9, '交易所 Lv10：黑市回收價 +10%');
  // 商隊收購單
  setEx(1);
  g.state.caravan = {};
  const cv = g.caravan;
  const o1 = cv.orders(day0);
  assert(o1.length === 2 && o1.every((o) => [1, 2].includes(SP4[o.key].tier) && o.qty >= 5 && o.coins >= 10), `交易所 Lv1：每天 2 張 1～2 階收購單（${o1.map((o) => `${o.key}×${o.qty}→${o.coins}`).join('、')}）`);
  assert(new Set(o1.map((o) => o.key)).size === o1.length, '同一天的收購單材料不重複');
  const unit = (k, lv) => g.blackMarket.baseSupplyPrice(k) * g.blackMarket.buybackRate(k) * BC.TRADE_POST.priceMul(lv);
  assert(o1.every((o) => Math.abs(o.coins - o.qty * unit(o.key, 1)) <= 10) && Math.abs(BC.TRADE_POST.priceMul(1) - 8) < 1e-9 && Math.abs(BC.TRADE_POST.priceMul(15) - 12) < 1e-9, '收購價：黑市回收價 ×8（Lv1）～×12（Lv15）');
  assert(o1.every((o) => unit(o.key, 15) < g.blackMarket.supplyPrice(o.key)), '收購價低於黑市售價（不能套利）');
  // 升級：當天補上新增的張數
  setEx(9);
  assert(cv.orders(day0).length === 5 && cv.orders(day0).slice(2).every((o) => [2, 3].includes(SP4[o.key].tier)), '當天升級交易所：補上新增的收購單（Lv9 5 張）');
  // 賣出
  const o = cv.orders(day0)[0];
  const lack = cv.sell(o.id, day0);
  g.grant({ [o.key]: o.qty }, true);
  const c0 = g.state.player.coins;
  const a0 = amountOf4(g.state, o.key);
  const r = cv.sell(o.id, day0);
  assert(!lack.ok || a0 >= o.qty, '材料不足不能賣');
  assert(r.ok && g.state.player.coins === c0 + o.coins && amountOf4(g.state, o.key) === a0 - o.qty && !cv.sell(o.id, day0).ok && g.state.stats.caravanSold === 1, `賣給商隊：材料扣除、得到 💰${o.coins}，每張只能賣一次`);
  // 優先挑倉庫裡夠交、比較多的材料
  setEx(1);
  g.state.caravan = {};
  const rich = Object.keys(SP4).filter((k) => ['part', 'fabric'].includes(SP4[k].cat) && SP4[k].tier === 1 && CMS4.valueOf(k) > 0)[0];
  g.grant({ [rich]: 5000 }, true);
  const picks = new Set();
  for (let i = 0; i < 20; i += 1) { g.state.caravan = {}; picks.add(cv.orders(day0)[0].key); }
  assert(picks.has(rich), '收購單會挑倉庫裡比較多的材料');
  // 隔天刷新
  const next = cv.orders(day0 + 86400000);
  assert(next.every((x) => !x.done) && next.length === 2 && g.state.caravan.day !== undefined, '每天 00:00 刷新收購單');
  // 市場行情
  const q0 = quoteOf(g, 'nail');
  assert(q0.sell === null && q0.buy === null && q0.sellN === 0, '沒有刊登時行情是空的');
  // 地窖容量：食物等 ×20、金錢 ×100、零件布料 ×30
  assert(FC.cellarCap(5) === 13500 && FC.cellarCoins(5) === 50000 && FC.cellarMatCap(5) === 840, `地窖 Lv5：食物等 13,500、金錢 50,000、零件布料每種 840（${FC.cellarCap(5)}／${FC.cellarCoins(5)}／${FC.cellarMatCap(5)}）`);
  // 存檔遷移
  const mg = SaveManager.migrate({ ...JSON.parse(JSON.stringify(g.state)), version: 44, caravan: undefined });
  assert(mg.caravan && Array.isArray(mg.caravan.orders) && mg.version >= 45, '存檔 45：商隊收購單欄位');
}

// ---- v18.5：限時事件獎勵提高（以同區空投為基準） ----
{
  const { MAP_EVENT_REWARD: MR, MAP_EVENT_GUARD: MGd, MAP_EVENT: MEv } = await import('../src/config/mapEvents.js');
  const { AIRDROP_ZONE: AZ } = await import('../src/config/airdrops.js');
  for (const z of Object.keys(MEv.zones)) {
    const R = AZ[z].reward;
    assert(MR.crashBoxes / R >= 1.05 && MR.crashBoxes / R <= 1.25, `墜機殘骸（${z}）約同區空投 115%`);
    assert(MR.migrateBoxes / R >= 0.45 && (MR.migrateBoxes * MGd.migrateGrow) / R <= 0.85, `屍群遷徙（${z}）每人約空投 53～79%`);
    assert(MR.nestBoxes / R >= 1.05 && MR.sosBoxes / R >= 0.5 && MR.sosBoxes / R <= 0.7, `巢穴合計超過一箱空投、求救訊號滿員約 60%（${z}）`);
  }
  assert(MR.crashBp === 0.6, '墜機殘骸設計圖機率 60%');
  // 實際發放：墜機殘骸的物資金錢約為同區空投主材料的 1.1 倍以上
  const gm = Game.newGame({ playerName: 'V185', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const crashLoot = gm.mapEvents.boxLoot('danger', MR.crashBoxes, 'v185');
  assert(crashLoot.coins >= Math.round(((AZ.danger.coins[0] + AZ.danger.coins[1]) / 2) * AZ.danger.reward * 1.1), '墜機殘骸的金錢比同區空投多');
}

// ---- v18.6：寵物系統 ----
{
  const PC = await import('../src/config/pets.js');
  const { MemoryObjects: MOp } = await import('../src/multiplayer/SharedWorld.js');
  // 設定：稀有度機率每區合計 100%；史詩 ÷2、傳奇 ÷4（相對原規劃）；收養費 ×100
  const orig = { safe: [0.5, 0], normal: [1, 0], alert: [2.7, 0.3], danger: [6, 1], lethal: [9, 2], abyss: [12, 4] };
  assert(Object.entries(PC.PET_ODDS).every(([z, o]) => Math.abs(Object.values(o).reduce((a, b) => a + b, 0) - 100) < 1e-9 && Math.abs(o.epic - orig[z][0] / 2) < 1e-9 && Math.abs(o.legendary - orig[z][1] / 4) < 1e-9), '寵物稀有度機率：每區合計 100%，史詩 ÷2、傳奇 ÷4');
  assert(['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'].map((r) => PC.PET_RARITY[r].fee).join() === '1500,2500,4000,6000,10000,15000', '收養費依稀有度 🥫1500～15000');
  assert(PC.PET_ENCOUNTER.safe === 0.02 && PC.PET_ENCOUNTER.abyss === 0.05 && PC.PET.cap(1) === 2 && PC.PET.cap(3) === 4 && PC.PET.cap(0) === 0, '遇到機率 2～5%、寵物屋 Lv1 養 2 隻每級 +1');
  const mkG = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    gx.state.map.pois = fillPois([], 25.03, 121.56);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    return gx;
  };
  const gp = mkG('PET1');
  const P = gp.pets;
  // 能力：傳奇軍犬 Lv30 攻擊、生命各 +15%，Lv1 為 40%
  const dog = { id: 'd1', species: 'dog', rarity: 'legendary', name: '阿黃', level: 30, xp: 0, owner: null };
  const s30 = P.stats(dog);
  const s1 = P.stats({ ...dog, level: 1 });
  assert(Math.abs(s30.atkPct - 0.15) < 1e-9 && Math.abs(s30.hpPct - 0.15) < 1e-9 && Math.abs(s1.atkPct - 0.06) < 1e-9, '傳奇軍犬滿級攻擊、生命 +15%，Lv1 為 40%');
  assert(Math.abs(P.stats({ ...dog, rarity: 'poor' }).atkPct - 0.03) < 1e-9 && Math.abs(P.stats({ species: 'cat', rarity: 'legendary', level: 30 }).lootBonus - 0.08) < 1e-9, '劣質戰鬥寵物 +3%、傳奇貓物資 +8%');
  assert(P.skills({ ...dog, rarity: 'common' }).length === 0 && P.skills({ ...dog, rarity: 'uncommon' }).length === 1 && P.skills(dog).length === 2, '技能：優良以上 1 個、罕見以上 2 個');
  // 收養：沒有寵物屋、食物不足、容量
  P.addStray({ id: 's1', species: 'dog', rarity: 'legendary', name: '阿黃' }, '測試');
  assert(!P.adopt('s1').ok, '沒有寵物屋不能收養');
  gp.shelter.primary().facilities.petHouse.level = 1;
  gp.state.resources.food = 100;
  assert(/食物不足/.test(P.adopt('s1').reason || ''), '食物不足不能收養');
  gp.state.resources.food = 50000;
  const ad = P.adopt('s1');
  assert(ad.ok && gp.state.resources.food === 35000 && P.list.length === 1 && !P.strays().length, '收養傳奇寵物花 🥫15000');
  P.addStray({ id: 's2', species: 'horse', rarity: 'rare', name: '追風' });
  P.addStray({ id: 's3', species: 'wolf', rarity: 'poor', name: '小黑' });
  assert(P.adopt('s2').ok && !P.adopt('s3').ok && P.list.length === 2, '寵物屋 Lv1 只能養 2 隻');
  // 待收養 24 小時後自己離開
  assert(P.strays(Date.now() + PC.PET.strayMs + 1000).length === 0, '待收養的流浪動物 24 小時後離開');
  // 指派：戰力、運載量、技能效果
  const sv = gp.survivors.leader();
  sv.status = 'idle';
  const pw0 = gp.survivors.stats(sv);
  const petDog = P.list.find((x) => x.species === 'dog');
  petDog.level = 30;
  petDog.apt = { atkPct: 'B', hpPct: 'B' }; // v19.7：素質固定 B，量測原本的數值
  assert(P.assign(petDog.id, sv.id).ok && P.of(sv) === petDog, '指派寵物給倖存者');
  const pw1 = gp.survivors.stats(sv);
  assert(Math.abs(pw1.power / pw0.power - 1.15) < 0.02, `傳奇軍犬讓戰力約 +15%（${((pw1.power / pw0.power - 1) * 100).toFixed(1)}%）`);
  assert(gp.survivors.skillEffects(sv).teamDef > 0.049 && gp.survivors.skillEffects(sv).teamHp > 0.049, '寵物技能加進主人的技能效果');
  const c0 = gp.vehicles.memberCarry(sv);
  const horse = P.list.find((x) => x.species === 'horse');
  assert(P.assign(horse.id, sv.id).ok && !petDog.owner && gp.vehicles.memberCarry(sv) > c0, '換成馬：原本的寵物回寵物屋、運載量增加');
  // 食物：每隻每小時 1
  const up0 = gp.resources.rates().upkeep.food;
  const saved = gp.state.pets.list;
  gp.state.pets.list = [];
  const up1 = gp.resources.rates().upkeep.food;
  gp.state.pets.list = saved;
  assert(Math.abs(up0 - up1 - 2) < 1e-6, '兩隻寵物每小時多吃 🥫2');
  // 升級：主人得到經驗，寵物也得到
  const lv0 = horse.level;
  gp.survivors.gainXp(sv, 50000);
  assert(horse.level > lv0, '主人得到經驗，寵物也會升級');
  // 主人離開，寵物回寵物屋；放生退回 2 成
  assert(!P.release(horse.id).ok, '跟著主人的寵物要先收回才能放生');
  P.ownerGone(sv.id);
  const f0 = gp.state.resources.food;
  assert(!horse.owner && P.release(horse.id).ok && gp.state.resources.food === f0 + 1200, '放生精良寵物退回 🥫1200');
  // 遇到機率與稀有度分布
  let hit = 0;
  for (let i = 0; i < 4000; i += 1) if (P.rollExplore({ name: 'x' }, 'danger', null)) hit += 1;
  gp.state.pets.strays = [];
  assert(hit > 100 && hit < 230, `危險區每次探索約 4% 遇到流浪動物（${hit}/4000）`);
  const cnt = {};
  for (let i = 0; i < 40000; i += 1) { const r = P.roll('abyss').rarity; cnt[r] = (cnt[r] || 0) + 1; }
  assert(Math.abs(cnt.legendary / 40000 - 0.01) < 0.004 && Math.abs(cnt.common / 40000 - 0.31) < 0.015 && !Object.keys(P.roll('safe')).includes('zone'), `深淵區傳奇約 1%（${cnt.legendary}）`);
  assert(P.rollBonus('event', 'lethal', 'x', () => true).rarity && P.strays().length === 1, '限時事件完成時有機率遇到流浪動物');
  // 戰鬥：熊「威嚇」降低敵人攻擊
  const bear = { id: 'b1', species: 'bear', rarity: 'legendary', name: '大石', level: 30, xp: 0, owner: sv.id };
  gp.state.pets.list.push(bear);
  const foe = gp.combat.createEnemy('infected', 10, false);
  const atk0 = foe.atk;
  const res = gp.combat.simulate([sv], [foe], { title: 't' });
  assert(res && gp.survivors.skillEffects(sv).enemyAtkDown > 0.059 && atk0 > 0, '熊的威嚇效果加進主人的技能效果');
  // 交易所：刊登、購買、下架
  const mem = new MOp();
  const ga = mkG('PETA');
  const gb = mkG('PETB');
  [ga, gb].forEach((g, i) => { g.shared.backend = mem; g.world = { myId: `pet_${i}` }; g.market.level = () => 3; g.shelter.primary().facilities.petHouse.level = 2; });
  ga.pets.st.list.push({ id: 'w1', species: 'wolf', rarity: 'epic', name: '疾風', level: 12, xp: 5, owner: null }, { id: 'w2', species: 'cat', rarity: 'rare', name: '咪咪', level: 3, xp: 0, owner: 'x' });
  assert(!(await ga.market.post({ side: 'sell', petId: 'w2', price: 100 })).ok, '跟著主人的寵物不能刊登');
  const post = await ga.market.post({ side: 'sell', petId: 'w1', price: 8000 });
  assert(post.ok && !ga.pets.get('w1'), '刊登寵物：從寵物屋移到市場');
  await gb.shared.list('mk', 20);
  gb.state.player.coins = 10000;
  const PL = gb.market.listings().find((d) => d.pet);
  const pb = PL && await gb.market.buy(PL.id, 1);
  assert(pb?.ok && gb.pets.list.some((x) => x.species === 'wolf' && x.level === 12 && x.rarity === 'epic' && !x.owner) && gb.state.player.coins === 2000, '買到寵物：保留等級與稀有度，住進寵物屋');
  await ga.shared.list('mk', 20);
  const cA = ga.state.player.coins;
  await ga.market.settle();
  assert(ga.state.player.coins === cA + 8000, '賣出寵物後收到貨款');
  ga.pets.st.list.push({ id: 'w3', species: 'bear', rarity: 'common', name: '饅頭', level: 1, xp: 0, owner: null });
  const p3 = await ga.market.post({ side: 'sell', petId: 'w3', price: 10 });
  assert(p3.ok && (await ga.market.cancel(p3.id)).ok && ga.pets.get('w3'), '寵物刊登下架後回到寵物屋');
  // v19.10.1：掛在交易所的寵物佔寵物屋名額，下架後不會超過上限
  {
    const cap = ga.pets.cap();
    ga.pets.st.list = ga.pets.st.list.filter((x) => x.id === 'w3');
    for (let i = ga.pets.list.length; i < cap; i += 1) ga.pets.st.list.push({ id: `f${i}`, species: 'cat', rarity: 'common', name: `貓${i}`, level: 1, xp: 0, owner: null });
    const p4 = await ga.market.post({ side: 'sell', petId: 'w3', price: 10 });
    assert(p4.ok && ga.pets.listedCount() === 1 && ga.pets.room() === 0, `v19.10.1：掛在交易所的寵物佔名額（空位 ${ga.pets.room()}）`);
    ga.pets.st.strays = [{ id: 'sx', species: 'dog', rarity: 'common', name: '小黑', at: Date.now(), leaveAt: Date.now() + 3600000 }];
    {
      const keep = ga.pets.st.list;
      const base = { id: 'lkp', species: Object.keys((await import('../src/config/pets.js')).PET_SPECIES)[0], rarity: 'rare', name: '鎖鎖', level: 1, xp: 0, owner: null };
      ga.pets.st.list = [{ ...base }];
      assert(ga.pets.toggleLock('lkp').ok && !ga.pets.release('lkp').ok && !ga.pets.takeForListing('lkp').ok && ga.pets.list.length === 1, 'v19.23：上鎖的寵物不能放生、不能刊登');
      assert(ga.pets.toggleLock('lkp').ok && ga.pets.takeForListing('lkp').ok && ga.pets.list.length === 0 && !ga.pets.toggleLock('nope').ok, 'v19.23：解鎖後恢復可刊登');
      ga.pets.st.list = keep;
    }
    assert(!ga.pets.adopt('sx').ok, 'v19.10.1：寵物屋加上交易所已滿，不能再收養');
    assert((await ga.market.cancel(p4.id)).ok && ga.pets.list.length === cap && ga.pets.listedCount() === 0, 'v19.10.1：下架後寵物數量不超過上限');
  }
  // 存檔遷移
  const { SaveManager: SMp } = await import('../src/core/SaveManager.js');
  const old = JSON.parse(JSON.stringify(gp.state));
  delete old.pets;
  old.version = 45;
  const mg = SMp.migrate(old);
  assert(mg.version >= 46 && Array.isArray(mg.pets.list) && Array.isArray(mg.pets.strays) && mg.bases.every((b) => b.facilities.petHouse), '存檔 46：寵物欄位與寵物屋');
}

// ---- v18.6：屍潮預警和前一晚比較、流浪動物保留 4 小時 ----
{
  const { siegeCompare } = await import('../src/ui/panels/ShelterPanel.js');
  const { PET: PT } = await import('../src/config/pets.js');
  assert(PT.strayMs === 4 * 3600 * 1000, '流浪動物在待收養名單保留 4 小時');
  const f = { waves: 5, level: 12, total: 80 };
  assert(siegeCompare(f, null) === '', '沒有前一晚紀錄時不比較');
  assert(/和前一晚相同/.test(siegeCompare(f, { waves: 5, level: 12, total: 80 })), '和前一晚相同');
  const c = siegeCompare(f, { waves: 4, level: 13, total: 70 });
  assert(/波數 \+1/.test(c) && /等級 −1/.test(c) && /數量 \+10/.test(c), `比前一晚：多 1 波、等級低 1、多 10 隻（${c.replace(/<[^>]+>/g, '')}）`);
  const gs = Game.newGame({ playerName: 'SG1', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gs.state.map.pois = fillPois([], 25.03, 121.56);
  gs.shelter.establish(gs.state.map.pois.find((p) => gs.shelter.canEstablish(p).ok));
  const sg = gs.siege.of(gs.shelter.primary().id);
  sg.base.nightStats = null;
  sg.startNight();
  const fc = sg.forecast();
  assert(sg.base.lastSiege && sg.base.lastSiege.waves === fc.waves && sg.base.lastSiege.level === fc.level, '入夜時記下這一晚的屍潮規模');
}

// ---- v18.7：地圖建築與避難所改用等距 SVG 圖示 ----
{
  const { poiIcon, ICON_SIZES } = await import('../src/map/poiIcons.js');
  const { POI_TYPES: PT7 } = await import('../src/config/poiTypes.js');
  const { BASE_SIZES: BS7, baseSizeOf: bso } = await import('../src/config/civilization.js');
  const live = Object.entries(PT7).filter(([, d]) => !d.removed).map(([k]) => k);
  assert(live.every((k) => ICON_SIZES[k]?.length), `每種建築都有圖示（缺：${live.filter((k) => !ICON_SIZES[k]?.length).join('、') || '無'}）`);
  assert(!ICON_SIZES.bakery, '已移除的麵包店沒有圖示');
  // 地圖上實際會出現的規模都有對應造型
  const pois7 = fillPois([], 25.03, 121.56);
  const miss = pois7.filter((p) => !PT7[p.type].removed && !ICON_SIZES[p.type].includes(bso(p)));
  assert(!miss.length, `地圖上每個建築的規模都有圖示（缺 ${miss.length} 個，例如 ${miss[0] ? `${miss[0].type}/${bso(miss[0])}` : '-'}）`);
  let bad = '';
  live.forEach((k) => ICON_SIZES[k].forEach((sz) => {
    const r = poiIcon(k, sz, { px: 100, id: `t${k}${sz}` });
    if (!r || !r.svg.includes('#1E1E24') || !r.svg.includes('<linearGradient') || /<text/.test(r.svg) || !(r.ay > 0 && r.ay <= 1) || !(r.h > 0)) bad += `${k}/${sz} `;
  }));
  assert(!bad, `圖示都有深色外框、漸層、沒有文字，並有地面錨點（${bad || '全部正常'}）`);
  // 同一種建築：規模越大，圖示越大（造型不同）
  const area = (k, sz) => { const m = poiIcon(k, sz, { px: 100 }).svg.match(/viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/); return +m[1] * +m[2]; };
  assert(['residential', 'factory', 'shelter'].every((k) => area(k, 'small') < area(k, 'medium') && area(k, 'medium') < area(k, 'large') && area(k, 'large') < area(k, 'huge')), '小、中、大、巨的建築一個比一個大');
  assert(Object.keys(BS7).every((sz) => ICON_SIZES.shelter.includes(sz)), '避難所四種規模都有圖示');
  // 避難所的圍牆顏色跟旗幟一樣：換旗色時，除了旗子本身外圍牆也會跟著變
  const strip = (c) => ['small', 'large', 'huge'].map((sz) => poiIcon('shelter', sz, { flag: c, id: 'x' }).svg.split(c).join('FLAG'));
  const red = strip('#e53935');
  const green = strip('#66bb6a');
  assert(red.every((v, i) => v !== green[i]), '避難所圍牆、柵欄的顏色跟著旗幟（關係）改變');
  const star = poiIcon('shelter', 'large', { flag: '#ffb300', primary: true, id: 'a' }).svg;
  const noStar = poiIcon('shelter', 'large', { flag: '#ffb300', primary: false, id: 'a' }).svg;
  assert(star.length > noStar.length && star.includes('#ffffff'), '主要據點的旗子多一顆白星');
}

// ---- v18.8：地圖事件改用等距 SVG 圖示 ----
{
  const { poiIcon, poiIconImg, ICON_SIZES } = await import('../src/map/poiIcons.js');
  const { MAP_EVENT_TYPES: MET } = await import('../src/config/mapEvents.js');
  const need = {
    zombie: ['normal', 'elite', 'boss'], drop: ['falling', 'landed', 'taken'], mev: Object.keys(MET), cm: ['target'], boss: ['beast'], blockade: ['zone'], infected: ['base'], npc: ['base'],
  };
  const miss = Object.entries(need).flatMap(([t, l]) => l.filter((sz) => !ICON_SIZES[t]?.includes(sz)).map((sz) => `${t}/${sz}`));
  assert(!miss.length, `每種地圖事件都有圖示（缺：${miss.join('、') || '無'}）`);
  let bad = '';
  Object.entries(need).forEach(([t, l]) => l.forEach((sz) => {
    const r = poiIcon(t, sz, { id: `e${t}${sz}` });
    if (!r || !r.svg.includes('#1E1E24') || !r.svg.includes('<linearGradient') || /<text/.test(r.svg) || !(r.ay > 0 && r.ay <= 1)) bad += `${t}/${sz} `;
  }));
  assert(!bad, `事件圖示和建築同風格：深色外框、漸層、沒有文字（${bad || '全部正常'}）`);
  const { pathDir } = await import('../src/ui/EventModeView.js');
  const o0 = { lat: 25, lon: 121 };
  const dirs = [[0, 1], [-1, 0], [0, -1], [1, 0]].map(([y, x]) => pathDir([o0, { lat: 25 + y * 0.01, lon: 121 + x * 0.01 }]));
  const pics = new Set([0, 4, 8, 12].map((dir) => poiIconImg('mev', 'migrate', 56, { dir }).html));
  assert(dirs.join() === '0,4,8,12' && pathDir() === 0 && pics.size === 4, `屍群遷徙的箭頭朝移動方向（東南西北 ${dirs.join('、')}）`);
  const im = poiIconImg('zombie', 'boss', 58);
  assert(im && im.w === 58 && im.h > 0 && im.ay > 0 && im.ay <= im.h && /^<img /.test(im.html), '地圖標記圖片：寬度固定、錨點在地面');
  // NPC 據點：要塞的圍牆是深棕色、旗子是黑色（和玩家據點分開）
  const npc = poiIcon('npc', 'base', { id: 'n' }).svg;
  assert(npc.includes('#212121') && npc !== poiIcon('shelter', 'huge', { flag: '#212121', id: 'n' }).svg, 'NPC 據點用黑旗與不同顏色的圍牆');
}

// ---- v18.9：道具、載具、寵物圖示 ----
{
  const II = await import('../src/ui/itemIcons.js');
  const { ITEM_TYPES: IT9, ITEM_MODELS: IM9, SLOTS: SL9 } = await import('../src/config/equipment.js');
  const { VEHICLES: VH9 } = await import('../src/config/vehicles.js');
  const { PET_SPECIES: PS9 } = await import('../src/config/pets.js');
  const { SUPPLY_CATS: SC9 } = await import('../src/config/supplies.js');
  const lack = [
    ...['food', 'wood', 'fuel', 'coins', 'parts', 'locks', 'dungeon'].filter((k) => !II.ICONS[k]),
    ...Object.keys(VH9).filter((k) => !II.ICONS[k]).map((k) => `載具 ${k}`),
    ...Object.keys(PS9).filter((k) => !II.ICONS[k]).map((k) => `寵物 ${k}`),
    ...Object.keys(SL9).filter((k) => !II.ICONS[II.SLOT_ICON[k]]).map((k) => `欄位 ${k}`),
    ...Object.keys(SC9).filter((k) => !II.ICONS[II.SUPPLY_CAT_ICON[k]]).map((k) => `材料 ${k}`),
    ...Object.entries(IM9).filter(([id, md]) => !II.ICONS[II.gearIconKey(id, md.type, IT9[md.type]?.slot)]).map(([id]) => `裝備 ${id}`),
  ];
  assert(!lack.length, `資源、裝備、載具、寵物都有圖示（缺：${lack.slice(0, 5).join('、') || '無'}）`);
  let bad = '';
  Object.keys(II.ICONS).forEach((k) => { const v = II.itemSvg(k); if (!v.includes('#1E1E24') || !v.includes('<linearGradient') || /<text/.test(v)) bad += `${k} `; });
  assert(!bad, `道具圖示都有深色外框與漸層、沒有文字（${bad || '全部正常'}）`);
  assert(II.gearIconKey('katana', 'melee', 'melee') === 'katana' && II.gearIconKey('ak47x', 'rifle', 'weapon') === 'rifle', '近戰武器依型號、其他裝備依種類選圖示');
  assert(/^<img /.test(II.iconImg('food', 20)) && II.iconImg('nope', 20, '🥫') === '🥫', '沒有圖示時退回原本的符號');
}

// ---- v18.10：物資圖示 ----
{
  const II = await import('../src/ui/itemIcons.js');
  const { SUPPLIES: SP10 } = await import('../src/config/supplies.js');
  const lack = Object.keys(SP10).filter((k) => !II.ICONS[k]);
  assert(!lack.length, `65 種物資都有新圖示（缺：${lack.join('、') || '無'}）`);
  const names = Object.keys(SP10).filter((k) => II.ICONS[k].name !== SP10[k].name);
  assert(!names.length, `物資圖示名稱和物資名稱一致（不一致：${names.join('、') || '無'}）`);
  const svgs = Object.keys(SP10).map((k) => II.itemSvg(k));
  assert(new Set(svgs.map((v) => v.replace(/id="[^"]*"|url\(#[^)]*\)/g, ''))).size === svgs.length, '每種物資的圖示都不一樣');
  const C10 = await import('../src/ui/components.js');
  assert(/<img class="ic-svg ic-inline"/.test(C10.icoOf('bandage')) && C10.icoOf('nope') === '❔', '材料標籤用新圖示，沒有圖示時退回符號');
  const st10 = { resources: { wood: 1 }, supplies: { nail: 3 }, player: { coins: 0 } };
  const h10 = C10.needHtml(st10, { nail: 5, wood: 2 });
  assert((h10.match(/<img /g) || []).length === 2 && h10.includes('釘子'), '所需材料標籤顯示新圖示與名稱');
  assert(/ic-svg ic-inline/.test(II.gearIcon({ model: 'katana', type: 'melee', slot: 'melee' }, 18, '❔', 'ic-inline')), '拆解清單等文字行內的裝備圖示不會換行');
}

// ---- v18.11：導覽列、設施、防禦圖示 ----
{
  const II = await import('../src/ui/itemIcons.js');
  const { FACILITIES: FA11 } = await import('../src/config/facilities.js');
  const { DEFENSES: DF11 } = await import('../src/config/defenses.js');
  const tabs = ['map', 'shelter', 'survivors', 'market', 'research', 'inventory', 'quests', 'settings', 'more'];
  const lack = [
    ...tabs.filter((t) => !/^<img /.test(II.tabIcon(t))).map((t) => `分頁 ${t}`),
    ...Object.keys(FA11).filter((k) => !/^<img /.test(II.facIcon(k))).map((k) => `設施 ${k}`),
    ...Object.keys(DF11).filter((k) => !/^<img /.test(II.defIcon(k))).map((k) => `防禦 ${k}`),
  ];
  assert(!lack.length, `導覽列、避難所設施、防禦設施都有新圖示（缺：${lack.join('、') || '無'}）`);
  const nm = [...Object.entries(FA11).filter(([k, d]) => II.ICONS[k].name !== d.name.slice(0, II.ICONS[k].name.length) && !d.name.includes(II.ICONS[k].name)), ...Object.entries(DF11).filter(([k, d]) => !d.name.includes(II.ICONS[`def${k[0].toUpperCase()}${k.slice(1)}`].name))].map(([k]) => k);
  assert(!nm.length, `設施圖示對應到正確的設施（不一致：${nm.join('、') || '無'}）`);
  assert(II.facIcon('nope', 30, '🏠') === '🏠' && II.defIcon('nope', 30, '🚧') === '🚧', '沒有圖示時退回原本的符號');
}

// ---- v18.12：開源圖庫徽章圖示 ----
{
  const II = await import('../src/ui/itemIcons.js');
  const BI = await import('../src/ui/badgeIcons.js');
  const { GI_PATHS } = await import('../src/ui/gameIconsData.js');
  const C = await import('../src/config/survivors.js');
  const TR = await import('../src/config/traits.js');
  const EN = await import('../src/config/enemies.js');
  const RS = await import('../src/config/research.js');
  const WE = await import('../src/config/worldEvents.js');
  const TP = await import('../src/config/timePhases.js');
  const WK = await import('../src/config/weekly.js');
  const CV = await import('../src/config/civilization.js');
  const DG = await import('../src/config/dungeons.js');
  const EM = await import('../src/config/eventModes.js');
  const CM = await import('../src/config/commissions.js');
  const PE13 = await import('../src/config/pets.js');
  const ME13 = await import('../src/config/mapEvents.js');
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const ks = (o, pre) => Object.keys(o).map((k) => `${pre}${cap(k)}`);
  const need = [
    ...ks(EN.ALL_ENEMIES, 'en'), ...ks(EN.SIEGE_VARIANTS, 'en'), ...ks(C.CLASSES, 'cls'), ...ks(TR.ADVANCED, 'adv'), ...ks(C.JOBS, 'job'),
    ...ks(RS.RESEARCH_BRANCHES, 'rs'), ...ks(WE.WORLD_EVENTS, 'we'), ...ks(TP.TIME_PHASES, 'ph'), ...ks(WK.WEEK_THEMES, 'wk'),
    ...CV.CIV_TIERS.map((_, i) => `civ${i}`), ...ks(CV.BASE_SIZES, 'size'), ...ks(DG.DG_OBSTACLES, 'dgo'), ...Object.keys(DG.DG_BOSSES).map((f) => `dgb${f}`),
    ...ks(DG.DUNGEONS, 'dgf'), ...Object.keys(DG.DG_CORES), ...EM.WORLD_BOSS_ROSTER.map((_, i) => `wb${i}`), ...EM.WORLD_BOSS_PHASES.map((p) => `wbp${cap(p.id)}`),
    ...ks(EM.WORLD_BOSS_REWARD.box, 'chest'), ...ks(CM.CM_FACTIONS, 'cmf'), ...ks(CM.CM_TYPES, 'cmt'), ...ks(TR.TRAITS, 'tr'), ...ks(WK.WEEK_GOALS, 'go'),
    // v18.13：能力數值、寵物技能、限時事件類型、倖存者狀態
    ...['hp', 'atk', 'def', 'crit', 'dodge', 'atkSpeed'].map((k) => `st${cap(k)}`),
    ...Object.values(PE13.PET_SPECIES).flatMap((sp) => sp.skills.map((x) => `ps${cap(x.id)}`)),
    ...ks(ME13.MAP_EVENT_TYPES, 'mev'), 'stsSevere', 'stsStarving', 'stsDeath', 'stsOut',
  ];
  const lack = need.filter((k) => !BI.BADGES[k]);
  assert(!lack.length, `敵人、職業、工作、研究、事件、時段、每週主題、文明度、地下感染區、屍王、委託、特質、每週目標都有徽章圖示（${need.length} 個，缺：${lack.join('、') || '無'}）`);
  const badPat = Object.entries(BI.BADGES).filter(([, b]) => !GI_PATHS[b[2]] || !/^[Mm]/.test(GI_PATHS[b[2]]) || GI_PATHS[b[2]].includes('|')).map(([k]) => k);
  assert(!badPat.length, `徽章圖案資料都有收錄（缺：${badPat.join('、') || '無'}）`);
  // v19.3：蒐集品圖示也算有用到
  const colIcons = new Set(Object.values((await import('../src/config/collectibles.js')).COLLECTIBLES).map((c) => c.icon));
  const unused = Object.keys(GI_PATHS).filter((n) => !colIcons.has(n) && !Object.values(BI.BADGES).some((b) => b[2] === n));
  assert(!unused.length, `圖庫資料只收錄有用到的圖案（多餘：${unused.join('、') || '無'}）`);
  const svg = BI.badgeSvg('advBerserker', { px: 48 });
  assert(/^<svg [^>]*viewBox="0 0 48 48"/.test(svg) && svg.endsWith('</svg>') && !svg.includes('undefined') && !svg.includes('NaN'), '徽章 SVG 格式正確');
  assert(/^<img /.test(II.badge('job', 'farm')) && II.badge('job', 'nope', 18, '🌾') === '🌾', '徽章 badge() 找得到圖示，沒有時退回原本的符號');
  const g12 = Game.newGame({ playerName: 'B12', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const sv12 = g12.state.survivors[0];
  assert(g12.survivors.classBadgeKey(sv12) === 'clsWarrior', '沒轉職的倖存者用職業徽章');
  sv12.adv = 'berserker';
  assert(g12.survivors.classBadgeKey(sv12) === 'advBerserker' && II.svIcon(g12, sv12).includes(encodeURIComponent('<svg')), '轉職後改用轉職職業徽章');
  const tier = g12.civilization.tier();
  assert(CV.CIV_TIERS.findIndex((x) => x.min === tier.min) >= 0, '狀態列文明度找得到對應的階段徽章');
  const gl = BI.badgeSvg('clsFarmer');
  assert(BI.BADGES.clsFarmer[2] === 'farmer' && !gl.includes('<circle') && gl.includes('#8c5523') && BI.badgeSvg('advTank').includes('#cfd8dc'), 'v18.13：職業圖示沒有外框，一般職業銅色框線、進階職業銀色框線，農夫戴草帽');
  assert(['enWalker', 'stHp', 'psGuard', 'trLucky', 'mevSos'].every((k) => BI.BADGES[k][0] === 'glyph'), 'v18.13：敵人、能力數值、寵物技能、限時事件、個性特質也改成無外框框線樣式');
  const si = II.statIcons(16);
  assert(['hp', 'atk', 'def', 'crit', 'dodge', 'atkSpeed'].every((k) => /^<img /.test(si[k])), 'v18.13：能力數值都有徽章');
  sv12.severe = true;
  const CO13 = await import('../src/ui/components.js');
  assert(CO13.survivorStatus(g12, sv12).includes('<img'), 'v18.13：重傷標籤用新徽章');
  sv12.severe = false;
  const fs12 = await import('fs');
  assert(fs12.readFileSync(new URL('../src/ui/panels/SettingsPanel.js', import.meta.url), 'utf8').includes('game-icons.net'), '設定頁有標註圖庫作者與授權');
}

// ---- v18.14.0：今天的捐獻達到上限時，捐材料按鈕變灰 ----
{
  const { goalHtml: GH14 } = await import('../src/ui/CommissionView.js');
  const g14 = Game.newGame({ playerName: 'G14', classId: 'warrior', lat: 25.03, lon: 121.56 });
  if (g14.goal) {
    const btnOf = () => (GH14(g14).match(/<button[^>]*data-action="goalDonate"[^>]*>/) || [''])[0];
    g14.goal.dayLeft();
    g14.goal.st.dayPts = 0;
    assert(!/disabled/.test(btnOf()) && /btn-primary/.test(btnOf()), '還能捐時捐材料按鈕可以按');
    g14.goal.st.dayPts = 99999;
    assert(/disabled/.test(btnOf()) && !/btn-primary/.test(btnOf()) && /已達上限/.test(btnOf()), '今天捐獻達上限時捐材料按鈕變灰');
  } else assert(false, '全服目標系統存在');
}

// ---- v18.15.0：建築設施與研究分類改用無外框描邊圖示 ----
{
  const { FACILITIES: F15 } = await import('../src/config/facilities.js');
  const { RESEARCH_BRANCHES: RB15 } = await import('../src/config/research.js');
  const { BADGES: BD15 } = await import('../src/ui/badgeIcons.js');
  const { facIcon: FI15 } = await import('../src/ui/itemIcons.js');
  const c15 = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const missF = Object.keys(F15).filter((k) => BD15[`fac${c15(k)}`]?.[0] !== 'glyph');
  assert(!missF.length, `每種設施都有描邊圖示（缺：${missF.join('、')}）`);
  const missR = Object.keys(RB15).filter((k) => BD15[`rs${c15(k)}`]?.[0] !== 'glyph');
  assert(!missR.length, `每個研究分類都是描邊圖示（缺：${missR.join('、')}）`);
  assert(Object.keys(F15).every((k) => FI15(k, 30, 'X').startsWith('<img ')), '設施圖示改用描邊徽章');
  assert(FI15('noSuchFacility', 30, 'X') === 'X', '沒有圖示的設施退回原本的表情符號');
  const { DEFENSES: D15 } = await import('../src/config/defenses.js');
  const { defIcon: DI15 } = await import('../src/ui/itemIcons.js');
  const missD = Object.keys(D15).filter((k) => BD15[`dfn${c15(k)}`]?.[0] !== 'glyph');
  assert(!missD.length, `每種防禦設施都有描邊圖示（缺：${missD.join('、')}）`);
  assert(Object.keys(D15).every((k) => DI15(k, 30, 'X').includes(encodeURIComponent('stroke-width="64"'))), '防禦設施圖示改用描邊徽章');
  assert(BD15.dfnBarricade[2] === 'barrier' && BD15.dfnEmTower[2] === 'tesla-coil', '路障用路障欄、電磁塔用特斯拉線圈');
}

// ---- v18.16.0：商店改為便利商店、超市改為倉儲量販外觀 ----
{
  const { poiIcon: PI16, ICON_SIZES: IS16 } = await import('../src/map/poiIcons.js');
  const all16 = (t) => IS16[t].map((sz) => PI16(t, sz, { px: 100, id: `t16${t}${sz}` })?.svg || '');
  assert(IS16.shop.length === 4 && all16('shop').every((x) => x.startsWith('<svg') && x.includes('#fb8c00') && x.includes('#43a047')), '商店四種規模都有便利商店三色條紋');
  assert(IS16.supermarket.length === 4 && all16('supermarket').every((x) => x.startsWith('<svg') && x.includes('#fdd835') && !x.includes('NaN')), '超市四種規模都是藍牆黃帶倉儲量販');
  assert(all16('shop').concat(all16('supermarket')).every((x) => !x.includes('NaN') && !x.includes('undefined')), '新建築圖示沒有錯誤數值');
}

// ---- v18.16.1：屍潮結算的變種圖示不能被跳脫成文字 ----
{
  const { siegeDetailHtml: SD161 } = await import('../src/ui/SiegeResult.js');
  const { SIEGE_VARIANTS: SV161 } = await import('../src/config/enemies.js');
  const vk = Object.keys(SV161)[0];
  const rec = { success: true, kills: 10, siege: { coins: 1, items: {}, wallPct: 90, grade: 'great', gradeName: '優秀', mul: 1.5, variants: { [vk]: 3 }, blasts: 1 } };
  const h1 = SD161(rec);
  const h2 = SD161(rec, 'detail');
  assert(h1.includes('<img class="ic-svg') && !h1.includes('&lt;img'), '屍潮結算的變種圖示正常顯示');
  assert(!h2.includes('&lt;img'), '防守紀錄展開的變種圖示正常顯示');
  const bad = { ...rec, siege: { ...rec.siege, variants: { [vk]: 1 } } };
  void bad;
}

// ---- v18.17.0：交通工具改版（分類、特性、新車種） ----
{
  const { VEHICLES: V17, VEHICLE_CATS: VC17, VEHICLE_TRAITS: VT17 } = await import('../src/config/vehicles.js');
  const { iconImg: II17 } = await import('../src/ui/itemIcons.js');
  const g17 = Game.newGame({ playerName: 'V17', classId: 'warrior', lat: 25, lon: 121 });
  const vs = g17.vehicles;
  assert(Object.keys(V17).length === 16 && ['heavyBike', 'dirtBike', 'jeep', 'semiTruck', 'armored'].every((k) => V17[k]), '交通工具共 16 種（新增重型機車、越野機車、吉普車、聯結車、裝甲車）');
  assert(Object.values(V17).every((d) => VC17[d.cat] && (d.traits || []).every((t) => VT17[t])), '每種載具都有類別，特性都有定義');
  assert(Object.keys(V17).every((k) => II17(k, 30, 'X').startsWith('<img ')), '每種載具都有圖示');
  const sp = Object.values(V17).map((d) => d.speed);
  const cg = Object.values(V17).map((d) => d.cargo);
  assert(Math.max(...sp) / Math.min(...sp) >= 4 && Math.max(...cg) / Math.min(...cg) >= 100, '速度與運載量差距拉大');
  const one = (t) => vs.tripStats(1, [vs.create(t)], 1000);
  assert(one('bicycle').ambushMul < 1 && one('car').ambushMul === 1, '人力載具安靜：伏擊機率降低');
  assert(one('armored').ambushMul < one('bus').ambushMul && one('armored').hurtMul < one('moped50').hurtMul, '裝甲車伏擊機率低於巴士、受傷降最多');
  assert(vs.tripStats(2, [vs.create('armored'), vs.create('sportsCar')], 1000).ambushMul === 1, '多台同行時取效果最差的一台');
  assert(vs.tripStats(1, [], 1000).ambushMul === 1 && vs.tripStats(1, [], 1000).hurtMul === 1, '步行沒有載具特性');
  // v19.23：人力載具穿過路障、越野載具抄捷徑加速；要每台都符合且全隊有座位
  {
    const mk = (...t) => t.map((x) => vs.create(x));
    const T = (n, ...t) => vs.tripStats(n, mk(...t), 1000);
    assert(T(2, 'bicycle', 'kickScooter').pass && !T(2, 'bicycle').pass && !T(2, 'bicycle', 'car').pass && !T(1).pass, '人力載具：全隊都騎才能穿過路障');
    assert(T(4, 'jeep').cross && T(3, 'jeep', 'dirtBike').cross && !T(3, 'jeep', 'car').cross && !T(3, 'dirtBike').cross, '越野載具：全隊都搭才有抄捷徑加成');
    const RR = await import('../src/map/roads.js');
    const all = new Set(RR.worldEdges(80).map((e) => e.id));
    const gm = Game.newGame({ playerName: 'V23', classId: 'warrior', lat: 25.03, lon: 121.56 }); gm.genMap();
    const te = gm.territory; const ps = gm.state.map.pois;
    const keepGm = gm.roadEvents.routeState; let tried = 0; let longer = 0; let slower = 0;
    for (let i = 0; i + 7 < ps.length && tried < 25; i += 7) {
      const a = ps[i]; const b = ps[i + 7];
      gm.roadEvents.routeState = () => ({ blocked: new Set(), damaged: new Set() });
      const free = te.routeInfo(a, b, { vehicle: true });
      if (free.road && free.edges.length >= 3) {
        tried += 1;
        const mid = free.edges[Math.floor(free.edges.length / 2)];
        gm.roadEvents.routeState = () => ({ blocked: new Set([mid]), damaged: new Set() });
        const car = te.routeInfo(a, b, { vehicle: true }); const bk = te.routeInfo(a, b, { vehicle: true, pass: true });
        assert(!car.edges.includes(mid) && Math.abs(bk.costM - free.costM) < 1, '一般載具繞開路障，人力載具照原路走');
        if (car.costM > bk.costM + 1) longer += 1;
        gm.roadEvents.routeState = () => ({ blocked: new Set(), damaged: all });
        if (te.routeInfo(a, b, { vehicle: true }).costM > te.routeInfo(a, b, { vehicle: true, cross: true }).costM * 1.5) slower += 1;
      }
    }
    gm.roadEvents.routeState = keepGm;
    assert(tried > 5 && longer > tried * 0.5 && slower > tried * 0.8, `人力載具不必繞路、越野載具損壞路段不減速（${longer}／${slower}／${tried}）`);
    const far = [...ps].sort((x, y) => Math.hypot(y.lat - ps[0].lat, y.lon - ps[0].lon) - Math.hypot(x.lat - ps[0].lat, x.lon - ps[0].lon))[Math.floor(ps.length / 2)];
    const time = (t, routeMode) => gm.exploration.plan(far, [gm.state.survivors[0]], 5, Date.now(), mk(t), { routeMode, from: ps[0] }).travelMs;
    assert(time('jeep', 'cut') < time('car', 'cut') * 0.7, '越野載具抄捷徑明顯較快');
  }
  // 越野磨損較少
  const wearOf = (t) => { let s = 0; for (let i = 0; i < 200; i += 1) { const v = vs.create(t); vs.list.length = 0; vs.list.push(v); vs.returnHome([v.id], 2000); s += vs.maxDurability(v) - v.durability; } return s; };
  assert(wearOf('jeep') < wearOf('car') * 0.75, '越野載具行駛磨損較少');
  vs.list.length = 0;
  // 特定建築容易找到特定車種
  const cnt = (poi, t) => { let n = 0; for (let i = 0; i < 3000; i += 1) if (vs.rollFind(poi).type === t) n += 1; return n; };
  assert(cnt('military', 'armored') > cnt('garage', 'armored') * 5, '軍事基地比較容易找到裝甲車');
  assert(cnt('warehouse', 'semiTruck') > cnt('garage', 'semiTruck') * 3, '倉庫比較容易找到聯結車');
  // 伏擊時受傷減少：敵人攻擊降低
  const ex = g17.exploration;
  const v1 = vs.create('armored'); vs.add(v1);
  assert(ex.rideTraits({ vehicleIds: [v1.id] }, [g17.survivors.leader()]).hurtMul === VT17.armor.hurt, '出車的特性套用到途中伏擊');
  // 存檔遷移：最大耐久改變的車種依比例換算
  const { SaveManager: SM17 } = await import('../src/core/SaveManager.js');
  const old17 = JSON.parse(JSON.stringify(g17.state));
  old17.version = 46;
  old17.vehicles = [{ id: 'a', type: 'sportsCar', durability: 80, status: 'idle' }, { id: 'b', type: 'truck', durability: 400, status: 'idle' }, { id: 'c', type: 'car', durability: 100, status: 'idle' }];
  const m17 = SM17.migrate(old17);
  assert(m17.vehicles[0].durability === 60 && m17.vehicles[1].durability === 500 && m17.vehicles[2].durability === 100, '存檔 47：跑車與大貨車耐久依比例換算');
}

// ---- v18.18.0：載具 4 種配色、寵物圖示依稀有度 ----
{
  const { VEHICLES: V18 } = await import('../src/config/vehicles.js');
  const IM18 = await import('../src/ui/itemIcons.js');
  const { BADGES: BD18 } = await import('../src/ui/badgeIcons.js');
  const { PET_SPECIES: PS18, PET_RARITY_KEYS: PR18 } = await import('../src/config/pets.js');
  const miss = Object.keys(V18).filter((k) => !IM18.VEHICLE_PALETTES[k] || [0, 1, 2, 3].some((i) => !IM18.ICONS[`${k}__c${i}`]));
  assert(!miss.length, `每種載具都有 4 種配色（缺：${miss.join('、')}）`);
  const same = Object.keys(V18).filter((k) => new Set([0, 1, 2, 3].map((i) => IM18.itemSvg(`${k}__c${i}`, { id: 'x' }))).size < 4);
  assert(!same.length, `4 種配色都不一樣（相同：${same.join('、')}）`);
  const g18 = Game.newGame({ playerName: 'V18', classId: 'warrior', lat: 25, lon: 121 });
  const cs = new Set(Array.from({ length: 80 }, () => g18.vehicles.create('car').color));
  assert(cs.size === 4 && [...cs].every((c) => c >= 0 && c <= 3), '取得載具時隨機一種配色');
  const v2 = g18.vehicles.create('jeep'); v2.color = 2;
  assert(IM18.vehicleIcon(v2, 24) === IM18.iconImg('jeep__c2', 24), '載具圖示依配色顯示');
  const oldV = { id: 'vh_old', type: 'car' };
  assert(IM18.vehicleIcon(oldV, 24) === IM18.vehicleIcon(oldV, 24) && IM18.vehicleColor(oldV) >= 0 && IM18.vehicleColor(oldV) <= 3, '舊存檔沒有配色的載具也有固定配色');
  const missP = Object.keys(PS18).flatMap((s) => PR18.filter((r) => BD18[`pet${s.charAt(0).toUpperCase()}${s.slice(1)}${r.charAt(0).toUpperCase()}${r.slice(1)}`]?.[0] !== 'glyph').map((r) => `${s}-${r}`));
  assert(!missP.length, `每種寵物每種稀有度都有描邊圖示（缺：${missP.join('、')}）`);
  assert(BD18.petDogLegendary[3] === 'silver' && BD18.petDogRare[3] === 'bronze' && BD18.petDogEpic[1] !== BD18.petDogRare[1], '罕見、傳奇用銀框，不同稀有度不同顏色');
  assert(IM18.petIcon({ species: 'wolf', rarity: 'epic' }, 30).startsWith('<img ') && IM18.petIcon({ species: 'wolf' }, 30) === IM18.petIcon({ species: 'wolf', rarity: 'common' }, 30), '寵物圖示依稀有度顯示');
}

// ---- v17.3.2：整套測試的文字都沒有浮點誤差 ----
assert(!textSeen.length, `所有事件紀錄、提示、報告、控制點收益都沒有浮點誤差數字（${textSeen.length} 筆：${textSeen.slice(0, 3).join(' ／ ')}）`);

// v19.10：世界 BOSS 方塊造型、委託每天上限、連續招募
{
  const walkerSvg = zombieSvg199('walker', 40);
  const svgs = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => zombieSvg199(`wb${i}`, 40));
  assert(svgs.every((x) => x !== walkerSvg) && new Set(svgs).size === 8, 'v19.10：8 隻屍王都有各自的方塊造型');
  const { Game: G10 } = await import('../src/core/Game.js');
  const { fillPois: fp10 } = await import('../src/map/PoiGenerator.js');
  const Z10 = await import('../src/config/zones.js');
  const g10 = G10.newGame({ playerName: 'R10', classId: 'warrior', lat: 25.03, lon: 121.56 });
  g10.state.map.pois = fp10([], 25.03, 121.56);
  g10.shelter.establish(g10.state.map.pois.find((p) => Z10.inPlayerSafe(p.lat, p.lon) && g10.shelter.canEstablish(p).ok));
  g10.shelter.primary().facilities.broadcast.level = 7;
  const cm10 = g10.commissions;
  const t0 = Date.now();
  cm10.ensure(t0);
  const reg = () => cm10.st.offers.filter((c) => !c.special).length;
  assert(reg() === 4, `v19.10：廣播塔 Lv7 每天 4 個委託（${reg()}）`);
  const c0 = cm10.list()[0]; c0.state = 'done'; cm10.claim(c0.id);
  // 模擬重複出現的委託：無論來源，一般委託不會超過每天的數量
  cm10.st.offers.push(cm10.make('trade', t0));
  cm10.list().filter((c) => c.state === 'open').forEach((c) => cm10.reroll(c.id));
  assert(reg() <= 4 && cm10.list().length === 3, `v19.10：完成 1 個後換委託，今天仍只能解 4 個（剩 ${cm10.list().length} 個）`);
  // 隔天：保留的進行中委託算進當天數量
  const keep = cm10.list().find((c) => c.state === 'open' && c.type !== 'collect') || cm10.list()[0];
  keep.state = 'active'; keep.expAt = t0 + 3 * 86400000;
  cm10.ensure(t0 + 86400000);
  assert(reg() === 4 && cm10.st.offers.includes(keep), `v19.10：隔天保留 1 個進行中委託，新委託只補 3 個（共 ${reg()}）`);
  // 連續招募
  const sv10 = g10.survivors;
  g10.state.recruitOffer = null;
  sv10.setAutoRecruitPref({ min: 'legendary', n: 5 });
  const one = sv10.currentRecruitCost();
  const { amountOf: am10 } = await import('../src/systems/costUtils.js');
  g10.grant(Object.fromEntries(Object.entries(one).map(([k, v]) => [k, v * 20])), true);
  const before = Object.fromEntries(Object.keys(one).map((k) => [k, am10(g10.state, k)]));
  const P10 = sv10.makeCandidates.bind(sv10);
  let calls = 0;
  sv10.makeCandidates = (n, lv) => { calls += 1; const l = P10(n, lv); l.forEach((c) => { c.rarity = calls === 3 ? 'legendary' : 'common'; }); return l; };
  const r10 = sv10.recruitAuto();
  assert(r10.ok && r10.hit && r10.tries === 3 && g10.state.recruitOffer?.some((c) => c.rarity === 'legendary'), `v19.10：連續招募到第 3 次出現傳奇就停止（${r10.tries} 次）`);
  assert(Object.entries(one).every(([k, v]) => before[k] - am10(g10.state, k) === v * 3), 'v19.10：連續招募每次都付一次招募費');
  assert(!sv10.recruitAuto().ok, 'v19.10：已有候選人時不能連續招募');
  sv10.abandonRecruit(); calls = 10;
  const r11 = sv10.recruitAuto();
  assert(r11.ok && !r11.hit && r11.tries === 5 && g10.state.recruitOffer?.length, 'v19.10：沒出現目標品級時招滿次數，保留最後一次候選人');
  assert(JSON.stringify(sv10.autoRecruitCost(5)) === JSON.stringify(Object.fromEntries(Object.entries(one).map(([k, v]) => [k, v * 5]))), 'v19.10：合計花費 = 次數 × 招募費');
  sv10.setAutoRecruitPref({ n: 999 });
  assert(sv10.autoRecruitPref().n === 50, 'v19.10：連續招募最多 50 次');
}

// v19.10.1：候選人等級不超過滿級（研究「老手」加等級時）
{
  const { Game: G101 } = await import('../src/core/Game.js');
  const { MAX_SURVIVOR_LEVEL: MAXL } = await import('../src/config/survivors.js');
  const { SaveManager: SM101 } = await import('../src/core/SaveManager.js');
  const g = G101.newGame({ playerName: 'LV', classId: 'warrior', lat: 25.03, lon: 121.56 });
  g.state.research.levels.r_level = 4; g.research._cache = null;
  g.state.survivors.forEach((sv) => { sv.level = MAXL; });
  assert(g.survivors.makeCandidate(MAXL).level === MAXL, `v19.10.1：候選人最高 Lv${MAXL}`);
  // v19.11：隊伍滿級也不影響，候選人一律 Lv1＋研究「老手」
  const lvs = Array.from({ length: 40 }, () => g.survivors.makeCandidate(g.survivors.candidateLevel()).level);
  assert(lvs.every((l) => l === 5), `v19.11：老手 Lv4 時候選人都是 Lv5（${[...new Set(lvs)]}）`);
  g.state.research.levels.r_level = 0; g.research._cache = null;
  assert(g.survivors.makeCandidate(g.survivors.candidateLevel()).level === 1, 'v19.11：沒有老手時候選人是 Lv1');
  g.state.research.levels.r_level = 4; g.research._cache = null;
  const o55 = JSON.parse(JSON.stringify(g.state));
  o55.version = 55;
  o55.research.levels.r_level = 2;
  o55.recruitPool = [{ ...g.survivors.makeCandidate(1), level: 38, xp: 120 }, { ...g.survivors.makeCandidate(1), level: 2 }];
  o55.recruitOffer = [{ ...g.survivors.makeCandidate(1), level: 45 }];
  const m55 = SM101.migrate(o55);
  assert(m55.recruitPool[0].level === 3 && m55.recruitPool[0].xp === 0 && m55.recruitPool[1].level === 2 && m55.recruitOffer[0].level === 3,
    'v19.11：舊存檔尚未招募的候選人等級改為 Lv1＋老手');
  assert(m55.survivors[0].level === MAXL, 'v19.11：已招募的倖存者等級不受影響');
  const old = JSON.parse(JSON.stringify(g.state));
  old.recruitPool = [{ ...g.survivors.makeCandidate(10), level: 54 }];
  old.survivors[0].level = 53;
  const mg = SM101.migrate(old);
  assert(mg.recruitPool[0].level === MAXL && mg.survivors[0].level === MAXL, 'v19.10.1：載入時超過滿級的倖存者與候選人改回滿級');
  const s53 = { ...old.survivors[0], level: 53 };
  const s50 = { ...old.survivors[0], level: MAXL };
  const hp53 = g.survivors.stats(s53).hp, hp50 = g.survivors.stats(s50).hp, hpM = g.survivors.stats(mg.survivors[0]).hp;
  assert(hp53 > hp50 && hpM === hp50 && g.survivors.hpOf({ ...mg.survivors[0], hp: hp53 }) <= hp50, `v19.10.1：改回滿級後能力與生命也回到 Lv${MAXL}（${Math.round(hp53)} → ${Math.round(hpM)}）`);
}

// v19.9：屍潮殭屍都有方塊造型（不會退回普通殭屍）
{
  const zIds = [...Object.keys(EN199), ...Object.keys(BO199), ...Object.keys(SV199)].filter((k) => k !== 'raider' && !EN199[k]?.human);
  const missing = zIds.filter((k) => !ENEMY_ART199[k]);
  assert(!missing.length, `屍潮殭屍都有方塊造型（缺：${missing.join('、') || '無'}）`);
  const walkerSvg = zombieSvg199('walker', 40);
  const bad = Object.entries(ENEMY_ART199).filter(([, sp]) => sp !== 'walker' && zombieSvg199(sp, 40) === walkerSvg).map(([k]) => k);
  assert(!bad.length, `方塊造型對應都存在（錯誤：${bad.join('、') || '無'}）`);
}

// v19.14：殭屍訓練上限隨等級提高（Lv1 +5 → Lv30 +15），NPC 也照同樣的上限
{
  const ZP14 = await import('../src/config/zombiePen.js');
  const SIM14 = await import('../src/systems/zombieRaceSim.js');
  assert(ZP14.zTrainCap(1) === 5 && ZP14.zTrainCap(ZP14.ZPEN.maxLevel) === ZP14.ZPEN.trainMax && ZP14.zTrainCap(15) > 5 && ZP14.zTrainCap(15) < 15,
    `殭屍訓練上限 Lv1 +${ZP14.zTrainCap(1)}、Lv15 +${ZP14.zTrainCap(15)}、Lv30 +${ZP14.zTrainCap(30)}`);
  const diff = (lv) => Array.from({ length: 400 }, (_, i) => SIM14.makeNpc("t14", i, lv, 2)).filter((e) => e.lv === lv && e.sp !== 'mutant').flatMap((e) => {
    const base = { sp: e.sp, r: e.r, lv: e.lv, tr: {} };
    return Object.keys(e.s).map((k) => e.s[k] - Math.max(...['S', 'A', 'B', 'C', 'D'].map((a) => SIM14.statOf({ ...base, apt: { [k]: a } }, k))));
  });
  // Lv1 時能力不受素質影響：差值就是訓練量
  const lo = diff(1);
  assert(lo.length > 20 && Math.max(...lo) === 5 && Math.min(...lo) >= 0, `NPC 殭屍 Lv1 訓練最多 +5（${Math.min(...lo)}～${Math.max(...lo)}）`);
}

// v19.14：夜間自動防禦（離線防守）整段時間都算、研究每級提升效率、另給零件材料
{
  const before = g.state.research.levels.d_offline;
  g.state.research.levels.d_offline = 1; g.research._cache = null;
  // 共用的測試遊戲防禦火力會隨前面的測試變動（可能為 0）：固定火力量測
  const dpsBak = g.state.bases.map((b) => [g.siege.of(b.id)]);
  dpsBak.forEach(([x]) => { x.defenseDps = () => 30; });
  const s0 = g.siege.of();
  const k1 = s0.estimateOfflineKills(8 * 3600), k24 = s0.estimateOfflineKills(24 * 3600);
  g.state.research.levels.d_offline = 15; g.research._cache = null;
  const k15 = s0.estimateOfflineKills(8 * 3600);
  const r = g.siege.simulateOffline(24 * 3600000);
  assert(k24 > k1 * 2.5 && k15 > k1 * 1.5 && r.kills > 0 && Object.values(r.supplies || {}).reduce((a, b) => a + b, 0) > 0,
    `夜間自動防禦：8h ${k1} → 24h ${k24}、研究 15 級 ${k15}，並獲得零件材料`);
  g.state.research.levels.d_offline = before; g.research._cache = null;
  dpsBak.forEach(([x]) => { delete x.defenseDps; });
}

// v19.16：第 3 名也會追擊第 1 名（從 chaseFrom 那天的比賽起；之前的結果完全不變）
{
  const SIM16 = await import('../src/systems/zombieRaceSim.js');
  const ZP16 = await import('../src/config/zombiePen.js');
  const list = Array.from({ length: 16 }, (_, i) => SIM16.makeNpc('c16', i, 20, 2));
  const old1 = SIM16.simulate(list, 'straight', 'zr:x:0');
  const old2 = SIM16.simulate(list, 'straight', 'zr:x:0', { chase: false });
  assert(JSON.stringify(old1.dist) === JSON.stringify(old2.dist) && JSON.stringify(old1.ev) === JSON.stringify(old2.ev), '殭屍競賽：之前的比賽結果不受追擊規則影響');
  let lead = 0, mid = 0, segs = 0;
  for (let r = 0; r < 400; r += 1) {
    const L = Array.from({ length: 16 }, (_, i) => SIM16.makeNpc(`c${r}`, i, 20, 2));
    const res = SIM16.simulate(L, 'straight', `s${r}`, { chase: true });
    for (let sg = 1; sg < res.segs; sg += 1) {
      const ord = [...Array(16).keys()].sort((a2, b2) => res.dist[b2][sg - 1] - res.dist[a2][sg - 1]);
      const duelHit = (i) => res.ev.some((e) => e[0] === sg && e[1] === i && (e[2] === 'bitten' || e[2] === 'shoved'));
      if (duelHit(ord[0])) lead += 1;
      if (duelHit(ord[7])) mid += 1;
      segs += 1;
    }
  }
  assert(lead / segs > 0.055 && lead / segs > (mid / segs) * 0.7, `殭屍競賽：領先者也常被追擊（第 1 名 ${(lead / segs * 100).toFixed(1)}%、第 8 名 ${(mid / segs * 100).toFixed(1)}%）`);
  assert(ZP16.ZRACE.chaseFrom === '2026-12-18', '追擊規則從 2026-12-18 的比賽開始');
}

// v19.16：等級壓制（相差 3 級起：低等命中下降、高等暴擊提高；殭屍超過 Lv50 的部分不算）
{
  const C16 = await import('../src/systems/CombatSystem.js');
  const sv = (lv) => ({ level: lv, sv: true });
  const zb = (lv) => ({ level: lv });
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert(C16.gapMiss(sv(20), zb(22)) === 0 && near(C16.gapMiss(sv(20), zb(23)), 0.04) && near(C16.gapMiss(sv(20), zb(25)), 0.12), '等級壓制：差 3 級命中 −4%、差 5 級 −12%');
  assert(near(C16.gapMiss(sv(1), zb(50)), 0.4) && near(C16.gapCrit(zb(50), sv(1)), 0.3), '等級壓制：命中最多 −40%、暴擊最多 +30%');
  assert(near(C16.gapCrit(sv(30), zb(25)), 0.09) && C16.gapCrit(sv(30), zb(28)) === 0, '等級壓制：高 5 級暴擊 +9%、高 2 級沒有加成');
  assert(C16.gapMiss(sv(50), zb(75)) === 0 && C16.gapCrit(zb(75), sv(50)) === 0 && near(C16.gapMiss(sv(45), zb(75)), 0.12), '等級壓制：殭屍超過 Lv50 的部分不算（滿級打 Lv75 算同級）');
  assert(near(C16.gapMiss(sv(20), sv(25)), 0.12) && C16.gapMiss({ level: 0 }, zb(60)) === 0, '等級壓制：倖存者之間照實際等級；沒有等級的單位不受影響');
}

// v19.17：殭屍名稱不重複、鎖定保護、訓練時數不超過上限
{
  const { ZOMBIE_NAMES, PET_NAMES, uniqueName } = await import('../src/config/names.js');
  assert(new Set(ZOMBIE_NAMES).size === ZOMBIE_NAMES.length && ZOMBIE_NAMES.length >= 200, '殭屍名稱至少 200 種且不重複');
  assert(new Set(PET_NAMES).size === PET_NAMES.length && PET_NAMES.length >= 200, '寵物名稱至少 200 種且不重複');
  assert(uniqueName(['a', 'b'], ['a']) === 'b' && ['a', 'b'].includes(uniqueName(['a', 'b'], ['a', 'b'])), '名稱：優先挑還沒用過的，全用過才重複');
  const gZ = Game.newGame({ playerName: 'ZN', classId: 'warrior', lat: 25.03, lon: 121.56 });
  gZ.shelter.maxLevel = (k) => (k === 'zombiePen' ? 5 : 3);
  const P = gZ.zpen;
  const now = Date.now();
  for (let i = 0; i < 30; i++) P.st.list.push(P.make('danger', 'school', now));
  assert(new Set(P.st.list.map((z) => z.name)).size === 30, '場上已有的殭屍名稱不會重複出現');
  const [z1, z2, z3] = P.st.list;
  gZ.state.resources.meat = 9999;
  assert(P.toggleLock(z2.id).ok && z2.locked, '鎖定殭屍');
  assert(!P.release(z2.id).ok && P.get(z2.id), '鎖定的殭屍不能放生');
  assert(!P.fuse(z1.id, z2.id).ok && P.get(z2.id), '鎖定的殭屍不能被吞噬');
  P.toggleLock(z2.id);
  assert(!z2.locked, '解除鎖定');
  const cap = P.trainLeft(z1, 'spd');
  z1.tr = { spd: cap - 2 };
  assert(P.trainLeft(z1, 'spd') === 2, '剩餘可訓練量＝上限−已訓練');
  assert(P.trainHourOk(z1, 'spd', 2, false) && !P.trainHourOk(z1, 'spd', 3, false), '不陪練：剩 2 點可練 2 小時、不能練 3 小時');
  assert(P.trainHourOk(z1, 'spd', 1, true) && !P.trainHourOk(z1, 'spd', 2, true), '陪練 ×1.5：剩 2 點只能練 1 小時');
  assert(!P.train(z1.id, 'spd', 2, z3.id, now).ok, '系統端擋下會練超過的時數');
  assert(P.train(z1.id, 'spd', 1, z3.id, now).ok, '最短時數仍可練');
}

// v19.23：車庫保留種類：不保留的探索找到時自動拆解、不佔車位
{
  const gV = Game.newGame({ playerName: 'VK', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const V = gV.vehicles;
  const { VEHICLES: VD } = await import('../src/config/vehicles.js');
  gV.state.vehicles = [];
  assert(V.keepTypes() === null && V.keeps('bicycle') && V.add(V.create('bicycle'), '探索') && V.list.length === 1, '預設全部保留');
  V.setKeep(['truck']);
  const s0 = gV.state.supplies.bolt || 0;
  assert(V.add(V.create('car'), '探索') && V.list.length === 1 && gV.state.supplies.bolt > s0, '不保留的種類找到時自動拆成材料');
  V.add(V.create('car'), '製作'); V.add(V.create('truck'), '探索');
  assert(V.list.length === 3, '製作的與保留的種類照常入庫');
  V.add({ ...V.create('car'), locked: true }, '製作'); V.add({ ...V.create('car'), star: 1 }, '製作'); V.add({ ...V.create('car'), status: 'out' }, '製作');
  assert(V.unkept().length === 2 && V.scrapUnkept().n === 2 && V.list.length === 4 && !V.scrapUnkept().ok, '一次拆解略過上鎖、升星、出勤與保留的載具');
  V.setKeep(Object.keys(VD));
  assert(gV.state.vehKeep === null && !V.unkept().length, '全選＝全部保留');
}

// NPC 據點：寫入共用名額失敗時隔一段時間才重試，不會無限循環
{
  const { PLACE_RETRY } = await import('../src/systems/NpcSystem.js');
  const { NPC_BASE: NB } = await import('../src/config/npcs.js');
  const gN = Game.newGame({ playerName: 'NR', classId: 'warrior', lat: 25.03, lon: 121.56 });
  await new Promise((r) => { setTimeout(r, 20); });
  const realUpdate = gN.shared.update.bind(gN.shared);
  const realGet = gN.shared.get.bind(gN.shared);
  let calls = 0;
  gN.shared.get = (kind, id) => (kind === 'npc' ? null : realGet(kind, id));
  gN.shared.update = async (kind, ...rest) => {
    if (kind !== 'npc') return realUpdate(kind, ...rest);
    calls += 1;
    if (calls > 500) throw new Error('NPC 據點無限重試');
    return { ok: false, net: true, reason: '測試' };
  };
  gN.npcs.placing.clear();
  gN.npcs.placeRetry.clear();
  gN.npcs.fillSlots();
  await new Promise((r) => { setTimeout(r, 30); });
  gN.npcs.fillSlots();
  await new Promise((r) => { setTimeout(r, 30); });
  assert(calls === NB.max, `寫入失敗後不會立刻重試（${calls} 次）`);
  const first = [...gN.npcs.placeRetry.values()][0];
  assert(first.n === 1 && first.at > Date.now() && first.at <= Date.now() + PLACE_RETRY.base, '失敗後等待一段時間');
  // 時間到了會再試，連續失敗時間隔加倍
  gN.npcs.placeRetry.forEach((v) => { v.at = 0; });
  gN.npcs.fillSlots();
  await new Promise((r) => { setTimeout(r, 30); });
  const second = [...gN.npcs.placeRetry.values()][0];
  assert(calls === NB.max * 2 && second.n === 2 && second.at > Date.now() + PLACE_RETRY.base, '時間到了再重試，間隔加倍');
  // 恢復連線後正常建立，並清掉重試紀錄
  gN.shared.get = realGet;
  gN.shared.update = realUpdate;
  gN.npcs.placeRetry.forEach((v) => { v.at = 0; });
  gN.npcs.fillSlots();
  await new Promise((r) => { setTimeout(r, 60); });
  assert(gN.npcs.placeRetry.size === 0 && gN.npcs.list.length === NB.max, `恢復後補齊 NPC 據點（${gN.npcs.list.length}/${NB.max}）`);
}

// 遠程武器專長：各類武器各有擅長的場合，戰力、守城與裝備分數互相接近
{
  const { WEAPON_TRAITS: WT, tunedStats, WEAPON_FX_CAP, SUPPRESS_MAX } = await import('../src/config/weaponTraits.js');
  const { AMMO_FOR } = await import('../src/config/supplies.js');
  const { AssistSystem } = await import('../src/systems/AssistSystem.js');
  const { guardShot } = await import('../src/systems/SiegeSystem.js');
  const { unitPower } = await import('../src/utils/math.js');
  const types = Object.keys(AMMO_FOR);
  assert(types.every((t) => WT[t]?.name && WT[t].desc && Object.keys(WT[t].fx).length === 1), '每一類遠程武器都有一個專長');
  const gW = Game.newGame({ playerName: 'WT', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const eq = gW.equipment;
  const sv = gW.state.survivors[0];
  sv.level = 50;
  gW.survivors.ammoAvailable = () => 1e9;
  gW.survivors.useAmmo = () => {};
  // 同階（T8）傳奇 Lv60，數值取品級範圍的中間值
  const mid = (type, tier = 8) => {
    const id = Object.keys(ITEM_MODELS).find((k) => ITEM_MODELS[k].type === type && ITEM_MODELS[k].tier === tier);
    const it = eq.generate({ level: 60, model: id, rarity: 'legendary' });
    const d = ITEM_TYPES[type];
    it.stats = Object.fromEntries(Object.entries(d.base).map(([k, v]) => { const n = v + (d.perLevel[k] || 0) * 59; return [k, n > 0 ? +(n * (1 + (tier - 1) * 0.25) * 1.975).toFixed(3) : n]; }));
    it.affixes = [];
    it.power = eq.itemPower(it);
    eq.items.push(it);
    return it;
  };
  const rows = Object.fromEntries(types.map((t) => {
    const it = mid(t);
    sv.equipment.weapon = it.id;
    const st = gW.survivors.stats(sv, 'ranged');
    return [t, { it, st, guard: guardShot(st) * (1 + st.crit * (st.critDmg - 1)) }];
  }));
  const spread = (f) => { const v = types.map((t) => f(rows[t])); return Math.max(...v) / Math.min(...v); };
  assert(spread((r) => r.st.power) < 1.2, `同階武器的戰力差距不超過 20%（${spread((r) => r.st.power).toFixed(2)}）`);
  assert(spread((r) => r.guard) < 1.5, `同階武器的守城傷害差距不超過 50%（改版前超過 5 倍）（${spread((r) => r.guard).toFixed(2)}）`);
  assert(spread((r) => r.it.power) < 1.15, `同階武器的裝備分數差距不超過 15%（${spread((r) => r.it.power).toFixed(2)}）`);
  // 文明度沿用未調整的數值；存檔裡的裝備數值不變
  const sn = rows.sniper.it;
  assert(eq.itemStats(sn, { raw: true }).atk === sn.stats.atk && eq.itemStats(sn).atk === tunedStats('sniper', sn.stats).atk && eq.itemStats(sn).atk < sn.stats.atk, '武器係數只在讀取時套用，文明度用原始數值');
  assert(eq.itemValue(sn) === Math.round(eq.statScore(sn.stats, 60)), '文明度的裝備價值沿用舊算法');
  // 近戰模式沒有遠程武器專長
  assert(!Object.keys(gW.survivors.stats(sv, 'melee').skills).some((k) => k in WEAPON_FX_CAP), '近戰時沒有遠程武器專長');
  // 戰鬥效果
  const foe = (o = {}) => ({ id: `f${Math.random()}`, name: '靶', level: 50, maxHp: 1e7, atk: 1, def: 0, crit: 0, critDmg: 1.5, dodge: 0, atkSpeed: 1, xp: 0, coins: 0, partsChance: 0, ...o });
  const me = (skills, o = {}) => ({ id: 'me', name: '我', level: 50, maxHp: 1e9, hp: 1e9, atk: 1000, def: 0, crit: 0, critDmg: 1.5, dodge: 0, atkSpeed: 1, skills, ...o });
  const run = (skills, foes, o) => gW.combat.simulate([], foes, { allies: [me(skills, o)], record: false, maxTime: 60 });
  const dealt = (skills, foes) => run(skills, foes).team[0].dealt;
  const near = (a, b, tol = 0.06) => Math.abs(a / b - 1) < tol;
  const one = dealt({}, [foe()]);
  assert(near(dealt({ wSplash: 0.4 }, [foe(), foe(), foe(), foe()]), one * 1.8) && near(dealt({ wSplash: 0.4 }, [foe()]), one), '散射：波及另外 2 個敵人，單一敵人沒有額外傷害');
  assert(near(dealt({ wPierce: 0.5 }, [foe({ def: 200 })]) / dealt({}, [foe({ def: 200 })]), 200 / 150), '穿甲：無視一半防禦');
  assert(near(dealt({ wHunt: 0.35 }, [foe({ boss: true })]), one * 1.35) && near(dealt({ wHunt: 0.35 }, [foe({ elite: true })]), one * 1.35) && near(dealt({ wHunt: 0.35 }, [foe()]), one), '獵殺：只對精英與首領');
  assert(near(dealt({ wBleed: 0.4 }, [foe()]), one * 1.4) && dealt({ wBleed: 0.4 }, [foe({ def: 200 })]) > dealt({}, [foe({ def: 200 })]) * 1.6, '撕裂：再造成 40% 傷害且無視防禦');
  const ramp = dealt({ wRamp: 0.8 }, [foe()]);
  assert(ramp > one * 1 && ramp < one * 1.25, '猛攻：越打越強');
  const tk = (skills) => run(skills, [foe({ atk: 1e5 })]).team[0].taken;
  assert(near(tk({ wSup: 0.02 }) / tk({}), 1 - SUPPRESS_MAX, 0.08), '壓制：敵人攻擊最多 −20%');
  // 散射、撕裂擊殺都要計入
  const kk = run({ wSplash: 0.4, wBleed: 0.4 }, Array.from({ length: 6 }, () => foe({ maxHp: 900, xp: 5 })));
  assert(kk.victory && kk.kills.length === 6 && kk.xp === 30, '專長造成的擊殺只計一次且有經驗');
  // 集結、協防：專長跟著隊員資料走，戰力一致；超出範圍會被限制
  sv.equipment.weapon = rows.shotgun.it.id;
  const u = AssistSystem.unitOf({ id: 'p', name: 'P' }, JSON.parse(JSON.stringify(AssistSystem.unitData(gW, sv, 0))));
  assert(u.skills.wSplash === 0.4 && Math.abs(unitPower(u) / gW.survivors.stats(sv, 'ranged').power - 1) < 0.02, '集結與協防帶著武器專長');
  assert(AssistSystem.unitOf({ id: 'p', name: 'P' }, { atk: 1, skills: { wSplash: 99 } }).skills.wSplash === WEAPON_FX_CAP.wSplash, '其他玩家的專長數值有上限');
}

// 車庫：全部維修（耐久最低的先修，材料不夠的略過，出勤與已指定的不修）
{
  const gR = Game.newGame({ playerName: 'VR', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const VS = gR.vehicles;
  const { amountOf: amountOfR } = await import('../src/systems/costUtils.js');
  const [a, b, c, d, e] = ['car', 'car', 'bicycle', 'car', 'car'].map((t) => { const v = VS.create(t); VS.list.push(v); return v; });
  a.durability = 100; b.durability = 0; d.durability = 10; d.status = 'out'; e.durability = 10; e.status = 'reserved';
  const stock = (cost) => { ['supplies', 'player', 'resources'].forEach((k) => Object.keys(cost).forEach((x) => { if (k === 'supplies' ? !(x in gR.state.player) && !(x in gR.state.resources) : x in gR.state[k]) gR.state[k][x] = cost[x]; })); };
  stock(Object.fromEntries(Object.keys(VS.repairAllPlan().cost).map((k) => [k, 0])));
  assert(VS.repairAllPlan().list.map((v) => v.id).join() === [b.id, a.id].join() && !VS.repairAll().ok && b.durability === 0, '全部維修：只列在車庫且受損的載具（耐久低的優先），沒有材料時不修');
  stock(VS.repairCostOf(b));
  const r1 = VS.repairAll();
  assert(r1.ok && r1.n === 1 && b.durability === VS.maxDurability(b) && a.durability === 100, `全部維修：材料只夠一台時先修耐久最低的（${r1.msg}）`);
  const costA = VS.repairCostOf(a);
  stock(costA);
  assert(VS.repairAll().n === 1 && a.durability === VS.maxDurability(a) && Object.keys(costA).every((k) => amountOfR(gR.state, k) === 0), '全部維修：材料用量和逐台維修相同');
  assert(!VS.repairAll().ok && d.durability === 10 && e.durability === 10 && c.durability === VS.maxDurability(c), '全部維修：出勤中與已指定的載具不會修');
}

// v19.17：載具上鎖
{
  const gL = Game.newGame({ playerName: 'VL', classId: 'warrior', lat: 25.03, lon: 121.56 });
  const v = gL.vehicles.create('car');
  gL.vehicles.add(v);
  assert(gL.vehicles.toggleLock(v.id).ok && v.locked, '載具上鎖');
  assert(!gL.vehicles.scrap(v.id).ok && gL.vehicles.get(v.id), '上鎖的載具不能拆解');
  gL.vehicles.toggleLock(v.id);
  assert(!v.locked && gL.vehicles.scrap(v.id).ok, '解鎖後可以拆解');
  const old = { version: 57, vehicles: [{ id: 'a', type: 'car', star: 2 }, { id: 'b', type: 'car', star: 0 }] };
  const mg = SaveManager.migrate(JSON.parse(JSON.stringify(old)));
  assert(mg.vehicles?.[0]?.locked === true && !mg.vehicles?.[1]?.locked, '遷移：已升星的載具自動上鎖');
}

// v19.18：陣地防線
const pointsOfCost = (c) => Object.entries(c).reduce((n, [k, v]) => n + ({ wood: 1, nail: 2, scrap: 2, glass: 2, bulb: 2, ironWire: 2, ironPlate: 6, switch: 6, battery: 6, hinge: 6, rebar: 6, steelPipe: 12, firingPin: 12, aluminum: 12, circuit: 12 }[k] || 1) * v, 0);
{
  const { MemoryObjects: MOP } = await import('../src/multiplayer/SharedWorld.js');
  const { SUPPLIES } = await import('../src/config/supplies.js');
  const { PosDefSystem: PDS } = await import('../src/systems/PosDefSystem.js');
  const PSIM = await import('../src/systems/posDefSim.js');
  const PCFG = await import('../src/config/posDefense.js');
  const { fieldScene, facIcon, baseIcon } = await import('../src/map/defenseArt.js');
  // 設定
  assert(PCFG.PDEF_FAC_KEYS.every((k) => PCFG.PDEF_BRANCH[k]?.length === 2 && Object.keys(PCFG.PDEF_FACS[k].cost).every((m) => SUPPLIES[m] || m === 'wood' || m === 'fuel')), '陣地防線：6 種設施都有花費與兩種 Lv3 進化');
  assert(PCFG.PDEF_WALL.hp.length === 7 && PCFG.PDEF_WALL.rows[6] === 6 && PCFG.PDEF_WALL.up.length === 5, '陣地防線：防線 6 級、Lv6 開放全部 6 排');
  assert(Object.keys(PCFG.PDEF_POINTS).every((k) => k === 'wood' || SUPPLIES[k]), '陣地防線：捐獻材料都存在');
  assert(PCFG.PDEF_CARD_KEYS.length === 9 && [1, 2, 3].every((r) => PCFG.PDEF_CARD_KEYS.filter((k) => PCFG.PDEF_CARDS[k].r === r).length === 3) && Object.keys(PCFG.PDEF_SEASON_CARD).length === 12, '陣地防線：9 種戰術卡（普通／稀有／史詩各 3）＋每月限定卡');
  // 模擬：固定種子、強度隨評分與連勝提高
  const board = (n, lv) => { const o = {}; let i = 0; const T = ['mg', 'mg', 'mg', 'fire', 'fire', 'spike', 'mine', 'fence', 'light']; for (let r = 5; r >= 0 && i < n; r -= 1) for (let c = 0; c < 7 && i < n; c += 1, i += 1) o[`${c},${r}`] = { t: T[i % T.length], lv }; return o; };
  const inp = { day: 21000, slots: board(28, 2), wallLv: 3, wallHp: 2300, base: {}, streak: 2, players: 20, cards: [{ pid: 'a', k: 'heli', trig: 'w4', lane: 'M', name: 'A' }] };
  const r1 = PSIM.simulate(inp);
  const r2 = PSIM.simulate(JSON.parse(JSON.stringify(inp)));
  assert(JSON.stringify(r1) === JSON.stringify(r2), '陣地防線：同樣的輸入算出同樣的戰鬥（所有玩家看同一場）');
  assert(r1.waves.length >= 1 && r1.waves.length <= 5 && r1.kills > 0 && r1.total === PSIM.hordeSize(2, 20), '陣地防線：戰鬥有波次與擊殺');
  assert(r1.cardKills.a > 0 && r1.events.some((e) => e[2].includes('直升機')), '陣地防線：戰術卡在指定波次發動並計入擊殺');
  assert(PSIM.hordeSize(0, 1) === 500 && PSIM.hordeSize(99, 999) === Math.round(500 * 1.8 * 1.3), '陣地防線：屍潮數量 500 起、連勝與人數加成有上限');
  assert(PSIM.hpMulOf(60, 5) > PSIM.hpMulOf(60, 0) && PSIM.hpMulOf(80, 0) > PSIM.hpMulOf(40, 0), '陣地防線：連勝越高、防線越強，屍潮越強');
  let held = 0;
  for (let d = 0; d < 12; d += 1) if (PSIM.simulate({ ...inp, day: 22000 + d, streak: 0, cards: [] }).held) held += 1;
  assert(held >= 9, `陣地防線：一般陣地 0 連勝大多守得住（${held}/12）`);
  // v19.21：設施耐久
  const hpR = PSIM.simulate({ ...inp, day: 22003, streak: 6, cards: [] });
  const hpK = Object.keys(inp.slots);
  assert(PCFG.PDEF_FAC_KEYS.every((k) => PCFG.facHpMax(k, 1) > 0 && PCFG.facHpMax(k, 5) > PCFG.facHpMax(k, 4)), '陣地防線：每種設施都有耐久，等級越高越耐打');
  assert(hpK.every((k) => hpR.facHp[k].length === hpR.waves.length + 1 && hpR.facHp[k].every((v, i, a) => v >= 0 && v <= 100 && (!i || v <= a[i - 1]))), '陣地防線：設施耐久逐波記錄且只會下降');
  assert(hpR.smashed.length > 0 && hpR.smashed.every((k) => hpR.facHp[k].at(-1) === 0 && hpR.broke[k]) && hpK.filter((k) => !hpR.smashed.includes(k)).every((k) => hpR.facHp[k].at(-1) > 0 || !hpR.broke[k]), '陣地防線：耐久歸 0 的設施當晚停用並記為受損');
  const hpHalf = PSIM.simulate({ ...inp, slots: { ...inp.slots, '3,5': { ...inp.slots['3,5'], dmg: 1 } } });
  assert(hpHalf.facHp['3,5'][0] === 50, '陣地防線：受損的設施以一半耐久開戰');
  const { facHpAt, wallAt, wavePlan, eventAt, bindSlots, zombieHp, timeAt, placeAt, replayCap, siegeY, SIEGE_END } = await import('../src/ui/posDefReplay.js');
  const bk = hpR.smashed[0]; const [bw] = hpR.broke[bk];
  const bf = eventAt(hpR, hpR.events.find((e) => e[0] === bw && e[2].includes(`第 ${+bk.split(',')[1] + 1} 排第 ${+bk.split(',')[0] + 1} 格`)));
  assert(facHpAt(hpR, bk, bw, bf) === 0 && facHpAt(hpR, bk, bw, bf - 0.05) > 0 && facHpAt(hpR, hpK[0], 0, 0) === 1 && facHpAt({}, 'x', 0, 0) === null, '陣地防線：重播血條與損壞時間一致，舊戰報不顯示');
  const TURR = await import('../src/ui/turretArt.js');
  assert(replayCap({ state: { settings: {} } }, true) === 600 && replayCap({ state: { settings: { pdLite: true } } }, true) === 120 && replayCap({ state: { settings: { pdLite: true } } }, false) === 250, '陣地防線：觀戰殭屍數量可選完整或精簡');
  // v19.27：殭屍碰到設施或防線之前不扣血，波次結束時與戰報相同
  {
    let bad = 0; let cells = 0; let walls = 0; let first = 1;
    const thin = PSIM.simulate({ ...inp, day: 22001, streak: 0, cards: [] });
    [hpR, r1, thin].forEach((rep) => bindSlots(rep, inp.slots));
    [hpR, r1, thin].forEach((rep) => [600, 120].forEach((cap) => rep.waves.forEach((W, w) => {
      const P = wavePlan(rep, w, cap);
      if (P.zs.length !== (cap >= 600 ? W.n : Math.max(6, Math.min(cap, Math.round(W.n / 2)))) || (W.wall > 0 && cap >= 600 && P.wall.length !== W.leak - (P.bossHit ? 1 : 0))) bad += 1;
      const at = (z, y) => z.ph + timeAt(z, y) * z.dur;
      const boss = (y) => (w === 4 ? ((y - PSIM.Y0) / (PSIM.YW - PSIM.Y0)) * P.bossEnd : 9);
      hpK.forEach((key) => {
        const h = rep.facHp[key]; if (!(h[w + 1] < h[w])) return;
        cells += 1;
        const [c, r] = PSIM.cellOf(key); const y = PSIM.ROWS[r] - 2;
        const t0 = Math.min(boss(y), ...P.zs.filter((z) => Math.floor(z.col) === c && (!z.dies || z.ph + z.dieAt * z.dur >= at(z, y))).map((z) => at(z, y)));
        first = Math.min(first, t0);
        if (facHpAt(rep, key, w, t0 - 0.001, cap) !== h[w] / 100 || Math.abs(facHpAt(rep, key, w, 1, cap) - h[w + 1] / 100) > 1e-9) bad += 1;
      });
      if (W.wall < W.wallBefore) {
        walls += 1;
        const t1 = Math.min(P.bossHit ? P.bossEnd : 9, ...P.wall.map((x) => x[0]));
        if (t1 > 1 || wallAt(rep, w, t1 - 0.001, cap) !== W.wallBefore || Math.abs(wallAt(rep, w, 1, cap) - W.wall) > 1e-6) bad += 1;
      }
    })));
    assert(cells > 20 && walls > 3 && bad === 0 && first > 0.3, `陣地防線：重播時殭屍碰到才扣血（設施 ${cells}、防線 ${walls}，不符 ${bad}，最早 ${first.toFixed(2)}）`);
    // v19.33：防線守住時，牆前的殭屍由砲塔在這一波結束前打倒（不會自己消失）；被突破時留到最後
    let sbad = 0; let siege = 0; let sgun = 0;
    [hpR, r1, thin].forEach((rep) => [600, 120].forEach((cap) => rep.waves.forEach((W, w) => {
      const by = {};
      wavePlan(rep, w, cap).zs.filter((z) => !z.dies).forEach((z) => {
        if (W.wall <= 0) { if (z.siege || z.hit) sbad += 1; return; }
        siege += 1;
        const at = z.ph + z.dur;
        if (!(z.siege > at && z.siege <= SIEGE_END + 1e-9)) sbad += 1;
        if (!z.gun) return;
        sgun += 1;
        const [c, r] = PSIM.cellOf(z.gun);
        if (z.hit[0] < at - 1e-9 || z.hit[1] !== z.siege || Math.hypot(PSIM.COLS[c] + 14 - z.col * 4, PSIM.ROWS[r] - siegeY(z.i)) > TURR.TURRET_RANGE[inp.slots[z.gun].t]) sbad += 1;
        (by[z.gun] = by[z.gun] || wavePlan(rep, w, cap).zs.filter((q) => q.dies && q.gun === z.gun).map((q) => q.hit)).push(z.hit);
      });
      Object.values(by).forEach((h) => { h.sort((x, y) => x[0] - y[0]); h.forEach((x, i) => { if (i && x[0] < h[i - 1][1]) sbad += 1; }); });
    })));
    assert(siege > 10 && sgun > 0 && sbad === 0, `陣地防線：牆前的殭屍會被砲塔打倒（${sgun}/${siege}，不符 ${sbad}）`);
    // 殭屍：血量只在有設施攻擊時下降，且殭屍在射程內、同一座砲塔一次只打一隻
    let zbad = 0; let shot = 0; let all = 0;
    const RG = { ...TURR.TURRET_RANGE, spike: 4, mine: 4, fence: 4 };
    const few = PSIM.simulate({ ...inp, slots: { '2,5': { t: 'mg', lv: 1 }, '4,5': { t: 'fire', lv: 1 }, '3,5': { t: 'spike', lv: 1 } }, streak: 0, cards: [] });
    bindSlots(few, { '2,5': { t: 'mg', lv: 1 }, '4,5': { t: 'fire', lv: 1 }, '3,5': { t: 'spike', lv: 1 } });
    [[hpR, inp.slots], [r1, inp.slots], [thin, inp.slots], [few, null]].forEach(([rep, sl]) => [600, 120].forEach((cap) => rep.waves.forEach((_, w) => {
      const by = {};
      wavePlan(rep, w, cap).zs.filter((z) => z.dies).forEach((z) => {
        if (sl) all += 1;
        if (!z.gun) { if ([0, 0.3, 0.6, 0.9, 1].some((f) => zombieHp(z, f) < 1)) zbad += 1; return; }
        if (sl) shot += 1;
        const t = (sl || { '2,5': { t: 'mg' }, '4,5': { t: 'fire' }, '3,5': { t: 'spike' } })[z.gun].t;
        const [c, r] = PSIM.cellOf(z.gun);
        z.hit.forEach((f) => { const { y } = placeAt(z, (f - z.ph) / z.dur); if (Math.hypot(PSIM.COLS[c] + 14 - z.col * 4, PSIM.ROWS[r] - y) > RG[t]) zbad += 1; });
        if (zombieHp(z, z.hit[0]) !== 1 || zombieHp(z, z.hit[1]) !== 0 || Math.abs(z.ph + z.dieAt * z.dur - z.hit[1]) > 1e-9) zbad += 1;
        if (t in TURR.TURRET_RANGE) (by[z.gun] = by[z.gun] || []).push(z.hit);
      });
      Object.values(by).forEach((h) => { h.sort((a, b) => a[0] - b[0]); h.forEach((x, i) => { if (i && x[0] < h[i - 1][1]) zbad += 1; }); });
    })));
    assert(zbad === 0 && shot / all > 0.9, `陣地防線：重播時殭屍被砲塔打到才扣血（${shot}/${all} 隻有安排，不符 ${zbad}）`);
  }
  // v19.21：派遣記住最近 6 支隊伍
  {
    const { rememberTeam, recentTeams, RECENT_TEAMS } = await import('../src/ui/TeamPicker.js');
    const T = (...ids) => ({ ids, vids: [], routeMode: 'road' });
    const rs = { lastTeam: T('a', 'b', 'c') };
    assert(recentTeams(rs)[0].ids.length === 3, '最近隊伍：沿用舊存檔的上次隊伍');
    rememberTeam(rs, T('d', 'e'));
    assert(!rs.lastTeam && rs.lastTeams.length === 2 && rs.lastTeams[0].ids[0] === 'd', '最近隊伍：派出第二隊後，前一隊仍保留');
    rememberTeam(rs, T('a', 'b', 'x'));
    assert(rs.lastTeams.length === 2 && rs.lastTeams[0].ids.includes('x'), '最近隊伍：一半以上成員相同時更新原本那隊');
    for (let i = 0; i < 9; i += 1) rememberTeam(rs, T(`p${i}`));
    assert(rs.lastTeams.length === RECENT_TEAMS && rs.lastTeams[0].ids[0] === 'p8' && recentTeams({}).length === 0, '最近隊伍：最多記住 6 隊，新的在前');
  }
  const st0 = { 0: 0 };
  assert(PSIM.ratingOf({ a: { lv: 2 }, b: { lv: 1, dmg: 1 } }) === 1.6 + 0.5 && st0[0] === 0, '陣地防線：受損設施評分減半');
  // 圖像
  const fsc = fieldScene(400);
  assert(fsc.w === 400 && fsc.h > 0 && /^data:image\/svg/.test(fsc.src) && fsc.proj(0, 0).length === 2, '陣地防線：戰場圖與座標換算');
  assert(PCFG.PDEF_FAC_KEYS.every((k) => [1, 2, 3].every((lv) => /fac-.+\.webp/.test(facIcon(k, lv).src))) && ['radar', 'heli', 'ammo', 'eng'].every((k) => /base-.+\.webp/.test(baseIcon(k))), '陣地防線：設施與基地建築圖示');
  // v19.23：砲塔依目標轉向
  const TUR = await import('../src/ui/turretArt.js');
  const tfs = await import('node:fs');
  assert(['mg', 'fire', 'light'].every((k) => [1, 2, 3].every((lv) => ['b', 'h'].every((x) => tfs.existsSync(new URL(`../src/assets/pdef/tur-${k}${lv}-${x}.webp`, import.meta.url))))) && TUR.isTurret('mg') && TUR.isTurret('light') && !TUR.isTurret('mine') && TUR.turretKey({ t: 'mg', lv: 5 }) === 'mg3', '陣地防線：砲塔底座與砲身圖檔齊全');
  const [ta, tleft] = TUR.turnTo(3, -3, 0.1);
  assert(Math.abs(ta - 3.1) < 1e-9 && tleft > 0.1 && TUR.turnTo(0, 0.05, 0.1)[1] === 0, '陣地防線：砲身走最短方向轉動');
  const tf = [{ id: 'a', x: 1, y: 0, hp: 1 }, { id: 'b', x: 5, y: 0, hp: 0.5 }, { id: 'c', x: 99, y: 0, hp: 0.1 }];
  assert(TUR.pickTarget(tf, 0, 0, 30, null).id === 'b' && TUR.pickTarget(tf, 0, 0, 30, 'b', { b: 9 }).id === 'b' && TUR.pickTarget(tf, 0, 0, 0.5, 'a') === null && TUR.pickTarget(tf.slice(0, 1), 0, 0, 30, 'b').id === 'a', '陣地防線：砲塔守住目標，倒下或超出射程才換');
  const tm = TUR.muzzleAt('mg1', 0, 0, 0, 0, 10, 0);
  assert(tm[0] === 12 && tm[1] < 0 && Math.abs(TUR.angleTo(5, 0)) < 1e-9, '陣地防線：砲口位置跟著角度');
  // 兩位玩家：建造、捐獻、投票、求援、修復、戰術卡、結算
  const mkP = (name, id) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    gx.world = { ...(gx.world || {}), myId: id };
    gx.state.resources.wood = 20000;
    gx.state.resources.fuel = 2000;
    gx.equipment.addSupplies({ nail: 400, scrap: 400, rebar: 40, glass: 100, steelPipe: 20, bulb: 100, ironWire: 200, battery: 40, switch: 20, firingPin: 20, ironPlate: 20 });
    return gx;
  };
  const pA = mkP('DefA', 'pdA');
  const pB = mkP('DefB', 'pdB');
  const storeP = new MOP();
  pA.shared.backend = storeP;
  pB.shared.backend = storeP;
  const now0 = PDS.times(PDS.cycle(Date.now())).start + 10 * 3600000;
  const dayP = PDS.cycle(now0);
  assert(pA.pdef.phase(now0) === 'build' && pA.pdef.phase(PDS.times(dayP).book + 1000) === 'lock' && pA.pdef.phase(PDS.times(dayP).battle + 1000) === 'live', '陣地防線：時程（建造、19:55 鎖卡、20:00 開戰）');
  assert(PDS.cycle(PDS.times(dayP).battle + 1000) === dayP + 1, '陣地防線：20:00 後的貢獻算明晚');
  assert(pA.pdef.canBuild('0,0', 'mg', now0).includes('還沒開放'), '陣地防線：防線 Lv1 只開放最靠近防線的 2 排');
  const wood0 = pA.state.resources.wood;
  let rr = await pA.pdef.build('0,5', 'mg', now0);
  assert(rr.ok && pA.pdef.state.slots['0,5']?.t === 'mg' && pA.state.resources.wood === wood0 - 60, '陣地防線：建造機槍塔並扣材料');
  assert(!(await pA.pdef.build('1,5', 'fire', now0)).ok, '陣地防線：每人每天只能建 1 座');
  assert(!(await pB.pdef.build('0,5', 'fire', now0)).ok, '陣地防線：已有設施的格子不能再蓋');
  assert((await pB.pdef.build('0,4', 'light', now0)).ok, '陣地防線：另一位玩家建造');
  assert(pA.pdef.today(now0).pts === pointsOfCost(PCFG.PDEF_FACS.mg.cost), '陣地防線：建造記入貢獻點數');
  rr = await pB.pdef.vote('0,5', 'b', now0);
  assert(!rr.ok, '陣地防線：Lv1 設施還不能投票');
  rr = await pA.pdef.donate('0,5', 1500, now0);
  assert(rr.ok && pA.pdef.state.slots['0,5'].lv === 2, '陣地防線：捐獻升級設施（Lv2）');
  const syncP = async () => { await pA.shared.poll(); await pB.shared.poll(); };
  await syncP();
  assert((await pB.pdef.vote('0,5', 'b', now0)).ok && !(await pB.pdef.vote('0,5', 'a', now0)).ok, '陣地防線：Lv2 投票進化方向（每人一票）');
  rr = await pA.pdef.donate('0,5', 4000, now0);
  assert(rr.ok && pA.pdef.state.slots['0,5'].lv === 3 && pA.pdef.state.slots['0,5'].br === 'shot', '陣地防線：升到 Lv3 依票數進化（散彈塔）');
  await syncP();
  assert((await pB.pdef.flag('0,5', now0)).ok, '陣地防線：插旗求援');
  await syncP();
  assert(pA.pdef.flags().length === 1, '陣地防線：其他玩家看得到求援旗');
  const ptsB = pB.pdef.today(now0).pts;
  assert((await pB.pdef.donate('0,5', 100, now0)).ok && pB.pdef.today(now0).pts === ptsB + 100 + PCFG.PDEF.helpBonus, '陣地防線：回應求援多記貢獻');
  const wl0 = pA.pdef.state.wall.pts;
  assert((await pA.pdef.donate('wall', 300, now0)).ok && pA.pdef.state.wall.pts === wl0 + 300, '陣地防線：捐獻防線');
  assert((await pA.pdef.donate('radar', 200, now0)).ok && pA.pdef.state.base.radar.pts === 200, '陣地防線：捐獻基地建築');
  const pk = pA.pdef.pickDonation(100);
  assert(pk.pts <= 100 && pk.pts > 90 && Object.keys(pk.use).every((k) => PCFG.PDEF_POINTS[k]), '陣地防線：自動挑選捐獻材料');
  const exK = Object.keys(pk.use)[0];
  pA.pdef.toggleEx(exK);
  const pk2 = pA.pdef.pickDonation(100);
  assert(pA.pdef.st.ex.includes(exK) && !pk2.use[exK], '陣地防線：排除的材料不會被拿去捐獻');
  pA.pdef.toggleEx(exK);
  assert(!pA.pdef.st.ex.includes(exK), '陣地防線：再點一次恢復使用該材料');
  // 一鍵支援：修復 → 補耐久 → 升級最接近的
  await pA.pdef.write((x) => { x.slots['0,4'].dmg = 1; x.slots['0,4'].fl = 'fix'; x.wall.hp -= 200; x.wall.pts = 0; return true; });
  const gap0 = PDS.wallGap(pA.pdef.state);
  const cost0 = pointsOfCost(pA.pdef.repairCost('0,4'));
  Object.keys(pA.pdef.repairCost('0,4')).forEach((k) => pA.grant({ [k]: 500 }, true));
  const near0 = PDS.nextNeed('0,4', { ...pA.pdef.state, slots: { '0,4': { ...pA.pdef.state.slots['0,4'] } } });
  const pre = pA.pdef.assistPlan(cost0 + gap0 + near0);
  assert(pointsOfCost(pre.use) === pre.total, '陣地防線：一鍵支援列出的材料包含修復花費，合計等於支援點數');
  assert(pre.fixed === 1 && pre.wall === 200 && pre.ups >= 1, '陣地防線：一鍵支援試算');
  const pa0 = pA.pdef.today(now0).pts;
  const wa0 = pA.state.resources.wood;
  rr = await pA.pdef.assist(cost0 + gap0 + near0, now0);
  assert(rr.ok && !pA.pdef.state.slots['0,4'].dmg && PDS.wallGap(pA.pdef.state) === 0 && pA.state.resources.wood <= wa0, '陣地防線：一鍵支援修復並補滿耐久');
  assert(rr.pts === pre.total && pA.pdef.today(now0).pts === pa0 + rr.pts + PCFG.PDEF.helpBonus, '陣地防線：一鍵支援記入貢獻與求援');
  const tn = PDS.totalNeed('eng', pA.pdef.state);
  pA.state.resources.wood += 200000;
  rr = await pA.pdef.donate('eng', 1e9, now0);
  assert(rr.ok && PDS.totalNeed('eng', pA.pdef.state) === 0 && pointsOfCost(rr.use) < tn + 10, '陣地防線：捐獻不會超過升到最高需要的點數');
  await pA.pdef.write((x) => { x.base.eng = { lv: 0, pts: 0 }; return true; });
  // 戰術卡
  assert(pA.pdef.claimFree(now0).ok && !pA.pdef.claimFree(now0).ok && pA.pdef.handCount() === 1, '陣地防線：每日免費普通卡');
  pA.state.player.tokens = 500;
  assert(pA.pdef.buyCard('heli', now0).ok && pA.state.player.tokens === 500 - PCFG.PDEF_CARD.price[2], '陣地防線：兌換幣換卡');
  assert(pA.pdef.book('heli', 'w4', 'M', now0).ok && !(pA.pdef.st.hand.heli > 0), '陣地防線：預約戰術卡（從手牌扣除）');
  pA.pdef.st.hand.repair = 1;
  assert(!pA.pdef.book('repair', 'low', 'M', now0).ok, '陣地防線：每晚可用張數受直升機坪等級限制');
  assert(pA.pdef.unbook(0, now0).ok && pA.pdef.st.hand.heli === 1 && pA.pdef.book('heli', 'w4', 'M', now0).ok, '陣地防線：取消預約退回手牌');
  assert(!pA.pdef.book('repair', 'low', 'M', PDS.times(dayP).book + 1000).ok, '陣地防線：19:55 後不能預約');
  pA.pdef.st.hand = { repair: 3 };
  const tk0 = pA.state.player.tokens;
  assert(pA.pdef.addCard('repair', now0) === PCFG.PDEF_CARD.overflow[1] && pA.state.player.tokens === tk0 + PCFG.PDEF_CARD.overflow[1], '陣地防線：同種卡超過 3 張換成兌換幣');
  pA.pdef.st.season = '2000-01';
  pA.pdef.checkSeason(now0);
  assert(!pA.pdef.handCount() && pA.state.player.tokens > tk0 + PCFG.PDEF_CARD.overflow[1], '陣地防線：賽季結束未用的卡換成兌換幣');
  await new Promise((r) => setTimeout(r, 0));
  await syncP();
  const cb = pA.pdef.contrib(dayP);
  assert(Object.keys(cb).length === 2 && cb.pdA?.[4]?.[0]?.[0] === 'heli', '陣地防線：當天貢獻與預約寫進共用資料');
  // 20:00 結算
  const tB = PDS.times(dayP).battle + 2000;
  assert(pA.pdef.busy(tB), '陣地防線：結算前鎖住操作');
  await pA.pdef.settle(tB);
  const repP = pA.pdef.report(dayP);
  assert(repP && repP.day === dayP && pA.pdef.state.day === dayP && repP.rank.length === 2, '陣地防線：20:00 後第一位上線的玩家寫入戰報');
  const { battleSlots } = await import('../src/ui/posDefReplay.js');
  const bs0 = battleSlots(repP, {});
  const nowSl = { ...pA.pdef.state.slots, '6,0': { t: 'mg', lv: 5 } };
  assert(Object.keys(bs0).length && Object.keys(bs0).join() === Object.keys(repP.facHp).join() && !battleSlots(repP, nowSl)['6,0'] && Object.entries(bs0).every(([k, f]) => f.t === repP.slots[k][0] && f.lv === repP.slots[k][1]), '陣地防線：重播用開戰當下的設施與等級');
  assert(!battleSlots({ facHp: repP.facHp }, nowSl)['6,0'], '陣地防線：舊戰報重播排除戰後新建的設施');
  await syncP();
  await pB.pdef.settle(tB);
  assert(JSON.stringify(pB.pdef.report(dayP)) === JSON.stringify(repP), '陣地防線：其他玩家讀到同一份戰報');
  assert(pA.pdef.state.streak === (repP.held ? 1 : 0), '陣地防線：守住連勝 +1、失守歸零');
  const meat0 = pA.state.resources.meat || 0;
  pA.pdef.claim(PDS.times(dayP).battle + 60000);
  assert(!pA.pdef.st.done.includes(dayP), '陣地防線：戰鬥播完前不發獎勵');
  const sup0 = JSON.stringify(pA.state.supplies);
  pA.pdef.claim(PDS.times(dayP).end + 1000);
  assert(pA.pdef.st.done.includes(dayP) && JSON.stringify(pA.state.supplies) !== sup0 && (pA.state.reports || []).some((x) => String(x.poiName).includes('陣地防線')), '陣地防線：播完後發放防線補給箱與報告');
  assert(!repP.held || pA.pdef.handCount() > 0, '陣地防線：守住後抽戰術卡');
  pA.pdef.claim(PDS.times(dayP).end + 2000);
  assert(pA.pdef.st.done.filter((d) => d === dayP).length === 1 && (pA.state.resources.meat || 0) >= meat0, '陣地防線：獎勵只發一次');
  // v19.36：每月重置、補償與名次加成
  {
    const { SharedWorld: SWr } = await import('../src/multiplayer/SharedWorld.js').catch(() => ({}));
    assert(Boolean(SWr), '陣地防線：共用資料模組存在');
    const at = (iso) => Date.parse(`${iso}+08:00`);
    const t1 = at('2027-01-01T11:00:00');
    const gr = Game.newGame({ playerName: 'RS', classId: 'warrior', lat: 25, lon: 121 });
    const day1 = PDS.cycle(t1);
    const old = { ...PDS.fresh(), wall: { lv: 5, hp: 900, pts: 50 }, streak: 7, day: day1 - 1,
      slots: { '0,5': { t: 'mg', lv: 2, pts: 9, bh: 'x' }, '0,1': { t: 'fire', lv: 4, pts: 3, br: 'jet', dmg: 1, bh: 'y', bn: 'Y' }, '1,3': { t: 'light', lv: 1 }, '1,4': { t: 'spike', lv: 1 } } };
    old.base.radar = { lv: 6, pts: 1 }; old.base.ammo = { lv: 1, pts: 1 };
    await gr.shared.update(PCFG.PDEF.kind, 's', () => ({ data: old }), { lat: null, lon: null });
    gr.pdef.st.today = { day: day1, pts: 1050, built: 1, help: 1, cards: [] };
    gr.pdef.st.season = '2027-01';
    await gr.pdef.checkReset(at('2027-01-01T19:57:00'));
    assert(gr.pdef.state.streak === 7, '每月重置：開戰前後不重置');
    const w0 = gr.state.resources.wood; const s0 = gr.state.inventory.supplies?.scrap ?? 0;
    await gr.pdef.checkReset(t1);
    const r1 = gr.pdef.state;
    assert(r1.streak === 0 && r1.wall.lv === 3 && r1.wall.hp === PCFG.PDEF_WALL.hp[3] && r1.base.radar.lv === 4 && r1.base.ammo.lv === 0, '每月重置：連勝歸零，防線與基地降 2 級');
    const open1 = gr.pdef.openRows(r1);
    assert(Object.keys(r1.slots).length === 2 && Object.values(r1.slots).every((s) => s.lv === 1 && !s.dmg && !s.br && !s.pts) && Object.entries(r1.slots).some(([k, s]) => k[0] === '0' && s.t === 'fire' && s.bn === 'Y') && r1.slots['1,4'] && Object.keys(r1.slots).every((k) => open1.includes(Number(k.split(',')[1]))), '每月重置：每列留等級最高的 1 座降為 Lv1，且在開放的排');
    gr.pdef.refundReset(t1);
    assert(gr.state.resources.wood - w0 === 400 && gr.pdef.today(t1).built === 0 && gr.pdef.today(t1).pts === 1050, `每月重置：第一次補償當天付出並可重新建造（木材 +${gr.state.resources.wood - w0}）`);
    gr.pdef.refundReset(t1); await gr.pdef.checkReset(t1);
    assert(gr.state.resources.wood - w0 === 400 && s0 >= 0, '每月重置：只補償一次');
    // 拆除：只能拆自己蓋的 Lv2 以下，開戰前後不能拆
    const mine = gr.pdef.short();
    await gr.pdef.write((x) => { x.slots['2,5'] = { t: 'mg', lv: 2, bh: mine }; x.slots['3,5'] = { t: 'mg', lv: 3, bh: mine }; x.day = day1; return true; });
    const no = [await gr.pdef.demolish('1,4', t1), await gr.pdef.demolish('3,5', t1), await gr.pdef.demolish('2,5', at('2027-01-01T19:57:00'))];
    assert(no.every((x) => !x.ok), '拆除：別人的、Lv3 以上、開戰前後都不能拆');
    assert((await gr.pdef.demolish('2,5', t1)).ok && !gr.pdef.state.slots['2,5'] && gr.pdef.state.slots['3,5'], '拆除：自己蓋的 Lv2 以下可以拆');
    // 下個月：只退當天建造的材料
    const t2 = at('2027-02-01T00:10:00');
    await gr.pdef.write((x) => { x.day = PDS.cycle(t2) - 1; x.streak = 3; return true; });
    gr.pdef.st.today = { day: PDS.cycle(t2), pts: 9000, built: 1, bl: ['mg'], help: 0, cards: [] };
    const w1 = gr.state.resources.wood;
    await gr.pdef.checkReset(t2); gr.pdef.refundReset(t2);
    assert(gr.pdef.state.streak === 0 && gr.pdef.state.wall.lv === 1 && gr.state.resources.wood - w1 === PCFG.PDEF_FACS.mg.cost.wood, '每月重置：之後只退回當天建造的材料');
    // 前一晚還沒結算時先等結算
    await gr.pdef.write((x) => { x.sn = '2027-01'; x.streak = 2; x.day = PDS.cycle(t2) - 2; return true; });
    await gr.pdef.checkReset(t2);
    assert(gr.pdef.state.streak === 2, '每月重置：前一晚沒結算前先不重置');
    const box = (rank, held) => { let n = 0; for (let i = 0; i < 300; i += 1) { const o = gr.grant; gr.grant = (x) => { Object.entries(x).forEach(([k, v]) => { if (k !== 'x') n += v; }); return {}; }; gr.pdef.grantReward(30000 + i, { day: 30000 + i, held, streak: 0, kills: 10, total: 10 }, { rank, n: 20, score: 1, kills: 1, share: 0.1 }); gr.grant = o; } return n; };
    const [b1, b15, bl] = [box(1, true), box(15, true), box(1, false)];
    assert(b1 > b15 * 1.2 && bl < b15 * 0.5, '陣地防線：補給箱依名次加成，失守較少');
  }
  // 失守：防線剩一半、部分設施受損
  const lose = pA.pdef.computeReport(dayP + 1, { ...PDS.fresh(), slots: { '0,5': { t: 'light', lv: 1 }, '1,5': { t: 'fence', lv: 1 } }, wall: { lv: 1, hp: 300, pts: 0 }, streak: 4 }, {});
  assert(!lose.held, '陣地防線：防線太弱會失守');
  // v19.29：貢獻依佔比計分
  const sl2 = { '3,5': { t: 'mg', lv: 2, bh: 'x' }, '4,5': { t: 'light', lv: 2, bh: 'y' }, '3,3': { t: 'fence', lv: 1, bh: 'y', dmg: 1 }, '4,3': { t: 'spike', lv: 1, bh: 'z' } };
  const sm2 = PSIM.simulate({ day: dayP, slots: sl2, wallLv: 3, base: {}, streak: 0, players: 2, cards: [] });
  assert(sm2.facDmg['3,5'] > 0 && sm2.facDmg['4,5'] > 0 && sm2.facDmg['4,3'] > 0, '陣地防線：探照燈與尖刺分到輔助戰果');
  const rk2 = PDS.rankOf([['p1', ['甲', 9000, 0, 0, [], 'x']], ['p2', ['乙', 1000, 1, 0, [], 'y']]], sl2, sm2);
  const sc2 = Object.fromEntries(rk2.map((x) => [x[0], x]));
  assert(sc2.x[4][0] === 360 && sc2.y[4][0] === 40 && sc2.y[4][2] === Math.round((2.5 / 4.5) * 400) && Math.abs(rk2.reduce((t, x) => t + x[2], 0) - 1000) <= 3, '陣地防線：捐獻 400、戰果 200、建築 400 依佔比分配，受損的設施算一半');
  const rk3 = PDS.rankOf([['p1', ['甲', 50, 0, 0, [], 'x']]], {}, { facDmg: {}, cardDmg: {} });
  assert(rk3[0][2] === 1000, '陣地防線：沒有人有戰果與建築時，捐獻佔全部分數');
  // v19.30：戰術卡有發動就加戰果分、下一場暫時名次
  const cd2 = (k, trig) => PSIM.simulate({ day: dayP, slots: sl2, wallLv: 3, base: {}, streak: 0, players: 2, cards: [{ pid: 'y', k, trig, lane: 'M' }] });
  assert([['repair', 10], ['flare', 10], ['barrier', 10], ['heli', 15], ['mortar', 15], ['rearm', 15], ['lure', 20], ['gas', 20], ['airmg', 20], ['season', 20]].every(([k, n]) => cd2(k, 'w1').cardPts.y === n), '陣地防線：每種戰術卡發動後都依稀有度加分');
  const e2 = [['p1', ['甲', 9000, 0, 0, [], 'x']], ['p2', ['乙', 1000, 1, 0, [], 'y']]];
  const sr = cd2('barrier', 'w1');
  const rowY = (r) => PDS.rankOf(e2, sl2, r).find((x) => x[0] === 'y');
  assert(rowY(sr)[4][1] === rowY({ ...sr, cardPts: {} })[4][1] + 10 && rowY(sr)[2] === rowY({ ...sr, cardPts: {} })[2] + 10, '陣地防線：戰術卡加分另外加在戰果與總分');
  const strong = PSIM.simulate({ day: dayP, slots: {}, wallLv: 20, base: {}, streak: 0, players: 0, cards: [] });
  assert(!Object.keys(strong.cardPts).length, '陣地防線：沒有發動戰術卡就沒有加分');
  const nx2 = PDS.rankOf(e2, sl2, {}, {}, false);
  assert(nx2.every((x) => x[4][1] === 0 && x[2] === x[4][0] + x[4][2] && x[4][0] <= 400), '陣地防線：還沒開戰的暫時名次只算捐獻與建築');
  // 存檔遷移
  const mgP = SaveManager.migrate({ version: 58 });
  assert(mgP.pdef && typeof mgP.pdef === 'object', '遷移：陣地防線存檔欄位');
  assert(Array.isArray(mgP.seenIntros) && !mgP.seenIntros.length, '遷移：舊存檔沒看過新玩法介紹（更新後第一次登入會顯示）');
}

// ---------- v19.24：屍鬥大競技場 ----------
{
  const { ZombieArenaSystem: ZAS } = await import('../src/systems/ZombieArenaSystem.js');
  const { ZARENA, ZORDER_KEYS, ZULTS, zArenaReward } = await import('../src/config/zombieArena.js');
  const { fight, fillOrders } = await import('../src/systems/zombieArenaSim.js');
  const { ZSPECIES_KEYS: SPK } = await import('../src/config/zombiePen.js');
  const { MemoryObjects: MOA } = await import('../src/multiplayer/SharedWorld.js');
  assert(SPK.every((k) => ZULTS[k]) && zArenaReward(1).tokens > zArenaReward(2).tokens && zArenaReward(24).meat > 0 && zArenaReward(9).to === 16, '大競技場：每個種類都有絕招、名次獎勵完整');
  const mkA = (name) => {
    const gx = Game.newGame({ playerName: name, classId: 'warrior', lat: 25.03, lon: 121.56 });
    gx.state.map.pois = fillPois([], 25.03, 121.56);
    gx.shelter.establish(gx.state.map.pois.find((p) => gx.shelter.canEstablish(p).ok));
    gx.shelter.maxLevel = (k) => (k === 'zombiePen' ? 3 : 1);
    return gx;
  };
  const a = mkA('ArA'); const b = mkA('ArB'); const st = new MOA();
  a.shared.backend = st; b.shared.backend = st;
  if (a.zarena.me() === b.zarena.me()) { a.world = { ...(a.world || {}), myId: 'pA' }; b.world = { ...(b.world || {}), myId: 'pB' }; }
  const tick0 = () => new Promise((r) => setTimeout(r, 0));
  const sync = async () => { await a.shared.poll(); await b.shared.poll(); };
  const day = ZAS.day(Date.now()) + 1;
  const T = ZAS.times(day);
  const t1 = T.open + 10 * 3600000;
  const za = a.zpen.make('danger', 'school', t1); const za2 = a.zpen.make('danger', 'school', t1); const zb = b.zpen.make('danger', 'factory', t1);
  a.zpen.st.list.push(za, za2); b.zpen.st.list.push(zb);
  assert(a.zarena.phase(t1) === 'signup' && a.zarena.phase(T.lock) === 'bet' && a.zarena.phase(T.betEnd) === 'wait' && a.zarena.phase(T.start) === 'live' && a.zarena.phase(T.end) === 'done', '大競技場時程');
  assert(a.zrace.signup(za2.id, t1).ok && !a.zarena.signup(za2.id, {}, t1).ok, '已報名殭屍競賽的殭屍不能同時報名大競技場');
  assert(a.zarena.signup(za.id, { tac: 2, spot: 7 }, t1).ok, '報名大競技場');
  await tick0(); await sync();
  assert(b.zarena.signup(zb.id, { tac: 0, spot: 7 }, t1).ok, '另一位玩家報名'); await tick0(); await sync();
  assert(!a.zrace.signup(za.id, t1).ok && a.zarena.lockedId() === za.id, '已報名大競技場的殭屍不能報名殭屍競賽');
  assert(!a.zarena.cancel(T.lock).ok && !a.zarena.signup(za.id, {}, T.lock).ok, '大競技場：截止後不能報名或取消');
  const ga = a.zarena.groups(day); const gb = b.zarena.groups(day);
  assert(ga.length === 1 && ga[0].list.length === ZARENA.size && new Set(ga[0].list.map((e) => e.spot)).size === ZARENA.size && new Set(ga[0].list.map((e) => e.name)).size === ZARENA.size, '大競技場：補滿 24 隻，位置與名字不重複');
  assert(JSON.stringify(ga.map((x) => x.list.map((e) => [e.key, e.spot]))) === JSON.stringify(gb.map((x) => x.list.map((e) => [e.key, e.spot]))), '大競技場：兩位玩家分場相同');
  // 指令：鎖定前可改、鎖定後不收
  const lk = ZAS.orderLock(day, 2);
  assert(a.zarena.nextOrder(lk - 1000) === 2 && a.zarena.nextOrder(lk) === 3 && a.zarena.nextOrder(T.end) === -1, '大競技場：每階段開始前 15 秒鎖定指令');
  assert(a.zarena.order('hunt', true, lk - 5000).ok, '大競技場：下指令'); await tick0(); await sync();
  assert(!a.zarena.order('hunt', false, T.end).ok, '大競技場：結束後不能下令');
  const ia = ga[0].list.findIndex((e) => e.mine);
  assert(a.zarena.orders(day, 0)[ia].join() === '2,2,4,4,4,4' && b.zarena.orders(day, 0)[ia].join() === '2,2,4,4,4,4', '大競技場：沒下令時用報名的打法，下令後沿用，其他玩家也看得到');
  assert(fillOrders([null, 9, 'x', 1], 3).join() === '3,3,3,1,1,1', '大競技場：不合法的指令略過');
  const ra = a.zarena.result(day, 0); const rb = b.zarena.result(day, 0);
  assert(JSON.stringify(ra) === JSON.stringify(rb) && ra.frames.length === ZARENA.phases * ZARENA.ticks + 1 && [...ra.rank].sort((x, y) => x - y).every((x, i) => x === i + 1), '大競技場：兩位玩家算出同樣的過程與名次');
  assert(ra.frames.at(-1).e.every((e, i) => Math.abs(e[7] - ra.pts[i]) <= ZARENA.size), '大競技場：即時積分與最後積分一致');
  // 毒氣圈與指令無關（才能預告下一圈）
  assert(ra.boxes.map((x) => x.length).join() === '0,2,2,2,2,0' && ra.boxes.every((bs, ph) => bs.every(([x, y]) => { const [zx, zy, r0] = ra.zones[ph]; const d = Math.hypot(x - zx, y - zy) / r0; return d > 0.49 && d < 0.86; })), '大競技場：第 2～5 階段各有 2 箱補給，在安全圈內偏外側');
  const alt = fight(ga[0].list, ga[0].list.map(() => [1, 1, 1, 1, 1, 1]), `ar:${day}:0`, { light: true });
  assert(JSON.stringify(alt.zones) === JSON.stringify(ra.zones), '大競技場：毒氣圈位置不受指令影響');
  assert(ZORDER_KEYS.join() === 'hunt,roam,hold,supply', '大競技場：指令順序不可更動（共用資料存索引）');
  // 下注
  const c = mkA('ArC'); c.shared.backend = st; c.world = { ...(c.world || {}), myId: 'pC' }; await c.shared.poll();
  c.state.player.coins = 50000; const tb = T.lock + 60000;
  assert(!c.zarena.bet(0, ga[0].list[0].key, 'top8', 1000, T.lock - 1000).ok && !c.zarena.bet(0, ga[0].list[0].key, 'top8', 1000, T.betEnd).ok, '大競技場下注：只能在 17:00～21:20');
  assert(c.zarena.odds(day, 0) === null && !c.zarena.bet(0, ga[0].list[0].key, 'top8', 100, tb).ok, '大競技場下注：賠率算完前不能下注');
  for (let k = 0; k < 4000 && !c.zarena.odds(day, 0); k += 1) await new Promise((r) => setTimeout(r, 10));
  const od = c.zarena.odds(day, 0);
  assert(od?.length === ZARENA.size && od.every((o) => o.win >= o.top3 && o.top3 >= o.top8 && o.top8 >= 1.05 && o.win <= 50), '大競技場下注：賠率合理');
  const iw = ra.rank.indexOf(1); const il = ra.rank.indexOf(24); const kw = ga[0].list[iw].key; const kl = ga[0].list[il].key;
  assert(c.zarena.bet(0, kw, 'win', 5000, tb).ok && c.zarena.bet(0, kl, 'top8', 1000, tb).ok && c.state.player.coins === 44000, '大競技場下注：扣款');
  assert(!c.zarena.bet(0, kw, 'win', 5000, tb).ok && !c.zarena.bet(0, kw, 'constructor', 100, tb).ok && !c.zarena.bet(0, 'x', 'win', 100, tb).ok, '大競技場下注：超過額度或選項不合法時拒絕');
  const ct = c.state.player.tokens || 0;
  const rc = c.zarena.settle(T.end + 5000);
  assert(rc?.ar && Math.abs((c.state.player.tokens || 0) - ct - 5 * od[iw].win) < 0.01 && !c.zarena.bets(day).length && c.zarena.settle(T.end + 9000) === null, '大競技場下注：押中拿兌換幣，只結算一次');
  // 押自己的殭屍：名次獎勵與下注各自結算
  a.state.player.coins = 5000; a.zarena.oddsMemo = { sig: a.zarena.memo.sig, by: { [`${a.zarena.memo.sig}|0`]: { res: od } } };
  const own = a.zarena.bet(0, ga[0].list[ia].key, 'top8', 1000, tb);
  assert(own.ok && a.state.player.coins === 4000 && a.zarena.betTotal(day) === 1000, '大競技場下注：可以押自己的殭屍');
  const ownWin = ra.rank[ia] <= 8 ? od[ia].top8 : 0;
  // 寵物卡片自訂順序
  {
    const P = c.pets; const L = P.st.list; const sp = P.roll('danger'); L.splice(0, L.length, ...['x', 'y', 'z'].map((id) => ({ ...sp, id })));
    const ids = () => P.list.map((x) => x.id).join('');
    assert(P.move('z', 'x') && ids() === 'zxy' && P.move('z', 'y', true) && ids() === 'xyz' && !P.move('x', 'x') && !P.move('q', 'x'), '寵物卡片：可以自訂順序');
  }
  // 結算
  assert(a.zarena.settle(T.end - 1000) === null, '大競技場：結束前不結算');
  const tk = a.state.player.tokens || 0; const xp0 = [za.lv, za.xp || 0].join();
  const rp = a.zarena.settle(T.end + 5000);
  const rank = ra.rank[ia];
  assert(rp?.ar && Math.abs((a.state.player.tokens || 0) - tk - zArenaReward(rank).tokens - ownWin) < 0.01 && !a.zarena.bets(day).length && [za.lv, za.xp || 0].join() !== xp0, '大競技場：依名次發獎勵與經驗');
  assert(a.zarena.settle(T.end + 9000) === null && !a.zarena.lockedId(), '大競技場：只結算一次');
  assert(a.zpen.restDays(za, T.end + 5000) === 2 && !a.zarena.signup(za.id, {}, T.open + 86400000 + 3600000).ok && !a.zrace.canSignup(za, T.open + 86400000 + 3600000) === false && a.zarena.signup(za.id, {}, T.open + 3 * 86400000 + 3600000).ok, '大競技場：出賽後休息 2 天才能再出賽');
  const rr = ZAS.fromReplay(JSON.parse(JSON.stringify(rp.ar)));
  assert(JSON.stringify(rr.res.rank) === JSON.stringify(ra.rank) && !ZAS.canReplay({ ...rp.ar, v: 0 }), '大競技場：戰報重播與當時結果相同，舊規則的重播不提供');
  assert(SaveManager.migrate({ version: 60 }).zarena, '遷移：大競技場存檔欄位');
}

// v19.27：探索戰鬥時間到但隊伍還站著＝未分勝負；全倒才算戰敗
{
  const run = (foe) => {
    const d = Game.newGame({ playerName: 'DR', classId: 'scout', lat: 25, lon: 121 });
    d.state.map.pois = fillPois([], 25, 121);
    d.shelter.establish(d.state.map.pois.find((p) => d.shelter.canEstablish(p).ok));
    setHour(d, 10);
    const ex = d.exploration; const lead = d.survivors.leader(); lead.level = 40;
    const poi = d.state.map.pois.find((p) => !d.shelter.baseAtPoi(p.id) && p.type === 'residential');
    const sim = d.combat.simulate.bind(d.combat);
    let phase = 'road'; let max = 0;
    d.combat.simulate = (sv, en, o) => { if (phase === 'road') return sim(sv, [], o); max = o.maxTime; return sim(sv, en.map((e) => ({ ...e, ...foe })), o); };
    const st = ex.start(poi.id, [lead.id], 5);
    const { exp } = st;
    const ctx = ex.exploreContext(exp);
    const ap = ex.atPhase.bind(ex); ex.atPhase = (c, at) => ({ ...ap(c, at), zoneMul: 1e9, carry: 1e6 }); // 必定遇敵、背包不會滿
    exp.cp = { total: 2, done: 0, searchMs: 60000, stock: { resources: { food: 100 }, itemMul: 0, empty: false }, remaining: { food: 100 }, gained: {}, items: [], blueprints: [], vehicles: [], events: [], kills: 0, xp: 0, failed: false, stopped: false, overflow: {} };
    phase = 'search';
    ex.checkpoint(exp, ctx, 1);
    return { cp: exp.cp, max, b: d.state.battles[0] };
  };
  const dr = run({ hp: 1e9, maxHp: 1e9, atk: 0 });
  assert(dr.max === 180 && dr.b.duration >= 179 && dr.b.draw && dr.b.left > 0 && !dr.b.victory, `探索戰鬥上限 180 秒，時間到記為未分勝負（${dr.b.duration} 秒，剩 ${dr.b.left}）`);
  assert(!dr.cp.failed && !dr.cp.stopped && dr.cp.gained.food >= 30 && dr.cp.events.some((x) => x.includes('時間到')), `未分勝負：物資不減半、繼續搜索（${dr.cp.gained.food}，${dr.cp.events.join("｜")}）`);
  const ko = run({ hp: 1e9, maxHp: 1e9, atk: 1e7 });
  assert(ko.cp.failed && ko.cp.stopped && !ko.b.left && !ko.b.draw && ko.cp.events.some((x) => x.includes('全倒')), '隊伍全倒：維持戰敗、停止搜索');
}

// v19.27.1：道路缺口補上、路口不落在河裡、舊存檔的據點跟著地點移動
{
  const rd = await import('../src/map/roads.js');
  const net = rd.roadNet();
  const inside = [...net.nodes.values()].filter((n) => n.x > 0 && n.y > 0 && n.x < rd.WORLD_W && n.y < rd.WORLD_H);
  assert(inside.every((n) => rd.riverDist([n.x, n.y]) > 30), '路口都在岸上，不會沿著河走');
  const a = rd.fromM(1805, 1406); const b = rd.fromM(989, 1771);
  const r = rd.roadRoute(a, b);
  assert(r.road && r.lengthM < 1300, `河西南側的小路接通（${Math.round(r.lengthM)} 公尺）`);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let far = 0; let n = 0; let max = 0;
  while (n < 400) {
    const p = [60 + rnd() * (rd.WORLD_W - 120), 60 + rnd() * (rd.WORLD_H - 120)]; const q = [60 + rnd() * (rd.WORLD_W - 120), 60 + rnd() * (rd.WORLD_H - 120)];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < 300 || d > 1200) continue;
    const k = rd.roadRoute(rd.fromM(...p), rd.fromM(...q)).lengthM / d;
    n += 1; if (k > 2) far += 1; max = Math.max(max, k);
  }
  assert(far / n < 0.1 && max < 4, `繞路超過兩倍的路線不到一成（${far}/${n}，最多 ${max.toFixed(1)} 倍）`);
  const { generateWorldPois } = await import('../src/map/WorldGen.js');
  const poi = generateWorldPois()[10];
  const gm = Game.newGame({ playerName: 'MV', classId: 'scout', lat: 25, lon: 121 });
  gm.state.map.pois = fillPois([], 25, 121);
  gm.shelter.establish(gm.state.map.pois.find((p) => gm.shelter.canEstablish(p).ok));
  const sv61 = JSON.parse(JSON.stringify(gm.state));
  Object.assign(sv61, { version: 61 }); Object.assign(sv61.bases[0], { poiId: poi.id, lat: 1, lon: 1 });
  const mv = SaveManager.migrate(sv61);
  assert(mv.bases[0].lat === poi.lat && mv.bases[0].lon === poi.lon, '遷移：據點跟著所在地點移動');
}

// 地圖：避難所頭上的圍牆耐久長條
{
  const { wallBar } = await import('../src/map/wallBar.js');
  assert(wallBar(1) === null && wallBar(1, true).pct === 100, '圍牆長條：全滿時不顯示，屍潮來襲時一定顯示');
  assert(wallBar(0.82).tone === 'ok' && wallBar(0.55).tone === 'mid' && wallBar(0.29).tone === 'low', '圍牆長條：依耐久換顏色');
  assert(wallBar(0.55).pct === 55 && wallBar(0).pct === 0 && wallBar(-1).pct === 0 && wallBar(NaN).pct === 0, '圍牆長條：長度等於剩餘耐久');
}

{
  // v19.28.1：地圖面板轉呼叫的視窗函式都有匯入（漏匯入時點地圖圖示會沒有反應）
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/panels/MapPanel.js', import.meta.url), 'utf8');
  const used = [...src.matchAll(/^ {4}(open[A-Z]\w*)\(this[,)]/gm)].map((m) => m[1]);
  const imported = [...src.matchAll(/^import \{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(' as ').pop()));
  const miss = used.filter((f) => !imported.includes(f) && !src.includes(`function ${f}(`));
  assert(used.length >= 4 && !miss.length, `地圖圖示的視窗都已接上（${used.length} 個${miss.length ? `，缺 ${miss.join('、')}` : ''}）`);
}

{
  // v19.27.1：限時清單（世界王、空投、地圖事件）
  const { limitedList } = await import('../src/ui/EventModeView.js');
  const now = 1e12;
  const at = (id, km, x = {}) => ({ id, lat: 25 + km / 111, lon: 121.5, landAt: now - 1, npcAt: now + 6e5, expireAt: now + 9e5, ...x });
  const drops = [at('far', 2), at('taken', 0.1), at('near', 0.5), at('fall', 1, { landAt: now + 6e4 * 5 })];
  const fake = {
    shelter: { primary: () => ({ lat: 25, lon: 121.5 }) },
    worldBoss: { active: () => ({ id: 'b', name: '惡鬼', lat: 25.03, lon: 121.5, end: now + 3 * 3600000 }) },
    airdrop: { list: () => drops, status: (d) => ({ state: d.id === 'taken' ? 'taken' : d.landAt > now ? 'falling' : 'landed' }) },
  };
  const l = limitedList(fake, now);
  assert(l.map((x) => x.id).join() === 'b,near,fall,far', '限時清單：世界王在最前，空投由近到遠，被拿走的不列');
  assert(l[0].time === '3 時' && l[1].time === '10 分' && l[2].time === '5 分後', '限時清單：剩餘時間與降落時間');
  assert(limitedList({}, now).length === 0, '限時清單：沒有事件時是空的');
  // v19.28.1：次數用完的標註已完成、排到最後；隊伍還在路上不算
  const { mevListHtml } = await import('../src/ui/EventModeView.js');
  const { MapEventSystem: ME } = await import('../src/systems/MapEventSystem.js');
  const evs = [at('m1', 0.1, { type: 'migrate' }), at('c1', 0.2, { type: 'caravan' }), at('x1', 0.3, { type: 'crash' })].map((e) => ({ ...e, end: now + 6e5 }));
  const me = { list: () => evs, migratePos: (e) => e, st: { used: ['m1', 'c1'], tries: { n1: 2 } }, team: null, myTeam(e) { return this.team === e.id; }, triesUsed(e) { return this.st.tries[e.id] || 0; }, usedUp: ME.prototype.usedUp };
  fake.mapEvents = me;
  fake.worldBoss.usedUp = () => true;
  const l2 = limitedList(fake, now);
  assert(l2.slice(-3).map((x) => x.id).join() === 'b,m1,c1' && l2.filter((x) => x.done).length === 3, `限時清單：次數用完的排到最後（${l2.map((x) => x.id).join()}）`);
  const html = mevListHtml({ game: fake, mevOpen: true }, now);
  assert(html.includes('限時 4 ') && (html.match(/已完成/g) || []).length === 2 && html.includes('次數用完'), '限時清單：標註已完成，數量只算還能參加的');
  me.team = 'm1';
  assert(!me.usedUp(evs[0]) && me.usedUp(evs[1]) && me.usedUp({ id: 'n1', type: 'nest' }) && !me.usedUp({ id: 'n2', type: 'nest' }), '隊伍還在路上不算完成；巢穴用完次數才算');
  // 地圖圖示：次數用完變淡；隊伍還在路上（封鎖區撤離前）不變淡，次數恢復後變回原色
  const { eventPins } = await import('../src/ui/EventModeView.js');
  const nowP = Date.UTC(2026, 11, 20, 1); // 巢穴次數每輪恢復的規則已生效
  const gP = Game.newGame({ playerName: 'DM', classId: 'scout', lat: 25, lon: 121 });
  const wb = { id: 'wb1', name: '骷髏王', icon: 'x', lat: 25, lon: 121, start: nowP - 1e6, end: nowP + 1e7 };
  const bz = { id: 'bz1', lat: 25, lon: 121, close: nowP + 1e6 };
  const slotEnd = (ME.slotOf(nowP) + 1) * 2 * 3600000;
  const ne = { id: 'ne1', type: 'nest', slot: ME.slotOf(nowP), lat: 25, lon: 121, start: nowP - 1000, end: nowP + 1e6 };
  const ca = { ...ne, id: 'ca1', type: 'caravan' };
  gP.worldBoss.active = () => wb; gP.worldBoss.status = () => ({ state: 'active', pct: 0.5 });
  gP.blockade.current = () => bz; gP.blockade.zoneName = () => '危險區';
  gP.mapEvents.list = () => [ne, ca]; gP.mapEvents.upcoming = () => []; gP.mapEvents.status = () => ({ state: 'active', pct: 0.5 });
  const dims = (t = nowP) => eventPins(gP, t).filter((x) => ['wb1', 'bz1', 'ne1', 'ca1'].includes(x.id) && x.dim).map((x) => x.id).join();
  assert(dims() === '', '地圖：還有次數的事件是原色');
  gP.worldBoss.st.tries.wb1 = gP.worldBoss.maxTries(wb); gP.blockade.st.used.push('bz1'); gP.mapEvents.st.used = ['ca1']; gP.mapEvents.st.tries[gP.mapEvents.triesKey(ne, nowP)] = 2;
  assert(dims() === 'wb1,bz1,ne1,ca1', `地圖：次數用完的事件變淡（${dims()}）`);
  assert(dims(slotEnd + 1) === 'wb1,bz1,ca1', '地圖：巢穴次數恢復後變回原色');
  gP.state.expeditions = [{ id: 'q1', kind: 'boss', bossId: 'wb1', memberIds: [] }, { id: 'q2', kind: 'bz', bz: { id: 'bz1', round: 1 }, memberIds: [], startAt: nowP }, { id: 'q3', kind: 'mev', mev: { id: 'ca1' }, memberIds: [] }];
  assert(dims() === 'ne1', `地圖：隊伍還在路上不變淡（${dims()}）`);
  gP.state.expeditions[0].bossResult = { dmg: 1 }; gP.state.expeditions[1].bz.done = true; gP.state.expeditions[2].mev.done = true;
  assert(dims() === 'wb1,bz1,ne1,ca1', '地圖：隊伍打完後變淡');
}

{
  // v19.33：搜索經驗依區域風險，並依這趟實際搜索的比例給
  const { ExplorationSystem: ES, SEARCH_XP_ZONE: SZ } = await import('../src/systems/ExplorationSystem.js');
  const { zoneAt: zAt } = await import('../src/config/zones.js');
  const order = ['safe', 'normal', 'alert', 'danger', 'lethal', 'abyss'];
  assert(order.every((z, i) => SZ[z] > 0 && (i === 0 || SZ[z] >= SZ[order[i - 1]])), '搜索經驗：倍率隨風險不降低');
  const run = (zone, left) => {
    const gx = Game.newGame({ playerName: 'SX', classId: 'warrior', lat: 25, lon: 121 });
    const ex = gx.exploration;
    const poi = generateWorldPoisSX().find((q) => zAt(q.lat, q.lon).id === zone && ex.checkpointCount(q) >= 2);
    ex.poi = () => poi;
    const full = ex.searchXp(poi);
    const n = ex.checkpointCount(poi);
    gx.poiShare.blockerAt = () => null;
    gx.poiShare.view = () => ({ gen: 0, empty: false, until: 0, by: null, occ: [], left: left ? { res: { scrap: 5 }, done: left === 'all' ? n : 1, total: n } : null });
    const now = Date.now();
    const exp = { id: 'sx', kind: 'explore', poiId: poi.id, memberIds: ['leader'], startAt: now - 2e6, travelMs: 1000, searchMs: 1000, endAt: now - 1e6 };
    ex.runCheckpoints(exp, exp.startAt + 1000);
    const cp = exp.cp;
    cp.done = cp.total; // 不跑隨機事件，直接算搜完
    let got = 0;
    gx.survivors.gainXp = (sv, x) => { got += x; };
    ex.markVisited(exp, poi, cp, true);
    return { full, got, n };
  };
  const { generateWorldPois: generateWorldPoisSX } = await import('../src/map/WorldGen.js');
  order.forEach((z) => { const r = run(z); assert(r.got === r.full && r.full > 0, `搜索經驗：${z} 搜完整棟拿全部（${r.got}/${r.full}）`); });
  const part = run('abyss', 'one');
  assert(part.got === Math.max(1, Math.round(part.full * ((part.n - 1) / part.n))), `搜索經驗：接手搜到一半只算自己搜的部分（${part.got}/${part.full}）`);
  assert(run('abyss', 'all').got === 0, '搜索經驗：只撿剩餘物資沒有搜索經驗');
  assert(ES.searchShare({ done: 2, total: 2 }) === 1, '搜索經驗：更新前出發的隊伍照常結算');
}

// v19.35：網頁版 App：安裝設定、圖示、快取程式
{
  const { readFileSync: rf, existsSync: ex } = await import('node:fs');
  const at = (f) => new URL(`../${f}`, import.meta.url);
  const mf = JSON.parse(rf(at('public/manifest.webmanifest'), 'utf8'));
  const size = (f) => { const b = rf(at(`public/${f}`)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
  assert(mf.display === 'standalone' && mf.start_url === './' && mf.icons.every((i) => ex(at(`public/${i.src}`)) && size(i.src) === i.sizes) && ['192x192', '512x512'].every((z) => mf.icons.some((i) => i.sizes === z && i.purpose === 'any')), 'App：安裝設定與圖示尺寸正確');
  const { deviceOs } = await import('../src/ui/AppInstall.js');
  assert(deviceOs({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }) === 'ios' && deviceOs({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }) === 'ios' && deviceOs({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0 }) === 'pc' && deviceOs({ userAgent: 'Mozilla/5.0 (Linux; Android 15)' }) === 'android', 'App：安裝說明切到玩家的裝置');
  // 快取程式：只處理頁面與 assets，頁面一律先連線
  const on = {}; const store = new Map(); const asked = []; let net = true;
  const cache = { match: async (k) => store.get(k), put: async (k, v) => { store.set(k, v); }, keys: async () => [...store.keys()].map((url) => ({ url })), delete: async (r) => store.delete(r.url) };
  const scope = { location: 'https://x.test/g/sw.js', addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
  const get = async (u) => { asked.push(u.url || u); if (!net) throw new Error('offline'); return { ok: true, status: 200, type: 'basic', n: asked.length, clone() { return this; } }; };
  const code = rf(at('src/pwa/sw.js'), 'utf8').replace('__SW_VERSION__', 't').replace('__SW_FILES__', '["a.js"]');
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', code)(scope, { open: async () => cache }, get);
  const ask = async (url, mode = 'cors', method = 'GET') => { let out = null; const w = []; on.fetch({ request: { url, mode, method, headers: { has: () => false } }, respondWith: (x) => { out = x; }, waitUntil: (x) => w.push(x) }); const r = await out; await Promise.all(w); return r; };
  await ask('https://x.test/g/assets/a.js'); await ask('https://x.test/g/assets/a.js');
  assert(asked.length === 1, 'App：圖片與程式存過就不再下載');
  await ask('https://x.test/g/', 'navigate'); await ask('https://x.test/g/', 'navigate');
  assert(asked.length === 3, 'App：每次開啟都先向伺服器拿最新的頁面');
  net = false;
  assert((await ask('https://x.test/g/', 'navigate'))?.ok, 'App：連不上時使用上次的頁面');
  assert(await ask('https://x.test/g/version.json?t=1') === null && await ask('https://db.test/rest/v1/saves') === null && await ask('https://x.test/g/assets/a.js', 'cors', 'POST') === null, 'App：版本檢查、存檔與多人資料不快取');
  store.set('https://x.test/g/assets/old.js', {});
  let act; on.activate({ waitUntil: (x) => { act = x; } }); await act;
  assert(!store.has('https://x.test/g/assets/old.js') && store.has('https://x.test/g/assets/a.js') && store.has('https://x.test/g/'), 'App：更新後清掉舊版檔案');
}

// v19.36：槍械製造上限 9，超過的退還材料
{
  const { researchCost: rcG, RESEARCH: RG } = await import('../src/config/research.js');
  const d = JSON.parse(JSON.stringify(Game.newGame({ playerName: 'GC', classId: 'warrior', lat: 25, lon: 121 }).state));
  const w0 = d.resources.wood; d.version = 62; d.research.levels.c_gun = 11;
  d.research.active = { id: 'c_gun', level: 12, startAt: 0, endAt: Date.now() + 1e7, cost: rcG('c_gun', 12) };
  d.research.queue = [{ id: 'c_gun', level: 13, cost: rcG('c_gun', 13) }, { id: 'c_cost', level: 1, cost: rcG('c_cost', 1) }];
  const m = SaveManager.migrate(d);
  const want = [10, 11, 12, 13].reduce((a, l) => a + rcG('c_gun', l).wood, 0);
  assert(RG.c_gun.maxLevel === 9 && m.research.levels.c_gun === 9 && !m.research.active && m.research.queue.length === 1, '存檔 63：槍械製造降回 Lv9，進行中與排隊的取消');
  assert(Math.abs(m.resources.wood - w0 - want) <= 2, `存檔 63：槍械製造多升的材料全額退還（木材 ${m.resources.wood - w0} / ${want}）`);
}

// v19.36：收藏冊與車庫的 N（還沒查看）
{
  const gn = Game.newGame({ playerName: 'NN', classId: 'warrior', lat: 25, lon: 121 });
  const { COLLECTIBLES: CN, COLLECT: CC } = await import('../src/config/collectibles.js');
  const C = gn.collect; const ids = Object.keys(CN);
  const a = ids[0]; const b = ids.find((i) => CN[i].building !== CN[a].building);
  C.st[a] = 1;
  assert(C.fresh().length === 0, 'N：更新前就有的蒐集品不標');
  C.add(a); C.add(b); C.add(b);
  assert(C.fresh().join() === [a, b].join() && C.fresh(CN[b].building).join() === b, 'N：新發現與升星都標，同一件只算一次');
  assert(C.view(CN[a].building).join() === a && C.fresh().join() === b, 'N：點開那種建築後取消，其他的保留');
  C.view(CN[b].building); C.st[b] = CC.maxStar; C.add(b);
  assert(C.fresh().length === 0, 'N：滿星換成金錢不標');
  const vs = gn.vehicles; const n0 = vs.freshCount(); const v = vs.create('bicycle');
  vs.isFull = () => false; vs.add(v);
  assert(n0 === 0 && vs.freshCount() === 1, 'N：新取得的載具標 N');
  vs.view(v.id);
  assert(vs.freshCount() === 0 && !('isNew' in v), 'N：點選載具後取消');
}

if (failures) {
  console.error(`\n${failures} 項檢查失敗`);
  process.exit(1);
}
console.log(`✓ 全部通過（擊殺 ${g.state.stats.siegeKills}，探索事件 ${reports[0].events.length}）`);

