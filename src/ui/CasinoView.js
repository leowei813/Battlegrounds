import { CASINO, SLOT_SYMBOLS, SLOT_KEYS, SLOT_RING, UPGRADE_CARDS, cardChance } from '../config/casino.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { upgradeCard } from './cardArt.js';
import { btn, helpQ } from './components.js';
import { escapeHtml } from '../utils/dom.js';
import { sfx, csMuted, csSetMuted } from './casinoSfx.js';

/** 小瑪莉圖案與底圖（末日風） */
const art = (k) => new URL(`../assets/slot/${k}.webp`, import.meta.url).href;
const sym = (k, cls = '') => `<img class="cs-sym ${cls}" src="${art(`sym-${k}`)}" alt="" draggable="false">`;
const VARS = ['metal', 'tile', 'room', 'sign', 'splat'].map((k) => `--${k}:url('${art(k)}')`).join(';');
/** v19.16：結果特效時間、骰子轉動時間 */
const FX_MS = 2600;
const DICE_MS = 1100;
const DIE = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const isBig = (win, total) => win >= Math.max(1000, total * 10);
/** 兌換幣的 LCD 顯示（3 位小數） */
const lcd = (n) => (Number(n) || 0).toFixed(3).padStart(9, '0');

/** 外圈 24 格在 7×7 方格上的位置（左上開始順時針） */
const POS = (() => {
  const p = [];
  for (let i = 0; i < 7; i += 1) p.push([1, i + 1]);
  for (let i = 1; i < 7; i += 1) p.push([i + 1, 7]);
  for (let i = 5; i >= 0; i -= 1) p.push([7, i + 1]);
  for (let i = 5; i >= 1; i -= 1) p.push([i + 1, 1]);
  return p;
})();

const fmt = (n) => Number(n || 0).toLocaleString();
const cellHtml = (k) => {
  const tag = { zombie: '殭屍', lucky: '好運', card: '升級卡' }[k];
  return `${sym(k)}<small>${tag || `×${SLOT_SYMBOLS[k].mul}`}</small>`;
};

/** 中間螢幕：轉動中／結果／待領（v19.16：結果特效、骰子） */
function screenHtml(ui, anim) {
  const g = ui.game;
  const cs = g.casino;
  const st = cs.st;
  if (anim && !anim.done) return '<div class="cs-lbl cs-blink">轉動中…</div><div class="cs-lcd" data-spin="1">🎟️ <b>·····.···</b></div>';
  const dice = ui.csDice;
  const dt = dice ? Date.now() - dice.t0 : Infinity;
  if (dt < DICE_MS) {
    return `<div class="cs-lbl">🎲 比大小・你押「${dice.pick === 'big' ? '大' : '小'}」</div><div class="cs-die rolling" data-roll-die="1">${DIE[0]}</div><div class="cs-lcd">🎟️ <b>${lcd(dice.before)}</b></div>`;
  }
  const last = st.last;
  if (!last) return `<div class="cs-lbl">押注後按「開始」</div><div class="cs-lcd">🎟️ <b>${lcd(st.pending)}</b></div>`;
  const fx = ui.csFx;
  const ft = fx ? Date.now() - fx.t0 : Infinity;
  const fxOn = ft < FX_MS;
  const delay = `style="--d:-${Math.max(0, Math.round(ft))}ms"`;
  const k = last.kind;
  let head;
  if (k === 'zombie') head = `${sym('zombie', 's')} 被殭屍咬走了，這局全輸`;
  else if (k === 'lucky') head = `${sym('lucky', 's')} 好運燈：再送 ${last.extra.length} 盞`;
  else if (k === 'card') head = last.card ? `${sym('card', 's')} 升級卡！得到 ${UPGRADE_CARDS[last.card].icon} <b>${UPGRADE_CARDS[last.card].name}升級卡</b> ×1` : `${sym('card', 's')} 升級卡`;
  else if (SLOT_SYMBOLS[k]) head = `${sym(k, 's')} ${SLOT_SYMBOLS[k].name} ×${SLOT_SYMBOLS[k].mul}${last.win ? '' : '・沒押中'}`;
  else head = '';
  let fxHtml = '';
  if (fxOn && fx.mode === 'spin') {
    if (last.win > 0) {
      const n = fx.big ? 26 : 12;
      fxHtml += `<div class="cs-rain" ${delay}>${Array.from({ length: n }, (_, i) => `<i style="left:${(i * 37) % 96}%;animation-delay:calc(var(--d) + ${(i * 97) % 700}ms)">🪙</i>`).join('')}</div>`;
      fxHtml += fx.big ? `<div class="cs-jack" ${delay}>🎉 大獎！🎉</div>` : `<div class="cs-wintxt" ${delay}>WIN!</div>`;
    } else if (k === 'zombie') fxHtml += `<div class="cs-zflash" ${delay}>${sym('zombie')}<i></i></div>`;
    else if (k === 'card' && last.card) fxHtml += `<div class="cs-cardfx" ${delay}>${upgradeCard(last.card)}</div>`;
  }
  let diceHtml = '';
  if (dice && dt < DICE_MS + FX_MS) diceHtml = `<div class="cs-die ${dice.win ? 'won' : 'lost'}" ${delay}>${DIE[dice.die - 1]}</div>`;
  const pend = st.pending > 0;
  const roll = fxOn && fx.mode === 'spin' && last.win > 0 ? ` data-roll="${last.win}" data-t0="${fx.t0}"` : '';
  const cls = fxOn && fx.mode === 'spin' ? (last.win > 0 ? 'win' : k === 'zombie' ? 'zomb' : k === 'card' ? 'win' : 'lose') : '';
  return `${fxHtml}<div class="cs-scr ${cls}" ${delay}><div class="cs-lbl">${head}</div>${diceHtml}<div class="cs-lcd ${pend ? 'has' : ''}">🎟️ <b${roll}>${lcd(st.pending)}</b></div>
    ${pend ? `<div class="btn-row cs-dbl">${btn('收下', 'csCollect', {}, { cls: 'btn-sm btn-primary' })}${btn('🎲 押大', 'csDouble', { p: 'big' }, { cls: 'btn-sm cs-dbl-b' })}${btn('🎲 押小', 'csDouble', { p: 'small' }, { cls: 'btn-sm cs-dbl-b' })}</div>
      <small class="cs-lbl">比大小：猜對加倍、猜錯歸零（勝率 ${Math.round(CASINO.doubleP * 100)}%）</small>` : ''}</div>`;
}

