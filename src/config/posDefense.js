/**
 * v19.18：陣地防線（全服共同防守舊橋軍事基地）。
 *  - 每天 00:00～19:55 建造、捐獻、預約戰術卡；20:00 屍潮來襲，所有玩家看同一場戰鬥。
 *  - 戰場 7 列 × 6 排，防線等級決定能蓋幾排（越靠近防線的排先開放）。
 *  - 屍潮強度跟著全服的防線評分自動調整，連勝越高越難。
 * 數值依 2026-12 的量測（每位活躍玩家每天約投入 185 捐獻點，約佔每日收入 10%）。
 */

export const PDEF = {
  kind: 'pdef',
  /** 台灣時間：戰術卡預約截止、開戰、重播長度 */
  bookEnd: 19 + 55 / 60,
  battleAt: 20,
  replayMs: 120000,
  cols: 7,
  rows: 6,
  /** 每人每天可以建造幾座 */
  buildPerDay: 1,
  /** 可以拆除的最高等級（只能拆自己蓋的） */
  demolishLv: 2,
  /** 求援：回應（修復或為插旗的設施捐獻）多記的協力點數 */
  helpBonus: 50,
  /** 每日自然修復城牆（最大耐久的比例） */
  wallRegen: 0.25,
  /** 失守：城牆剩下的耐久比例、受損的設施比例 */
  loseWall: 0.5,
  loseDamage: 0.3,
  /** 貢獻：每場固定總分，捐獻／戰果／在場建築各依佔比分配；電網與尖刺分到受控殭屍所受傷害的比例 */
  share: { donate: 400, battle: 200, build: 400 },
  assist: 0.3,
  /** 戰術卡有發動就加的戰果分（依稀有度；另外加在總分上，不佔 1,000 分） */
  cardPts: { 1: 10, 2: 15, 3: 20 },
};

/** 捐獻點數：只收存量較充足的材料（依材料配比表，掉落偏多或屬於消耗品材料） */
export const PDEF_POINTS = {
  wood: 1,
  nail: 2, scrap: 2, glass: 2, bulb: 2, ironWire: 2,
  ironPlate: 6, switch: 6, battery: 6, hinge: 6, rebar: 6,
  steelPipe: 12, firingPin: 12, aluminum: 12, circuit: 12,
};

/** 等級倍率（Lv1～Lv5） */
export const PDEF_LVM = [0, 1, 1.6, 2.4, 3.4, 4.6];
/** 設施升級需要的捐獻點數（升到 Lv2～Lv5） */
export const PDEF_FAC_UP = [1500, 4000, 8000, 14000];

/**
 * 防禦設施：建造花費（個人材料）、戰鬥數值。
 * dps：每秒傷害；range：往前（朝屍潮）幾格距離內；cols：左右多涵蓋幾列；pierce：對裝甲的穿透（1＝無視裝甲）
 */
export const PDEF_FACS = {
  mg: { name: '機槍塔', icon: '🔫', cost: { wood: 60, scrap: 20, rebar: 4 }, dps: 9, range: 22, cols: 1, pierce: 0.35, desc: '單體射擊，射程遠' },
  fire: { name: '火焰噴射器', icon: '🔥', cost: { wood: 40, glass: 15, fuel: 30, steelPipe: 2 }, dps: 7, range: 9, cols: 0, aoe: true, pierce: 1, desc: '近距離燒一整片' },
  light: { name: '探照燈', icon: '🔦', cost: { wood: 40, bulb: 15, ironWire: 15, battery: 3 }, buff: 0.25, desc: '相鄰的機槍塔暴擊提高' },
  spike: { name: '尖刺陷阱', icon: '🦔', cost: { wood: 80, nail: 20 }, slow: 0.45, dps: 2, range: 3, cols: 0, aoe: true, pierce: 1, desc: '讓殭屍減速' },
  mine: { name: '地雷區', icon: '💣', cost: { wood: 40, scrap: 15, switch: 3, firingPin: 2 }, burst: 160, range: 3, cols: 0, aoe: true, pierce: 1, desc: '每波第一次踩到時爆炸' },
  fence: { name: '電網', icon: '⚡', cost: { wood: 40, ironWire: 20, battery: 4, ironPlate: 2 }, stun: 1.6, range: 2.5, cols: 0, desc: '麻痺經過的殭屍（攀爬者會越過）' },
};
export const PDEF_FAC_KEYS = Object.keys(PDEF_FACS);

