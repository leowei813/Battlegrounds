/**
 * v19：道路玩法設定（斜向彎曲路網、沿路移動、道路事件、遊蕩屍群）。
 */
export const ROADS = {
  /** 路網：平行道路間距（公尺）＝ base + 雜湊 × vary */
  spacing: 85,
  spacingVary: 70,
  /** 道路彎曲幅度、路口隨機位移（公尺） */
  bend: 62,
  jitter: 34,
  /** 街廓由斜向小路切開的比例、拿掉支線的比例 */
  diagonal: 0.13,
  drop: 0.24,
  /** 主幹道比例 */
  mainFrac: 0.26,
  /** 支線跨河時有橋的比例（主幹道一律有橋） */
  subBridge: 0.35,
  /** 兩座橋相距超過此距離（公尺）時，在中間補一座支線橋 */
  bridgeGapM: 260,
  /** 拿掉支線後，兩端沿路要走超過此距離（公尺）時把支線接回去 */
  gapM: 550,
  /** 路口離河道中心至少這個距離（公尺） */
  bankM: 40,
  /** 主幹道上載具速度倍率 */
  mainSpeed: 1.5,
  /** 沿道路時每公里的時間、油耗與磨損再除以此值 */
  roadPerKmDiv: 1.4,
  /** 抄捷徑：速度倍率、伏擊倍率（越野載具改用 cutOffroad，且不增加伏擊） */
  cutSpeed: 0.75,
  cutOffroad: 1.4,
  cutAmbush: 1.5,
  /** 橋上伏擊倍率 */
  bridgeAmbush: 1.5,
  /** 避開屍群時，會遇到屍群的路段的額外成本（公尺） */
  hordeAvoidM: 1500,
  /** 尋路的固定成本（公尺）：走出地圖範圍、穿過據點警戒範圍 */
  outsideM: 8000,
  zoneM: 60000,
};

/** 遊蕩屍群（v19.28：沿道路移動、靠近時合併；取代 v19 佔據路口的屍群） */
export const HORDE = {
  /** 全圖同時數量 */
  count: 30,
  /** 一輪的時間（之後全部重新分布） */
  lastMs: 4 * 3600 * 1000,
  /** 擊退後多久在別的路口重新出現 */
  respawnMs: 30 * 60 * 1000,
  /** 移動速度（公尺／秒；每小時 360 公尺） */
  speedMps: 0.1,
  /** 靠近多少公尺就合併、合併後的人數上限、合併後多久補一群新的 */
  mergeM: 40,
  mergeMax: 60,
  refillMs: 60 * 60 * 1000,
  /** 不會走進比出生地安全超過這個級數的區域 */
  zoneDrop: 1,
  /** 越大越危險：超過 from 隻後，每多 10 隻生命與攻擊 +per10 */
  crowd: { from: 20, per10: 0.2 },
  /** 大小：人數下限、名稱、額外獎勵 */
  tiers: [
    { id: 'huge', min: 41, name: '巨型屍群', reward: 0.8 },
    { id: 'big', min: 27, name: '大型屍群', reward: 0.3 },
  ],
  /** 每群人數倍率、人數上限、等級加成、生命與攻擊倍率（v19.23） */
  sizeMul: 2.9,
  sizeMax: 26,
  levelPlus: 1,
  statMul: 1.2,
  /** 夜晚人數倍率 */
  nightCount: 1.5,
  /** 經過時遭遇的基礎機率（區域、安靜載具、偵察、研究可降低） */
  ambushChance: 0.8,
};

/** 道路事件：路障、車禍（派隊清除）、損壞路段（全服捐獻修復） */
export const ROAD_EVENT = {
  kind: 'rev',
  /** 清除路障、車禍需要的時間 */
  clearMs: 60 * 1000,
  /** 每處持續時間（沒人清除也會自動結束，換到別的路段） */
  lastMs: { block: 3 * 3600 * 1000, crash: 3 * 3600 * 1000 },
  /** 損壞路段載具速度倍率 */
  damageSpeed: 0.3,
  /** 損壞路段步行速度倍率（v19.22） */
  damageWalk: 0.5,
};

export const ROAD_EVENT_TYPES = {
  block: {
    name: '路障', icon: '🚧', color: '#ff9800', road: '#ff9100', count: 9,
    desc: '倒下的路障擋住了這段路，所有經過的路線都會自動繞路。派隊清除後恢復通行，先到先得。',
  },
  crash: {
    name: '車禍堵路', icon: '🚗', color: '#e53935', road: '#ff1744', count: 5,
    desc: '撞在一起的車輛堵住了這段路。清除時可以順便搜刮殘骸，先到先得；油箱可能起火，隊員有機會輕傷。',
  },
  damage: {
    name: '損壞路段', icon: '🛠️', color: '#90a4ae', road: '#ffd600', count: 10,
    desc: '路面塌陷，經過這段速度變慢，載具影響最大。全服玩家一起捐材料修復，每次捐獻都有獎勵，修好時所有捐獻者再得一份完成獎勵。',
  },
};

/** 清除路障、車禍的獎勵（依區域：0 安全～5 深淵） */
export const ROAD_CLEAR_REWARD = {
  block: { wood: [40, 75], coins: [250, 625] },
  crash: { fuel: [20, 45], coins: [375, 875] },
  /** 車禍：清除時隊員輕傷機率、找到零件的機率 */
  crashHurt: 0.15,
  zoneMul: [1, 1.2, 1.4, 1.7, 2, 2.5],
};

/** 損壞路段：修復需要的材料（全服合計）與每次捐獻的份量 */
export const ROAD_REPAIR = {
  /** 選用存量較充足的材料（廢鐵稀缺度 ×1.0、鋼筋 ×0.66），木材為基本資源 */
  need: { wood: 600, scrap: 200, rebar: 80 },
  /** 每捐 1 份材料得到的金錢 */
  coinPer: { wood: 2.5, scrap: 5, rebar: 12.5 },
  /** 修復完成時每位捐獻者的獎勵 */
  done: { coins: 1000 },
};
