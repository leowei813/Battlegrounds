import { ZARENA, ZORDERS, ZORDER_KEYS, ZFIGHT } from '../config/zombieArena.js';
import { ZSPECIES, ZSTATS, ZSTAT_KEYS, zRarityColor } from '../config/zombiePen.js';
import { ZombieArenaSystem as Z, ultOf } from '../systems/ZombieArenaSystem.js';
import { spotPos } from '../systems/zombieArenaSim.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { zombieImg, zombieArtCanvas, drawZombie, walkMs } from './zombieArt.js';
import { helpQ } from './components.js';
import { escapeHtml } from '../utils/dom.js';

/**
 * v19.24：🏟️ 屍鬥大競技場視窗：報名（選殭屍、進場位置、離線打法）、混戰觀看與下令、結果與重播。
 */
export const ARENA_BG = new URL('../assets/scenes/zarena.webp', import.meta.url).href;
/** 底圖尺寸與場地橢圓（圖片像素） */
const BG = { w: 1664, h: 1040, cx: 836, cy: 590, rx: 640, ry: 312 };
const TICK_MS = ZARENA.phaseMs / ZARENA.ticks;
const TOTAL = ZARENA.phases * ZARENA.phaseMs;
const PAL = ['#42a5f5', '#ec407a', '#66bb6a', '#ab47bc', '#ff7043', '#26c6da', '#d4e157', '#a1887f', '#7986cb', '#26a69a', '#ef5350'];
const mobileNow = () => window.innerWidth < 700;
const aHelp = (k, html) => helpQ(html, `za-${k}`);
const colorOf = (e, i) => (e.mine ? '#ffca28' : PAL[i % PAL.length]);
const who = (e) => (e.npc ? `NPC ${e.name}` : e.own);
let bgImg = null;
const bg = () => { if (!bgImg) { bgImg = new Image(); bgImg.src = ARENA_BG; } return bgImg; };
const left = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} 時 ${Math.floor((s % 3600) / 60)} 分` : s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`; };

export function rulesHtml() {
  const rows = ZARENA.rewards.map((r, i) => { const a = i ? ZARENA.rewards[i - 1].to + 1 : 1; return `<tr><td>第 ${a === r.to ? a : `${a}～${r.to}`} 名</td><td>🍖${r.meat}${r.tissue ? `・🧠${r.tissue}` : ''}${r.tokens ? `・🎟️${fmtTok(r.tokens)}` : ''}・⭐${r.xp}</td></tr>`; }).join('');
  return `每天 17:00 截止報名並開放下注，21:30 開打，每人 1 隻、一場 ${ZARENA.size} 隻，不足由 NPC 補滿，超過自動分場。共 ${ZARENA.phases} 階段，毒氣圈越縮越小。<br><b>名次看積分</b>：活得越久越高、咬倒 1 隻 +${ZFIGHT.ptKO}、造成傷害最多 +${ZFIGHT.ptDmg * ZFIGHT.ptDmgMax}、搶到補給 +${ZFIGHT.ptSup}。<br>殭屍不會受傷或死亡，出賽後要休息 ${ZARENA.restDays} 天；同一隻不能同時報名殭屍競賽。<table class="za-rw">${rows}</table>`;
}

// ---------- 開關視窗 ----------

/** replay：戰報裡的重播資料 */
export function openArena(ui, { replay = null } = {}) {
  const g = ui.game;
  const A = g.zarena;
  const v = { ui, A, follow: true, dx: 0, sig: '', mobile: mobileNow(), speed: 4 };
  if (replay) {
    v.rep = Z.fromReplay(replay);
    if (!v.rep) { ui.game.toast?.('這場戰報的重播已經過期', 'warn'); return null; }
    v.replayAt = Date.now();
  }
  const m = ui.modal.open({ title: replay ? `🏟️ 屍鬥大競技場・${Z.dateText(replay.day)} 重播` : '🏟️ 屍鬥大競技場', body: '<div class="za-root"></div>', wide: true, onAction: (a, d) => onAction(v, a, d), onClose: () => stop(v) });
  m.el.querySelector('.modal')?.classList.add('za-modal');
  v.root = m.body.querySelector('.za-root');
  A.watching += 1;
  refresh(v);
  v.timer = setInterval(() => { if (!document.body.contains(v.root)) stop(v); else refresh(v); }, 500);
  const on = () => refresh(v);
  g.bus?.on?.('zarena:changed', on);
  v.off = () => g.bus?.off?.('zarena:changed', on);
  return m;
}

function stop(v) {
  if (v.stopped) return;
  v.stopped = true;
  clearInterval(v.timer);
  cancelAnimationFrame(v.raf);
  v.off?.();
  v.A.watching = Math.max(0, v.A.watching - 1);
}

/** 目前要播放的內容：{ list, res, t（毫秒）, live, day, g, orders } */
function scene(v, now = Date.now()) {
  if (v.rep) return { ...v.rep, t: Math.min(TOTAL, (now - v.replayAt) * v.speed), live: false };
  const day = Z.day(now);
  const groups = v.A.groups(day);
  if (!groups.length) return null;
  const my = v.A.myGroup(day);
  if (v.g == null || v.g >= groups.length) v.g = my >= 0 ? my : 0;
  const T = Z.times(day);
  const t = v.replayAt ? Math.min(TOTAL, (now - v.replayAt) * v.speed) : Math.max(0, Math.min(TOTAL, now - T.start));
  return { day, g: v.g, my, n: groups.length, list: groups[v.g].list, res: v.A.result(day, v.g), t, live: !v.replayAt && now < T.end, start: T.start };
}

