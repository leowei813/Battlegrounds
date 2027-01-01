import {
  PDEF, PDEF_FACS, PDEF_FAC_KEYS, PDEF_FAC_UP, PDEF_BRANCH, PDEF_COMBOS, PDEF_WALL, PDEF_BASE, PDEF_BASE_KEYS, PDEF_RADAR,
  PDEF_ZT, PDEF_BOSS, PDEF_TRAITS, PDEF_CARDS, PDEF_CARD_KEYS, PDEF_CARD, PDEF_TRIGGERS, PDEF_REWARD, PDEF_LVM, facHpMax, PDEF_POINTS,
} from '../config/posDefense.js';
import { SUPPLIES } from '../config/supplies.js';
import { RESOURCES } from '../config/constants.js';
import { PosDefSystem, pointsOf } from '../systems/PosDefSystem.js';
import { COLS, ROWS, Y0, YW, LANE_NAMES, cellOf } from '../systems/posDefSim.js';
import { fieldScene, facIcon, baseIcon, PD_BG } from '../map/defenseArt.js';
import { zombieArtCanvas, drawZombie, walkMs } from './zombieArt.js';
import { REST, TURRET_RANGE, isTurret, turretKey, angleTo, turnTo, pickTarget, muzzleAt, drawTurret, drawGunfire, drawFlame, drawSpot, drawBeam } from './turretArt.js';
import { wavePlan, facHpAt, wallAt, eventAt, bindSlots, battleSlots, zombieHp, placeAt, siegeY, SIEGE_END, REPLAY_CAP, replayCap } from './posDefReplay.js';
import { helpQ } from './components.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { amountOf } from '../systems/costUtils.js';

const RAR = { 1: '普通', 2: '稀有', 3: '史詩' };
const LANE_KEYS = ['L', 'M', 'R'];
const ZART = { walker: 'walker', runner: 'berserker', armored: 'armored', climber: 'climber' };
const fmt = (n) => Math.round(n).toLocaleString();
const mobileNow = () => window.innerWidth < 700;
const pdHelp = (k, html) => helpQ(html, `pd-${k}`);
const nm = (k) => { const x = SUPPLIES[k] || RESOURCES[k]; return x ? `${x.icon}${x.name}` : k; };

