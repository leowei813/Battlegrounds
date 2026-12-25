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
  // v19.10：世界 BOSS（屍王）
  wb0: () => [ // 骷髏王
    [-1, -1, 7, 10, 1, 11, '#6a1b9a'], [-1, -1, 6, 10, 1, 1, '#4a148c'],
    ...legs('#e0e0d1', '#5d4037', 1, 5, 1, 1, 7),
    [0, 0, 7, 8, 4, 1, '#cfcfc0'], [3, 1, 8, 2, 2, 3, '#e0e0d1'],
    [0, 0, 11, 8, 4, 5, '#e8e8da'], [0, 3, 12, 8, 1, 1, '#3e2723'], [0, 3, 14, 8, 1, 1, '#3e2723'], [3, 3, 11, 2, 1, 5, '#e8e8da'],
    [-2, 1, 10, 2, 2, 6, '#e0e0d1'], [8, 1, 10, 2, 2, 6, '#e0e0d1'], [10, 2, 6, 1, 1, 13, '#ffb300'], [9, 1, 19, 3, 3, 2, '#ff1744'],
    [1, 0, 16, 6, 5, 6, '#f5f5e9'], [2, 4, 18, 1, 1, 2, '#1b1b1b'], [5, 4, 18, 1, 1, 2, '#1b1b1b'], [2, 4, 19, 1, 1, 1, '#ff1744'], [5, 4, 19, 1, 1, 1, '#ff1744'],
    [2, 4, 16, 4, 1, 1, '#1b1b1b'], [3, 4, 16, 1, 1, 1, '#f5f5e9'],
    [1, 0, 22, 6, 5, 1, '#ffb300'], [1, 4, 23, 1, 1, 2, '#ffca28'], [3, 4, 23, 2, 1, 2, '#ffca28'], [6, 4, 23, 1, 1, 2, '#ffca28'], [1, 0, 23, 1, 1, 2, '#ffca28'], [6, 0, 23, 1, 1, 2, '#ffca28'], [3, 4, 22, 2, 1, 1, '#e040fb'],
  ],
  wb1: () => [ // 巨像屍王
    [0, 0, 0, 4, 4, 8, '#4e342e'], [7, 0, 0, 4, 4, 8, '#4e342e'], [0, 0, 0, 4, 5, 1, '#212121'], [7, 0, 0, 4, 5, 1, '#212121'],
    [-1, -1, 8, 13, 7, 10, '#7cb342'], [3, 5, 10, 1, 1, 6, '#33691e'], [2, 5, 12, 3, 1, 1, '#33691e'], [2, 5, 15, 3, 1, 1, '#33691e'], [7, 5, 12, 2, 1, 3, '#b71c1c'],
    [-1, 5, 16, 13, 1, 1, '#9e9e9e'], [-1, -1, 16, 1, 7, 1, '#9e9e9e'],
    [-4, 0, 9, 3, 5, 9, '#689f38'], [12, 0, 9, 3, 5, 9, '#689f38'], [-5, 0, 4, 4, 5, 5, '#558b2f'], [12, 0, 4, 4, 5, 5, '#558b2f'],
    [3, 1, 18, 5, 5, 5, '#8bc34a'], [4, 5, 20, 1, 1, 1, '#ffeb3b'], [6, 5, 20, 1, 1, 1, '#ffeb3b'], [4, 5, 18, 3, 1, 1, '#3b0a0a'], [3, 1, 22, 5, 5, 1, '#616161'],
  ],
  wb2: () => [ // 惡鬼
    ...legs('#4a0000', '#1b1b1b', 1, 5, 1, 1, 7), [3, -3, 6, 1, 3, 1, '#b71c1c'], [3, -4, 7, 1, 1, 3, '#b71c1c'], [2, -5, 10, 3, 1, 1, '#b71c1c'],
    [0, 0, 7, 8, 5, 7, '#c62828'], [1, 4, 11, 2, 1, 2, '#8e0000'], [5, 4, 11, 2, 1, 2, '#8e0000'], [3, 4, 8, 2, 1, 2, '#8e0000'],
    [-2, 1, 9, 2, 3, 5, '#d32f2f'], [8, 1, 9, 2, 3, 5, '#d32f2f'], [-2, 2, 8, 2, 3, 1, '#212121'], [8, 2, 8, 2, 3, 1, '#212121'],
    [-4, 0, 12, 2, 1, 5, '#4a0000'], [-6, 0, 14, 2, 1, 4, '#4a0000'], [10, 0, 12, 2, 1, 5, '#4a0000'], [12, 0, 14, 2, 1, 4, '#4a0000'],
    [1, 0, 14, 6, 5, 6, '#e53935'], [0, 1, 19, 1, 2, 3, '#fff8e1'], [-1, 1, 21, 1, 2, 2, '#fff8e1'], [7, 1, 19, 1, 2, 3, '#fff8e1'], [8, 1, 21, 1, 2, 2, '#fff8e1'],
    [2, 4, 17, 1, 1, 1, '#ffeb3b'], [5, 4, 17, 1, 1, 1, '#ffeb3b'], [2, 4, 15, 4, 1, 1, '#1b1b1b'], [2, 4, 15, 1, 1, 1, '#fffde7'], [5, 4, 15, 1, 1, 1, '#fffde7'],
  ],
  wb3: () => [ // 巨猿屍
    [1, 0, 0, 3, 3, 5, '#3e2723'], [6, 0, 0, 3, 3, 5, '#3e2723'],
    [0, -1, 5, 10, 6, 9, '#4e342e'], [2, 4, 7, 6, 1, 5, '#8d6e63'], [6, 4, 10, 2, 1, 2, '#b71c1c'], [1, -1, 12, 3, 2, 2, '#9ccc65'],
    [-3, 1, 4, 3, 4, 10, '#5d4037'], [10, 1, 4, 3, 4, 10, '#5d4037'], [-3, 2, 0, 3, 4, 4, '#3e2723'], [10, 2, 0, 3, 4, 4, '#3e2723'],
    [2, 2, 12, 6, 5, 5, '#5d4037'], [3, 6, 12, 4, 1, 4, '#9ccc65'], [3, 6, 14, 1, 1, 1, '#ff1744'], [6, 6, 14, 1, 1, 1, '#ff1744'], [3, 6, 15, 4, 1, 1, '#3e2723'], [4, 6, 12, 2, 1, 1, '#3b0a0a'],
  ],
  wb4: () => [ // 觸手母體
    [-4, 1, 0, 4, 2, 2, '#7b1fa2'], [9, 1, 0, 4, 2, 2, '#7b1fa2'], [3, -4, 0, 2, 4, 2, '#7b1fa2'], [3, 6, 0, 2, 4, 2, '#7b1fa2'],
    [-6, 1, 1, 2, 2, 2, '#ce93d8'], [13, 1, 1, 2, 2, 2, '#ce93d8'], [3, 10, 1, 2, 2, 2, '#ce93d8'],
    [-1, -1, 2, 11, 8, 9, '#8e24aa'], [0, 0, 11, 9, 6, 3, '#ab47bc'], [2, 1, 14, 5, 4, 1, '#ba68c8'],
    [1, 6, 4, 2, 1, 1, '#76ff03'], [8, 6, 9, 1, 1, 1, '#76ff03'], [0, 2, 11, 1, 1, 1, '#76ff03'],
    [5, 6, 6, 2, 1, 2, '#fff59d'], [6, 6, 7, 1, 1, 1, '#1b1b1b'], [1, 6, 8, 2, 1, 2, '#fff59d'], [1, 6, 9, 1, 1, 1, '#1b1b1b'], [4, 6, 10, 2, 1, 1, '#fff59d'], [4, 6, 10, 1, 1, 1, '#1b1b1b'],
    [3, 6, 3, 4, 1, 2, '#3b0a0a'], [3, 6, 4, 1, 1, 1, '#ffffff'], [6, 6, 4, 1, 1, 1, '#ffffff'],
    [9, 0, 10, 2, 2, 3, '#9c27b0'], [10, 1, 13, 2, 2, 3, '#ba68c8'], [11, 2, 16, 2, 2, 2, '#ce93d8'], [-2, 2, 10, 2, 2, 4, '#9c27b0'], [-3, 3, 14, 2, 2, 2, '#ce93d8'],
  ],
  wb5: () => [ // 屍化巨獸
    [1, 0, 0, 3, 3, 6, '#556b2f'], [6, 0, 0, 3, 3, 6, '#556b2f'], [1, 3, 0, 3, 1, 1, '#eeeeee'], [6, 3, 0, 3, 1, 1, '#eeeeee'],
    [0, -4, 6, 10, 10, 7, '#689f38'], [0, -2, 8, 1, 4, 3, '#ffcdd2'], [0, -1, 8, 1, 1, 3, '#b71c1c'],
    [4, -3, 13, 2, 1, 2, '#cfd8dc'], [4, -1, 13, 2, 1, 3, '#cfd8dc'], [4, 1, 13, 2, 1, 3, '#cfd8dc'], [4, 3, 13, 2, 1, 2, '#cfd8dc'],
    [3, -9, 7, 4, 5, 3, '#689f38'], [4, -12, 8, 2, 3, 2, '#558b2f'],
    [2, 6, 10, 6, 4, 5, '#7cb342'], [0, 6, 8, 1, 2, 2, '#7cb342'], [9, 6, 8, 1, 2, 2, '#7cb342'],
    [1, 9, 8, 8, 6, 2, '#7cb342'], [1, 9, 12, 8, 6, 5, '#8bc34a'], [1, 9, 10, 8, 3, 2, '#7cb342'],
    [2, 14, 15, 1, 1, 1, '#ff1744'], [6, 14, 15, 1, 1, 1, '#ff1744'],
    [1, 12, 10, 8, 3, 2, '#3b0a0a'], [2, 14, 11, 1, 1, 1, '#ffffff'], [4, 14, 11, 1, 1, 1, '#ffffff'], [6, 14, 11, 1, 1, 1, '#ffffff'], [3, 14, 10, 1, 1, 1, '#ffffff'], [5, 14, 10, 1, 1, 1, '#ffffff'],
  ],
  wb6: () => [ // 屍蛛女王
    ...[-3, -1, 1, 3].flatMap((yy) => [[-4, yy, 7, 4, 1, 1, '#424242'], [-5, yy, 0, 1, 1, 8, '#424242'], [8, yy, 7, 4, 1, 1, '#424242'], [12, yy, 0, 1, 1, 8, '#424242']]),
    [0, -7, 3, 9, 7, 7, '#212121'], [3, -5, 10, 3, 3, 1, '#d50000'], [4, -5, 10, 1, 3, 1, '#ff5252'],
    [1, 0, 4, 7, 5, 5, '#311b92'], [2, 5, 5, 5, 3, 4, '#4527a0'],
    [2, 7, 7, 1, 1, 1, '#ff1744'], [4, 7, 8, 1, 1, 1, '#ff1744'], [6, 7, 7, 1, 1, 1, '#ff1744'], [3, 7, 6, 1, 1, 1, '#ff5252'], [5, 7, 6, 1, 1, 1, '#ff5252'],
    [3, 7, 3, 1, 1, 2, '#e0e0e0'], [5, 7, 3, 1, 1, 2, '#e0e0e0'],
    [2, 5, 9, 5, 3, 1, '#ffb300'], [2, 7, 10, 1, 1, 1, '#ffca28'], [4, 7, 10, 1, 1, 2, '#ffca28'], [6, 7, 10, 1, 1, 1, '#ffca28'],
  ],
  wb7: () => { // 屍眼：球體（半徑 5）＋前方虹膜＋下方觸手
    const out = [];
    for (let x = -5; x <= 5; x++) for (let y = -5; y <= 5; y++) for (let z = -5; z <= 5; z++) {
      const d = Math.hypot(x, y, z);
      if (d > 5.3) continue;
      let c = '#f5f5f5';
      if (y >= 3 && Math.hypot(x, z - 1) <= 2.6) c = Math.hypot(x, z - 1) <= 1.2 ? '#1b1b1b' : '#d50000';
      else if ((x === -4 && z % 3 === 0) || (z === 4 && x % 3 === 1) || (y === 4 && x === 4 && z < 0)) c = '#e53935';
      out.push([x + 5, y, z + 9, 1, 1, 1, c]);
    }
    out.push([4, 4, 12, 1, 1, 1, '#ffffff']);
    [[3, 0], [7, 1], [5, -3], [2, 3], [8, -2]].forEach(([x, y], k) => out.push([x, y, 0, 1, 1, 4 + (k % 2), k % 2 ? '#880e4f' : '#ad1457']));
    return out;
  },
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

