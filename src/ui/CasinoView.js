import { CASINO, SLOT_SYMBOLS, SLOT_KEYS, SLOT_RING, GEAR_TIERS } from '../config/casino.js';
import { RARITIES } from '../config/equipment.js';
import { btn } from './components.js';
import { escapeHtml } from '../utils/dom.js';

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
  if (k === 'zombie') return '💀<small>殭屍</small>';
  if (k === 'lucky') return '🍀<small>好運</small>';
  if (k === 'gear') return '⚔️<small>裝備箱</small>';
  return `${SLOT_SYMBOLS[k].icon}<small>×${SLOT_SYMBOLS[k].mul}</small>`;
};

/** 中間螢幕：轉動中／結果／待領 */
function screenHtml(g, anim) {
  const cs = g.casino;
  const st = cs.st;
  if (anim && !anim.done) return '<div class="cs-lbl">轉動中…</div><div class="cs-lcd">💰 ······</div>';
  const last = st.last;
  if (!last) return `<div class="cs-lbl">押注後按「開始」</div><div class="cs-lcd">💰 ${String(st.pending || 0).padStart(6, '0')}</div>`;
  const k = last.kind;
  let head;
  if (k === 'zombie') head = '💀 殭屍！這局全輸';
  else if (k === 'lucky') head = `🍀 好運燈：再送 ${last.extra.length} 盞`;
  else if (k === 'gear') {
    head = last.gear
      ? `⚔️ 裝備箱！<b style="color:${RARITIES[last.gear.rarity].color}">${RARITIES[last.gear.rarity].name}「${escapeHtml(last.gear.name)}」Lv${last.gear.level}</b>${last.gear.broke ? '<small class="block">倉庫滿了，已拆成材料</small>' : '<small class="block">已放進倉庫</small>'}`
      : `⚔️ 裝備箱（今天已拿滿 ${CASINO.gearDaily} 件）→ 改給 💰${fmt(last.overCoins)}`;
  } else head = `${SLOT_SYMBOLS[k].icon} ${SLOT_SYMBOLS[k].name} ×${SLOT_SYMBOLS[k].mul}${last.win ? '' : '・沒押中'}`;
  const pend = st.pending > 0;
  return `<div class="cs-lbl">${head}</div><div class="cs-lcd">💰 ${String(st.pending || 0).padStart(6, '0')}</div>
    ${pend ? `<div class="btn-row cs-dbl">${btn('收下', 'csCollect', {}, { cls: 'btn-sm btn-primary' })}${btn('🎲 押大', 'csDouble', { p: 'big' }, { cls: 'btn-sm cs-dbl-b' })}${btn('🎲 押小', 'csDouble', { p: 'small' }, { cls: 'btn-sm cs-dbl-b' })}</div>
      <small class="cs-lbl">比大小：猜對加倍、猜錯歸零（勝率 ${Math.round(CASINO.doubleP * 100)}%）</small>` : ''}`;
}

/** 地下賭場分頁 */
export function casinoBody(ui) {
  const g = ui.game;
  const cs = g.casino;
  const st = cs.st;
  const anim = ui.csAnim;
  const lit = new Set(anim ? [anim.cur, ...anim.extraShown] : (st.last ? [st.last.idx, ...(st.last.extra || [])] : []));
  const ring = SLOT_RING.map((k, i) => `<div class="cs-c ${k === 'zombie' ? 'z' : k === 'lucky' ? 'lk' : k === 'gear' ? 'gr' : ''} ${lit.has(i) ? 'on' : ''}" data-i="${i}" style="grid-row:${POS[i][0]};grid-column:${POS[i][1]}">${cellHtml(k)}</div>`).join('');
  const chip = ui.csChip || CASINO.chips[0];
  const busy = anim && !anim.done;
  // v19.16：轉動中先顯示開轉前的待領、紀錄與裝備次數，停下後才揭曉
  const view = busy && anim.snap ? anim.snap : st;
  const bets = SLOT_KEYS.map((k) => {
    const s = SLOT_SYMBOLS[k];
    const n = Number(st.bets[k]) || 0;
    return `<button class="cs-bet ${n ? 'has' : ''}" data-action="csBet" data-k="${k}" ${busy ? 'disabled' : ''}><span class="i">${s.icon}</span><b>${n}</b><span class="x">${s.name} ×${s.mul}</span></button>`;
  }).join('');
  const total = cs.betTotal();
  const can = cs.canSpin();
  const chips = CASINO.chips.map((c) => `<button class="chip ${c === chip ? 'active' : ''}" data-action="csChip" data-c="${c}">💰${c}</button>`).join('');
  const pct = Math.min(100, (st.wagered / CASINO.dailyMax) * 100);
  const pay = [...SLOT_KEYS].map((k) => `<tr><td>${SLOT_SYMBOLS[k].icon} ${SLOT_SYMBOLS[k].name}</td><td>×${SLOT_SYMBOLS[k].mul}</td></tr>`).join('');
  const tiers = GEAR_TIERS.map((t) => `押 ${t.min ? `💰${t.min} 以上` : '💰50 以下'}：${Object.keys(t.odds).map((r) => RARITIES[r].name).join('～')}`).join('<br>');
  return `<p class="muted cs-intro">🎰 <b>廢墟小瑪莉</b>：選籌碼後點圖案押注，按「開始」燈會繞圈跑，停在你押的圖案就依倍數贏錢。每種圖案最多押 💰${CASINO.betMax}・今天已下注 💰${fmt(st.wagered)} / ${fmt(CASINO.dailyMax)}</p>
  <div class="cs-layout">
    <div class="cs-machine">
      <div class="cs-ring">${ring}<div class="cs-center">${screenHtml(g, anim)}</div></div>
      <div class="chips cs-chips"><small class="muted">籌碼</small>${chips}</div>
      <div class="cs-bets">${bets}</div>
      <div class="cs-ctrl">${btn(`全部押 +${chip}`, 'csAll', {}, { cls: 'btn-sm', disabled: busy })}${btn('清除', 'csClear', {}, { cls: 'btn-sm btn-ghost', disabled: busy || !total })}${btn(`▶ 開始${total ? `（💰${fmt(total)}）` : ''}`, 'csSpin', {}, { cls: 'btn-danger cs-go', disabled: busy || !can.ok, title: can.ok ? '' : can.reason })}</div>
      ${!busy && !can.ok && total ? `<small class="neg">${can.reason}</small>` : ''}
    </div>
    <div class="cs-side">
      <div class="cs-card"><h4>💰 你的金錢 ${fmt(g.state.player.coins)}</h4>本局押注 💰${fmt(total)}・待領 💰${fmt(view.pending)}
        <div class="cs-lbl" style="margin-top:6px">小瑪莉今日下注額度（每天 00:00 重置）</div><div class="cs-bar"><i style="width:${pct}%"></i></div></div>
      <div class="cs-card"><h4>📋 倍數表</h4><table class="cs-pay">${pay}</table>
        <small class="muted block">⚔️ 裝備箱：有押注就送 1 件裝備（今天 ${view.gearN}/${CASINO.gearDaily} 件），品級依這局押注總額：<br>${tiers}<br>💀 殭屍：這局全輸・🍀 好運燈：再送 1～3 盞燈</small></div>
      <div class="cs-card"><h4>🕘 最近紀錄</h4><div class="cs-log">${(view.log || []).map((l) => `<div>${escapeHtml(l)}</div>`).join('') || '<small class="muted">還沒玩過</small>'}</div></div>
    </div>
  </div>`;
}