/** 地下賭場分頁 */
export function casinoBody(ui) {
  const g = ui.game;
  const cs = g.casino;
  const st = cs.st;
  const anim = ui.csAnim;
  const lit = new Set(anim ? [anim.cur, ...anim.extraShown] : (st.last ? [st.last.idx, ...(st.last.extra || [])] : []));
  const fx = ui.csFx;
  const fxOn = fx && fx.mode === 'spin' && Date.now() - fx.t0 < FX_MS && !(anim && !anim.done);
  const winCells = fxOn && st.last?.win > 0 ? lit : new Set();
  const pop = ui.csPop && Date.now() - ui.csPop.t < 700 ? ui.csPop : null;
  const ring = SLOT_RING.map((k, i) => `<div class="cs-c ${k === 'zombie' ? 'z' : k === 'lucky' ? 'lk' : k === 'card' ? 'gr' : ''} ${lit.has(i) ? 'on' : ''} ${winCells.has(i) ? 'won' : ''}" data-i="${i}" style="grid-row:${POS[i][0]};grid-column:${POS[i][1]}">${cellHtml(k)}</div>`).join('');
  const chip = ui.csChip || CASINO.chips[0];
  const busy = anim && !anim.done;
  // v19.16：轉動中先顯示開轉前的待領、紀錄與裝備次數，停下後才揭曉
  const view = busy && anim.snap ? anim.snap : st;
  const bets = SLOT_KEYS.map((k) => {
    const s = SLOT_SYMBOLS[k];
    const n = Number(st.bets[k]) || 0;
    const hit = fxOn && st.last?.win > 0 && n && [st.last.idx, ...(st.last.extra || [])].some((i) => SLOT_RING[i] === k);
    return `<button class="cs-bet ${n ? 'has' : ''} ${hit ? 'hit' : ''}" data-action="csBet" data-k="${k}" ${busy ? 'disabled' : ''}><span class="i">${sym(k)}</span><b>${n}</b><span class="x">${s.name} ×${s.mul}</span>${pop && pop.k === k ? `<span class="cs-plus" style="--d:-${Date.now() - pop.t}ms">+${pop.n}</span>` : ''}</button>`;
  }).join('');
  const total = cs.betTotal();
  const can = cs.canSpin();
  const chips = CASINO.chips.map((c) => `<button class="chip ${c === chip ? 'active' : ''}" data-action="csChip" data-c="${c}">💰${c}</button>`).join('');
  const pct = Math.min(100, (st.wagered / CASINO.dailyMax) * 100);
  const pay = [...SLOT_KEYS].map((k) => `<tr><td>${sym(k, 's')} ${SLOT_SYMBOLS[k].name}</td><td>×${SLOT_SYMBOLS[k].mul}</td></tr>`).join('');
  return `<div class="cs-layout cs-ruin" style="${VARS}">
    <div class="cs-machine ${busy ? 'spin' : ''} ${fxOn && fx.big && st.last?.win > 0 ? 'jack' : ''}">
      <div class="cs-marq"><span class="cs-q">${helpQ(`選籌碼後點圖案押注，按「開始」燈會繞圈跑，停在你押的圖案就依倍數贏得獎金，獎金換成 🎟️ 兌換幣（每 💰${fmt(CASINO.tokenRate)} = 🎟️1）。每種圖案最多押 💰${CASINO.betMax}，每天最多下注 💰${fmt(CASINO.dailyMax)}。`, 'cs-intro')}</span><span class="cs-sign"><b>廢</b><b>墟</b><b class="dead">小</b><b>瑪</b><b class="flk">莉</b></span><button class="cs-mute" data-action="csMute" title="音效">${csMuted() ? '🔇' : '🔊'}</button></div>
      <div class="cs-ring">${ring}<div class="cs-center">${screenHtml(ui, anim)}</div></div>
      <div class="chips cs-chips"><small class="muted">籌碼</small>${chips}<span class="cs-quota ${cs.betRoom() < chip ? 'low' : ''}">今日額度剩 <b>💰${fmt(cs.betRoom())}</b></span></div>
      <div class="cs-bets">${bets}</div>
      <div class="cs-ctrl">${btn(`全部押 +${chip}`, 'csAll', {}, { cls: 'btn-sm', disabled: busy })}${btn('清除', 'csClear', {}, { cls: 'btn-sm btn-ghost', disabled: busy || !total })}${btn(`▶ 開始${total ? `（💰${fmt(total)}）` : ''}`, 'csSpin', {}, { cls: 'btn-danger cs-go', disabled: busy || !can.ok, title: can.ok ? '' : can.reason })}</div>
      ${!busy && !can.ok && total ? `<small class="neg">${can.reason}</small>` : ''}
    </div>
    <div class="cs-side">
      <div class="cs-card"><h4>💰 你的金錢 ${fmt(g.state.player.coins)}</h4>本局押注 💰${fmt(total)}・待領 🎟️${fmtTok(view.pending)}<div>🎟️ 兌換幣 <b class="cs-tokn">${fmtTok(cs.tokens)}</b></div>
        <div class="cs-lbl" style="margin-top:6px">小瑪莉今日下注額度（每天 00:00 重置）</div><div class="cs-bar"><i style="width:${pct}%"></i></div></div>
      <div class="cs-card"><h4>📋 倍數表${helpQ(`🃏 升級卡：停到就送 1 張隨機升級卡，機率依這局押注總額（每 💰1,000 約 ${(CASINO.cardPer1000 * 100).toFixed(1)}%）<br>💀 殭屍：這局全輸<br>🍀 好運燈：再送 1～3 盞燈`, 'cs-pay')}</h4><table class="cs-pay">${pay}</table>
        <small class="muted block">🃏 這局升級卡機率 ${(cardChance(total) * 100).toFixed(2)}%</small></div>
      <div class="cs-card"><h4>🕘 最近紀錄</h4><div class="cs-log">${(view.log || []).map((l) => `<div>${escapeHtml(l)}</div>`).join('') || '<small class="muted">還沒玩過</small>'}</div></div>
    </div>
  </div>`;
}

