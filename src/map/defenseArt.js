/**
 * v19.18：陣地防線的 2.5D 圖像（舊橋軍事基地、防禦設施、基地建築），沿用地圖圖示的繪圖工具。
 */
import { ART } from './poiIcons.js';

const { Scene, box, cyl, slab, tree, flag, faceRect, windows, smoke, carAt, rubble, lt, f1 } = ART;

function sandbag(S, x, y, z, w = 2.4, color = '#c8a96e') { box(S, { x, y, w, d: 1.6, h: 1.1, z, wall: color, roof: lt(color, 0.1) }); }
function wire(S, x0, x1, y, z, rr = 1.3) { const g = S.group(x1 + y + 40); for (let i = 0; i < 6; i += 1) { const a = x0 + ((x1 - x0) / 6) * (i + 0.5); const [cx, cy] = S.P(a, y, z); S.poly(g, null, 'none', { circle: [cx, cy, rr], deco: true, stroke: '#cfd8dc', sw: 0.6 }); } }

// ---- 防禦設施（可建造） ----
const FAC = {
  mg(S, x, y, z, lv) { box(S, { x: x - 1.6, y: y - 1.6, w: 3.2, d: 3.2, h: 1.6, z, wall: '#6d7b5a', roof: '#8a9a72', depth: x + y + 60 });
    box(S, { x: x - 1, y: y - 1, w: 2, d: 2, h: 1.4, z: z + 1.6, wall: '#455a64', roof: '#607d8b', depth: x + y + 60.1 });
    const g = S.group(x + y + 60.2); const [cx, cy] = S.P(x, y, z + 2.3); S.poly(g, [[cx, cy - 0.6], [cx + 6 + lv, cy - 2.4], [cx + 6 + lv, cy - 1.2], [cx, cy + 0.6]], '#263238');
    if (lv >= 2) sandbagRing(S, x, y, z); },
  fire(S, x, y, z, lv) { cyl(S, x - 0.8, y, 1.4, 4.4, '#f57c00', { band: '#bf360c', top: '#ffb74d', depth: x + y + 60, z });
    box(S, { x: x + 0.6, y: y - 0.5, w: 2.6, d: 1, h: 0.8, z: z + 2.4, wall: '#424242', depth: x + y + 60.1 });
    const g = S.group(x + y + 60.3); const [cx, cy] = S.P(x + 3.2, y, z + 2.8); S.poly(g, [[cx, cy - 0.8], [cx + 4, cy - 2.6], [cx + 6, cy - 0.4], [cx + 3.5, cy + 1.6]], '#ff7043', { op: 0.9 }); S.poly(g, [[cx, cy - 0.3], [cx + 3, cy - 1.2], [cx + 3.6, cy + 0.6]], '#fff176', { deco: true }); },
  spike(S, x, y, z, lv) { box(S, { x: x - 2.6, y: y - 2, w: 5.2, d: 4, h: 0.4, z, wall: '#795548', roof: '#8d6e63', depth: x + y + 55 }); const g = S.group(x + y + 55.1); const n = 2 + lv; for (let i = 0; i < n; i += 1) for (let j = 0; j < 2; j += 1) { const [bx, by] = S.P(x - 2 + (4 / (n - 1)) * i, y - 1 + j * 2, z + 0.4); S.poly(g, [[bx - 0.6, by], [bx, by - 2.8], [bx + 0.6, by]], '#cfd8dc'); } },
  mine(S, x, y, z, lv) { const g = S.group(x + y + 54); [[-1.8, -1], [1.4, -1.6], [0, 1.4], [2, 1.2], [-2, 1.6]].slice(0, 2 + lv).forEach(([dx, dy]) => { const [cx, cy] = S.P(x + dx, y + dy, z); S.ground.push([cx - 2, cy], [cx + 2, cy]); S.poly(g, null, '#556b2f', { ell: [cx, cy, 1.8, 0.9] }); S.poly(g, null, '#e53935', { circle: [cx, cy - 0.5, 0.45], deco: true }); }); },
  light(S, x, y, z, lv) { box(S, { x: x - 0.4, y: y - 0.4, w: 0.8, d: 0.8, h: 6, z, wall: '#546e7a', depth: x + y + 60 }); box(S, { x: x - 1.2, y: y - 1, w: 2.4, d: 2, h: 1.6, z: z + 6, wall: '#37474f', roof: '#546e7a', depth: x + y + 60.1 });
    const g = S.group(x + y + 60.2); const [cx, cy] = S.P(x + 1.2, y, z + 6.8); S.poly(g, null, '#fff59d', { circle: [cx, cy, 0.9] }); S.poly(g, [[cx, cy - 0.8], [cx + 9, cy + 1], [cx + 7, cy + 5]], '#fff59d', { deco: true, op: 0.35 }); },
  fence(S, x, y, z, lv) { const pts = [[-3, -1], [0, -1.3], [3, -1]]; pts.forEach(([dx, dy], i) => box(S, { x: x + dx - 0.3, y: y + dy - 0.3, w: 0.6, d: 0.6, h: 4, z, wall: '#455a64', depth: x + y + 55 + i * 0.01 }));
    const g = S.group(x + y + 55.5); [1.6, 2.6, 3.6].forEach((h) => { const q = pts.map(([dx, dy]) => S.P(x + dx, y + dy, z + h)); S.poly(g, null, '#4fc3f7', { d: `M${q.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' L')}`, line: true, sw: 0.6, deco: true }); });
    if (lv >= 2) { const [cx, cy] = S.P(x, y - 1.3, z + 4.4); S.poly(g, [[cx - 1, cy], [cx + 0.4, cy - 1.6], [cx, cy - 0.4], [cx + 1, cy - 0.6], [cx - 0.4, cy + 1.2], [cx, cy]], '#ffeb3b', { deco: true }); } },
};
function sandbagRing(S, x, y, z) { [[-2.6, 1.6], [-0.2, 1.6], [1.6, -0.6]].forEach(([dx, dy], i) => box(S, { x: x + dx, y: y + dy, w: 2.2, d: 1.2, h: 0.9, z, wall: '#c8a96e', roof: '#d7bd85', depth: x + y + 61 + i * 0.01 })); }
/** v19.18：設施與基地建築改用手繪圖（去背 webp）；AR 為高寬比 */
const PD_AR = {"base-ammo": 0.94, "base-eng": 0.883, "base-heli": 0.787, "base-radar": 2.326, "fac-fence-1": 1.0, "fac-fence-2": 0.797, "fac-fence-3": 1.034, "fac-fire-1": 1.018, "fac-fire-2": 0.946, "fac-fire-3": 0.885, "fac-light-1": 2.113, "fac-light-2": 1.695, "fac-light-3": 1.554, "fac-mg-1": 0.873, "fac-mg-2": 0.893, "fac-mg-3": 0.834, "fac-mine-1": 0.67, "fac-mine-2": 0.713, "fac-mine-3": 0.847, "fac-spike-1": 0.797, "fac-spike-2": 0.86, "fac-spike-3": 0.817};
export const pdArt = (k) => new URL(`../assets/pdef/${k}.webp`, import.meta.url).href;
/** 陣地防線夜晚場景底圖；FIELD 為圖上空地三個角（像素），對應遊戲座標的防線左端、防線右端、遠方左端 */
export const PD_BG = { src: new URL('../assets/scenes/pd-night.webp', import.meta.url).href, w: 1232, h: 768 };
export function facIcon(t, lv = 2, px = 160) {
  const k = `fac-${t}-${Math.max(1, Math.min(3, lv))}`;
  if (PD_AR[k]) return { src: pdArt(k), w: px, h: Math.round(px * PD_AR[k]), ay: 0.86 };
  return facIconVox(t, lv, px);
}
export function facIconVox(t, lv = 2, px = 160) { const S = new Scene(`fac${t}${lv}`); S.k = 2.4; FAC[t](S, 0, 0, 0, lv); if (!S.ground.length) S.ground.push(S.P(-2, -2), S.P(2, 2)); const svg = S.svg(px, true); return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, w: S.crop.w, h: S.crop.h, ay: S.crop.ay }; }


