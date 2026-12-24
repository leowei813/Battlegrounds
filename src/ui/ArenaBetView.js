import { ZARENA } from '../config/zombieArena.js';
import { toTokens } from '../config/casino.js';
import { zRarityColor } from '../config/zombiePen.js';
import { ZombieArenaSystem as Z } from '../systems/ZombieArenaSystem.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { zombieImg } from './zombieArt.js';
import { helpQ } from './components.js';
import { ARENA_BG, openArena, rulesHtml } from './ZombieArenaView.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';

/** v19.24：市場 → 地下賭場 → 大競技場：下注與入口 */
const fmt = (n) => Math.floor(n).toLocaleString();
const T = ZARENA.betTypes;
const typeOf = (ui) => (Object.hasOwn(T, ui.abType || '') ? ui.abType : 'top3');

const BET_HELP = `每天 17:00 公布名單與賠率，21:20 截止下注，押中拿 🎟️兌換幣（每 💰1,000 = 🎟️1）。每天最多押 💰${fmt(ZARENA.betMax)}。<br>參賽的玩家不能押自己參加的那一場。玩家的殭屍以「會操作」的勝率計算賠率。`;

export function arenaBody(ui) {
  const g = ui.game;
  const A = g.zarena;
  const now = Date.now();
  const day = Z.day(now);
  const ph = A.phase(now);
  const t = Z.times(day);
  const known = ph !== 'signup';
  const ready = A.ready(day);
  const groups = known && ready ? A.groups(day) : [];
  const my = known && ready ? A.myGroup(day) : -1;
  if (ui.abDay !== day || !(ui.abG < groups.length)) { ui.abDay = day; ui.abG = Math.max(0, groups.findIndex((_, i) => i !== my)); ui.abSel = null; }
  const gi = ui.abG;
  const grp = groups[gi];
  const step = (l, time, on, end) => `<div class="zr-step ${on ? 'on' : ''}"><b>${l}</b><small>${time}</small>${on && end > now ? `<small class="zr-left">剩 ${formatDuration(end - now)}</small>` : ''}</div>`;
  const sched = `<div class="zr-sched">${step('📝 報名', '00:00～17:00', ph === 'signup', t.lock)}${step('🎫 下注', '17:00～21:20', ph === 'bet', t.betEnd)}${step('🏟️ 開打', '21:30', ph === 'wait' || ph === 'live' || ph === 'done', ph === 'wait' ? t.start : t.end)}</div>`;
  const s = A.sig(now);
  const mine = s ? `你的殭屍：${escapeHtml(String(s.snap[1]))}・${s.ok ? '✅ 已報名' : '⏳ 傳送中'}` : ph === 'signup' ? `目前 ${A.players(day).length} 人報名` : '今天沒有報名';
  const go = ph === 'signup' ? (s ? '更改報名' : '前往報名') : ph === 'live' ? '觀看混戰' : ph === 'done' ? '看結果' : '進入競技場';
  const hero = `<div class="ab-hero" style="--bg:url(${ARENA_BG})"><div><b>🏟️ 屍鬥大競技場</b>${helpQ(rulesHtml(), 'ab-rule')}<small>${mine}</small></div><button class="btn btn-sm btn-primary" data-action="abOpen">${go}</button></div>`;
  const bets = A.bets(day);
  const log = bets.length ? `<div class="cs-card ab-log"><h4>我的下注</h4>${bets.map((b) => `<div>🎫 ${groups.length > 1 ? `第 ${b.g + 1} 場・` : ''}${escapeHtml(b.name)}・${T[b.type].name} 💰${fmt(b.amt)}（×${b.odds}）</div>`).join('')}</div>` : '';
  if (!grp) {
    const msg = ph === 'signup' ? '17:00 截止報名後公布名單與賠率，開放下注到 21:20。' : !ready ? '名單同步中，請稍候…' : '😴 今天沒有玩家報名，沒有混戰。明天 00:00 開放報名。';
    return `<div class="zr-page">${sched}${hero}<div class="cs-card"><h4>🎫 下注${helpQ(BET_HELP, 'ab-bet')}</h4><p class="muted">${msg}</p></div>${log}</div>`;
  }
  const type = typeOf(ui);
  const open = ph === 'bet';
  const odds = open ? A.odds(day, gi) : null;
  const why = open ? A.betWhy(gi, now) : '';
  const can = open && !why;
  const res = ph === 'done' ? A.result(day, gi) : null;
  const order = grp.list.map((_, i) => i);
  if (res) order.sort((a, b) => res.rank[a] - res.rank[b]);
  if (!grp.list.some((e) => e.key === ui.abSel)) ui.abSel = null;
  const cells = order.map((i) => {
    const e = grp.list[i];
    const c = zRarityColor(e.r);
    return `<button class="ab-c ${e.mine ? 'me' : ''} ${can && ui.abSel === e.key ? 'on' : ''}" style="--c:${c}" ${can ? `data-action="abSel" data-k="${escapeHtml(e.key)}"` : 'disabled'}><u>Lv${e.lv}</u>${zombieImg(e.sp, 34, c)}<b>${escapeHtml(e.name)}</b><small>${e.npc ? 'NPC' : e.mine ? '你' : escapeHtml(e.own)}</small>${res ? `<em>第 ${res.rank[i]} 名</em>` : open ? `<em>${odds ? `×${odds[i][type]}` : '…'}</em>` : ''}</button>`;
  }).join('');
  const chips = groups.length > 1 ? `<div class="chips">${groups.map((_, i) => `<button class="chip ${i === gi ? 'active' : ''}" data-action="abG" data-g="${i}">第 ${i + 1} 場${i === my ? '（你）' : ''}</button>`).join('')}</div>` : '';
  const types = open ? `<div class="chips">${Object.entries(T).map(([k, x]) => `<button class="chip ${k === type ? 'active' : ''}" data-action="abType" data-t="${k}">${x.icon} ${x.name}</button>`).join('')}</div>` : '';
  const main = `<div class="cs-card ab-main"><div class="ab-row"><h4>${res ? '🏁 今晚名次' : open ? '🎫 選擇押誰' : '📋 參賽名單'}</h4>${types}${chips}</div><div class="ab-g">${cells}</div></div>`;
  let bar = '';
  if (open) {
    const i = grp.list.findIndex((e) => e.key === ui.abSel);
    const left = ZARENA.betMax - A.betTotal(day);
    const amt = ui.abAmt || ZARENA.chips[0];
    const od = i >= 0 && odds ? odds[i][type] : 0;
    const over = amt > left;
    const poor = g.state.player.coins < amt;
    const text = why || (!odds ? '⏳ 賠率計算中…' : i < 0 ? '點一隻殭屍下注' : `<b>${escapeHtml(grp.list[i].name)}</b>・${T[type].name} <b class="od">×${od}</b> → 🎟️${fmtTok(toTokens(Math.floor(amt * od)))}`);
    bar = `<div class="cs-card ab-bet"><div class="ab-t"><span>🎫 ${text}</span><small>額度 💰${fmt(left)}${helpQ(BET_HELP, 'ab-bet')}</small></div>
      <div class="ab-a">${ZARENA.chips.map((c) => `<button class="chip ${amt === c ? 'active' : ''}" data-action="abAmt" data-a="${c}" ${c > left ? 'disabled' : ''}>${fmt(c)}</button>`).join('')}<button class="btn btn-primary" data-action="abBet" ${!od || over || poor || why ? 'disabled' : ''}>${over ? '超過額度' : poor ? '金錢不足' : '下注'}</button></div></div>`;
  }
  return `<div class="zr-page">${sched}${hero}<div class="ab-lay ${bar || log ? '' : 'one'}">${main}${bar || log ? `<div class="ab-side">${log}</div>${bar}` : ''}</div></div>`;
}

export function arenaBetAction(ui, action, d) {
  const A = ui.game.zarena;
  switch (action) {
    case 'abOpen': openArena(ui); return true;
    case 'abG': ui.abG = Number(d.g) || 0; ui.abSel = null; return true;
    case 'abSel': ui.abSel = d.k; return true;
    case 'abType': ui.abType = d.t; return true;
    case 'abAmt': ui.abAmt = Number(d.a) || ZARENA.chips[0]; return true;
    case 'abBet': ui.result(A.bet(ui.abG || 0, ui.abSel, typeOf(ui), ui.abAmt || ZARENA.chips[0])); return true;
    default: return false;
  }
}
