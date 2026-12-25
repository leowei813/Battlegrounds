import { starMul } from '../config/casino.js';
import { fmtQty } from '../utils/math.js';
import {
  RARITIES, RARITY_ORDER, ITEM_TYPES, AFFIXES, RARITY_PREFIX, SLOT_KEYS, SLOTS, rarityIndex,
  ITEM_MODELS, tierMul, benchFor, craftRarityTable,
  BAG_BASE_SLOTS, STORE_BASE_SLOTS, STORE_SLOTS_PER_LEVEL, STACK_MAX, itemSize, itemWeight,
} from '../config/equipment.js';
import {
  withSeed,
  weightedPick, pick, randFloat, uid, clamp, chance,
} from '../utils/math.js';
import { canAfford, payCost, grant, amountOf } from './costUtils.js';
import { CLASSES } from '../config/survivors.js';
import { WEAPON_TRAITS, tunedStats } from '../config/weaponTraits.js';
import { DG_GEAR } from '../config/dungeons.js';
import {
  SUPPLIES, AMMO_RECIPES, MED_RECIPES, AMMO_FOR,
} from '../config/supplies.js';

/** 防護裝備依強度使用的板材與布料（索引為型號強度 1～10） */
const PLATE = [null, null, null, 'ironWire', 'ironPlate', 'ironPlate', 'steelPlate', 'steelPlate', 'alloyPlate', 'alloyPlate', 'titanium'];
const FABRIC = [null, 'coarse', 'cotton', 'leather', 'techCotton', 'techCotton', 'ballistic', 'reinforced', 'reinforced', 'kevlar', 'kevlar'];
const FABRIC2 = [null, 'linen', 'linen', 'canvas', 'nylon', 'nylon', 'techCotton', 'ballistic', 'ballistic', 'reinforced', 'reinforced'];
const ELEC = [null, 'wire', 'wire', 'battery', 'battery', 'circuit', 'circuit', 'icBoard', 'sensor', 'chip', 'chip'];

/**
 * 製作配方：依裝備類別與強度消耗不同的零件與布料。
 * 例：一級甲（強度 4）= 鐵板 + 科技棉；二級甲（強度 7）= 鋼板 + 強化布料。
 */
/** 副本裝備與圖紙的顯示顏色（綠色呼吸光） */
export const DUNGEON_COLOR = '#69f0ae';

export function craftRecipe(md) {
  const t = md.tier;
  const q = (n) => Math.max(1, Math.round(n * (1 + (t - 1) * 0.35)));
  const out = {};
  const add = (k, n) => { if (k && n > 0) out[k] = (out[k] || 0) + n; };
  const type = ITEM_TYPES[md.type];
  if (type.gun && md.type !== 'crossbow') {
    add('wood', q(6));
    add(t >= 4 ? 'barrel' : 'steelPipe', Math.ceil(t / 3));
    add(t >= 3 ? 'firingPin' : 'spring', Math.ceil(t / 4));
    add('spring', q(2));
    add('screw', q(4));
    if (t >= 6) add('steelPlate', Math.ceil(t / 3));
    if (t >= 8) add('precision', t - 7);
    if (md.type === 'lmg' || md.type === 'smg') add('gear', q(1));
  } else if (md.type === 'crossbow') {
    add('wood', q(12));
    add(t <= 2 ? 'linen' : 'nylon', q(1));
    add('spring', t >= 3 ? q(1) : 0);
    add(t >= 6 ? 'aluminum' : 'screw', q(2));
    if (t >= 8) add('precision', t - 7);
  } else if (md.type === 'melee') {
    if (md.fuel) { add('motor', 2); add('chain', 4); add('gear', 4); add('steelPlate', 3); }
    else {
      add('wood', q(4));
      add(t <= 2 ? 'scrap' : t <= 5 ? 'steelPipe' : t <= 7 ? 'steelPlate' : 'alloyPlate', Math.ceil(q(2) / (t <= 2 ? 1 : 2)));
      add('tape', q(1));
      if (t >= 3) add('leather', Math.ceil(t / 3));
    }
  } else if (['helmet', 'armor', 'legs'].includes(md.type)) {
    const k = md.type === 'armor' ? 1.5 : 1;
    add(PLATE[t], Math.ceil(q(1.5) * k / 2));
    add(FABRIC[t], Math.ceil(q(3) * k / 2));
    add(FABRIC2[t], Math.ceil(q(2) * k / 3));
    add(t <= 3 ? 'nail' : 'screw', q(2));
    if (t >= 9) add('precision', 1);
  } else if (md.type === 'gloves' || md.type === 'boots') {
    add(FABRIC[t], Math.ceil(q(2) / 2));
    add(t <= 2 ? 'cotton' : 'leather', q(1));
    if (md.type === 'boots') add('rubber', q(1));
    if (t >= 6) add(PLATE[t], Math.ceil(t / 4));
    if (t >= 10) add('hydraulic', 1);
  } else if (md.type === 'backpack') {
    add(t <= 2 ? 'coarse' : t <= 5 ? 'canvas' : 'nylon', q(3));
    add(FABRIC[t], Math.ceil(q(1) / 2));
    add('ironWire', q(1));
  } else {
    add(ELEC[t], q(1));
    add(t <= 3 ? 'ironWire' : 'plastic', q(1));
    add('cotton', q(1));
  }
  // v12.2：高等裝備（強度 6 起）耗材逐級加重：T6 ×1.25 … T10 ×2.25
  const hi = craftTierMul(t);
  if (hi > 1) Object.keys(out).forEach((k) => { out[k] = Math.ceil(out[k] * hi); });
  return out;
}

/** 高等裝備製作耗材倍率（強度 1～5 不變） */
export const craftTierMul = (tier) => (tier >= 6 ? 1 + (tier - 5) * 0.25 : 1);

/** 拆解回收製作材料的比例（不再乘裝備等級倍率） */
export const DISMANTLE_RATE = 0.3;

/** 整數顯示的屬性（其餘為小數/百分比） */
const INT_STATS = new Set(['atk', 'def', 'hp']);

/**
 * 裝備系統：隨機生成（品質 + 詞綴）、穿脫、出售、拆解、製作。
 */
/** v15.14：掉落、探索、黑市取得的裝備等級上限 */
export const DROP_MAX_LEVEL = 60;
/** v15.14：自己製作（工作台 Lv15＋精工 Lv15）的裝備等級上限 */
export const CRAFT_MAX_LEVEL = 70;

/** 這種裝備最高可以到幾級（自己製作的一般裝備 Lv70，簡易與副本裝備 Lv60） */
export const maxLevelOf = (model) => (ITEM_MODELS[model] && !ITEM_MODELS[model].simple && !ITEM_MODELS[model].dg ? CRAFT_MAX_LEVEL : DROP_MAX_LEVEL);

export class EquipmentSystem {
  constructor(game) {
    this.game = game;
  }

  get items() {
    return this.game.state.inventory.items;
  }

  getItem(id) {
    return this.items.find((i) => i.id === id) || null;
  }

  /** boost 0~1：提升高品質機率 */
  rollRarity(boost = 0) {
    const table = Object.fromEntries(
      RARITY_ORDER.map((r, i) => [r, RARITIES[r].weight * (1 + boost * i * 1.5)]),
    );
    return weightedPick(table);
  }