function ruin(S, x, y, w, d, h, c = '#9e9a92') { const b = box(S, { x, y, w, d, h, wall: c, roof: lt(c, 0.2) }); windows(S, b, 'L', Math.max(1, Math.floor(h / 3.2)), Math.max(1, Math.floor(w / 2.6)), { color: '#3e3a36' }); windows(S, b, 'R', Math.max(1, Math.floor(h / 3.2)), Math.max(1, Math.floor(d / 2.6)), { color: '#3e3a36' }); rubble(S, x + w + 1, y + d / 2, 4, c); }

function military(S) {
    const jersey = (x, w) => { for (let i = 0; i < w / 3; i += 1) box(S, { x: x + i * 3, y: 20.4, w: 2.8, d: 1.8, h: 3.2, wall: '#bdbdbd', roof: '#e0e0e0' }); };
    jersey(-15, 12); jersey(3, 12);
    for (let i = 0; i < 5; i += 1) { sandbag(S, -15 + i * 2.4, 18.6, 0); sandbag(S, 3 + i * 2.4, 18.6, 0); }
    wire(S, -15, -3, 17.4, 1.2, 0.6); wire(S, 3, 15, 17.4, 1.2, 0.6);
    // 檢查哨
    box(S, { x: -3, y: 20.4, w: 0.6, d: 0.6, h: 4, wall: '#424242' }); const bar = box(S, { x: -3, y: 20.6, w: 6.2, d: 0.4, h: 0.5, z: 3.2, wall: '#ffffff', depth: 30 }); for (let i = 0; i < 3; i += 1) faceRect(S, bar, 'L', i * 2, 0, i * 2 + 1, 0.5, '#e53935', { stroke: 'none' });
    // 碉堡
    [[-14, 12], [9.6, 12]].forEach(([x, y]) => { const b = box(S, { x, y, w: 4.4, d: 4, h: 2.6, wall: '#9e9e9e', roof: '#bdbdbd', rim: true }); faceRect(S, b, 'L', 0.8, 1.8, 3.6, 2.4, '#263238', { stroke: 'none' }); box(S, { x: x + 1.2, y: y - 0.6, w: 0.6, d: 1.4, h: 0.6, z: 2.2, wall: '#263238', depth: x + y + 2 }); });
    // 帳篷、直升機坪、雷達
    [[-13, 27], [-13, 31.5], [8, 31]].forEach(([x, y]) => box(S, { x, y, w: 5, d: 3.6, h: 1.4, wall: '#556b2f', roof: '#6b8e23', roofType: 'gableY', rh: 2.4 }));
    const pad = slab(S, -4, 26, 9, 9, '#78909c'); const g = S.group(-30); const [hx, hy] = S.P(0.5, 30.5, 0.5); S.poly(g, null, '#ffffff', { ell: [hx, hy, 6.5, 3.4], deco: true, op: 0.0, stroke: '#ffffff', sw: 0.8 }); S.poly(g, [S.P(-1.5, 28.5, 0.45), S.P(-0.6, 28.5, 0.45), S.P(-0.6, 32.5, 0.45), S.P(-1.5, 32.5, 0.45)], '#ffeb3b', { deco: true }); S.poly(g, [S.P(1.6, 28.5, 0.45), S.P(2.5, 28.5, 0.45), S.P(2.5, 32.5, 0.45), S.P(1.6, 32.5, 0.45)], '#ffeb3b', { deco: true }); S.poly(g, [S.P(-0.6, 30.1, 0.45), S.P(1.6, 30.1, 0.45), S.P(1.6, 30.9, 0.45), S.P(-0.6, 30.9, 0.45)], '#ffeb3b', { deco: true });
    box(S, { x: -18, y: 33, w: 0.8, d: 0.8, h: 7, wall: '#607d8b' }); const rg = S.group(60); const [rx, ry] = S.P(-17.6, 33.4, 8); S.poly(rg, null, S.grad('#eceff1', 'H'), { ell: [rx, ry, 3.6, 2.2] }); S.poly(rg, null, '#90a4ae', { ell: [rx + 0.6, ry - 0.3, 2.2, 1.2], deco: true });
    flag(S, null, 9, 27, 4, '#43a047', 10);
  }
