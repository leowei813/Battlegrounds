import {
  BROADCAST, TRADE_POST, bcEarlyMs, bcCmAdd, bcRepMul, bcRallyMul,
} from './broadcast.js';
import { materialize, tierFromLevel } from './supplies.js';
import { REBIRTH } from './rebirth.js';
import { PET } from './pets.js';
import { ZPEN } from './zombiePen.js';
import {
  MAX_LEVEL, timeCurve, costCurve, hardMul, HARD_PLAIN, HARD_MAT,
} from './leveling.js';

/**
 * 避難所設施。
 * cost(level) 回傳升到 level 所需資源；time(level) 回傳秒數。
 * effect(level) 只描述數值，實際套用在 ShelterSystem / ResourceSystem。
 */
/** 升級成本隨等級快速成長（每級 ×1.8），高等級需要大量探索物資 */
const scale = (base, level, growth = 1.8) =>
  Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Math.round(v * costCurve(level, growth) * hardMul(level, HARD_PLAIN))]));

export const FACILITY_MAX_LEVEL = MAX_LEVEL;

/**
 * 升級費用：木材、燃料等依等級快速成長；抽象的金屬／布料／藥品換算成具體零件與布料，
 * 等級越高越需要高階零件（數量成長較慢，但高階零件難找）。
 */
const MAT_KEYS = ['metal', 'cloth', 'medicine'];
const mat = (key, tags, base, lv) => {
  const plain = scale(Object.fromEntries(Object.entries(base).filter(([k]) => !MAT_KEYS.includes(k))), lv);
  const abstract = Object.fromEntries(Object.entries(base).filter(([k]) => MAT_KEYS.includes(k)).map(([k, v]) => [k, v * costCurve(lv, 1.3) * hardMul(lv, HARD_MAT)]));
  return materialize({ ...plain, ...abstract }, { tier: tierFromLevel(lv, FACILITY_MAX_LEVEL), tags, key });
};

/** 生產設施每級的每小時產量（生產只是輔助，主要物資需靠探索） */
export const FARM_FOOD = 7;
/** 伐木場每級每小時產出木材（產量低，比不上直接探索樹林） */
export const LUMBER_WOOD = 4;
/** 工作台每級每小時產出（木材，以及少量基礎零件） */
export const WORKBENCH = { wood: 3, nail: 0.5, screw: 0.5 };

/** 修繕圍牆：每名修繕人員每秒修復的耐久，與每點耐久消耗的材料 */
/** 圍牆修繕：每點耐久的材料（每單位材料修復量比以前多約 30%） */
export const REPAIR = { hpPerSec: 1.8, cost: { wood: 0.07, nail: 0.0045, scrap: 0.0023 } };

/** 前哨站只有防禦功能，只能建造這些設施 */
export const OUTPOST_FACILITIES = ['wall', 'watchtower'];

