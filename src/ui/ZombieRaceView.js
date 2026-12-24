import { toTokens } from '../config/casino.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn, helpQ, helpRow } from './components.js';
import { zombieImg, zombieSprite } from './zombieArt.js';
/** v19.18：5 種賽道的 AI 場景底圖（依當天賽道切換） */
const ZR_BG = {
  straight: new URL('../assets/scenes/zr-straight.webp', import.meta.url).href,
  long: new URL('../assets/scenes/zr-long.webp', import.meta.url).href,
  obstacle: new URL('../assets/scenes/zr-obstacle.webp', import.meta.url).href,
  chaos: new URL('../assets/scenes/zr-chaos.webp', import.meta.url).href,
  night: new URL('../assets/scenes/zr-night.webp', import.meta.url).href,
};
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
/** v19.15：實況播報（a＝事件主角、w＝攻擊者） */
const CAST = {
  fall: (a) => `🤕 ${a}腳一滑，摔了個四腳朝天！`,
  stuck: (a) => `🪨 ${a}撞上障礙物卡住了！`,
  bitten: (a, w) => `🦷 ${w}撲向${a}，一口咬下去！`,
  shoved: (a, w) => `💥 ${w}猛力一撞，把${a}撞飛！`,
  climb: (a) => `🧗 ${a}翻牆抄近路，一口氣超前！`,
};
const HIT = new Set(['bitten', 'shoved']);
/** 動作長度（秒）與停頓（佔動作的比例）；特效圖案 */
const ACT = {
  fall: { sec: 1.4, stall: 1, fx: '💫' }, stuck: { sec: 1.1, stall: 1, fx: '' }, bitten: { sec: 0.9, stall: 0.6, fx: '🩸' },
  shoved: { sec: 1.1, stall: 0.9, fx: '💥' }, climb: { sec: 0.9, stall: 0, fx: '' },
};
const LUNGE = 0.6; // 攻擊者撲過去再回來（秒）

/**
 * v19.15：把模擬事件排成時間軸（同一段的事件平均分散在段內），每個時間點的畫面都能直接算出來
 * （面板每秒重畫時動畫可以從中間接續，不會重播或中斷）
 */
function timeline(data) {
  if (data._tl) return data._tl;
  const segs = data.dist[0]?.length || 1;
  const segSec = ZRACE.replayMs / 1000 / segs;
  const bySeg = Array.from({ length: segs }, () => []);
  (data.ev || []).forEach((e) => { if (bySeg[e[0]]) bySeg[e[0]].push(e); });
  const list = [];
  bySeg.forEach((arr, seg) => arr.forEach((e, k) => {
    const off = 0.12 + (0.7 * (k + 0.5)) / arr.length;
    const a = ACT[e[2]] || ACT.stuck;
    list.push({ seg, i: e[1], type: e[2], w: e[3], off, at: (seg + off) / segs, sec: a.sec, hold: Math.min(0.3, (a.sec * a.stall) / segSec) });
  }));
  // 每隻每段第一個動作決定位置的停頓（或抄近路的加速）
  const mod = new Map();
  list.forEach((x) => { const k = `${x.seg}:${x.i}`; if (!mod.has(k)) mod.set(k, x); });
  data._tl = { segs, segSec, list, mod, max: Math.max(1, ...data.dist.map((d) => d[d.length - 1])) };
  return data._tl;
}

/** 段內進度 f（0～1）→ 位置比例：停頓時原地不動，抄近路時後半段加速；起點與終點不變（結果不變） */
function ease(f, x) {
  if (!x) return f;
  const o = x.off;
  if (x.type === 'climb') {
    const a = 0.5;
    return f < o ? f * a : o * a + ((f - o) * (1 - o * a)) / (1 - o);
  }
  const h = Math.min(x.hold, 0.95 - o);
  const k = 1 / (1 - h);
  return f < o ? f * k : f < o + h ? o * k : o * k + (f - o - h) * k;
}

/** 某個時間點（0～1）每隻的位置（%）、動作與播報 */
function frame(data, p) {
  const T = timeline(data);
  const pc = Math.max(0, Math.min(1, p));
  const t = pc * T.segs;
  const s = Math.min(T.segs - 1, Math.floor(t));
  const f = t - s;
  const pos = data.dist.map((d, i) => {
    if (p >= 1) return (d[d.length - 1] / T.max) * 86;
    const a = s > 0 ? d[s - 1] : 0;
    return ((a + (d[s] - a) * ease(f, T.mod.get(`${s}:${i}`))) / T.max) * 86;
  });
  const sec = (x) => (pc - x.at) * T.segs * T.segSec; // 事件開始後經過幾秒
  const act = new Map(); // 主角的動作
  const lunge = new Map(); // 攻擊者撲向誰
  let cast = null;
  if (p < 1) {
    T.list.forEach((x) => {
      const e = sec(x);
      if (e < 0) return;
      cast = x;
      if (e < x.sec) act.set(x.i, { type: x.type, el: e, x });
      if (x.w !== undefined && HIT.has(x.type) && e < LUNGE) lunge.set(x.w, { to: x.i, u: e / LUNGE });
    });
  }
  return { pos, act, lunge, cast, castSec: cast ? sec(cast) : (p < 1 ? pc * T.segs * T.segSec : 0), seg: s, segs: T.segs, f };
}

