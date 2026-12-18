/**
 * v19.4：地下賭場「廢墟小瑪莉」（跑燈水果盤）。
 *  - 押注 8 種圖案，燈停在押中的圖案時拿回押注 × 倍數
 *  - 💀 殭屍：這局全輸；🍀 好運燈：再送 1～3 盞燈（各自結算）
 *  - 🃏 升級卡（v19.16，取代裝備箱）：機率依這局押注總額（每 💰1,000 0.2%），停到就送 1 張隨機升級卡
 *  - v19.16：所有中獎改拿兌換幣（每 💰1,000 獎金 = 🎟️1），在兌換所換升級卡
 *  - 每種圖案的返還率約 95%（含好運燈的加成），比大小贏的機率 48%
 */
export const CASINO = {
  betMax: 500, // 每種圖案每局最多押多少
  dailyMax: 50000, // 每天最多下注總額（台灣時間 00:00 重置）
  chips: [10, 50, 100, 500],
  rtp: 0.95,
  luckyP: 0.02, // 好運燈（共 2 格）
  luckyExtra: [1, 3],
  cardPer1000: 0.002, // 升級卡格：每押 💰1,000 的機率
  tokenRate: 1000, // 每 💰1,000 獎金 = 🎟️1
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
export const SLOT_RING = ['gold', 'can', 'band', 'can', 'fuel', 'zombie', 'ammo', 'can', 'med', 'band', 'lucky', 'can', 'radio', 'band', 'card', 'fuel', 'zombie', 'gren', 'can', 'ammo', 'band', 'lucky', 'can', 'med'];

/** 金錢獎金換成兌換幣（保留到小數第 3 位，1 金錢 = 🎟️0.001） */
export const toTokens = (coins) => Math.round((Number(coins) || 0) / CASINO.tokenRate * 1000) / 1000;
/** 升級卡格的機率：依這局押注總額 */
export const cardChance = (total) => Math.min(0.05, (Math.max(0, Number(total) || 0) / 1000) * CASINO.cardPer1000);

/**
 * 每格的停留機率：每種圖案 p = c / 倍數，讓「押這個圖案」的返還率（含好運燈）＝ rtp；
 * 好運燈、裝備箱固定機率，剩下的給殭屍格。
 */
export function slotWeights(total = 0) {
  const inv = SLOT_KEYS.reduce((a, k) => a + 1 / SLOT_SYMBOLS[k].mul, 0);
  const avgExtra = (CASINO.luckyExtra[0] + CASINO.luckyExtra[1]) / 2;
  // m·p·(1 + luckyP·avgExtra / Pf) = rtp，Pf = c·inv → c = rtp − luckyP·avgExtra / inv
  const c = CASINO.rtp - (CASINO.luckyP * avgExtra) / inv;
  const count = {};
  SLOT_RING.forEach((k) => { count[k] = (count[k] || 0) + 1; });
  const fruit = c * inv;
  const cardP = cardChance(total);
  const zombie = Math.max(0, 1 - fruit - CASINO.luckyP - cardP);
  return SLOT_RING.map((k) => {
    if (k === 'lucky') return CASINO.luckyP / count.lucky;
    if (k === 'card') return cardP / count.card;
    if (k === 'zombie') return zombie / count.zombie;
    return c / SLOT_SYMBOLS[k].mul / count[k];
  });
}

/** v19.16：升級卡（9 種裝備部位＋1 種載具通用） */
export const UPGRADE_CARDS = {
  weapon: { name: '遠程武器', icon: '🔫' },
  melee: { name: '近戰武器', icon: '🪓' },
  helmet: { name: '頭盔', icon: '⛑️' },
  armor: { name: '衣服', icon: '🦺' },
  legs: { name: '護腿', icon: '👖' },
  gloves: { name: '手套', icon: '🧤' },
  boots: { name: '鞋子', icon: '🥾' },
  backpack: { name: '背包', icon: '🎒' },
  accessory: { name: '飾品', icon: '📿' },
  vehicle: { name: '載具', icon: '🚙' },
};
export const CARD_KEYS = Object.keys(UPGRADE_CARDS);
/** 升星：每顆星全能力 +2%；升到第 n 顆星要 10×n 張卡 */
export const STAR_UP = { max: 5, pct: 0.02, cardPrice: 100, movePerStar: 10000 };
export const starCost = (cur) => (cur >= STAR_UP.max ? Infinity : 10 * (cur + 1));
/** 星星顏色（與基因改造相同） */
export const GENE_STAR_COLORS = ['', '#66bb6a', '#42a5f5', '#ab47bc', '#ffa726', '#ff5252'];
export const starMul = (n) => 1 + STAR_UP.pct * Math.max(0, Math.min(STAR_UP.max, Number(n) || 0));