  /**
   * 依等級挑選型號：越強（tier 越高）越難取得；等級越高可能出現的強度上限越高。
   * @param {string} type 類別
   * @param {number} level 掉落等級
   * @param {number} [tierBoost] 額外提高強度上限（精英、Boss）
   */
  pickModel(type, level, tierBoost = 0) {
    const cap = clamp(1 + level / 5 + tierBoost, 1, 10);
    const table = Object.fromEntries(Object.entries(ITEM_MODELS)
      .filter(([, md]) => md.type === type)
      .map(([id, md]) => [id, 0.7 ** (md.tier - 1) * (md.tier <= cap ? 1 : 0.1 ** (md.tier - cap))]));
    return weightedPick(table);
  }

  /**
   * 產生一件裝備。
   * @param {{level:number, model?:string, type?:string, rarity?:string, minRarity?:string, bias?:object,
   *   boost?:number, tierBoost?:number, qualityAdd?:number}} opts
   */
  generate({
    level = 1, model, type, rarity, minRarity, bias, boost = 0, tierBoost = 0, qualityAdd = 0, maxLevel = DROP_MAX_LEVEL,
  }) {
    const typeId = model ? ITEM_MODELS[model].type : type || weightedPick(bias || Object.fromEntries(Object.keys(ITEM_TYPES).map((k) => [k, 1])));
    // v15.14：掉落、探索、黑市取得的裝備最高 Lv60；自己製作最高 Lv70
    const lv = clamp(Math.round(level), 1, maxLevel);
    const modelId = model || this.pickModel(typeId, lv, tierBoost);
    const md = ITEM_MODELS[modelId];
    const def = ITEM_TYPES[typeId];
    let rar = rarity || this.rollRarity(boost);
    if (minRarity && RARITY_ORDER.indexOf(rar) < RARITY_ORDER.indexOf(minRarity)) rar = minRarity;
    const rdef = RARITIES[rar];
    const tm = tierMul(md.tier);
    // 每項數值各自在品級範圍內擲一次素質倍率；範圍互不重疊，保證高品級最低值 ≥ 低品級最高值
    const rolls = [];
    const q0 = clamp(qualityAdd, 0, 0.9);
    const roll = () => {
      const q = randFloat(rdef.min + (rdef.max - rdef.min) * q0, rdef.max);
      rolls.push(q);
      return q;
    };
    const round = (k, v) => (INT_STATS.has(k) ? Math.round(v) : +v.toFixed(3));

    const stats = {};
    Object.entries(def.base).forEach(([k, v]) => {
      const grown = v + (def.perLevel[k] || 0) * (lv - 1);
      // 負面屬性（例如散彈槍的攻速懲罰）不隨品級與強度放大
      stats[k] = round(k, grown > 0 ? grown * tm * roll() : grown);
    });
    Object.entries(md.extra || {}).forEach(([k, v]) => { stats[k] = Math.round(v * roll()); });

    const affixPool = Object.keys(AFFIXES);
    const affixes = [];
    for (let i = 0; i < rdef.affixes && affixPool.length; i += 1) {
      const idx = Math.floor(randFloat(0, affixPool.length));
      const aid = affixPool.splice(idx, 1)[0];
      const a = AFFIXES[aid];
      affixes.push({ id: aid, value: round(a.stat, (a.value + (a.perLevel || 0) * (lv - 1)) * roll()) });
    }

    const item = {
      id: uid('it'),
      model: modelId,
      type: typeId,
      cat: typeId,
      tier: md.tier,
      slot: def.slot,
      rarity: rar,
      level: lv,
      name: `${pick(RARITY_PREFIX[rar])}${md.name}`,
      stats,
      affixes,
      // 素質：所有數值素質倍率的平均（%），供玩家比較同品級裝備
      quality: Math.round((rolls.reduce((sum, q) => sum + q, 0) / Math.max(1, rolls.length)) * 100),
      locked: false,
    };
    item.power = this.itemPower(item);
    return item;
  }

  /** 加總裝備提供的屬性（基礎 + 詞綴）；遠程武器套用各類別的係數。raw：不套用係數（文明度沿用舊算法） */
  itemStats(item, { raw = false } = {}) {
    const out = { ...(raw ? item.stats : tunedStats(item.type, item.stats)) };
    item.affixes.forEach(({ id, value }) => {
      const stat = AFFIXES[id].stat;
      out[stat] = (out[stat] || 0) + value;
    });
    // v19.16：升星每顆星全能力 +2%
    if (item.star > 0) {
      const m = starMul(item.star);
      Object.keys(out).forEach((k) => { if (typeof out[k] === 'number') out[k] *= m; });
    }
    return out;
  }

  /** 公開給其他玩家看的裝備資料（交易擺攤用） */
  exportItem(it) {
    return {
      model: it.model, rarity: it.rarity, level: it.level, name: it.name, quality: it.quality,
      stats: it.stats, affixes: (it.affixes || []).map((a) => ({ id: a.id, value: a.value })),
    };
  }

  /**
   * 收下其他玩家的裝備：以型號、品級、等級為基準，數值只接受在該品級合理範圍內的值，
   * 不合理的數值改用重新生成的結果（避免被竄改的資料）。
   */
  importItem(raw) {
    const md = ITEM_MODELS[raw?.model];
    if (!md || !RARITIES[raw.rarity]) return null;
    // 交易取得：保留原本等級（自己製作的最高 Lv70）
    const cap = maxLevelOf(raw.model);
    const lv = clamp(Math.round(Number(raw.level) || 1), 1, cap);
    const it = this.generate({ level: lv, model: raw.model, rarity: raw.rarity, maxLevel: cap });
    const rdef = RARITIES[raw.rarity];
    const def = ITEM_TYPES[md.type];
    const tm = tierMul(md.tier);
    const within = (v, base, isInt) => {
      const lo = Math.min(base * rdef.min, base * rdef.max);
      const hi = Math.max(base * rdef.min, base * rdef.max);
      const tol = isInt ? 1 : Math.max(0.001, Math.abs(hi) * 0.01);
      return Number.isFinite(v) && v >= lo - tol && v <= hi + tol;
    };
    Object.keys(it.stats).forEach((k) => {
      const v = Number(raw.stats?.[k]);
      const grown = (def.base[k] ?? 0) + (def.perLevel[k] || 0) * (lv - 1);
      const base = k in def.base ? (grown > 0 ? grown * tm : null) : (md.extra?.[k] ?? null);
      if (base == null) return; // 負面屬性固定
      if (within(v, base, INT_STATS.has(k) || k in (md.extra || {}))) it.stats[k] = INT_STATS.has(k) || k in (md.extra || {}) ? Math.round(v) : +v.toFixed(3);
    });
    const rawAff = Array.isArray(raw.affixes) ? raw.affixes : [];
    const ids = new Set();
    const aff = rawAff.slice(0, rdef.affixes).map((a) => {
      const def2 = AFFIXES[a?.id];
      if (!def2 || ids.has(a.id)) return null;
      ids.add(a.id);
      const base = def2.value + (def2.perLevel || 0) * (lv - 1);
      const v = Number(a.value);
      return within(v, base, INT_STATS.has(def2.stat)) ? { id: a.id, value: INT_STATS.has(def2.stat) ? Math.round(v) : +v.toFixed(3) } : null;
    });
    if (aff.length === rdef.affixes && aff.every(Boolean)) it.affixes = aff;
    const q = Math.round(Number(raw.quality));
    if (Number.isFinite(q)) it.quality = clamp(q, Math.round(rdef.min * 100), Math.round(rdef.max * 100));
    const name = String(raw.name || '');
    if (name.endsWith(md.name) && name.length <= md.name.length + 6) it.name = name;
    it.power = this.itemPower(it);
    return it;
  }