function refresh(v) {
  if (v.stopped) return;
  const now = Date.now();
  if (v.mobile !== mobileNow()) { v.mobile = mobileNow(); v.mode = ''; }
  const ph = v.rep ? 'battle' : v.A.phase(now);
  const sc = ph === 'signup' ? null : scene(v, now);
  const mode = ph === 'signup' ? 'signup' : sc ? 'battle' : 'empty';
  if (mode !== v.mode) { v.mode = mode; v.sig = ''; cancelAnimationFrame(v.raf); v.root.innerHTML = ''; }
  if (mode === 'signup') return signupView(v, now);
  if (mode === 'empty') { v.root.innerHTML = `<div class="za-empty"><h3>😴 今晚沒有混戰</h3><p class="muted">今天沒有玩家報名。明天 00:00 開放報名。</p></div>`; return null; }
  return battleView(v, sc, now);
}

// ---------- 報名 ----------

function signupView(v, now) {
  const g = v.ui.game;
  const P = g.zpen;
  const A = v.A;
  const day = Z.day(now);
  const sig = A.sig(now);
  const list = P.list;
  if (v.z == null || !P.get(v.z)) {
    const sum = (z) => ZSTAT_KEYS.reduce((s, k) => s + P.stat(z, k), 0);
    v.z = (sig && P.get(sig.zid)?.id) || [...list].sort((a, b) => !!A.whyNot(a, now) - !!A.whyNot(b, now) || sum(b) - sum(a))[0]?.id || null;
  }
  const taken = A.spotTaken(day);
  if (v.tac == null) v.tac = sig ? sig.snap[11] : 1;
  if (v.spot == null || (taken[v.spot] && !(sig && sig.snap[12] === v.spot))) v.spot = sig && v.spot == null ? sig.snap[12] : Math.max(0, taken.findIndex((x, i) => !x && i >= 6));
  const n = A.players(day).length;
  const z = P.get(v.z);
  const T = Z.times(day);
  const s0 = JSON.stringify([v.z, v.tac, v.spot, taken, n, sig?.ok, sig?.snap, list.map((x) => [x.id, x.lv, A.whyNot(x, now)]), v.mobile]);
  const timer = v.root.querySelector('.za-left');
  if (timer) timer.textContent = left(T.lock - now);
  if (s0 === v.sig) return;
  v.sig = s0;
  const st = (x) => ZSTAT_KEYS.map((k) => `<span>${ZSTATS[k].icon} ${ZSTATS[k].name} ${P.stat(x, k)}</span>`).join('');
  const u = z && ultOf(z.sp);
  const pick = list.map((x) => `<button class="za-zc ${x.id === v.z ? 'on' : ''} ${A.whyNot(x, now) ? 'no' : ''}" style="--c:${zRarityColor(x.r)}" data-action="zaZ" data-id="${x.id}"><em>Lv${x.lv}</em>${zombieImg(x.sp, 40, zRarityColor(x.r))}<b>${escapeHtml(x.name)}</b>${A.whyNot(x, now) ? `<u>${P.restDays(x, now) ? `💤${P.restDays(x, now)}天` : '🏁競賽'}</u>` : ''}</button>`).join('');
  const spots = Array.from({ length: ZARENA.spots }, (_, i) => {
    const p = spotPos(i);
    const cls = i === v.spot ? 'on' : taken[i] ? 't' : 'f';
    return `<button class="za-spot ${cls}" style="left:${((BG.cx + p.x * BG.rx) / BG.w * 100).toFixed(1)}%;top:${((BG.cy + p.y * BG.ry) / BG.h * 100).toFixed(1)}%" data-action="zaSpot" data-i="${i}" ${taken[i] && i !== v.spot ? 'disabled' : ''} aria-label="進場位置 ${i + 1}">${i === v.spot ? '你' : ''}</button>`;
  }).join('');
  const bad = z && !sig ? A.whyNot(z, now) : z && z.id !== sig.zid ? A.whyNot(z, now) : '';
  const same = sig && sig.zid === v.z && sig.snap[11] === v.tac && sig.snap[12] === v.spot;
  const keepX = v.root.querySelector('.za-pick')?.scrollLeft || 0;
  v.root.innerHTML = `<div class="za-top"><span class="za-pill">⏱ 截止 <b class="za-left">${left(T.lock - now)}</b></span><span class="za-pill">👥 <b>${n}</b> 人報名</span>${sig ? `<span class="za-pill ok">${sig.ok ? '✅ 已報名' : '⏳ 傳送中'}</span>` : ''}${aHelp('rule', rulesHtml())}</div>
  ${z ? `<div class="za-cols"><div class="za-card a"><h4>出戰殭屍 ${aHelp('z', '每人派 1 隻。強弱差距會縮小，下令更重要。休息中或已報名殭屍競賽的殭屍不能出戰。')}</h4>
    <div class="za-big" style="--c:${zRarityColor(z.r)}">${zombieImg(z.sp, 84, zRarityColor(z.r))}<div><b>${escapeHtml(z.name)}</b> <small>${ZSPECIES[z.sp].name} Lv${z.lv}</small><div class="za-st">${st(z)}</div><small class="za-ult">⚡ ${u.icon} ${u.name}：${u.desc}</small></div></div>
    <div class="za-pick">${pick}</div></div>
  <div class="za-card b"><h4>選擇進場位置 ${aHelp('spot', '綠色虛線＝空位、灰色＝已經有人、黃色＝你。靠近中央容易搶到補給，但也容易被圍攻。')}</h4><div class="za-map" style="background-image:url(${ARENA_BG})">${spots}</div></div>
  <div class="za-card c"><h4>沒上線時的打法 ${aHelp('tac', ZORDER_KEYS.map((k) => `<b>${ZORDERS[k].icon} ${ZORDERS[k].name}</b>：${ZORDERS[k].help}`).join('<br>'))}</h4><div class="za-tac">${ZORDER_KEYS.map((k, i) => `<button class="${v.tac === i ? 'on' : ''}" data-action="zaTac" data-i="${i}">${ZORDERS[k].icon} ${ZORDERS[k].name}</button>`).join('')}</div></div>
  <div class="za-go"><button class="za-btn" data-action="zaSign" ${same || bad ? 'disabled' : ''}>${bad ? `💤 ${bad}` : sig ? (same ? '✅ 已報名，21:30 開打' : '🔄 更新報名') : '🏟️ 報名出戰'}</button>${sig ? '<button class="btn" data-action="zaCancel">取消報名</button>' : ''}</div></div>`
    : '<div class="za-empty"><h3>🧟 還沒有可以出戰的殭屍</h3><p class="muted">探索時帶著🪤捕捉籠抓到殭屍，收容後就能報名。</p></div>'}`;
  const pk = v.root.querySelector('.za-pick');
  if (pk) pk.scrollLeft = keepX;
}

