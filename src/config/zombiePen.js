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
  meatPerKill: 0.25,
  meatPerSiegeKill: 0.05,
  /** v19.14：離線防守（夜間自動防禦）每隻擊殺 */
  meatPerOfflineKill: 0.02,
  /** 餵食：每塊腐肉的經驗、每隻每天上限；變異組織 */
  meatXp: 20,
  feedDaily: 30,
  tissueXp: 200,
  tissueDaily: 3,
  /** 圈養欄加工：🥫50＋粗布 2 → 🍖5 */
  process: { food: 50, coarse: 2, meat: 5 },
  /** 捕捉籠、防腐劑、突變血清的配方 */
  cageCost: { scrap: 100, ironWire: 100, coarse: 50 },
  cageBuyDaily: 10, // v19.5：黑市每天最多買 10 個捕捉籠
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
  inheritMax: 2, // v19.6：每隻一輩子最多透過融合繼承 2 次素質
  /** 殭屍核心的經驗（依死亡殭屍品級） */
  coreXp: { common: 1000, uncommon: 2000, rare: 3500, epic: 5500, legendary: 8000 },
  /** 捕捉機率（每搜完一個地點，需要捕捉籠） */
  capture: { safe: 0.03, normal: 0.04, alert: 0.05, danger: 0.06, lethal: 0.07, abyss: 0.08 },
  /** v19.14：訓練上限隨等級提高（Lv1 +5 → 滿級 +trainMax） */
  trainMin: 5,
};

/** v19.14：這個等級每項能力的訓練上限 */
export const zTrainCap = (lv) => Math.round(ZPEN.trainMin + (ZPEN.trainMax - ZPEN.trainMin) * (Math.max(1, Math.min(ZPEN.maxLevel, lv || 1)) - 1) / (ZPEN.maxLevel - 1));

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
 * 變異體的偏好在捕獲時隨機決定（2 項 ×1.15、1 項 ×0.85、1 項 ×0.9）。
 */
