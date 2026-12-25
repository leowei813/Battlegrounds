/**
 * 陣地防線的可轉向砲塔與探照燈：底座固定，砲身（燈頭）有 48 個角度（圖檔由 scripts/turrets 產生）。
 * 只影響畫面，不影響傷害與勝負。角度 0 朝畫面右方，順時針增加。
 */
import { pdArt } from '../map/defenseArt.js';

const TAU = Math.PI * 2;
const FRAMES = 48;
/** 圖檔涵蓋的寬度與畫面中心高度（模型單位，底座對角線約 2）；與 scripts/turrets/model.js 一致 */
const SPAN = 2.72;
const MID = 0.5;
const SIN = Math.sin((35 * Math.PI) / 180);
const COS = Math.cos((35 * Math.PI) / 180);
/** 砲口位置 [前方, 高度, 左右]；兩個代表雙管 */
const MUZZLE = {
  mg1: [[1.2, 0.98, 0]], mg2: [[1.24, 0.96, 0.15], [1.24, 0.96, -0.15]], mg3: [[1.36, 0.98, 0]],
  light1: [[0.2, 1.52, 0]], light2: [[0.22, 1.54, 0]], light3: [[0.22, 1.4, 0.24], [0.22, 1.4, -0.24]],
  fire1: [[1.02, 0.98, 0]], fire2: [[1.16, 0.98, 0]], fire3: [[1.26, 0.96, 0.15], [1.26, 0.96, -0.15]],
};
/** 沒有敵人時面向屍潮來的方向（右上） */
export const REST = -0.4;
export const TURRET_RANGE = { mg: 30, fire: 13, light: 46 };

const cache = new Map();
const pic = (k) => { if (!cache.has(k)) { const i = new Image(); i.src = pdArt(k); cache.set(k, i); } return cache.get(k); };
export const isTurret = (t) => t in TURRET_RANGE;
export const turretKey = (s) => `${s.t}${Math.max(1, Math.min(3, s.lv))}`;