// ---------- 混戰 ----------

function battleView(v, sc, now) {
  if (!v.root.querySelector('.za-arena')) mountBattle(v);
  const { list, res, t } = sc;
  const f = Math.min(res.frames.length - 1, Math.floor(t / TICK_MS));
  const fr = res.frames[f].e;
  const over = t >= TOTAL;
  const ph = Math.min(ZARENA.phases - 1, Math.floor(t / ZARENA.phaseMs));
  const alive = fr.filter((e) => e[5] !== 1).length;
  const mi = list.findIndex((e) => e.mine);
  const day = sc.day;
  const waiting = sc.live && now < sc.start;
  const ord = over ? list.map((_, i) => i).sort((a, b) => res.rank[a] - res.rank[b]) : list.map((_, i) => i).sort((a, b) => fr[b][7] - fr[a][7] || (fr[a][5] === 1) - (fr[b][5] === 1) || a - b);
  const next = sc.live && sc.my === sc.g && mi >= 0 ? v.A.nextOrder(now) : -1;
  const mine = next >= 0 ? v.A.myOrders(day) : null;
  const dead = mi >= 0 && fr[mi][5] === 1;
  const put = (cls, html) => { const el = v.root.querySelector(cls); if (el && el._h !== html) { el._h = html; el.innerHTML = html; } };
  // 上方資訊
  const chips = !v.rep && sc.n > 1 ? Array.from({ length: sc.n }, (_, i) => `<button class="za-pill ${i === sc.g ? 'on' : ''}" data-action="zaG" data-g="${i}">第 ${i + 1} 場${i === sc.my ? '（你）' : ''}</button>`).join('') : '';
  put('.za-top', `<span class="za-pill">🧟 存活 <b>${alive}</b>/${list.length}</span><span class="za-pill">${over ? '🏁 結束' : `階段 <b>${ph + 1}</b>/${ZARENA.phases}`}</span>${chips}${v.replayAt ? `<button class="za-pill" data-action="zaSpeed">⏩ ×${v.speed}</button>` : ''}${over ? '<button class="za-pill on" data-action="zaReplay">▶ 重播</button>' : ''}${!v.rep && v.replayAt ? '<button class="za-pill" data-action="zaStop">結束重播</button>' : ''}${aHelp('rule', rulesHtml())}`);
  // 場中倒數
  const lock = next >= 0 ? Z.orderLock(day, next) - now : 0;
  put('.za-tm', waiting ? `⏳ 開打倒數 <b>${left(sc.start - now)}</b>` : over ? `🏆 冠軍 <b>${escapeHtml(who(list[ord[0]]))}</b>` : next >= 0 && !dead ? `☠️ 第 ${next + 1} 階段下令剩 <b>${left(lock)}</b>` : `☠️ ${ph < ZARENA.phases - 1 ? '毒圈縮小' : '最後階段'} <b>${left(((ph + 1) * ZARENA.phaseMs - t) / (v.replayAt ? v.speed : 1))}</b>`);
  // 排名
  const row = (i, r) => `<div class="za-rk ${list[i].mine ? 'me' : ''} ${list[i].npc ? 'npc' : ''} ${!over && fr[i][5] === 1 ? 'ko' : ''}" style="--c:${colorOf(list[i], i)}"><em>${r + 1}</em><i></i><span>${escapeHtml(list[i].mine ? '你' : list[i].npc ? list[i].name : who(list[i]))}</span><em>💀${fr[i][6]}</em><b>${over ? res.pts[i] : fr[i][7]}</b></div>`;
  const small = v.mobile && v.follow && !over;
  v.root.classList.toggle('follow', small);
  let top = ord.map((i, r) => [i, r]);
  if (small) { const m = top.find(([i]) => i === mi); top = top.slice(0, 4); if (m && !top.includes(m)) top[3] = m; }
  put('.za-rank', small ? top.map(([i, r]) => row(i, r)).join('') : `<h4>🏆 ${over ? '最終排名' : '即時排名'} ${aHelp('rk', `數字依序為咬倒數、積分；灰色名字是 NPC。${over ? '' : '積分會隨戰況變動，結束後才算最後名次。'}`)}</h4><div class="za-rks">${top.map(([i, r]) => row(i, r)).join('')}</div>`);
  // 戰況
  const feed = [];
  for (let k = f; k >= 0 && feed.length < 4; k -= 1) (res.frames[k].ev || []).forEach((e) => {
    if (feed.length >= 4) return;
    const nm = (i) => (i < 0 ? '毒氣' : escapeHtml(list[i].mine ? '你' : who(list[i])));
    if (e[0] === 'ko') feed.push(e[3] ? `☠️ ${nm(e[1])}倒在毒氣裡` : `📢 ${nm(e[2])}咬倒了${nm(e[1])}`);
    else if (e[0] === 'sup') feed.push(`📦 ${nm(e[1])}搶到補給`);
    else if (e[0] === 'ult' && list[e[1]].mine) feed.push(`⚡ 你施放了${ultOf(list[e[1]].sp).name}`);
  });
  put('.za-feed', feed.map((x) => `<div>${x}</div>`).join('') || '<div class="muted">即將開打…</div>');
  // 自己的殭屍
  if (mi >= 0) {
    const e = list[mi];
    const [, , hp, ch, o] = fr[mi];
    const u = ultOf(e.sp);
    const keep = mine ? mine[next] >= 4 : false;
    const pct = Math.round(hp * 100);
    const sent = next >= 0 ? v.ui.game.zarena.orderState(sc.day ?? v.day, next) : '';
    const stt = over ? `第 <b>${res.rank[mi]}</b> 名・積分 ${res.pts[mi]}` : dead ? '💀 已倒下，成績保留' : next >= 0 && mine ? `${ZORDERS[ZORDER_KEYS[o]].icon} ➜ <b class="nx">第 ${next + 1} 階段${ZORDERS[ZORDER_KEYS[mine[next] % 4]].name}</b> ${sent === 'ok' ? '<i class="ok" title="已送出">✓</i>' : sent ? '<i title="傳送中">⏳</i>' : ''}` : `目前：${ZORDERS[ZORDER_KEYS[o]].icon} ${ZORDERS[ZORDER_KEYS[o]].name}`;
    put('.za-my', `${zombieImg(e.sp, 46, '#ffca28')}<div class="g"><b>${escapeHtml(e.name)}</b> <small>${stt}</small><div class="za-bar">❤️<u><i style="width:${pct}%;background:#7cb342"></i></u><span>${pct}%</span></div><div class="za-bar">⚡<u><i style="width:${ch}%;background:#ffca28"></i></u><span>${ch >= 100 ? '滿' : `${ch}%`}</span></div></div>${next >= 0 && !dead ? `<button class="za-ub ${keep ? 'keep' : ''}" data-action="zaKeep">${u.icon} ${u.name}<small>${keep ? '✋ 先保留' : '滿了自動施放'}</small></button>` : ''}`);
  }
  v.root.querySelector('.za-my').hidden = mi < 0;
  const cmds = v.root.querySelector('.za-cmds');
  const showCmd = next >= 0 && !dead;
  cmds.hidden = !showCmd;
  if (showCmd) put('.za-cmds', ZORDER_KEYS.map((k, i) => `<button class="${mine[next] % 4 === i ? 'on' : ''}" style="--c:${ZORDERS[k].color}" data-action="zaOrd" data-o="${k}"><i>${ZORDERS[k].icon}</i><b>${ZORDERS[k].name}</b><small>${k === 'supply' ? (res.boxes[next]?.length ? `<b>下階段有 ${res.boxes[next].length} 箱</b>` : '下階段沒有補給') : ZORDERS[k].desc}</small></button>`).join(''));
  const vb = v.root.querySelector('.za-vb');
  vb.hidden = !v.mobile;
  put('.za-vb', v.follow ? '🔍 全場' : '🎯 跟隨');
}