  itemPower(item) {
    // 裝備戰力：只算戰鬥能力（v15.13 起探索速度、搜刮加成、負重不計入）；百分比詞條依裝備等級換算成實際效果
    // 遠程武器本身的數值再乘各類別的係數，讓不同類武器的分數可以直接比較（詞條不乘）
    const all = this.statScore(this.itemStats(item), item.level);
    const k = WEAPON_TRAITS[item.type]?.score ?? 1;
    return Math.round(k === 1 ? all : all + (k - 1) * this.statScore(this.itemStats({ ...item, affixes: [] }), item.level));
  }

  statScore(s, lv = 1) {
    return (
      (s.atk || 0) * 3 + (s.def || 0) * 4 + (s.hp || 0) * 0.5
      + (s.crit || 0) * 1000 + (s.dodge || 0) * 1000 + (s.critDmg || 0) * 250 + (s.atkSpeed || 0) * 300
      + (s.atkPct || 0) * (800 + lv * 40) + ((s.hpPct || 0) + (s.defPct || 0)) * (600 + lv * 30)
      + (s.lifeSteal || 0) * 1200
    );
  }

  /** 文明度用的裝備價值（沿用 v15.12 以前的算法，含探索、搜刮、負重，避免屍潮強度跟著變動） */
  itemValue(item) {
    const s = this.itemStats(item, { raw: true });
    return Math.round(this.statScore(s, item.level)) + Math.round((s.exploreSpeed || 0) * 500 + (s.lootBonus || 0) * 500 + (s.carry || 0) * 2);
  }

  // ---------- 物品空間（格子與重量） ----------

  /** 是否穿戴中（穿戴中的裝備不佔格子） */
  isWorn(item) {
    return !!this.equippedBy(item.id);
  }

  /** 物品倉庫格子：初始 30，物品倉庫每升一級 +10，研究「物品倉儲」再增加 */
  storeCap() {
    const lv = this.game.shelter.primary()?.facilities.itemStore?.level || 1;
    return STORE_BASE_SLOTS + Math.max(0, lv - 1) * STORE_SLOTS_PER_LEVEL + Math.floor(this.game.research.bonus('storeSlots'));
  }

  storeItems() {
    return this.items.filter((i) => (i.loc || 'store') === 'store' && !this.isWorn(i));
  }

  /** 快速拆解的範圍：倉庫＋在避難所的倖存者背包（不含穿戴中的） */
  quickItems() {
    return [...this.storeItems(), ...this.game.survivors.list.filter((sv) => this.game.survivors.atShelter(sv)).flatMap((sv) => this.bagItems(sv))];
  }

  /** 物品倉庫已用格數：每件裝備 1 格，每種材料物品每 9999 個 1 格 */
  storeUsed() {
    return this.storeItems().reduce((s, i) => s + itemSize(i), 0) + this.supplySlots();
  }

  supplySlots(except = null) {
    return Object.entries(this.game.state.supplies || {})
      .reduce((s, [k, v]) => s + (k !== except && v > 0 ? Math.ceil(v / STACK_MAX) : 0), 0);
  }

  /** 物品倉庫還能放多少個某種材料物品 */
  supplyRoom(key) {
    const cur = this.game.state.supplies?.[key] || 0;
    const other = this.storeUsed() - Math.ceil(cur / STACK_MAX);
    return Math.max(0, (this.storeCap() - other) * STACK_MAX - cur);
  }

  /**
   * 把材料物品放進物品倉庫（受格子限制）。
   * @returns {Record<string, number>} 實際放入的數量
   */
  addSupplies(gains = {}) {
    const st = this.game.state;
    st.supplies = st.supplies || {};
    const out = {};
    Object.entries(gains).forEach(([k, v]) => {
      if (!SUPPLIES[k] || !(v > 0)) return;
      const n = Math.min(Math.floor(v), this.supplyRoom(k));
      if (n <= 0) return;
      st.supplies[k] = (st.supplies[k] || 0) + n;
      out[k] = n;
    });
    return out;
  }

  /** 隊員背包的物品格子：初始 10，加上背包裝備的格數 */
  bagSlotCap(sv) {
    const bag = this.getItem(sv?.equipment?.backpack);
    return BAG_BASE_SLOTS + (bag?.stats?.slots || 0);
  }

  bagItems(sv) {
    return this.items.filter((i) => i.loc === sv.id && !this.isWorn(i));
  }

  /** 背包已用格數：每件裝備 1 格，每種消耗品（堆疊）1 格 */
  bagSlotsUsed(sv) {
    const stacks = Object.values(this.game.survivors.bagOf(sv)).reduce((s, v) => s + (v >= 1 ? Math.ceil(Math.floor(v) / STACK_MAX) : 0), 0);
    return this.bagItems(sv).length + stacks;
  }

  /** 背包物品的總重量（計入負重） */
  bagItemWeight(sv) {
    return this.bagItems(sv).reduce((s, i) => s + itemWeight(i), 0);
  }

  /** 能否放進某處：倉庫看格子；隊員背包看格子與負重 */
  fits(item, loc) {
    const size = itemSize(item);
    if (loc === 'store') return this.storeUsed() + size <= this.storeCap();
    const sv = this.game.survivors.get(loc);
    if (!sv) return false;
    return this.bagSlotsUsed(sv) + size <= this.bagSlotCap(sv)
      && this.game.survivors.bagLoad(sv) + itemWeight(item) <= this.game.survivors.bagCap(sv);
  }

  /** 找位置放：先倉庫，再依序放進 members 的背包；都放不下回傳 null */
  placeFor(item, members = []) {
    if (this.fits(item, 'store')) return 'store';
    const sv = members.find((m) => this.fits(item, m.id));
    return sv ? sv.id : null;
  }

  /** 移到倉庫（需在避難所） */
  moveToStore(itemId) {
    const item = this.getItem(itemId);
    if (!item) return { ok: false, reason: '找不到物品' };
    const owner = this.game.survivors.get(item.loc);
    if (owner && !this.game.survivors.atShelter(owner)) return { ok: false, reason: '攜帶者不在避難所' };
    if (!this.fits(item, 'store')) return { ok: false, reason: '倉庫空間不足' };
    item.loc = 'store';
    return { ok: true, msg: `「${item.name}」已放入倉庫` };
  }

  /** 交給隊員攜帶（需在避難所） */
  moveToBag(itemId, svId) {
    const item = this.getItem(itemId);
    const sv = this.game.survivors.get(svId);
    if (!item || !sv) return { ok: false, reason: '找不到目標' };
    if (!this.game.survivors.atShelter(sv)) return { ok: false, reason: '不在避難所' };
    if (this.isWorn(item)) return { ok: false, reason: '請先卸下裝備' };
    if (!this.fits(item, svId)) return { ok: false, reason: '背包格子或負重不足' };
    item.loc = svId;
    return { ok: true, msg: `${sv.name} 攜帶了「${item.name}」` };
  }

