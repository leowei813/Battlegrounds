/**
 * v17.7：地圖限時事件。每 2 小時一輪，每輪 2～4 個事件，各持續 45 分鐘；
 * 位置、時間、內容由「輪次」決定（所有玩家相同）。先到先得與共同耐久寫在共用資料（種類 mev）。
 * 強度依實測校準：一般隊伍總戰力約 40 萬、強隊 60～80 萬。
 */
const MIN = 60 * 1000;

export const MAP_EVENT = {
  kind: 'mev',
  slotMs: 120 * MIN,
  lastMs: 45 * MIN,
  count: [2, 4],
  /** 事件所在區域的權重 */
  zones: { alert: 0.4, danger: 0.35, lethal: 0.25 },
  /** 先到先得的結算等待（伺服器時間誤差） */
  settleMs: 2 * MIN,
};

/** 5 種事件 */
export const MAP_EVENT_TYPES = {
  sos: { name: '求救訊號', icon: '📡', color: '#29b6f6' },
  caravan: { name: '流浪商隊', icon: '🚚', color: '#ffca28' },
  nest: { name: '變異巢穴', icon: '🕳️', color: '#ba68c8' },
  crash: { name: '墜機殘骸', icon: '✈️', color: '#ff7043' },
  migrate: { name: '屍群遷徙', icon: '🧟', color: '#ef5350' },
};
export const MAP_EVENT_KEYS = Object.keys(MAP_EVENT_TYPES);

/**
 * 守衛強度＝同區空投守衛 × k（目標戰力約 6 成勝率）；power＝建議隊伍總戰力。
 * v18：空投守衛加強後，k 依新的空投守衛換算（事件守衛強度不變）。
 *  - sos：求救訊號（警戒 20 萬、危險 30 萬、致死 40 萬）
 *  - crash：墜機殘骸（35 萬、50 萬、70 萬）
 *  - migrate：屍群遷徙，剛出現等於求救訊號，45 分鐘內增強到 ×grow
 */
export const MAP_EVENT_GUARD = {
  sos: {
    alert: { k: 0.782, power: 200000 }, danger: { k: 0.861, power: 300000 }, lethal: { k: 0.895, power: 400000 },
  },
  crash: {
    alert: { k: 1.382, power: 350000 }, danger: { k: 1.432, power: 500000 }, lethal: { k: 1.558, power: 700000 },
  },
  migrateGrow: 1.5,
};

/** 變異巢穴：共同耐久、每人出擊次數、每場秒數、敵人（坦克屍 Lv50、攻擊 ×12）、沒打掉時附近殭屍群數量 */
export const NEST = {
  hp: 8000000,
  tries: 2,
  fightSec: 60,
  enemy: { base: 'tankBoss', level: 50, atkMul: 12 },
  burst: { radiusM: 500, count: 1.3, hours: 3 },
  /** 打掉後傷害最高的人另外得到的稀有材料 */
  topParts: 3,
  /** 打掉後參戰隊員各得升級所需經驗的比例 */
  xpPct: 0.01, // v19.7：2% → 1%
  /**
   * v19.2：巢穴維持到被打掉為止（從 persistFrom 之後出現的巢穴起算）
   *  - 全圖同時最多 1 個，還沒打掉時不會出現新的巢穴；每週一 00:00（台灣時間）重新起算，keepSlots＝結算往回找的輪數（7 天）
   *  - tries 改為每輪（2 小時）每人可出擊次數
   *  - 出現超過 MAP_EVENT.lastMs 還沒打掉：附近 burst.radiusM 內殭屍群數量 × burst.count，打掉後恢復
   */
  persistFrom: Date.UTC(2026, 11, 11),
  keepSlots: 84,
};

/** 屍群遷徙：路線長度（公尺；地圖約 1.9 × 2.4 公里）、每位玩家每次遷徙可攔截一次 */
export const MIGRATE = { lengthM: 1200 };

/** 流浪商隊：每次 offers 種貨、價格＝黑市售價 × priceMul、總量約 boxes 箱空投 */
export const CARAVAN = { offers: 4, priceMul: 0.6, boxes: 0.5, tiers: [2, 4] };

/**
 * 獎勵（以「一箱同區空投」為單位，v18 起不含空投獎勵倍率與額外低階物品，依實測調降後：全服每天 2 階 +6%、3 階 +10%、4 階 +7%、5 階 +7%）
 *  - sosBoxes：求救訊號在倖存者人數已滿時改給的物資
 *  - nestBoxes：變異巢穴打掉後，全部參與者依傷害比例分配
 *  - crashBoxes／crashBp：墜機殘骸的物資與設計圖機率
 *  - migrateBoxes：屍群遷徙每位攔截玩家（越晚攔截越多，最多 ×grow）
 *  - sosRarity：求救訊號救出的倖存者保底品級
 * v18.5：依實測提高（同區空投＝100%）：墜機殘骸約 115%（戰力要求高、先到先得）、屍群遷徙每人約 53～79%、
 *   變異巢穴全部參與者合計約 115%、求救訊號滿員時約 60%
 */
export const MAP_EVENT_REWARD = {
  sosBoxes: 1,
  nestBoxes: 2,
  crashBoxes: 2,
  crashBp: 0.6,
  migrateBoxes: 0.9,
  sosRarity: { alert: 'uncommon', danger: 'uncommon', lethal: 'rare' },
};