/** 跑燈動畫：先繞兩圈再減速停到結果；好運燈再逐一亮起多送的燈（v19.16：拖尾、音效、結果特效） */
function animate(ui, res, snap) {
  const from = ui.csAnim?.cur ?? (ui.game.casino.st.last?.idx || 0);
  const n = SLOT_RING.length;
  const steps = 2 * n + ((res.idx - from + n) % n || n);
  const a = { cur: from, done: false, extraShown: [], snap, trail: [] };
  ui.csAnim = a;
  ui.csFx = null;
  const paint = () => {
    document.querySelectorAll('.cs-c').forEach((el) => {
      const i = Number(el.dataset.i);
      el.classList.toggle('on', i === a.cur || a.extraShown.includes(i));
      el.classList.toggle('t1', a.trail[0] === i && i !== a.cur);
      el.classList.toggle('t2', a.trail[1] === i && i !== a.cur);
    });
    const lcd = document.querySelector('.cs-lcd[data-spin] b');
    if (lcd) lcd.textContent = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  };
  let k = 0;
  const tick = () => {
    if (ui.csAnim !== a) return;
    k += 1;
    a.trail = [a.cur, a.trail[0]];
    a.cur = (from + k) % n;
    const left = steps - k;
    paint();
    sfx.tick(left <= 14);
    if (k < steps) {
      setTimeout(tick, left > 14 ? 40 : 40 + (14 - left) * 26);
      return;
    }
    a.trail = [];
    paint();
    sfx.stop();
    const ex = [...(res.extra || [])];
    const next = () => {
      if (ui.csAnim !== a) return;
      if (ex.length) {
        a.extraShown.push(ex.shift());
        paint();
        sfx.chime();
        setTimeout(next, 480);
        return;
      }
      a.done = true;
      const big = isBig(res.coinsWon, res.total);
      ui.csFx = { mode: 'spin', t0: Date.now(), big };
      if (res.win > 0 || res.kind === 'card') sfx.win(big);
      else if (res.kind === 'zombie') sfx.zombie();
      else sfx.lose();
      ui.refresh(true);
      fxLoop(ui);
    };
    setTimeout(next, 350);
  };
  setTimeout(tick, 40);
  ui.refresh(true);
}