  /**
   * 加入物品並更新統計。倉庫放不下時，放進 members 的背包；都放不下則遺棄。
   * @returns {boolean} 是否成功放入
   */
  addItem(item, source = '', members = []) {
    const loc = this.placeFor(item, members);
    if (!loc) {
      const full = members.length ? '倉庫與背包都沒有空間' : '倉庫已滿';
      this.game.log(`📦 ${full}，${source}獲得的「${item.name}」被留下了`, 'danger');
      this.game.toast(`📦 ${full}，「${item.name}」被留下了（${members.length ? '擴充倉庫或攜帶更大的背包' : '拆解裝備或擴充倉庫'}）`, 'danger');
      return false;
    }
    item.loc = loc;
    this.items.push(item);
    const st = this.game.state.stats;
    st.itemsFound += 1;
    if (rarityIndex(item.rarity) >= rarityIndex('rare')) st.rareItems += 1;
    if (item.rarity === 'legendary') {
      st.legendaryItems += 1;
      this.game.toast(`🌟 獲得傳奇（橘色）裝備「${item.name}」！`, 'legendary');
    }
    if (rarityIndex(item.rarity) >= rarityIndex('epic')) {
      this.game.log(`${source}獲得 ${RARITIES[item.rarity].name}裝備「${item.name}」`, 'loot');
    }
    return true;
  }

  /**
   * 穿脫裝備會改變生命上限：前後維持相同的生命百分比（不會脫裝回滿、穿上變低）。
   * 被拿走裝備的其他人也一起處理。
   */
  keepHpPct(fn) {
    const sv = this.game.survivors;
    const before = this.game.state.survivors.map((s) => [s, s.hp == null ? null : sv.hpOf(s) / Math.max(1, sv.maxHp(s))]);
    const r = fn();
    if (r?.ok !== false) {
      before.forEach(([s, pct]) => { if (pct != null) sv.setHp(s, Math.max(s.hp > 0 ? 1 : 0, sv.maxHp(s) * pct)); });
    }
    return r;
  }

  equip(survivorId, itemId) {
    const r = this.keepHpPct(() => this.equipRaw(survivorId, itemId));
    if (r.ok && this.getItem(itemId)?.slot === 'weapon') { r.ammo = this.stowAmmo(survivorId); if (r.ammo) r.msg = `🔫 換下的子彈：${r.ammo}`; }
    return r;
  }

  /**
   * v15.7：換槍或卸下槍械時，彈藥欄裡用不到的子彈直接放回倉庫（倉庫滿了放進自己的背包）。
   * 換上的槍用的子彈相同時不動。
   * @returns {string|null} 說明
   */
  stowAmmo(survivorId) {
    const g = this.game;
    const sv = g.survivors.get(survivorId);
    const lo = sv && g.survivors.loadout(sv);
    if (!lo?.ammo) return null;
    const need = g.survivors.ammoNeed(sv);
    if (need && need.ammo === lo.ammo.key) return null;
    const { key, qty } = lo.ammo;
    const toStore = g.survivors.atShelter(sv) ? Math.min(qty, g.survivors.storeRoom(key)) : 0;
    if (toStore > 0) g.state.supplies[key] = (g.state.supplies[key] || 0) + toStore;
    const toBag = qty - toStore;
    if (toBag > 0) { sv.bag = sv.bag || {}; sv.bag[key] = (sv.bag[key] || 0) + toBag; }
    lo.ammo = null;
    const name = SUPPLIES[key]?.name || key;
    return [toStore ? `${name}×${toStore} 放回倉庫` : '', toBag ? `${name}×${toBag} 放進背包` : ''].filter(Boolean).join('、');
  }

  equipRaw(survivorId, itemId) {
    const sv = this.game.survivors.get(survivorId);
    const item = this.getItem(itemId);
    if (!sv || !item) return { ok: false, reason: '找不到目標' };
    if (sv.status !== 'idle') return { ok: false, reason: '已派出的倖存者無法更換裝備' };
    if (!this.canWear(sv, item)) return { ok: false, reason: `「${item.name}」是${CLASSES[DG_GEAR[item.dg]?.cls]?.name || ''}專用的副本裝備` };
    // 不能拿走已派出的人身上或背包裡的裝備
    const holder = this.game.state.survivors.find((s) => s.id !== sv.id && (SLOT_KEYS.some((slot) => s.equipment[slot] === itemId) || item.loc === s.id));
    if (holder && holder.status !== 'idle') return { ok: false, reason: `「${holder.name}」已派出，無法拿取他的裝備` };
    if (item.loc && item.loc !== 'store' && item.loc !== sv.id && !holder) return { ok: false, reason: '這件裝備不在避難所' };
    const prevLoc = item.loc || 'store';
    const old = this.getItem(sv.equipment[item.slot]);
    const owners = [];
    // 從其他人身上卸下
    this.game.state.survivors.forEach((s) => {
      SLOT_KEYS.forEach((slot) => {
        if (s.equipment[slot] === itemId) {
          s.equipment[slot] = null;
          owners.push([s, slot]);
        }
      });
    });
    sv.equipment[item.slot] = itemId;
    // 換下來的裝備放回新裝備原本的位置；放不下就放倉庫或自己的背包
    if (old && old.id !== itemId) {
      const loc = this.fits(old, prevLoc) ? prevLoc : this.placeFor(old, [sv]);
      if (!loc) {
        sv.equipment[item.slot] = old.id;
        owners.forEach(([s, slot]) => { s.equipment[slot] = itemId; });
        return { ok: false, reason: '換下的裝備沒有地方放（倉庫與背包已滿）' };
      }
      old.loc = loc;
    }
    return { ok: true };
  }

  /** 這個部位比較戰力時用哪一把武器（武器欄用該武器自己的模式） */
  static modeOf(slot) {
    return slot === 'weapon' ? 'ranged' : slot === 'melee' ? 'melee' : 'auto';
  }

  /**
   * v15.13：換上某件裝備後這位倖存者的實際戰力（含職業技能、研究、素質、套裝）。
   * itemId 為 null 時表示該部位不穿。
   */
  powerWith(sv, slot, itemId) {
    const prev = sv.equipment[slot];
    sv.equipment[slot] = itemId;
    const p = this.game.survivors.stats(sv, EquipmentSystem.modeOf(slot)).power;
    sv.equipment[slot] = prev;
    return p;
  }

  /** 換上這件裝備後，這位倖存者的戰力變化 */
  powerDelta(sv, item) {
    if (!sv || !item) return 0;
    return this.powerWith(sv, item.slot, item.id) - this.powerWith(sv, item.slot, sv.equipment[item.slot] || null);
  }

  /**
   * v15.13：這件裝備現在能不能換給這位倖存者：別人身上穿著的、外出中的人背包裡的、
   * 其他職業專用的副本裝備都不行；倉庫、自己或在家的人背包裡的可以。
   */
  swappable(sv, item) {
    if (!sv || !item || !this.canWear(sv, item)) return false;
    const owner = this.equippedBy(item.id);
    if (owner && owner.id !== sv.id) return false;
    const loc = item.loc || 'store';
    if (loc === 'store' || loc === sv.id) return true;
    const carrier = this.game.survivors.get(loc);
    return !!carrier && carrier.status === 'idle';
  }