function mountBattle(v) {
  v.root.innerHTML = `<div class="za-top"></div><div class="za-main"><div class="za-arena"><canvas></canvas><div class="za-tm"></div><button class="za-vb" data-action="zaView"></button></div><div class="za-side"><div class="za-card za-rank"></div><div class="za-card za-feed"></div></div></div><div class="za-my"></div><div class="za-cmds"></div>`;
  const box = v.root.querySelector('.za-arena');
  const cv = box.querySelector('canvas');
  let drag = null;
  box.addEventListener('pointerdown', (e) => { if (!e.target.closest('button') && v.mobile && v.follow) { drag = { x: e.clientX, dx: v.dx }; box.setPointerCapture?.(e.pointerId); } });
  box.addEventListener('pointermove', (e) => { if (drag) { v.dx = drag.dx - (e.clientX - drag.x); v.dragAt = Date.now(); } });
  ['pointerup', 'pointercancel'].forEach((n) => box.addEventListener(n, () => { drag = null; }));
  const loop = () => {
    if (v.stopped || !document.body.contains(cv)) return;
    const sc = scene(v);
    if (sc) draw(v, sc, cv, box, !!drag);
    v.raf = requestAnimationFrame(loop);
  };
  cancelAnimationFrame(v.raf);
  v.raf = requestAnimationFrame(loop);
}

