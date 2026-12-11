import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn } from './components.js';
import { zombieImg } from './zombieArt.js';
import { ZRACE, ZTRACKS, ZSPECIES, zRarityName, zRarityColor } from '../config/zombiePen.js';
import { ZombieRaceSystem } from '../systems/ZombieRaceSystem.js';

/**
 * v19.4：市場→地下賭場→「🧟 殭屍競賽」：時程、賽道、參賽名單與賠率、下注、賽跑動畫與重播。
 */
const fmt = (n) => Number(n || 0).toLocaleString();
const hm = (t) => new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
/** 倒數 HH:MM:SS */
export const clock = (ms) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((v) => String(v).padStart(2, '0')).join(':');
};
const EV_ICON = { fall: '🤕', stuck: '🪨', bitten: '🦷', shoved: '💥', climb: '🧗' };
const EV_TEXT = { fall: '摔倒', stuck: '被障礙卡住', bitten: '被咬', shoved: '被撞倒', climb: '抄近路超前' };

/** 某個時間點（0～1）每隻的位置（%）與這一段的事件 */
function frame(data, p) {
  const segs = data.dist[0]?.length || 1;
  const t = Math.max(0, Math.min(1, p)) * segs;
  const s = Math.min(segs - 1, Math.floor(t));
  const f = t - s;
  const max = Math.max(1, ...data.dist.map((d) => d[d.length - 1]));
  const pos = data.dist.map((d) => {
    const a = s > 0 ? d[s - 1] : 0;
    const v = p >= 1 ? d[d.length - 1] : a + (d[s] - a) * f;
    return (v / max) * 86;
  });
  const ev = p >= 1 ? [] : (data.ev || []).filter((e) => e[0] === s);
  return { pos, ev, seg: s, segs };
}

function lanesHtml(data, p) {
  const fr = frame(data, p);
  const rank = new Map(data.order.map((i, r) => [i, r + 1]));
  const evBy = new Map();
  fr.ev.forEach((e) => evBy.set(e[1], e[2]));
  const lanes = data.list.map((e, i) => {
    const [name, sp, r, , npc, mine] = e;
    const c = zRarityColor(r);
    const done = p >= 1;
    const dead = done && (data.dead || []).includes(i);
    return `<div class="zr-lane ${mine ? 'mine' : ''}"><span class="zr-no">${i + 1}</span>
      <span class="zr-run" data-zl="${i}" style="left:${fr.pos[i].toFixed(2)}%">${zombieImg(sp, 34, c)}<i class="zr-ev">${evBy.has(i) ? EV_ICON[evBy.get(i)] : ''}</i></span>
      <span class="zr-nm">${done ? `<b>${dead ? '💀' : `#${rank.get(i)}`}</b> ` : ''}${escapeHtml(name)}${npc ? ' <small>NPC</small>' : ''}</span></div>`;
  }).join('');
  const ticker = fr.ev.slice(0, 4).map((e) => `${EV_ICON[e[2]]} ${escapeHtml(data.list[e[1]][0])}${EV_TEXT[e[2]]}${e[3] !== undefined && data.list[e[3]] ? `（${escapeHtml(data.list[e[3]][0])}）` : ''}`).join('・');
  return `<div class="zr-track">${lanes}<div class="zr-goal"></div></div>
    <small class="muted block zr-tick">${p >= 1 ? '🏁 比賽結束' : `第 ${fr.seg + 1}/${fr.segs} 段${ticker ? `：${ticker}` : ''}`}</small>`;
}

/** 動畫：直接更新跑者位置（面板每秒重畫一次，中間用 rAF 補間） */
function runLoop(ui, data, start) {
  if (ui.zrLoop?.data === data && ui.zrLoop.start === start) return;
  const loop = { data, start };
  ui.zrLoop = loop;
  const step = () => {
    if (ui.zrLoop !== loop) return;
    const p = (Date.now() - start) / ZRACE.replayMs;
    const els = document.querySelectorAll('.zr-run[data-zl]');
    if (!els.length && p > 0.02) { ui.zrLoop = null; return; }
    const fr = frame(data, p);
    els.forEach((el) => { el.style.left = `${fr.pos[Number(el.dataset.zl)].toFixed(2)}%`; });
    if (p < 1) requestAnimationFrame(step);
    else { ui.zrLoop = null; ui.refresh(true); }
  };
  requestAnimationFrame(step);
}

