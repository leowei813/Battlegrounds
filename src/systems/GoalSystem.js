import { GOAL } from '../config/commissions.js';
import { SUPPLIES } from '../config/supplies.js';
import { canAfford, payCost } from './costUtils.js';
import { CommissionSystem, twDay, cmItemsText } from './CommissionSystem.js';
import { QuestSystem } from './QuestSystem.js';
import { weekIndex, weekStart } from './weekTheme.js';
import { withSeed } from '../utils/math.js';

/**
 * v18.1：全服共同目標「無線電塔」。
 * 共用資料（種類 goal、編號 w週次）：{ pts, h: { 玩家: [名稱, 點數] } }
 * 存檔 state.goal = { day, dayPts: 今天已捐點數, last: { week, pts, mine, rank }（上週結果，讀到後固定）, claimed: 已領貢獻獎勵的週次 }
 */
export class GoalSystem {
  constructor(game) {
    this.game = game;
    game.shared?.watch(GOAL.kind, 5);
  }

  get st() {
    const s = this.game.state;
    if (!s.goal || typeof s.goal !== 'object') s.goal = {};
    return s.goal;
  }

  static idOf(week) {
    return `w${week}`;
  }

  me() {
    return this.game.shared?.store().me || 'local';
  }

  record(week) {
    return this.game.shared?.get(GOAL.kind, GoalSystem.idOf(week)) || null;
  }

  /** 已達到的階段數 */
  static stageOf(pts) {
    return GOAL.stages.filter((s) => pts >= s.pts).length;
  }

  /** 本週狀態 */
  status(now = Date.now()) {
    const w = weekIndex(now);
    const rec = this.record(w);
    const pts = Math.round(Number(rec?.pts) || 0);
    const rank = this.ranking(rec);
    const i = rank.findIndex((x) => x.p === this.me());
    return {
      week: w, pts, stage: GoalSystem.stageOf(pts), players: rank.length, mine: i >= 0 ? rank[i].pts : 0, rank: i >= 0 ? i + 1 : null, endAt: weekStart(w + 1),
    };
  }

  ranking(rec) {
    return Object.entries(rec?.h || {}).map(([p, x]) => ({ p, name: String(x?.[0] || '倖存者'), pts: Math.round(Number(x?.[1]) || 0) }))
      .sort((a, b) => b.pts - a.pts || a.p.localeCompare(b.p));
  }

  /** 上週的結果（讀到共用資料後固定在存檔） */
  last(now = Date.now()) {
    const w = weekIndex(now) - 1;
    if (this.st.last?.week === w) return this.st.last;
    const rec = this.record(w);
    if (!rec) return null;
    const rank = this.ranking(rec);
    const i = rank.findIndex((x) => x.p === this.me());
    this.st.last = {
      week: w, pts: Math.round(Number(rec.pts) || 0), mine: i >= 0 ? rank[i].pts : 0, rank: i >= 0 ? i + 1 : null,
    };
    return this.st.last;
  }

  /** 本週生效中的加成（上週達到的階段） */
  activeStages(now = Date.now()) {
    const l = this.last(now);
    return l ? GOAL.stages.slice(0, GoalSystem.stageOf(l.pts)) : [];
  }

  /** 某項效果的倍率（loot、speed、chest） */
  buff(key, now = Date.now()) {
    return this.activeStages(now).filter((s) => s.fx === key).reduce((m, s) => m * s.mul, 1);
  }

  // ---------- 貢獻 ----------

  /** 為本週目標加點數（捐材料、完成委託） */
  add(pts, now = Date.now()) {
    const n = Math.round(Number(pts) || 0);
    if (n <= 0 || !this.game.shared) return Promise.resolve({ ok: false });
    const me = this.me();
    const name = String(this.game.state.player?.name || '倖存者').slice(0, 16);
    const write = () => this.game.shared.update(GOAL.kind, GoalSystem.idOf(weekIndex(now)), (cur) => {
      const x = { pts: 0, h: {}, ...(cur || {}) };
      x.h = { ...(x.h || {}) };
      const mine = Number(x.h[me]?.[1]) || 0;
      x.h[me] = [name, mine + n];
      x.pts = (Number(x.pts) || 0) + n;
      return { data: x };
    }, { lat: null, lon: null });
    // 同一位玩家的寫入依序進行；很多人同時寫入（衝突）時稍等再試
    const attempt = async () => {
      let r;
      for (let i = 0; i < 4; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        r = await write();
        if (r?.ok || !r?.net) break;
        // eslint-disable-next-line no-await-in-loop
        await new Promise((res) => { setTimeout(res, 50 * (i + 1) + Math.random() * 100); });
      }
      this.game.bus?.emit?.('goal:changed');
      return r;
    };
    this.queue = (this.queue || Promise.resolve()).catch(() => {}).then(attempt);
    return this.queue;
  }

  /** 今天還能捐的點數 */
  dayLeft(now = Date.now()) {
    const d = twDay(now);
    if (this.st.day !== d) { this.st.day = d; this.st.dayPts = 0; }
    return Math.max(0, GOAL.dailyCap - (this.st.dayPts || 0));
  }

