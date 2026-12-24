import { materialize } from './supplies.js';

/**
 * 載具：影響探索隊的移動速度與運載量，有耐久度（可維修），除了滑板車與腳踏車都會耗油。
 *
 *  - seats      座位數（每台至少要一人駕駛；隊員都有座位時全隊才能以載具速度移動）
 *  - speed      移動速度倍率（步行 = 1）
 *  - cargo      運載量（資源單位）
 *  - fuelPerKm  每公里耗油（往返都算）
 *  - durability 最大耐久
 *  - find       探索時找到的權重
 *  - craft      可在工作台製作（需要的工作台等級與材料）
 *  - cat        類別（VEHICLE_CATS）；traits 特性（VEHICLE_TRAITS）；findAt 特定建築找到的權重倍率
 */
export const VEHICLES = {
  kickScooter: {
    name: '滑板車', icon: '🛴', cat: 'human', traits: ['quiet'], seats: 1, speed: 2, cargo: 40, fuelPerKm: 0, durability: 60, find: 14,
    craft: { workbench: 1, cost: { wood: 40, bolt: 6, rubber: 4, screw: 6 } },
  },
  bicycle: {
    name: '腳踏車', icon: '🚲', cat: 'human', traits: ['quiet'], seats: 1, speed: 2.6, cargo: 100, fuelPerKm: 0, durability: 80, find: 14,
    craft: { workbench: 2, cost: { wood: 20, chain: 2, gear: 2, rubber: 6, ironPlate: 3, bolt: 10, coarse: 4 } },
  },
  moped50: { name: '50cc 機車', icon: '🛵', cat: 'moto', traits: ['nimble'], seats: 2, speed: 2, cargo: 40, fuelPerKm: 0.1, durability: 100, find: 11 },
  scooter100: { name: '100cc 機車', icon: '🛵', cat: 'moto', traits: ['nimble'], seats: 2, speed: 2.6, cargo: 60, fuelPerKm: 0.2, durability: 120, find: 9 },
  motorcycle150: { name: '150cc 機車', icon: '🏍️', cat: 'moto', traits: ['nimble'], seats: 2, speed: 3.4, cargo: 80, fuelPerKm: 0.3, durability: 140, find: 6 },
  heavyBike: { name: '重型機車', icon: '🏍️', cat: 'moto', traits: ['nimble'], seats: 2, speed: 4.8, cargo: 60, fuelPerKm: 0.6, durability: 150, find: 2 },
  dirtBike: { name: '越野機車', icon: '🏍️', cat: 'moto', traits: ['nimble', 'offroad'], seats: 2, speed: 3.6, cargo: 120, fuelPerKm: 0.4, durability: 160, find: 2, findAt: { garage: 1.5, military: 4 } },
  car: { name: '小客車', icon: '🚗', cat: 'car', traits: [], seats: 4, speed: 3.2, cargo: 200, fuelPerKm: 0.5, durability: 220, find: 8 },
  sportsCar: { name: '跑車', icon: '🏎️', cat: 'car', traits: [], seats: 2, speed: 6, cargo: 40, fuelPerKm: 1.5, durability: 120, find: 1 },
  jeep: { name: '吉普車', icon: '🚙', cat: 'car', traits: ['offroad'], seats: 4, speed: 3, cargo: 600, fuelPerKm: 1, durability: 320, find: 2, findAt: { garage: 1.5, military: 4 } },
  van: { name: '廂型車', icon: '🚐', cat: 'cargo', traits: [], seats: 4, speed: 2.8, cargo: 600, fuelPerKm: 0.7, durability: 260, find: 5 },
  pickup: { name: '小貨車', icon: '🛻', cat: 'cargo', traits: [], seats: 3, speed: 2.6, cargo: 1000, fuelPerKm: 0.9, durability: 300, find: 4 },
  truck: { name: '大貨車', icon: '🚚', cat: 'cargo', traits: [], seats: 3, speed: 1.8, cargo: 2500, fuelPerKm: 2, durability: 500, find: 1.5 },
  semiTruck: { name: '聯結車', icon: '🚛', cat: 'cargo', traits: [], seats: 2, speed: 1.5, cargo: 5000, fuelPerKm: 3.5, durability: 600, find: 0.3, findAt: { warehouse: 8, factory: 8 } },
  bus: { name: '巴士', icon: '🚌', cat: 'special', traits: ['lightArmor'], seats: 4, speed: 2, cargo: 800, fuelPerKm: 1.6, durability: 450, find: 1 },
  armored: { name: '裝甲車', icon: '🛡️', cat: 'special', traits: ['armor'], seats: 4, speed: 2.4, cargo: 400, fuelPerKm: 2, durability: 800, find: 0.1, findAt: { military: 30, police: 15 } },
};

