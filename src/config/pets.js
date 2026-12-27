import { RARITIES } from './equipment.js';

/**
 * v18.6：寵物系統。
 *  - 每位倖存者有 1 個 🐾 寵物欄；寵物分戰鬥型（提高戰力）與探索型（提高物資、探索速度、運載量）
 *  - 稀有度同裝備（劣質～傳奇），Lv1 只有滿級（Lv30）能力的 40%，跟著主人得到經驗升級
 *  - 優良以上有招牌技能，罕見、傳奇再多 1 個技能（技能強度依稀有度）
 *  - 寵物屋：Lv1 可養 2 隻，每級 +1；每隻每小時吃 🥫1，食物見底時寵物不會成長
 *  - 探索時有機率遇到流浪動物：先放進「待收養」名單（保留 strayMs），付食物收養或放走
 *  - 可以在交易所刊登給其他玩家，黑市不回收
 */
export const PET = {
  maxLevel: 30,
  /** Lv1 的能力是滿級的幾成 */
  startPct: 0.4,
  foodPerHour: 1,
  /** 寵物屋容量：等級 + 1（沒有寵物屋為 0） */
  cap: (lv) => (lv > 0 ? lv + 1 : 0),
  /** 流浪動物在待收養名單保留的時間 */
  strayMs: 4 * 3600 * 1000,
  /** 待收養名單最多幾隻（太多時最舊的先離開） */
  strayMax: 5,
  /** 放生退還的食物比例（收養費） */
  releaseRefund: 0.2,
  /** 事件、空投、委託額外遇到的機率 */
  bonusChance: { event: 0.1, airdrop: 0.05, commission: 0.05 },
};

/** 各稀有度：戰鬥型每項能力、探索型物資加成（滿級）、強度係數（技能、其他能力）、收養費（食物） */
export const PET_RARITY = {
  poor: { combat: 0.03, explore: 0.015, fee: 1500, skills: 0 },
  common: { combat: 0.05, explore: 0.025, fee: 2500, skills: 0 },
  uncommon: { combat: 0.07, explore: 0.035, fee: 4000, skills: 1 },
  rare: { combat: 0.09, explore: 0.045, fee: 6000, skills: 1 },
  epic: { combat: 0.12, explore: 0.06, fee: 10000, skills: 2 },
  legendary: { combat: 0.15, explore: 0.08, fee: 15000, skills: 2 },
};
export const PET_RARITY_KEYS = Object.keys(PET_RARITY);
/** 強度係數（傳奇 = 1） */
export const petRarityF = (r) => (PET_RARITY[r]?.combat || 0.03) / PET_RARITY.legendary.combat;
export const petRarityName = (r) => RARITIES[r]?.name || r;
export const petRarityColor = (r) => RARITIES[r]?.color || '#9e9e9e';

/**
 * 物種：stats 為滿級時「傳奇」的數值（其他稀有度依係數縮放）；skills 依序為招牌技能、第 2 技能。
 * 技能 fx 為傳奇的效果（套用到主人的技能效果，其他稀有度依係數縮放；布林效果不縮放）。
 */
