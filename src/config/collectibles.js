/**
 * v19.3：特殊蒐集品。探索搜刮建築（搜完一棟）時有極低機率找到，每種建築 3 件（普通、稀有、傳說）。
 *  - 重複找到同一件升一星（最高 maxStar），滿星後再找到改給金錢 dupeCoins
 *  - 增益只在搜刮同一種建築時生效；不能交易
 *  - fx：amount 搜刮物資量、time 搜刮時間（負值）、cat 某類物資量（cats）、med 藥品量（tiers 藥品階級）、
 *    item 裝備機率、vehicle 載具機率、gearUp 裝備品級提升機率、kind 多 1 種物資機率、pet 遇到流浪動物機率
 *  - 每星的效果 = per × 星數（相對值，例如 item 0.04 = 原本機率 × 1.04）
 */
export const COLLECT = {
  maxStar: 5,
  /** 每次搜完一棟找到的機率（依品級） */
  chance: { common: 0.0005, rare: 0.0002, legendary: 0.00007 }, // v19.7：×0.33
  /** 建築稀少度加權（地圖上越少越高） */
  typeMul: {
    forest: 1, residential: 1, pharmacy: 1,
    school: 1.5, factory: 1.5, gasStation: 1.5, warehouse: 1.5, recycling: 1.5, garage: 1.5, supermarket: 1.5, shop: 1.5,
    hospital: 2.5, police: 2.5, military: 3, // v19.7：軍事基地 5 → 3
  },
  /** 區域加權 */
  zoneMul: { safe: 1, normal: 1, alert: 1, danger: 1.5, lethal: 2, abyss: 2 }, // v19.7：深淵 3 → 2
  /** 滿星後再找到的金錢（依品級） */
  dupeCoins: { common: 500, rare: 1500, legendary: 5000 },
};

export const COLLECT_TIERS = {
  common: { name: '普通', color: '#e0e0e0' },
  rare: { name: '稀有', color: '#42a5f5' },
  legendary: { name: '傳說', color: '#ffa726' },
};
export const COLLECT_TIER_KEYS = ['common', 'rare', 'legendary'];

const AMOUNT = { type: 'amount', per: 0.02, text: '搜刮物資量' };
const TIME = { type: 'time', per: -0.03, text: '搜刮時間' };

/** 每種建築 3 件：[名稱, 圖示（開源圖庫）, 稀有的效果] */
const DEF = {
  residential: [['全家福相框', 'wood-frame'], ['兒童蠟筆畫', 'pencil', { type: 'cat', cats: ['fabric'], per: 0.03, text: '布料量' }], ['古董音樂盒', 'musical-notes']],
  shop: [['招財貓', 'cat'], ['限量球卡', 'card-10-hearts', { type: 'cat', cats: ['ammo'], per: 0.04, text: '彈藥量' }], ['老闆的金庫鑰匙', 'key']],
  supermarket: [['集點貼紙本', 'bookmark'], ['懷舊零食鐵盒', 'wrapped-sweet', { type: 'cat', cats: ['part'], per: 0.04, text: '零件量' }], ['黃金購物車硬幣', 'two-coins']],
  hospital: [['舊聽診器', 'stethoscope'], ['急救徽章', 'star-medal', { type: 'med', tiers: [3, 4, 5], per: 0.03, text: '高階藥品量' }], ['院長的手術刀', 'scalpel']],
  school: [['畢業紀念冊', 'open-book'], ['自然科標本', 'round-bottom-flask', { type: 'item', per: 0.04, text: '裝備機率' }], ['校長的銅鐘', 'ringing-bell']],
  factory: [['員工識別證', 'id-card'], ['黃銅齒輪擺件', 'gears', { type: 'cat', cats: ['fuel'], per: 0.04, text: '燃料量' }], ['創廠紀念扳手', 'wrench']],
  gasStation: [['復古油桶模型', 'barrel'], ['公路地圖集', 'mountain-road', { type: 'cat', cats: ['fuel'], per: 0.03, text: '燃料量' }], ['賽車手套', 'gloves']],
  garage: [['車牌收藏', 'metal-plate'], ['經典車模型', 'race-car', { type: 'vehicle', per: 0.05, text: '找到載具機率' }], ['傳奇技師工具箱', 'toolbox']],
  police: [['警徽', 'police-badge'], ['通緝海報', 'wanted-reward', { type: 'item', per: 0.03, text: '裝備機率' }], ['局長的懷錶', 'pocket-watch']],
  military: [['狗牌', 'carabiner'], ['勳章', 'ribbon-medal', { type: 'gearUp', per: 0.02, text: '裝備品級提升機率' }], ['作戰地圖', 'treasure-map']],
  warehouse: [['舊貨運標籤', 'price-tag'], ['封箱的神秘箱', 'cardboard-box-closed', { type: 'kind', per: 0.03, text: '多 1 種物資機率' }], ['倉管的總鑰匙', 'keyring']],
  pharmacy: [['老藥瓶', 'heart-bottle'], ['藥師手冊', 'book-cover', { type: 'med', tiers: [1, 2, 3], per: 0.04, text: '中低階藥品量' }], ['百年藥秤', 'scales']],
  recycling: [['瓶蓋收藏', 'bottle-cap'], ['復古收音機', 'pocket-radio', { type: 'cat', cats: ['casing'], per: 0.05, text: '彈殼量' }], ['廢鐵雕塑', 'vintage-robot']],
  forest: [['奇特松果', 'pine-tree'], ['鳥巢', 'nest-eggs', { type: 'pet', per: 0.05, text: '遇到流浪動物機率' }], ['古樹年輪', 'half-log']],
};

/** 全部蒐集品：id = 建築_品級 */
export const COLLECTIBLES = Object.fromEntries(Object.entries(DEF).flatMap(([b, list]) => list.map(([name, icon, fx], i) => {
  const tier = COLLECT_TIER_KEYS[i];
  return [`${b}_${tier}`, {
    id: `${b}_${tier}`, building: b, tier, name, icon, fx: i === 0 ? AMOUNT : i === 2 ? TIME : fx,
  }];
})));
export const COLLECT_BUILDINGS = Object.keys(DEF);
export const collectiblesOf = (b) => COLLECT_TIER_KEYS.map((t) => COLLECTIBLES[`${b}_${t}`]).filter(Boolean);
/** 效果文字（例如「搜刮物資量 +6%」） */
export const collectFxText = (c, star = 1) => {
  const v = Math.round(c.fx.per * Math.max(1, star) * 100);
  return `${c.fx.text} ${v < 0 ? '−' : '+'}${Math.abs(v)}%`;
};