let fogCv = null;
/** 毒氣雲霧（只產生一次） */
function fog() {
  if (fogCv) return fogCv;
  fogCv = document.createElement('canvas');
  fogCv.width = 512; fogCv.height = 256;
  const c = fogCv.getContext('2d');
  for (let i = 0; i < 90; i += 1) {
    const x = (i * 197) % 512, y = (i * 83) % 256, r = 24 + ((i * 37) % 46);
    [[0, 0], [512, 0], [-512, 0], [0, 256], [0, -256]].forEach(([ox, oy]) => {
      const gr = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, i % 3 ? 'rgba(206,120,255,.20)' : 'rgba(40,0,70,.28)');
      gr.addColorStop(1, 'rgba(120,20,170,0)');
      c.fillStyle = gr; c.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
  return fogCv;
}

const mix = (a, b, t) => a + (b - a) * t;

function draw(v, sc, cv, box, dragging) {
  const W = box.clientWidth, H = box.clientHeight;
  if (!W || !H) return;
  const R = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(W * R) || cv.height !== Math.round(H * R)) { cv.width = Math.round(W * R); cv.height = Math.round(H * R); }
  const c = cv.getContext('2d');
  c.setTransform(R, 0, 0, R, 0, 0);
  const { list, res, t } = sc;
  const tt = t / TICK_MS;
  const f = Math.min(res.frames.length - 1, Math.floor(tt));
  const f1 = Math.min(res.frames.length - 1, f + 1);
  const u = Math.min(1, tt - f);
  const A = res.frames[f].e, B = res.frames[f1].e;
  const follow = v.mobile && v.follow && t < TOTAL;
  const s = follow ? Math.max(0.53, H / BG.h) : Math.max(W / 1500, H / BG.h);
  const mi = list.findIndex((e) => e.mine);
  const pos = (i) => { const jump = Math.abs(B[i][0] - A[i][0]) + Math.abs(B[i][1] - A[i][1]) > 0.2; const k = jump ? (u > 0.6 ? 1 : 0) : u; return [mix(A[i][0], B[i][0], k), mix(A[i][1], B[i][1], k)]; };
  // 鏡頭
  let camX = BG.cx, camY = BG.cy - 12;
  if (follow) {
    const [mx] = mi >= 0 ? pos(mi) : [0];
    if (!dragging && v.dx && Date.now() - (v.dragAt || 0) > 6000) v.dx *= 0.9; // 拖曳後 6 秒回到自己的殭屍
    camX = BG.cx + mx * BG.rx + v.dx / s;
  }
  const half = W / 2 / s;
  const cl = Math.max(half, Math.min(BG.w - half, camX));
  if (follow && cl !== camX) v.dx += (cl - camX) * s;
  camX = cl;
  camY = Math.max(H / 2 / s, Math.min(BG.h - H / 2 / s, camY));
  const ox = W / 2 - camX * s, oy = H / 2 - camY * s;
  const P = (x, y) => [ox + (BG.cx + x * BG.rx) * s, oy + (BG.cy + y * BG.ry) * s];
  c.fillStyle = '#050403'; c.fillRect(0, 0, W, H);
  const im = bg();
  if (im.complete && im.naturalWidth) c.drawImage(im, ox, oy, BG.w * s, BG.h * s);
  // 毒氣圈
  const ph = Math.min(ZARENA.phases - 1, Math.floor(t / ZARENA.phaseMs));
  const zt = Math.min(1, (t - ph * ZARENA.phaseMs) / 1500);
  const z1 = res.zones[ph], z0 = res.zones[Math.max(0, ph - 1)];
  const zn = [mix(z0[0], z1[0], zt), mix(z0[1], z1[1], zt), mix(z0[2], z1[2], zt)];
  const [zx, zy] = P(zn[0], zn[1]);
  const el = (x, y, r) => { c.ellipse(x, y, r * BG.rx * s, r * BG.ry * s, 0, 0, Math.PI * 2); };
  if (zn[2] < 0.995) {
    const [ax, ay] = P(0, 0);
    c.save();
    c.beginPath(); el(ax, ay, 1); c.clip();
    c.beginPath(); c.rect(0, 0, W, H); el(zx, zy, zn[2]);
    c.clip('evenodd');
    c.fillStyle = 'rgba(58,10,92,.55)'; c.fillRect(0, 0, W, H);
    const fg = fog(), fw = 512 * s * 1.6, fh = 256 * s * 1.6, sh = (Date.now() / 60) % fw;
    for (let x = -sh; x < W; x += fw) for (let y = 0; y < H; y += fh) c.drawImage(fg, x, y, fw, fh);
    c.restore();
    c.save();
    c.strokeStyle = 'rgba(208,92,255,.35)'; c.lineWidth = 8; c.beginPath(); el(zx, zy, zn[2]); c.stroke();
    c.strokeStyle = '#f0a8ff'; c.lineWidth = 2; c.beginPath(); el(zx, zy, zn[2]); c.stroke();
    c.restore();
  }
  const nz = res.zones[ph + 1];
  if (nz && t < TOTAL) { const [nx, ny] = P(nz[0], nz[1]); c.save(); c.setLineDash([7, 6]); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1.5; c.beginPath(); el(nx, ny, nz[2]); c.stroke(); c.restore(); }
  // 角色：依深度排序
  const h = Math.max(20, 72 * s);
  const items = list.map((e, i) => { const [x, y] = pos(i); return { e, i, x, y }; });
  (res.frames[f].crate || []).forEach((k) => { const b = res.boxes[ph][k]; if (b) items.push({ crate: true, x: b[0], y: b[1] }); });
  // 下一階段的補給位置（預告）
  if (nz && t < TOTAL) res.boxes[ph + 1].forEach((b) => {
    const [px, py] = P(b[0], b[1]);
    c.save(); c.setLineDash([5, 4]); c.strokeStyle = '#ffca28'; c.lineWidth = 2; c.fillStyle = 'rgba(255,202,40,.16)';
    c.beginPath(); c.ellipse(px, py, 34 * s, 19 * s, 0, 0, Math.PI * 2); c.fill(); c.stroke();
    c.setLineDash([]); c.globalAlpha = 0.6; drawCrate(c, px, py, s * 0.62); c.restore();
  });
  items.sort((a, b) => (b.i != null && A[b.i][5] === 1) - (a.i != null && A[a.i][5] === 1) || a.y - b.y);
  const mark = [];
  const biting = new Set((res.frames[f1].ev || []).filter((e) => e[0] === 'hit' && u > 0.25).map((e) => e[2]));
  const hurt = new Set((res.frames[f1].ev || []).filter((e) => e[0] === 'hit' && u > 0.5).map((e) => e[1]));
  const showName = follow || !v.mobile;
  items.forEach((o) => {
    const [x, y] = P(o.x, o.y);
    if (o.crate) { drawCrate(c, x, y, s); return; }
    const a = A[o.i], dead = a[5] === 1;
    const col = colorOf(o.e, o.i);
    const art = zombieArtCanvas(o.e.sp);
    const moving = !dead && Math.abs(B[o.i][0] - a[0]) + Math.abs(B[o.i][1] - a[1]) > 0.004;
    const near = dead ? 0 : dirOf(A, B, o.i, sc);
    v.face = v.face || {};
    if (near) v.face[o.i] = near;
    const dir = v.face[o.i] || (o.x > z1[0] ? -1 : 1);
    if (!dead) {
      c.fillStyle = col; c.globalAlpha = o.e.mine ? 0.65 : 0.45; c.beginPath(); c.ellipse(x, y, h * 0.4, h * 0.15, 0, 0, Math.PI * 2); c.fill();
      c.globalAlpha = 1; c.strokeStyle = o.e.mine ? '#fff59d' : col; c.lineWidth = o.e.mine ? 2 : 1; c.stroke();
    }
    const wt = Date.now() / 1000;
    // 倒地：剛陣亡時播放一次，之後停在最後一格
    v.down = v.down || {};
    if (!dead) v.down[o.i] = 0; else if (v.down[o.i] === undefined) v.down[o.i] = 1; else if (!v.down[o.i]) v.down[o.i] = wt;
    const act = dead ? 'fall' : biting.has(o.i) ? 'bite' : moving ? 'walk' : 'idle';
    const ap = dead ? (wt - v.down[o.i]) / 0.8 : act === 'bite' ? (u - 0.25) / 0.75 : act === 'walk' ? (wt * 1000) / walkMs(o.e.sp) + o.i * 0.37 : wt / 1.6 + o.i * 0.37;
    c.save();
    if (dead) c.globalAlpha = 0.6;
    if (a[5] === 2) c.globalAlpha = 0.35;
    if (a[5] === 3 || a[5] === 4) { c.shadowColor = a[5] === 3 ? '#ff1744' : '#80d8ff'; c.shadowBlur = 12; }
    const lunge = act === 'bite' ? Math.sin(Math.min(1, (u - 0.25) / 0.75) * Math.PI) * h * 0.14 * dir : 0;
    const rec = hurt.has(o.i) && !dead ? -dir * Math.sin((u - 0.5) * 2 * Math.PI) * h * 0.06 : 0;
    const drawn = drawZombie(c, o.e.sp, x + lunge + rec, y, h * 0.76, act, ap, dir);
    c.restore();
    if (art && !drawn) {
      const w = (h * art.width) / art.height;
      const T = Date.now() / 1000 + o.i;
      c.save();
      c.translate(x, y - (moving ? Math.abs(Math.sin(T * 7)) * h * 0.06 : 0));
      c.scale(dir, 1);
      if (dead) { c.globalAlpha = 0.38; c.rotate(-1.35); c.translate(0, h * 0.25); } else if (moving) c.rotate(Math.sin(T * 7) * 0.06);
      if (a[5] === 2) c.globalAlpha = 0.35;
      if (a[5] === 3 || a[5] === 4) { c.shadowColor = a[5] === 3 ? '#ff1744' : '#80d8ff'; c.shadowBlur = 12; }
      c.drawImage(art, -w / 2, -h * art.foot, w, h);
      c.restore();
    }
    if (!dead) mark.push({ x, y: y - h * 0.98, hp: mix(a[2], B[o.i][2], u), e: o.e, col });
  });
  // 名字與血條
  c.textAlign = 'center';
  mark.sort((a, b) => !!a.e.mine - !!b.e.mine).forEach((m) => {
    const w = follow ? 32 : v.mobile ? 18 : 28;
    c.fillStyle = '#000a'; c.fillRect(m.x - w / 2 - 1, m.y - 1, w + 2, 5);
    c.fillStyle = m.col; c.fillRect(m.x - w / 2, m.y, w * m.hp, 3);
    if (showName || m.e.mine) {
      c.font = `${m.e.mine ? 'bold ' : ''}${m.e.mine ? 12 : 10}px sans-serif`; c.lineWidth = 3; c.strokeStyle = '#000c'; c.fillStyle = m.e.mine ? '#ffca28' : '#eee';
      const tx = m.e.mine ? '你' : who(m.e); c.strokeText(tx, m.x, m.y - 4); c.fillText(tx, m.x, m.y - 4);
      if (m.e.mine) { c.fillStyle = '#ffca28'; c.beginPath(); c.moveTo(m.x - 7, m.y - 25); c.lineTo(m.x + 7, m.y - 25); c.lineTo(m.x, m.y - 16); c.fill(); }
    }
  });
  // 攻擊、傷害數字、絕招（顯示約 2 格）
  for (let k = Math.max(0, f - 1); k <= f1; k += 1) {
    const age = (tt - (k - 0.6)) / 1.4;
    if (age < 0 || age > 1) continue;
    const seen = {};
    (res.frames[k].ev || []).forEach((e) => {
      const i = e[1];
      const [x0, y0] = pos(i);
      const [x, y] = P(x0, y0);
      const al = Math.min(1, (1 - age) * 2);
      if (e[0] === 'hit') {
        const n = seen[i] = (seen[i] || 0) + 1;
        if (n > 2) return;
        c.save(); c.globalAlpha = al; c.strokeStyle = '#fff'; c.lineWidth = 2; c.lineCap = 'round';
        const g0 = Math.min(1, age * 4), q = h * 0.32;
        for (let j = -1; j <= 1; j += 1) { c.beginPath(); c.moveTo(x - q + j * 5, y - h * 0.3 + j * 5); c.lineTo(x - q + j * 5 + q * 2 * g0, y - h * 0.3 + j * 5 - q * 1.5 * g0); c.stroke(); }
        const mine = list[i].mine || list[e[2]]?.mine;
        if (mine || e[4] || follow || !v.mobile) {
          c.font = `bold ${e[4] ? 16 : mine ? 14 : 12}px sans-serif`; c.lineWidth = 3.5; c.strokeStyle = '#7f1d00'; c.fillStyle = list[i].mine ? '#ff8a80' : '#ffee58';
          const ty = y - h * 0.75 - age * 14 - n * 9; c.strokeText(`-${e[3]}`, x + 13, ty); c.fillText(`-${e[3]}`, x + 13, ty);
        }
        c.restore();
      } else if (e[0] === 'ult') {
        c.save(); c.globalAlpha = al; c.strokeStyle = '#ffca28'; c.lineWidth = 3; c.beginPath(); c.ellipse(x, y, h * (0.4 + age), h * (0.16 + age * 0.42), 0, 0, Math.PI * 2); c.stroke();
        c.font = `${Math.round(h * 0.5)}px sans-serif`; c.fillText(ultOf(list[i].sp).icon, x, y - h * (1.1 + age * 0.3)); c.restore();
      } else if (e[0] === 'ko') {
        c.save(); c.globalAlpha = al; c.font = `${Math.round(h * 0.55)}px sans-serif`; c.fillText('💀', x, y - h * (0.5 + age * 0.6)); c.restore();
      }
    });
  }
  if (follow) drawMini(c, W, H, list, A, zn, { x: camX, w: W / s });
}

/** 面向：正在攻擊或移動的方向 */
function dirOf(A, B, i, sc) {
  const f = Math.min(sc.res.frames.length - 1, Math.floor(sc.t / TICK_MS) + 1);
  const h = (sc.res.frames[f].ev || []).find((e) => e[0] === 'hit' && e[2] === i);
  if (h) { const d = A[h[1]][0] - A[i][0]; if (Math.abs(d) > 0.005) return Math.sign(d); }
  const d = B[i][0] - A[i][0];
  return Math.abs(d) > 0.006 ? Math.sign(d) : 0;
}

function drawCrate(c, x, y, s) {
  const k = s * 1.7;
  c.save(); c.translate(x, y);
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, 44 * k); gr.addColorStop(0, 'rgba(255,193,7,.55)'); gr.addColorStop(1, 'rgba(255,193,7,0)');
  c.fillStyle = gr; c.fillRect(-44 * k, -44 * k, 88 * k, 88 * k);
  c.scale(k, k); c.lineWidth = 2.6; c.strokeStyle = '#14100c'; c.lineJoin = 'round';
  const poly = (p, fl, st = true) => { c.beginPath(); p.forEach(([a, b], i) => (i ? c.lineTo(a, b) : c.moveTo(a, b))); c.closePath(); c.fillStyle = fl; c.fill(); if (st) c.stroke(); };
  poly([[-17, -14], [0, -5], [0, 11], [-17, 2]], '#5f7a35'); poly([[17, -14], [0, -5], [0, 11], [17, 2]], '#48602a'); poly([[-17, -14], [0, -23], [17, -14], [0, -5]], '#93b356');
  c.strokeStyle = '#ffb300'; c.lineWidth = 3; c.beginPath(); c.moveTo(-9, -18.5); c.lineTo(8, -9.5); c.lineTo(8, 6.5); c.moveTo(9, -18.5); c.lineTo(-8, -9.5); c.lineTo(-8, 6.5); c.stroke();
  c.restore();
}