function field(S) {
    slab(S, -24, -52, 48, 92, '#c5d98f');
    slab(S, -14.5, -52, 29, 72, '#efe3c2');
    // 遠方廢墟城市（屍潮來源）
    ruin(S, -22, -50, 6, 6, 10); ruin(S, -21, -40, 5, 5, 6, '#a1887f'); ruin(S, 16, -50, 6, 7, 13, '#90a4ae'); ruin(S, 17, -38, 5, 5, 7);
    ruin(S, -6, -51, 5, 3, 5, '#8d8a84'); smoke(S, 19, -46, 14, 2.4, 300, '#7d7d7d'); smoke(S, -19, -47, 11, 2, 300, '#8a8a8a');
    // 兩側的樹與廢車
    [[-19, -28], [-20, -14], [-18, 0], [-20, 12], [18, -24], [19, -8], [18, 6], [20, 16]].forEach(([x, y], i) => tree(S, x, y, 5 + (i % 3), i % 2 ? 'round' : 'pine', i % 2 ? '#558b2f' : '#2e7d32'));
    carAt(S, 15.5, -14, '#8d6e63', { w: 3.2, d: 6 }); carAt(S, -18.5, -6, '#546e7a', { w: 3.2, d: 6 });
    military(S);
}
/** 整座陣地（右上入侵、左下防線）：回傳圖片與座標換算 proj(x, y, z) */
export function fieldScene(px = 900) {
  const S = new Scene('pdfield'); field(S); const svg = S.svg(px, true);
  const vb = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number); const sc = px / vb[2];
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, w: px, h: S.crop.h, sc, proj: (x, y, z = 0) => { const [a, b] = S.P(x, y, z); return [(a - vb[0]) * sc, (b - vb[1]) * sc]; } };
}