  /**
   * 快速換裝：從倉庫與待在避難所的倖存者背包中，每個部位換上戰力最高的裝備。
   * 不會拿走別人身上已經穿戴的裝備；遠程武器只換有彈藥庫存的。
   * @returns {{ok:boolean, changed:string[], msg?:string, reason?:string}}
   */
  quickEquip(survivorId) {
    const g = this.game;
    const sv = g.survivors.get(survivorId);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (sv.status !== 'idle') return { ok: false, reason: '已派出的倖存者無法更換裝備' };
    const homeIds = new Set(g.state.survivors.filter((s) => g.survivors.atShelter(s)).map((s) => s.id));
    const changed = [];
    // 換上某件裝備後這位倖存者的實際戰力（裝備本身的戰力分數含運氣、背包格數等非戰鬥加成，不能直接比）
    // 武器欄用該武器自己的模式比較（遠程武器沒有彈藥也照樣比較遠程戰力）
    const modeOf = (slot) => (slot === 'weapon' ? 'ranged' : slot === 'melee' ? 'melee' : 'auto');
    const powerWith = (slot, id) => {
      const prev = sv.equipment[slot];
      sv.equipment[slot] = id;
      const p = g.survivors.stats(sv, modeOf(slot)).power;
      sv.equipment[slot] = prev;
      return p;
    };
    const slotsOf = (it) => it?.stats?.slots || 0;
    SLOT_KEYS.forEach((slot) => {
      const cur = this.getItem(sv.equipment[slot]);
      const pool = this.items.filter((i) => i.slot === slot && !this.equippedBy(i.id)
        && ((i.loc || 'store') === 'store' || homeIds.has(i.loc))
        && this.canWear(sv, i)
        // 背包：不會換成格數比較少的
        && (slot !== 'backpack' || slotsOf(i) >= slotsOf(cur)));
      // 遠程武器也一律換戰力最高的（沒有彈藥時武器卡片會提示，自動補給會設成它的彈藥）
      const now = g.survivors.stats(sv, modeOf(slot)).power;
      let best = null;
      let bestPow = now;
      pool.forEach((it) => {
        const p = powerWith(slot, it.id);
        if (p > bestPow || (p === bestPow && best && it.power > best.power)) { best = it; bestPow = p; }
      });
      // 只在實際戰力提高時才換（背包格數較多但戰力相同時也換）
      const roomier = slot === 'backpack' && !best && pool.find((i) => slotsOf(i) > slotsOf(cur) && powerWith(slot, i.id) >= now);
      const pick = best || roomier;
      if (!pick) return;
      const r = this.equip(sv.id, pick.id);
      if (r.ok) changed.push(`${SLOTS[slot].name}：${pick.name}`);
    });
    const ammo = this.syncAmmo(sv);
    const parts = [...changed, ...(ammo.notes || [])];
    if (!parts.length) return { ok: true, changed, msg: '目前已經是戰力最高的裝備' };
    return { ok: true, changed, msg: `⚡ 快速換裝：${parts.join('；')}`, warn: !!ammo.missing };
  }

  /** 全員換裝的順序：在家待命的人，戰力高的先挑 */
  equipOrder() {
    const g = this.game;
    return g.state.survivors.filter((s) => s.status === 'idle')
      .map((s) => ({ s, p: g.survivors.stats(s).power })).sort((a, b) => b.p - a.p).map((x) => x.s);
  }

  /**
   * 全員換裝：依序替在家待命的每個人快速換裝。
   * @param {{id:string, plan:object[]}[]} moves 要先轉移的星級（沒有就只換裝）
   */
  quickEquipAll(moves = []) {
    const cs = this.game.casino;
    const order = this.equipOrder();
    if (!order.length) return { ok: false, reason: '沒有在家的倖存者可以換裝' };
    const by = new Map(moves.map((m) => [m.id, m.plan]));
    const people = new Set();
    let n = 0;
    let moved = 0;
    let cost = 0;
    const noAmmo = new Set();
    const run = (sv) => {
      const r = this.quickEquip(sv.id);
      if (r.changed?.length) { people.add(sv.id); n += r.changed.length; }
      if (r.warn) noAmmo.add(sv.id); else noAmmo.delete(sv.id);
    };
    // 要轉移星級的人先換，避免目標裝備先被別人穿走
    order.filter((sv) => by.has(sv.id)).forEach((sv) => {
      const r = cs.applyMovePlan(by.get(sv.id).filter((m) => !this.equippedBy(m.to)));
      moved += r.n;
      cost += r.cost;
      run(sv);
    });
    order.filter((sv) => !by.has(sv.id)).forEach(run);
    const msg = n ? `⚡ 全員換裝：${people.size} 人換上 ${n} 件裝備` : '大家都已經是戰力最高的裝備';
    return {
      ok: true, n, people: people.size, moved, cost, noAmmo: noAmmo.size, warn: noAmmo.size > 0,
      msg: `${msg}${moved ? `（已轉移 ${moved} 件星級，💰${cost.toLocaleString()}）` : ''}${noAmmo.size ? `；⚠️ ${noAmmo.size} 人的武器缺彈藥` : ''}`,
    };
  }

  /**
   * 彈藥跟著遠程武器：自動補給設成武器用的彈藥；彈藥欄裡別種彈藥放回倉庫、改裝對應彈藥。
   * @returns {{notes:string[], missing?:boolean}}
   */
  syncAmmo(sv) {
    const g = this.game;
    const need = g.survivors.ammoNeed(sv);
    if (!need) return { notes: [] };
    const notes = [];
    const key = need.ammo;
    const name = SUPPLIES[key]?.name || key;
    const rules = g.survivors.supplyRules(sv);
    const lo = g.survivors.loadout(sv);
    if (lo.ammo && lo.ammo.key !== key) {
      const old = lo.ammo;
      if (g.survivors.unloadSlot(sv.id, 'ammo').ok) notes.push(`${SUPPLIES[old.key]?.name || old.key}×${old.qty} 放回倉庫`);
    }
    const ruleChanged = rules.ammo !== key;
    rules.ammo = key;
    const r = (lo.ammo?.qty || 0) < g.survivors.slotMax(sv, 'ammo') ? g.survivors.loadSlot(sv.id, 'ammo', key) : { ok: false };
    if (r.ok) notes.push(`彈藥改為 ${name}×${lo.ammo?.qty || r.n}`);
    const missing = !g.survivors.ammoAvailable(sv, key);
    if (missing) notes.push(`⚠️ 倉庫與背包沒有${name}，自動補給已設為${name}（有彈藥時自動裝填）`);
    else if (ruleChanged) notes.push(`自動補給改為${name}`);
    return { notes, missing };
  }

  /**
   * 遠程武器的彈藥狀態（武器卡片提示用）：沒有對應彈藥時回傳提示。
   * @param {object} item 武器
   * @param {object|null} sv 裝備者（有的話算他可用的彈藥；沒有則看倉庫與在家隊員的背包）
   * @returns {{level:'none'|'low', key:string, name:string}|null}
   */
  ammoWarn(item, sv = null) {
    const need = item && AMMO_FOR[item.type];
    if (!need) return null;
    const g = this.game;
    const have = sv ? g.survivors.ammoAvailable(sv, need.ammo)
      : Math.floor(g.state.supplies?.[need.ammo] || 0) + g.state.survivors.filter((x) => g.survivors.atShelter(x))
        .reduce((n, x) => n + Math.floor(x.bag?.[need.ammo] || 0) + (x.loadout?.ammo?.key === need.ammo ? x.loadout.ammo.qty : 0), 0);
    const name = SUPPLIES[need.ammo]?.name || need.ammo;
    if (have <= 0) return { level: 'none', key: need.ammo, name };
    if (sv && have < need.perFight) return { level: 'low', key: need.ammo, name };
    return null;
  }