/** v19.18：11 種殭屍與 8 種世界 BOSS 改用手繪圖（去背 webp）；方塊圖保留給測試與 AI 工具 */
export const ZOMBIE_ART = {
  walker: new URL('../assets/zombies/walker.webp', import.meta.url).href,
  infected: new URL('../assets/zombies/infected.webp', import.meta.url).href,
  tank: new URL('../assets/zombies/tank.webp', import.meta.url).href,
  berserker: new URL('../assets/zombies/berserker.webp', import.meta.url).href,
  climber: new URL('../assets/zombies/climber.webp', import.meta.url).href,
  night: new URL('../assets/zombies/night.webp', import.meta.url).href,
  mutant: new URL('../assets/zombies/mutant.webp', import.meta.url).href,
  armored: new URL('../assets/zombies/armored.webp', import.meta.url).href,
  exploder: new URL('../assets/zombies/exploder.webp', import.meta.url).href,
  screamer: new URL('../assets/zombies/screamer.webp', import.meta.url).href,
  breaker: new URL('../assets/zombies/breaker.webp', import.meta.url).href,
  wb0: new URL('../assets/zombies/wb0.webp', import.meta.url).href,
  wb1: new URL('../assets/zombies/wb1.webp', import.meta.url).href,
  wb2: new URL('../assets/zombies/wb2.webp', import.meta.url).href,
  wb3: new URL('../assets/zombies/wb3.webp', import.meta.url).href,
  wb4: new URL('../assets/zombies/wb4.webp', import.meta.url).href,
  wb5: new URL('../assets/zombies/wb5.webp', import.meta.url).href,
  wb6: new URL('../assets/zombies/wb6.webp', import.meta.url).href,
  wb7: new URL('../assets/zombies/wb7.webp', import.meta.url).href,
};
/** 手繪圖腳底位置（圖高的比例），畫布對齊用 */
const ART_FOOT = 0.93;