/**
 * v19.21：設施耐久。殭屍經過設施的格子時會攻擊它，耐久歸 0 就停用到當晚結束，隔天變成受損（要修復）。
 * hp：各設施 Lv1 的耐久；lvm：等級倍率；atk：殭屍每秒造成的傷害＝對防線的傷害 × atk；受損中的設施以一半耐久開戰
 */
export const PDEF_FAC_HP = {
  hp: { mg: 100, fire: 130, light: 90, spike: 200, mine: 180, fence: 180 },
  lvm: [0, 1, 1.4, 1.9, 2.6, 3.5],
  atk: 0.04,
};
/** 設施的耐久上限 */
export const facHpMax = (t, lv = 1) => Math.round((PDEF_FAC_HP.hp[t] || 100) * (PDEF_FAC_HP.lvm[lv] || 1));

/** Lv3 進化分支：[a, b] */
export const PDEF_BRANCH = {
  mg: [
    { id: 'hmg', name: '重機槍', icon: '🎯', desc: '單體傷害 +60%，打裝甲更有效', mod: { dps: 1.6, pierce: 0.9 } },
    { id: 'shot', name: '散彈塔', icon: '💥', desc: '近距離扇形，打大群更有效', mod: { aoe: true, range: 10 / 22, maxT: 4, dps: 0.7 } },
  ],
  fire: [
    { id: 'napalm', name: '凝固汽油', icon: '🛢️', desc: '燒過的地面持續起火，傷害 +30%', mod: { dps: 1.3 } },
    { id: 'jet', name: '遠程噴射', icon: '🌋', desc: '射程 ×1.8', mod: { range: 1.8 } },
  ],
  light: [
    { id: 'flood', name: '泛光燈', icon: '💡', desc: '照亮周圍兩格的機槍塔', mod: { reach: 2 } },
    { id: 'strobe', name: '閃光燈', icon: '✨', desc: '暴擊加成 +60%', mod: { buff: 1.6 } },
  ],
  spike: [
    { id: 'barb', name: '倒鉤刺', icon: '🪝', desc: '傷害 ×3', mod: { dps: 3 } },
    { id: 'mud', name: '泥沼', icon: '🟫', desc: '減速更強', mod: { slow: 1.4 } },
  ],
  mine: [
    { id: 'sticky', name: '黏性雷', icon: '🕸️', desc: '爆炸後黏住殭屍（麻痺 1.5 秒）', mod: { stun: 1.5, burst: 0.8 } },
    { id: 'cluster', name: '集束雷', icon: '🎆', desc: '爆炸範圍 ×2', mod: { range: 2 } },
  ],
  fence: [
    { id: 'hv', name: '高壓電網', icon: '🔌', desc: '麻痺時間 ×1.5', mod: { stun: 1.5 } },
    { id: 'tesla', name: '連鎖電擊', icon: '🌩️', desc: '麻痺時造成傷害', mod: { dps: 6 } },
  ],
};

/** 組合技（相鄰觸發）：[a, b, 名稱] */
export const PDEF_COMBOS = [
  { a: 'light', b: 'mg', name: '照明暴擊', icon: '🔦', desc: '機槍塔暴擊提高' },
  { a: 'fence', b: 'mine', name: '麻痺引爆', icon: '⚡', desc: '地雷傷害兩倍' },
  { a: 'spike', b: 'fire', name: '減速灼燒', icon: '🔥', desc: '火焰傷害 ×1.4' },
];

/** 防線（城牆）：Lv1～Lv6 的耐久、開放排數；升級點數（升到 Lv2～Lv6） */
export const PDEF_WALL = {
  hp: [0, 1500, 1900, 2300, 2800, 3300, 3800],
  rows: [0, 2, 3, 4, 5, 6, 6],
  up: [6000, 15000, 30000, 50000, 75000],
  /** 捐獻 1 點修復幾點耐久（耐久不滿時先修復） */
  repairPer: 2,
};