function schedule(day, phase, now) {
  const t = ZombieRaceSystem.times(day);
  const step = (id, label, time, on, left) => `<div class="zr-step ${on ? 'on' : ''}"><b>${label}</b><small>${time}</small>${on && left ? `<small class="zr-left">剩 ${formatDuration(left)}</small>` : ''}</div>`;
  return `<div class="zr-sched">${step('s', '📝 報名', '00:00～17:00', phase === 'signup', t.lock - now)}${step('b', '🎫 下注', '17:00～20:50', phase === 'bet' || phase === 'wait', (phase === 'bet' ? t.betEnd : t.race) - now)}${step('r', '🏁 開賽', '21:00', phase === 'race' || phase === 'done', phase === 'race' ? t.end - now : 0)}</div>`;
}

function rewardsHtml() {
  const rows = ZRACE.rewards.map((r, i) => {
    const from = i ? ZRACE.rewards[i - 1].to + 1 : 1;
    const place = from === r.to ? `第 ${r.to} 名` : `第 ${from}～${r.to} 名`;
    return `<tr><td>${place}</td><td>💰${fmt(r.coins)}${r.parts ? `・⚙️${r.parts}` : ''}${r.tissue ? `・🧠${r.tissue}` : ''}</td><td>⭐${r.xp}</td></tr>`;
  }).join('');
  return `<div class="cs-card"><h4>🏆 名次獎勵（每組）</h4><table class="cs-pay zr-rw">${rows}</table>
    <small class="muted block">比賽後殭屍要休息 ${ZRACE.restDays} 天（裝甲殭屍 ${ZRACE.armoredRestDays} 天）；被咬可能受傷 ${ZRACE.injureDays[0]}～${ZRACE.injureDays[1]} 天，帶傷出賽能力 −${Math.round((1 - ZRACE.injuredMul) * 100)}%、有 ${Math.round(ZRACE.injuredDeathP * 100)}% 機率死亡。</small></div>`;
}