  /** 一批材料的點數 */
  static pointsOf(mats) {
    return Math.floor(Object.entries(mats || {}).reduce((s, [k, v]) => s + CommissionSystem.valueOf(k) * Math.max(0, Math.floor(v) || 0), 0));
  }

  /** 自動分配要捐的材料：frac＝用掉今天剩餘額度的比例，ex＝不捐的材料；先各捐一半庫存，不夠再捐另一半 */
  donatePlan(frac = 1, now = Date.now()) {
    let left = Math.floor(this.dayLeft(now) * frac);
    const mats = {};
    const list = this.donatable().filter((x) => this.givePicked(x.key)).sort((a, b) => b.have * b.value - a.have * a.value || a.key.localeCompare(b.key));
    for (const part of [0.5, 1]) {
      for (const x of list) {
        const had = mats[x.key] || 0;
        const n = Math.min(Math.floor(x.have * part) - had, Math.floor(left / x.value + 1e-9));
        if (n > 0) { mats[x.key] = had + n; left -= n * x.value; }
      }
    }
    return { mats, pts: GoalSystem.pointsOf(mats) };
  }

  /** v19.31：這種材料是否選為要捐（give 是選好的清單，沒有設定時全部都捐） */
  givePicked(key) {
    return !Array.isArray(this.st.give) || this.st.give.includes(key);
  }

  /** 選或取消一種材料（存檔記住） */
  toggleGive(key) {
    const now = Array.isArray(this.st.give) ? this.st.give : this.donatable().map((x) => x.key);
    this.st.give = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
  }

  /** 全選（之後取得的新材料也算）或全不選 */
  giveAll(on) {
    if (on) delete this.st.give; else this.st.give = [];
  }

  /** 捐材料（零件、布料） */
  donate(mats, now = Date.now()) {
    const g = this.game;
    const clean = Object.fromEntries(Object.entries(mats || {}).map(([k, v]) => [k, Math.max(0, Math.floor(Number(v) || 0))]).filter(([k, v]) => v > 0 && CommissionSystem.valueOf(k) > 0));
    if (!Object.keys(clean).length) return { ok: false, reason: '請輸入要捐的零件或布料數量' };
    if (!g.shelter.hasShelter()) return { ok: false, reason: '請先建立避難所' };
    if (!canAfford(g.state, clean)) return { ok: false, reason: '材料不足' };
    const pts = GoalSystem.pointsOf(clean);
    if (pts <= 0) return { ok: false, reason: '點數不足 1 點，請多捐一些' };
    const left = this.dayLeft(now);
    if (pts > left) return { ok: false, reason: `今天最多還能捐 💠${left} 點（這次 ${pts} 點）` };
    payCost(g.state, clean);
    this.st.dayPts = (this.st.dayPts || 0) + pts;
    this.add(pts, now).then((r) => {
      if (r && r.ok === false && r.reason) {
        // 寫入失敗：退回材料與今天的額度
        g.grant(clean, true);
        this.st.dayPts = Math.max(0, (this.st.dayPts || 0) - pts);
        g.log(`📡 捐獻失敗（${r.reason}），材料已退回`, 'danger');
      }
    }).catch(() => {});
    g.log(`📡 捐給${GOAL.name}：${cmItemsText(clean)}（💠${pts}）`, 'info');
    return { ok: true, msg: `📡 捐出 💠${pts} 點`, pts };
  }

  // ---------- 貢獻獎勵（上週） ----------

  rewardReady(now = Date.now()) {
    const l = this.last(now);
    return !!l && l.mine >= GOAL.minReward && this.st.claimed !== l.week;
  }

  claimReward(now = Date.now()) {
    const g = this.game;
    if (!this.rewardReady(now)) return { ok: false, reason: '沒有可以領取的貢獻獎勵' };
    const l = this.last(now);
    this.st.claimed = l.week;
    return withSeed(g.state.rng, 'craft', () => {
      const level = (g.survivors.leader()?.level || 1) + 2;
      const r = g.quests.rollChest(level);
      const coins = r.coins + (l.rank && l.rank <= GOAL.top ? GOAL.topCoins : 0);
      const got = g.grant({ ...r.supplies, ...(coins ? { coins } : {}) });
      const kept = r.items.filter((it) => g.equipment.addItem(it, '貢獻獎勵'));
      g.state.inventory.blueprints.push(...r.blueprints);
      const lines = QuestSystem.chestLines(got, kept, r.blueprints);
      g.log(`📡 ${GOAL.name}貢獻獎勵（上週 💠${l.mine}${l.rank ? `・第 ${l.rank} 名` : ''}）：${lines.join('、')}`, 'loot');
      return { ok: true, msg: '📡 領取貢獻獎勵', lines };
    });
  }

  /** 捐獻視窗列出的材料（倉庫裡的零件、布料，數量多的排前面） */
  donatable() {
    const sup = this.game.state.supplies || {};
    return Object.entries(sup).filter(([k, v]) => v > 0 && CommissionSystem.valueOf(k) > 0)
      .map(([k, v]) => ({ key: k, have: Math.floor(v), value: CommissionSystem.valueOf(k), tier: SUPPLIES[k].tier }))
      .sort((a, b) => b.have - a.have || a.key.localeCompare(b.key));
  }
}
