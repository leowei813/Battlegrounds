import { CASINO, SLOT_SYMBOLS, SLOT_KEYS, SLOT_RING, gearTier, slotWeights } from '../config/casino.js';
import { RARITIES } from '../config/equipment.js';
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

/**
 * v19.4：地下賭場「廢墟小瑪莉」。
 * 開始時立刻扣款並算出結果（燈停在哪一格、好運燈多送的燈、贏得的金錢、裝備箱）；
 * 贏得的金錢先放在「待領」，可以收下或比大小加倍（離開或下一局開始時自動收下）。
 * 存檔 state.casino = { day, wagered, gearN, bets, pending, last, log }
 */
export class CasinoSystem {
  constructor(game) {
    this.game = game;
    this.weights = slotWeights();
  }

  get st() {
    const s = this.game.state;
    if (!s.casino || typeof s.casino !== 'object') s.casino = {};
    const c = s.casino;
    const day = twDay(Date.now());
    if (c.day !== day) Object.assign(c, { day, wagered: 0, gearN: 0 });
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

  /** 在某個圖案加注（chip＝每次加多少） */
  addBet(key, chip) {
    if (!SLOT_SYMBOLS[key]) return { ok: false, reason: '沒有這個圖案' };
    const st = this.st;
    const cur = Number(st.bets[key]) || 0;
    const add = Math.min(Number(chip) || 0, CASINO.betMax - cur);
    if (add <= 0) return { ok: false, reason: `每種圖案最多押 💰${CASINO.betMax}` };
    st.bets = { ...st.bets, [key]: cur + add };
    return { ok: true };
  }

  addAll(chip) {
    SLOT_KEYS.forEach((k) => this.addBet(k, chip));
    return { ok: true };
  }

  clearBets() {
    this.st.bets = {};
    return { ok: true };
  }

  /** 依權重抽一格（可限制只抽圖案格） */
  rollCell(rnd = Math.random, fruitOnly = false) {
    const table = {};
    this.weights.forEach((w, i) => { if (!fruitOnly || SLOT_SYMBOLS[SLOT_RING[i]]) table[i] = w; });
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
    const idx = this.rollCell(rnd);
    const kind = SLOT_RING[idx];
    const pay = (i) => { const k = SLOT_RING[i]; return (Number(bets[k]) || 0) * (SLOT_SYMBOLS[k]?.mul || 0); };
    let win = 0;
    const extra = [];
    let gear = null;
    let overCoins = 0;
    if (SLOT_SYMBOLS[kind]) win = pay(idx);
    else if (kind === 'lucky') {
      const n = randInt(CASINO.luckyExtra[0], CASINO.luckyExtra[1]);
      for (let j = 0; j < n; j += 1) {
        const e = this.rollCell(rnd, true);
        extra.push(e);
        win += pay(e);
      }
    } else if (kind === 'gear') {
      if (st.gearN >= CASINO.gearDaily) overCoins = total * CASINO.gearOverMul;
      else {
        st.gearN += 1;
        gear = this.giveGear(total, rnd);
      }
      win += overCoins;
    }
    st.pending = win;
    const res = { ok: true, idx, kind, extra, win, gear, overCoins, total, at: Date.now() };
    st.last = { idx, extra, win, kind, gear: gear ? { name: gear.name, rarity: gear.rarity, level: gear.level, broke: gear.broke } : null, overCoins, total };
    this.addLog(res);
    g.state.stats.casinoSpins = (g.state.stats.casinoSpins || 0) + 1;
    return res;
  }

  /** 裝備箱：品級依押注總額，等級依隊員平均；倉庫滿了改拆成材料 */
  giveGear(total, rnd = Math.random) {
    const g = this.game;
    const eq = g.equipment;
    const rarity = pickW(gearTier(total).odds, rnd);
    const list = g.state.survivors;
    const lv = Math.max(1, Math.round(list.reduce((a, s) => a + (s.level || 1), 0) / Math.max(1, list.length)));
    const item = eq.generate({ level: lv, rarity });
    if (eq.storeUsed() < eq.storeCap()) {
      eq.addItem(item, '🎰 小瑪莉裝備箱');
      return item;
    }
    const got = g.grant(eq.dismantleValue(item));
    return { ...item, broke: got };
  }

  /** 收下待領的金錢 */
  collect() {
    const st = this.st;
    const n = st.pending || 0;
    if (n > 0) this.game.state.player.coins += n;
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
    st.pending = win ? before * 2 : 0;
    st.log = [`🎲 比大小（${pick === 'big' ? '大' : '小'}）擲出 ${die}：${win ? `勝 → 💰${st.pending.toLocaleString()}` : `輸，失去 💰${before.toLocaleString()}`}`, ...st.log].slice(0, CASINO.logMax);
    return { ok: true, win, die, pending: st.pending };
  }

  addLog(r) {
    const st = this.st;
    const sym = (i) => { const k = SLOT_RING[i]; return `${SLOT_SYMBOLS[k].icon} ${SLOT_SYMBOLS[k].name}`; };
    let line;
    if (r.kind === 'zombie') line = `💀 殭屍 → −💰${r.total.toLocaleString()}`;
    else if (r.kind === 'lucky') line = `🍀 好運燈：${r.extra.map(sym).join('、')} → ${r.win ? `+💰${r.win.toLocaleString()}` : '沒押中'}`;
    else if (r.kind === 'gear') {
      line = r.gear ? `⚔️ 裝備箱 → ${RARITIES[r.gear.rarity].name}「${r.gear.name}」Lv${r.gear.level}${r.gear.broke ? '（倉庫滿了，拆成材料）' : ''}`
        : `⚔️ 裝備箱（今天已拿滿）→ +💰${r.overCoins.toLocaleString()}`;
    } else line = `${sym(r.idx)} → ${r.win ? `+💰${r.win.toLocaleString()}` : '沒押中'}`;
    st.log = [line, ...st.log].slice(0, CASINO.logMax);
  }
}