/** 圖片快取（Image 物件，給畫布用） */
const IMG = new Map();
function img(key, make) {
  if (!IMG.has(key)) { const im = new Image(); im.src = make(); IMG.set(key, im); }
  return IMG.get(key);
}
const facImg = (t, lv) => { const k = `f${t}${Math.min(3, lv)}`; if (!IMG.has(k)) { const r = facIcon(t, Math.min(3, lv)); const im = new Image(); im.src = r.src; im.ar = r.h / r.w; IMG.set(k, im); } return IMG.get(k); };
/** 每張設施圖的底座：[中心 x, 中心 y, 底座寬]（佔圖片寬、高、寬的比例），第 4 個是底座佔格子的比例 */
const FAC_BASE = {
  spike1: [0.5, 0.6, 0.98], spike2: [0.5, 0.6, 0.98], spike3: [0.5, 0.56, 0.98],
  mine1: [0.5, 0.55, 0.98], mine2: [0.5, 0.56, 0.98], mine3: [0.5, 0.5, 0.98],
  fence1: [0.5, 0.71, 0.98], fence2: [0.47, 0.68, 0.9], fence3: [0.48, 0.7, 0.97],
};
/** 殭屍手繪圖（畫布，載入中為 null）；draw 以腳底為基準、等比縮放、面向左 */
const zImg = (sp) => zombieArtCanvas(sp, '#e53935');
function drawZ(ctx, sp, a, q, hh, act = 'idle', p = 0) {
  ctx.save(); ctx.fillStyle = 'rgba(229,57,53,.42)'; ctx.beginPath(); ctx.ellipse(a, q, hh * 0.24, hh * 0.08, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  if (drawZombie(ctx, sp, a, q, hh * 0.73, act, p, -1)) return;
  const im = zImg(sp); if (!im) return;
  const w = hh * im.width / im.height;
  ctx.save(); ctx.translate(a, 0); ctx.scale(-1, 1); ctx.translate(-a, 0);
  ctx.drawImage(im, a - w / 2, q - hh * im.foot, w, hh);
  ctx.restore();
}

// ---------- 地圖左上角入口 ----------

export function pdHudHtml(g, now = Date.now()) {
  if (!g.pdef || !g.shared) return '';
  const st = g.pdef.state;
  const ph = g.pdef.phase(now);
  const day = PosDefSystem.cycle(now);
  const t = PosDefSystem.times(day);
  const right = ph === 'live' ? '<b class="pd-live">● 直播中</b>' : `⏱ ${formatDuration(t.battle - now)}`;
  const flags = g.pdef.flags(st).length;
  return `<button class="pd-hud ${ph === 'live' ? 'on' : ''}" data-action="pdOpen"><span>🏰 陣地防線</span>${st.streak ? `<span class="pd-st">🔥${st.streak}</span>` : ''}${flags ? `<span class="pd-fl">🚩${flags}</span>` : ''}<span class="push">${right}</span></button>`;
}

// ---------- 主視窗 ----------

export function openPosDef(ui, tab = '') {
  const g = ui.game;
  const now = Date.now();
  const v = {
    tab: tab || (g.pdef.phase(now) === 'live' ? 'live' : 'build'),
    sel: null, fac: 'mg', card: null, trig: 'w4', lane: 'M', amt: null, amtFor: '', asAmt: null, wave: 3,
    z: 1, tx: 0, ty: 0, replayAt: 0, mobile: mobileNow(), sig: '',
  };
  const m = ui.modal.open({ title: '🏰 陣地防線', body: '<div class="pd-root"></div>', wide: true, onAction: (a, d, h, el) => onAction(ui, v, a, d, el), onClose: () => stop(v) });
  m.el.querySelector('.modal')?.classList.add('pd-modal');
  v.m = m;
  v.root = m.body.querySelector('.pd-root');
  v.root.addEventListener('change', (e) => { const k = e.target?.dataset?.pd; if (k) v[k] = e.target.value; });
  // 滑桿：拖曳時只更新數字、材料與按鈕，放開後才重繪
  const slide = (e, done) => {
    const r = e.target;
    const kind = r?.dataset?.pdr;
    if (!kind) return;
    const n = Number(r.value) || 0;
    if (kind === 'as') v.asAmt = n; else { v.amt = n; v.amtFor = r.dataset.t; }
    v.drag = !done;
    if (done) { v.sig = ''; refresh(ui, v); return; }
    r.style.setProperty('--p', `${(n / (Number(r.max) || 1)) * 100}%`);
    r.nextElementSibling.textContent = fmt(n);
    r.closest('.pd-card').querySelector('.pd-dyn').innerHTML = kind === 'as' ? assistDyn(ui, n) : donDyn(ui, v, r.dataset.t);
  };
  v.root.addEventListener('input', (e) => slide(e, false));
  v.root.addEventListener('change', (e) => slide(e, true));
  layout(ui, v);
  v.timer = setInterval(() => { if (!document.body.contains(v.root)) { stop(v); return; } tick(ui, v); }, 1000);
  const onChange = () => refresh(ui, v);
  g.bus?.on?.('pdef:changed', onChange);
  v.off = () => g.bus?.off?.('pdef:changed', onChange);
  return m;
}

function stop(v) {
  clearInterval(v.timer);
  cancelAnimationFrame(v.raf);
  v.off?.();
  v.stopped = true;
}

function showBoard(v) {
  return !(v.mobile && (v.tab === 'base' || v.tab === 'tac'));
}

/** 整個版面（切換分頁或手機／網頁時重建；戰場畫布保留） */
function layout(ui, v) {
  const g = ui.game;
  v.mobile = mobileNow();
  v.winW = window.innerWidth;
  const flags = g.pdef.flags().length;
  const tabs = [['build', '🛠️ 建造'], ['base', '🏕️ 基地'], ['tac', '🃏 戰術卡'], ['live', '📺 觀戰']]
    .map(([k, n]) => `<button class="pd-tab ${k === v.tab ? 'on' : ''}" data-action="pdTab" data-tab="${k}">${n}${k === 'build' && flags ? `<span class="dot">${flags}</span>` : ''}</button>`).join('');
  v.root.innerHTML = `<div class="pd-top"><div class="pd-tabs">${tabs}</div><div class="pd-hdr"></div></div><div class="pd-lay ${v.mobile ? 'mob' : ''}">${showBoard(v) ? '<div class="pd-left"></div>' : ''}<div class="pd-side"></div></div>`;
  v.sig = '';
  if (showBoard(v)) mountBoard(ui, v); else { cancelAnimationFrame(v.raf); v.board = null; }
  refresh(ui, v);
}

function tick(ui, v) {
  if (v.mobile !== mobileNow() || v.winW !== window.innerWidth) { layout(ui, v); return; }
  header(ui, v);
  refresh(ui, v);
}

/** 只有資料改變時才重繪側欄 */
function refresh(ui, v) {
  if (v.stopped || v.drag) return;
  const g = ui.game;
  const now = Date.now();
  header(ui, v);
  const st = g.pdef.state;
  const sig = JSON.stringify([v.tab, v.sel, v.fac, v.card, v.trig, v.lane, v.amt, v.amtFor, v.asAmt, v.wave, v.replayAt ? 1 : 0, g.pdef.phase(now), st, g.pdef.st.hand, g.pdef.st.today, g.pdef.st.free, Math.floor(now / 30000), g.state.player?.tokens, v.tab === 'tac' || v.tab === 'live' ? g.pdef.contrib(PosDefSystem.cycle(now)) : 0, v.tab === 'live' ? liveSig(g, v, now) : 0]);
  if (sig === v.sig) { refreshMats(ui, v); return; }
  v.sig = sig;
  const side = v.root.querySelector('.pd-side');
  if (!side) return;
  const html = v.tab === 'base' ? baseTab(ui, v) : v.tab === 'tac' ? tacTab(ui, v) : v.tab === 'live' ? liveTab(ui, v) : buildTab(ui, v);
  const top = v.m.body.scrollTop;
  side.innerHTML = html;
  v.m.body.scrollTop = top;
  v.board && (v.board.dirty = true);
}

function header(ui, v) {
  const g = ui.game;
  const now = Date.now();
  const el = v.root.querySelector('.pd-hdr');
  if (!el) return;
  const st = g.pdef.state;
  const intel = g.pdef.intel(now);
  const ph = g.pdef.phase(now);
  const t = PosDefSystem.times(PosDefSystem.cycle(now));
  const tm = ph === 'live' ? '<span class="chip hot">● 直播中</span>' : `<span class="chip">⏱ ${formatDuration(t.battle - now)} 後開戰</span>`;
  el.innerHTML = `<span class="chip">🪖 舊橋軍事基地</span><span class="chip ok">🔥 ${st.streak} 連勝</span><span class="chip hot">🧟 今晚 5 波・約 ${fmt(Math.round(intel.total / 50) * 50)} 隻</span>${tm}${pdHelp('main', '全服玩家一起在舊橋軍事基地建造防禦設施，每晚 20:00 屍潮從右上方湧向左下的防線。<br>・每人每天可以建造 1 座設施，捐獻材料可以升級設施、防線與基地建築<br>・相鄰的設施會觸發組合技<br>・守住越多晚連勝越高，屍潮越強、獎勵也越多<br>・戰鬥結束後依貢獻名次發放防線補給箱、戰術卡與兌換幣<br>・每月 1 日重置：每列保留等級最高的 1 座（降為 Lv1），防線與基地建築降 2 級，連勝歸零；當天已建造的退回材料')}`;
}

// ---------- 戰場畫布 ----------

/** v19.18：AI 夜晚場景底圖。背景圖只等比例縮放不變形；改由三組對應點（遊戲座標 → 圖上像素）
 *  算出投影，讓格子、設施與殭屍順著圖上的透視角度擺放 */
const BG_PTS = [[[-15, 19], [262, 392]], [[15, 19], [548, 612]], [[-15, -48], [640, 236]]];
/** 畫布解析度：螢幕倍率 × 2，放大到 200% 仍清楚（上限 4 倍） */
const CV_R = Math.min(4, (typeof window !== 'undefined' && window.devicePixelRatio || 1) * 2);
/** 建造區的列距在畫面上比欄距窄一半，格子會變成扁長條：只在畫面上把建造區拉開，讓格子成正方形（不影響戰鬥計算） */
const ROW_K = 1.975;
/** 格子半邊長（一格寬 4）：四周留 1/4 格的間距 */
const CELL_H = 1.5;
function viewY(y) {
  if (y >= 19 || y <= Y0) return y;
  if (y > 16) return 17.95 + (y - 16) * 0.35;
  if (y >= -8) return 14 + (y - 14) * ROW_K;
  const top = 14 - 22 * ROW_K;
  return Y0 + ((y - Y0) / (-8 - Y0)) * (top - Y0);
}
function artScene(px) {
  const base = fieldScene(px);
  const k = px / PD_BG.w;
  const [[x1, y1], [x2, y2], [x3, y3]] = BG_PTS.map((p) => p[0]);
  const det = x1 * (y2 - y3) - y1 * (x2 - x3) + (x2 * y3 - x3 * y2);
  const solve = (r1, r2, r3) => [
    (r1 * (y2 - y3) - y1 * (r2 - r3) + (r2 * y3 - r3 * y2)) / det,
    (x1 * (r2 - r3) - r1 * (x2 - x3) + (x2 * r3 - x3 * r2)) / det,
    (x1 * (y2 * r3 - y3 * r2) - y1 * (x2 * r3 - x3 * r2) + r1 * (x2 * y3 - x3 * y2)) / det,
  ];
  const [a, c, e] = solve(...BG_PTS.map((p) => p[1][0]));
  const [b, d, f] = solve(...BG_PTS.map((p) => p[1][1]));
  // 高度（z）沿用原本場景「高度 / 一格寬」的比例，換算到新圖的一格寬
  const bx = Math.hypot(...[0, 1].map((i) => base.proj(1, 0)[i] - base.proj(0, 0)[i]));
  const bz = Math.abs(base.proj(0, 0, 1)[1] - base.proj(0, 0, 0)[1]);
  const zk = (bz / bx) * Math.hypot(a, b) * k;
  return { src: PD_BG.src, w: px, h: Math.round(px * PD_BG.h / PD_BG.w), proj: (x, y0, z = 0) => { const y = viewY(y0); return [k * (a * x + c * y + e), k * (b * x + d * y + f) - z * zk]; } };
}
const bgHtml = (sc) => `<div class="pd-bg" style="width:${sc.w}px;height:${sc.h}px"><img src="${PD_BG.src}" style="width:${sc.w}px;height:${sc.h}px" alt="" draggable="false"></div>`;

function mountBoard(ui, v) {
  const left = v.root.querySelector('.pd-left');
  // 網頁版：扣掉側欄與上方列後盡量放大；手機版：左右貼齊、加高（觀戰更高）
  const ar = PD_BG.h / PD_BG.w;
  const room = v.root.clientWidth - 24 - 12 - 380;
  const px = v.mobile ? Math.min(700, v.root.clientWidth) : Math.round(Math.max(560, Math.min(room, (window.innerHeight - 170) / ar)));
  const sc = artScene(px);
  const VW = sc.w;
  const cr = Math.min(CV_R, 2600 / sc.w); // 畫布太大時降低倍率，避免拖慢
  const VH = v.mobile ? Math.round(Math.max(sc.h, window.innerHeight * (v.tab === 'live' ? 0.5 : 0.36))) : sc.h;
  v.root.style.setProperty('--pd-h', `${VH}px`);
  left.innerHTML = `<div class="pd-vp" style="width:${VW}px;height:${VH}px"><div class="pd-zm"><div class="pd-stage" style="width:${sc.w}px;height:${sc.h}px">${bgHtml(sc)}<canvas width="${Math.round(sc.w * cr)}" height="${Math.round(sc.h * cr)}" style="width:${sc.w}px;height:${sc.h}px"></canvas><div class="pd-tags"></div></div></div>
  <div class="pd-mini"><div class="pd-mini-in" style="width:${sc.w}px;height:${sc.h}px;transform:scale(${(86 / sc.w).toFixed(4)},${(58 / sc.h).toFixed(4)})">${bgHtml(sc)}</div><i></i></div><div class="pd-zlv"></div><div class="pd-zctl"><button data-action="pdZoom" data-d="1">＋</button><button data-action="pdZoom" data-d="-1">－</button><button data-action="pdZoom" data-d="0">⟲</button></div><div class="pd-pop" hidden></div><div class="pd-banners"></div></div>`;
  const vp = left.querySelector('.pd-vp');
  const cv = left.querySelector('canvas');
  v.board = { sc, VW, VH, vp, cv, ctx: cv.getContext('2d'), zm: left.querySelector('.pd-zm'), mini: left.querySelector('.pd-mini i'), miniBox: left.querySelector('.pd-mini'), zlv: left.querySelector('.pd-zlv'), pop: left.querySelector('.pd-pop'), banners: left.querySelector('.pd-banners'), cache: null };
  v.board.ctx.scale(cr, cr);
  // 建造時預設放大到可建造的區域；觀戰時看整片戰場
  if (v.tab === 'live') { v.z = 1.45; const [lx, ly] = sc.proj(0, 2); v.tx = VW / 2 - lx * v.z; v.ty = VH * 0.5 - ly * v.z; } else if (!v.zoomed) {
    const [gx, gy] = sc.proj(0, 6, 0);
    v.z = v.mobile ? 2 : 1.6; v.tx = VW / 2 - gx * v.z; v.ty = VH * 0.55 - gy * v.z;
  }
  applyZoom(v);
  bindGestures(ui, v);
  const loop = (t) => { if (v.stopped || !document.body.contains(cv)) return; draw(ui, v, t); v.raf = requestAnimationFrame(loop); };
  cancelAnimationFrame(v.raf);
  v.raf = requestAnimationFrame(loop);
}

function clampView(v) {
  const b = v.board;
  v.z = Math.max(b.VH / b.sc.h, 1, Math.min(3, v.z));
  v.tx = Math.min(0, Math.max(b.VW - b.sc.w * v.z, v.tx));
  v.ty = Math.min(0, Math.max(b.VH - b.sc.h * v.z, v.ty));
}

function applyZoom(v) {
  const b = v.board;
  if (!b) return;
  clampView(v);
  b.zm.style.transform = `translate(${v.tx}px,${v.ty}px) scale(${v.z})`;
  b.zlv.textContent = `🔍 ${Math.round(v.z * 100)}%`;
  b.miniBox.hidden = v.z <= 1.01;
  Object.assign(b.mini.style, { left: `${(-v.tx / v.z / b.sc.w) * 100}%`, top: `${(-v.ty / v.z / b.sc.h) * 100}%`, width: `${(b.VW / v.z / b.sc.w) * 100}%`, height: `${(b.VH / v.z / b.sc.h) * 100}%` });
  b.pop.hidden = true;
}

function zoomAt(v, k, cx, cy) {
  v.zoomed = true;
  const z0 = v.z;
  const z1 = Math.max(1, Math.min(3, z0 * k));
  v.tx = cx - ((cx - v.tx) / z0) * z1;
  v.ty = cy - ((cy - v.ty) / z0) * z1;
  v.z = z1;
  applyZoom(v);
}

function bindGestures(ui, v) {
  const b = v.board;
  const vp = b.vp;
  const pts = new Map();
  let start = null;
  let moved = 0;
  let lastTap = 0;
  const local = (e) => { const r = vp.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  vp.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = local(e); zoomAt(v, e.deltaY < 0 ? 1.15 : 1 / 1.15, x, y); }, { passive: false });
  vp.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.pd-zctl,.pd-pop')) return;
    vp.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, local(e));
    moved = 0;
    start = { tx: v.tx, ty: v.ty, z: v.z, p: [...pts.values()].map((p) => [...p]) };
  });
  vp.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, local(e));
    const p = [...pts.values()];
    if (p.length >= 2 && start.p.length >= 2) {
      const d0 = Math.hypot(start.p[0][0] - start.p[1][0], start.p[0][1] - start.p[1][1]) || 1;
      const d1 = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
      const cx = (p[0][0] + p[1][0]) / 2; const cy = (p[0][1] + p[1][1]) / 2;
      const z1 = Math.max(1, Math.min(3, start.z * (d1 / d0)));
      const c0x = (start.p[0][0] + start.p[1][0]) / 2; const c0y = (start.p[0][1] + start.p[1][1]) / 2;
      v.tx = cx - ((c0x - start.tx) / start.z) * z1;
      v.ty = cy - ((c0y - start.ty) / start.z) * z1;
      v.z = z1;
      moved = 99;
    } else {
      const dx = p[0][0] - start.p[0][0]; const dy = p[0][1] - start.p[0][1];
      moved = Math.max(moved, Math.hypot(dx, dy));
      v.tx = start.tx + dx; v.ty = start.ty + dy;
      v.zoomed = true;
    }
    applyZoom(v);
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (pts.size) { start = { tx: v.tx, ty: v.ty, z: v.z, p: [...pts.values()].map((q) => [...q]) }; return; }
    start = null;
    if (moved > 6) return;
    const now = Date.now();
    if (now - lastTap < 300) { lastTap = 0; zoomAt(v, v.z >= 2.4 ? 1 / v.z : 1.6, p[0], p[1]); return; }
    lastTap = now;
    clickCell(ui, v, (p[0] - v.tx) / v.z, (p[1] - v.ty) / v.z);
  };
  vp.addEventListener('pointerup', up);
  vp.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); start = null; });
}

/** 點戰場：找最近的格子 */
function clickCell(ui, v, x, y) {
  const b = v.board;
  let best = null;
  let bd = 1e9;
  COLS.forEach((cx, c) => ROWS.forEach((cy, r) => {
    const [a, q] = b.sc.proj(cx, cy, 1);
    const d = Math.hypot(a - x, q - y);
    if (d < bd) { bd = d; best = `${c},${r}`; }
  }));
  const lim = (b.sc.w / 700) * 34;
  if (!best || bd > lim) { v.sel = null; b.pop.hidden = true; refresh(ui, v); return; }
  v.sel = best;
  if (v.tab !== 'build') { v.tab = 'build'; layout(ui, v); }
  showPop(ui, v);
  refresh(ui, v);
}

function showPop(ui, v) {
  const b = v.board;
  const g = ui.game;
  const st = g.pdef.state;
  const s = st.slots[v.sel];
  const [c, r] = cellOf(v.sel);
  const [a, q] = b.sc.proj(COLS[c], ROWS[r], 3);
  const open = g.pdef.openRows(st).includes(r);
  let html;
  if (s) {
    const need = PosDefSystem.needOf(v.sel, st);
    html = `<b>${PDEF_FACS[s.t].icon} ${branchName(s) || PDEF_FACS[s.t].name} Lv${s.lv}</b><div class="mu">第 ${r + 1} 排・第 ${c + 1} 格${need ? `・升級 ${Math.round(((s.pts || 0) / need) * 100)}%` : '・已滿級'}</div>${s.dmg ? '<div class="bad">⚠️ 受損（效果減半）</div>' : ''}
      <div class="btns">${s.dmg ? `<button class="btn sm r" data-action="pdRepair" data-k="${v.sel}">🔧 修復</button>` : need ? `<button class="btn sm p" data-action="pdDonate" data-t="${v.sel}" data-n="${Math.min(g.pdef.maxDonation(), PosDefSystem.nextNeed(v.sel, st))}">⬆ 升級 ${fmt(Math.min(g.pdef.maxDonation(), PosDefSystem.nextNeed(v.sel, st)))}</button>` : ''}${s.fl ? '' : `<button class="btn sm" data-action="pdFlag" data-k="${v.sel}">🚩 求援</button>`}<button class="btn sm" data-action="pdPopClose">✕</button></div>`;
  } else {
    html = `<b>空地</b><div class="mu">第 ${r + 1} 排・第 ${c + 1} 格</div>${open ? '<div>在右側選擇要建造的設施</div>' : `<div class="bad">🔒 升級防線後開放</div>`}<div class="btns"><button class="btn sm" data-action="pdPopClose">✕</button></div>`;
  }
  b.pop.innerHTML = html;
  b.pop.hidden = false;
  const x = v.tx + a * v.z;
  const y = v.ty + q * v.z;
  b.pop.style.left = `${Math.min(b.VW - 196, Math.max(6, x - 95))}px`;
  b.pop.style.top = `${Math.max(6, y - 130)}px`;
}