/** 跑燈動畫：先繞兩圈再減速停到結果；好運燈再逐一亮起多送的燈 */
function animate(ui, res, snap) {
  const from = ui.csAnim?.cur ?? (ui.game.casino.st.last?.idx || 0);
  const n = SLOT_RING.length;
  const steps = 2 * n + ((res.idx - from + n) % n || n);
  const a = { cur: from, done: false, extraShown: [], snap };
  ui.csAnim = a;
  const paint = () => {
    document.querySelectorAll('.cs-c').forEach((el) => {
      const i = Number(el.dataset.i);
      el.classList.toggle('on', i === a.cur || a.extraShown.includes(i));
    });
  };
  let k = 0;
  const tick = () => {
    if (ui.csAnim !== a) return;
    k += 1;
    a.cur = (from + k) % n;
    paint();
    if (k < steps) {
      const left = steps - k;
      setTimeout(tick, left > 14 ? 35 : 35 + (14 - left) * 22);
      return;
    }
    const ex = [...(res.extra || [])];
    const next = () => {
      if (ui.csAnim !== a) return;
      if (ex.length) {
        a.extraShown.push(ex.shift());
        paint();
        setTimeout(next, 450);
        return;
      }
      a.done = true;
      ui.refresh(true);
    };
    setTimeout(next, 300);
  };
  setTimeout(tick, 35);
  ui.refresh(true);
}

/** 處理賭場按鈕；回傳 true 表示已處理 */
export function casinoAction(ui, action, data) {
  const cs = ui.game.casino;
  const busy = ui.csAnim && !ui.csAnim.done;
  switch (action) {
    case 'csChip': ui.csChip = Number(data.c) || CASINO.chips[0]; return true;
    case 'csBet': if (!busy) { const r = cs.addBet(data.k, ui.csChip || CASINO.chips[0]); if (!r.ok) ui.result(r); } return true;
    case 'csAll': if (!busy) cs.addAll(ui.csChip || CASINO.chips[0]); return true;
    case 'csClear': if (!busy) cs.clearBets(); return true;
    case 'csSpin': {
      if (busy) return true;
      const st0 = cs.st;
      const snap = { pending: 0, gearN: st0.gearN, log: [...(st0.log || [])] };
      const r = cs.spin();
      if (!r.ok) { ui.result(r); return true; }
      ui.game.changed?.();
      animate(ui, r, snap);
      return true;
    }
    case 'csCollect': {
      const r = cs.collect();
      if (r.n) ui.toastEl?.show?.(`💰 收下 ${fmt(r.n)}`, 'success');
      ui.game.changed?.();
      return true;
    }
    case 'csDouble': {
      if (busy) return true;
      const r = cs.double(data.p);
      if (!r.ok) ui.result(r);
      else ui.toastEl?.show?.(r.win ? `🎲 擲出 ${r.die}，猜對了！獎金加倍為 💰${fmt(r.pending)}` : `🎲 擲出 ${r.die}，猜錯了…獎金歸零`, r.win ? 'success' : 'danger');
      ui.game.changed?.();
      return true;
    }
    default: return false;
  }
}