export const FACILITIES = {
  wall: {
    name: '圍牆', icon: '🧱', startLevel: 1,
    desc: '避難所的生命線。提升耐久與減傷。',
    cost: (lv) => mat('wall', ['struct'], { wood: 80, metal: 40 }, lv),
    effectText: (lv) => `耐久 ${wallMaxHp(lv)}，減傷 ${Math.round(10 + lv * 3)}%`,
  },
  warehouse: {
    name: '消耗品倉庫', icon: '📦', startLevel: 1,
    desc: '存放食物、木材等消耗品，提高消耗品上限。',
    cost: (lv) => mat('warehouse', ['struct'], { wood: 100, metal: 30, cloth: 30 }, lv),
    effectText: (lv) => `消耗品上限 ${storageCap(lv)}`,
  },
  itemStore: {
    name: '物品倉庫', icon: '🗄️', startLevel: 1,
    desc: '存放裝備等物品，每升一級增加物品格子。',
    cost: (lv) => mat('itemStore', ['struct'], { wood: 90, metal: 50, cloth: 20 }, lv),
    effectText: (lv) => `物品格子 ${itemStoreSlots(lv)} 格`,
  },
  watchtower: {
    name: '探照燈', icon: '🔦', startLevel: 0,
    desc: '照亮據點四周，提高防禦設施的傷害、擴大警戒範圍與屍潮防禦範圍，也讓探索隊在遭遇戰中更容易搶到先手。',
    cost: (lv) => mat('watchtower', ['struct', 'mech'], { wood: 90, metal: 55 }, lv),
    effectText: (lv) => `防禦設施傷害 +${lv * 6}%，警戒範圍 +${lv * 3} 公尺、屍潮防禦範圍擴大，探索遭遇戰先手率 +${lv * 4}%`,
  },
  farm: {
    name: '農場', icon: '🌾', startLevel: 0,
    desc: '持續生產食物。',
    cost: (lv) => mat('farm', ['struct', 'mech'], { wood: 70, cloth: 20 }, lv),
    effectText: (lv) => `食物 +${lv * FARM_FOOD}/時`,
  },
  generator: {
    name: '發電機', icon: '⚡', startLevel: 0,
    desc: '消耗燃料，提升所有生產與防禦塔效率。',
    cost: (lv) => mat('generator', ['elec', 'mech'], { metal: 100, fuel: 30 }, lv),
    effectText: (lv) => `全生產 +${lv * 6}%，耗燃料 ${lv * 2}/時`,
  },
  lumberMill: {
    name: '伐木場', icon: '🪓', startLevel: 0,
    desc: '持續砍伐產出少量木材（產量不高，大量木材仍需到樹林探索）。',
    cost: (lv) => mat('lumberMill', ['mech', 'struct'], { wood: 40, metal: 40, cloth: 10 }, lv),
    effectText: (lv) => `木材 +${lv * LUMBER_WOOD}/時`,
  },
  dormitory: {
    name: '宿舍', icon: '🛏️', startLevel: 0,
    desc: '倖存者的住處。沒有宿舍最多只能有 3 人，每升一級可多住 1 人，Lv7 住滿 10 人；之後升級提升居住品質：休息回復加快、食物消耗減少，Lv10、Lv15 招募候選人各 +1。',
    cost: (lv) => mat('dormitory', ['struct'], { wood: 90, metal: 25, cloth: 45 }, lv),
    effectText: (lv) => dormEffectText(lv),
  },
  exchange: {
    name: '交易所', icon: '🏪', startLevel: 0,
    desc: '建好才能使用交易市場（與其他玩家即時成交）與商隊收購單（每天用高於黑市的價格收購材料）。每升一級：刊登筆數 +1、黑市回收價 +1%、收購價提高；掛單期限 3 天起（Lv15 7 天），收購單每 3 級 +1 張。',
    cost: (lv) => mat('exchange', ['struct', 'elec'], { wood: 110, metal: 50, cloth: 30 }, lv),
    effectText: (lv) => (lv > 0 ? `賣出、收購各 ${lv + 1} 筆・掛單 ${TRADE_POST.listDays(lv)} 天・🚚 商隊收購單每天 ${TRADE_POST.orders(lv)} 張（黑市回收價 ×${TRADE_POST.priceMul(lv).toFixed(1)}）・黑市回收價 +${Math.round(lv * TRADE_POST.buybackPct * 100)}%` : '尚未建造'),
  },
  broadcast: {
    name: '廣播塔', icon: '📡', startLevel: 0,
    desc: '無線電中心：可以發起集結（好友派隊參加），並與 NPC 委託、地圖情報連動。等級越高效果越多：委託數量、提早看到限時事件與空投、屍潮預警、集結戰力等（見「各級效果」）。',
    cost: (lv) => mat('broadcast', ['elec', 'struct'], { wood: 90, metal: 80, cloth: 20 }, lv),
    effectText: (lv) => broadcastEffectText(lv),
  },
  cellar: {
    name: '地窖', icon: '🕳️', startLevel: 0,
    desc: '藏起一部分食物、木材、燃料、金錢，以及每種零件與布料：數量在地窖容量以內的部分不會被掠奪或損失（NPC、玩家、屍潮都搶不走）。另外每級提高食物、木材、燃料的倉庫上限；屍潮突破圍牆時，等級最高的幾位駐守者會撤進地窖，不會受傷。',
    cost: (lv) => mat('cellar', ['struct'], { wood: 90, metal: 30, cloth: 15 }, lv),
    effectText: (lv) => `倉庫上限 +${Math.round(cellarStoragePct(lv) * 100)}%・屍潮突破時 ${cellarShelter(lv)} 位駐守者撤進地窖・食物、木材、燃料各藏 ${cellarCap(lv)}、金錢 ${cellarCoins(lv)}、零件與布料每種藏 ${cellarMatCap(lv)}`,
  },
  petHouse: {
    name: '寵物屋', icon: '🐾', startLevel: 0,
    desc: '收養探索時遇到的流浪動物。寵物跟著倖存者出門：戰鬥型提高戰力，探索型提高物資、探索速度與運載量。Lv1 可以養 2 隻，每升一級 +1 隻；每隻每小時吃 🥫1。',
    cost: (lv) => mat('petHouse', ['struct'], { wood: 80, metal: 25, cloth: 40 }, lv),
    effectText: (lv) => (lv > 0 ? `可以養 ${PET.cap(lv)} 隻寵物` : '尚未建造：不能收養寵物'),
  },
  zombiePen: {
    name: '殭屍圈養欄', icon: '🧟', startLevel: 0,
    desc: '收容探索時用🪤捕捉籠抓到的殭屍，用🍖腐肉餵食、訓練培養，之後可以參加殭屍競賽。Lv1 可以養 3 隻，每升一級 +1 隻。也可以把食物加工成腐肉。',
    cost: (lv) => mat('zombiePen', ['struct'], { wood: 90, metal: 35, cloth: 30 }, lv),
    effectText: (lv) => (lv > 0 ? `可以養 ${ZPEN.cap(lv)} 隻殭屍` : '尚未建造：不能收容殭屍'),
  },
  clinic: {
    name: '醫療站', icon: '🏥', startLevel: 0,
    desc: '在據點內休息的倖存者會慢慢回復生命，等級越高回復越快。沒有醫療站不會自然回復；主要還是要靠藥品治療。',
    cost: (lv) => mat('clinic', ['struct', 'elec'], { wood: 70, metal: 40, cloth: 50, medicine: 10 }, lv),
    effectText: (lv) => (lv > 0 ? `休息回復每分鐘 ${(clinicRegen(lv) * 100).toFixed(2)}% 生命（約 ${Math.round(1 / clinicRegen(lv))} 分鐘回滿）` : '尚未建造：不會自然回復'),
  },
  workbench: {
    name: '工作台', icon: '🛠️', startLevel: 0,
    desc: '拆解廢料產出木材/金屬/布料，並可製作裝備。',
    cost: (lv) => mat('workbench', ['mech', 'struct'], { wood: 80, metal: 70 }, lv),
    effectText: (lv) => `木 +${lv * WORKBENCH.wood}、釘子與螺絲各 +${lv * WORKBENCH.nail}/時，可製作 Lv${lv * 5} 裝備`,
  },
  rebirth: {
    name: '脫胎換骨還你漂漂重生器', icon: '🧬', startLevel: 0, req: { researchCenter: REBIRTH.labReq },
    desc: `花金幣重新洗鍊倖存者的六項素質（不保證變好），洗完可選擇「快樂重生」或「還你原形」。可用「就是要鎖你」鎖住素質不改變：Lv1 可鎖 1 種、Lv6 起可鎖 2 種；每升一級費用 −${Math.round(REBIRTH.facDiscount * 100)}%。需要研究中心 Lv${REBIRTH.labReq}。`,
    cost: (lv) => mat('rebirth', ['elec', 'mech'], { wood: 100, metal: 70, cloth: 30, medicine: 25 }, lv),
    effectText: (lv) => (lv > 0 ? `可鎖 ${REBIRTH.lockSlots(lv)} 種素質・洗鍊費用 −${Math.round(lv * REBIRTH.facDiscount * 100)}%` : '尚未建造'),
  },
  researchCenter: {
    name: '研究中心', icon: '🔬', startLevel: 0,
    desc: '解鎖研究，等級越高可研究的科技越多、速度越快。',
    cost: (lv) => {
      const c = mat('researchCenter', ['elec'], { wood: 130, metal: 100, cloth: 50, medicine: 15 }, lv);
      // 第 1 級降低電線與燈泡需求，讓研究較早開放
      if (lv === 1) ['wire', 'bulb'].forEach((k) => { if (c[k]) c[k] = Math.max(1, Math.round(c[k] * 0.6)); });
      return c;
    },
    effectText: (lv) => `研究速度 +${lv * 10}%，可研究第 ${Math.min(4, Math.ceil(lv / 2))} 階`,
  },
};

