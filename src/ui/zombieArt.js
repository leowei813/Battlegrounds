/**
 * v19.4：等角立體方塊風殭屍圖案（面朝右前方，賽道往右跑）。
 */
//：box 清單 → 體素 → 等角投影，三面明暗
// 座標：x = 角色左右，y = 前後（+y 朝前，面向左下），z = 高
const sh = (hex, f) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return `rgb(${c.join(',')})`;
};
function vox(boxes) {
  const m = new Map();
  for (const [x0, y0, z0, w, d, h, c] of boxes)
    for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + d; y++) for (let z = z0; z < z0 + h; z++) m.set(`${x},${y},${z}`, c);
  return m;
}
function render(boxes0, px, glow) {
  // 面朝右前方（賽道往右跑）：交換 x / y，讓臉落在右側面
  const boxes = boxes0.map(([x, y, z, w, d, h, c]) => [y, -x - w, z, d, w, h, c]);
  const m = vox(boxes);
  const cw = 5, ch = 2.9, hz = 5.6;
  const P = (x, y, z) => [(x - y) * cw, (x + y) * ch - z * hz];
  const list = [...m.entries()].map(([k, c]) => [...k.split(',').map(Number), c]).sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]) || a[2] - b[2]);
  let out = '', minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  const poly = (pts, fill) => {
    for (const [X, Y] of pts) { minX = Math.min(minX, X); maxX = Math.max(maxX, X); minY = Math.min(minY, Y); maxY = Math.max(maxY, Y); }
    out += `<polygon points="${pts.map((p) => p.map((v) => v.toFixed(2)).join(',')).join(' ')}" fill="${fill}" stroke="${fill}" stroke-width=".35"/>`;
  };
  for (const [x, y, z, c] of list) {
    const has = (dx, dy, dz) => m.has(`${x + dx},${y + dy},${z + dz}`);
    if (!has(0, 0, 1)) poly([P(x, y, z + 1), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)], sh(c, 1.12));
    if (!has(1, 0, 0)) poly([P(x + 1, y, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x + 1, y, z + 1)], sh(c, 0.88));
    if (!has(0, 1, 0)) poly([P(x, y + 1, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)], sh(c, 0.62));
  }
  // 腳下光圈（品級色）
  const xs = list.map((v) => v[0]), ys = list.map((v) => v[1]);
  const cx = (Math.min(...xs) + Math.max(...xs) + 1) / 2, cy = (Math.min(...ys) + Math.max(...ys) + 1) / 2;
  const [gx, gy] = P(cx, cy, 0);
  const g = `<ellipse cx="${gx}" cy="${gy}" rx="34" ry="19" fill="${glow}" opacity=".28"/><ellipse cx="${gx}" cy="${gy}" rx="22" ry="12" fill="${glow}" opacity=".35"/>`;
  minY = Math.min(minY, gy - 19); maxY = Math.max(maxY, gy + 19); minX = Math.min(minX, gx - 34); maxX = Math.max(maxX, gx + 34);
  const W = maxX - minX + 4, H = maxY - minY + 4;
  const s = px / Math.max(W, H);
  return `<svg viewBox="${minX - 2} ${minY - 2} ${W} ${H}" width="${(W * s).toFixed(0)}" height="${(H * s).toFixed(0)}">${g}${out}</svg>`;
}
// 共用部件
const legs = (pant, shoe, x1 = 1, x2 = 4, y1 = 1, y2 = 1, hgt = 6) => [[x1, y1, 0, 2, 2, 1, shoe], [x1, y1, 1, 2, 2, hgt - 1, pant], [x2, y2, 0, 2, 2, 1, shoe], [x2, y2, 1, 2, 2, hgt - 1, pant]];
const face = (x, z, eye, y, skin, w = 6) => [[x + 1, y, z, 1, 1, 1, eye], [x + w - 2, y, z, 1, 1, 1, eye]];
const M = {
  walker: () => [
    ...legs('#5b6b3a', '#4a3020'),
    [0, 0, 6, 7, 4, 6, '#7c93a6'], [3, 3, 8, 1, 1, 1, '#8b1a1a'], [0, 3, 6, 1, 1, 1, '#5d7387'], [6, 3, 6, 1, 1, 1, '#5d7387'],
    [-1, 1, 10, 1, 6, 2, '#8fc25a'], [7, 1, 10, 1, 6, 2, '#8fc25a'],
    [0, 0, 12, 7, 5, 6, '#9ccc65'], [0, 0, 18, 7, 5, 1, '#556b2f'], [2, 0, 18, 2, 2, 1, '#9ccc65'],
    ...face(0, 15, '#fff176', 4), [5, 4, 15, 1, 1, 1, '#d32f2f'], [2, 4, 13, 3, 1, 1, '#3b0a0a'], [3, 4, 13, 1, 1, 1, '#f3ecd2'],
  ],
  infected: () => [
    [1, 3, 0, 2, 2, 1, '#eeeeee'], [1, 3, 1, 2, 2, 5, '#455a64'], [4, -1, 0, 2, 2, 1, '#eeeeee'], [4, -1, 1, 2, 2, 3, '#455a64'], [4, 0, 4, 2, 2, 2, '#455a64'],
    [0, 0, 6, 7, 4, 6, '#ef6c00'], [2, 3, 9, 1, 1, 1, '#8b1a1a'],
    [-1, 2, 9, 1, 5, 2, '#c5e1a5'], [7, -3, 9, 1, 4, 2, '#c5e1a5'],
    [0, 1, 12, 7, 5, 6, '#c5e1a5'], [0, 1, 18, 7, 5, 1, '#5d4037'],
    ...face(0, 15, '#ff1744', 5), [2, 5, 13, 3, 1, 1, '#3b0a0a'],
  ],
  tank: () => [
    ...legs('#4e342e', '#2b1d14', 1, 6, 1, 1, 6),
    [-1, -1, 6, 11, 6, 9, '#795548'], [1, 4, 10, 2, 1, 2, '#8b1a1a'], [-1, 4, 8, 11, 1, 1, '#5d4037'],
    [-3, 0, 8, 2, 4, 7, '#7cb342'], [10, 0, 8, 2, 4, 7, '#7cb342'], [-4, 0, 5, 3, 4, 3, '#689f38'], [10, 0, 5, 3, 4, 3, '#689f38'],
    [2, 1, 15, 5, 4, 4, '#8bc34a'], [2, 1, 19, 5, 4, 1, '#4e5d2c'],
    [3, 4, 17, 1, 1, 1, '#ff8f00'], [5, 4, 17, 1, 1, 1, '#ff8f00'], [3, 4, 15, 3, 1, 1, '#3b0a0a'],
  ],
  berserker: () => [
    ...legs('#37474f', '#1b1b1b'),
    [0, 0, 6, 7, 4, 6, '#c62828'], [2, 3, 7, 1, 1, 3, '#7f0000'], [5, 3, 9, 1, 1, 2, '#7f0000'],
    [-1, 1, 10, 1, 2, 7, '#ef9a9a'], [7, 1, 10, 1, 2, 7, '#ef9a9a'], [-2, 1, 16, 1, 2, 2, '#ef9a9a'], [8, 1, 16, 1, 2, 2, '#ef9a9a'],
    [0, 0, 12, 7, 5, 6, '#f4a29a'], [1, 0, 18, 1, 4, 2, '#3e2723'], [3, 0, 18, 1, 4, 3, '#3e2723'], [5, 0, 18, 1, 4, 2, '#3e2723'],
    ...face(0, 15, '#ffd600', 4), [1, 4, 16, 2, 1, 1, '#1b1b1b'], [4, 4, 16, 2, 1, 1, '#1b1b1b'],
    [1, 4, 13, 5, 1, 1, '#fffde7'], [2, 4, 12, 3, 1, 1, '#3b0a0a'],
  ],
  climber: () => [
    [0, 1, 0, 2, 3, 1, '#3e2723'], [0, 1, 1, 2, 2, 3, '#6d4c41'], [5, 1, 0, 2, 3, 1, '#3e2723'], [5, 1, 1, 2, 2, 3, '#6d4c41'],
    [0, 0, 4, 7, 5, 5, '#00897b'], [4, 4, 6, 1, 1, 1, '#8b1a1a'],
    [-1, 2, 3, 1, 1, 6, '#9ccc65'], [-1, 3, 0, 1, 4, 3, '#9ccc65'], [-1, 6, 0, 1, 2, 1, '#33691e'],
    [7, 2, 3, 1, 1, 6, '#9ccc65'], [7, 3, 0, 1, 4, 3, '#9ccc65'], [7, 6, 0, 1, 2, 1, '#33691e'],
    [0, 2, 9, 7, 5, 6, '#aed581'], [0, 2, 15, 7, 5, 1, '#33402a'],
    ...face(0, 12, '#ff6f00', 6), [2, 6, 10, 3, 1, 1, '#3b0a0a'],
  ],
  night: () => [
    ...legs('#212121', '#0b0b0b'),
    [-6, 0, 8, 6, 1, 6, '#4527a0'], [-8, 0, 10, 2, 1, 5, '#311b92'], [-5, 0, 7, 3, 1, 1, '#311b92'],
    [7, 0, 8, 6, 1, 6, '#4527a0'], [13, 0, 10, 2, 1, 5, '#311b92'], [10, 0, 7, 3, 1, 1, '#311b92'],
    [0, 0, 6, 7, 4, 6, '#512da8'], [3, 3, 6, 1, 1, 6, '#b39ddb'],
    [0, 0, 12, 7, 5, 6, '#90a4ae'], [0, 1, 18, 1, 2, 3, '#78909c'], [6, 1, 18, 1, 2, 3, '#78909c'],
    ...face(0, 15, '#00e5ff', 4), [2, 4, 13, 3, 1, 1, '#263238'], [2, 4, 12, 1, 1, 1, '#ffffff'], [4, 4, 12, 1, 1, 1, '#ffffff'],
  ],
  mutant: () => [
    ...legs('#4a148c', '#1b1b1b'),
    [0, 0, 6, 7, 4, 6, '#8e24aa'], [1, 3, 8, 2, 1, 2, '#76ff03'], [5, 3, 10, 1, 1, 1, '#76ff03'],
    [-1, 1, 10, 1, 5, 2, '#ba68c8'],
    [7, 1, 10, 2, 2, 2, '#f48fb1'], [8, 2, 8, 2, 2, 2, '#f48fb1'], [9, 3, 6, 2, 2, 2, '#ec407a'], [10, 4, 4, 2, 2, 2, '#f48fb1'], [11, 5, 2, 2, 2, 2, '#ec407a'],
    [0, 0, 12, 7, 5, 6, '#ba68c8'], [4, 1, 18, 4, 4, 3, '#ce93d8'], [5, 4, 19, 2, 1, 1, '#ffd600'],
    ...face(0, 15, '#64dd17', 4), [2, 4, 13, 3, 1, 1, '#3b0a0a'],
  ],
  armored: () => [
    ...legs('#546e7a', '#212121'), [1, 2, 2, 2, 1, 2, '#b0bec5'], [4, 2, 2, 2, 1, 2, '#b0bec5'],
    [-1, -1, 6, 9, 5, 7, '#90a4ae'], [-1, 3, 8, 9, 1, 1, '#607d8b'], [-1, 3, 11, 9, 1, 1, '#607d8b'], [1, 3, 9, 1, 1, 1, '#eceff1'], [5, 3, 9, 1, 1, 1, '#eceff1'],
    [-3, -1, 12, 3, 5, 2, '#b0bec5'], [7, -1, 12, 3, 5, 2, '#b0bec5'],
    [-2, 0, 8, 1, 3, 4, '#8bc34a'], [8, 0, 8, 1, 3, 4, '#8bc34a'],
    [0, 0, 13, 7, 5, 5, '#8bc34a'], [-1, -1, 16, 9, 6, 3, '#607d8b'], [0, 0, 19, 7, 5, 1, '#78909c'],
    [0, 4, 15, 7, 1, 1, '#1c262b'], [1, 4, 15, 1, 1, 1, '#ff1744'], [5, 4, 15, 1, 1, 1, '#ff1744'],
  ],
  // v19.9：屍潮變種
  exploder: () => [
    ...legs('#5d4037', '#2b1d14', 1, 6, 1, 1, 5),
    [-1, -1, 5, 10, 7, 8, '#ff8f00'], [0, 0, 4, 8, 5, 1, '#ef6c00'], [0, 0, 13, 8, 5, 1, '#ef6c00'],
    [1, 5, 7, 1, 1, 3, '#ffeb3b'], [4, 5, 6, 1, 1, 2, '#ffeb3b'], [6, 5, 9, 1, 1, 3, '#ffeb3b'], [3, 5, 11, 2, 1, 1, '#fff59d'],
    [-2, 1, 9, 1, 3, 3, '#aed581'], [9, 1, 9, 1, 3, 3, '#aed581'],
    [1, 1, 14, 6, 4, 5, '#aed581'], [1, 1, 19, 6, 4, 1, '#4e5d2c'],
    [2, 4, 16, 1, 1, 1, '#ff1744'], [5, 4, 16, 1, 1, 1, '#ff1744'], [3, 4, 14, 2, 1, 1, '#3b0a0a'],
  ],
  screamer: () => [
    ...legs('#880e4f', '#1b1b1b', 1, 4, 1, 1, 7),
    [1, 0, 7, 5, 4, 6, '#f06292'], [2, 3, 9, 1, 1, 2, '#880e4f'],
    [0, 1, 12, 1, 2, 2, '#f8bbd0'], [6, 1, 12, 1, 2, 2, '#f8bbd0'], [-1, 1, 14, 1, 2, 4, '#f8bbd0'], [7, 1, 14, 1, 2, 4, '#f8bbd0'],
    [0, 0, 13, 7, 5, 7, '#f8bbd0'], [-1, 0, 17, 1, 5, 4, '#424242'], [7, 0, 17, 1, 5, 4, '#424242'], [0, 0, 20, 7, 5, 1, '#424242'],
    ...face(0, 18, '#ffffff', 4), [2, 4, 13, 3, 1, 4, '#3b0a0a'], [2, 4, 16, 3, 1, 1, '#fffde7'],
    [9, 2, 15, 1, 1, 1, '#ff80ab'], [10, 2, 17, 1, 1, 1, '#ff80ab'], [9, 2, 19, 1, 1, 1, '#ff80ab'],
  ],
  breaker: () => [
    ...legs('#3e2723', '#1b1b1b', 1, 5, 1, 1, 6),
    [0, 0, 6, 8, 5, 7, '#6d4c41'], [0, 4, 9, 8, 1, 1, '#4e342e'],
    [-2, 1, 9, 2, 3, 4, '#9ccc65'], [-3, 1, 5, 3, 3, 4, '#8d6e63'],
    [8, 1, 10, 2, 3, 3, '#9ccc65'], [10, 2, 11, 1, 1, 8, '#795548'], [9, 1, 19, 4, 4, 3, '#9e9e9e'], [9, 1, 22, 4, 4, 1, '#bdbdbd'],
    [1, 0, 13, 6, 5, 5, '#9ccc65'], [1, 0, 18, 6, 5, 1, '#3e2723'],
    ...face(1, 16, '#ffab00', 4), [2, 4, 14, 3, 1, 1, '#3b0a0a'],
  ],
};
/** v19.9：敵人 → 方塊造型（屍潮、地圖用；Boss 沿用相近造型） */
export const ENEMY_ART = {
  walker: 'walker', infected: 'infected', berserker: 'berserker', mutant: 'mutant', nightStalker: 'night',
  exploder: 'exploder', armored: 'armored', screamer: 'screamer', breaker: 'breaker', climber: 'climber',
  tankBoss: 'tank', witchBoss: 'screamer', generalBoss: 'armored',
};
const cache = new Map();
/** 殭屍圖案 SVG 字串（glow：腳下光圈顏色，通常是品級色） */
export function zombieSvg(sp, px = 72, glow = '#9e9e9e') {
  const k = `${sp}|${px}|${glow}`;
  if (!cache.has(k)) cache.set(k, render((M[sp] || M.walker)(), px, glow));
  return cache.get(k);
}

const imgCache = new Map();
/** 圖案的 data URL（給 <img> 或 canvas 使用） */
export function zombieDataUrl(sp, px = 72, glow = '#9e9e9e') {
  const k = `${sp}|${px}|${glow}`;
  if (!imgCache.has(k)) {
    const svg = zombieSvg(sp, px, glow).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    imgCache.set(k, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }
  return imgCache.get(k);
}
/** 用 <img> 顯示（圖案很多小方塊，用圖片比較省效能） */
export function zombieImg(sp, px = 72, glow = '#9e9e9e', cls = '') {
  return `<img class="zb-img ${cls}" src="${zombieDataUrl(sp, px, glow)}" alt="" width="${px}" draggable="false">`;
}
