/**
 * v18.1：NPC 委託（中立聚落透過無線電發布，每位玩家各自不同，不使用共用資料）。
 *  - 每天 00:00（台灣時間）刷新 daily 個委託（每個聚落各 1 個），同時最多進行 active 個，每天可免費換 rerolls 次
 *  - 接受後 expireMs 內要完成；完成後到任務頁領取酬勞
 *  - 收集交付不用接受，直接交出材料就完成
 */
export const CM = {
  daily: 3,
  active: 2,
  rerolls: 1,
  expireMs: 24 * 3600000,
  /** 收集交付：交出的材料價值＝酬勞材料價值 ÷ giveRate */
  giveRate: 1.4,
  /** 偵察：探索指定區域的某種建築幾次 */
  scoutN: 3,
};

/** 3 個中立聚落：偏好的委託種類（抽籤權重）與特色酬勞 */
export const CM_FACTIONS = {
  med: {
    name: '白十字醫療站', icon: '⛑️', types: { deliver: 3, scout: 2, collect: 1 }, bonus: 'med', bonusText: '另外附贈藥品',
  },
  trade: {
    name: '鐵輪商隊公會', icon: '🚚', types: { collect: 3, deliver: 2, scout: 1 }, bonus: 'coins', bonusText: '金錢 +20%',
  },
  militia: {
    name: '灰狼民兵', icon: '🛡️', types: { clear: 3, hunt: 2, collect: 1 }, bonus: 'ammo', bonusText: '另外附贈彈藥',
  },
};
export const CM_FACTION_KEYS = Object.keys(CM_FACTIONS);

export const CM_TYPES = {
  collect: { icon: '📦', name: '收集交付' },
  deliver: { icon: '🚚', name: '運送物資' },
  clear: { icon: '⚔️', name: '清剿' },
  hunt: { icon: '🏴‍☠️', name: '獵殺掠奪者' },
  scout: { icon: '🔍', name: '偵察' },
};

/**
 * 難度：
 *  - value：酬勞材料的價值（黑市交換的價值點數；★3 約 1 個每日物資箱）；tiers：酬勞材料的階級
 *  - coins：酬勞金錢；rep：聲望；goal：為全服共同目標加的 💠 點數；bp：設計圖機率
 *  - zone：清剿、運送、偵察的區域；k、power：清剿的守衛強度（同區空投守衛 × k，建議戰力約 6 成勝率）
 *  - give：收集交付、運送的材料階級；hunt：獵殺掠奪者的次數
 */
export const CM_STAR = {
  1: {
    value: 70, tiers: [2, 3], coins: 800, rep: 10, goal: 10, bp: 0,
    zone: { clear: 'alert', deliver: 'normal', scout: 'normal' }, k: 0.79, power: 200000, give: 1, hunt: 1,
  },
  2: {
    value: 140, tiers: [3, 4], coins: 1400, rep: 20, goal: 20, bp: 0,
    zone: { clear: 'danger', deliver: 'alert', scout: 'alert' }, k: 1.14, power: 400000, give: 2, hunt: 1,
  },
  3: {
    value: 230, tiers: [4, 5], coins: 2000, rep: 35, goal: 35, bp: 0.3,
    zone: { clear: 'lethal', deliver: 'danger', scout: 'danger' }, k: 1.55, power: 700000, give: 3, hunt: 2,
  },
};

/** 特色酬勞：藥品、彈藥（依難度） */
export const CM_BONUS = {
  med: { 1: { bandage: 5 }, 2: { painkiller: 4 }, 3: { smallKit: 3 } },
  ammo: { 1: { ammo9: 40 }, 2: { ammo556: 40 }, 3: { ammo308: 20 } },
  coinsMul: 1.2,
};

/** 運送的貨物（醫療站送藥品，其他聚落送材料） */
export const CM_GOODS = { 1: { bandage: 20 }, 2: { painkiller: 10 }, 3: { antibiotic: 6 } };

/**
 * 聲望：need＝累積聲望門檻（Lv1～5），mul＝酬勞倍率；star3＝開放 ★3 委託的等級；
 * special＝每週多 1 個特別委託的等級（★3，保底 specialFloor 以上的裝備）
 */
export const CM_REP = {
  need: [0, 150, 450, 1000, 1800],
  mul: [1, 1.05, 1.1, 1.15, 1.2],
  star3: 3,
  special: 5,
  specialFloor: 'rare',
};

/** 每種材料階級的價值點數（第 5 階不在黑市交換內） */
export const TIER_VALUE = [0, 1, 3, 6, 13, 28];

/**
 * v18.1：全服共同目標「無線電塔」（共用資料，每週一筆）。
 *  - 捐零件、布料（依黑市交換的價值換算 💠 點數，每人每天最多 dailyCap 點）、完成委託累積點數
 *  - 達到的階段在下週全服生效（fx：loot 探索物資、speed 研究與建造速度、chest 每日物資箱材料）
 *  - 本週貢獻 minReward 點以上：下週可領貢獻獎勵（約 1 個每日物資箱）；前 top 名另外 +topCoins
 */
export const GOAL = {
  kind: 'goal',
  name: '無線電塔',
  icon: '📡',
  dailyCap: 400,
  minReward: 200,
  top: 3,
  topCoins: 1000,
  stages: [
    { pts: 2000, fx: 'loot', mul: 1.05, text: '探索物資 +5%' },
    { pts: 4500, fx: 'speed', mul: 1.05, text: '研究與建造速度 +5%' },
    { pts: 8000, fx: 'chest', mul: 1.2, text: '每日物資箱材料 +20%' },
  ],
};
