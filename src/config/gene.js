/**
 * v19.7：基因改造。倖存者到滿級（Lv50）後可以改造：
 *  - 改造需要時間：第 n 星 = hoursPerStar × n 小時；期間不能出門、駐守或指派工作
 *  - 完成後回到 Lv1、經驗歸零（已學會的技能保留），生命、攻擊、防禦、暴擊、閃避、攻速每星 +statPct
 *  - 最多 maxStars 次；名字旁一顆星，顏色代表改造次數
 */
export const GENE = {
  maxStars: 5,
  statPct: 0.02,
  hoursPerStar: 4,
  cost: { tissue: 20, serum: 1, coins: 50000 },
};
/** 星星顏色（索引 = 改造次數） */
export const GENE_COLORS = ['', '#66bb6a', '#42a5f5', '#ab47bc', '#ffa726', '#ff5252'];
export const geneHours = (star) => GENE.hoursPerStar * star;