/** 播報文字與樣式 */
function castOf(data, fr, p) {
  const nm = (i) => escapeHtml(data.list[i]?.[0] || '');
  if (p >= 1) return { k: 'win', cls: 'win', html: `🏆 ${nm(data.order[0])} 衝線奪冠！` };
  if (fr.cast && fr.castSec < 6) {
    const x = fr.cast;
    return { k: `${x.seg}:${x.i}:${x.type}:${x.off}`, cls: HIT.has(x.type) ? 'hit' : 'in', html: CAST[x.type](nm(x.i), x.w !== undefined ? nm(x.w) : '') };
  }
  if (fr.seg === fr.segs - 1) return { k: 'last', cls: 'in', html: '🔥 最後衝刺！' };
  if (fr.seg === 0) return { k: 'go', cls: 'in', html: '⏱️ 起跑！' };
  return { k: `seg${fr.seg}`, cls: 'in', html: `🏃 第 ${fr.seg + 1}/${fr.segs} 段，比賽激烈進行中！` };
}

const CONFETTI = ['#ffca28', '#ef5350', '#66bb6a', '#42a5f5', '#ab47bc'];

function lanesHtml(data, p) {
  const fr = frame(data, p);
  const rank = new Map(data.order.map((i, r) => [i, r + 1]));
  const done = p >= 1;
  const lanes = data.list.map((e, i) => {
    const [name, sp, r, , npc, mine] = e;
    const c = zRarityColor(r);
    const dead = done && (data.dead || []).includes(i);
    return `<div class="zr-lane ${mine ? 'mine' : ''}"><span class="zr-no">${i + 1}</span><i class="zr-prop" data-zp="${i}"></i>
      <span class="zr-run${done ? '' : ' walk'}" data-zl="${i}" style="left:${fr.pos[i].toFixed(2)}%"><span class="zr-body" style="--zg:${c}">${zombieSprite(sp, 34, ["berserker", "climber"].includes(sp) ? "fast" : "")}</span><i class="zr-ev"></i></span>
      <span class="zr-nm">${done ? `<b>${dead ? '💀' : `#${rank.get(i)}`}</b> ` : ''}${escapeHtml(name)}${npc ? ' <small>NPC</small>' : ''}</span></div>`;
  }).join('');
  // 衝線後 4 秒內灑彩帶（依經過時間接續，不會每秒重播）
  const after = (p - 1) * ZRACE.replayMs / 1000;
  const conf = done && after < 4 ? Array.from({ length: 36 }, (_, k) => `<i class="zr-conf" style="left:${(k * 37) % 100}%;background:${CONFETTI[k % 5]};animation-delay:${((k % 7) * 0.09 - after).toFixed(2)}s"></i>`).join('') : '';
  const cs = castOf(data, fr, p);
  const castDelay = done ? -after : -(fr.castSec || 0);
  return `<div class="zr-cast" data-k="${escapeHtml(cs.k)}"><span class="zr-ct ${cs.cls}" style="animation-delay:${Math.min(0, castDelay).toFixed(2)}s">${cs.html}</span></div>
    <div class="zr-track${ZR_BG[data.track] ? ' zr-bg' : ''}" style="${ZR_BG[data.track] ? `--zr-bg:url(${ZR_BG[data.track]})` : ''}">${lanes}<div class="zr-goal"></div>${conf}</div>`;
}