export const ZSPECIES = {
  walker: {
    name: '普通殭屍', bias: { spd: 1, sta: 1, bur: 1, fer: 1 }, pois: ['residential', 'shop'],
    trait: { name: '穩定', icon: '🧱', desc: '不容易摔倒' },
  },
  infected: {
    name: '感染者', bias: { spd: 1.25, sta: 0.75, bur: 1, fer: 0.95 }, pois: ['school', 'supermarket'],
    trait: { name: '短跑型', icon: '🏁', desc: '前 2 段加速' },
  },
  tank: {
    name: '坦克屍', bias: { spd: 0.95, sta: 1.3, bur: 0.75, fer: 1.05 }, pois: ['factory', 'warehouse'],
    trait: { name: '不倒翁', icon: '🪨', desc: '被咬不會受傷' },
  },
  berserker: {
    name: '狂暴者', bias: { spd: 1.05, sta: 0.85, bur: 1, fer: 1.3 }, pois: ['police', 'gasStation'],
    trait: { name: '撕咬', icon: '🦷', desc: '撞到旁邊的殭屍時讓對方減速' },
  },
  climber: {
    name: '爬牆者', bias: { spd: 0.95, sta: 0.95, bur: 1.3, fer: 0.8 }, pois: ['garage', 'recycling'],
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
    name: '裝甲殭屍', bias: { spd: 0.85, sta: 1.25, bur: 0.9, fer: 1.25 }, pois: ['military'], only: true,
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

/**
 * v19.4：殭屍競賽（第二版）。台灣時間每天 00:00～17:00 報名（每人 1 隻）、17:00～20:50 下注、21:00 開賽。
 * 每組 16 隻（超過 16 人自動分組，不足由 NPC 補滿；沒有玩家報名不開賽）。
 */
export const ZRACE = {
  kind: 'zrace',
  signupEnd: 17, // 時
  betEnd: 20 + 50 / 60,
  raceAt: 21,
  size: 16,
  segs: 5,
  /** 每段距離＝速度×wSpd＋耐力×wSta＋爆發×wBur（起跑與最後一段改為 burstPct），×(1±10%)；第 3 段起依「速度−耐力」衰減 */
  jitter: 0.25,
  wSpd: 0.6,
  wSta: 0.2,
  wBur: 0.1,
  burstPct: 0.3,
  decayFrom: 2, // 第幾段（0 起算）開始衰減
  decayPer: 0.003, // 每段 (速度−耐力)×0.3%
  ferPow: 4, // 衝突時兇性的影響
  duelWinMul: 1.1, // 衝突的贏家該段 +10%
  /** 每隻每段：摔倒 4%（該段 −50%）、被障礙卡住 3%（該段 −30%） */
  fallP: 0.04,
  obstacleP: 0.03,
  /** 與旁邊殭屍衝突（每對相鄰每段）：機率、輸家摔倒機率、被咬受傷機率 */
  duelP: 0.08,
  duelFallP: 0.5,
  /** v19.15.1：從這一天的比賽起，第 3 名也會追擊第 1 名（之前的比賽結果不變） */
  chaseFrom: '2026-12-18',
  biteMul: 0.8,
  berserkMul: 0.6,
  injureP: 0.3,
  /** 帶傷出賽：能力 −20%、15% 機率死亡 */
  injuredMul: 0.8,
  injuredDeathP: 0.15,
  /** 休息天數（比賽後）、受傷天數、治療：止痛藥 ×3 */
  restDays: 2,
  armoredRestDays: 1,
  injureDays: [1, 3],
  healCost: { painkiller: 3 },
  /** 下注：每場上限（v19.8：另計，不計入小瑪莉的每日額度）、賠率＝返還率 ÷ 機率、賠率範圍、模擬場數 */
  betMax: 10000,
  chips: [100, 500, 1000, 5000],
  rtp: 0.95,
  winOdds: [1.2, 50],
  top3Odds: [1.05, 15],
  oddsSims: 2000,
  /** 名次獎勵（每組） */
  rewards: [
    { to: 1, coins: 8000, parts: 10, tissue: 3, xp: 1500 },
    { to: 2, coins: 5000, parts: 5, tissue: 2, xp: 1000 },
    { to: 3, coins: 3000, parts: 3, tissue: 1, xp: 800 },
    { to: 8, coins: 1000, parts: 0, tissue: 0, xp: 500 },
    { to: 16, coins: 300, parts: 0, tissue: 0, xp: 300 },
  ],
  replayMs: 60000,
};

/**
 * 賽道（每天隨機一種，17:00 公布）。favSp：擅長這條賽道的種類；form：賽道適性（每段距離倍率），
 * 以模擬校準成「同品級、同等級時，擅長的種類奪冠率約 20%」。
 */
export const ZTRACKS = {
  straight: { name: '直線', icon: '➖', desc: '速度權重 ×1.2', fav: '感染者、夜魔', favSp: ['infected', 'night'], spdMul: 1.2, form: { walker: 1.009, infected: 0.971, tank: 1.023, berserker: 1.035, climber: 0.975, night: 0.988, mutant: 0.947, armored: 1.051 } },
  long: { name: '長程', icon: '🛣️', desc: '7 段、耐力衰減提早', fav: '坦克屍、普通殭屍', favSp: ['tank', 'walker'], segs: 7, decayFrom: 1, decayMul: 2.5, form: { walker: 0.91, infected: 1.253, tank: 0.899, berserker: 1.074, climber: 0.866, night: 1.248, mutant: 0.856, armored: 0.894 } },
  obstacle: { name: '障礙', icon: '🚧', desc: '摔倒與卡住機率 ×4、爬牆者特性機率 ×2', fav: '爬牆者、裝甲殭屍', favSp: ['climber', 'armored'], eventMul: 4, climbMul: 2, form: { walker: 1, infected: 0.96, tank: 1.03, berserker: 1.051, climber: 1, night: 0.967, mutant: 0.966, armored: 1.028 } },
  chaos: { name: '混戰', icon: '💥', desc: '衝突機率 ×4', fav: '狂暴者、裝甲殭屍', favSp: ['berserker', 'armored'], duelMul: 4, duelWinMul: 1.25, form: { walker: 1.009, infected: 0.96, tank: 1.01, berserker: 1.03, climber: 1.022, night: 0.984, mutant: 0.969, armored: 1.017 } },
  night: { name: '夜路', icon: '🌙', desc: '夜魔加成提高', fav: '夜魔', favSp: ['night'], nightBonus: 0.08, form: { walker: 1.016, infected: 0.959, tank: 1.027, berserker: 1.049, climber: 0.978, night: 0.965, mutant: 0.96, armored: 1.045 } },
};
export const ZTRACK_KEYS = Object.keys(ZTRACKS);
export const zRaceReward = (rank) => ZRACE.rewards.find((x) => rank <= x.to) || ZRACE.rewards[ZRACE.rewards.length - 1];
