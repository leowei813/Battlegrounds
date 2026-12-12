/**
 * v18.4：廣播塔（無線電中心）與交易所（商隊貿易站）的等級效果。
 */
export const BROADCAST = {
  /** 集結最多幾支隊伍（含發起人）：等級 + 1，最多 rallyMax */
  rallyMax: 6,
  /** Lv3：每天的 NPC 委託 +1 個 */
  cmDaily: 3,
  /** Lv5：限時事件與空投提早 earlyMs 出現在地圖上 */
  early: 5,
  earlyMs: 15 * 60000,
  /** v19.7：Lv6 提早改為 early2Ms */
  early2: 6,
  early2Ms: 20 * 60000,
  /** v19.7：Lv8 每天的 NPC 委託再 +1 個 */
  cmDaily2: 8,
  /** Lv7：每天免費換委託 +1 次 */
  reroll: 7,
  /** Lv9：天黑前預警今晚的屍潮 */
  siegeWarn: 9,
  /** Lv11：委託聲望 ×repMul */
  rep: 11,
  repMul: 1.15,
  /** v19.7：Lv12 委託聲望改為 ×rep2Mul */
  rep2: 12,
  rep2Mul: 1.25,
  /** Lv13：同時進行的委託 +1 個 */
  active: 13,
  /** Lv15：集結時全隊戰力（攻擊、生命）×rallyMul */
  rally: 15,
  rallyMul: 1.1,
  /** v19.7：Lv14 集結戰力 ×rally0Mul（Lv15 再升到 rallyMul） */
  rally0: 14,
  rally0Mul: 1.05,
};

/** v19.7：各級實際數值（每一級都有效果） */
export const bcEarlyMs = (lv) => (lv >= BROADCAST.early2 ? BROADCAST.early2Ms : lv >= BROADCAST.early ? BROADCAST.earlyMs : 0);
export const bcCmAdd = (lv) => (lv >= BROADCAST.cmDaily ? 1 : 0) + (lv >= BROADCAST.cmDaily2 ? 1 : 0);
export const bcRepMul = (lv) => (lv >= BROADCAST.rep2 ? BROADCAST.rep2Mul : lv >= BROADCAST.rep ? BROADCAST.repMul : 1);
export const bcRallyMul = (lv) => (lv >= BROADCAST.rally ? BROADCAST.rallyMul : lv >= BROADCAST.rally0 ? BROADCAST.rally0Mul : 1);

/** 廣播塔各級效果（設施的「各級效果」視窗） */
export const BROADCAST_LEVELS = [
  { lv: 1, text: `集結（最多 2 支隊伍，每升一級 +1，最多 ${BROADCAST.rallyMax} 支）` },
  { lv: BROADCAST.cmDaily, text: '每天的 NPC 委託 +1 個（3 → 4）' },
  { lv: BROADCAST.early, text: `限時事件與空投提早 ${BROADCAST.earlyMs / 60000} 分鐘出現在地圖上；同時可發起 2 個集結` },
  { lv: BROADCAST.early2, text: `限時事件與空投提早 ${BROADCAST.early2Ms / 60000} 分鐘出現在地圖上` },
  { lv: BROADCAST.reroll, text: '每天免費換委託 +1 次' },
  { lv: BROADCAST.cmDaily2, text: '每天的 NPC 委託再 +1 個（4 → 5）' },
  { lv: BROADCAST.siegeWarn, text: '屍潮預警：白天就知道今晚屍潮的波數與殭屍等級' },
  { lv: 10, text: '同時可發起 3 個集結' },
  { lv: BROADCAST.rep, text: `委託聲望 +${Math.round((BROADCAST.repMul - 1) * 100)}%` },
  { lv: BROADCAST.rep2, text: `委託聲望 +${Math.round((BROADCAST.rep2Mul - 1) * 100)}%` },
  { lv: BROADCAST.active, text: '同時進行的委託 +1 個（2 → 3）' },
  { lv: BROADCAST.rally0, text: `集結時全隊戰力 +${Math.round((BROADCAST.rally0Mul - 1) * 100)}%` },
  { lv: BROADCAST.rally, text: `集結時全隊戰力 +${Math.round((BROADCAST.rallyMul - 1) * 100)}%` },
];

/**
 * 交易所：
 *  - 掛單期限 3 天起，Lv15 為 7 天
 *  - 黑市回收價每級 +1%
 *  - 商隊收購單：每天 2 張起，每 3 級 +1 張；收購價為黑市回收價 ×8（Lv1）～×12（Lv15）
 */
export const TRADE_POST = {
  listDays: (lv) => 3 + Math.floor((Math.max(0, lv) * 4) / 15),
  buybackPct: 0.01,
  orders: (lv) => (lv > 0 ? 2 + Math.floor(lv / 3) : 0),
  priceMul: (lv) => 8 + ((Math.max(1, lv) - 1) * 4) / 14,
  /** 每張收購單的價值點數（黑市交換的價值） */
  value: (lv) => 40 + 4 * lv,
  /** 收購的材料階級 */
  tiers: (lv) => (lv >= 10 ? [3, 4] : lv >= 5 ? [2, 3] : [1, 2]),
};