/** 套用某個時間點的畫面（位置、動作、撲咬、播報）；只在狀態改變時換 class，動畫用負延遲從中間接續 */
function applyFrame(data, p) {
  const fr = frame(data, p);
  const els = document.querySelectorAll('.zr-run[data-zl]');
  if (!els.length) return false;
  const laneH = els[0].parentElement?.offsetHeight || 38;
  els.forEach((el) => {
    const i = Number(el.dataset.zl);
    let left = fr.pos[i];
    let ty = 0;
    const lg = fr.lunge.get(i);
    if (lg) {
      const k = Math.sin(Math.PI * Math.min(1, lg.u));
      left += (fr.pos[lg.to] - fr.pos[i] - 2) * k;
      ty = (lg.to - i) * laneH * k;
    }
    el.style.left = `${left.toFixed(2)}%`;
    el.style.transform = ty ? `translateY(${ty.toFixed(1)}px)` : '';
    el.classList.toggle('lunge', !!lg);
    const a = fr.act.get(i);
    const pose = p >= 1 ? '' : a ? a.type : 'walk';
    const key = a ? `${pose}:${a.x.seg}:${a.x.off}` : pose;
    if (el.dataset.pose !== key) {
      el.dataset.pose = key;
      el.className = `zr-run${pose ? ` ${pose}` : ''}${(fr.seg === 0 || fr.seg === fr.segs - 1) && pose === 'walk' ? ' speed' : ''}`;
      const body = el.querySelector('.zr-body');
      const ev = el.querySelector('.zr-ev');
      const d = a ? `${(-a.el).toFixed(2)}s` : '';
      if (body) body.style.animationDelay = d;
      if (ev) { ev.textContent = a ? ACT[a.type].fx : ''; ev.style.animationDelay = d; }
      const prop = el.parentElement?.querySelector('.zr-prop');
      if (prop) {
        prop.className = `zr-prop${a && (a.type === 'stuck' || a.type === 'climb') ? ` ${a.type}` : ''}`;
        prop.style.left = a ? `calc(${fr.pos[i].toFixed(2)}% + 50px)` : '';
        prop.style.animationDelay = d;
      }
    }
  });
  // 領先者頭上戴皇冠
  const lead = fr.pos.reduce((b, v, i) => (v > fr.pos[b] ? i : b), 0);
  els.forEach((el) => el.classList.toggle('lead', Number(el.dataset.zl) === lead && p < 1));
  const cast = document.querySelector('.zr-cast');
  if (cast) {
    const cs = castOf(data, fr, p);
    if (cast.dataset.k !== cs.k) {
      cast.dataset.k = cs.k;
      cast.innerHTML = `<span class="zr-ct ${cs.cls}">${cs.html}</span>${cs.cls !== 'in' ? '<i class="zr-flash"></i>' : ''}`;
    }
  }
  return true;
}

/** 動畫：每一幀套用畫面（面板每秒重畫一次，重畫後立刻接續） */
function runLoop(ui, data, start) {
  if (ui.zrLoop?.data === data && ui.zrLoop.start === start) return;
  const loop = { data, start };
  ui.zrLoop = loop;
  const step = () => {
    if (ui.zrLoop !== loop) return;
    const p = (Date.now() - start) / ZRACE.replayMs;
    if (!applyFrame(data, p) && p > 0.02) { ui.zrLoop = null; return; }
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
  return `<div class="cs-card"><h4>🏆 名次獎勵（每組）${helpQ(`比賽後殭屍要休息 ${ZRACE.restDays} 天（裝甲殭屍 ${ZRACE.armoredRestDays} 天）；被咬可能受傷 ${ZRACE.injureDays[0]}～${ZRACE.injureDays[1]} 天，帶傷出賽能力 −${Math.round((1 - ZRACE.injuredMul) * 100)}%、有 ${Math.round(ZRACE.injuredDeathP * 100)}% 機率死亡。`, 'zr-rest')}</h4><table class="cs-pay zr-rw">${rows}</table></div>`;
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
      ${e ? `<p>押中可得 <b>🎟️${fmtTok(toTokens(Math.floor(amt * od)))}</b> 兌換幣（💰${fmt(Math.floor(amt * od))} ×${od}，每 💰1,000 = 🎟️1）</p>` : ''}
      ${btn(`下注 💰${fmt(amt)}`, 'zrBet', {}, { cls: 'btn-primary', disabled: !e || g.state.player.coins < amt })}`;
  } else if (phase === 'signup') form = '<p class="muted">17:00 截止報名後公布分組與賠率，開放下注到 20:50。</p>';
  else form = '<p class="muted">下注已經截止。</p>';
  return `<div class="cs-card"><h4>🎫 下注 <small class="muted">每場最多 💰${fmt(ZRACE.betMax)}（已押 💰${fmt(total)}）</small></h4>${form}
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
    <div class="btn-row">${btn('到殭屍圈養欄報名', 'zrGoPen', {}, { cls: 'btn-xs' })}${helpQ('每天 00:00～17:00 在殭屍圈養欄的殭屍詳細資料報名，每人 1 隻。', 'zr-sign')}</div></div>`;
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
      ${helpRow(`截止後每組 ${ZRACE.size} 隻（超過 ${ZRACE.size} 人自動分組，不足由 NPC 殭屍補滿），公布賽道與賠率。沒有玩家報名的日子不開賽。`, '分組說明')}</div>`;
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