/** 基地建築：升級點數（升到下一級）、最高等級 */
export const PDEF_BASE = {
  radar: { name: '雷達站', icon: '📡', lv0: 1, up: [3000, 5000, 7000, 12000, 18000], desc: '等級越高，情報越詳細' },
  heli: { name: '直升機坪', icon: '🚁', lv0: 1, up: [15000, 40000], desc: '每人每晚可用的戰術卡張數' },
  ammo: { name: '彈藥庫', icon: '💣', lv0: 0, up: [5000, 10000, 18000, 28000, 40000], desc: '每級所有設施傷害 +3%' },
  eng: { name: '工兵營', icon: '🔧', lv0: 0, up: [4000, 9000, 16000, 25000], desc: '每級修復花費 -10%，Lv2 起一次修 2 座' },
};
export const PDEF_BASE_KEYS = Object.keys(PDEF_BASE);
/** 雷達站各等級解鎖的情報 */
export const PDEF_RADAR = [
  '',
  '今晚波數、總數概略、天氣、首領種類',
  '每波特性（多裝甲、攀爬者…）',
  '每波進攻列，盤面顯示紅色箭頭',
  '每波精確數量與種類組成',
  '首領攻擊目標、明晚情報預告',
  '雷達導引：所有設施傷害 +5%',
];

/** 殭屍種類（戰鬥用） */
export const PDEF_ZT = {
  walker: { name: '普通', hp: 60, sp: 1.0, wall: 10, color: '#9e9e9e', art: 'walker' },
  runner: { name: '疾奔', hp: 45, sp: 1.9, wall: 8, color: '#e53935', art: 'berserker' },
  armored: { name: '裝甲', hp: 120, sp: 0.8, armor: 0.6, wall: 14, color: '#78909c', art: 'armored' },
  climber: { name: '攀爬者', hp: 55, sp: 1.2, climb: true, wall: 10, color: '#8e24aa', art: 'climber' },
};
/** 首領 */
export const PDEF_BOSS = {
  tank: { name: '坦克', icon: '🛡️', art: 'tank', hp: 3200, sp: 0.55, armor: 0.4, wall: 900, skill: '衝撞並摧毀路線上的設施' },
  exploder: { name: '自爆者', icon: '💥', art: 'exploder', hp: 2200, sp: 0.7, armor: 0.2, wall: 1500, skill: '衝到防線自爆，城牆受重創' },
  screamer: { name: '尖叫者', icon: '📢', art: 'screamer', hp: 2600, sp: 0.6, armor: 0.2, wall: 700, skill: '尖叫召來 15% 的增援' },
};
export const PDEF_BOSS_KEYS = Object.keys(PDEF_BOSS);

/** 五波：[名稱, 佔總數比例, 種類權重] */
export const PDEF_WAVES = [
  { name: '普通', share: 0.15, mix: { walker: 1 } },
  { name: '疾奔', share: 0.18, mix: { runner: 0.6, walker: 0.4 } },
  { name: '裝甲', share: 0.20, mix: { armored: 0.55, walker: 0.45 } },
  { name: '大群', share: 0.35, mix: { walker: 0.5, climber: 0.3, runner: 0.2 } },
  { name: '首領', share: 0.12, mix: { armored: 0.4, walker: 0.6 } },
];

/** 每晚特性（隨機 1～2 個） */
export const PDEF_TRAITS = {
  armor: { name: '多裝甲', icon: '🛡️', desc: '裝甲殭屍 +50%・需要穿透' },
  climb: { name: '攀爬者', icon: '🧗', desc: '攀爬者 +50%・會越過電網' },
  fog: { name: '濃霧', icon: '🌫️', desc: '探照燈效果 ×2' },
  rush: { name: '疾奔潮', icon: '💨', desc: '疾奔殭屍 +50%' },
};

/**
 * v19.36：每月重置（每月 1 日 00:00）。每列保留等級最高的 1 座並降為 Lv1，防線與基地建築降 down 級，連勝歸零；
 * 當天已建造的退回材料並可重新建造。first：第一次重置（沒有預告）連同當天捐獻一起補償，refund 是補償材料的點數比例。
 */
export const PDEF_RESET = { down: 2, first: '2027-01', refund: { wood: 0.4, scrap: 0.3, nail: 0.3 } };

/** 屍潮數量與強度 */
export const PDEF_HORDE = {
  base: 500,
  /** 每 1 連勝 +8%（最多算 10 連勝） */
  perStreak: 0.08,
  maxStreak: 10,
  /** 每 10 位參與者 +5%（最多 +30%） */
  per10: 0.05,
  maxPlayers: 0.3,
  /** 強度＝(k0 + kStreak × 連勝) × hpA × 防線評分^hpP × 每晚浮動；評分低於 lowR 時再 ×(評分 ÷ lowR)^lowP（開服初期比較好守） */
  k0: 0.34, kStreak: 0.026, hpA: 0.0306, hpP: 1.22, vary: 0.3, lowR: 45, lowP: 0.9,
};

