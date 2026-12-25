/** 避難所頭上的圍牆耐久長條：寬、高、離圖示頂端的距離（像素） */
export const WALL_BAR = { w: 64, h: 9, gap: 14 };
/** 圍牆耐久長條：滿耐久且沒有屍潮時不顯示（回傳 null） */
export function wallBar(ratio, siege = false) {
  const r = Math.max(0, Math.min(1, ratio || 0));
  if (r >= 0.995 && !siege) return null;
  return { pct: Math.round(r * 1000) / 10, tone: r < 0.3 ? 'low' : r < 0.7 ? 'mid' : 'ok' };
}