function branchName(s) {
  if (!s.br) return '';
  return (PDEF_BRANCH[s.t] || []).find((x) => x.id === s.br)?.name || '';
}

/** 組合技連線（相鄰設施） */
function combosOf(slots) {
  const out = [];
  Object.entries(slots).forEach(([k, s]) => {
    const [c, r] = cellOf(k);
    [[1, 0], [0, 1]].forEach(([dc, dr]) => {
      const k2 = `${c + dc},${r + dr}`;
      const s2 = slots[k2];
      if (!s2) return;
      const cb = PDEF_COMBOS.find((x) => (x.a === s.t && x.b === s2.t) || (x.b === s.t && x.a === s2.t));
      if (cb) out.push([k, k2, cb]);
    });
  });
  return out;
}

function live(g, v, now = Date.now()) {
  const ph = g.pdef.phase(now);
  const d = Math.floor((now + 8 * 3600000) / 86400000);
  if (ph === 'live') return { rep: g.pdef.report(d), t0: PosDefSystem.times(d).battle, day: d };
  if (v.replayAt) {
    if (now - v.replayAt > PDEF.replayMs) { v.replayAt = 0; return null; }
    const day = g.pdef.state.day;
    return { rep: g.pdef.report(day), t0: v.replayAt, day };
  }
  return null;
}

function liveSig(g, v, now) {
  const L = live(g, v, now);
  if (!L?.rep) return [L ? 'wait' : 'none', g.pdef.state.day];
  const p = Math.min(1, (now - L.t0) / PDEF.replayMs);
  return [Math.floor(p * 40)];
}

/** 重播進度：第幾波、波內進度 */
function progress(L, now) {
  const p = Math.max(0, Math.min(0.9999, (now - L.t0) / PDEF.replayMs));
  const n = L.rep.waves.length || 1;
  const w = Math.min(n - 1, Math.floor(p * 5));
  const f = p * 5 - w;
  return { p, w, f, over: w >= n - 1 && f > 0.98 && !L.rep.held, done: (now - L.t0) >= PDEF.replayMs };
}

/** 目前重播畫的殭屍數量上限（依設定） */
let capNow = REPLAY_CAP.full;