function rosterHtml(ui, R, day, gi, canBet) {
  const grp = R.groups(day)[gi];
  if (!grp) return '';
  const odds = R.odds(day, gi);
  const sel = ui.zrSel;
  const rows = grp.list.map((e, i) => {
    const c = zRarityColor(e.r);
    const o = odds[i];
    return `<tr class="${e.mine ? 'mine' : ''} ${sel === e.key ? 'sel' : ''}" ${canBet ? `data-action="zrSel" data-k="${e.key}"` : ''}>
      <td>${i + 1}</td><td class="zr-pic">${zombieImg(e.sp, 30, c)}</td>
      <td><b>${escapeHtml(e.name)}</b>${e.inj ? ' 🩸' : ''}<small class="block" style="color:${c}">${zRarityName(e.r)} ${ZSPECIES[e.sp].name} Lv${e.lv}</small></td>
      <td>${e.npc ? '<span class="tag">NPC</span>' : escapeHtml(e.own)}</td><td>${R.rating(e)}</td><td>×${o.win}</td><td>×${o.top3}</td></tr>`;
  }).join('');
  return `<table class="zr-roster"><thead><tr><th>道</th><th></th><th>殭屍</th><th>主人</th><th>評分</th><th>奪冠</th><th>前三</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function betHtml(ui, R, day, gi, phase) {
  const g = ui.game;
  const bets = R.bets(day);
  const mine = bets.map((b) => `<div>🎫 第 ${b.g + 1} 組「${escapeHtml(b.name)}」${b.type === 'win' ? '奪冠' : '前三名'} 💰${fmt(b.amt)}（×${b.odds}）</div>`).join('');
  const total = R.betTotal(day);
  let form = '';
  if (phase === 'bet') {
    const grp = R.groups(day)[gi];
    const i = grp ? grp.list.findIndex((e) => e.key === ui.zrSel) : -1;
    const e = i >= 0 ? grp.list[i] : null;
    const type = ui.zrType || 'win';
    const amt = ui.zrAmt || ZRACE.chips[0];
    const o = e ? R.odds(day, gi)[i] : null;
    const od = o ? (type === 'win' ? o.win : o.top3) : 0;
    form = `<p class="muted">${e ? `選擇：<b>${escapeHtml(e.name)}</b>（第 ${i + 1} 道）` : '點名單中的殭屍選擇下注對象'}</p>
      <div class="chips">${[['win', '🥇 奪冠'], ['top3', '🥉 前三名']].map(([k, l]) => `<button class="chip ${type === k ? 'active' : ''}" data-action="zrType" data-t="${k}">${l}</button>`).join('')}</div>
      <div class="chips">${ZRACE.chips.map((c) => `<button class="chip ${amt === c ? 'active' : ''}" data-action="zrAmt" data-a="${c}">💰${fmt(c)}</button>`).join('')}</div>
      ${e ? `<p>押中可拿回 <b>💰${fmt(Math.floor(amt * od))}</b>（×${od}）</p>` : ''}
      ${btn(`下注 💰${fmt(amt)}`, 'zrBet', {}, { cls: 'btn-primary', disabled: !e || g.state.player.coins < amt })}`;
  } else if (phase === 'signup') form = '<p class="muted">17:00 截止報名後公布分組與賠率，開放下注到 20:50。</p>';
  else form = '<p class="muted">下注已經截止。</p>';
  return `<div class="cs-card"><h4>🎫 下注 <small class="muted">每場最多 💰${fmt(ZRACE.betMax)}（已押 💰${fmt(total)}），計入賭場每日額度</small></h4>${form}
    ${mine ? `<h4>我的下注</h4><div class="cs-log">${mine}</div>` : ''}</div>`;
}

/** 殭屍競賽分頁 */
export function raceBody(ui) {
  const g = ui.game;
  const R = g.zrace;
  const now = Date.now();
  const day = ZombieRaceSystem.day(now);
  const phase = R.phase(now);
  const t = ZombieRaceSystem.times(day);
  const ed = ZombieRaceSystem.edition(day);
  const known = phase !== 'signup';
  const trk = ZTRACKS[R.track(day)];
  const groups = known ? R.groups(day) : [];
  const my = known ? R.myGroup(day) : -1;
  if (ui.zrGroup == null || ui.zrGroup >= groups.length) ui.zrGroup = my >= 0 ? my : 0;
  const gi = ui.zrGroup;
  const sig = R.st.sig && !R.st.sig.del && R.st.sig.day === day ? R.st.sig : null;
  const sz = sig ? g.zpen.get(sig.zid) : null;
  const head = `<div class="zr-head"><b>🧟 殭屍競賽・第 ${ed} 屆</b>
    ${known ? `<span class="zr-trk">${trk.icon} ${trk.name}賽道：${trk.desc}・有利：${trk.fav}</span>` : '<span class="muted">賽道於 17:00 公布</span>'}</div>
    ${schedule(day, phase, now)}`;
  const mySig = `<div class="cs-card"><h4>📝 我的報名</h4>${sig ? `${sz ? `${zombieImg(sz.sp, 40, zRarityColor(sz.r))} <b>${escapeHtml(sz.name)}</b> Lv${sz.lv}` : '已報名'}・${sig.ok ? '✅ 已送出' : '⏳ 傳送中'}` : '<span class="muted">今天還沒報名</span>'}
    <div class="btn-row">${btn('到殭屍圈養欄報名', 'zrGoPen', {}, { cls: 'btn-xs' })}</div>
    <small class="muted block">每天 00:00～17:00 在殭屍圈養欄的殭屍詳細資料報名，每人 1 隻。</small></div>`;
  // 主畫面
  let main;
  const play = ui.zrPlay && now - ui.zrPlay.start < ZRACE.replayMs + 4000 ? ui.zrPlay : null;
  if (!play && ui.zrPlay) ui.zrPlay = null;
  if (play) {
    const p = (now - play.start) / ZRACE.replayMs;
    runLoop(ui, play.data, play.start);
    main = `<div class="cs-card"><h4>▶ 重播：第 ${ZombieRaceSystem.edition(play.data.day)} 屆・第 ${play.data.g + 1} 組・${ZTRACKS[play.data.track]?.name || ''}賽道 ${btn('停止', 'zrStop', {}, { cls: 'btn-xs btn-ghost' })}</h4>${lanesHtml(play.data, p)}</div>`;
  } else if (phase === 'signup') {
    const n = R.count(day);
    main = `<div class="cs-card zr-wait"><h4>📝 報名中</h4>
      <div class="zr-count"><small>報名截止倒數</small><b>${clock(t.lock - now)}</b><small>${hm(t.lock)} 截止・21:00 開賽</small></div>
      <p>目前已有 <b>${n}</b> 位玩家報名</p>
      <p class="muted">截止後每組 ${ZRACE.size} 隻（超過 ${ZRACE.size} 人自動分組，不足由 NPC 殭屍補滿），公布賽道與賠率。沒有玩家報名的日子不開賽。</p></div>`;
  } else if (!groups.length) {
    main = `<div class="cs-card zr-wait"><h4>😴 今天沒有比賽</h4><p class="muted">今天沒有玩家報名${R.synced(day) ? '' : '（名單同步中…）'}。明天 00:00 開放報名。</p></div>`;
  } else {
    const chips = groups.length > 1 ? `<div class="chips">${groups.map((x) => `<button class="chip ${x.g === gi ? 'active' : ''}" data-action="zrGroup" data-g="${x.g}">第 ${x.g + 1} 組${x.g === my ? '（我）' : ''}</button>`).join('')}</div>` : '';
    let track = '';
    if (phase === 'race' || phase === 'done') {
      const data = R.replayData(day, gi);
      const p = (now - t.race) / ZRACE.replayMs;
      if (p < 1) runLoop(ui, data, t.race);
      track = `<div class="cs-card"><h4>${p < 1 ? '🏁 比賽進行中' : '🏁 比賽結果'} ${p >= 1 ? btn('▶ 重播', 'zrReplay', {}, { cls: 'btn-xs' }) : ''}</h4>${lanesHtml(data, p)}</div>`;
    }
    main = `${chips}${track}<div class="cs-card"><h4>📋 參賽名單（第 ${gi + 1} 組）<small class="muted"> 金框＝你的殭屍${phase === 'bet' ? '・點選要下注的殭屍' : ''}</small></h4>${rosterHtml(ui, R, day, gi, phase === 'bet')}</div>`;
  }
  return `<div class="zr-page">${head}<div class="cs-layout"><div class="zr-main">${main}</div>
    <div class="cs-side">${mySig}${betHtml(ui, R, day, gi, phase)}${rewardsHtml()}</div></div></div>`;
}

/** 處理殭屍競賽按鈕；回傳 true 表示已處理 */
export function raceAction(ui, action, data) {
  const R = ui.game.zrace;
  switch (action) {
    case 'zrGroup': ui.zrGroup = Number(data.g) || 0; ui.zrSel = null; return true;
    case 'zrSel': ui.zrSel = data.k; return true;
    case 'zrType': ui.zrType = data.t === 'top3' ? 'top3' : 'win'; return true;
    case 'zrAmt': ui.zrAmt = Number(data.a) || ZRACE.chips[0]; return true;
    case 'zrBet': {
      const r = R.bet(ui.zrGroup || 0, ui.zrSel, ui.zrType || 'win', ui.zrAmt || ZRACE.chips[0]);
      ui.result(r);
      if (r.ok) ui.game.changed?.();
      return true;
    }
    case 'zrReplay': {
      const day = ZombieRaceSystem.day();
      const d = R.replayData(day, ui.zrGroup || 0);
      if (d) ui.zrPlay = { data: d, start: Date.now() };
      return true;
    }
    case 'zrStop': ui.zrPlay = null; ui.zrLoop = null; return true;
    case 'zrGoPen': {
      ui.shelterTab = 'zpen';
      ui.switchTab('shelter');
      return true;
    }
    default: return false;
  }
}
