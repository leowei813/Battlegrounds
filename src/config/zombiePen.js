import { RARITIES } from './equipment.js';

/**
 * v19.4：殭屍圈養（第一版：捕捉與培養；競賽與下注在下一版）。
 *  - 探索搜完地點時，帶著 🪤 捕捉籠就有機會抓到殭屍，先放進「待收容」名單（1 小時內決定收容或放生）
 *  - 殭屍有種類（各自擅長的能力與種族特性）、品級（能力上限）、四項能力的素質 S～D（成長速度）
 *  - 🍖 腐肉餵食、訓練、陪練、吞噬融合、💉 突變血清、🧴 防腐劑；腐化度滿了會自然死亡，留下殭屍核心
 */
export const ZPEN = {
  maxLevel: 30,
  /** 圈養欄容量：Lv1 3 隻，每級 +1 */
  cap: (lv) => (lv > 0 ? lv + 2 : 0),
  /** 待收容保留時間、上限 */
  pendingMs: 3600 * 1000,
  pendingMax: 5,
  /** 腐肉：打倒殭屍每隻、屍潮守城每隻 */
  meatPerKill: 0.5,
  meatPerSiegeKill: 0.1,
  /** 餵食：每塊腐肉的經驗、每隻每天上限；變異組織 */
  meatXp: 20,
  feedDaily: 30,
  tissueXp: 200,
  tissueDaily: 3,
  /** 圈養欄加工：🥫50＋粗布 2 → 🍖5 */
  process: { food: 50, coarse: 2, meat: 5 },
  /** 捕捉籠、防腐劑、突變血清的配方 */
  cageCost: { scrap: 100, ironWire: 100, coarse: 50 },
  antiCost: { gauze: 5, fuel: 20 },
  serumCost: { tissue: 10, antibiotic: 2 },
  /** 訓練：每小時腐肉、經驗、能力點；陪練加成；訓練能力點上限（每項） */
  trainHours: [1, 2, 3, 4],
  trainMeatPerHour: 2,
  trainXpPerHour: 100,
  trainPtPerHour: 1,
  spar: { mainMul: 1.5, partnerXp: 0.5 },
  trainMax: 15,
  /** 腐化：壽命（天，捕獲時隨機）、每劑防腐劑延長天數、每隻最多幾劑 */
  lifeDays: [30, 45],
  antiDays: 3,
  antiMax: 5,
  /** 突變血清：每隻最多幾劑（傳奇 +1） */
  serumMax: 3,
  /** 吞噬融合：主殭屍得到被吞者累積經驗的比例、每品級額外經驗、繼承素質機率（同種類／不同種類） */
  fuseXpPct: 0.5,
  fuseRarityXp: 500,
  inherit: { same: 0.5, other: 0.25 },
  /** 殭屍核心的經驗（依死亡殭屍品級） */
  coreXp: { common: 1000, uncommon: 2000, rare: 3500, epic: 5500, legendary: 8000 },
  /** 捕捉機率（每搜完一個地點，需要捕捉籠） */
  capture: { safe: 0.03, normal: 0.04, alert: 0.05, danger: 0.06, lethal: 0.07, abyss: 0.08 },
};

export const ZSTATS = {
  spd: { name: '速度', icon: '💨' },
  sta: { name: '耐力', icon: '🫀' },
  bur: { name: '爆發', icon: '⚡' },
  fer: { name: '兇性', icon: '😈' },
};
export const ZSTAT_KEYS = Object.keys(ZSTATS);

/** 素質：成長速度（S 最快） */
export const ZAPT = { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 };
export const ZAPT_KEYS = ['D', 'C', 'B', 'A', 'S'];
/** 捕獲時素質的機率 */
export const ZAPT_ODDS = { S: 5, A: 15, B: 30, C: 30, D: 20 };

/** 品級：能力上限（滿級、素質 S、偏好 ×1 時） */
export const ZRARITY = {
  common: { cap: 60 },
  uncommon: { cap: 70 },
  rare: { cap: 80 },
  epic: { cap: 90 },
  legendary: { cap: 100 },
};
export const ZRARITY_KEYS = Object.keys(ZRARITY);
export const zRarityName = (r) => RARITIES[r]?.name || r;
export const zRarityColor = (r) => RARITIES[r]?.color || '#9e9e9e';