  /**
   * 快速脫裝：卸下身上全部裝備，放回倉庫（倉庫滿了放進自己的背包）。
   * @returns {{ok:boolean, n:number, msg?:string, reason?:string}}
   */
  unequipAll(survivorId) {
    const sv = this.game.survivors.get(survivorId);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (sv.status !== 'idle') return { ok: false, reason: '已派出的倖存者無法更換裝備' };
    const worn = SLOT_KEYS.filter((slot) => sv.equipment[slot]);
    if (!worn.length) return { ok: false, reason: '身上沒有裝備' };
    return this.keepHpPct(() => {
      let n = 0;
      const stuck = [];
      worn.forEach((slot) => {
        const r = this.unequipRaw(sv.id, slot);
        if (r.ok) n += 1;
        else stuck.push(SLOTS[slot].name);
      });
      if (!n) return { ok: false, reason: '倉庫與背包都沒有空間' };
      return { ok: true, n, msg: `快速脫裝：卸下 ${n} 件裝備${stuck.length ? `（${stuck.join('、')}放不下，保留在身上）` : ''}` };
    });
  }

  /** 卸下：放回倉庫，倉庫滿了放進自己的背包 */
  unequip(survivorId, slot) {
    const r = this.keepHpPct(() => this.unequipRaw(survivorId, slot));
    if (r.ok && slot === 'weapon') { r.ammo = this.stowAmmo(survivorId); if (r.ammo) r.msg = `🔫 卸下的子彈：${r.ammo}`; }
    return r;
  }

  unequipRaw(survivorId, slot) {
    const sv = this.game.survivors.get(survivorId);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (sv.status !== 'idle') return { ok: false, reason: '已派出的倖存者無法更換裝備' };
    const item = this.getItem(sv.equipment[slot]);
    if (item) {
      sv.equipment[slot] = null;
      const loc = this.game.survivors.atShelter(sv) ? this.placeFor(item, [sv]) : (this.fits(item, sv.id) ? sv.id : null);
      if (!loc) {
        sv.equipment[slot] = item.id;
        return { ok: false, reason: '倉庫與背包都沒有空間' };
      }
      item.loc = loc;
    }
    return { ok: true };
  }

  equippedBy(itemId) {
    return this.game.state.survivors.find((s) => Object.values(s.equipment).includes(itemId)) || null;
  }

  sellValue(item) {
    return Math.round(RARITIES[item.rarity].sell * (1 + item.level * 0.08) * tierMul(item.tier || 1) * (1 + this.game.research.bonus('sellPct')));
  }

  dismantleValue(item) {
    const idx = RARITY_ORDER.indexOf(item.rarity);
    const mul = DISMANTLE_RATE * (1 + this.game.research.bonus('dismantlePct'));
    // 拆解回收約三成的製作材料（至少 1 個，不超過製作耗材），高品級另外回收稀有材料
    const recipe = craftRecipe(ITEM_MODELS[item.model] || { type: item.type, tier: item.tier || 1 });
    const gain = {};
    Object.entries(recipe).forEach(([k, v]) => {
      if (k === 'wood') return;
      const n = Math.min(v, Math.max(1, Math.round(v * mul)));
      gain[k] = n;
    });
    const parts = [0, 0, 0, 1, 3, 8][idx] || 0;
    if (parts) gain.parts = parts;
    return gain;
  }

  removeItem(itemId) {
    const item = this.getItem(itemId);
    if (!item) return { ok: false, reason: '找不到裝備' };
    if (item.locked) return { ok: false, reason: '裝備已上鎖' };
    if (this.equippedBy(itemId)) return { ok: false, reason: '請先卸下裝備' };
    this.game.state.inventory.items = this.items.filter((i) => i.id !== itemId);
    return { ok: true, item };
  }

  /** 丟棄倉庫裡的材料物品（指定數量，Infinity 為全部） */
  discardSupply(key, qty) {
    const sup = this.game.state.supplies || {};
    const have = sup[key] || 0;
    const n = Math.min(have, Math.max(0, Math.floor(qty === Infinity ? have : Number(qty) || 0)));
    if (n <= 0) return { ok: false, reason: have ? '請輸入要丟棄的數量' : '倉庫裡沒有這項物資' };
    sup[key] = have - n;
    if (sup[key] <= 0) delete sup[key];
    this.game.log(`🗑️ 丟棄 ${SUPPLIES[key]?.name || key} ×${n}`, 'info');
    return { ok: true, msg: `丟棄 ${SUPPLIES[key]?.name || key} ×${n}` };
  }

  /** 丟棄一件裝備（上鎖或穿戴中的不能丟） */
  discardItem(itemId) {
    const res = this.removeItem(itemId);
    if (!res.ok) return res;
    this.game.log(`🗑️ 丟棄「${res.item.name}」`, 'info');
    return { ok: true, msg: `丟棄「${res.item.name}」` };
  }

  sell(itemId) {
    const item = this.getItem(itemId);
    const res = this.removeItem(itemId);
    if (!res.ok) return res;
    const coins = this.sellValue(item);
    grant(this.game.state, { coins });
    return { ok: true, msg: `出售獲得 ${coins} 金錢` };
  }

  dismantle(itemId) {
    const item = this.getItem(itemId);
    const owner = item && item.loc && item.loc !== 'store' ? this.game.survivors.get(item.loc) : null;
    const res = this.removeItem(itemId);
    if (!res.ok) return res;
    const gain = this.dismantleValue(item);
    // 背包裡的裝備：人在避難所時材料放進倉庫；在外面時材料放進他的背包
    let got;
    if (owner && !this.game.survivors.atShelter(owner)) {
      got = {};
      owner.bag = owner.bag || {};
      Object.entries(gain).forEach(([k, v]) => {
        if (k === 'parts') { this.game.state.player.parts += v; got[k] = v; return; }
        owner.bag[k] = (owner.bag[k] || 0) + v;
        got[k] = v;
      });
    } else got = this.game.grant(gain);
    const text = Object.entries(got).filter(([, v]) => v > 0).map(([k, v]) => `${SUPPLIES[k]?.name || '稀有材料'}×${fmtQty(v)}`).join('、');
    return { ok: true, msg: `拆解獲得 ${text || '（倉庫已滿，沒有回收到材料）'}` };
  }

  /** 預計拆解回收（多件合計，不含上鎖或穿戴中的） */
  dismantlePreview(ids) {
    const total = {};
    ids.map((id) => this.getItem(id)).filter((it) => it && !it.locked && !this.equippedBy(it.id)).forEach((it) => {
      Object.entries(this.dismantleValue(it)).forEach(([k, v]) => { total[k] = (total[k] || 0) + v; });
    });
    return total;
  }

