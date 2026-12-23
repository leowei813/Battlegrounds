import {
  WEEK_GOALS, WEEK_GOAL_KEYS, WEEK_GOAL_COUNT, WEEK_REWARD, WEEK_HARDER_FROM,
} from '../config/weekly.js';
import { RARITY_ORDER, ITEM_TYPES } from '../config/equipment.js';
import { WeekTheme, weekIndex } from './weekTheme.js';
import { pickTierSupply } from './WorldBossSystem.js';
import { QuestSystem } from './QuestSystem.js';
import { seeded } from '../multiplayer/worldGrid.js';
import {
  withSeed, pick, chance, randInt,
} from '../utils/math.js';

/**
 * v17.6：每週主題與本週目標。
 * 主題與目標依週次決定（所有玩家相同）；進度＝目前統計 − 本週第一次上線時的統計。
 * 存檔：state.weekly = { week, baseline, claimed: [目標], chest: 已開每週物資箱 }
 */
export class WeeklySystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    s.weekly = s.weekly || { week: null, baseline: {}, claimed: [], chest: false };
    return s.weekly;
  }

  /** 本週主題（強制為 'none' 時 null） */
  theme(now = Date.now()) {
    return WeekTheme.at(now);
  }

  /** 某週的 5 個目標：主題目標＋依週次固定抽出的 4 項（所有玩家相同） */
  static goalsOf(week, themeGoal) {
    const rest = WEEK_GOAL_KEYS.filter((k) => k !== themeGoal && (WEEK_GOALS[k].from ?? -Infinity) <= week);
    const picks = seeded(`wk:${week}`, () => {
      const pool = [...rest];
      const out = [];
      while (out.length < WEEK_GOAL_COUNT - (themeGoal ? 1 : 0) && pool.length) out.push(pool.splice(randInt(0, pool.length - 1), 1)[0]);
      return out;
    });
    return [...(themeGoal ? [themeGoal] : []), ...picks];
  }

  goals(now = Date.now()) {
    const t = this.theme(now);
    return WeeklySystem.goalsOf(weekIndex(now), t?.goal || null);
  }

  /** 換週：記下本週開始時的統計 */
  ensure(now = Date.now()) {
    const w = weekIndex(now);
    if (this.st.week === w) return false;
    this.st.week = w;
    this.st.baseline = { ...this.game.state.stats };
    this.st.claimed = [];
    this.st.chest = false;
    if (this.game.started) this.game.toast?.(`📅 新的一週：${this.theme(now)?.name || '本週目標'}已更新`, 'info');
    return true;
  }

  /** 目標數量（依存檔所在的週次；難度調整從指定的週一開始） */
  need(id) {
    const g = WEEK_GOALS[id];
    const week = this.st.week ?? weekIndex(Date.now());
    return week < WEEK_HARDER_FROM ? g.before ?? g.value : g.value;
  }

  /** 目標名稱（含數量），例如「屍潮擊殺 25,000 隻」 */
  goalName(id) {
    const g = WEEK_GOALS[id];
    return g ? `${g.name} ${this.need(id).toLocaleString()} ${g.unit}` : '';
  }

  /** 目標進度 { cur, max } */
  progress(id) {
    const g = WEEK_GOALS[id];
    const s = this.game.state.stats;
    const b = this.st.baseline || {};
    const d = (k) => (Number(s[k]) || 0) - (Number(b[k]) || 0);
    const cur = Math.max(0, d(g.stat) - (g.minus ? d(g.minus) : 0));
    return { cur, max: this.need(id) };
  }

  isDone(id) {
    const p = this.progress(id);
    return p.cur >= p.max;
  }

  claimed(id) {
    return this.st.claimed.includes(id);
  }

  claimableCount(now = Date.now()) {
    if (this.st.week !== weekIndex(now)) return 0;
    return this.goals(now).filter((id) => !this.claimed(id) && this.isDone(id)).length + (this.chestReady(now) ? 1 : 0);
  }

  /** 完成一項的獎勵 */
  rewardOf(id, now = Date.now()) {
    const R = WEEK_REWARD.goal;
    return {
      coins: this.theme(now)?.goal === id ? R.themeCoins : R.coins, t2: R.t2 || 0, t3: R.t3 || 0, t4: R.t4 || 0, parts: R.parts || 0,
    };
  }

  rewardText(id, now = Date.now()) {
    const r = this.rewardOf(id, now);
    return [`💰 ${r.coins.toLocaleString()}`, ...[[2, r.t2], [3, r.t3], [4, r.t4]].filter(([, n]) => n > 0).map(([t, n]) => `🔩 ${t} 階材料 ×${n}`), ...(r.parts ? [`⚙️ 稀有材料 ×${r.parts}`] : [])].join('・');
  }

  /** 領取一項（材料依存檔種子固定） */
  claim(id, now = Date.now()) {
    this.ensure(now);
    if (!this.goals(now).includes(id)) return { ok: false, reason: '不是本週的目標' };
    if (this.claimed(id)) return { ok: false, reason: '已經領取過了' };
    if (!this.isDone(id)) return { ok: false, reason: '尚未完成' };
    const g = this.game;
    const r = this.rewardOf(id, now);
    const gained = withSeed(g.state.rng, 'craft', () => {
      const out = { coins: r.coins, ...(r.parts ? { parts: r.parts } : {}) };
      const add = (tier, n) => {
        for (let i = 0; i < n; i += 1) {
          const k = pickTierSupply(chance(0.65) ? 'part' : 'fabric', tier) || pickTierSupply('part', tier);
          if (k) out[k] = (out[k] || 0) + 1;
        }
      };
      add(2, r.t2);
      add(3, r.t3);
      add(4, r.t4);
      return out;
    });
    g.grant(gained, true);
    this.st.claimed = [...this.st.claimed, id];
    const def = WEEK_GOALS[id];
    g.log(`📅 本週目標完成：「${def.name}」`, 'success');
    return { ok: true, msg: `本週目標「${def.name}」完成` };
  }

  chestReady(now = Date.now()) {
    const list = this.goals(now);
    return this.st.week === weekIndex(now) && !this.st.chest && list.length > 0 && list.every((id) => this.claimed(id));
  }

  /** 每週物資箱：每日物資箱 × chest.mul 的內容，保底 1 件精良以上裝備 */
  openChest(now = Date.now()) {
    if (!this.chestReady(now)) return { ok: false, reason: this.st.chest ? '本週已經開過了' : '請先完成並領取全部本週目標' };
    const g = this.game;
    return withSeed(g.state.rng, 'craft', () => {
      this.st.chest = true;
      const level = (g.survivors.leader()?.level || 1) + 2;
      const all = {
        supplies: {}, items: [], blueprints: [], coins: 0,
      };
      // v19.2：可以是小數（最後一箱只有材料與金錢，依比例）
      const mul = WEEK_REWARD.chest.mul;
      for (let i = 0; i < Math.ceil(mul); i += 1) {
        const f = Math.min(1, mul - i);
        const r = g.quests.rollChest(level);
        Object.entries(r.supplies).forEach(([k, v]) => { const n = Math.round(v * f); if (n > 0) all.supplies[k] = (all.supplies[k] || 0) + n; });
        if (f >= 1) { all.items.push(...r.items); all.blueprints.push(...r.blueprints); }
        all.coins += Math.round(r.coins * f);
      }
      const floor = WEEK_REWARD.chest.floor;
      if (!all.items.some((it) => RARITY_ORDER.indexOf(it.rarity) >= RARITY_ORDER.indexOf(floor))) {
        all.items.push(g.equipment.generate({ level, type: pick(Object.keys(ITEM_TYPES)), rarity: floor }));
      }
      const got = g.grant({ ...all.supplies, ...(all.coins ? { coins: all.coins } : {}) });
      const kept = all.items.filter((it) => g.equipment.addItem(it, '每週物資箱'));
      g.state.inventory.blueprints.push(...all.blueprints);
      const lines = QuestSystem.chestLines(got, kept, all.blueprints);
      g.log(`🎁 開啟每週物資箱：${lines.join('、') || '（倉庫已滿，什麼都放不下）'}`, 'loot');
      return {
        ok: true, lines, items: kept, msg: '🎁 每週物資箱已開啟',
      };
    });
  }
}