export const PET_SPECIES = {
  dog: {
    name: '軍犬', icon: '🐕', type: 'combat',
    stats: { atkPct: 'combat', hpPct: 'combat' },
    skills: [
      { id: 'guard', name: '護主', icon: '🛡️', fx: { teamDef: 0.05 }, text: (v) => `全隊防禦 +${pct(v.teamDef)}` },
      { id: 'loyal', name: '忠誠', icon: '❤️', fx: { teamHp: 0.05 }, text: (v) => `全隊生命 +${pct(v.teamHp)}` },
    ],
  },
  wolf: {
    name: '狼', icon: '🐺', type: 'combat',
    stats: { atkPct: 'combat', crit: 0.06 },
    skills: [
      { id: 'pounce', name: '撲咬', icon: '🦷', fx: { firstStrikeCrit: true }, text: () => '主人第一次攻擊必定暴擊' },
      { id: 'pack', name: '狼群', icon: '🔥', fx: { teamAtk: 0.05 }, text: (v) => `全隊攻擊 +${pct(v.teamAtk)}` },
    ],
  },
  bear: {
    name: '熊', icon: '🐻', type: 'combat',
    stats: { hpPct: 'combat', defPct: 'combat' },
    skills: [
      { id: 'roar', name: '威嚇', icon: '💢', fx: { enemyAtkDown: 0.06 }, text: (v) => `敵人攻擊 −${pct(v.enemyAtkDown)}` },
      { id: 'hide', name: '厚皮', icon: '🪨', fx: { hpPct: 0.05 }, text: (v) => `主人生命再 +${pct(v.hpPct)}` },
    ],
  },
  cat: {
    name: '貓', icon: '🐈', type: 'explore',
    stats: { lootBonus: 'explore', dodge: 0.04 },
    skills: [
      { id: 'treasure', name: '尋寶', icon: '👃', fx: { itemPct: 0.1 }, text: (v) => `探索找到裝備的機率 +${pct(v.itemPct)}` },
      { id: 'night', name: '夜行', icon: '🌙', fx: { nightAtk: 0.08 }, text: (v) => `主人夜間攻擊 +${pct(v.nightAtk)}` },
    ],
  },
  eagle: {
    name: '鷹', icon: '🦅', type: 'explore',
    stats: { exploreSpeed: 0.1, crit: 0.04 },
    skills: [
      { id: 'scout', name: '偵察', icon: '👁️', fx: { evadePct: 0.15 }, text: (v) => `路上避開殭屍群的機率 +${pct(v.evadePct)}` },
      { id: 'swift', name: '迅捷', icon: '🌬️', fx: { exploreSpeed: 0.05 }, text: (v) => `探索速度再 +${pct(v.exploreSpeed)}` },
    ],
  },
  horse: {
    name: '馬', icon: '🐎', type: 'explore',
    stats: { carry: 80, exploreSpeed: 0.05 },
    skills: [
      { id: 'haul', name: '馱運', icon: '📦', fx: { carryAdd: 30 }, text: (v) => `運載量再 +${Math.round(v.carryAdd)}` },
      { id: 'stamina', name: '耐力', icon: '🐾', fx: { forage: 0.1 }, text: (v) => `探索帶回的食物 +${pct(v.forage)}` },
    ],
  },
};
export const PET_SPECIES_KEYS = Object.keys(PET_SPECIES);

/** v19.31：每種動物有 4 種品種或毛色（只影響外觀）；舊寵物沒有紀錄時依名字固定分配 */
export const PET_LOOKS = 4;
export const petLook = (p) => {
  if (Number.isInteger(p?.look) && p.look >= 1 && p.look <= PET_LOOKS) return p.look;
  return ([...String(p?.name || '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % PET_LOOKS) + 1;
};

function pct(v) {
  return `${+(v * 100).toFixed(1)}%`;
}

/** 能力名稱 */
/**
 * v19.7：寵物素質。每隻寵物的兩項基礎能力各有一個天生素質（S～D，不能改變），乘上能力倍率。
 * B 等於原本的數值；舊寵物沒有素質資料時視為 B。技能強度不受素質影響。
 */
export const PET_APT = { S: 1.15, A: 1.08, B: 1, C: 0.95, D: 0.85 };
export const PET_APT_KEYS = ['D', 'C', 'B', 'A', 'S'];
export const PET_APT_ODDS = { S: 7, A: 18, B: 30, C: 30, D: 15 };

export const PET_STAT_NAMES = {
  atkPct: '攻擊', hpPct: '生命', defPct: '防禦', crit: '暴擊率', dodge: '閃避', lootBonus: '物資加成', exploreSpeed: '探索速度', carry: '運載量',
};

/** 各區域每次探索遇到流浪動物的機率 */
export const PET_ENCOUNTER = {
  safe: 0.02, normal: 0.03, alert: 0.035, danger: 0.04, lethal: 0.045, abyss: 0.05,
};
/** 各區域遇到的稀有度機率（%） */
export const PET_ODDS = {
  safe: { poor: 40, common: 38.25, uncommon: 17, rare: 4.5, epic: 0.25, legendary: 0 },
  normal: { poor: 35, common: 38.5, uncommon: 20, rare: 6, epic: 0.5, legendary: 0 },
  alert: { poor: 25, common: 38.575, uncommon: 25, rare: 10, epic: 1.35, legendary: 0.075 },
  danger: { poor: 18, common: 35.75, uncommon: 28, rare: 15, epic: 3, legendary: 0.25 },
  lethal: { poor: 12, common: 34, uncommon: 30, rare: 19, epic: 4.5, legendary: 0.5 },
  abyss: { poor: 8, common: 31, uncommon: 30, rare: 24, epic: 6, legendary: 1 },
};
export const PET_ZONE_ORDER = ['safe', 'normal', 'alert', 'danger', 'lethal', 'abyss'];

/** 升到下一級所需經驗（主人得到的經驗同時給寵物；v19 提高為 5 倍） */
export const petXpToNext = (lv) => Math.round(150 * lv ** 1.7 * (1 + (lv / 15) ** 2));

/** 寵物的名字 */
export { PET_NAMES } from './names.js'; // v19.17：200 種以上