function draw(ui, v, t) {
  const g = ui.game;
  const b = v.board;
  const { sc, ctx } = b;
  const now = Date.now();
  let st = g.pdef.state;
  const mob = v.mobile;
  const k = sc.w / 700;
  ctx.clearRect(0, 0, sc.w, sc.h);
  // 屍潮來源的紅光
  const [ex, ey] = sc.proj(0, -50, 0);
  const rg = ctx.createRadialGradient(ex, ey, 0, ex, ey, sc.w * 0.25);
  rg.addColorStop(0, `rgba(229,57,53,${0.35 + 0.1 * Math.sin(t / 400)})`);
  rg.addColorStop(1, 'rgba(229,57,53,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, sc.w, sc.h);
  const L = v.tab === 'live' ? live(g, v, now) : null;
  const pr = L?.rep ? progress(L, now) : null;
  if (pr) {
    // 觀戰與重播：畫開戰當下的陣地
    st = { ...st, slots: battleSlots(L.rep, st.slots), wall: { ...st.wall, lv: L.rep.wallLv || st.wall.lv } };
    bindSlots(L.rep, st.slots);
  }
  const open = g.pdef.openRows(st);
  const noBuild = g.pdef.today(now).built >= PDEF.buildPerDay || v.tab === 'live';
  // 格子
  const diamond = (x, y, h, stroke, fill, dash) => {
    const p = [sc.proj(x - h, y - h), sc.proj(x + h, y - h), sc.proj(x + h, y + h), sc.proj(x - h, y + h)];
    ctx.beginPath(); p.forEach(([a, q], i) => (i ? ctx.lineTo(a, q) : ctx.moveTo(a, q))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.setLineDash(dash || []); ctx.strokeStyle = stroke; ctx.stroke(); ctx.setLineDash([]); }
  };
  ctx.lineWidth = 1;
  COLS.forEach((x, c) => ROWS.forEach((y, r) => {
    const key = `${c},${r}`;
    if (key === v.sel && v.tab !== 'live') { ctx.save(); ctx.lineWidth = 2.2; ctx.shadowColor = '#ffab00'; ctx.shadowBlur = 8 + 5 * Math.sin(t / 250); ctx.lineDashOffset = -t / 60; diamond(x, y, CELL_H + 0.1, '#ffb300', '#ffca2840', [4, 3]); ctx.restore(); return; }
    if (L) return;
    if (!open.includes(r)) { diamond(x, y, CELL_H, '#ffffff1c', '#0000001f'); return; }
    if (st.slots[key]) { diamond(x, y, CELL_H, '#ffffff40', '#00000038'); return; }
    // 觀戰中、或今天的建造次數用完：只留淡淡的格線，不亮起
    if (noBuild) { diamond(x, y, CELL_H, '#ffffff38', '#00000029'); return; }
    // v19.20：可建造的空格（亮綠虛線、淡綠底、中間＋，緩慢呼吸）
    const br = 0.55 + 0.25 * Math.sin(t / 600 + c * 0.7 + r);
    ctx.save(); ctx.lineWidth = 1.6; ctx.shadowColor = '#69f0ae'; ctx.shadowBlur = 6;
    diamond(x, y, CELL_H, `rgba(185,246,202,${br})`, `rgba(105,240,174,${0.1 + br * 0.12})`, [5, 3]);
    ctx.restore();
    const [px2, py2] = sc.proj(x, y); const pl = 3.2 * k + 1.5;
    ctx.save(); ctx.strokeStyle = `rgba(232,255,240,${0.35 + br * 0.5})`; ctx.lineWidth = 1.6 * k + 0.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(px2 - pl, py2); ctx.lineTo(px2 + pl, py2); ctx.moveTo(px2, py2 - pl * 0.6); ctx.lineTo(px2, py2 + pl * 0.6); ctx.stroke(); ctx.restore();
  }));
  // 組合技連線
  const cbs = combosOf(st.slots);
  if (!L) cbs.forEach(([a, c2]) => { const [x1, y1] = cellOf(a); const [x2, y2] = cellOf(c2); const [p, q] = sc.proj(COLS[x1], ROWS[y1], 1); const [u, w] = sc.proj(COLS[x2], ROWS[y2], 1); ctx.save(); ctx.strokeStyle = '#4dd0e1'; ctx.lineWidth = 3 * k + 0.6; ctx.shadowColor = '#00e5ff'; ctx.shadowBlur = 10; ctx.setLineDash([6, 4]); ctx.lineDashOffset = -t / 50; ctx.beginPath(); ctx.moveTo(p, q); ctx.lineTo(u, w); ctx.stroke(); ctx.restore(); });
  // 雷達 Lv3：進攻列紅色箭頭
  const intel = g.pdef.intel(now);
  if (v.tab === 'build' && intel.radar >= 3) {
    const [l0, l1] = intel.waves[v.wave].lanes;
    for (let c = l0; c <= l1; c += 1) {
      const x = COLS[c];
      for (let j = 0; j < 4; j += 1) {
        const y = -40 + j * 7 + ((t / 40) % 7);
        const [a1, b1] = sc.proj(x - 1.4, y - 1.5); const [a2, b2] = sc.proj(x, y + 1.5); const [a3, b3] = sc.proj(x + 1.4, y - 1.5);
        ctx.strokeStyle = `rgba(229,57,53,${0.25 + j * 0.18})`; ctx.lineWidth = mob ? 2.5 : 4 * k + 0.5; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a1, b1); ctx.lineTo(a2, b2); ctx.lineTo(a3, b3); ctx.stroke();
      }
    }
    const [la, lb] = sc.proj(COLS[Math.round((l0 + l1) / 2)], -16, 1);
    const tx2 = `第 ${v.wave + 1} 波・${intel.waves[v.wave].name}`;
    ctx.font = `800 ${mob ? 9 : 12}px sans-serif`;
    const w2 = ctx.measureText(tx2).width + 12;
    ctx.fillStyle = '#b71c1cee'; ctx.beginPath(); ctx.roundRect(la - w2 / 2, lb - 10, w2, mob ? 14 : 18, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(tx2, la, lb + (mob ? 1 : 3));
  }
  const items = [];
  const badges = [];
  // 砲塔瞄準狀態（角度、後座力、目標）；foes 為目前場上的殭屍
  const foes = [];
  v.aim = v.aim || {};
  const adt = Math.min(0.1, Math.max(0, (t - (v.aimT || t)) / 1000));
  v.aimT = t;
  const slotGeo = (x, y) => { const [lx, ly] = sc.proj(x - CELL_H, y + CELL_H); const [rx, ry] = sc.proj(x + CELL_H, y - CELL_H); return { tilt: (ry - ly) / (rx - lx), S: (rx - lx) * 0.49 }; };
  const smashed = new Set(pr ? L.rep.smashed || [] : []);
  const cap = replayCap(g, mob);
  capNow = cap;
  const hpNow = (key) => (pr ? facHpAt(L.rep, key, pr.w, pr.f, cap) : null);
  const down = (key) => { const h = hpNow(key); return h === null ? !!pr && smashed.has(key) && pr.w >= 4 : h <= 0; };
  Object.entries(st.slots).forEach(([key, s]) => {
    const [c, r] = cellOf(key);
    const x = COLS[c]; const y = ROWS[r];
    items.push([x + y, () => {
      const tur = isTurret(s.t);
      const im = tur ? null : facImg(s.t, s.lv);
      if (im && (!im.complete || !im.naturalWidth)) return;
      const [cx, cy, bw0, fill = 0.88] = FAC_BASE[`${s.t}${Math.min(3, s.lv)}`] || [0.5, 0.7, 0.9];
      // 格子左右兩角：決定底座寬度與地面傾斜角度
      const [lx, ly] = sc.proj(x - CELL_H, y + CELL_H); const [rx, ry] = sc.proj(x + CELL_H, y - CELL_H);
      const fw = ((rx - lx) * fill) / bw0;
      const fh = fw * (tur ? (s.t === 'light' ? 1.15 : 0.95) : im.ar || 1);
      const [a, q] = sc.proj(x, y);
      // 地墊：設施踩在壓實的泥土上，邊緣有陰影
      ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 7; ctx.lineWidth = 0.8;
      diamond(x, y, CELL_H + 0.12, null, '#2b2a1fd9'); ctx.shadowBlur = 0; diamond(x, y, CELL_H + 0.12, '#6b6448aa', '#4a452f66'); ctx.restore();
      ctx.save();
      if ((s.dmg && hpNow(key) === null) || down(key)) ctx.globalAlpha = 0.55 + 0.2 * Math.sin(t / 200);
      if (tur) {
        const A = v.aim[key]; const G = slotGeo(x, y);
        drawTurret(ctx, turretKey(s), A ? A.a : REST, a, q, G.S, G.tilt, A ? A.kick : 0);
      } else {
        ctx.transform(1, (ry - ly) / (rx - lx), 0, 1, a, q);
        ctx.drawImage(im, -fw * cx, -fh * cy, fw, fh);
      }
      ctx.restore();
      if ((s.dmg && !L) || down(key)) { ctx.font = `${Math.round(11 * k + 4)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('💥', a, q - fh * 0.85); }
      if (!pr) badges.push(() => {
      const [bx0, by0] = sc.proj(x + CELL_H, y + CELL_H * 0.2); const br0 = mob ? 3.2 : 4.4;
      ctx.fillStyle = '#1E1E24ee'; ctx.beginPath(); ctx.arc(bx0, by0, br0, 0, 7); ctx.fill();
      ctx.fillStyle = s.lv >= 3 ? '#ffd54f' : '#e0e0e0'; ctx.font = `800 ${br0 * 1.55}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText(s.lv, bx0, by0 + br0 * 0.55);
      });
      const hv = hpNow(key);
      // 只在受傷時顯示血條，滿血不佔畫面
      if (hv !== null && hv > 0 && hv < 1) badges.push(() => {
        const bw = (rx - lx) * 0.6;
        ctx.fillStyle = '#000c'; ctx.fillRect(a - bw / 2 - 0.6, q + 6.4, bw + 1.2, 3.2);
        ctx.fillStyle = hv < 0.35 ? '#ef5350' : '#4fc3f7'; ctx.fillRect(a - bw / 2, q + 7, bw * hv, 2);
      });
      if (s.fl && !L) {
        const fx = a - fw * 0.35; const fy = q - fh * 0.9;
        ctx.strokeStyle = '#eceff1'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(fx, fy + 16); ctx.lineTo(fx, fy - 2); ctx.stroke();
        ctx.fillStyle = '#e53935'; ctx.beginPath(); ctx.moveTo(fx, fy - 2); ctx.lineTo(fx + 11, fy + 2 + Math.sin(t / 150) * 1.5); ctx.lineTo(fx, fy + 6); ctx.fill();
      }
    }]);
  });
  // 殭屍
  const zw = (mob ? 15 : 20) * k * (mob ? 1.3 : 1);
  const hpBar = (a, q, hp) => {
    const bw = zw * 0.55; const by = q - zw * 1.02;
    ctx.fillStyle = '#000c'; ctx.fillRect(a - bw / 2 - 0.6, by - 0.6, bw + 1.2, 2.8);
    ctx.fillStyle = hp < 0.35 ? '#ff5252' : '#ffb300'; ctx.fillRect(a - bw / 2, by, bw * hp, 1.6);
  };
  const fx = [];
  let wallNow = null;
  if (pr && L.rep.waves[pr.w]) {
    const P = wavePlan(L.rep, pr.w, cap);
    for (const z of P.zs) {
      const { i, kind, col, ph, dur, dies, dieAt } = z;
      const sp = ZART[kind] || 'walker';
      // 每隻殭屍在這一波結束前（0.92）一定走到防線或被擊倒，不會留到下一波
      const p = Math.max(0, (pr.f - ph) / dur);
      if (p <= 0) continue;
      const x0 = -14 + col * 4 + Math.sin(t / 700 + i) * 0.4;
      const pp = dies ? Math.min(p, dieAt) : Math.min(p, 1);
      const { y: yy, hit: bite } = placeAt(z, pp);
      if (dies && p >= dieAt) {
        const kk = (p - dieAt) / 0.14;
        if (kk < 1) { const [a, q] = sc.proj(x0, yy); items.push([x0 + yy, () => { ctx.save(); ctx.globalAlpha = Math.min(1, (1 - kk) * 1.8); drawZ(ctx, sp, a, q, zw * 1.1, 'fall', kk * 2.2); ctx.globalAlpha = Math.max(0, 1 - kk * 2.4); ctx.fillStyle = '#b71c1c'; for (let j = 0; j < 6; j += 1) { ctx.beginPath(); ctx.arc(a + Math.cos(j * 1.3) * kk * 12, q - 6 - Math.sin(j * 1.7) * kk * 12, 2.6, 0, 7); ctx.fill(); } ctx.restore(); }]); }
        continue;
      }
      if (!dies && p >= 1) {
        // 衝到防線：留在牆前持續攻擊，這一波結束時退場（防線耐久同時下降）
        // 守住時由砲塔與守軍一隻隻打倒；防線被突破時才在最後退場
        const sy = siegeY(i);
        const [a, q] = sc.proj(x0, sy);
        if (z.siege && pr.f >= z.siege) {
          const kk = (pr.f - z.siege) / 0.03;
          if (kk < 1) items.push([x0 + sy, () => { ctx.save(); ctx.globalAlpha = Math.min(1, (1 - kk) * 1.8); drawZ(ctx, sp, a, q, zw * 1.1, 'fall', kk * 2.2); ctx.restore(); }]);
          continue;
        }
        const out = z.siege ? 0 : Math.max(0, (pr.f - SIEGE_END) / (1 - SIEGE_END));
        const bp = (t / 800 + i * 0.37) % 1;
        const hp = zombieHp(z, pr.f);
        items.push([x0 + sy, () => { ctx.save(); ctx.globalAlpha = 1 - out; drawZ(ctx, sp, a, q, zw * 1.1, 'bite', bp); if (bp > 0.45 && bp < 0.6 && i % 3 === 0) { ctx.font = `900 ${Math.round(8 * k + 4)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('💥', a, q - zw * 0.6); } if (hp < 1) hpBar(a, q, hp); ctx.restore(); }]);
        foes.push({ id: `${pr.w}:${i}`, x: x0, y: sy, hp, z });
        continue;
      }
      // 血條只在被設施攻擊的這段時間下降
      const hp = zombieHp(z, pr.f);
      const [a, q] = sc.proj(x0, yy);
      const bob = 0;
      items.push([x0 + yy, () => {
        drawZ(ctx, sp, a, q + bob, zw * 1.1, bite ? 'bite' : 'walk', bite ? (t / 700 + i * 0.37) % 1 : t / walkMs(sp) + i * 0.37);
        if (hp < 1) hpBar(a, q + bob, hp);
      }]);
      foes.push({ id: `${pr.w}:${i}`, x: x0, y: yy, hp, z });
      if (hp < 1 && st.slots[z.gun] && !isTurret(st.slots[z.gun].t)) { const [c, r] = cellOf(z.gun); fx.push([{ t: st.slots[z.gun].t, x: COLS[c], y: ROWS[r] }, x0, yy, i]); }
    }
    wallNow = wallAt(L.rep, pr.w, pr.f, cap);
    v.wallNow = wallNow;
    if (pr.w === 4) {
      const B = L.rep.plan.boss;
      const bp = Math.min(1, pr.f / P.bossEnd);
      // 首領也會被砲塔鎖定；沒撞上防線、或守住防線時，最後倒下
      const down1 = !P.bossHit && L.rep.held !== false ? 0.8 * P.bossEnd : P.bossHit && L.rep.waves[4].wall > 0 ? SIEGE_END : 2;
      const kk = (pr.f - down1) / 0.03;
      if (kk < 1) {
        const bx = COLS[(L.rep.plan.lanes[4] || [2])[0] + 1] || 0;
        const by = Math.min(Y0 + Math.min(kk > 0 ? down1 / P.bossEnd : bp, 1) * (YW - Y0), YW - 0.5);
        const [ba, bb] = sc.proj(bx, by);
        const art = PDEF_BOSS[B]?.art || 'tank';
        if (kk > 0) items.push([bx + by, () => { ctx.save(); ctx.globalAlpha = Math.min(1, (1 - kk) * 1.8); drawZ(ctx, art, ba, bb, zw * 2.3, 'fall', kk * 2.2); ctx.restore(); }]);
        else {
          items.push([bx + by, () => { drawZ(ctx, art, ba, bb, zw * 2.3, bp >= 1 ? 'bite' : 'walk', bp >= 1 ? (t / 1100) % 1 : t / 1300); }]);
          foes.push({ id: 'boss', x: bx, y: by, hp: 1, z: {} });
        }
      }
    }
  } else if (v.tab !== 'live' || !L) {
    // 平時：遠方徘徊的屍群
    const N = mob ? 18 : 30;
    for (let i = 0; i < N; i += 1) {
      const R = (kk) => { const s0 = Math.sin(i * 127.1 + kk * 311.7) * 43758.5453; return s0 - Math.floor(s0); };
      const sp = ['walker', 'walker', 'berserker', 'armored', 'climber'][i % 5];
      const p = ((t / 60000) * (0.75 + R(3) * 0.5) + R(2)) % 1;
      const x0 = -13.5 + R(1) * 27 + Math.sin(t / 900 + i) * 0.5;
      const yy = Y0 + p * 0.3 * (YW - Y0);
      const [a, q] = sc.proj(x0, yy);
      items.push([x0 + yy, () => { ctx.save(); ctx.globalAlpha = Math.min(1, p * 6, (1 - p) * 6); drawZ(ctx, sp, a, q, zw * 1.1, 'walk', t / 1300 + i * 0.37); ctx.restore(); }]);
    }
  }
  // 砲塔各自鎖定一隻，轉到位才開火；沒有敵人時緩慢掃視
  const taken = {};
  const lit = {};
  const shots = [];
  Object.entries(st.slots).forEach(([key, s]) => {
    if (!isTurret(s.t)) return;
    const [c, r] = cellOf(key); const gx = COLS[c]; const gy = ROWS[r];
    const A = v.aim[key] = v.aim[key] || { a: REST, kick: 0, tid: null, shot: 0 };
    A.kick *= Math.exp(-adt * 14);
    if (down(key) || (s.dmg && !(pr && hpNow(key) !== null))) return;
    if (s.t === 'light') {
      // 光圈平順移到目標；沒有敵人時在前方來回掃（建造頁光束調淡，不蓋住格子）
      const f = pickTarget(foes, gx, gy, TURRET_RANGE.light, A.tid, lit);
      A.tid = f?.id || null;
      if (f) lit[f.id] = (lit[f.id] || 0) + 1;
      const tx = f ? f.x : gx + Math.sin(t / 1900 + c) * 12; const ty = f ? f.y : gy - 20 + Math.cos(t / 2600 + r) * 5;
      const e = 1 - Math.exp(-adt * 4);
      A.sx = A.sx == null ? tx : A.sx + (tx - A.sx) * e; A.sy = A.sy == null ? ty : A.sy + (ty - A.sy) * e;
      const G = slotGeo(gx, gy); const [px, py] = sc.proj(gx, gy); const [qx, qy] = sc.proj(A.sx, A.sy);
      A.a = angleTo(qx - px, qy - py, G.tilt);
      const rr = G.S * (0.95 + 0.2 * Math.min(3, s.lv));
      items.push([-1e6, () => drawSpot(ctx, qx, qy, rr, G.tilt, t)]);
      for (let n = 0; n < (s.lv >= 3 ? 2 : 1); n += 1) { const m = muzzleAt(turretKey(s), n, A.a, px, py, G.S, G.tilt); shots.push(() => { ctx.save(); if (!L) ctx.globalAlpha = 0.4; drawBeam(ctx, m, qx, qy - rr * 0.1, rr, G.S); ctx.restore(); }); }
      return;
    }
    // 重播：依走位安排，先瞄準下一隻，輪到牠時才開火；沒有安排時跟著最近的殭屍轉
    const mine = foes.filter((f) => f.z.gun === key).sort((m, n) => m.z.hit[1] - n.z.hit[1])[0];
    const near = mine && pr.f > mine.z.hit[0] - 0.05 ? mine : null;
    const z = near || pickTarget(foes, gx, gy, TURRET_RANGE[s.t], A.tid, taken);
    const firing = near ? pr.f >= near.z.hit[0] : z?.id === 'boss';
    A.tid = z?.id || null;
    if (!z) { [A.a] = turnTo(A.a, REST + Math.sin(t / 1700 + c * 1.3 + r) * 0.5, adt * 1.2); return; }
    taken[z.id] = (taken[z.id] || 0) + 1;
    const G = slotGeo(gx, gy); const [px, py] = sc.proj(gx, gy); const [zx, zy] = sc.proj(z.x, z.y);
    const [na] = turnTo(A.a, angleTo(zx - px, zy - py, G.tilt), firing ? 9 : adt * 7);
    A.a = na;
    if (!firing) return;
    const [hx, hy] = sc.proj(z.x, z.y, 1.6);
    const at = (n) => muzzleAt(turretKey(s), n, na, px, py, G.S, G.tilt);
    if (s.t === 'mg') {
      const rate = [0, 130, 95, 55][Math.min(3, s.lv)]; const shot = Math.floor(t / rate);
      if (shot !== A.shot) { A.shot = shot; A.kick = 0.07; }
      shots.push(() => drawGunfire(ctx, { lv: s.lv, m: at(shot), S: G.S, shot, age: (t % rate) / rate }, hx, hy, t));
    } else for (let n = 0; n < (s.lv >= 3 ? 2 : 1); n += 1) shots.push(() => drawFlame(ctx, { m: at(n), S: G.S }, hx, hy, t, n));
  });
  items.sort((p, q) => p[0] - q[0]).forEach(([, f]) => f());
  badges.forEach((f) => f());
  shots.forEach((f) => f());
  // v19.21：其他設施的攻擊特效：電網藍色電弧、地雷爆炸、尖刺紅色火花
  fx.forEach(([gg, x, y, i]) => {
    const [a, q] = sc.proj(gg.x, gg.y, 2.5); const [c, d] = sc.proj(x, y, 1.2);
    const on = (Math.floor(t / 90) + i) % 3 !== 0;
    ctx.save();
    if (gg.t === 'fence') { ctx.strokeStyle = '#80d8ff'; ctx.lineWidth = 1.4; ctx.shadowColor = '#00b0ff'; ctx.shadowBlur = 8; ctx.beginPath(); ctx.moveTo(a, q); for (let j = 1; j <= 5; j += 1) { const u = j / 5; ctx.lineTo(a + (c - a) * u + (j < 5 ? Math.sin(t / 40 + j * 2 + i) * 4 : 0), q + (d - q) * u + (j < 5 ? Math.cos(t / 37 + j) * 3 : 0)); } ctx.stroke(); }
    else if (gg.t === 'mine') { const u = (t / 500 + i * 0.37) % 1; ctx.strokeStyle = `rgba(255,171,64,${1 - u})`; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(c, d, (2 + u * 7) * (k * 0.6 + 0.4), 0, 7); ctx.stroke(); }
    else { ctx.fillStyle = '#ff8a80'; for (let j = 0; j < 3; j += 1) { ctx.beginPath(); ctx.arc(c + Math.sin(t / 50 + j * 2 + i) * 5, d + 4 + Math.cos(t / 60 + j) * 2, 1.6, 0, 7); ctx.fill(); } }
    ctx.restore();
  });
  // 組合技：連線中間只放小圖示（名稱與效果在點選設施後的卡片顯示，不蓋住畫面）
  if (!L) cbs.forEach(([a, c2, cb]) => { const [x1, y1] = cellOf(a); const [x2, y2] = cellOf(c2); const [p, q] = sc.proj((COLS[x1] + COLS[x2]) / 2, (ROWS[y1] + ROWS[y2]) / 2, 0); const rr = mob ? 3 : 4; ctx.save(); ctx.fillStyle = '#006064ee'; ctx.strokeStyle = '#4dd0e1'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p, q, rr, 0, 7); ctx.fill(); ctx.stroke(); ctx.font = `${rr + 1}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(cb.icon, p, q + 0.5); ctx.restore(); });
  // 防線標籤
  const wl = pr ? Math.round(wallNow ?? waveWall(L.rep, pr)) : st.wall.hp;
  const wm = pr ? L.rep.wallMax : g.pdef.wallMax(st);
  const [wa, wb] = sc.proj(-11, 21, 7);
  ctx.font = `800 ${mob ? 9 : 11.5}px sans-serif`;
  const wt = `防線 Lv${pr ? L.rep.wallLv : st.wall.lv}`;
  const ww = Math.max(ctx.measureText(wt).width + 12, 64);
  ctx.fillStyle = '#1E1E24e6'; ctx.beginPath(); ctx.roundRect(wa - ww / 2, wb - 22, ww, 22, 7); ctx.fill();
  ctx.fillStyle = '#efebe9'; ctx.textAlign = 'center'; ctx.fillText(wt, wa, wb - 11);
  ctx.fillStyle = '#000'; ctx.fillRect(wa - ww / 2 + 5, wb - 7, ww - 10, 3.5);
  ctx.fillStyle = wl / wm < 0.3 ? '#ef5350' : '#66bb6a'; ctx.fillRect(wa - ww / 2 + 5, wb - 7, (ww - 10) * Math.max(0, Math.min(1, wl / wm)), 3.5);
  // 戰況橫幅
  if (pr) banners(v, L, pr);
  else if (b.banners.innerHTML) b.banners.innerHTML = '';
}

const evT = (rep, e) => eventAt(rep, e, capNow);

function waveWall(rep, pr) {
  const W = rep.waves[pr.w];
  if (!W) return rep.wallEnd;
  return wallAt(rep, pr.w, pr.f, capNow);
}

function banners(v, L, pr) {
  const b = v.board;
  const W = L.rep.waves[pr.w];
  const start = pr.f < 0.12 && W ? [[pr.w, 0, `☣ 第 ${pr.w + 1} 波・${W.name} ${fmt(W.n)} 隻來襲`, pr.w === 4 ? 'boss' : '']] : [];
  const evs = [...start, ...(L.rep.events || []).filter((e) => e[3] !== 'cb' && e[3] !== 'brk' && e[0] === pr.w && pr.f >= evT(L.rep, e) && pr.f - evT(L.rep, e) < 0.18)].slice(-2);
  const html = evs.map((e, i) => `<div class="pd-ban ${e[3]} ${i ? 'b2' : ''}">${escapeHtml(e[2])}</div>`).join('');
  if (b.banners.dataset.h !== html) { b.banners.innerHTML = html; b.banners.dataset.h = html; }
}

// ---------- 分頁：建造 ----------

function intelCard(ui, v) {
  const g = ui.game;
  const it = g.pdef.intel();
  const RL = it.radar;
  const lk = (lv) => `<span class="lk">🔒 Lv${lv}</span>`;
  const traits = it.plan.traits.map((k) => `<span>${PDEF_TRAITS[k].icon} ${PDEF_TRAITS[k].name}${RL >= 2 ? `・${PDEF_TRAITS[k].desc}` : ''}</span>`).join('');
  const B = PDEF_BOSS[it.plan.boss];
  const nx = RL >= 5 ? `<span>🔮 明晚：${it.next.traits.map((k) => PDEF_TRAITS[k].name).join('、')}・${PDEF_BOSS[it.next.boss].name}</span>` : '<span class="lk dash">🔒 Lv5 首領目標・明晚預告</span>';
  const rows = it.waves.map((w, i) => {
    const comp = w.mix.map(([z, p]) => `<i style="width:${p * 100}%;background:${PDEF_ZT[z].color}" title="${PDEF_ZT[z].name}"></i>`).join('');
    const lane = w.lanes[0] === 0 && w.lanes[1] === 6 ? '全線' : `第 ${w.lanes[0] + 1}～${w.lanes[1] + 1} 列`;
    const trait = i === 4 ? `首領：${B.name}` : w.mix.some(([z]) => z === 'climber') ? '攀爬者越過電網' : w.mix.some(([z]) => z === 'armored') ? '需要穿透' : w.mix.some(([z]) => z === 'runner') ? '速度快' : '—';
    return `<tr class="${i === 4 ? 'boss' : ''} ${i === v.wave ? 'sel' : ''}" data-action="pdWave" data-w="${i}"><td>${i + 1} ${w.name}</td><td>${RL >= 4 ? `<b>${fmt(w.n)}</b> 隻` : `約 ${fmt(Math.max(50, Math.round(w.n / 50) * 50))}`}</td><td>${RL >= 4 ? `<div class="comp">${comp}</div>` : lk(4)}</td><td>${RL >= 3 ? `<span class="lane">${lane}</span>` : lk(3)}</td><td class="hide-m">${RL >= 2 ? trait : lk(2)}</td></tr>`;
  }).join('');
  return `<div class="pd-card"><h4>📡 今晚情報${pdHelp('intel', '雷達站等級越高，看到的情報越詳細：<br>Lv1 波數、總數概略、天氣、首領<br>Lv2 每波特性<br>Lv3 每波進攻列（戰場上的紅色箭頭，點表格切換波次）<br>Lv4 精確數量與組成<br>Lv5 首領目標、明晚預告<br>Lv6 所有設施傷害 +5%')}<span class="lvl">雷達站 <b>Lv${RL}</b></span></h4>
  <div class="rtop">${traits}<span class="bad">💀 首領：${B.name}${RL >= 5 ? `・${B.skill}` : ''}</span>${nx}</div>
  <table class="wv"><tr><th>波次</th><th>數量</th><th>組成</th><th>進攻列</th><th class="hide-m">特性</th></tr>${rows}</table></div>`;
}

function costHtml(g, cost) {
  return Object.entries(cost).map(([k, n]) => { const have = Math.floor(amountOf(g.state, k)); return `<span class="${have < n ? 'bad' : ''}">${nm(k)} ${n}<small>／${fmt(have)}</small></span>`; }).join('');
}

/** 捐獻點數：沒指定時預設「補滿耐久」或「升到下一級」 */
function donInfo(ui, v, target) {
  const g = ui.game;
  const st = g.pdef.state;
  const have = g.pdef.maxDonation();
  const total = PosDefSystem.totalNeed(target, st);
  const max = Math.min(have, total);
  const gap = target === 'wall' ? PosDefSystem.wallGap(st) : 0;
  const next = PosDefSystem.nextNeed(target, st);
  const def = Math.min(max, next || gap);
  const amt = v.amtFor === target && v.amt != null ? Math.min(v.amt, max) : def;
  return { have, total, max, gap, next, amt };
}

/** 會用掉的材料：一種一格「名稱 −用量 剩 n」；ex＝排除的材料；click＝點一下排除／恢復。剩不到兩成或少於 50 個時標橘色 */
function matHtml(g, use, ex = [], click = true) {
  const tag = click ? 'button' : 'div';
  const cell = (k, n, off) => {
    const have = Math.floor(amountOf(g.state, k));
    const left = have - n;
    return `<${tag} class="pm ${off ? 'off' : left < have * 0.2 || left < 50 ? 'low' : ''}"${click ? ` data-action="pdEx" data-k="${k}"` : ''}><span>${nm(k)}</span><em>${off ? '不捐' : `−${fmt(n)}`}</em><small>剩 <b>${fmt(left)}</b></small></${tag}>`;
  };
  return [...Object.entries(use).filter(([, n]) => n > 0).map(([k, n]) => cell(k, n)), ...ex.map((k) => cell(k, 0, true))].join('');
}

/** 倉庫存量變動時，只更新「使用材料與按鈕」這一塊（不重畫滑桿） */
function refreshMats(ui, v) {
  const sig = JSON.stringify(Object.keys(PDEF_POINTS).map((k) => Math.floor(amountOf(ui.game.state, k))));
  if (sig === v.matSig) return;
  if (v.root.querySelector('.pd-dyn:active')) return; // 正按著按鈕，下一次再更新
  v.matSig = sig;
  v.root.querySelectorAll('.pd-side input[data-pdr]').forEach((r) => {
    const box = r.closest('.pd-card')?.querySelector('.pd-dyn');
    if (box) box.innerHTML = r.dataset.pdr === 'as' ? assistDyn(ui, Number(r.value) || 0) : donDyn(ui, v, r.dataset.t);
  });
}

/** 隨滑桿變動的部分：使用材料與捐獻按鈕 */
function donDyn(ui, v, target) {
  const g = ui.game;
  const { amt } = donInfo(ui, v, target);
  const pick = g.pdef.pickDonation(amt);
  const ex = g.pdef.st.ex;
  const chips = matHtml(g, pick.use, ex) || '<span class="mu">沒有可以捐的材料</span>';
  const r = pick.pts > 0 ? g.pdef.previewDonate(target, pick.pts) : {};
  const eff = [r.repaired ? (r.full ? '補滿耐久' : `耐久 +${fmt(r.repaired)}`) : '', r.up ? `升到 Lv${r.up}` : ''].filter(Boolean).join('、');
  return `<div class="pd-mats">${chips}</div><button class="pd-go" data-action="pdDonate" data-t="${target}" data-n="${amt}" ${pick.pts > 0 ? '' : 'disabled'}>捐獻 ${fmt(pick.pts)} 點${eff ? `<small>→ ${eff}</small>` : ''}</button>`;
}

const slider = (kind, target, amt, max) => `<div class="pd-sl"><input type="range" min="0" max="${Math.max(1, max)}" value="${amt}" step="1" style="--p:${max ? (amt / max) * 100 : 0}%" data-pdr="${kind}" data-t="${target}" aria-label="捐獻點數" ${max ? '' : 'disabled'}><b>${fmt(amt)}</b></div>`;

function donateBox(ui, v, target, need) {
  if (!need) return '';
  const st = ui.game.pdef.state;
  const { total, max, gap, next, amt } = donInfo(ui, v, target);
  const lv = target === 'wall' ? st.wall.lv : (st.base[target] || st.slots[target]).lv;
  const pre = [];
  if (gap) pre.push(['補滿耐久', gap]);
  if (next) pre.push([`升到 Lv${lv + 1}`, next]);
  if (max < total) pre.push(['全部捐', max]); else if (total > (next || gap)) pre.push(['升到最高', total]);
  const btns = pre.map(([n, x]) => `<button class="${amt === x ? 'on' : ''}" data-action="pdAmt" data-t="${target}" data-n="${x}" ${x > max || !x ? 'disabled' : ''}>${n}<small>${fmt(x)} 點</small></button>`).join('');
  return `<div class="pd-don"><div class="pd-pre">${btns}</div>${slider('don', target, amt, max)}<div class="pd-dyn">${donDyn(ui, v, target)}</div></div>`;
}

/** 一鍵支援：修復 → 補耐久 → 升級最接近完成的 */
function assistDyn(ui, amt) {
  const p = ui.game.pdef.assistPlan(amt);
  const t = PosDefSystem.assistText(p);
  const mats = matHtml(ui.game, p.use, [], false);
  return `${mats ? `<div class="pd-mats">${mats}</div>` : ''}<button class="pd-go" data-action="pdAssist" data-n="${amt}" ${p.total > 0 ? '' : 'disabled'}>支援 ${fmt(p.total)} 點${t ? `<small>→ ${t}</small>` : ''}</button>`;
}

function assistCard(ui, v) {
  const g = ui.game;
  const st = g.pdef.state;
  const max = g.pdef.assistMax();
  // 預設：修復、補滿耐久，再升級一座最接近完成的
  const dmg = Object.keys(st.slots).filter((k) => st.slots[k].dmg).reduce((a, k) => a + pointsOf(g.pdef.repairCost(k, st)), 0);
  const near = ['wall', ...PDEF_BASE_KEYS, ...Object.keys(st.slots)].map((k) => PosDefSystem.nextNeed(k, st) - (k === 'wall' ? PosDefSystem.wallGap(st) : 0)).filter((n) => n > 0).sort((a, b) => a - b)[0] || 0;
  const amt = Math.min(max, v.asAmt ?? dmg + PosDefSystem.wallGap(st) + near);
  return `<div class="pd-card pd-as"><h4>⚡ 一鍵支援${pdHelp('assist', '依序修復受損設施、補滿防線耐久，再升級離下一級最近的設施或建築。<br>用的是自己倉庫的材料；基地分頁排除的材料不會拿來捐。<br>點戰場上的格子可以建造，或單獨升級、投票、插旗求援。')}</h4>${slider('as', '', amt, max)}<div class="pd-dyn">${assistDyn(ui, amt)}</div></div>`;
}

function facDetail(ui, v, key) {
  const g = ui.game;
  const st = g.pdef.state;
  const s = st.slots[key];
  const [c, r] = cellOf(key);
  const F = PDEF_FACS[s.t];
  const need = PosDefSystem.needOf(key, st);
  const rep = g.pdef.report(st.day);
  const kills = rep?.facKills?.[key] || 0;
  const im = facIcon(s.t, Math.min(3, s.lv)).src;
  const cb = combosOf(st.slots).filter(([a, b]) => a === key || b === key).map(([, , x]) => `<span class="combo">${x.icon} ${x.name}，${x.desc}</span>`).join('');
  const br = PDEF_BRANCH[s.t];
  const canDel = !g.pdef.canDemolish(key);
  let vote = '';
  if (s.lv === 2 && !s.br) {
    const my = g.pdef.myVote(key, st);
    vote = `<div class="pd-sub">Lv3 進化方向（升到 Lv3 時由票數多的決定）</div><div class="br">${br.map((x, i) => { const side = i ? 'b' : 'a'; const n = (i ? s.vb : s.va) || 0; return `<button class="bo ${my === side ? 'sel' : ''}" data-action="pdVote" data-k="${key}" data-s="${side}" ${my ? 'disabled' : ''}><b>${x.icon} ${x.name}</b><small>${x.desc}</small><small class="vt">目前 ${n} 票${my === side ? '・你投這個' : ''}</small></button>`; }).join('')}</div>`;
  } else if (s.br) {
    const x = br.find((y) => y.id === s.br);
    vote = `<div class="combo">${x.icon} 已進化：${x.name}・${x.desc}</div>`;
  }
  const repair = s.dmg ? `<div class="pd-sub bad">⚠️ 受損中：效果減半</div><div class="cost">修復：${costHtml(g, g.pdef.repairCost(key, st))}</div><div class="btns"><button class="btn r" data-action="pdRepair" data-k="${key}">🔧 修復${s.fl === 'fix' ? `（回應求援 +${PDEF.helpBonus}）` : ''}</button></div>` : '';
  return `<div class="pd-card"><h4>${F.icon} ${branchName(s) || F.name} Lv${s.lv}${pdHelp(`f${s.t}`, `${F.name}：${F.desc}。<br>捐獻材料可以升級（最高 Lv5），Lv3 依投票進化成兩種方向之一。<br>殭屍經過時會攻擊設施，耐久歸 0 當晚停用；被打壞或失守時會受損，修復前效果與耐久減半。`)}<span class="lvl">第 ${r + 1} 排・第 ${c + 1} 格</span></h4>
  <div class="fd"><img src="${im}" alt=""><div class="t"><b>${escapeHtml(s.bn || '倖存者')} 建造</b><small>${rep ? `昨晚擊殺 ${fmt(kills)} 隻` : '尚未參戰'}・等級倍率 ×${PDEF_LVM[s.lv]}・耐久 ${s.dmg ? `${fmt(Math.round(facHpMax(s.t, s.lv) / 2))} / ` : ''}${fmt(facHpMax(s.t, s.lv))}</small>${s.fl ? `<small class="bad">🚩 ${escapeHtml(s.fn || '')} 插旗求援：${s.fl === 'fix' ? '需要修復' : '需要升級'}</small>` : ''}</div></div>
  ${cb}
  ${need ? `<div class="pd-bar"><i style="width:${Math.min(100, ((s.pts || 0) / need) * 100)}%"></i><span>升級 Lv${s.lv + 1}：${fmt(s.pts || 0)} / ${fmt(need)}</span></div>` : '<div class="pd-sub">已達最高等級</div>'}
  ${vote}${repair}
  ${need && !s.dmg ? donateBox(ui, v, key, need) : ''}
  ${s.fl && !canDel ? '' : `<div class="btns">${s.fl ? '' : `<button class="btn" data-action="pdFlag" data-k="${key}">🚩 插旗求援</button>`}${canDel ? `<button class="btn" data-action="pdDemolish" data-k="${key}">🔨 拆除</button>` : ''}</div>`}</div>`;
}

function buildCard(ui, v, key) {
  const g = ui.game;
  const st = g.pdef.state;
  const [c, r] = cellOf(key);
  if (!g.pdef.openRows(st).includes(r)) return `<div class="pd-card"><h4>🔒 第 ${r + 1} 排・第 ${c + 1} 格</h4><div class="mu">升級防線可以開放更多排（目前開放 ${PDEF_WALL.rows[st.wall.lv]} 排）</div></div>`;
  const td = g.pdef.today();
  const left = PDEF.buildPerDay - td.built;
  const F = PDEF_FACS[v.fac];
  const facs = PDEF_FAC_KEYS.map((k) => `<button class="fc ${v.fac === k ? 'sel' : ''}" data-action="pdFac" data-f="${k}"><img src="${facIcon(k, 1).src}" alt="">${PDEF_FACS[k].name}<small>${PDEF_FACS[k].desc}</small></button>`).join('');
  const nb = PDEF_COMBOS.filter((x) => x.a === v.fac || x.b === v.fac).map((x) => `<span class="combo">${x.icon} 與${PDEF_FACS[x.a === v.fac ? x.b : x.a].name}相鄰：${x.name}，${x.desc}</span>`).join('');
  const why = g.pdef.canBuild(key, v.fac);
  return `<div class="pd-card"><h4>➕ 建造設施${pdHelp('build', '每人每天可以建造 1 座設施，用的是自己倉庫的材料。<br>建造後全服玩家都可以捐獻升級；相鄰的特定設施會觸發組合技。')}<span class="lvl">第 ${r + 1} 排・第 ${c + 1} 格・今天還能建 <b>${Math.max(0, left)}</b> 座</span></h4>
  <div class="facs">${facs}</div>${nb}<div class="cost">${costHtml(g, F.cost)}<span>💠 +${pointsOf(F.cost)}</span></div>
  <div class="btns"><button class="btn p" data-action="pdBuild" data-k="${key}" ${why ? 'disabled' : ''}>建造${F.name}</button>${why ? `<span class="mu">${escapeHtml(why)}</span>` : ''}</div></div>`;
}

function flagsCard(ui) {
  const g = ui.game;
  const fl = g.pdef.flags();
  if (!fl.length) return '';
  return `<div class="pd-card"><h4>🚩 求援中${pdHelp('flag', `任何人都可以為設施插旗求援。<br>回應求援（修復或為插旗的設施捐獻）多記 ${PDEF.helpBonus} 點捐獻。`)}</h4><div class="help">${fl.map((f) => { const [c, r] = cellOf(f.key); return `<div class="hp1">🚩 <span><b>${PDEF_FACS[f.t].name} Lv${f.lv}</b>・第 ${r + 1} 排第 ${c + 1} 格・${f.fl === 'fix' ? '<span class="bad">需要修復</span>' : '需要升級'}（${escapeHtml(f.fn || '')}）</span><button class="btn sm ${f.fl === 'fix' ? 'r' : 'p'}" data-action="pdSel" data-k="${f.key}">${f.fl === 'fix' ? '🔧 修復' : '⬆ 捐獻'}</button></div>`; }).join('')}</div></div>`;
}

function myCard(ui) {
  const g = ui.game;
  const td = g.pdef.today();
  return `<div class="pd-card mine"><b>今天的捐獻</b><span>💠 ${fmt(td.pts)} 點</span><span>🏗️ 建造 ${td.built} / ${PDEF.buildPerDay}</span><span>🃏 預約 ${td.cards.length} / ${g.pdef.heliCards()}</span>${td.dirty ? '<span class="mu">⏳ 同步中</span>' : ''}</div>`;
}

function buildTab(ui, v) {
  const g = ui.game;
  const st = g.pdef.state;
  let sel = '';
  if (v.sel) sel = st.slots[v.sel] ? facDetail(ui, v, v.sel) : buildCard(ui, v, v.sel);
  else sel = assistCard(ui, v);
  return `${myCard(ui)}${sel}${flagsCard(ui)}${intelCard(ui, v)}`;
}

// ---------- 分頁：基地 ----------

function baseTab(ui, v) {
  const g = ui.game;
  const st = g.pdef.state;
  const keys = ['wall', ...PDEF_BASE_KEYS];
  const sel = keys.includes(v.bsel) ? v.bsel : 'wall';
  const info = (k) => {
    if (k === 'wall') {
      const max = g.pdef.wallMax(st);
      const need = PosDefSystem.needOf('wall', st);
      return { name: '防線', icon: '🧱', lv: st.wall.lv, pts: st.wall.pts, need, max, hp: st.wall.hp };
    }
    const B = PDEF_BASE[k];
    return { name: B.name, icon: B.icon, lv: st.base[k].lv, pts: st.base[k].pts, need: PosDefSystem.needOf(k, st), img: baseIcon(k) };
  };
  const effOf = (k, lv) => {
    if (k === 'wall') return `耐久上限 ${fmt(PDEF_WALL.hp[lv] || 0)}・開放 ${PDEF_WALL.rows[lv] || 0} / 6 排`;
    if (k === 'radar') return PDEF_RADAR[lv] || '';
    if (k === 'heli') return `每人每晚可用 ${PDEF_CARD.perNight[lv]} 張戰術卡`;
    if (k === 'ammo') return `所有設施傷害 +${lv * 3}%`;
    return `修復花費 -${lv * 10}%${lv >= 2 ? '・一次修 2 座' : ''}`;
  };
  const tiles = keys.map((k) => {
    const x = info(k);
    const bar = k === 'wall'
      ? `<div class="bt-bar hp"><i style="width:${(x.hp / x.max) * 100}%"></i></div><small>耐久 ${fmt(x.hp)} / ${fmt(x.max)}</small>`
      : x.need ? `<div class="bt-bar"><i style="width:${(x.pts / x.need) * 100}%"></i></div><small>Lv${x.lv + 1}：${fmt(x.pts)} / ${fmt(x.need)}</small>` : '<div class="bt-bar max"><i style="width:100%"></i></div><small>已達最高</small>';
    const near = x.need && x.pts / x.need >= 0.9;
    return `<button class="bt-tile ${k === sel ? 'sel' : ''}" data-action="pdBsel" data-k="${k}">${near ? '<span class="bt-up">可升級</span>' : ''}<span class="bt-im">${x.img ? `<img src="${x.img}" alt="">` : `<i>${x.icon}</i>`}</span><b><span>${x.name}</span> <em>Lv${x.lv}</em></b>${bar}</button>`;
  }).join('');
  const x = info(sel);
  const help = sel === 'wall'
    ? `防線被殭屍衝破就失守。<br>捐獻時先修復耐久（1 點修 ${PDEF_WALL.repairPer}），滿了才累積升級。<br>升級會提高耐久並開放更多排可以建造（Lv6 開放全部 6 排）。<br>每晚守住後自動回復 ${Math.round(PDEF.wallRegen * 100)}%。`
    : sel === 'radar' ? `雷達站等級越高，建造分頁的今晚情報越詳細：<br>${PDEF_RADAR.slice(1).map((d, i) => `Lv${i + 1}：${d}`).join('<br>')}`
      : `${PDEF_BASE[sel].desc}。全服一起捐獻升級，效果所有人共享。`;
  const gap = sel === 'wall' ? x.max - x.hp : 0;
  const cur = x.lv > 0 ? `<div class="now">✓ 目前：${effOf(sel, x.lv)}</div>` : '<div class="mu">尚未建造</div>';
  const nx = x.need ? `<div class="nx">▶ Lv${x.lv + 1}：${effOf(sel, x.lv + 1)}</div>` : '';
  const bars = `${sel === 'wall' ? `<div class="pd-bar hp"><i style="width:${(x.hp / x.max) * 100}%"></i><span>耐久 ${fmt(x.hp)} / ${fmt(x.max)}</span></div>` : ''}${x.need ? `<div class="pd-bar"><i style="width:${(x.pts / x.need) * 100}%"></i><span>升級 Lv${x.lv + 1}：${fmt(x.pts)} / ${fmt(x.need)}</span></div>` : '<div class="pd-sub">已達最高等級</div>'}`;
  const det = `<div class="pd-card bt-det"><div class="bt-l"><h4>${x.icon} ${x.name} Lv${x.lv}${pdHelp(`b-${sel}`, help)}</h4><div class="bt-ef">${cur}${nx}</div>${bars}</div>
  <div class="bt-r">${x.need || gap > 0 ? donateBox(ui, v, sel, x.need || gap > 0) : '<div class="pd-sub">已達最高等級</div>'}</div></div>`;
  const s = st.streak;
  const mul = (d) => Math.min(PDEF_REWARD.streakMax, 1 + PDEF_REWARD.streakStep * d);
  const dots = Array.from({ length: 7 }, (_, i) => `<i class="${i < Math.min(s, 6) ? 'on' : i === Math.min(s, 6) ? 'nx' : ''}"></i>`).join('');
  const streak = `<div class="pd-card bt-streak"><b>🔥 ${s} 連勝</b><span class="mu">🔄 ${Math.max(1, Math.ceil((g.pdef.seasonInfo().end - Date.now()) / 86400000))} 天後重置</span><span class="dots">${dots}</span><span>今晚守住補給箱 <b class="gold">×${mul(s + 1).toFixed(1)}</b></span>${pdHelp('streak', '每守住一晚連勝 +1：屍潮變強、補給箱倍率也提高（最多 ×2）。<br>失守時連勝歸零、防線剩一半耐久、部分設施受損，補給箱只剩 3 成且沒有戰術卡與兌換幣。')}</div>`;
  return `<div class="bt-tiles">${tiles}</div>${det}${streak}`;
}

// ---------- 分頁：戰術卡 ----------

function tacTab(ui, v) {
  const g = ui.game;
  const p = g.pdef.st;
  const si = g.pdef.seasonInfo();
  const keys = [...PDEF_CARD_KEYS, 'season'];
  const tok = Number(g.state.player?.tokens) || 0;
  const cards = keys.map((k) => {
    const C = g.pdef.cardInfo(k);
    const n = p.hand[k] || 0;
    return `<button class="tc r${C.r} ${v.card === k ? 'sel' : ''} ${n ? '' : 'none'}" data-action="pdCard" data-k="${k}"><span class="rar">${k === 'season' ? '限定' : RAR[C.r]}</span>${n ? `<span class="cnt">×${n}</span>` : ''}<div class="art">${C.icon}</div><b>${C.name}</b><small>${C.desc}</small></button>`;
  }).join('');
  const td = g.pdef.today();
  const max = g.pdef.heliCards();
  const locked = g.pdef.phase() !== 'build';
  let act = '';
  if (v.card) {
    const C = g.pdef.cardInfo(v.card);
    const n = p.hand[v.card] || 0;
    const trig = Object.entries(PDEF_TRIGGERS).map(([k, t]) => `<option value="${k}" ${v.trig === k ? 'selected' : ''}>${t}</option>`).join('');
    const lane = LANE_KEYS.map((k) => `<option value="${k}" ${v.lane === k ? 'selected' : ''}>${LANE_NAMES[k]}</option>`).join('');
    const price = PDEF_CARD.price[C.r];
    act = `<div class="trig"><b>${C.icon} ${C.name}</b><label>時機 <select data-pd="trig">${trig}</select></label><label>位置 <select data-pd="lane">${lane}</select></label>
    <button class="btn p" data-action="pdBook" ${n && !locked && td.cards.length < max ? '' : 'disabled'}>預約今晚使用</button>${v.card !== 'season' ? `<button class="btn" data-action="pdBuy" ${tok >= price ? '' : 'disabled'}>🎟️${price} 換一張</button>` : ''}</div>`;
  }
  const booked = td.cards.map((c, i) => { const C = g.pdef.cardInfo(c[0]); return `<div class="hp1 ok">${C.icon} <span><b>${C.name}</b>・${PDEF_TRIGGERS[c[1]]}・${LANE_NAMES[c[2]]}</span>${locked ? '' : `<button class="btn sm" data-action="pdUnbook" data-i="${i}">取消</button>`}</div>`; }).join('') || '<div class="mu">還沒有預約</div>';
  // 全服排程
  const day = PosDefSystem.cycle();
  const all = Object.values(g.pdef.contrib(day));
  const byW = [[], [], [], [], [], []];
  all.forEach((a) => (Array.isArray(a?.[4]) ? a[4] : []).forEach((c) => {
    const C = g.pdef.cardInfo(c[0]);
    if (!C) return;
    const w = /^w[1-5]$/.test(c[1]) ? Number(c[1][1]) - 1 : c[1] === 'boss' ? 4 : 5;
    byW[w].push(`${escapeHtml(String(a[0] || ''))} ${C.icon}`);
  }));
  const tl = ['1 普通', '2 疾奔', '3 裝甲', '4 大群', '5 首領', '特殊'].map((w, i) => `<div class="tw ${i === 4 ? 'boss' : ''}"><b>${w}</b>${byW[i].slice(0, 5).map((x) => `<span class="tk2">${x}</span>`).join('')}${byW[i].length > 5 ? `<span class="tk2">+${byW[i].length - 5}</span>` : ''}</div>`).join('');
  const nAll = byW.reduce((s, x) => s + x.length, 0);
  return `<div class="pd-card"><h4>🃏 我的手牌${pdHelp('hand', `手牌最多 ${PDEF_CARD.hand} 張、同一種最多 ${PDEF_CARD.perKind} 張，超過上限自動換成兌換幣。<br>每晚可以預約的張數＝直升機坪等級。同一波同一種卡疊加時效果遞減（第 2 張 70%、第 3 張起 50%）。<br>每月一個賽季，賽季結束未使用的卡換成少量兌換幣。<br>19:55 後不能再預約或取消。`)}<span class="lvl">手牌 <b>${g.pdef.handCount()} / ${PDEF_CARD.hand}</b>・今晚可用 <b>${max}</b> 張・🎟️${fmt(tok)}</span></h4>
  <div class="rtop"><span>🏆 賽季 ${si.key}</span><span>⏳ 剩 ${Math.max(0, Math.ceil((si.end - Date.now()) / 86400000))} 天</span><span class="bad">${si.card.icon} 限定：${si.card.name}</span></div>
  <div class="tcs">${cards}</div>${act || '<div class="mu" style="margin-top:8px">點一張卡選擇觸發時機與位置</div>'}</div>
  <div class="pd-card"><h4>📋 今晚預約 ${td.cards.length} / ${max}</h4><div class="help">${booked}</div></div>
  <div class="pd-card"><h4>🎴 取得卡牌</h4><div class="help">
  <div class="hp1 ok">🎁 <span><b>每日免費</b>・普通卡 1 張</span><button class="btn sm p" data-action="pdFree" ${g.pdef.canFree() ? '' : 'disabled'}>${g.pdef.canFree() ? '領取' : '已領'}</button></div>
  <div class="hp1 dim">🏆 <span><b>守住後抽卡</b>・貢獻前 10% 抽 3 張、前 50% 抽 2 張、其他 1 張</span></div>
  <div class="hp1 dim">🎟️ <span><b>兌換幣換卡</b>・普通 ${PDEF_CARD.price[1]}・稀有 ${PDEF_CARD.price[2]}・史詩 ${PDEF_CARD.price[3]}（選卡後兌換）</span></div></div></div>
  <div class="pd-card"><h4>🗓️ 全服戰術排程<span class="lvl">已預約 ${nAll} 張</span></h4><div class="tl">${tl}</div></div>`;
}

// ---------- 分頁：觀戰 ----------

function liveTab(ui, v) {
  const g = ui.game;
  const now = Date.now();
  const L = live(g, v, now);
  const st = g.pdef.state;
  const last = g.pdef.report(st.day);
  if (L && !L.rep) return '<div class="pd-card"><div class="live"><i></i>屍潮來襲中・戰報計算中，請稍候…</div></div>';
  if (L) {
    const pr = progress(L, now);
    const rep = L.rep;
    const W = rep.waves[pr.w];
    const wl = v.wallNow ?? waveWall(rep, pr);
    const sums = rep.waves.slice(0, pr.w).map((w, i) => [i, 1, `✅ 第 ${i + 1} 波・${w.name}：擊殺 ${fmt(w.kills)} / ${fmt(w.n)}${w.leak ? `・${fmt(w.leak)} 隻衝到防線` : ''}`, 'win']);
    const feed = [...(rep.events || []).filter((e) => e[0] < pr.w || (e[0] === pr.w && evT(rep, e) <= pr.f)), ...sums].sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(-8).reverse().map((e) => `<div class="fe ${e[3]}">${escapeHtml(e[2])}</div>`).join('') || '<div class="mu">屍潮逼近中…</div>';
    const shown = rep.waves.slice(0, pr.w).reduce((s, w) => s + w.kills, 0) + Math.round((W?.kills || 0) * Math.min(1, pr.f));
    const end = pr.done ? `<div class="pd-card ${rep.held ? 'win' : 'lose'}"><h4>${rep.held ? '🎉 守住了！' : '☠️ 防線失守'}</h4><div class="mu">擊殺 ${fmt(rep.kills)} / ${fmt(rep.total)} 隻・獎勵已自動發放（見事件紀錄與報告）</div></div>` : '';
    return `<div class="pd-card status"><div><div class="live"><i></i>${v.replayAt ? '重播' : '直播中'}・第 ${pr.w + 1} / 5 波・${W?.name || ''}</div><small>參與 ${rep.players} 人・擊殺 ${fmt(shown)} 隻</small></div><div style="flex:1;margin-left:10px"><small>防線耐久</small><div class="hpbig"><i style="width:${Math.max(0, (wl / rep.wallMax) * 100)}%"></i><span>${fmt(wl)} / ${fmt(rep.wallMax)}</span></div></div></div>
    ${end}<div class="pd-card"><h4>📣 戰況</h4><div class="feed">${feed}</div></div>${rankCard(g, v, now)}`;
  }
  const t = PosDefSystem.times(PosDefSystem.cycle(now));
  const next = `<div class="pd-card status"><div><b>下一場</b><small>今晚 20:00 開戰・19:55 鎖定戰術卡</small></div><div class="clock">${formatDuration(t.battle - now)}</div></div>`;
  if (!last) return `${next}<div class="pd-card"><div class="mu">還沒有戰報。建造第一座設施，今晚 20:00 一起守住陣地！</div></div>`;
  const me = g.pdef.myRank(last);
  return `${next}<div class="pd-card ${last.held ? 'win' : 'lose'}"><h4>${last.held ? '🎉 上一場守住了' : '☠️ 上一場失守'}<span class="lvl">${last.streak + (last.held ? 1 : 0)} 連勝</span></h4>
  <div class="mu">擊殺 ${fmt(last.kills)} / ${fmt(last.total)} 隻・防線剩 ${fmt(last.wallEnd)} / ${fmt(last.wallMax)}・參與 ${last.players} 人${me ? `・你第 ${me.rank} 名（${fmt(me.score)} 點）` : ''}</div>
  <div class="wvr">${last.waves.map((w, i) => `<span>${i + 1} ${w.name}<b>${fmt(w.kills)}/${fmt(w.n)}</b></span>`).join('')}</div>
  <div class="btns"><button class="btn p" data-action="pdReplay">▶ 重看戰鬥</button></div></div>${rankCard(g, v, now)}
  <div class="pd-card"><h4>🎁 獎勵</h4><div class="mu">參與者（當天建造或捐獻）依貢獻名次獲得：防線補給箱（連勝與名次越高越多）、戰術卡、兌換幣，擊殺的殭屍掉落腐肉依貢獻分配。</div></div>`;
}

/** 看的是哪一場：'cur' 這場、'prev' 上一場。戰鬥打完到當天結束前預設看剛打完的那場，重播時看重播的那場 */
function rankSide(g, v, now) {
  const ph = g.pdef.phase(now);
  const key = `${PosDefSystem.cycle(now)}|${ph === 'live' ? 1 : 0}|${v.replayAt ? 1 : 0}`;
  if (v.rkKey !== key) { v.rkKey = key; v.rk = null; }
  if (v.rk) return v.rk;
  const today = Math.floor((now + 8 * 3600000) / 86400000);
  return ph !== 'live' && (v.replayAt || PosDefSystem.cycle(now) > today) ? 'prev' : 'cur';
}

function rankCard(g, v, now) {
  const bh = g.pdef.short();
  const on = g.pdef.phase(now) === 'live';
  const side = rankSide(g, v, now);
  const day = PosDefSystem.cycle(now) - (on ? 1 : 0) - (side === 'prev' ? 1 : 0);
  const nxt = side === 'cur' && !on; // 還沒開戰：暫時名次
  const list = (nxt ? g.pdef.nextRank(now) : g.pdef.report(day)?.rank || []).slice(0, 10);
  const parts = list.some((r) => Array.isArray(r[4])); // 舊戰報只有擊殺數
  const S = PDEF.share;
  const rows = list.map((r, i) => {
    const me = r[0] === bh ? 'me' : '';
    const mid = parts ? ['💠', '☠', '🏗️'].map((ic, k) => `<span class="h">${ic} ${nxt && k === 1 ? '—' : fmt(r[4]?.[k] || 0)}</span>`).join('') : `<span class="h">☠ ${fmt(r[3])}</span>`;
    return `<span class="n">${i + 1}</span><span class="nm ${me}">${escapeHtml(r[1])}</span>${mid}<span class="s ${me}">${fmt(r[2])}</span>`;
  }).join('');
  const help = `每場總分 ${fmt(S.donate + S.battle + S.build)}，依每個人的佔比分配：<br>💠 <b>捐獻 ${S.donate}</b>：當天捐獻、建造、修復的點數。<br>☠ <b>戰果 ${S.battle}</b>：自己的設施與戰術卡造成的傷害。探照燈分到幫機槍塔多打的傷害；電網、尖刺分到受控殭屍所受傷害的 ${Math.round(PDEF.assist * 100)}%。<br>🃏 <b>戰術卡</b>：有發動就另外加戰果分，普通 ${PDEF.cardPts[1]}、稀有 ${PDEF.cardPts[2]}、史詩 ${PDEF.cardPts[3]}。<br>🏗️ <b>建築 ${S.build}</b>：自己建造、還在場上的設施等級加總，受損算一半。`;
  const more = '<br><b>還沒開戰</b>：顯示目前累積的暫時名次，戰果開戰後才計入。';
  const d = new Date(day * 86400000);
  const btn = side === 'cur' ? '<button data-action="pdRk" data-k="prev">‹ 上一場</button>' : '<button data-action="pdRk" data-k="cur">下一場 ›</button>';
  return `<div class="pd-card rkc"><h4>🏅 貢獻排行${pdHelp('rank', help + more)}<small class="rkd">${d.getUTCMonth() + 1}/${d.getUTCDate()}${nxt ? ' 暫時' : ''}</small><span class="rkt">${btn}</span></h4>${rows ? `<div class="rk ${parts ? 'p3' : ''}">${rows}</div>` : `<div class="mu">${nxt ? '還沒有人捐獻或建造' : '沒有這一場的紀錄'}</div>`}</div>`;
}

// ---------- 操作 ----------

async function onAction(ui, v, a, d, el) {
  const g = ui.game;
  const toast = (r) => { if (!r) return; ui.toastEl?.show?.(r.ok ? r.msg : r.reason, r.ok ? 'success' : 'danger'); };
  const redo = () => { v.sig = ''; refresh(ui, v); if (v.board && v.sel && !v.board.pop.hidden) showPop(ui, v); };
  switch (a) {
    case 'pdTab': v.tab = d.tab; v.bsel = null; if (v.board) v.board.pop.hidden = true; layout(ui, v); return;
    case 'pdWave': v.wave = Number(d.w) || 0; redo(); return;
    case 'pdZoom': if (v.board) { if (d.d === '0') { v.z = 1; v.tx = 0; v.ty = 0; applyZoom(v); } else zoomAt(v, d.d === '1' ? 1.3 : 1 / 1.3, v.board.VW / 2, v.board.VH / 2); } return;
    case 'pdPopClose': if (v.board) v.board.pop.hidden = true; v.sel = null; redo(); return;
    case 'pdSel': v.sel = d.k; if (v.tab !== 'build') { v.tab = 'build'; layout(ui, v); } else redo(); return;
    case 'pdFac': v.fac = d.f; redo(); return;
    case 'pdAmt': v.amt = Number(d.n) || 0; v.amtFor = d.t; redo(); return;
    case 'pdBsel': v.bsel = d.k; redo(); return;
    case 'pdEx': g.pdef.toggleEx(d.k); g.save?.(); redo(); return;
    case 'pdCard': v.card = v.card === d.k ? null : d.k; redo(); return;
    case 'pdRk': v.rk = d.k; redo(); return;
    case 'pdReplay': v.replayAt = Date.now(); v.tab = 'live'; layout(ui, v); return;
    case 'pdFree': toast(g.pdef.claimFree()); redo(); return;
    case 'pdBuy': toast(g.pdef.buyCard(v.card)); redo(); return;
    case 'pdBook': {
      const box = v.root;
      v.trig = box.querySelector('[data-pd="trig"]')?.value || v.trig;
      v.lane = box.querySelector('[data-pd="lane"]')?.value || v.lane;
      toast(g.pdef.book(v.card, v.trig, v.lane));
      redo();
      return;
    }
    case 'pdUnbook': toast(g.pdef.unbook(Number(d.i))); redo(); return;
    default: break;
  }
  if (!['pdBuild', 'pdDonate', 'pdAssist', 'pdRepair', 'pdVote', 'pdFlag', 'pdDemolish'].includes(a)) return;
  if (v.busy) return;
  if (a === 'pdDemolish' && !window.confirm('拆除這座設施？不會退回材料，也不會增加今天的建造次數。')) return;
  v.busy = true;
  if (el) el.disabled = true;
  try {
    let r;
    if (a === 'pdBuild') r = await g.pdef.build(d.k, v.fac);
    if (a === 'pdDonate') { r = await g.pdef.donate(d.t, Number(d.n) || 0); if (r?.ok) v.amt = null; }
    if (a === 'pdAssist') { r = await g.pdef.assist(Number(d.n) || 0); if (r?.ok) v.asAmt = null; }
    if (a === 'pdRepair') r = await g.pdef.repair(d.k);
    if (a === 'pdVote') r = await g.pdef.vote(d.k, d.s);
    if (a === 'pdFlag') r = await g.pdef.flag(d.k);
    if (a === 'pdDemolish') { r = await g.pdef.demolish(d.k); if (r?.ok) v.sel = null; }
    toast(r);
    if (r?.ok) g.requestSave?.();
  } finally {
    v.busy = false;
    redo();
  }
}
