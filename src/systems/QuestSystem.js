import { fmtQty } from '../utils/math.js';
import {
  MAIN_QUESTS, DAILY_POOL, DAILY_COUNT, ACHIEVEMENTS, DAILY_CHEST,
} from '../config/quests.js';
import { RARITIES, RARITY_ORDER, ITEM_TYPES } from '../config/equipment.js';
import { SUPPLIES, SUPPLY_KEYS, medWeight, AMMO_FOR } from '../config/supplies.js';
import {
  withSeed, weightedPick, randInt, pick, randFloat,
} from '../utils/math.js';

const todayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/**
 * 任務系統：主線（依序）、每日（每天重置 3 個）、成就（一次性）。
 */
export class QuestSystem {
  constructor(game) {
    this.game = game;
  }

  get state() {
    return this.game.state.quests;
  }

  /** 計算條件進度 */
  progress(cond, baseline = null) {
    const st = this.game.state;
    switch (cond.type) {
      case 'shelterSet':
        return { cur: st.bases.length ? 1 : 0, max: 1 };
      case 'facility':
        return { cur: this.game.shelter.maxLevel(cond.id), max: cond.value };
      case 'bases':
        return { cur: st.bases.length, max: cond.value };
      case 'civilization':
        return { cur: this.game.civilization.value(), max: cond.value };
      case 'stat':
        return { cur: st.stats[cond.key] || 0, max: cond.value };
      case 'statDelta':
        return { cur: (st.stats[cond.key] || 0) - (baseline?.[cond.key] || 0), max: cond.value };
      case 'survivors':
        return { cur: st.survivors.length, max: cond.value };
      case 'defenses':
        return { cur: this.game.shelter.defenseCount(), max: cond.value };
      case 'research':
        return { cur: Object.values(st.research.levels).reduce((s, v) => s + v, 0), max: cond.value };
      default:
        return { cur: 0, max: 1 };
    }
  }

  isDone(cond, baseline) {
    const p = this.progress(cond, baseline);
    return p.cur >= p.max;
  }

  currentMain() {
    return MAIN_QUESTS[this.state.mainIndex] || null;
  }