  /** 一次拆解多件裝備（倉庫與在避難所的倖存者背包；上鎖、穿戴中或外出隊員身上的會略過） */
  dismantleMany(ids) {
    const store = new Set(this.quickItems().map((i) => i.id));
    const list = [...new Set(ids)].map((id) => this.getItem(id)).filter((it) => it && store.has(it.id) && !it.locked && !this.equippedBy(it.id));
    if (!list.length) return { ok: false, reason: '沒有可拆解的裝備' };
    const gain = {};
    list.forEach((it) => {
      this.removeItem(it.id);
      Object.entries(this.dismantleValue(it)).forEach(([k, v]) => { gain[k] = (gain[k] || 0) + v; });
    });
    const got = this.game.grant(gain);
    const text = Object.entries(got).filter(([, v]) => v > 0).map(([k, v]) => `${SUPPLIES[k]?.name || '稀有材料'}×${fmtQty(v)}`).join('、');
    const lost = Object.entries(gain).reduce((s, [k, v]) => s + Math.max(0, v - (got[k] || 0)), 0);
    this.game.log(`🔨 快速拆解 ${list.length} 件裝備：${text || '（倉庫已滿）'}`, 'info');
    return { ok: true, n: list.length, got, msg: `拆解 ${list.length} 件裝備，獲得 ${text || '（倉庫已滿，沒有回收到材料）'}${lost ? `（倉庫放不下 ${lost} 個材料）` : ''}` };
  }

  toggleLock(itemId) {
    const item = this.getItem(itemId);
    if (item) item.locked = !item.locked;
    return { ok: !!item };
  }

  // ---- 製作 ----

  /** 製作技術等級（研究） */
  craftTech() {
    return this.game.research.level('c_tech');
  }

  /** 製作出各品級的機率（0～1，UI 顯示用）：只受研究「製作技術」影響 */
  rarityOdds() {
    const t = craftRarityTable(this.craftTech());
    return Object.fromEntries(RARITY_ORDER.map((r) => [r, t[r] / 100]));
  }

  workbench() {
    return this.game.shelter.maxLevel('workbench');
  }

  /** 製作的裝備等級：簡易製作較低；工作台等級與研究「精工」提高 */
  /**
   * 製作出的裝備等級。v15.14：
   * 一般裝備＝工作台（Lv1～10 每級 +5、Lv11～15 每級 +2，最多 60）＋精工（每級 +⅔，最多 +10），最高 Lv70；
   * 簡易裝備＝工作台 ×3＋精工，最高 Lv60。
   */
  craftLevel(modelId) {
    const md = modelId ? ITEM_MODELS[modelId] : null;
    const wb = this.workbench();
    const fine = Math.floor(this.game.research.bonus('craftLevelAdd'));
    if (md?.simple) return clamp(Math.max(1, wb * 3) + fine, 1, DROP_MAX_LEVEL);
    const bench = Math.min(wb, 10) * 5 + Math.max(0, Math.min(wb, 15) - 10) * 2;
    return clamp(Math.max(1, bench) + Math.min(10, fine), 1, CRAFT_MAX_LEVEL);
  }

  /** @returns {{ok:boolean, reason?:string}} */
  canCraftModel(modelId, withBlueprint = false) {
    const md = ITEM_MODELS[modelId];
    if (!md) return { ok: false, reason: '未知裝備' };
    const bench = benchFor(md);
    if (bench > 0 && this.workbench() < bench) return { ok: false, reason: this.workbench() < 1 ? '需要建造工作台' : `需要工作台 Lv${bench}` };
    const gun = ITEM_TYPES[md.type].gun;
    if (gun && !withBlueprint && this.game.research.level('c_gun') < gun) return { ok: false, reason: `需研究「槍械製造」Lv${gun}` };
    return { ok: true };
  }

  craftCost(modelId, withBlueprint = false) {
    const md = ITEM_MODELS[modelId];
    const mul = Math.max(0.4, 1 - this.game.research.bonus('craftCostReduce'));
    const cost = Object.fromEntries(Object.entries(craftRecipe(md)).map(([k, v]) => [k, Math.max(1, Math.round(v * mul))]));
    const parts = Math.floor((md.tier - 3) / 2) + (withBlueprint ? 1 : 0);
    if (parts > 0) cost.parts = parts;
    return cost;
  }