// ---- 基地建築圖示 ----
const BASEB = {
  radar(S) { box(S, { x: -4, y: -3, w: 8, d: 6, h: 3, wall: '#9e9e9e', roof: '#bdbdbd', rim: true }); box(S, { x: -0.5, y: -0.5, w: 1, d: 1, h: 5, z: 3, wall: '#607d8b' }); const g = S.group(60); const [cx, cy] = S.P(0, 0, 8.6); S.poly(g, null, S.grad('#eceff1', 'H'), { ell: [cx, cy, 5.5, 3.3] }); S.poly(g, null, '#90a4ae', { ell: [cx + 0.8, cy - 0.4, 3.4, 1.8], deco: true }); S.poly(g, null, '#e53935', { circle: [cx + 0.8, cy - 0.6, 0.7] }); },
  heli(S) { slab(S, -7, -7, 14, 14, '#78909c'); const g = S.group(-30); [[-2, -3, -1, 3], [1, -3, 2, 3], [-1, -0.5, 1, 0.5]].forEach(([x0, y0, x1, y1]) => S.poly(g, [S.P(x0, y0, 0.45), S.P(x1, y0, 0.45), S.P(x1, y1, 0.45), S.P(x0, y1, 0.45)], '#ffeb3b', { deco: true }));
    box(S, { x: -2.5, y: -1.4, w: 5, d: 2.8, h: 2.4, z: 1.2, wall: '#556b2f', roof: '#6b8e23', depth: 5 }); box(S, { x: 2.5, y: -0.4, w: 5, d: 0.8, h: 0.8, z: 2.4, wall: '#556b2f', depth: 5.1 }); box(S, { x: -2.2, y: -1.2, w: 1.4, d: 2.4, h: 1.4, z: 2, wall: '#bfe3ff', depth: 5.2 });
    const g2 = S.group(9); const [cx, cy] = S.P(0, 0, 4.4); S.poly(g2, [[cx - 11, cy - 0.5], [cx + 11, cy - 0.5], [cx + 11, cy + 0.5], [cx - 11, cy + 0.5]], '#263238'); box(S, { x: -1.6, y: -1, w: 0.4, d: 0.4, h: 1, z: 0.4, wall: '#263238', depth: 4 }); box(S, { x: 1.2, y: -1, w: 0.4, d: 0.4, h: 1, z: 0.4, wall: '#263238', depth: 4.1 }); },
  ammo(S) { box(S, { x: -5, y: -4, w: 10, d: 8, h: 4, wall: '#6d7b5a', roof: '#8a9a72', roofType: 'gable', rh: 3 }); const b = box(S, { x: 1, y: 3.6, w: 3, d: 2.4, h: 1.6, wall: '#8d6e63', roof: '#a1887f' }); box(S, { x: 1.4, y: 3.8, w: 2.2, d: 2, h: 1.4, z: 1.6, wall: '#795548', roof: '#a1887f' }); box(S, { x: -4, y: 4, w: 3, d: 2, h: 1.6, wall: '#6d4c41', roof: '#8d6e63' }); cyl(S, 6, 2, 1.2, 2.6, '#c62828', { band: '#7f0000', top: '#ef5350' }); },
  eng(S) { box(S, { x: -5, y: -3, w: 10, d: 6, h: 2, wall: '#556b2f', roof: '#6b8e23', roofType: 'gableY', rh: 3.6 }); box(S, { x: 4, y: 3, w: 4, d: 2, h: 1.2, wall: '#ffb300', roof: '#ffca28' }); box(S, { x: -6, y: 3.5, w: 1.2, d: 1.2, h: 3.6, wall: '#90a4ae' }); box(S, { x: -6.8, y: 3.5, w: 3, d: 0.6, h: 0.6, z: 3.6, wall: '#90a4ae', depth: 9 }); rubble(S, 1, 5, 4, '#9e9a92'); },
};
export function baseIcon(t, px = 200) {
  if (PD_AR[`base-${t}`]) return pdArt(`base-${t}`);
  return baseIconVox(t, px);
}
export function baseIconVox(t, px = 200) { const S = new Scene(`bb${t}`); S.k = 1.8; BASEB[t](S); const svg = S.svg(px, true); return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; }