/** 戰術卡 */
export const PDEF_CARDS = {
  repair: { name: '緊急修補', icon: '🔧', r: 1, desc: '防線立刻回復 8%' },
  flare: { name: '照明彈', icon: '🎆', r: 1, desc: '這一波所有設施暴擊 +20%' },
  barrier: { name: '拒馬', icon: '🚧', r: 1, desc: '指定位置的殭屍減速 10 秒' },
  heli: { name: '直升機掃射', icon: '🚁', r: 2, desc: '掃射一整排殭屍' },
  mortar: { name: '迫擊砲轟炸', icon: '💣', r: 2, desc: '指定區域大爆炸' },
  rearm: { name: '地雷補給', icon: '🧨', r: 2, desc: '所有地雷重新裝填' },
  lure: { name: '誘敵廣播', icon: '📢', r: 3, desc: '把首領引到指定位置，減速並受傷 +30%' },
  gas: { name: '毒氣罐', icon: '☣️', r: 3, desc: '整波殭屍持續掉血' },
  airmg: { name: '空投重機槍', icon: '🪂', r: 3, desc: '指定位置空投一座臨時重機槍' },
};
/** 賽季限定卡（依月份；效果都是全場大爆炸） */
export const PDEF_SEASON_CARD = {
  1: ['新春鞭炮彈', '🧧'], 2: ['情人節玫瑰炸彈', '🌹'], 3: ['春雷轟炸', '🌩️'], 4: ['愚人節驚喜箱', '🎁'], 5: ['端午龍舟砲', '🐉'], 6: ['夏日煙火', '🎇'],
  7: ['颱風眼', '🌀'], 8: ['中元鬼火', '👻'], 9: ['中秋烤肉爐', '🍖'], 10: ['萬聖南瓜彈', '🎃'], 11: ['感恩火雞彈', '🦃'], 12: ['聖誕禮物爆彈', '🎄'],
};
export const PDEF_CARD = {
  hand: 10,
  perKind: 3,
  /** 抽卡稀有度（普通／稀有／史詩） */
  rarity: { 1: 70, 2: 25, 3: 5 },
  /** 史詩中抽到賽季限定卡的比例 */
  seasonP: 0.3,
  /** 兌換所價格（兌換幣） */
  price: { 1: 20, 2: 60, 3: 150 },
  /** 超過上限換成兌換幣；賽季結束時未使用的卡換這個值的一半 */
  overflow: { 1: 1.5, 2: 4, 3: 10 },
  /** 同一波同種卡疊加：第 2 張、第 3 張起的效果 */
  stack: [1, 0.7, 0.5],
  /** 每晚可用張數（直升機坪 Lv1～Lv3） */
  perNight: [0, 1, 2, 3],
  /** 守住後抽卡：前 10% 3 張、前 50% 2 張、其他 1 張 */
  draws: [[0.1, 3], [0.5, 2], [1, 1]],
};
export const PDEF_CARD_KEYS = Object.keys(PDEF_CARDS);
/** 觸發時機 */
export const PDEF_TRIGGERS = {
  w1: '第 1 波開始時', w2: '第 2 波開始時', w3: '第 3 波開始時', w4: '第 4 波開始時', w5: '第 5 波開始時',
  boss: '首領出現時', low: '防線低於 30% 時', near: '殭屍衝進前 2 排時',
};

/** 獎勵 */
export const PDEF_REWARD = {
  /** 防線補給箱：材料份數（與每日物資箱相當）、連勝倍率（每連勝 +10%，最多 ×2）、附裝備機率 */
  boxRolls: 5, streakStep: 0.1, streakMax: 2, gearP: 0.2,
  /** v19.36：守住時補給箱依名次加成（[名次以內, 倍率]） */
  rankMul: [[3, 1.5], [10, 1.25]],
  /** 失守時補給箱的比例 */
  loseMul: 0.3,
  /** 兌換幣：名次上限與數量 */
  tokens: [[1, 15], [3, 10], [10, 5], [Infinity, 2]],
  /** 腐肉：擊殺 × 0.05，依貢獻比例分配 */
  meatPerKill: 0.05,
};

/** 由 PDEF_TRIGGERS 的 key 取得對應的波次（0～4；-1＝特殊條件） */
export const triggerWave = (k) => (/^w[1-5]$/.test(k) ? Number(k[1]) - 1 : -1);