/** 捕獲品級（依區域） */
export const ZRARITY_ODDS = {
  safe: { common: 60, uncommon: 30, rare: 9, epic: 1, legendary: 0 },
  normal: { common: 52, uncommon: 33, rare: 12, epic: 2.8, legendary: 0.2 },
  alert: { common: 42, uncommon: 35, rare: 17, epic: 5, legendary: 1 },
  danger: { common: 32, uncommon: 35, rare: 22, epic: 9, legendary: 2 },
  lethal: { common: 24, uncommon: 34, rare: 26, epic: 12.5, legendary: 3.5 },
  abyss: { common: 16, uncommon: 32, rare: 30, epic: 17, legendary: 5 },
};

/**
 * 種類：bias 四項能力偏好（×），trait 種族特性（競賽時生效），pois 常見捕捉地點（權重 ×3）。
 * 變異體的偏好在捕獲時隨機決定（2 項 ×1.25、1 項 ×0.75）。
 */
export const ZSPECIES = {
  walker: {
    name: '普通殭屍', bias: { spd: 1, sta: 1, bur: 1, fer: 1 }, pois: ['residential', 'shop'],
    trait: { name: '穩定', icon: '🧱', desc: '不容易摔倒' },
  },
  infected: {
    name: '感染者', bias: { spd: 1.3, sta: 0.75, bur: 1, fer: 0.95 }, pois: ['school', 'supermarket'],
    trait: { name: '短跑型', icon: '🏁', desc: '前 2 段加速' },
  },
  tank: {
    name: '坦克屍', bias: { spd: 0.9, sta: 1.3, bur: 0.75, fer: 1.05 }, pois: ['factory', 'warehouse'],
    trait: { name: '不倒翁', icon: '🪨', desc: '被咬不會受傷' },
  },
  berserker: {
    name: '狂暴者', bias: { spd: 1, sta: 0.8, bur: 1, fer: 1.3 }, pois: ['police', 'gasStation'],
    trait: { name: '撕咬', icon: '🦷', desc: '撞到旁邊的殭屍時讓對方減速' },
  },
  climber: {
    name: '爬牆者', bias: { spd: 1, sta: 0.95, bur: 1.3, fer: 0.8 }, pois: ['garage', 'recycling'],
    trait: { name: '抄近路', icon: '🧗', desc: '第 3 段有機率直接超前' },
  },
  night: {
    name: '夜魔', bias: { spd: 1.2, sta: 0.75, bur: 1.2, fer: 0.85 }, pois: ['forest'], nightOnly: true,
    trait: { name: '夜行', icon: '🌙', desc: '夜晚的比賽額外加速' },
  },
  mutant: {
    name: '變異體', bias: null, pois: ['hospital', 'pharmacy'],
    trait: { name: '不穩定', icon: '🧬', desc: '每場比賽隨機一項能力大增或大減' },
  },
  armored: {
    name: '裝甲殭屍', bias: { spd: 0.75, sta: 1.3, bur: 0.9, fer: 1.25 }, pois: ['military'], only: true,
    trait: { name: '鐵甲', icon: '🛡️', desc: '不會受傷、不會死，休息只要 1 天' },
  },
};
export const ZSPECIES_KEYS = Object.keys(ZSPECIES);

/** 升到下一級需要的經驗 */
export const zXpToNext = (lv) => Math.round(30 * lv ** 1.4);

export const ZNAMES = ['阿怪', '小綠', '咬咬', '鐵皮', '疾風', '老腐', '黑皮', '大嘴', '歪頭', '跛腳', '阿呆', '肉球', '刺蝟', '影子', '餓鬼', '爛牙', '跳跳', '鈍刀', '石頭', '夜貓'];

/** 新材料（不佔物品倉庫，放在圈養欄） */
export const ZITEMS = {
  cage: { name: '捕捉籠', icon: '🪤' },
  tissue: { name: '變異組織', icon: '🧠' },
  anti: { name: '防腐劑', icon: '🧴' },
  serum: { name: '突變血清', icon: '💉' },
};
/** 變異組織來源 */
export const TISSUE = {
  boss: 1,
  nest: { top: 5, other: 2 },
  worldBoss: { gold: 5, silver: 3, bronze: 2 },
  airdrop: { danger: 1, lethal: 2, abyss: 3 },
};