const artCanvas = new Map();
/** 畫布用：手繪圖＋腳下光圈，載入完成前回傳 null。glow 為 null 時不畫光圈 */
export function zombieArtCanvas(sp, glow = null) {
  const k = `${sp}|${glow}`;
  if (!artCanvas.has(k)) {
    if (typeof Image === 'undefined' || !ZOMBIE_ART[sp]) return null;
    const rec = { cv: null };
    artCanvas.set(k, rec);
    const im = new Image();
    im.onload = () => {
      const w = im.naturalWidth, h = im.naturalHeight;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const c = cv.getContext('2d');
      if (glow) {
        const rx = Math.min(w * 0.42, h * 0.3), ry = rx * 0.32, cy = h * ART_FOOT;
        c.save(); c.globalAlpha = 0.5; c.fillStyle = glow;
        c.beginPath(); c.ellipse(w / 2, cy, rx, ry, 0, 0, Math.PI * 2); c.fill(); c.restore();
      }
      c.drawImage(im, 0, 0);
      cv.foot = ART_FOOT;
      rec.cv = cv;
    };
    im.src = ZOMBIE_ART[sp];
  }
  return artCanvas.get(k).cv;
}

/** v19.25：動作圖（每種一條 5 格：站立、跨步一、跨步二、撲咬、倒地；面朝右） */
export const ZOMBIE_SHEET = {
  climber: new URL('../assets/zombies/act/climber.webp', import.meta.url).href,
  night: new URL('../assets/zombies/act/night.webp', import.meta.url).href,
  breaker: new URL('../assets/zombies/act/breaker.webp', import.meta.url).href,
};
const WALK = [0, 1, 0, 2];
/** v19.26：細緻動作圖（骨架產生，工具在 scripts/zombie-rig；尚未製作的種類沿用 5 格動作圖）。16 欄 × 4 列 */
export const ZOMBIE_FINE = {
  walker: new URL('../assets/zombies/fine/walker.webp', import.meta.url).href,
  infected: new URL('../assets/zombies/fine/infected.webp', import.meta.url).href,
  tank: new URL('../assets/zombies/fine/tank.webp', import.meta.url).href,
  berserker: new URL('../assets/zombies/fine/berserker.webp', import.meta.url).href,
  mutant: new URL('../assets/zombies/fine/mutant.webp', import.meta.url).href,
  armored: new URL('../assets/zombies/fine/armored.webp', import.meta.url).href,
  exploder: new URL('../assets/zombies/fine/exploder.webp', import.meta.url).href,
  screamer: new URL('../assets/zombies/fine/screamer.webp', import.meta.url).href,
};
const FINE = { w: 192, h: 156, x: 86, foot: 142, body: 112, walk: [0, 16], bite: [1, 10], fall: [2, 12], idle: [3, 8] };
/** 走路一個循環（兩步）的毫秒數 */
export const walkMs = (sp) => (sp === 'berserker' || sp === 'climber' ? 620 : sp === 'tank' ? 1050 : 880);
const CELL_W = 248, CELL_H = 216, CELL_FOOT = 200, BODY = 176;
const sheets = new Map();
/** 載入動作圖並預先縮成幾種大小（大量殭屍時省效能、縮小也不會鋸齒） */
function sheetOf(sp) {
  const fine = !!ZOMBIE_FINE[sp];
  const url = ZOMBIE_FINE[sp] || ZOMBIE_SHEET[sp];
  if (typeof Image === 'undefined' || !url) return null;
  if (!sheets.has(sp)) {
    const rec = { fine, lv: null };
    sheets.set(sp, rec);
    const im = new Image();
    im.onload = () => {
      const lv = [];
      let src = im;
      for (const k of [1, 0.5, 0.25]) {
        const cv = document.createElement('canvas');
        cv.width = im.naturalWidth * k; cv.height = im.naturalHeight * k;
        const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(src, 0, 0, cv.width, cv.height);
        lv.push([k, cv]); src = cv;
      }
      rec.lv = lv;
    };
    im.src = url;
  }
  const rec = sheets.get(sp);
  return rec.lv ? rec : null;
}
/**
 * 畫一隻有動作的殭屍：x、y 為腳底，h 為站立身高，dir 1 朝右、-1 朝左；還沒載入或沒有動作圖時回傳 false
 * act：walk／idle（p 為循環次數，取小數）、bite／fall（p 為 0～1 進度）
 */