/** 載具類別（車庫依類別分組） */
export const VEHICLE_CATS = {
  human: { name: '人力', icon: '🚲' }, moto: { name: '機車', icon: '🏍️' }, car: { name: '客車', icon: '🚗' },
  cargo: { name: '貨運', icon: '🚚' }, special: { name: '特殊', icon: '🛡️' },
};

/**
 * 載具特性：ambush 伏擊機率倍率、hurt 伏擊時敵人攻擊倍率、wear 行駛磨損倍率。
 * pass 穿過路障與車禍、cross 越野（抄捷徑加速、不增加伏擊、損壞路段不減速）：每台都有這個特性，而且所有隊員都有座位才生效。
 * 多台載具同行時，伏擊與受傷取效果最差的一台（整隊一起移動，最顯眼／最脆弱的那台決定）。
 */
export const VEHICLE_TRAITS = {
  quiet: { name: '安靜', icon: '🤫', desc: '伏擊機率大幅降低；全隊都騎人力載具時可直接穿過路障與車禍', ambush: 0.4, pass: true },
  nimble: { name: '靈活', icon: '💨', desc: '被伏擊時隊員受傷減少', hurt: 0.7 },
  offroad: { name: '越野', icon: '⛰️', desc: '行駛磨損大幅減少；全隊都搭越野載具時，抄捷徑更快且不會更容易遇襲，損壞路段不減速', wear: 0.6, cross: true },
  lightArmor: { name: '輕裝甲', icon: '🛡️', desc: '伏擊機率與受傷略為降低', ambush: 0.85, hurt: 0.8 },
  armor: { name: '裝甲', icon: '🛡️', desc: '伏擊機率與受傷大幅降低', ambush: 0.6, hurt: 0.5 },
};

/** 每名倖存者徒步可攜帶的資源量 */
export const PERSON_CARRY = 40;
/** 車庫容量 */
export const GARAGE_SIZE = 8;
/** 每公里磨損的耐久（往返都算） */
export const WEAR_PER_KM = 2.5;
/** 途中遇襲時載具受到的損傷 */
export const AMBUSH_WEAR = [8, 20];

/** 載具等級（維修需要的零件階級） */
const VEHICLE_TIER = {
  kickScooter: 1, bicycle: 1, moped50: 2, scooter100: 2, motorcycle150: 3, car: 3, sportsCar: 4, van: 3, pickup: 3, truck: 4, bus: 4, heavyBike: 3, dirtBike: 3, jeep: 3, semiTruck: 4, armored: 4,
};

/** 維修費用：依缺少的耐久換算成零件（有引擎的載具還需要電子零件與稀有材料） */
export function repairCost(type, missing) {
  const def = VEHICLES[type];
  if (missing <= 0) return {};
  const engine = def.fuelPerKm > 0;
  const cost = materialize({ metal: Math.ceil(missing * (engine ? 0.8 : 0.4)) }, {
    tier: VEHICLE_TIER[type] || 2, tags: engine ? ['mech', 'elec'] : ['mech'], key: `veh-${type}`,
  });
  if (engine) cost.parts = Math.ceil(missing / 80);
  return cost;
}

/** 依建築類型找到載具的機率加成 */
export const VEHICLE_FIND_BY_POI = {
  garage: 8, gasStation: 0.3, warehouse: 0.3, factory: 0.3, military: 0.5, police: 0.3, residential: 0, shop: 0, hospital: 0, school: 0, supermarket: 0, forest: 0, pharmacy: 0, recycling: 0.2, bakery: 0,
};