  /**
   * 製作出來的能力範圍（不分品級）：以可能做出的最低與最高品級素質計算每項基礎屬性的最小值與最大值。
   * 隨機詞綴不列入。
   * @returns {Record<string, [number, number]>}
   */
  craftStatRange(modelId, withBlueprint = null) {
    const md = ITEM_MODELS[modelId];
    const def = ITEM_TYPES[md.type];
    const lv = clamp(Math.round(this.craftLevel(modelId)), 1, CRAFT_MAX_LEVEL);
    const table = craftRarityTable(this.craftTech());
    const possible = RARITY_ORDER.filter((r) => table[r] > 0 && (!withBlueprint || rarityIndex(r) >= rarityIndex(withBlueprint)));
    // 設計圖的保底品級比目前製作技術能做出的還高：就以保底品級計算（避免畫面出錯）
    if (!possible.length) possible.push(withBlueprint && RARITIES[withBlueprint] ? withBlueprint : RARITY_ORDER[0]);
    const lo = RARITIES[possible[0]];
    const hi = RARITIES[possible[possible.length - 1]];
    const q0 = clamp(this.game.research.bonus('craftQualityAdd'), 0, 0.9);
    const qMin = lo.min + (lo.max - lo.min) * q0;
    const qMax = hi.max;
    const tm = tierMul(md.tier);
    const round = (k, v) => (INT_STATS.has(k) ? Math.round(v) : +v.toFixed(3));
    const out = {};
    Object.entries(def.base).forEach(([k, v]) => {
      const grown = v + (def.perLevel[k] || 0) * (lv - 1);
      out[k] = grown > 0 ? [round(k, grown * tm * qMin), round(k, grown * tm * qMax)] : [round(k, grown), round(k, grown)];
    });
    Object.entries(md.extra || {}).forEach(([k, v]) => { out[k] = [Math.round(v * qMin), Math.round(v * qMax)]; });
    const [a, b] = [0, 1].map((i) => tunedStats(md.type, Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v[i]]))));
    return Object.fromEntries(Object.keys(out).map((k) => [k, [a[k], b[k]]]));
  }

  /** 製作（使用存檔種子：重新讀檔不會改變結果） */
  craft(modelId, blueprintId = null) {
    return withSeed(this.game.state.rng, 'craft', () => this.craftNow(modelId, blueprintId));
  }

  craftNow(modelId, blueprintId = null) {
    const md = ITEM_MODELS[modelId];
    if (!md) return { ok: false, reason: '未知裝備' };
    const bpList = this.game.state.inventory.blueprints;
    const bp = blueprintId ? bpList.find((b) => b.id === blueprintId) : null;
    if (blueprintId && !bp) return { ok: false, reason: '找不到設計圖' };
    if (bp && bp.model !== modelId) return { ok: false, reason: '設計圖型號不符' };
    const check = this.canCraftModel(modelId, !!bp);
    if (!check.ok) return check;
    if (!this.fits({ model: modelId, type: md.type }, 'store')) return { ok: false, reason: `倉庫空間不足（${this.storeUsed()}/${this.storeCap()} 格）` };
    const cost = this.craftCost(modelId, !!bp);
    if (!payCost(this.game.state, cost)) return { ok: false, reason: '資源不足' };
    if (bp) this.game.state.inventory.blueprints = bpList.filter((b) => b.id !== bp.id);
    // 品級：依製作技術的機率表；設計圖保底，並有機會再升一階
    let rarity = weightedPick(craftRarityTable(this.craftTech()));
    if (bp && rarityIndex(rarity) < rarityIndex(bp.rarity)) rarity = bp.rarity;
    if (bp && chance(this.game.research.bonus('craftBpBoost'))) rarity = RARITY_ORDER[Math.min(RARITY_ORDER.length - 1, rarityIndex(rarity) + 1)];
    const item = this.generate({
      level: this.craftLevel(modelId), model: modelId, rarity, qualityAdd: this.game.research.bonus('craftQualityAdd'), maxLevel: CRAFT_MAX_LEVEL,
    });
    this.addItem(item, '製作');
    this.game.state.stats.crafted += 1;
    return { ok: true, item, msg: `製作完成：${RARITIES[item.rarity].name}「${item.name}」` };
  }

  /** 副本裝備只有對應職業可以穿 */
  canWear(sv, item) {
    if (!item?.dg) return true;
    return DG_GEAR[item.dg]?.cls === sv?.classId;
  }

  /** 設計圖的顯示資料：一般設計圖（型號＋保底品級）或副本圖紙 */
  blueprintInfo(bp) {
    if (!bp) return null;
    if (bp.dg) {
      const d = this.game.dungeon?.gearDef(bp.model);
      return d ? { name: d.name, label: '副本圖紙', color: DUNGEON_COLOR, dungeon: true } : null;
    }
    const md = ITEM_MODELS[bp.model];
    if (!md || !RARITIES[bp.rarity]) return null;
    return { name: md.name, label: `保底${RARITIES[bp.rarity].name}`, color: RARITIES[bp.rarity].color, dungeon: false };
  }

  /** 丟棄設計圖（無法復原） */
  discardBlueprint(id) {
    const list = this.game.state.inventory.blueprints;
    const bp = list.find((b) => b.id === id);
    if (!bp) return { ok: false, reason: '找不到設計圖' };
    const info = this.blueprintInfo(bp);
    this.game.state.inventory.blueprints = list.filter((b) => b.id !== id);
    this.game.log(`🗑️ 丟棄設計圖「${info?.name || bp.model}」`, 'info');
    return { ok: true, msg: `已丟棄設計圖「${info?.name || bp.model}」` };
  }

  /** 生成設計圖（指定型號，保底精良以上） */
  makeBlueprint(level) {
    const type = pick(Object.keys(ITEM_TYPES));
    const rarity = level > 15 && chance(0.3) ? 'epic' : 'rare';
    return { id: uid('bp'), model: this.pickModel(type, level, 1), rarity };
  }

  // ---- 彈藥與藥品製作 ----

  /** 彈藥（工作台）或藥品（醫療站）的配方 */
  recipeOf(key) {
    return AMMO_RECIPES[key] || MED_RECIPES[key] || null;
  }

  /** 醫療站等級（藥品製作） */
  clinicLevel() {
    return this.game.shelter.maxLevel('clinic');
  }

  /** @returns {{ok:boolean, reason?:string}} */
  canCraftAmmo(key) {
    const rc = this.recipeOf(key);
    if (!rc) return { ok: false, reason: '無法製作' };
    if (rc.clinic && this.clinicLevel() < rc.clinic) return { ok: false, reason: this.clinicLevel() < 1 ? '需要建造醫療站' : `需要醫療站 Lv${rc.clinic}` };
    if (rc.bench > 0 && this.workbench() < rc.bench) return { ok: false, reason: this.workbench() < 1 ? '需要建造工作台' : `需要工作台 Lv${rc.bench}` };
    if (rc.gun && this.game.research.level('c_gun') < rc.gun) return { ok: false, reason: `需研究「槍械製造」Lv${rc.gun}` };
    return { ok: true };
  }

  /** 一次批量製作的上限 */
  static AMMO_BATCH_MAX = 99;

  /** 依批數相乘後的材料 */
  ammoCost(key, batches = 1) {
    const rc = this.recipeOf(key);
    // 研究「材料節約」也套用到彈藥、箭矢與藥品：以總數計算折扣再取整數，每種材料至少 1 個
    const mul = Math.max(0.4, 1 - this.game.research.bonus('craftCostReduce'));
    return Object.fromEntries(Object.entries(rc?.cost || {}).map(([k, v]) => [k, Math.max(1, Math.round(v * batches * mul))]));
  }

  /**
   * 依材料與倉庫空間，最多可以做幾批。
   * @returns {{max:number, limit:string}} limit：限制最多批數的項目（材料 key 或 'room'）
   */
  ammoMaxBatches(key) {
    const rc = this.recipeOf(key);
    if (!rc) return { max: 0, limit: '' };
    let max = EquipmentSystem.AMMO_BATCH_MAX;
    let limit = '';
    Object.entries(rc.cost).forEach(([k, v]) => {
      const n = Math.floor(amountOf(this.game.state, k) / v);
      if (n < max) { max = n; limit = k; }
    });
    const room = Math.floor(this.supplyRoom(key) / rc.batch);
    if (room < max) { max = room; limit = 'room'; }
    return { max: Math.max(0, max), limit };
  }

  /** 記住的批數（每種彈藥各自記，預設 1） */
  ammoBatch(key) {
    const n = Math.floor(this.game.state.settings?.ammoBatch?.[key] || 1);
    return Math.min(EquipmentSystem.AMMO_BATCH_MAX, Math.max(1, n));
  }

  setAmmoBatch(key, n) {
    if (!this.recipeOf(key)) return;
    const st = this.game.state;
    st.settings = st.settings || {};
    st.settings.ammoBatch = st.settings.ammoBatch || {};
    st.settings.ammoBatch[key] = Math.min(EquipmentSystem.AMMO_BATCH_MAX, Math.max(1, Math.floor(Number(n) || 1)));
  }

  /** 製作彈藥、箭矢或藥品（可一次製作多批，立即完成） */
  craftAmmo(key, batches = 1) {
    const check = this.canCraftAmmo(key);
    if (!check.ok) return check;
    const rc = this.recipeOf(key);
    const n = Math.min(EquipmentSystem.AMMO_BATCH_MAX, Math.max(1, Math.floor(Number(batches) || 1)));
    const qty = rc.batch * n;
    if (this.supplyRoom(key) < qty) return { ok: false, reason: `物品倉庫空間不足（${this.storeUsed()}/${this.storeCap()} 格）` };
    if (!payCost(this.game.state, this.ammoCost(key, n))) return { ok: false, reason: '材料不足' };
    this.addSupplies({ [key]: qty });
    const stat = MED_RECIPES[key] ? 'medCrafted' : 'ammoCrafted';
    this.game.state.stats[stat] = (this.game.state.stats[stat] || 0) + n;
    return { ok: true, msg: `製作完成：${SUPPLIES[key].name} ×${qty}${n > 1 ? `（${n} 批）` : ''}` };
  }

  canAffordCraft(modelId, bp) {
    return canAfford(this.game.state, this.craftCost(modelId, bp));
  }
}