/** 畫面上的位移換算成砲身角度；tilt 為地面傾斜 */
export const angleTo = (dx, dy, tilt = 0) => Math.atan2((dy - dx * tilt) / SIN, dx);
/** 往目標角度轉，最多轉 max；回傳 [新角度, 還差多少] */
export function turnTo(a, to, max) {
  const d = ((((to - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  const step = Math.max(-max, Math.min(max, d));
  return [a + step, Math.abs(d) - Math.abs(step)];
}
/** 選目標：先守住原本的，倒下或離開射程才換；優先打正在受傷的、較少人打的、較近的 */
export function pickTarget(foes, x, y, range, keepId, taken = {}) {
  const dist = (f) => Math.hypot(f.x - x, f.y - y);
  const near = foes.filter((f) => dist(f) <= range);
  const hurt = near.some((f) => f.hp < 1);
  const keep = near.find((f) => f.id === keepId);
  if (keep && (keep.hp < 1 || !hurt)) return keep;
  return near.sort((a, b) => (a.hp < 1 ? 0 : 1) - (b.hp < 1 ? 0 : 1) || (taken[a.id] || 0) - (taken[b.id] || 0) || dist(a) - dist(b))[0] || null;
}
/** 第 n 支砲管的砲口在畫面上的位置 */
export function muzzleAt(key, n, a, x, y, s, tilt) {
  const [f, h, w] = MUZZLE[key][n % MUZZLE[key].length];
  const u = f * Math.cos(a) - w * Math.sin(a);
  const v = f * Math.sin(a) + w * Math.cos(a);
  return [x + u * s, y + (v * SIN - h * COS) * s + u * s * tilt];
}
export function drawTurret(ctx, key, a, x, y, s, tilt, kick = 0) {
  const b = pic(`tur-${key}-b`); const h = pic(`tur-${key}-h`);
  if (!b.naturalWidth || !h.naturalWidth) return;
  const w = SPAN * s; const top = -MID * COS * s - w / 2; const z = h.naturalWidth / 8;
  const f = ((Math.round((a / TAU) * FRAMES) % FRAMES) + FRAMES) % FRAMES;
  ctx.save();
  ctx.transform(1, tilt, 0, 1, x, y);
  ctx.drawImage(b, -w / 2, top, w, w);
  ctx.drawImage(h, (f % 8) * z, Math.floor(f / 8) * z, z, z, -w / 2 - Math.cos(a) * kick * s, top - Math.sin(a) * SIN * kick * s, w, w);
  ctx.restore();
}

/** 預先畫好的光點（比每幀建立漸層快很多） */
const glows = new Map();
function glow(rgb) {
  if (!glows.has(rgb)) {
    const c = document.createElement('canvas'); c.width = 48; c.height = 48;
    const x = c.getContext('2d'); const g = x.createRadialGradient(24, 24, 0, 24, 24, 24);
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.45, `rgba(${rgb},.55)`); g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g; x.fillRect(0, 0, 48, 48); glows.set(rgb, c);
  }
  return glows.get(rgb);
}
const dot = (ctx, rgb, x, y, r, al) => { ctx.globalAlpha = Math.max(0, Math.min(1, al)); ctx.drawImage(glow(rgb), x - r, y - r, r * 2, r * 2); };

/** 機槍：曳光彈、槍口火光、命中火花、彈殼；shot 為第幾發，age 為這一發經過的比例 */
export function drawGunfire(ctx, { lv, m, S, shot, age }, x, y, t) {
  const [mx, my] = m; const L = Math.hypot(x - mx, y - my) || 1; const ux = (x - mx) / L; const uy = (y - my) / L;
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  const n = lv >= 3 ? 3 : 2; const len = S * (lv >= 3 ? 0.9 : 0.6);
  for (let j = 0; j < n; j += 1) {
    const p0 = ((t / 170 + j / n) % 1) * L; const p1 = Math.min(L, p0 + len);
    [['#ff910066', 0.15], [lv >= 3 ? '#ffe0a0' : '#fff59d', 0.055]].forEach(([c, w]) => { ctx.strokeStyle = c; ctx.lineWidth = S * w; ctx.beginPath(); ctx.moveTo(mx + ux * p0, my + uy * p0); ctx.lineTo(mx + ux * p1, my + uy * p1); ctx.stroke(); });
  }
  if (age < 0.6) {
    const r = S * (0.24 + 0.1 * ((shot * 7) % 3)); const an = Math.atan2(uy, ux);
    dot(ctx, '255,170,50', mx + ux * r * 0.4, my + uy * r * 0.4, r * 1.7, 0.8);
    ctx.globalAlpha = 1; ctx.fillStyle = '#ffe082'; ctx.beginPath();
    for (let j = 0; j < 14; j += 1) { const th = (j / 14) * TAU; const q = (j % 2 ? 0.42 : 1) * r * (0.8 + 0.7 * Math.max(0, Math.cos(th))); ctx.lineTo(mx + Math.cos(th + an) * q, my + Math.sin(th + an) * q); }
    ctx.fill();
  }
  ctx.fillStyle = '#ffab40';
  for (let j = 0; j < 4; j += 1) { const e = (t / 160 + j * 0.27) % 1; ctx.globalAlpha = 1 - e; ctx.beginPath(); ctx.arc(x + Math.cos(j * 2.1 + shot) * e * S * 0.35, y - Math.abs(Math.sin(j * 1.7 + shot)) * e * S * 0.35, S * 0.035, 0, 7); ctx.fill(); }
  ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#e0b04a';
  const bx = mx - ux * S * 1.1; const by = my - uy * S * 1.1;
  [0, 0.5].forEach((o) => { const w = (t / 420 + o) % 1; ctx.globalAlpha = 1 - w; ctx.fillRect(bx - uy * w * S * 0.7, by + ux * w * S * 0.3 - Math.sin(w * Math.PI) * S * 0.5 + w * S * 0.5, S * 0.07, S * 0.035); });
  ctx.restore();
}

/** 火焰噴射器：從砲口連到目標的火舌 */
export function drawFlame(ctx, { m, S }, x, y, t, seed = 0) {
  const [mx, my] = m; const L = Math.max(S * 1.5, Math.hypot(x - mx, y - my) * 1.08); const an = Math.atan2(y - my, x - mx);
  const ux = Math.cos(an); const uy = Math.sin(an);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  // 噴口的火柱，讓火舌和砲口連在一起
  const rc = S * 0.05; const L2 = L * 0.42; const rw = S * 0.13;
  const g = ctx.createLinearGradient(mx, my, mx + ux * L2, my + uy * L2);
  g.addColorStop(0, 'rgba(255,236,170,.9)'); g.addColorStop(0.5, 'rgba(255,180,60,.6)'); g.addColorStop(1, 'rgba(255,130,30,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(mx - uy * rc, my + ux * rc); ctx.lineTo(mx + ux * L2 - uy * rw, my + uy * L2 + ux * rw); ctx.lineTo(mx + ux * L2 + uy * rw, my + uy * L2 - ux * rw); ctx.lineTo(mx + uy * rc, my - ux * rc); ctx.fill();
  const n = 34;
  for (let j = 0; j < n; j += 1) {
    const u = ((t / 520 + j / n + seed * 0.02) % 1) ** 1.25;
    const wob = Math.sin(j * 5.3 + t / 90) * u * S * 0.2;
    const r = S * (0.12 + u * 0.36) * (u > 0.85 ? (1 - u) / 0.15 : 1);
    if (r > 0.1) dot(ctx, u < 0.22 ? '255,240,180' : u < 0.58 ? '255,172,40' : '255,88,20', mx + ux * u * L - uy * wob, my + uy * u * L + ux * wob - u * u * S * 0.12, r, 0.7 - u * 0.3);
  }
  ctx.restore();
}

/** 探照燈：地上的光圈（畫在殭屍底下） */
export function drawSpot(ctx, x, y, r, tilt, t) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.transform(1, tilt * 0.3, 0, 0.56, x, y);
  dot(ctx, '255,240,180', 0, 0, r * 1.25, 0.5 + 0.04 * Math.sin(t / 60)); dot(ctx, '255,250,220', 0, 0, r * 0.75, 0.35);
  ctx.restore();
}
/** 探照燈光束：從燈口散開到光圈 */
export function drawBeam(ctx, [mx, my], x, y, r, S) {
  const L = Math.hypot(x - mx, y - my) || 1; const nx = -(y - my) / L; const ny = (x - mx) / L; const w = S * 0.17;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  [1, 0.55].forEach((q) => {
    const g = ctx.createLinearGradient(mx, my, x, y);
    g.addColorStop(0, 'rgba(255,246,205,.36)'); g.addColorStop(0.35, 'rgba(255,240,180,.15)'); g.addColorStop(1, 'rgba(255,235,160,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(mx + nx * w * q, my + ny * w * q); ctx.lineTo(x + nx * r * q, y + ny * r * q * 0.8); ctx.lineTo(x - nx * r * q, y - ny * r * q * 0.8); ctx.lineTo(mx - nx * w * q, my - ny * w * q); ctx.fill();
  });
  dot(ctx, '255,250,215', mx, my, S * 0.3, 0.55);
  ctx.restore();
}