  ensureDaily() {
    const key = todayKey();
    if (this.state.dailyDate === key) {
      // 已移除的每日任務（例如研究、守夜）換成新的
      const valid = (id) => DAILY_POOL.some((x) => x.id === id);
      const bad = (this.state.dailies || []).filter((d) => !valid(d.id));
      if (bad.length) {
        const pool = DAILY_POOL.filter((x) => !this.state.dailies.some((d) => d.id === x.id));
        this.state.dailies = this.state.dailies.map((d) => {
          if (valid(d.id) || !pool.length) return d;
          return { id: pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id, baseline: { ...this.game.state.stats }, claimed: false };
        }).filter((d) => valid(d.id));
      }
      return;
    }
    const pool = [...DAILY_POOL];
    const picks = [];
    while (picks.length < DAILY_COUNT && pool.length) {
      picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id);
    }
    const baseline = { ...this.game.state.stats };
    this.state.dailyDate = key;
    this.state.dailies = picks.map((id) => ({ id, baseline, claimed: false }));
    if (this.game.started) this.game.toast('📅 每日任務已刷新', 'info');
  }

  dailyDefs() {
    return this.state.dailies.map((d) => ({ ...d, def: DAILY_POOL.find((x) => x.id === d.id) })).filter((d) => d.def);
  }

  /** 可領取數量（UI 徽章） */
  claimableCount() {
    let n = 0;
    const main = this.currentMain();
    if (main && this.isDone(main.cond)) n += 1;
    this.dailyDefs().forEach((d) => { if (!d.claimed && this.isDone(d.def.cond, d.baseline)) n += 1; });
    if (this.chestReady()) n += 1;
    n += this.game.weekly?.claimableCount?.() || 0; // v17.6：本週目標
    ACHIEVEMENTS.forEach((a) => { if (!this.state.achievements[a.id] && this.isDone(a.cond)) n += 1; });
    return n;
  }

  giveReward(reward) {
    const { item, ...rest } = reward;
    this.game.grant(rest, true);
    if (item) {
      const level = this.game.survivors.leader().level + 2;
      const it = this.game.equipment.generate({ level, rarity: item });
      this.game.equipment.addItem(it, '任務');
    }
  }

  claimMain() {
    const q = this.currentMain();
    if (!q || !this.isDone(q.cond)) return { ok: false, reason: '尚未完成' };
    this.giveReward(q.reward);
    this.state.mainIndex += 1;
    this.game.log(`📜 主線完成：「${q.name}」`, 'success');
    return { ok: true, msg: `完成主線「${q.name}」` };
  }

  // ---------- 每日物資箱 ----------

  /** 今天的每日任務是否都已領取 */
  allDailiesClaimed() {
    const list = this.dailyDefs();
    return list.length > 0 && list.every((d) => d.claimed);
  }

  chestReady() {
    return this.allDailiesClaimed() && this.state.chestDate !== this.state.dailyDate;
  }

  /** 物資箱裡各材料的權重：越高階越稀有 */
  static supplyWeights() {
    return Object.fromEntries(SUPPLY_KEYS.map((k) => {
      const sp = SUPPLIES[k];
      const w = sp.cat === 'med' ? medWeight(k) / 2 : 6 * (DAILY_CHEST.tierDecay ?? 0.45) ** (sp.tier - 1);
      return [k, w];
    }));
  }

  /** 每日物資箱開出彈藥的最低數量：使用這種彈藥、最耗彈的武器打兩場戰鬥的量 */
  static ammoFloor(key) {
    const per = Math.max(0, ...Object.values(AMMO_FOR).filter((x) => x.ammo === key).map((x) => x.perFight));
    return per * 2;
  }

  /** 開啟每日物資箱（使用存檔種子：重新讀檔結果不變） */
  openChest() {
    if (!this.chestReady()) return { ok: false, reason: this.allDailiesClaimed() ? '今天已經開過了' : '請先完成並領取今天全部的每日任務' };
    return withSeed(this.game.state.rng, 'craft', () => this.openChestNow());
  }

  openChestNow() {
    const g = this.game;
    this.state.chestDate = this.state.dailyDate;
    const level = (g.survivors.leader()?.level || 1) + 2;
    const { supplies, items, blueprints, coins } = this.rollChest(level);
    // v18.1：全服目標加成（每日物資箱材料）
    const cmul = g.goal?.buff('chest') || 1;
    if (cmul !== 1) Object.keys(supplies).forEach((k) => { if (['part', 'fabric'].includes(SUPPLIES[k]?.cat)) supplies[k] = Math.round(supplies[k] * cmul); });
    const got = g.grant({ ...supplies, ...(coins ? { coins } : {}) });
    const kept = items.filter((it) => g.equipment.addItem(it, '每日物資箱'));
    g.state.inventory.blueprints.push(...blueprints);
    g.state.stats.chestsOpened = (g.state.stats.chestsOpened || 0) + 1;
    const lines = QuestSystem.chestLines(got, kept, blueprints);
    g.log(`🎁 開啟每日物資箱：${lines.join('、') || '（倉庫已滿，什麼都放不下）'}`, 'loot');
    return { ok: true, lines, items: kept, msg: '🎁 每日物資箱已開啟' };
  }

  /** v17.6：物資箱開出的內容文字 */
  static chestLines(got, kept, blueprints) {
    return [
      ...(got.coins > 0 ? [`💰 金錢 ×${Number(fmtQty(got.coins)).toLocaleString()}`] : []),
      ...Object.entries(got).filter(([k, v]) => v > 0 && SUPPLIES[k]).map(([k, v]) => `${SUPPLIES[k].icon} ${SUPPLIES[k].name} ×${fmtQty(v)}`),
      ...kept.map((it) => `🎁 ${RARITIES[it.rarity].name}「${it.name}」`),
      ...blueprints.map(() => '📜 設計圖'),
    ];
  }

  /** 每日物資箱的內容（不入庫；每週物資箱也用這個開 3 次） */
  rollChest(level) {
    const g = this.game;
    const supplies = {};
    const items = [];
    const blueprints = [];
    const n = randInt(DAILY_CHEST.rolls[0], DAILY_CHEST.rolls[1]);
    const weights = QuestSystem.supplyWeights();
    for (let i = 0; i < n; i += 1) {
      const kind = weightedPick(DAILY_CHEST.kinds);
      if (kind === 'supply') {
        const k = weightedPick(weights);
        const sp = SUPPLIES[k];
        let amount = Math.max(1, Math.round((sp.cat === 'ammo' ? 12 : sp.cat === 'med' ? 1.5 : 5) * (6 - sp.tier) / 3 * randFloat(0.6, 1.4) * (DAILY_CHEST.supplyMul || 1)));
        // 彈藥至少夠用這種彈藥最耗彈的武器打兩場戰鬥
        if (sp.cat === 'ammo') amount = Math.max(amount, QuestSystem.ammoFloor(k));
        supplies[k] = (supplies[k] || 0) + amount;
      } else if (kind === 'gear') {
        // v17.0.2：依指揮官等級保底品級
        let rarity = weightedPick(DAILY_CHEST.gearRarity);
        const floor = (DAILY_CHEST.gearFloor || []).find(([lv]) => level - 2 >= lv)?.[1];
        if (floor && RARITY_ORDER.indexOf(rarity) < RARITY_ORDER.indexOf(floor)) rarity = floor;
        items.push(g.equipment.generate({ level, type: pick(Object.keys(ITEM_TYPES)), rarity }));
      } else {
        blueprints.push(g.equipment.makeBlueprint(level));
      }
    }
    // v17.0.2：金錢（指揮官等級 × coinsPerLevel）
    const coins = Math.max(0, Math.round((level - 2) * (DAILY_CHEST.coinsPerLevel || 0)));
    return {
      supplies, items, blueprints, coins,
    };
  }

  claimDaily(id) {
    const d = this.dailyDefs().find((x) => x.id === id);
    if (!d || d.claimed || !this.isDone(d.def.cond, d.baseline)) return { ok: false, reason: '尚未完成' };
    this.state.dailies.find((x) => x.id === id).claimed = true;
    this.giveReward(d.def.reward);
    return { ok: true, msg: `完成每日「${d.def.name}」` };
  }

  claimAchievement(id) {
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a || this.state.achievements[id] || !this.isDone(a.cond)) return { ok: false, reason: '尚未達成' };
    this.state.achievements[id] = Date.now();
    this.giveReward(a.reward);
    this.game.log(`🏅 成就解鎖：「${a.name}」`, 'legendary');
    return { ok: true, msg: `成就「${a.name}」` };
  }

  /** 可以一次領取的獎勵數（主線、每日、本週目標、成就；不含物資箱） */
  bulkCount() {
    const wk = this.game.weekly;
    return this.claimableCount() - (this.chestReady() ? 1 : 0) - (wk?.chestReady?.() ? 1 : 0);
  }

  /** 一次領取主線、每日、本週目標、成就；倉庫已滿時保留有裝備的獎勵，避免裝備遺失 */
  claimAll() {
    const eq = this.game.equipment;
    const wk = this.game.weekly;
    let n = 0;
    let kept = 0;
    const take = (reward, claim) => {
      if (reward?.item && eq.storeUsed() >= eq.storeCap()) { kept += 1; return false; }
      const { ok } = claim();
      if (ok) n += 1;
      return ok;
    };
    // 領到的裝備可能讓其他成就、主線當場完成：重複到沒有新的可領
    let before;
    do {
      before = n;
      kept = 0;
      this.dailyDefs().filter((d) => !d.claimed && this.isDone(d.def.cond, d.baseline)).forEach((d) => take(d.def.reward, () => this.claimDaily(d.id)));
      if (wk) wk.goals().filter((id) => !wk.claimed(id) && wk.isDone(id)).forEach((id) => take(null, () => wk.claim(id)));
      ACHIEVEMENTS.filter((a) => !this.state.achievements[a.id] && this.isDone(a.cond)).forEach((a) => take(a.reward, () => this.claimAchievement(a.id)));
      const main = this.currentMain();
      if (main && this.isDone(main.cond)) take(main.reward, () => this.claimMain());
    } while (n > before);
    const note = kept ? `${kept} 項有裝備獎勵，倉庫已滿先保留` : '';
    if (!n) return { ok: false, reason: note || '目前沒有可以領取的獎勵' };
    return { ok: true, n, kept, msg: `🎁 已領取 ${n} 項獎勵${note ? `（${note}）` : ''}` };
  }

  rewardText(reward) {
    const names = { coins: '💰', parts: '⚙️', food: '🥫', wood: '🪵', fuel: '⛽' };
    return Object.entries(reward)
      .map(([k, v]) => (k === 'item' ? `🎁${RARITIES[v]?.name || v}裝備` : `${names[k] || (SUPPLIES[k] ? `${SUPPLIES[k].icon}${SUPPLIES[k].name}` : k)}${v}`))
      .join(' ');
  }

  update() {
    this.ensureDaily();
    this.game.weekly?.ensure?.();
    this.game.state.stats.daysSurvived = Math.max(this.game.state.stats.daysSurvived, this.game.time.survivalDay() - 1);
  }
}