function drawMini(c, W, H, list, A, z, view) {
  const w = 112, h = 62, x0 = W - w - 7, y0 = H - h - 7, r = 49, k = BG.ry / BG.rx;
  c.save(); c.translate(x0, y0);
  c.fillStyle = 'rgba(13,11,10,.92)'; c.strokeStyle = '#c9a46a'; c.lineWidth = 1.5; c.beginPath(); c.rect(0, 0, w, h); c.fill(); c.stroke();
  const e = (x, y, q, fl, st) => { c.beginPath(); c.ellipse(w / 2 + x * r, h / 2 + y * r * k, q * r, q * r * k, 0, 0, Math.PI * 2); c.fillStyle = fl; c.fill(); if (st) { c.strokeStyle = st; c.lineWidth = 1.2; c.stroke(); } };
  e(0, 0, 1, z[2] < 0.995 ? '#4d2270' : '#6d6155', '#c9a46a');
  if (z[2] < 0.995) e(z[0], z[1], z[2], '#6d6155', '#f0a8ff');
  list.forEach((o, i) => { if (A[i][5] === 1) return; c.beginPath(); c.arc(w / 2 + A[i][0] * r, h / 2 + A[i][1] * r * k, o.mine ? 3.2 : 1.9, 0, Math.PI * 2); c.fillStyle = o.mine ? '#ffca28' : '#ef5350'; c.fill(); });
  const a = Math.max(2, w / 2 + ((view.x - view.w / 2 - BG.cx) / BG.rx) * r), b = Math.min(w - 2, w / 2 + ((view.x + view.w / 2 - BG.cx) / BG.rx) * r);
  c.strokeStyle = '#fff'; c.lineWidth = 1.4; c.strokeRect(a, 3, b - a, h - 6);
  c.restore();
}