/** 施工秒數 */
/** 施工秒數：Lv1 40 秒、Lv6 約 7 分、Lv10 約 11 小時、Lv15 約 20 天 */
export const facilityBuildTime = (lv) => Math.round(40 * timeCurve(lv, 1.6, 2.522));

export const wallMaxHp = (lv) => 400 + lv * 350 + lv * lv * 40;
/** 消耗品上限：Lv6 以後成長加快，配合高等級的升級費用 */
export const storageCap = (lv) => 600 + lv * 700 + lv * lv * 120 + (lv > 6 ? 1500 * (lv - 6) ** 2 : 0);
/** 物品倉庫格子：Lv1 30 格，每升一級 +13（裝備與材料共用） */
export const itemStoreSlots = (lv) => 30 + Math.max(0, lv - 1) * 13;
export const housingCap = (lv) => 3 + lv * 2;
/** 地窖容量：每種基礎物資（食物、木材、燃料）可藏的數量；金錢另計 */
/** 地窖提高倉庫上限（食物、木材、燃料）：每級 +2% */
export const cellarStoragePct = (lv) => (lv > 0 ? 0.02 * lv : 0);
/** 屍潮突破時可撤進地窖的駐守者人數：Lv1 1 人，每 2 級多 1 人（Lv15 8 人） */
export const cellarShelter = (lv) => (lv > 0 ? 1 + Math.floor((lv - 1) / 2) : 0);
/** v18.4：地窖容量大幅提高（食物、木材、燃料 ×20、金錢 ×100、零件與布料 ×30） */
export const cellarCap = (lv) => (lv > 0 ? 20 * (60 * lv + 15 * lv * lv) : 0);
export const cellarCoins = (lv) => (lv > 0 ? 100 * (50 * lv + 10 * lv * lv) : 0);
/** 地窖容量：每一種零件與布料可藏的數量（屍潮突破時不會損失） */
export const cellarMatCap = (lv) => (lv > 0 ? 30 * (4 * lv + Math.floor((lv * lv) / 3)) : 0);
/** 宿舍可住人數（含領袖）：沒有宿舍最多 3 人，每升一級 +1 */
export const dormCap = (lv) => Math.min(DORM_FULL_CAP, 3 + Math.max(0, lv));
/** 宿舍住滿的等級：之後升級改為提升居住品質 */
export const DORM_FULL_CAP = 12; // v14：最多 12 人（宿舍 Lv9 住滿）
export const DORM_FULL_LV = DORM_FULL_CAP - 3;
/** 宿舍住滿之後（Lv10～15）的居住品質：休息回復加快、食物消耗減少、Lv10／Lv15 招募候選人 +1（滿級效果與 v13 相同） */
export const DORM_COMFORT = { regenPerLv: 0.08, foodPerLv: 0.16 / 6, boardLevels: [10, 15] };
const comfortLv = (lv) => Math.max(0, lv - DORM_FULL_LV);
export const dormRegenBonus = (lv) => comfortLv(lv) * DORM_COMFORT.regenPerLv;
export const dormFoodReduce = (lv) => comfortLv(lv) * DORM_COMFORT.foodPerLv;
export const dormBoardAdd = (lv) => DORM_COMFORT.boardLevels.filter((x) => lv >= x).length;
/** 宿舍效果說明 */
export function dormEffectText(lv) {
  const cap = dormCap(lv);
  if (lv <= DORM_FULL_LV) return `可住 ${cap} 人（含領袖）${lv === DORM_FULL_LV ? '・已達最高人數，之後升級提升居住品質' : ''}`;
  const parts = [`可住 ${cap} 人（已達最高）`, `休息回復 +${Math.round(dormRegenBonus(lv) * 100)}%`, `食物消耗 −${Math.round(dormFoodReduce(lv) * 100)}%`];
  const add = dormBoardAdd(lv);
  if (add) parts.push(`招募候選人 +${add}`);
  return parts.join('・');
}
/** 醫療站：在據點休息時每分鐘回復最大生命的比例（沒有醫療站不會自然回復） */
export const clinicRegen = (lv) => (lv > 0 ? (0.002 + 0.0015 * (lv - 1)) * 3 : 0); // v15.11：回復速度 ×3

/** v18.4：廣播塔目前的效果（已開啟的項目） */
export function broadcastEffectText(lv) {
  if (lv <= 0) return '尚未建造';
  const out = [`集結最多 ${Math.min(BROADCAST.rallyMax, lv + 1)} 支隊伍`, `同時 ${lv >= 10 ? 3 : lv >= 5 ? 2 : 1} 個集結`];
  if (bcCmAdd(lv)) out.push(`每日委託 +${bcCmAdd(lv)}`);
  if (bcEarlyMs(lv)) out.push(`限時事件與空投提早 ${bcEarlyMs(lv) / 60000} 分鐘`);
  if (lv >= BROADCAST.reroll) out.push('換委託 +1 次');
  if (lv >= BROADCAST.siegeWarn) out.push('屍潮預警');
  if (bcRepMul(lv) > 1) out.push(`委託聲望 +${Math.round((bcRepMul(lv) - 1) * 100)}%`);
  if (lv >= BROADCAST.active) out.push('同時進行委託 +1');
  if (bcRallyMul(lv) > 1) out.push(`集結戰力 +${Math.round((bcRallyMul(lv) - 1) * 100)}%`);
  return out.join('・');
}
