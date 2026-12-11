/**
 * v19.4：地下賭場「廢墟小瑪莉」（跑燈水果盤）。
 *  - 押注 8 種圖案，燈停在押中的圖案時拿回押注 × 倍數
 *  - 💀 殭屍：這局全輸；🍀 好運燈：再送 1～3 盞燈（各自結算）
 *  - ⚔️ 裝備箱：只要有押注就送 1 件裝備（品級依這局押注總額，每天最多 3 件）
 *  - 每種圖案的返還率約 95%（含好運燈的加成），比大小贏的機率 48%
 */
export const CASINO = {
  betMax: 500, // 每種圖案每局最多押多少
  dailyMax: 50000, // 每天最多下注總額（台灣時間 00:00 重置）
  chips: [10, 50, 100, 500],
  rtp: 0.95,
  luckyP: 0.02, // 好運燈（共 2 格）
  luckyExtra: [1, 3],
  gearP: 0.01, // 裝備箱（1 格）
  gearDaily: 3,
  gearOverMul: 5, // 今天裝備箱拿滿後：改給本局押注 × 5 的金錢
  doubleP: 0.48,
  logMax: 12,
};

/** 圖案：[圖示, 名稱, 倍數] */
export const SLOT_SYMBOLS = {
  gold: { icon: '🪙', name: '金條', mul: 100 },
  gren: { icon: '💣', name: '手榴彈', mul: 40 },
  radio: { icon: '📻', name: '無線電', mul: 30 },
  med: { icon: '🧰', name: '醫療箱', mul: 20 },
  ammo: { icon: '🔫', name: '子彈', mul: 20 },
  fuel: { icon: '⛽', name: '汽油', mul: 15 },
  band: { icon: '🩹', name: '繃帶', mul: 10 },
  can: { icon: '🥫', name: '罐頭', mul: 5 },
};
export const SLOT_KEYS = Object.keys(SLOT_SYMBOLS);

/** 外圈 24 格（左上順時針） */
export const SLOT_RING = ['gold', 'can', 'band', 'can', 'fuel', 'zombie', 'ammo', 'can', 'med', 'band', 'lucky', 'can', 'radio', 'band', 'gear', 'fuel', 'zombie', 'gren', 'can', 'ammo', 'band', 'lucky', 'can', 'med'];

/** 裝備箱的品級：依這局押注總額（由高到低判斷） */
export const GEAR_TIERS = [
  { min: 500, odds: { epic: 85, legendary: 15 } },
  { min: 300, odds: { rare: 90, epic: 10 } },
  { min: 50, odds: { uncommon: 75, rare: 25 } },
  { min: 0, odds: { common: 60, uncommon: 40 } },
];
export const gearTier = (total) => GEAR_TIERS.find((t) => total >= t.min) || GEAR_TIERS[GEAR_TIERS.length - 1];

/**
 * 每格的停留機率：每種圖案 p = c / 倍數，讓「押這個圖案」的返還率（含好運燈）＝ rtp；
 * 好運燈、裝備箱固定機率，剩下的給殭屍格。
 */
export function slotWeights() {
  const inv = SLOT_KEYS.reduce((a, k) => a + 1 / SLOT_SYMBOLS[k].mul, 0);
  const avgExtra = (CASINO.luckyExtra[0] + CASINO.luckyExtra[1]) / 2;
  // m·p·(1 + luckyP·avgExtra / Pf) = rtp，Pf = c·inv → c = rtp − luckyP·avgExtra / inv
  const c = CASINO.rtp - (CASINO.luckyP * avgExtra) / inv;
  const count = {};
  SLOT_RING.forEach((k) => { count[k] = (count[k] || 0) + 1; });
  const fruit = c * inv;
  const zombie = Math.max(0, 1 - fruit - CASINO.luckyP - CASINO.gearP);
  return SLOT_RING.map((k) => {
    if (k === 'lucky') return CASINO.luckyP / count.lucky;
    if (k === 'gear') return CASINO.gearP / count.gear;
    if (k === 'zombie') return zombie / count.zombie;
    return c / SLOT_SYMBOLS[k].mul / count[k];
  });
}