// ---------- 操作 ----------

function onAction(v, action, d) {
  const { ui, A } = v;
  const now = Date.now();
  const done = (r) => { ui.result(r); if (r.ok) ui.game.changed?.(); };
  if (action === 'zaZ') v.z = d.id;
  else if (action === 'zaTac') v.tac = Number(d.i) || 0;
  else if (action === 'zaSpot') v.spot = Number(d.i) || 0;
  else if (action === 'zaSign') done(A.signup(v.z, { tac: v.tac, spot: v.spot }));
  else if (action === 'zaCancel') done(A.cancel());
  else if (action === 'zaG') { v.g = Number(d.g) || 0; v.dx = 0; v.face = {}; }
  else if (action === 'zaView') { v.follow = !v.follow; v.dx = 0; }
  else if (action === 'zaReplay') { v.replayAt = now; v.face = {}; }
  else if (action === 'zaStop') v.replayAt = 0;
  else if (action === 'zaSpeed') { const t = (now - v.replayAt) * v.speed; v.speed = v.speed >= 8 ? 1 : v.speed * 2; v.replayAt = now - t / v.speed; }
  else if (action === 'zaOrd' || action === 'zaKeep') {
    const p = A.nextOrder(now);
    const cur = A.myOrders(Z.day(now));
    if (p < 0 || !cur) { ui.result({ ok: false, reason: '現在不能下令' }); return; }
    const keep = cur[p] >= 4;
    const r = action === 'zaOrd' ? A.order(d.o, keep, now) : A.order(ZORDER_KEYS[cur[p] % 4], !keep, now);
    if (!r.ok) ui.result(r);
  }
  refresh(v);
}

/** 殭屍圈養欄標題右側的入口 */
export function arenaEntry(g, now = Date.now()) {
  const A = g.zarena;
  if (!A) return '';
  const ph = A.phase(now);
  const st = ph === 'live' ? '混戰中' : A.sig(now) ? '已報名' : ph === 'signup' ? '報名中' : ph === 'bet' ? '下注中' : ph === 'wait' ? '即將開打' : '看結果';
  return `<button class="za-entry ${ph === 'live' || ph === 'wait' ? 'hot' : ''}" data-action="zpArena">🏟️ 大競技場<small>${st}</small></button>`;
}