/** 結果特效期間：金額從 0 跳到中獎金額、骰子轉動；畫面重畫後也接得上 */
function fxLoop(ui) {
  const step = () => {
    const now = Date.now();
    document.querySelectorAll('.cs-lcd b[data-roll]').forEach((el) => {
      const f = Math.min(1, (now - Number(el.dataset.t0)) / 1200);
      el.textContent = lcd(Number(el.dataset.roll) * (1 - (1 - f) ** 3));
    });
    const die = document.querySelector('[data-roll-die]');
    if (die && ui.csDice) {
      const f = Math.floor((now - ui.csDice.t0) / 70);
      if (die.dataset.f !== String(f)) { die.dataset.f = String(f); die.textContent = DIE[(f * 5 + 3) % 6]; sfx.dice(); }
    }
    const fxT = ui.csFx ? now - ui.csFx.t0 : Infinity;
    const dT = ui.csDice ? now - ui.csDice.t0 : Infinity;
    if (fxT < 1300 || dT < DICE_MS) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** 處理賭場按鈕；回傳 true 表示已處理 */
export function casinoAction(ui, action, data) {
  const cs = ui.game.casino;
  const busy = ui.csAnim && !ui.csAnim.done;
  switch (action) {
    case 'csChip': ui.csChip = Number(data.c) || CASINO.chips[0]; return true;
    case 'csBet': if (!busy) { const c = ui.csChip || CASINO.chips[0]; const r = cs.addBet(data.k, c); if (!r.ok) ui.result(r); else { ui.csPop = { k: data.k, n: c, t: Date.now() }; sfx.bet(); } } return true;
    case 'csMute': csSetMuted(!csMuted()); return true;
    case 'csAll': if (!busy) { const r = cs.addAll(ui.csChip || CASINO.chips[0]); if (!r.ok) ui.result(r); else sfx.bet(); } return true;
    case 'csClear': if (!busy) cs.clearBets(); return true;
    case 'csSpin': {
      if (busy) return true;
      const st0 = cs.st;
      const snap = { pending: 0, log: [...(st0.log || [])] };
      const r = cs.spin();
      if (!r.ok) { ui.result(r); return true; }
      ui.game.changed?.();
      animate(ui, r, snap);
      return true;
    }
    case 'csCollect': {
      const r = cs.collect();
      if (r.n) ui.toastEl?.show?.(`🎟️ 收下兌換幣 ${fmtTok(r.n)}`, 'success');
      ui.game.changed?.();
      return true;
    }
    case 'csDouble': {
      if (busy || (ui.csDice && Date.now() - ui.csDice.t0 < DICE_MS)) return true;
      const before = cs.st.pending;
      const r = cs.double(data.p);
      if (!r.ok) { ui.result(r); return true; }
      // v19.16：骰子先轉一下再揭曉
      ui.csFx = null;
      ui.csDice = { t0: Date.now(), die: r.die, win: r.win, pick: data.p, before };
      fxLoop(ui);
      setTimeout(() => {
        ui.toastEl?.show?.(r.win ? `🎲 擲出 ${r.die}，猜對了！獎金加倍為 🎟️${fmtTok(r.pending)}` : `🎲 擲出 ${r.die}，猜錯了…獎金歸零`, r.win ? 'success' : 'danger');
        if (r.win) sfx.win(false); else sfx.lose();
        ui.refresh(true);
      }, DICE_MS);
      ui.game.changed?.();
      return true;
    }
    default: return false;
  }
}