export function drawZombie(c, sp, x, y, h, act = 'idle', p = 0, dir = 1) {
  const rec = sheetOf(sp);
  if (!rec) return false;
  const loop = act === 'walk' || act === 'idle';
  const q0 = loop ? ((p % 1) + 1) % 1 : Math.max(0, Math.min(0.9999, p));
  let W = CELL_W, H = CELL_H, X = CELL_W / 2, F = CELL_FOOT, B = BODY, col, row = 0;
  if (rec.fine) {
    ({ w: W, h: H, x: X, foot: F, body: B } = FINE);
    row = FINE[act][0]; col = Math.floor(q0 * FINE[act][1]);
  } else col = act === 'walk' ? WALK[Math.floor(q0 * 4)] : act === 'bite' ? 3 : act === 'fall' && q0 > 0.25 ? 4 : 0;
  const k = h / B;
  // 依畫布實際倍率挑圖（畫布解析度可能高於螢幕倍率，只看螢幕倍率會拿到太小的圖而模糊）
  const t = c.getTransform?.();
  const dpr = t ? Math.hypot(t.a, t.b) : (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  let use = rec.lv[0];
  for (const l of rec.lv) if (l[0] >= k * dpr * 0.95) use = l;
  const [q, cv] = use;
  c.save(); c.translate(x, y); if (dir < 0) c.scale(-1, 1);
  c.drawImage(cv, col * W * q, row * H * q, W * q, H * q, -X * k, -F * k, W * k, H * k);
  c.restore();
  return true;
}
/** 網頁元素用的動作圖（由 CSS 切換格子） */
export function zombieSprite(sp, h = 36, cls = '') {
  const fine = ZOMBIE_FINE[sp];
  return `<i class="${fine ? 'zb-fine' : 'zb-spr'} ${cls}" style="--zh:${h}px;--zt:${walkMs(sp)}ms;background-image:url(${fine || ZOMBIE_SHEET[sp] || ZOMBIE_SHEET.night})"></i>`;
}

const imgCache = new Map();
/** 圖案的 data URL（給 <img> 或 canvas 使用） */
export function zombieDataUrl(sp, px = 72, glow = '#9e9e9e') {
  if (ZOMBIE_ART[sp]) return ZOMBIE_ART[sp];
  const k = `${sp}|${px}|${glow}`;
  if (!imgCache.has(k)) {
    const svg = zombieSvg(sp, px, glow).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    imgCache.set(k, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }
  return imgCache.get(k);
}
/** 用 <img> 顯示（圖案很多小方塊，用圖片比較省效能） */
export function zombieImg(sp, px = 72, glow = '#9e9e9e', cls = '') {
  if (ZOMBIE_ART[sp]) return `<span class="zb-img zb-art ${cls}" style="--zw:${px}px;--zg:${glow}"><img src="${ZOMBIE_ART[sp]}" alt="" draggable="false"></span>`;
  return `<img class="zb-img ${cls}" src="${zombieDataUrl(sp, px, glow)}" alt="" width="${px}" draggable="false">`;
}
