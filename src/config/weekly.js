/**
 * v17.6：每週主題與本週目標。每週一 00:00（台灣時間）更換，所有玩家相同（不需要伺服器）。
 * 主題效果和每日天候疊加（倍率相乘、加值相加）；地下城不受影響。
 */

/**
 * 8 種主題（依週次輪替，不會連續兩週相同）。
 * fx：同天候的效果鍵（loot 搜刮、hurt 受傷、alert 警戒範圍、food 食物消耗、move 移動速度、variant 屍潮變種、
 * killReward 夜間殭屍群獎勵、drop 空投機率、bmSell 黑市售價、bmBuy 黑市收購價、farm 農夫、foodProd 食物產量、
 * bossTries 屍王出擊次數（加值）、bossReward 屍王獎勵）
 * goal：本週一定會有的目標
 */
export const WEEK_THEMES = {
  siege: {
    name: '屍潮週', icon: '🧟', lines: ['屍潮變種出現機率 ×1.5', '獵殺夜間殭屍群的金錢與經驗 +30%'], short: '屍潮變種 ×1.5・夜間殭屍群獎勵 +30%',
    fx: { variant: 1.5, killReward: 1.3 }, goal: 'siegeKills',
  },
  scavenge: {
    name: '拾荒週', icon: '🎒', lines: ['探索搜刮量 +15%', '探索與野外戰鬥受到的傷害 +10%'], short: '搜刮 +15%・受傷 +10%',
    fx: { loot: 1.15, hurt: 1.1 }, goal: 'explore',
  },
  market: {
    name: '黑市週', icon: '🕶️', lines: ['黑市售價 −10%', '黑市收購價 +15%'], short: '黑市售價 −10%・收購 +15%',
    fx: { bmSell: 0.9, bmBuy: 1.15 }, goal: 'craft',
  },
  harvest: {
    name: '豐收週', icon: '🌾', lines: ['農夫產量 +20%', '避難所食物產量 +10%'], short: '農夫 +20%・食物產量 +10%',
    fx: { farm: 1.2, foodProd: 1.1 }, goal: 'chest',
  },
  airdrop: {
    name: '空投週', icon: '📦', lines: ['全服空投機率 ×1.5'], short: '空投機率 ×1.5',
    fx: { drop: 1.5 }, goal: 'airdrop',
  },
  rush: {
    name: '急行週', icon: '🏃', lines: ['探索移動速度 +10%', '食物消耗 +10%'], short: '移動速度 +10%・食物消耗 +10%',
    fx: { move: 1.1, food: 1.1 }, goal: 'explore',
  },
  stealth: {
    name: '潛行週', icon: '🌫️', lines: ['所有警戒範圍 −15%'], short: '警戒範圍 −15%',
    fx: { alert: 0.85 }, goal: 'fieldKills',
  },
  hunt: {
    name: '獵王週', icon: '💀', lines: ['屍王每次降臨的出擊次數 +1', '屍王的獎勵 +20%'], short: '屍王出擊次數 +1・屍王獎勵 +20%',
    fx: { bossTries: 1, bossReward: 1.2 }, goal: 'boss',
  },
};
export const WEEK_THEME_KEYS = Object.keys(WEEK_THEMES);
/** 加值類效果（沒有效果時為 0，與天候相加） */
export const ADDITIVE_FX = ['nightLevel', 'bossTries'];

/** 難度提高從這一週（台灣時間 2026/12/28 週一）開始，之前沿用 before，避免當週已達標的人變回未完成 */
export const WEEK_HARDER_FROM = 2974;

/**
 * 本週目標（每週 5 項：主題目標＋另外 4 項）。
 *  - stat：統計鍵；minus：減去的統計鍵（例如探索與野外擊殺＝全部擊殺 − 屍潮擊殺）
 *  - value：目標數量（依實際存檔量測：活躍玩家約 7～8 成能完成）
 *  - before：WEEK_HARDER_FROM 以前的目標數量
 *  - coins：完成獎勵的金錢（主題目標另外 +themeBonus）
 */
export const WEEK_GOALS = {
  siegeKills: { icon: '🌙', name: '屍潮擊殺', unit: '隻', stat: 'siegeKills', value: 30000, before: 25000 },
  fieldKills: { icon: '🗡️', name: '探索與野外擊殺', unit: '隻', stat: 'kills', minus: 'siegeKills', value: 3600, before: 3000 },
  explore: { icon: '🔍', name: '完成探索', unit: '次', stat: 'explorations', value: 800, before: 700 },
  battles: { icon: '⚔️', name: '贏得戰鬥', unit: '場', stat: 'battlesWon', value: 36, before: 30 },
  craft: { icon: '🛠️', name: '製作裝備', unit: '件', stat: 'crafted', value: 6, before: 5 },
  chest: { icon: '🎁', name: '開啟每日物資箱', unit: '天', stat: 'chestsOpened', value: 4, before: 3 },
  airdrop: { icon: '📦', name: '搶到空投', unit: '次', stat: 'airdrops', value: 2 },
  boss: { icon: '💀', name: '屍王出擊', unit: '次', stat: 'bossHits', value: 4, before: 3 },
  blockade: { icon: '🚧', name: '封鎖區撤離成功', unit: '次', stat: 'bzExtracts', value: 2 },
  dungeon: { icon: '🕳️', name: '地下城打贏首領', unit: '次', stat: 'dgBossWins', value: 1 },
  // v17.7：地圖限時事件
  mapEvents: { icon: '⏱️', name: '完成限時事件', unit: '次', stat: 'mapEvents', value: 7, before: 6 },
  // v18.1：NPC 委託（from：從這一週開始才會被抽到，避免改版當週的目標變動）
  commissions: { icon: '📻', name: '完成 NPC 委託', unit: '次', stat: 'commissions', value: 9, before: 8, from: 2971 },
};
export const WEEK_GOAL_KEYS = Object.keys(WEEK_GOALS);
/** 每週目標數 */
export const WEEK_GOAL_COUNT = 5;

/**
 * 獎勵：
 *  - goal：每完成 1 項：金錢 coins（主題目標 themeCoins）＋材料（約每日物資箱的 1/5：2 階 ×t2、3 階 ×t3）
 *  - chest：5 項全部完成可開的每週物資箱＝mul 個每日物資箱的量，保底 floor 品級以上的裝備 1 件
 */
export const WEEK_REWARD = {
  // v19.2：提高（每項：金錢、3 階 ×t3、4 階 ×t4、稀有材料 ×parts；每週物資箱＝7.5 個每日物資箱）
  goal: { coins: 1500, themeCoins: 2250, t3: 9, t4: 3, parts: 3 },
  chest: { mul: 7.5, floor: 'rare' },
};
