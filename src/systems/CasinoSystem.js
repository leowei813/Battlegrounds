import { CASINO, SLOT_SYMBOLS, SLOT_KEYS, SLOT_RING, slotWeights, toTokens, UPGRADE_CARDS, CARD_KEYS, STAR_UP, starCost } from '../config/casino.js';
import { ITEM_TYPES } from '../config/equipment.js';
import { randInt } from '../utils/math.js';

/** 依權重抽一個（可指定亂數來源，方便測試） */
function pickW(table, rnd) {
  const entries = Object.entries(table);
  const total = entries.reduce((a, [, w]) => a + Math.max(0, w), 0);
  let r = rnd() * total;
  for (const [k, w] of entries) {
    r -= Math.max(0, w);
    if (r <= 0) return k;
  }
  return entries[entries.length - 1][0];
}
import { twDay } from './CommissionSystem.js';

/** 兌換幣顯示：最多 3 位小數 */
export const fmtTok = (n) => (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

/**
 * v19.4：地下賭場「廢墟小瑪莉」。
 * 開始時立刻扣款並算出結果（燈停在哪一格、好運燈多送的燈、贏得的金錢、裝備箱）；
 * 贏得的獎金先放在「待領」，可以收下或比大小加倍（離開或下一局開始時自動收下）。
 * v19.16：獎金改為兌換幣（state.player.tokens）；升級卡格送升級卡（state.cards）；兌換所換卡、裝備／載具升星。
 * 存檔 state.casino = { day, wagered, bets, pending（兌換幣）, last, log }
 */
export class CasinoSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.casino || typeof s.casino !== 'object') s.casino = {};
    const c = s.casino;
    const day = twDay(Date.now());
    if (c.day !== day) Object.assign(c, { day, wagered: 0 });
    c.bets = c.bets || {};
    c.log = c.log || [];
    c.pending = c.pending || 0;
    return c;
  }

  betTotal(bets = this.st.bets) {
    return SLOT_KEYS.reduce((a, k) => a + (Number(bets[k]) || 0), 0);
  }

  dailyLeft() {
    return Math.max(0, CASINO.dailyMax - this.st.wagered);
  }

  /** v19.17：這局還能再押多少（今日剩餘額度扣掉這局已押的） */
  betRoom() {
    return Math.max(0, this.dailyLeft() - this.betTotal());
  }

  /** 在某個圖案加注（chip＝每次加多少） */
  addBet(key, chip) {
    if (!SLOT_SYMBOLS[key]) return { ok: false, reason: '沒有這個圖案' };
    const st = this.st;
    const cur = Number(st.bets[key]) || 0;
    const add = Math.min(Number(chip) || 0, CASINO.betMax - cur);
    if (add <= 0) return { ok: false, reason: `每種圖案最多押 💰${CASINO.betMax}` };
    // v19.17：押注不能超過今天剩下的下注額度（扣掉這局已押的）
    const room = this.betRoom();
    if (add > room) return { ok: false, reason: room > 0 ? `今日下注額度只剩 💰${room.toLocaleString()}，無法再下注` : '今日下注額度已用完，明天 00:00 重置' };
    st.bets = { ...st.bets, [key]: cur + add };
    return { ok: true };
  }

  addAll(chip) {
    // v19.17：額度不夠全部押就不押，並提醒剩餘額度
    const need = SLOT_KEYS.reduce((a, k) => a + Math.max(0, Math.min(Number(chip) || 0, CASINO.betMax - (Number(this.st.bets[k]) || 0))), 0);
    const room = this.betRoom();
    if (need > room) return { ok: false, reason: room > 0 ? `今日下注額度只剩 💰${room.toLocaleString()}，無法全部押 +${chip}` : '今日下注額度已用完，明天 00:00 重置' };
    SLOT_KEYS.forEach((k) => this.addBet(k, chip));
    return { ok: true };
  }

  clearBets() {
    this.st.bets = {};
    return { ok: true };
  }

  /** 依權重抽一格（可限制只抽圖案格） */
  rollCell(rnd = Math.random, fruitOnly = false, total = this.betTotal()) {
    const table = {};
    slotWeights(total).forEach((w, i) => { if (!fruitOnly || SLOT_SYMBOLS[SLOT_RING[i]]) table[i] = w; });
    return Number(pickW(table, rnd));
  }

  canSpin() {
    const st = this.st;
    const total = this.betTotal();
    if (total <= 0) return { ok: false, reason: '請先押注' };
    if (total > this.dailyLeft()) return { ok: false, reason: `今天的下注額度剩 💰${this.dailyLeft().toLocaleString()}` };
    if (this.game.state.player.coins < total) return { ok: false, reason: '金錢不足' };
    return { ok: true };
  }

  /** 開始：扣款、決定結果（贏的金錢先放待領） */
  spin(rnd = Math.random) {
    const can = this.canSpin();
    if (!can.ok) return can;
    const g = this.game;
    const st = this.st;
    this.collect();
    const bets = { ...st.bets };
    const total = this.betTotal(bets);
    g.state.player.coins -= total;
    st.wagered += total;
    const idx = this.rollCell(rnd, false, total);
    const kind = SLOT_RING[idx];
    const pay = (i) => { const k = SLOT_RING[i]; return (Number(bets[k]) || 0) * (SLOT_SYMBOLS[k]?.mul || 0); };
    let coinsWon = 0;
    const extra = [];
    let card = null;
    if (SLOT_SYMBOLS[kind]) coinsWon = pay(idx);
    else if (kind === 'lucky') {
      const n = randInt(CASINO.luckyExtra[0], CASINO.luckyExtra[1]);
      for (let j = 0; j < n; j += 1) {
        const e = this.rollCell(rnd, true, total);
        extra.push(e);
        coinsWon += pay(e);
      }
    } else if (kind === 'card') {
      card = CARD_KEYS[Math.floor(rnd() * CARD_KEYS.length) % CARD_KEYS.length];
      this.addCards(card, 1);
    }
    const win = toTokens(coinsWon);
    st.pending = win;
    const res = { ok: true, idx, kind, extra, win, coinsWon, card, total, at: Date.now() };
    st.last = { idx, extra, win, coinsWon, kind, card, total };
    this.addLog(res);
    g.state.stats.casinoSpins = (g.state.stats.casinoSpins || 0) + 1;
    return res;
  }

  /** 兌換幣（v19.16） */
  get tokens() {
    return Number(this.game.state.player.tokens) || 0;
  }

  addTokens(n) {
    const p = this.game.state.player;
    p.tokens = Math.round(((Number(p.tokens) || 0) + (Number(n) || 0)) * 1000) / 1000;
  }

  get cards() {
    const s = this.game.state;
    if (!s.cards || typeof s.cards !== 'object') s.cards = {};
    return s.cards;
  }

  addCards(key, n) {
    if (!UPGRADE_CARDS[key]) return;
    this.cards[key] = (Number(this.cards[key]) || 0) + n;
  }

  /** 兌換所：用兌換幣換升級卡 */
  buyCard(key, n = 1) {
    if (!UPGRADE_CARDS[key]) return { ok: false, reason: '沒有這種升級卡' };
    const qty = Math.max(1, Math.floor(Number(n) || 1));
    const cost = STAR_UP.cardPrice * qty;
    if (this.tokens < cost) return { ok: false, reason: `兌換幣不足（需要 🎟️${cost.toLocaleString()}）` };
    this.addTokens(-cost);
    this.addCards(key, qty);
    this.game.log(`🎟️ 兌換了 ${UPGRADE_CARDS[key].name}升級卡 ×${qty}`, 'loot');
    return { ok: true, msg: `換到 ${UPGRADE_CARDS[key].icon} ${UPGRADE_CARDS[key].name}升級卡 ×${qty}` };
  }

  /** 裝備用哪種卡（依部位） */
  cardOfItem(item) {
    const slot = ITEM_TYPES[item?.type]?.slot;
    return UPGRADE_CARDS[slot] ? slot : null;
  }

  /** 升星資訊：用哪種卡、要幾張、有幾張 */
  starInfo(target, isVehicle = false) {
    const key = isVehicle ? 'vehicle' : this.cardOfItem(target);
    const cur = Number(target?.star) || 0;
    const need = starCost(cur);
    const have = key ? Number(this.cards[key]) || 0 : 0;
    return { key, cur, need, have, max: cur >= STAR_UP.max, ok: !!key && cur < STAR_UP.max && have >= need };
  }

  /** 升星（裝備或載具） */
  starUp(target, isVehicle = false) {
    if (!target) return { ok: false, reason: '找不到' };
    const info = this.starInfo(target, isVehicle);
    if (!info.key) return { ok: false, reason: '這個不能升星' };
    if (info.max) return { ok: false, reason: `已經是最高 ★${STAR_UP.max}` };
    if (!info.ok) return { ok: false, reason: `${UPGRADE_CARDS[info.key].name}升級卡不足（${info.have}/${info.need}）` };
    this.cards[info.key] -= info.need;
    target.star = info.cur + 1;
    // 升過星的裝備與載具自動上鎖，避免被拆解或賣掉
    target.locked = true;
    if (!isVehicle) {
      target.power = this.game.equipment.itemPower(target);
    }
    if (isVehicle) {
      // 最大耐久提高時，目前耐久一起補上增加的部分
      const vs = this.game.vehicles;
      const before = Math.round(vs.def(target).durability * (1 + STAR_UP.pct * info.cur));
      target.durability = Math.max(0, target.durability + (vs.maxDurability(target) - before));
    }
    const name = isVehicle ? this.game.vehicles.def(target).name : target.name;
    this.game.log(`⭐ ${name} 升到 ★${target.star}`, 'loot');
    return { ok: true, msg: `⭐ ${name} 升到 ★${target.star}（全能力 +${Math.round(STAR_UP.pct * target.star * 100)}%）` };
  }

  /** 裝備不含星級的戰力（比較基底用） */
  basePower(item) {
    return this.game.equipment.itemPower({ ...item, star: 0 });
  }

  /** 星級轉移：可以轉給哪些裝備（同部位、星數較少） */
  moveTargets(item) {
    const n = Number(item?.star) || 0;
    if (!n) return [];
    return this.game.state.inventory.items.filter((i) => i.id !== item.id && i.slot === item.slot && (Number(i.star) || 0) < n);
  }

  moveCost(item) {
    return STAR_UP.movePerStar * (Number(item?.star) || 0);
  }

  /** 星級轉移：星數交換（只能轉給星數較少的），每顆星 💰1 萬 */
  moveStars(fromId, toId) {
    const eq = this.game.equipment;
    const a = eq.getItem(fromId);
    const b = eq.getItem(toId);
    if (!a || !b) return { ok: false, reason: '找不到裝備' };
    if (!(a.star > 0)) return { ok: false, reason: '這件裝備沒有星級' };
    if (!this.moveTargets(a).includes(b)) return { ok: false, reason: '只能轉給同部位、星數較少的裝備' };
    const cost = this.moveCost(a);
    const p = this.game.state.player;
    if (p.coins < cost) return { ok: false, reason: `金錢不足（需要 💰${cost.toLocaleString()}）` };
    p.coins -= cost;
    const sa = a.star;
    a.star = Number(b.star) || 0;
    b.star = sa;
    b.locked = true;
    a.power = eq.itemPower(a);
    b.power = eq.itemPower(b);
    this.game.log(`⭐ 把「${a.name}」的 ★${sa} 轉移到「${b.name}」（💰${cost.toLocaleString()}）`, 'info');
    return { ok: true, msg: `⭐ ★${sa} 已轉移到「${b.name}」` };
  }

  /** 身上有星的裝備，倉庫裡同部位有基底更好的裝備（快速換裝提示用） */
  betterBase(item) {
    if (!(item?.star > 0)) return null;
    const base = this.basePower(item);
    return this.moveTargets(item).filter((i) => !this.game.equipment.equippedBy(i.id)).sort((x, y) => this.basePower(y) - this.basePower(x)).find((i) => this.basePower(i) > base) || null;
  }

  /**
   * 快速換裝的星級轉移建議：身上有星的裝備，倉庫裡同部位裝備若拿到這些星級後
   * 比「不轉移的最佳選擇」更強，就建議轉移（依隊員實際戰力比較）。
   */
  quickMovePlan(svId) {
    const g = this.game;
    const eq = g.equipment;
    const sv = g.survivors.get(svId);
    if (!sv || sv.status !== 'idle') return [];
    const homeIds = new Set(g.state.survivors.filter((s) => g.survivors.atShelter(s)).map((s) => s.id));
    const modeOf = (slot) => (slot === 'weapon' ? 'ranged' : slot === 'melee' ? 'melee' : 'auto');
    const powerWith = (slot, id) => {
      const prev = sv.equipment[slot];
      sv.equipment[slot] = id;
      const p = g.survivors.stats(sv, modeOf(slot)).power;
      sv.equipment[slot] = prev;
      return p;
    };
    const plan = [];
    Object.keys(sv.equipment).forEach((slot) => {
      const cur = eq.getItem(sv.equipment[slot]);
      if (!(cur?.star > 0)) return;
      const pool = eq.items.filter((i) => i.slot === slot && !eq.equippedBy(i.id)
        && ((i.loc || 'store') === 'store' || homeIds.has(i.loc)) && eq.canWear(sv, i));
      const now = g.survivors.stats(sv, modeOf(slot)).power;
      const plain = Math.max(now, ...pool.map((i) => powerWith(slot, i.id)));
      let best = null;
      let bestPow = plain;
      pool.filter((i) => (Number(i.star) || 0) < cur.star).forEach((i) => {
        const a = cur.star;
        const b = Number(i.star) || 0;
        cur.star = b; i.star = a;
        const p = powerWith(slot, i.id);
        cur.star = a; i.star = b;
        if (p > bestPow) { best = i; bestPow = p; }
      });
      if (best) plan.push({ slot, from: cur.id, to: best.id, star: cur.star, gain: bestPow - now, cost: this.moveCost(cur) });
    });
    return plan;
  }

  /** 全員換裝的轉移清單：戰力高的人優先，同一件裝備只會轉移一次 */
  allMovePlan() {
    const used = new Set();
    return this.game.equipment.equipOrder().map((sv) => ({ id: sv.id, plan: this.quickMovePlan(sv.id).filter((m) => !used.has(m.to) && used.add(m.to)) })).filter((x) => x.plan.length);
  }

  /** 依建議轉移星級（金錢不夠的略過），回傳轉了幾件 */
  applyMovePlan(plan) {
    let n = 0;
    let cost = 0;
    plan.forEach((m) => { const r = this.moveStars(m.from, m.to); if (r.ok) { n += 1; cost += m.cost; } });
    return { n, cost };
  }

  /** 收下待領的兌換幣 */
  collect() {
    const st = this.st;
    const n = st.pending || 0;
    if (n > 0) this.addTokens(n);
    st.pending = 0;
    return { ok: true, n };
  }

  /** 比大小：猜對加倍，猜錯歸零（骰子 1～3 小、4～6 大） */
  double(pick, rnd = Math.random) {
    const st = this.st;
    if (!(st.pending > 0)) return { ok: false, reason: '沒有可以加倍的獎金' };
    if (pick !== 'big' && pick !== 'small') return { ok: false, reason: '請選大或小' };
    const win = rnd() < CASINO.doubleP;
    const big = win ? pick === 'big' : pick !== 'big';
    const die = big ? randInt(4, 6) : randInt(1, 3);
    const before = st.pending;
    st.pending = win ? Math.round(before * 2000) / 1000 : 0;
    st.log = [`🎲 比大小（${pick === 'big' ? '大' : '小'}）擲出 ${die}：${win ? `勝 → 🎟️${fmtTok(st.pending)}` : `輸，失去 🎟️${fmtTok(before)}`}`, ...st.log].slice(0, CASINO.logMax);
    return { ok: true, win, die, pending: st.pending };
  }

  addLog(r) {
    const st = this.st;
    const sym = (i) => { const k = SLOT_RING[i]; return `${SLOT_SYMBOLS[k].icon} ${SLOT_SYMBOLS[k].name}`; };
    const got = (w) => (w ? `+🎟️${fmtTok(w)}` : '沒押中');
    let line;
    if (r.kind === 'zombie') line = `💀 殭屍 → −💰${r.total.toLocaleString()}`;
    else if (r.kind === 'lucky') line = `🍀 好運燈：${r.extra.map(sym).join('、')} → ${got(r.win)}`;
    else if (r.kind === 'card') line = `🃏 升級卡 → ${UPGRADE_CARDS[r.card].icon} ${UPGRADE_CARDS[r.card].name}升級卡 ×1`;
    else line = `${sym(r.idx)} → ${got(r.win)}`;
    st.log = [line, ...st.log].slice(0, CASINO.logMax);
  }
}
