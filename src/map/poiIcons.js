/**
 * 地圖建築與地圖事件圖示（2.5D 等距 SVG，v18.7 建築／避難所、v18.8 殭屍群、空投、限時事件、世界事件與據點）。
 * viewBox 0 0 100 100，同一個畫布中規模越大的建築佔的面積越大；地圖上使用時裁到圖示本身。
 * 規則：沒有圓圈底盤、沒有文字；最外圍 #1E1E24 粗外框（2.5）；底部微弱橢圓投影；牆面與屋頂用 linearGradient。
 */
const OUT = '#1E1E24';
const CX = 50;
const CY = 66;

const hex = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (c, to, t) => { const a = hex(c); const b = hex(to); return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`; };
const lt = (c, t) => mix(c, '#ffffff', t);
const dk = (c, t) => mix(c, '#000000', t);
const f1 = (n) => +n.toFixed(1);

class Scene {
  constructor(id) {
    this.id = id;
    this.groups = [];
    this.defs = new Map();
    this.ground = [];
    this.bb = [Infinity, Infinity, -Infinity, -Infinity];
  }

  ext(x, y) {
    const b = this.bb;
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }

  P(x, y, z = 0) { const k = this.k || 1; return [CX + (x - y) * 0.866 * k, CY + ((x + y) * 0.5 - z) * k]; }

  grad(c, k = 'R') {
    const key = `${c}${k}`;
    if (!this.defs.has(key)) {
      const stops = {
        T: [lt(c, 0.32), lt(c, 0.05)], // 屋頂受光面
        R: [lt(c, 0.08), dk(c, 0.1)], // 右牆（亮）
        L: [dk(c, 0.2), dk(c, 0.38)], // 左牆（暗）
        B: [dk(c, 0.05), dk(c, 0.25)], // 背光屋頂
        H: [dk(c, 0.3), lt(c, 0.15)], // 圓柱（左暗右亮）
      }[k];
      this.defs.set(key, { gid: `${this.id}g${this.defs.size}`, k, stops });
    }
    return `url(#${this.defs.get(key).gid})`;
  }

  group(depth) { const g = { depth, shapes: [] }; this.groups.push(g); return g; }

  poly(g, pts, fill, o = {}) {
    g.shapes.push({ pts, fill, ...o });
    if (pts) pts.forEach((p) => this.ext(p[0], p[1]));
    if (o.circle) { this.ext(o.circle[0] - o.circle[2], o.circle[1] - o.circle[2]); this.ext(o.circle[0] + o.circle[2], o.circle[1] + o.circle[2]); }
    if (o.ell) { this.ext(o.ell[0] - o.ell[2], o.ell[1] - o.ell[3]); this.ext(o.ell[0] + o.ell[2], o.ell[1] + o.ell[3]); }
    (o.bounds || []).forEach((p) => this.ext(p[0], p[1]));
  }

  svg(size = 100, crop = false) {
    // 投影
    const xs = this.ground.map((p) => p[0]);
    const ys = this.ground.map((p) => p[1]);
    const sx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const sy = Math.max(...ys) - (Math.max(...ys) - Math.min(...ys)) * 0.32;
    const rx = (Math.max(...xs) - Math.min(...xs)) / 2 + 5;
    const ry = Math.max(4, rx * 0.36);
    const defs = [...this.defs.values()].map(({ gid, k, stops }) => `<linearGradient id="${gid}" x1="0" y1="0" x2="${k === 'H' ? 1 : 0}" y2="${k === 'H' ? 0 : 1}"><stop offset="0" stop-color="${stops[0]}"/><stop offset="1" stop-color="${stops[1]}"/></linearGradient>`).join('');
    const order = [...this.groups].sort((a, b) => a.depth - b.depth);
    const shape = (s, out) => {
      const fill = out ? OUT : s.fill;
      const st = out ? `stroke="${OUT}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"` : s.deco ? (s.stroke ? `stroke="${s.stroke}" stroke-width="${s.sw || 0.6}"` : '') : `stroke="${OUT}" stroke-width="0.7" stroke-linejoin="round"`;
      const op = !out && s.op != null ? ` opacity="${s.op}"` : '';
      if (s.circle) return `<circle cx="${f1(s.circle[0])}" cy="${f1(s.circle[1])}" r="${f1(s.circle[2])}" fill="${fill}" ${st}${op}/>`;
      if (s.ell) return `<ellipse cx="${f1(s.ell[0])}" cy="${f1(s.ell[1])}" rx="${f1(s.ell[2])}" ry="${f1(s.ell[3])}" fill="${fill}" ${st}${op}/>`;
      if (s.d) return `<path d="${s.d}" fill="${s.line ? 'none' : fill}" ${s.line ? `stroke="${out ? OUT : s.fill}" stroke-width="${out ? (s.sw || 1) + 4.4 : s.sw || 1}" stroke-linecap="round"` : st}${op}/>`;
      return `<polygon points="${s.pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ')}" fill="${fill}" ${st}${op}/>`;
    };
    const outline = order.map((g) => g.shapes.filter((s) => !s.deco && !s.noOut).map((s) => shape(s, true)).join('')).join('');
    const body = order.map((g) => g.shapes.map((s) => shape(s, false)).join('')).join('');
    let vb = '0 0 100 100';
    let wpx = size;
    let hpx = size;
    if (crop) {
      // 裁到建築本身（含外框與投影）：寬度固定為 size，高度依比例
      const m = 3;
      const x0 = Math.min(this.bb[0], sx - rx) - m;
      const x1 = Math.max(this.bb[2], sx + rx) + m;
      const y0 = this.bb[1] - m;
      const y1 = Math.max(this.bb[3], sy + ry) + m;
      vb = `${f1(x0)} ${f1(y0)} ${f1(x1 - x0)} ${f1(y1 - y0)}`;
      hpx = Math.round((size * (y1 - y0)) / (x1 - x0));
      this.crop = { w: wpx, h: hpx, ay: (sy - y0) / (y1 - y0) };
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${wpx}" height="${hpx}"><defs>${defs}<radialGradient id="${this.id}sh"><stop offset="0" stop-color="#000" stop-opacity="0.42"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><ellipse cx="${f1(sx)}" cy="${f1(sy)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="url(#${this.id}sh)"/>${outline}${body}</svg>`;
  }
}

// ---------- 基本形狀 ----------

/** 長方體建築：wall 牆色、roof 屋頂色；roofType flat｜gable（屋脊沿 x）｜gableY（屋脊沿 y）｜none */
function box(S, o) {
  const b = {
    z: 0, roofType: 'flat', rh: 0, ...o,
  };
  const {
    x, y, z, w, d, h,
  } = b;
  const g = S.group(o.depth ?? (x + w / 2 + y + d / 2 + z * 0.01));
  b.g = g;
  if (!z) S.ground.push(S.P(x, y), S.P(x + w, y), S.P(x + w, y + d), S.P(x, y + d));
  const P = (a, c, e) => S.P(a, c, e);
  // 左牆（+y 面）、右牆（+x 面）
  S.poly(g, [P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)], S.grad(b.wallL || b.wall, 'L'));
  S.poly(g, [P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)], S.grad(b.wall, 'R'));
  const t = z + h;
  const roof = b.roof || b.wall;
  if (b.roofType === 'flat') {
    S.poly(g, [P(x, y, t), P(x + w, y, t), P(x + w, y + d, t), P(x, y + d, t)], S.grad(roof, 'T'));
    if (b.rim) {
      const r = 1.2;
      S.poly(g, [P(x + r, y + r, t), P(x + w - r, y + r, t), P(x + w - r, y + d - r, t), P(x + r, y + d - r, t)], S.grad(dk(roof, 0.12), 'B'), { deco: true });
    }
  } else if (b.roofType === 'gable') {
    const m = y + d / 2;
    S.poly(g, [P(x, y, t), P(x + w, y, t), P(x + w, m, t + b.rh), P(x, m, t + b.rh)], S.grad(roof, 'T'));
    S.poly(g, [P(x + w, y, t), P(x + w, y + d, t), P(x + w, m, t + b.rh)], S.grad(b.wall, 'R'));
    S.poly(g, [P(x, y + d, t), P(x + w, y + d, t), P(x + w, m, t + b.rh), P(x, m, t + b.rh)], S.grad(roof, 'B'));
  } else if (b.roofType === 'gableY') {
    const m = x + w / 2;
    S.poly(g, [P(x, y, t), P(x, y + d, t), P(m, y + d, t + b.rh), P(m, y, t + b.rh)], S.grad(roof, 'T'));
    S.poly(g, [P(x, y + d, t), P(x + w, y + d, t), P(m, y + d, t + b.rh)], S.grad(b.wallL || b.wall, 'L'));
    S.poly(g, [P(x + w, y, t), P(x + w, y + d, t), P(m, y + d, t + b.rh), P(m, y, t + b.rh)], S.grad(roof, 'R'));
  } else if (b.roofType === 'saw') {
    // 鋸齒屋頂（工廠）：沿 x 方向 n 段
    const n = b.saw || 3;
    S.poly(g, [P(x, y, t), P(x + w, y, t), P(x + w, y + d, t), P(x, y + d, t)], S.grad(dk(roof, 0.15), 'T'));
    for (let i = 0; i < n; i += 1) {
      const a0 = x + (w / n) * i;
      const a1 = a0 + w / n;
      S.poly(g, [P(a0, y, t), P(a0, y + d, t), P(a1, y + d, t + b.rh), P(a1, y, t + b.rh)], S.grad(roof, 'T'));
      S.poly(g, [P(a1, y, t), P(a1, y + d, t), P(a1, y + d, t + b.rh), P(a1, y, t + b.rh)], S.grad('#9fd3ff', 'R'));
    }
  }
  return b;
}

/** 牆面上的矩形（u 沿牆、v 往上） */
function faceRect(S, b, face, u0, v0, u1, v1, fill, o = {}) {
  const P = face === 'L' ? (u, v) => S.P(b.x + u, b.y + b.d, b.z + v) : (u, v) => S.P(b.x + b.w, b.y + u, b.z + v);
  S.poly(b.g, [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], fill, { deco: true, stroke: o.stroke ?? dk(fill.startsWith('#') ? fill : '#555555', 0.45), sw: 0.5, ...o });
}

/** 一整排窗戶 */
function windows(S, b, face, rows, cols, o = {}) {
  const len = face === 'L' ? b.w : b.d;
  const {
    m = 1.6, bottom = 2, top = 1.6, gap = 1.3, color = '#bfe3ff',
  } = o;
  const cw = (len - m * 2 - gap * (cols - 1)) / cols;
  const rhh = (b.h - bottom - top - gap * (rows - 1)) / rows;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (o.skip?.(r, c)) continue;
      const u0 = m + c * (cw + gap);
      const v0 = bottom + r * (rhh + gap);
      faceRect(S, b, face, u0, v0, u0 + cw, v0 + rhh * (o.hpct || 1), face === 'L' ? dk(color, 0.18) : color);
    }
  }
}

function door(S, b, face, u, w, h, color = '#5d4037') { faceRect(S, b, face, u, 0, u + w, h, face === 'L' ? dk(color, 0.15) : color); }

/** 十字標誌（醫院、藥局）：白底方牌 + 十字 */
function crossSign(S, b, face, u, v, s, color = '#e53935', bg = '#ffffff') {
  faceRect(S, b, face, u, v, u + s, v + s, bg);
  const t = s / 3;
  faceRect(S, b, face, u + t, v + s * 0.12, u + 2 * t, v + s * 0.88, color, { stroke: 'none' });
  faceRect(S, b, face, u + s * 0.12, v + t, u + s * 0.88, v + 2 * t, color, { stroke: 'none' });
}

/** 雨棚（條紋） */
function awning(S, b, face, u0, u1, v, color, color2 = '#ffffff', n = 5) {
  const P = face === 'L' ? (u, vv, out) => S.P(b.x + u, b.y + b.d + out, b.z + vv) : (u, vv, out) => S.P(b.x + b.w + out, b.y + u, b.z + vv);
  const step = (u1 - u0) / n;
  for (let i = 0; i < n; i += 1) {
    const a = u0 + step * i;
    S.poly(b.g, [P(a, v + 2, 0), P(a + step, v + 2, 0), P(a + step, v, 2.6), P(a, v, 2.6)], i % 2 ? color2 : color, { deco: true, stroke: dk(color, 0.4), sw: 0.4 });
  }
}

/** 圓柱（煙囪、油槽、筒倉） */
function cyl(S, x, y, r, h, color, o = {}) {
  const z = o.z || 0;
  const g = S.group(o.depth ?? x + y + 0.5);
  const [cx, cy] = S.P(x, y, z);
  const ry = r * 0.5;
  if (!z) S.ground.push([cx - r, cy], [cx + r, cy]);
  S.poly(g, null, S.grad(color, 'H'), { bounds: [[cx - r, cy - h - ry], [cx + r, cy + ry]], d: `M${f1(cx - r)},${f1(cy - h)} L${f1(cx - r)},${f1(cy)} A${f1(r)},${f1(ry)} 0 0 0 ${f1(cx + r)},${f1(cy)} L${f1(cx + r)},${f1(cy - h)} Z` });
  S.poly(g, null, o.top || lt(color, 0.2), { ell: [cx, cy - h, r, ry] });
  if (o.band) S.poly(g, null, o.band, { deco: true, d: `M${f1(cx - r)},${f1(cy - h * 0.55)} A${f1(r)},${f1(ry)} 0 0 0 ${f1(cx + r)},${f1(cy - h * 0.55)} L${f1(cx + r)},${f1(cy - h * 0.45)} A${f1(r)},${f1(ry)} 0 0 1 ${f1(cx - r)},${f1(cy - h * 0.45)} Z` });
  if (o.smoke) {
    S.poly(g, null, '#d7d7d7', { circle: [cx + 1.5, cy - h - 4, r * 0.9], deco: true, op: 0.75 });
    S.poly(g, null, '#e6e6e6', { circle: [cx + 4, cy - h - 8.5, r * 1.2], deco: true, op: 0.6 });
  }
  return g;
}

/** 樹：pine 針葉、round 闊葉 */
function tree(S, x, y, s, kind = 'pine', color = '#2e7d32') {
  const g = S.group(x + y + 0.3);
  const [cx, cy] = S.P(x, y);
  S.ground.push([cx - s * 0.7, cy], [cx + s * 0.7, cy]);
  S.poly(g, [[cx - s * 0.12, cy], [cx + s * 0.12, cy], [cx + s * 0.12, cy - s * 0.45], [cx - s * 0.12, cy - s * 0.45]], S.grad('#6d4c41', 'H'));
  if (kind === 'pine') {
    [[0.35, 1, 0.75], [0.72, 0.8, 0.6], [1.05, 0.58, 0.48]].forEach(([b0, wd, ht]) => {
      const by = cy - s * b0;
      S.poly(g, [[cx - s * wd * 0.62, by], [cx + s * wd * 0.62, by], [cx, by - s * ht]], S.grad(color, 'H'));
    });
  } else {
    S.poly(g, null, S.grad(color, 'H'), { circle: [cx, cy - s * 0.85, s * 0.55] });
    S.poly(g, null, lt(color, 0.25), { circle: [cx + s * 0.18, cy - s * 1.0, s * 0.2], deco: true, op: 0.7 });
  }
}

function flag(S, b, x, y, z, color = '#e53935', h = 9) {
  const [px, py] = S.P(x, y, z);
  S.poly(b?.g || S.group(x + y + 1), null, '#cfd8dc', { bounds: [[px, py - h]], d: `M${f1(px)},${f1(py)} L${f1(px)},${f1(py - h)}`, line: true, sw: 0.9 });
  S.poly(b?.g || S.group(x + y + 1), [[px, py - h], [px + 6, py - h + 1.3], [px + 6, py - h + 4.3], [px, py - h + 3.3]], color);
}


// v18.16：停車場地面、停車格線、汽車、推車、貨車、店面
function slab(S, x, y, w, d, color) {
  return box(S, { x, y, w, d, h: 0.4, wall: dk(color, 0.1), roof: color, depth: -50 });
}
function lotLines(S, b, n) {
  const t = b.z + b.h;
  for (let i = 1; i < n; i += 1) {
    const xx = b.x + (b.w / n) * i;
    S.poly(b.g, [S.P(xx - 0.15, b.y + 0.6, t), S.P(xx + 0.15, b.y + 0.6, t), S.P(xx + 0.15, b.y + b.d * 0.45, t), S.P(xx - 0.15, b.y + b.d * 0.45, t)], '#ffffff', { deco: true, op: 0.85 });
  }
}
function car(S, x, y, color) {
  box(S, { x, y, w: 4, d: 2.2, h: 1.3, z: 0.4, wall: color, roof: color });
  box(S, { x: x + 0.9, y: y + 0.2, w: 2.2, d: 1.8, h: 1, z: 1.7, wall: '#bfe3ff', roof: lt(color, 0.1), depth: x + y + 3 });
}
function carts(S, x, y, n) {
  for (let i = 0; i < n; i += 1) box(S, { x: x + i * 1.1, y, w: 0.9, d: 1.6, h: 1.1, z: 0.4, wall: '#cfd8dc', roof: '#90a4ae' });
}
function truck(S, x, y) {
  box(S, { x, y, w: 3, d: 4.5, h: 3.4, wall: '#eceff1', roof: '#cfd8dc' });
  box(S, { x: x + 3, y: y + 0.4, w: 2.2, d: 3.7, h: 2.6, wall: '#e53935', roof: '#c62828' });
}
function stripes(S, b, face, v0, cols) {
  const len = face === 'L' ? b.w : b.d;
  cols.forEach((c, i) => faceRect(S, b, face, 0, v0 + i * 1.1, len, v0 + (i + 1) * 1.1, c, { stroke: 'none' }));
}
function storeFront(S, b) {
  faceRect(S, b, 'L', 0.8, 0, b.w - 0.8, b.h - 3.6, '#bfe3ff');
  door(S, b, 'L', b.w / 2 - 1.3, 2.6, b.h - 3.8, '#78909c');
  stripes(S, b, 'L', b.h - 3.3, ['#e53935', '#fb8c00', '#43a047']);
  stripes(S, b, 'R', b.h - 3.3, ['#e53935', '#fb8c00', '#43a047']);
}
function martFront(S, b) {
  faceRect(S, b, 'L', 0, b.h - 3.4, b.w, b.h - 1.2, '#fdd835', { stroke: 'none' });
  faceRect(S, b, 'R', 0, b.h - 3.4, b.d, b.h - 1.2, '#fdd835', { stroke: 'none' });
  faceRect(S, b, 'L', b.w * 0.3, 0, b.w * 0.7, 4.5, '#bfe3ff');
  door(S, b, 'L', b.w / 2 - 1.6, 3.2, 4.5, '#90a4ae');
}

// ---------- 各建築 ----------

const C = {
  house: '#efe0bf', roofR: '#c0583b', apt: '#d9cfc3', aptRoof: '#8d8f96',
  hospW: '#f7f7f7', hospR: '#e53935', hospRoof: '#cfd8dc',
  schoolW: '#4f9fe0', schoolR: '#fbc02d',
  facW: '#8fa3b3', facR: '#5f7484', brick: '#a1665e',
  gasC: '#ff6d3a', gasP: '#e53935',
  garW: '#78909c', garD: '#cfd8dc',
  polW: '#e8eaf6', polR: '#3949ab',
  wareW: '#a1887f', wareR: '#6d4c41',
  recW: '#8d6e63', recBin: '#43a047',
  pharmW: '#e0f2f1', pharm: '#26a69a',
  mil: '#6b7d3a', milD: '#556b2f', sand: '#c8b27a',
  tree: '#2e7d32',
};

const B = {
  residential: {
    small(S) {
      const b = box(S, { x: -7, y: -6, w: 14, d: 12, h: 8, wall: C.house, roof: C.roofR, roofType: 'gable', rh: 5 });
      door(S, b, 'L', 5.5, 3, 5);
      faceRect(S, b, 'R', 3.5, 3, 8, 6.2, '#bfe3ff');
      cyl(S, 4, -3, 1.1, 0, '#7b5b4a', { z: 12, depth: 0 });
    },
    medium(S) {
      const b = box(S, { x: -9, y: -10, w: 18, d: 14, h: 15, wall: C.house, roof: C.roofR, roofType: 'gable', rh: 6 });
      windows(S, b, 'L', 2, 3, { skip: (r, c) => r === 0 && c === 1 });
      door(S, b, 'L', 7.6, 2.8, 5.5);
      windows(S, b, 'R', 2, 2);
      const s = box(S, { x: -4, y: 5, w: 9, d: 7, h: 5, wall: '#d7c19a', roof: '#8d6e63', roofType: 'gable', rh: 2.5 });
      door(S, s, 'L', 3, 3, 4, '#795548');
    },
    large(S) {
      const b = box(S, {
        x: -12, y: -12, w: 18, d: 16, h: 32, wall: C.apt, roof: C.aptRoof, rim: true,
      });
      windows(S, b, 'L', 6, 4, { color: '#ffe9a8' });
      windows(S, b, 'R', 6, 3);
      box(S, {
        x: -5, y: -6, w: 4, d: 4, h: 3, z: 32, wall: '#9e9e9e', depth: 5,
      });
      const s = box(S, { x: 8, y: 2, w: 11, d: 10, h: 9, wall: C.house, roof: C.roofR, roofType: 'gable', rh: 4 });
      door(S, s, 'L', 4, 2.8, 5);
      faceRect(S, s, 'R', 3, 3, 7, 6, '#bfe3ff');
    },
    huge(S) {
      const a = box(S, {
        x: -20, y: -18, w: 15, d: 14, h: 44, wall: '#cfc6bb', roof: C.aptRoof, rim: true,
      });
      windows(S, a, 'L', 9, 3, { color: '#ffe9a8' });
      windows(S, a, 'R', 9, 3);
      const b2 = box(S, {
        x: 0, y: -10, w: 14, d: 13, h: 34, wall: C.apt, roof: C.aptRoof, rim: true,
      });
      windows(S, b2, 'L', 7, 3, { color: '#ffe9a8' });
      windows(S, b2, 'R', 7, 3);
      const c = box(S, { x: -14, y: 4, w: 22, d: 9, h: 8, wall: C.house, roof: C.roofR, roofType: 'gable', rh: 3 });
      windows(S, c, 'L', 1, 5, { skip: (r, i) => i === 2 });
      door(S, c, 'L', 9.6, 2.8, 5);
      tree(S, 13, 10, 7, 'round', '#43a047');
    },
  },
  // v18.16：便利商店（白牆、整面玻璃、紅橘綠三色條紋、停車格）
  shop: {
    small(S) {
      const lot = slab(S, -6, 3, 12, 4.5, '#607d8b');
      lotLines(S, lot, 3);
      const b = box(S, { x: -5, y: -5, w: 10, d: 8, h: 7, wall: '#fafafa', roof: '#9e9e9e', rim: true });
      storeFront(S, b);
    },
    medium(S) {
      const lot = slab(S, -8, 4, 16, 6, '#607d8b');
      lotLines(S, lot, 4);
      const b = box(S, { x: -7, y: -7, w: 14, d: 10, h: 8, wall: '#fafafa', roof: '#9e9e9e', rim: true });
      storeFront(S, b);
      car(S, -6, 6, '#1e88e5');
      box(S, { x: -3, y: -4, w: 3, d: 3, h: 1.4, z: 8, wall: '#b0bec5', depth: 30 });
    },
    large(S) {
      const lot = slab(S, -11, 4, 22, 7, '#607d8b');
      lotLines(S, lot, 5);
      const b = box(S, { x: -10, y: -8, w: 20, d: 11, h: 9, wall: '#fafafa', roof: '#9e9e9e', rim: true });
      storeFront(S, b);
      windows(S, b, 'R', 1, 2, { bottom: 2, top: 4.6 });
      car(S, -9, 6.5, '#1e88e5');
      car(S, 3, 6.5, '#fdd835');
      [[-6, -6], [-2, -6]].forEach(([x, y]) => box(S, { x, y, w: 3, d: 3, h: 1.4, z: 9, wall: '#b0bec5', depth: 40 }));
    },
    huge(S) {
      const lot = slab(S, -15, 4, 30, 8, '#607d8b');
      lotLines(S, lot, 7);
      const b = box(S, { x: -14, y: -10, w: 28, d: 13, h: 9, wall: '#fafafa', roof: '#9e9e9e', rim: true });
      storeFront(S, b);
      windows(S, b, 'R', 1, 3, { bottom: 2, top: 4.6 });
      const t = box(S, { x: -12, y: -9, w: 14, d: 10, h: 7, z: 9, wall: '#eceff1', roof: '#90a4ae', rim: true, depth: 50 });
      windows(S, t, 'L', 1, 4);
      windows(S, t, 'R', 1, 3);
      car(S, -13, 7, '#1e88e5');
      car(S, -4, 7, '#fdd835');
      car(S, 5, 7, '#e53935');
    },
  },
  // v18.16：倉儲量販（高大藍色倉庫、黃色腰帶、推車列、卸貨口）
  supermarket: {
    small(S) {
      const b = box(S, { x: -7, y: -7, w: 14, d: 11, h: 10, wall: '#1565c0', roof: '#90a4ae', rim: true });
      martFront(S, b);
      carts(S, -6, 5, 3);
    },
    medium(S) {
      const b = box(S, { x: -9, y: -9, w: 18, d: 14, h: 12, wall: '#1565c0', roof: '#90a4ae', rim: true });
      martFront(S, b);
      faceRect(S, b, 'R', 2, 0, 6, 4.2, '#78909c');
      carts(S, -8, 6, 4);
      car(S, 3, 6.5, '#e53935');
    },
    large(S) {
      const lot = slab(S, -13, 6, 26, 7, '#546e7a');
      lotLines(S, lot, 6);
      const b = box(S, { x: -12, y: -12, w: 24, d: 17, h: 14, wall: '#1565c0', roof: '#90a4ae', rim: true });
      martFront(S, b);
      [2, 7.5].forEach((u) => faceRect(S, b, 'R', u, 0, u + 4, 4.5, '#78909c'));
      truck(S, 13, -10);
      carts(S, -11, 6.8, 5);
      car(S, 0, 9, '#e53935');
      car(S, 6, 9, '#fafafa');
      [[-7, -8], [-1, -8]].forEach(([x, y]) => box(S, { x, y, w: 3.5, d: 3.5, h: 1.6, z: 14, wall: '#b0bec5', depth: 60 }));
    },
    huge(S) {
      const lot = slab(S, -17, 7, 34, 10, '#546e7a');
      lotLines(S, lot, 8);
      const b = box(S, { x: -16, y: -15, w: 32, d: 21, h: 16, wall: '#1565c0', roof: '#90a4ae', rim: true });
      martFront(S, b);
      [2, 7.5, 13].forEach((u) => faceRect(S, b, 'R', u, 0, u + 4, 4.8, '#78909c'));
      truck(S, 17, -13);
      truck(S, 17, -7);
      carts(S, -15, 7.8, 6);
      car(S, -6, 11, '#e53935');
      car(S, 1, 11, '#fafafa');
      car(S, 8, 11, '#fdd835');
      [[-11, -11], [-5, -11], [1, -11]].forEach(([x, y]) => box(S, { x, y, w: 3.5, d: 3.5, h: 1.6, z: 16, wall: '#b0bec5', depth: 80 }));
    },
  },
  hospital: {
    small(S) {
      const b = box(S, { x: -7, y: -6, w: 14, d: 12, h: 10, wall: C.hospW, roof: C.hospRoof, rim: true });
      crossSign(S, b, 'L', 1.5, 3.5, 5);
      door(S, b, 'L', 8.5, 3.2, 5.5, '#90caf9');
      faceRect(S, b, 'R', 3, 4, 9, 7, '#bfe3ff');
      faceRect(S, b, 'L', 0, 8.6, 14, 10, C.hospR, { stroke: 'none' });
    },
    medium(S) {
      const b = box(S, { x: -11, y: -9, w: 20, d: 15, h: 17, wall: C.hospW, roof: C.hospRoof, rim: true });
      windows(S, b, 'L', 2, 4, { skip: (r, c) => r === 1 && (c === 1 || c === 2), color: '#bfe3ff' });
      crossSign(S, b, 'L', 7, 9.5, 6);
      door(S, b, 'L', 8.4, 3.2, 5, '#90caf9');
      windows(S, b, 'R', 2, 3);
      faceRect(S, b, 'L', 0, 15.5, 20, 17, C.hospR, { stroke: 'none' });
      faceRect(S, b, 'R', 0, 15.5, 15, 17, C.hospR, { stroke: 'none' });
    },
    large(S) {
      const a = box(S, {
        x: -14, y: -14, w: 16, d: 14, h: 32, wall: C.hospW, roof: C.hospRoof, rim: true,
      });
      windows(S, a, 'L', 6, 3, { skip: (r) => r === 4 });
      crossSign(S, a, 'L', 4.5, 22, 7);
      windows(S, a, 'R', 6, 3);
      faceRect(S, a, 'L', 0, 30, 16, 32, C.hospR, { stroke: 'none' });
      const w2 = box(S, {
        x: 3, y: -6, w: 14, d: 16, h: 14, wall: '#eceff1', roof: C.hospRoof, rim: true,
      });
      windows(S, w2, 'L', 2, 3);
      windows(S, w2, 'R', 2, 4);
      faceRect(S, w2, 'L', 0, 12.6, 14, 14, C.hospR, { stroke: 'none' });
      const e = box(S, { x: -10, y: 1, w: 9, d: 6, h: 6, wall: C.hospR, roof: '#ffffff' });
      door(S, e, 'L', 2.5, 4, 4.5, '#ffcdd2');
    },
    huge(S) {
      const a = box(S, {
        x: -16, y: -18, w: 16, d: 16, h: 46, wall: C.hospW, roof: C.hospRoof, rim: true,
      });
      windows(S, a, 'L', 9, 3, { skip: (r) => r === 7 });
      crossSign(S, a, 'L', 4.5, 36.5, 7);
      windows(S, a, 'R', 9, 3);
      // 停機坪
      const top = S.P(-8, -10, 46);
      S.poly(a.g, null, '#37474f', { ell: [top[0], top[1], 7, 3.5], deco: true });
      S.poly(a.g, null, '#ffffff', { d: `M${f1(top[0] - 2)},${f1(top[1] - 1.6)} v3.2 M${f1(top[0] + 2)},${f1(top[1] - 1.6)} v3.2 M${f1(top[0] - 2)},${f1(top[1])} h4`, line: true, sw: 0.8, deco: true, noOut: true });
      const w1 = box(S, {
        x: 2, y: -14, w: 16, d: 14, h: 24, wall: '#eceff1', roof: C.hospRoof, rim: true,
      });
      windows(S, w1, 'L', 4, 3);
      windows(S, w1, 'R', 4, 3);
      faceRect(S, w1, 'L', 0, 22.5, 16, 24, C.hospR, { stroke: 'none' });
      const w2 = box(S, {
        x: -20, y: 0, w: 22, d: 12, h: 14, wall: '#f5f5f5', roof: C.hospRoof, rim: true,
      });
      windows(S, w2, 'L', 2, 5, { skip: (r, c) => r === 0 && c === 2 });
      door(S, w2, 'L', 9, 4, 5, '#90caf9');
      faceRect(S, w2, 'L', 0, 12.5, 22, 14, C.hospR, { stroke: 'none' });
      const e = box(S, { x: 5, y: 3, w: 10, d: 8, h: 6, wall: C.hospR, roof: '#ffffff' });
      door(S, e, 'L', 3, 4, 4.5, '#ffcdd2');
    },
  },
  school: {
    small(S) {
      const b = box(S, { x: -8, y: -6, w: 16, d: 12, h: 8, wall: C.schoolW, roof: C.schoolR, roofType: 'gable', rh: 5 });
      door(S, b, 'L', 6.5, 3, 5, '#fff3e0');
      windows(S, b, 'L', 1, 2, { m: 1.2, gap: 7, bottom: 2.5, top: 2, color: '#e3f2fd' });
      const bt = box(S, {
        x: -1.2, y: -1.2, w: 2.4, d: 2.4, h: 4, z: 12, wall: '#fff8e1', roof: C.schoolR, roofType: 'gable', rh: 1.8, depth: 10,
      });
      void bt;
    },
    medium(S) {
      const b = box(S, { x: -12, y: -8, w: 24, d: 14, h: 15, wall: C.schoolW, roof: C.schoolR, roofType: 'gable', rh: 5 });
      windows(S, b, 'L', 2, 5, { skip: (r, c) => r === 0 && c === 2, color: '#e3f2fd' });
      door(S, b, 'L', 10.5, 3, 5.5, '#fff3e0');
      windows(S, b, 'R', 2, 2, { color: '#e3f2fd' });
      const [cx, cy] = S.P(0, -1, 18.5);
      S.poly(b.g, null, '#ffffff', { circle: [cx, cy, 2.2], deco: true, stroke: OUT, sw: 0.6 });
      S.poly(b.g, null, OUT, { d: `M${f1(cx)},${f1(cy)} v-1.5 M${f1(cx)},${f1(cy)} h1.2`, line: true, sw: 0.5, deco: true, noOut: true });
      flag(S, null, 14, 4, 0, '#e53935', 12);
    },
    large(S) {
      const a = box(S, { x: -16, y: -12, w: 28, d: 12, h: 18, wall: C.schoolW, roof: C.schoolR, roofType: 'gable', rh: 5 });
      windows(S, a, 'L', 2, 6, { color: '#e3f2fd' });
      const b = box(S, { x: 4, y: 0, w: 10, d: 14, h: 18, wall: C.schoolW, roof: C.schoolR, roofType: 'gableY', rh: 5 });
      windows(S, b, 'L', 2, 2, { color: '#e3f2fd' });
      windows(S, b, 'R', 2, 3, { color: '#e3f2fd' });
      const t = box(S, {
        x: -6, y: -9, w: 6, d: 6, h: 12, z: 18, wall: '#fff8e1', roof: C.schoolR, roofType: 'gable', rh: 4, depth: 40,
      });
      const [cx, cy] = S.P(-3, -3, 26);
      S.poly(t.g, null, '#ffffff', { circle: [cx - 1.2, cy, 2.4], deco: true, stroke: OUT, sw: 0.6 });
      flag(S, null, -12, 6, 0, '#e53935', 14);
    },
    huge(S) {
      const a = box(S, { x: -22, y: -16, w: 32, d: 12, h: 22, wall: C.schoolW, roof: C.schoolR, roofType: 'gable', rh: 6 });
      windows(S, a, 'L', 3, 7, { color: '#e3f2fd' });
      const b = box(S, { x: 10, y: -16, w: 11, d: 26, h: 22, wall: C.schoolW, roof: C.schoolR, roofType: 'gableY', rh: 6 });
      windows(S, b, 'R', 3, 5, { color: '#e3f2fd' });
      windows(S, b, 'L', 3, 2, { color: '#e3f2fd' });
      const t = box(S, {
        x: -9, y: -13, w: 7, d: 7, h: 14, z: 22, wall: '#fff8e1', roof: C.schoolR, roofType: 'gable', rh: 5, depth: 60,
      });
      const [cx, cy] = S.P(-5.5, -6, 31);
      S.poly(t.g, null, '#ffffff', { circle: [cx - 1.2, cy, 2.6], deco: true, stroke: OUT, sw: 0.6 });
      // 操場跑道
      const g = S.group(-50);
      const p = [S.P(-20, 0), S.P(4, 0), S.P(4, 14), S.P(-20, 14)];
      S.ground.push(...p);
      S.poly(g, p, '#c0623f', { noOut: true });
      S.poly(g, [S.P(-17, 3), S.P(1, 3), S.P(1, 11), S.P(-17, 11)], '#66bb6a', { deco: true });
      flag(S, null, 6, 12, 0, '#e53935', 15);
    },
  },
  factory: {
    small(S) {
      const b = box(S, { x: -8, y: -6, w: 16, d: 12, h: 9, wall: C.facW, roof: C.facR, roofType: 'gable', rh: 3 });
      door(S, b, 'L', 4, 7, 6, '#b0bec5');
      cyl(S, 5, -3, 1.6, 20, C.brick, { smoke: true, depth: 0 });
    },
    medium(S) {
      const b = box(S, {
        x: -12, y: -9, w: 22, d: 15, h: 11, wall: C.facW, roof: C.facR, roofType: 'saw', saw: 3, rh: 4,
      });
      door(S, b, 'L', 3, 7, 7, '#b0bec5');
      windows(S, b, 'L', 1, 3, { bottom: 7.5, top: 1.2, m: 11, gap: 1 });
      windows(S, b, 'R', 1, 3, { bottom: 5, top: 2 });
      cyl(S, 12, -6, 1.8, 26, C.brick, { smoke: true, band: '#eeeeee' });
      cyl(S, 12, -1, 1.6, 20, C.brick, { smoke: true });
    },
    large(S) {
      const b = box(S, {
        x: -18, y: -12, w: 28, d: 18, h: 14, wall: C.facW, roof: C.facR, roofType: 'saw', saw: 4, rh: 5,
      });
      door(S, b, 'L', 3, 8, 9, '#b0bec5');
      door(S, b, 'L', 15, 8, 9, '#b0bec5');
      windows(S, b, 'R', 1, 4, { bottom: 6, top: 2 });
      [-8, -2, 4].forEach((y, i) => cyl(S, 14, y, 1.9, 28 - i * 3, C.brick, { smoke: true, band: '#eeeeee' }));
      cyl(S, -14, 10, 5, 9, '#b0bec5', { band: '#78909c' });
    },
    huge(S) {
      const b = box(S, {
        x: -24, y: -16, w: 34, d: 20, h: 16, wall: C.facW, roof: C.facR, roofType: 'saw', saw: 5, rh: 5,
      });
      door(S, b, 'L', 3, 9, 10, '#b0bec5');
      door(S, b, 'L', 20, 9, 10, '#b0bec5');
      windows(S, b, 'R', 1, 4, { bottom: 7, top: 2 });
      [-12, -6, 0, 6].forEach((y, i) => cyl(S, 16, y, 2, 30 - (i % 2) * 5, C.brick, { smoke: i % 2 === 0, band: '#eeeeee' }));
      cyl(S, -20, 10, 5.5, 18, '#b0bec5', { band: '#78909c' });
      cyl(S, -10, 12, 5.5, 18, '#b0bec5', { band: '#78909c' });
      box(S, {
        x: 2, y: 8, w: 10, d: 6, h: 5, wall: '#607d8b', roof: '#455a64',
      });
    },
  },
  gasStation: {
    small(S) {
      const p = box(S, { x: -2, y: -2, w: 4, d: 4, h: 10, wall: C.gasP, roof: '#ffffff' });
      faceRect(S, p, 'L', 0.6, 5, 3.4, 8.5, '#263238');
      faceRect(S, p, 'R', 0.8, 6.5, 3.2, 8.5, '#fff59d');
      box(S, { x: 3, y: -2, w: 5, d: 4, h: 1, wall: '#9e9e9e' });
    },
    medium(S) {
      [-6, 4].forEach((x) => {
        const p = box(S, { x, y: -1, w: 3.5, d: 3.5, h: 7, wall: C.gasP, roof: '#ffffff' });
        faceRect(S, p, 'L', 0.5, 3.5, 3, 6, '#263238');
      });
      [[-10, -5], [9, -5], [-10, 5], [9, 5]].forEach(([x, y]) => box(S, {
        x, y, w: 1.2, d: 1.2, h: 12, wall: '#eeeeee', depth: x + y,
      }));
      const c = box(S, {
        x: -11, y: -6, w: 22, d: 12, h: 2.5, z: 12, wall: C.gasC, roof: '#fafafa', depth: 60,
      });
      faceRect(S, c, 'L', 0, 0, 22, 2.5, '#d84315', { stroke: 'none' });
    },
    large(S) {
      const s = box(S, { x: -16, y: -14, w: 14, d: 10, h: 9, wall: '#fff3e0', roof: '#bdbdbd', rim: true });
      faceRect(S, s, 'L', 1.5, 0, 8, 5.5, '#bfe3ff');
      door(S, s, 'L', 9, 3, 5.5, '#90a4ae');
      faceRect(S, s, 'L', 0, 7, 14, 9, C.gasC, { stroke: 'none' });
      [-6, 4].forEach((x) => {
        const p = box(S, { x, y: 3, w: 3.5, d: 3.5, h: 7, wall: C.gasP, roof: '#ffffff' });
        faceRect(S, p, 'L', 0.5, 3.5, 3, 6, '#263238');
      });
      [[-10, -1], [9, -1], [-10, 9], [9, 9]].forEach(([x, y]) => box(S, {
        x, y, w: 1.2, d: 1.2, h: 12, wall: '#eeeeee', depth: x + y,
      }));
      const c = box(S, {
        x: -11, y: -2, w: 22, d: 12, h: 2.5, z: 12, wall: C.gasC, roof: '#fafafa', depth: 60,
      });
      faceRect(S, c, 'L', 0, 0, 22, 2.5, '#d84315', { stroke: 'none' });
      const sg = box(S, { x: 14, y: -12, w: 1.5, d: 1.5, h: 18, wall: '#9e9e9e' });
      const pn = box(S, {
        x: 13, y: -14, w: 1, d: 6, h: 6, z: 18, wall: C.gasC, depth: 20,
      });
      faceRect(S, pn, 'R', 1, 1.5, 5, 4.5, '#ffffff');
      void sg;
    },
    huge(S) {
      const s = box(S, { x: -22, y: -18, w: 18, d: 12, h: 10, wall: '#fff3e0', roof: '#bdbdbd', rim: true });
      faceRect(S, s, 'L', 1.5, 0, 11, 6, '#bfe3ff');
      door(S, s, 'L', 12, 3.4, 6, '#90a4ae');
      faceRect(S, s, 'L', 0, 7.8, 18, 10, C.gasC, { stroke: 'none' });
      [-12, -2, 8].forEach((x) => [0, 8].forEach((y) => {
        const p = box(S, { x, y, w: 3, d: 3, h: 7, wall: C.gasP, roof: '#ffffff' });
        faceRect(S, p, 'L', 0.4, 3.5, 2.6, 6, '#263238');
      }));
      [[-16, -4], [14, -4], [-16, 14], [14, 14]].forEach(([x, y]) => box(S, {
        x, y, w: 1.3, d: 1.3, h: 13, wall: '#eeeeee', depth: x + y,
      }));
      const c = box(S, {
        x: -17, y: -5, w: 33, d: 21, h: 2.8, z: 13, wall: C.gasC, roof: '#fafafa', depth: 80,
      });
      faceRect(S, c, 'L', 0, 0, 33, 2.8, '#d84315', { stroke: 'none' });
      cyl(S, 4, -16, 4.5, 8, '#eceff1', { band: C.gasC });
      cyl(S, 12, -16, 4.5, 8, '#eceff1', { band: C.gasC });
    },
  },
  garage: {
    small(S) {
      const b = box(S, { x: -6, y: -5, w: 12, d: 10, h: 8, wall: C.garW, roof: '#546e7a', rim: true });
      for (let i = 0; i < 4; i += 1) faceRect(S, b, 'L', 2, 0.6 + i * 1.4, 10, 1.6 + i * 1.4, '#cfd8dc', { stroke: '#90a4ae' });
      faceRect(S, b, 'R', 2.5, 4, 7.5, 6.5, '#ffca28');
    },
    medium(S) {
      const b = box(S, { x: -10, y: -7, w: 20, d: 13, h: 10, wall: C.garW, roof: '#546e7a', rim: true });
      [1.5, 11].forEach((u) => { for (let i = 0; i < 4; i += 1) faceRect(S, b, 'L', u, 0.6 + i * 1.6, u + 7.5, 1.8 + i * 1.6, '#cfd8dc', { stroke: '#90a4ae' }); });
      faceRect(S, b, 'R', 2, 6, 11, 9, '#ffca28');
      box(S, { x: -3, y: 9, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#e53935', roof: '#ef9a9a' });
    },
    large(S) {
      const b = box(S, { x: -15, y: -10, w: 28, d: 15, h: 12, wall: C.garW, roof: '#546e7a', roofType: 'gable', rh: 4 });
      [1.5, 10.5, 19.5].forEach((u) => { for (let i = 0; i < 5; i += 1) faceRect(S, b, 'L', u, 0.6 + i * 1.5, u + 7, 1.7 + i * 1.5, '#cfd8dc', { stroke: '#90a4ae' }); });
      faceRect(S, b, 'R', 3, 8, 12, 11, '#ffca28');
      box(S, { x: -6, y: 9, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#1e88e5', roof: '#90caf9' });
      box(S, { x: 6, y: 9, w: 4, d: 4, h: 3, wall: '#455a64' });
    },
    huge(S) {
      const b = box(S, { x: -21, y: -15, w: 36, d: 20, h: 14, wall: C.garW, roof: '#546e7a', roofType: 'gable', rh: 5 });
      [1.5, 10.5, 19.5, 28.5].forEach((u) => { for (let i = 0; i < 6; i += 1) faceRect(S, b, 'L', u, 0.6 + i * 1.5, u + 6.5, 1.7 + i * 1.5, '#cfd8dc', { stroke: '#90a4ae' }); });
      faceRect(S, b, 'R', 4, 9.5, 16, 13, '#ffca28');
      box(S, { x: -14, y: 9, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#e53935', roof: '#ef9a9a' });
      box(S, { x: -2, y: 9, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#1e88e5', roof: '#90caf9' });
      const cr = box(S, { x: 18, y: -6, w: 1.5, d: 1.5, h: 20, wall: '#ffb300' });
      box(S, {
        x: 10, y: -6, w: 10, d: 1.5, h: 1.5, z: 20, wall: '#ffb300', depth: 30,
      });
      void cr;
    },
  },
  police: {
    small(S) {
      const b = box(S, { x: -5, y: -5, w: 10, d: 10, h: 10, wall: C.polW, roof: C.polR, roofType: 'gable', rh: 3 });
      faceRect(S, b, 'L', 0, 7.5, 10, 9.5, C.polR, { stroke: 'none' });
      door(S, b, 'L', 3.5, 3, 5.5, '#3949ab');
      faceRect(S, b, 'R', 3, 3.5, 7, 6, '#bfe3ff');
      const [cx, cy] = S.P(0, 0, 15);
      S.poly(b.g, null, '#e53935', { circle: [cx - 1.3, cy, 1.3], deco: true });
      S.poly(b.g, null, '#1e88e5', { circle: [cx + 1.3, cy, 1.3], deco: true });
    },
    medium(S) {
      const b = box(S, { x: -11, y: -8, w: 20, d: 14, h: 15, wall: C.polW, roof: '#7986cb', rim: true });
      windows(S, b, 'L', 2, 4, { skip: (r, c) => r === 0 && (c === 1 || c === 2) });
      door(S, b, 'L', 8, 4, 5.5, '#3949ab');
      faceRect(S, b, 'L', 0, 12.6, 20, 15, C.polR, { stroke: 'none' });
      faceRect(S, b, 'R', 0, 12.6, 14, 15, C.polR, { stroke: 'none' });
      windows(S, b, 'R', 2, 2);
      box(S, { x: 1, y: 8, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#f5f5f5', roof: '#263238' });
      const [cx, cy] = S.P(4.5, 10, 4);
      S.poly(S.group(30), null, '#e53935', { circle: [cx - 1, cy, 0.9] });
      S.poly(S.group(30), null, '#1e88e5', { circle: [cx + 1, cy, 0.9] });
    },
    large(S) {
      const b = box(S, { x: -15, y: -12, w: 26, d: 16, h: 22, wall: C.polW, roof: '#7986cb', rim: true });
      windows(S, b, 'L', 3, 5, { skip: (r, c) => r === 0 && c === 2 });
      door(S, b, 'L', 11, 4, 6, '#3949ab');
      faceRect(S, b, 'L', 0, 19.5, 26, 22, C.polR, { stroke: 'none' });
      faceRect(S, b, 'R', 0, 19.5, 16, 22, C.polR, { stroke: 'none' });
      windows(S, b, 'R', 3, 3);
      [[-10, 8], [-1, 8]].forEach(([x, y]) => box(S, {
        x, y, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#f5f5f5', roof: '#263238',
      }));
      const a = box(S, {
        x: 2, y: -8, w: 1.2, d: 1.2, h: 12, z: 22, wall: '#b0bec5', depth: 40,
      });
      void a;
    },
    huge(S) {
      const t = box(S, { x: -12, y: -18, w: 14, d: 14, h: 40, wall: C.polW, roof: '#7986cb', rim: true });
      windows(S, t, 'L', 8, 3);
      windows(S, t, 'R', 8, 3);
      faceRect(S, t, 'L', 0, 37.5, 14, 40, C.polR, { stroke: 'none' });
      faceRect(S, t, 'R', 0, 37.5, 14, 40, C.polR, { stroke: 'none' });
      box(S, {
        x: -5.6, y: -11.6, w: 1.2, d: 1.2, h: 12, z: 40, wall: '#b0bec5', depth: 60,
      });
      const b = box(S, { x: -22, y: -2, w: 30, d: 12, h: 14, wall: '#e3e6f5', roof: '#7986cb', rim: true });
      windows(S, b, 'L', 2, 6, { skip: (r, c) => r === 0 && (c === 2 || c === 3) });
      door(S, b, 'L', 12, 6, 6, '#3949ab');
      faceRect(S, b, 'L', 0, 12, 30, 14, C.polR, { stroke: 'none' });
      [[10, -4], [10, 4]].forEach(([x, y]) => box(S, {
        x, y, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#f5f5f5', roof: '#263238',
      }));
      flag(S, null, 16, 10, 0, '#1e88e5', 14);
    },
  },
  warehouse: {
    small(S) {
      const b = box(S, { x: -7, y: -5, w: 14, d: 10, h: 7, wall: C.wareW, roof: C.wareR, roofType: 'gable', rh: 3 });
      door(S, b, 'L', 4.5, 5, 5.5, '#6d4c41');
      S.poly(b.g, null, '#3e2723', { d: (() => { const a = S.P(-2.5, 5, 0.3); const c = S.P(2.5, 5, 5.2); return `M${f1(a[0])},${f1(a[1])} L${f1(c[0])},${f1(c[1])}`; })(), line: true, sw: 0.6, deco: true, noOut: true });
      box(S, { x: 8, y: 2, w: 3, d: 3, h: 3, wall: '#bcaaa4' });
    },
    medium(S) {
      const b = box(S, { x: -10, y: -8, w: 20, d: 14, h: 11, wall: '#b71c1c', roof: '#5d4037', roofType: 'gable', rh: 6 });
      door(S, b, 'L', 6, 8, 8, '#fafafa');
      S.poly(b.g, null, '#b71c1c', { d: (() => { const a = S.P(-4, 6, 0.3); const c = S.P(4, 6, 7.7); const e = S.P(-4, 6, 7.7); const f = S.P(4, 6, 0.3); return `M${f1(a[0])},${f1(a[1])} L${f1(c[0])},${f1(c[1])} M${f1(e[0])},${f1(e[1])} L${f1(f[0])},${f1(f[1])}`; })(), line: true, sw: 0.8, deco: true, noOut: true });
      faceRect(S, b, 'R', 5, 8, 9, 10, '#fafafa');
      [[11, 4], [11, 0]].forEach(([x, y]) => box(S, { x, y, w: 3, d: 3, h: 3, wall: '#bcaaa4' }));
    },
    large(S) {
      const b = box(S, { x: -18, y: -10, w: 32, d: 16, h: 12, wall: C.wareW, roof: C.wareR, roofType: 'gable', rh: 4 });
      [2, 12, 22].forEach((u) => { for (let i = 0; i < 4; i += 1) faceRect(S, b, 'L', u, 0.6 + i * 1.7, u + 8, 1.8 + i * 1.7, '#d7ccc8', { stroke: '#8d6e63' }); });
      windows(S, b, 'R', 1, 3, { bottom: 8, top: 1.5 });
      [[16, 4], [16, 0], [19, 4]].forEach(([x, y]) => box(S, { x, y, w: 3, d: 3, h: 3, wall: '#bcaaa4' }));
      box(S, {
        x: 16, y: 4, w: 3, d: 3, h: 3, z: 3, wall: '#bcaaa4',
      });
    },
    huge(S) {
      const a = box(S, { x: -24, y: -18, w: 36, d: 14, h: 13, wall: C.wareW, roof: C.wareR, roofType: 'gable', rh: 4 });
      [2, 12, 22].forEach((u) => { for (let i = 0; i < 4; i += 1) faceRect(S, a, 'L', u, 0.6 + i * 1.8, u + 8, 1.9 + i * 1.8, '#d7ccc8', { stroke: '#8d6e63' }); });
      const b = box(S, { x: -24, y: 0, w: 30, d: 12, h: 10, wall: '#8d6e63', roof: '#5d4037', roofType: 'gable', rh: 3.5 });
      [2, 11, 20].forEach((u) => { for (let i = 0; i < 3; i += 1) faceRect(S, b, 'L', u, 0.6 + i * 1.8, u + 7, 1.9 + i * 1.8, '#d7ccc8', { stroke: '#8d6e63' }); });
      [[12, 6], [12, 2], [15, 6], [15, 2]].forEach(([x, y]) => box(S, { x, y, w: 3, d: 3, h: 3, wall: '#bcaaa4' }));
      box(S, {
        x: 12, y: 6, w: 3, d: 3, h: 3, z: 3, wall: '#bcaaa4',
      });
      box(S, { x: 14, y: -14, w: 6, d: 3, h: 3, wall: '#ffb300' });
    },
  },
  recycling: {
    small(S) {
      const b = box(S, { x: -6, y: -4, w: 12, d: 7, h: 6, wall: C.recBin, roof: '#2e7d32' });
      faceRect(S, b, 'L', 4.5, 1.5, 7.5, 4.5, '#ffffff');
      box(S, { x: -6, y: 5, w: 5, d: 4, h: 4, wall: '#1e88e5', roof: '#1565c0' });
    },
    medium(S) {
      const s = box(S, { x: -10, y: -10, w: 14, d: 11, h: 9, wall: C.recW, roof: '#5d4037', roofType: 'gable', rh: 3 });
      door(S, s, 'L', 4, 6, 6, '#a1887f');
      [[-8, 4, C.recBin], [-2, 4, '#1e88e5'], [4, 4, '#fdd835']].forEach(([x, y, c]) => box(S, { x, y, w: 5, d: 5, h: 4.5, wall: c, roof: dk(c, 0.2) }));
    },
    large(S) {
      const s = box(S, { x: -16, y: -12, w: 18, d: 14, h: 11, wall: C.recW, roof: '#5d4037', roofType: 'gable', rh: 4 });
      door(S, s, 'L', 5, 8, 7.5, '#a1887f');
      const g = S.group(10);
      const a = S.P(6, -6); const bb = S.P(16, -6); const c = S.P(16, 4); const d = S.P(6, 4);
      S.ground.push(a, bb, c, d);
      const top = S.P(11, -1, 10);
      S.poly(g, [a, bb, top], S.grad('#8d8d8d', 'T'));
      S.poly(g, [bb, c, top], S.grad('#8d8d8d', 'R'));
      S.poly(g, [c, d, top], S.grad('#8d8d8d', 'L'));
      [[-12, 6, C.recBin], [-6, 6, '#1e88e5'], [0, 6, '#fdd835']].forEach(([x, y, cc]) => box(S, { x, y, w: 5, d: 5, h: 4.5, wall: cc, roof: dk(cc, 0.2) }));
    },
    huge(S) {
      const s = box(S, { x: -22, y: -18, w: 26, d: 16, h: 14, wall: C.recW, roof: '#5d4037', roofType: 'saw', saw: 3, rh: 4 });
      door(S, s, 'L', 4, 9, 9, '#a1887f');
      door(S, s, 'L', 15, 8, 9, '#a1887f');
      const g = S.group(12);
      const a = S.P(8, -10); const bb = S.P(20, -10); const c = S.P(20, 2); const d = S.P(8, 2);
      S.ground.push(a, bb, c, d);
      const top = S.P(14, -4, 12);
      S.poly(g, [a, bb, top], S.grad('#8d8d8d', 'T'));
      S.poly(g, [bb, c, top], S.grad('#8d8d8d', 'R'));
      S.poly(g, [c, d, top], S.grad('#8d8d8d', 'L'));
      box(S, { x: 6, y: 6, w: 1.6, d: 1.6, h: 24, wall: '#ffb300' });
      box(S, {
        x: -2, y: 6, w: 14, d: 1.6, h: 1.6, z: 24, wall: '#ffb300', depth: 40,
      });
      [[-18, 4, C.recBin], [-12, 4, '#1e88e5'], [-6, 4, '#fdd835'], [-18, 10, '#e53935']].forEach(([x, y, cc]) => box(S, { x, y, w: 5, d: 5, h: 4.5, wall: cc, roof: dk(cc, 0.2) }));
    },
  },
  pharmacy: {
    small(S) {
      const b = box(S, { x: -6, y: -5, w: 12, d: 10, h: 9, wall: C.pharmW, roof: '#80cbc4', rim: true });
      faceRect(S, b, 'L', 1.5, 0, 7.5, 5, '#bfe3ff');
      door(S, b, 'L', 8.3, 2.6, 5.5, C.pharm);
      faceRect(S, b, 'L', 0, 6.4, 12, 9, C.pharm, { stroke: 'none' });
      const s = box(S, {
        x: 6, y: 2, w: 0.8, d: 5, h: 5, z: 6, wall: '#ffffff', depth: 30,
      });
      crossSign(S, s, 'R', 0.5, 0.5, 4, '#2e7d32');
    },
  },
  military: {
    huge(S) {
      const bk = box(S, { x: -22, y: -16, w: 22, d: 14, h: 9, wall: C.milD, roof: C.mil, rim: true });
      faceRect(S, bk, 'L', 2, 4, 20, 5.5, '#263238');
      door(S, bk, 'L', 9, 4, 4, '#3e4a24');
      // 瞭望塔
      [[6, -14], [12, -14], [6, -8], [12, -8]].forEach(([x, y]) => box(S, {
        x, y, w: 1, d: 1, h: 20, wall: '#795548', depth: x + y,
      }));
      box(S, {
        x: 5, y: -15, w: 8.5, d: 8.5, h: 6, z: 20, wall: '#6d4c41', roof: '#4e342e', roofType: 'gable', rh: 3, depth: 50,
      });
      // 帳篷
      const t = box(S, { x: -18, y: 2, w: 12, d: 8, h: 0.5, wall: C.mil, roof: C.mil, roofType: 'gable', rh: 7 });
      void t;
      // 沙包
      [[-2, 8], [2, 8], [6, 8], [10, 8]].forEach(([x, y]) => box(S, {
        x, y, w: 4, d: 2.5, h: 2, wall: C.sand, roof: lt(C.sand, 0.1),
      }));
      box(S, { x: 4, y: 0, w: 9, d: 5, h: 3, z: 0.8, wall: C.milD, roof: C.mil });
      box(S, {
        x: 6, y: 1, w: 4, d: 3, h: 2, z: 3.8, wall: C.milD, roof: C.mil, depth: 6,
      });
      box(S, {
        x: 10, y: 2, w: 7, d: 1, h: 1, z: 4.5, wall: '#37474f', depth: 7,
      });
      flag(S, null, -4, -2, 0, '#e53935', 16);
    },
  },
  forest: {
    small(S) {
      tree(S, 0, 0, 16, 'pine', C.tree);
    },
    medium(S) {
      tree(S, -6, -6, 17, 'pine', '#2e7d32');
      tree(S, 7, -3, 13, 'round', '#43a047');
      tree(S, -1, 6, 14, 'pine', '#388e3c');
    },
    large(S) {
      [[-14, -12, 17, 'pine'], [0, -14, 18, 'pine'], [12, -6, 14, 'round'], [-12, 2, 15, 'round'], [2, 0, 19, 'pine'], [12, 8, 15, 'pine'], [-4, 12, 14, 'pine']].forEach(([x, y, s, k], i) => tree(S, x, y, s, k, ['#2e7d32', '#388e3c', '#43a047', '#1b5e20'][i % 4]));
    },
  },
};

/** 避難所：圍牆範圍 R，四邊的牆（前方較矮，看得到裡面） */
function walls(S, R, h, hf, color, o = {}) {
  const t = o.t || 1.6;
  const gate = o.gate || 0;
  box(S, { x: -R, y: -R, w: R * 2, d: t, h, wall: color, roof: lt(color, 0.15), depth: -R * 2 });
  box(S, { x: -R, y: -R, w: t, d: R * 2, h, wall: color, roof: lt(color, 0.15), depth: -R * 2 + 0.1 });
  box(S, { x: R - t, y: -R, w: t, d: R * 2, h: hf, wall: color, roof: lt(color, 0.15), depth: R * 2 - 0.2 });
  if (gate) {
    box(S, { x: -R, y: R - t, w: R - gate / 2, d: t, h: hf, wall: color, roof: lt(color, 0.15), depth: R * 2 - 0.1 });
    box(S, { x: gate / 2, y: R - t, w: R - gate / 2, d: t, h: hf, wall: color, roof: lt(color, 0.15), depth: R * 2 });
  } else box(S, { x: -R, y: R - t, w: R * 2, d: t, h: hf, wall: color, roof: lt(color, 0.15), depth: R * 2 });
}

/** 木柵欄（一排尖木樁） */
function palisade(S, x0, y0, x1, y1, n, h, depthBias = 0, color = '#8d6e63') {
  for (let i = 0; i <= n; i += 1) {
    const x = x0 + ((x1 - x0) * i) / n;
    const y = y0 + ((y1 - y0) * i) / n;
    box(S, { x: x - 0.7, y: y - 0.7, w: 1.4, d: 1.4, h, wall: color, roof: lt(color, 0.2), depth: x + y + depthBias });
  }
}

function shelterFlag(S, x, y, z, o, h = 14) {
  const g = S.group(x + y + 100);
  const [px, py] = S.P(x, y, z);
  S.poly(g, null, '#eceff1', { bounds: [[px, py - h]], d: `M${f1(px)},${f1(py)} L${f1(px)},${f1(py - h)}`, line: true, sw: 1 });
  S.poly(g, [[px, py - h], [px + 9, py - h + 1.6], [px + 9, py - h + 6.4], [px, py - h + 4.8]], o.flag || '#ffb300');
  if (o.primary) {
    const cx = px + 4.6; const cy = py - h + 3.4; const r = 1.9; const pts = [];
    for (let i = 0; i < 10; i += 1) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r * 0.45 : r; pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    S.poly(g, pts, '#ffffff', { deco: true });
  }
}

/** 避難所的圍牆、柵欄顏色跟旗幟一樣（自己金黃、友好綠、其他玩家青、敵對紅） */
const wallColor = (o) => o.wall || o.flag || '#ffb300';

B.shelter = {
  small(S, o) {
    const wc = wallColor(o);
    palisade(S, -9, -9, 9, -9, 6, 4.5, -30, wc);
    palisade(S, -9, -9, -9, 9, 6, 4.5, -30, wc);
    const t = box(S, { x: -6, y: -5, w: 10, d: 8, h: 0.5, wall: '#7c8a4a', roof: '#8d9b52', roofType: 'gable', rh: 7 });
    faceRect(S, t, 'L', 3.5, 0.5, 6.5, 0.5, '#3e2723');
    const g = S.group(12);
    const [cx, cy] = S.P(6, 6);
    S.ground.push([cx - 3, cy], [cx + 3, cy]);
    S.poly(g, [[cx - 2.4, cy], [cx + 2.4, cy], [cx + 1.6, cy - 1.2], [cx - 1.6, cy - 1.2]], '#6d4c41');
    S.poly(g, [[cx - 1.6, cy - 1], [cx + 1.6, cy - 1], [cx, cy - 5]], '#ff7043');
    S.poly(g, [[cx - 0.8, cy - 1], [cx + 0.8, cy - 1], [cx, cy - 3.2]], '#ffd54f', { deco: true });
    shelterFlag(S, -8, -8, 4.5, o, 12);
  },
  medium(S, o) {
    const wc = wallColor(o);
    palisade(S, -13, -13, 13, -13, 9, 6, -40, wc);
    palisade(S, -13, -13, -13, 13, 9, 6, -40, wc);
    const h = box(S, { x: -8, y: -8, w: 14, d: 12, h: 9, wall: '#a1887f', roof: '#6d4c41', roofType: 'gable', rh: 5 });
    door(S, h, 'L', 5.5, 3, 5.5, '#4e342e');
    faceRect(S, h, 'L', 1.5, 3, 4, 6, '#ffe9a8');
    faceRect(S, h, 'L', 10, 3, 12.5, 6, '#ffe9a8');
    faceRect(S, h, 'R', 4, 3.5, 8, 6.5, '#ffe9a8');
    palisade(S, 13, -13, 13, 13, 9, 3.5, 40, wc);
    palisade(S, -13, 13, 13, 13, 9, 3.5, 40, wc);
    box(S, { x: 6, y: 6, w: 3, d: 3, h: 3, wall: '#bcaaa4' });
    shelterFlag(S, -12, -12, 6, o, 15);
  },
  large(S, o) {
    walls(S, 17, 8, 4, wallColor(o), { gate: 8 });
    const h = box(S, { x: -11, y: -11, w: 16, d: 14, h: 15, wall: '#bcaaa4', roof: '#5d4037', roofType: 'gable', rh: 5 });
    windows(S, h, 'L', 2, 3, { color: '#ffe9a8', skip: (r, c) => r === 0 && c === 1 });
    door(S, h, 'L', 6.5, 3, 5.5, '#4e342e');
    windows(S, h, 'R', 2, 2, { color: '#ffe9a8' });
    // 瞭望塔
    [[9, -15], [14, -15], [9, -10], [14, -10]].forEach(([x, y]) => box(S, { x, y, w: 1, d: 1, h: 18, wall: '#795548', depth: x + y }));
    box(S, { x: 8, y: -16, w: 7.5, d: 7.5, h: 5, z: 18, wall: '#8d6e63', roof: '#4e342e', roofType: 'gable', rh: 3, depth: 40 });
    box(S, { x: 4, y: 6, w: 7, d: 4, h: 2.5, z: 0.6, wall: '#607d8b', roof: '#90a4ae' });
    shelterFlag(S, -16, -16, 8, o, 16);
  },
  huge(S, o) {
    const wc = wallColor(o);
    walls(S, 22, 11, 6, wc, { gate: 9, t: 2.2 });
    // 四角塔樓（跟圍牆同色、略深）
    const tw = dk(wc, 0.12);
    const tr = dk(wc, 0.35);
    [[-22, -22], [17, -22], [-22, 17]].forEach(([x, y]) => box(S, { x, y, w: 5, d: 5, h: 17, wall: tw, roof: tr, rim: true, depth: x + y - 0.5 }));
    box(S, { x: 17, y: 17, w: 5, d: 5, h: 12, wall: tw, roof: tr, rim: true, depth: 80 });
    const k = box(S, { x: -12, y: -12, w: 18, d: 16, h: 24, wall: '#b0bec5', roof: '#546e7a', rim: true });
    windows(S, k, 'L', 3, 3, { color: '#ffe9a8', skip: (r, c) => r === 0 && c === 1 });
    door(S, k, 'L', 7, 4, 6, '#37474f');
    windows(S, k, 'R', 3, 3, { color: '#ffe9a8' });
    box(S, { x: -6, y: -7, w: 7, d: 7, h: 8, z: 24, wall: '#90a4ae', roof: '#546e7a', roofType: 'gable', rh: 3, depth: 60 });
    const sh = box(S, { x: 8, y: -16, w: 9, d: 10, h: 8, wall: '#8d6e63', roof: '#5d4037', roofType: 'gable', rh: 3 });
    door(S, sh, 'L', 3, 4, 5, '#4e342e');
    cyl(S, 12, 8, 3.5, 9, '#90a4ae', { band: '#546e7a' });
    shelterFlag(S, -3, -4, 32, o, 15);
  },
};

// ================= v18.8：地圖事件圖示（同建築風格；S.k 為放大倍率，讓小物件的外框比例一致） =================

/** 方塊小人（殭屍、掠奪者）：s 為比例，c = { skin, shirt, pants, eye } */
function fig(S, x, y, s, c = {}, o = {}) {
  const skin = c.skin || '#8bc34a';
  const shirt = c.shirt || '#5d6b7a';
  const pants = c.pants || '#4e4a5e';
  const d0 = o.depth ?? x + y;
  box(S, { x: x - 0.9 * s, y: y - 0.55 * s, w: 1.8 * s, d: 1.1 * s, h: 3 * s, wall: pants, depth: d0 });
  const t = box(S, { x: x - 1.05 * s, y: y - 0.65 * s, w: 2.1 * s, d: 1.3 * s, h: 3 * s, z: 3 * s, wall: shirt, depth: d0 + 0.01 });
  // 手往前伸（朝畫面左下）
  box(S, { x: x - 1.05 * s, y: y + 0.65 * s, w: 0.6 * s, d: 2 * s, h: 0.6 * s, z: 5 * s, wall: skin, depth: d0 + 0.6 * s + 0.02 });
  box(S, { x: x + 0.45 * s, y: y + 0.65 * s, w: 0.6 * s, d: 2 * s, h: 0.6 * s, z: 5 * s, wall: skin, depth: d0 + 0.6 * s + 0.03 });
  const h = box(S, { x: x - 0.85 * s, y: y - 0.75 * s, w: 1.7 * s, d: 1.5 * s, h: 1.7 * s, z: 6 * s, wall: skin, depth: d0 + 0.04 });
  faceRect(S, h, 'L', 0.25 * s, 0.75 * s, 0.6 * s, 1.1 * s, c.eye || '#d32f2f', { stroke: 'none' });
  faceRect(S, h, 'L', 1.05 * s, 0.75 * s, 1.4 * s, 1.1 * s, c.eye || '#d32f2f', { stroke: 'none' });
  if (o.crown) {
    const [cx, cy] = S.P(x, y, 7.7 * s + 0.3);
    S.poly(h.g, [[cx - 2.4 * s, cy], [cx - 2.4 * s, cy - 2 * s], [cx - 1.2 * s, cy - 0.9 * s], [cx, cy - 2.4 * s], [cx + 1.2 * s, cy - 0.9 * s], [cx + 2.4 * s, cy - 2 * s], [cx + 2.4 * s, cy]], '#ffca28');
  }
  return t;
}

/** 地面光圈（菁英、首領、事件範圍） */
function glow(S, x, y, rx, color, op = 0.45) {
  const g = S.group(-999);
  const [cx, cy] = S.P(x, y);
  S.poly(g, null, color, { ell: [cx, cy, rx, rx * 0.5], deco: true, op, stroke: dk(color, 0.2), sw: 1 });
}

/** 板條箱（空投、物資） */
function crate(S, x, y, s, color = '#8d6e63', o = {}) {
  const b = box(S, { x, y, w: s, d: s, h: s * 0.85, z: o.z || 0, wall: color, roof: lt(color, 0.1), depth: o.depth });
  faceRect(S, b, 'L', 0, s * 0.35, s, s * 0.5, o.band || '#1e88e5', { stroke: 'none' });
  faceRect(S, b, 'R', 0, s * 0.35, s, s * 0.5, o.band || '#1e88e5', { stroke: 'none' });
  return b;
}

function flame(S, x, y, z, s, depth = 50) {
  const g = S.group(depth);
  const [cx, cy] = S.P(x, y, z);
  S.poly(g, [[cx - s, cy], [cx - s * 0.5, cy - s * 1.4], [cx - s * 0.1, cy - s * 0.8], [cx + s * 0.3, cy - s * 2], [cx + s, cy]], '#ff7043');
  S.poly(g, [[cx - s * 0.5, cy], [cx, cy - s * 1.1], [cx + s * 0.5, cy]], '#ffd54f', { deco: true });
}

function smoke(S, x, y, z, s, depth = 60, color = '#9e9e9e') {
  const g = S.group(depth);
  const [cx, cy] = S.P(x, y, z);
  [[0, 0, 1], [1.4, -2.2, 1.25], [0.4, -4.8, 1.5]].forEach(([dx, dy, k]) => S.poly(g, null, color, { circle: [cx + dx * s, cy + dy * s, s * k], deco: true, op: 0.75 }));
  S.ext(cx - s * 2, cy - s * 6.5);
}

B.zombie = {
  normal(S, o) {
    S.k = 1.9;
    glow(S, 0, 0, 14, '#c62828', 0.4);
    const c = { skin: o.skin || '#8bc34a' };
    fig(S, -5, -4, 1.4, c); fig(S, 3, -6, 1.3, c); fig(S, -1, 3, 1.5, c);
  },
  elite(S, o) {
    S.k = 1.6;
    glow(S, 0, 0, 22, '#ab47bc', 0.4);
    const c = { skin: o.skin || '#9575cd', shirt: '#4a148c', eye: '#ffeb3b' };
    fig(S, -7, -4, 1.3, c); fig(S, 6, -6, 1.3, c); fig(S, 0, 2, 2.1, { ...c, shirt: '#6a1b9a' });
  },
  boss(S, o) {
    S.k = 1.35;
    glow(S, 0, 0, 28, '#e53935', 0.4);
    fig(S, -9, -2, 1.2, { skin: '#8bc34a' }); fig(S, 7, -9, 1.2, { skin: '#8bc34a' });
    fig(S, 0, 0, 3, { skin: o.skin || '#795548', shirt: '#4e342e', pants: '#3e2723', eye: '#ff1744' }, { crown: true });
  },
};

B.drop = {
  falling(S) {
    S.k = 1.25;
    crate(S, -4, -4, 8, '#8d6e63', { z: 14, depth: 0 });
    const g = S.group(10);
    const [cx, cy] = S.P(0, 0, 40);
    S.ground.push(S.P(-6, -6), S.P(6, 6));
    const rx = 16;
    S.poly(g, null, '#ef5350', { d: `M${f1(cx - rx)},${f1(cy)} Q${f1(cx)},${f1(cy - 20)} ${f1(cx + rx)},${f1(cy)} Q${f1(cx + rx * 0.5)},${f1(cy - 3)} ${f1(cx)},${f1(cy)} Q${f1(cx - rx * 0.5)},${f1(cy - 3)} ${f1(cx - rx)},${f1(cy)} Z`, bounds: [[cx - rx, cy - 12], [cx + rx, cy]] });
    S.poly(g, null, '#ffffff', { d: `M${f1(cx - 5)},${f1(cy - 1)} Q${f1(cx)},${f1(cy - 14)} ${f1(cx + 5)},${f1(cy - 1)} Q${f1(cx)},${f1(cy - 2.5)} ${f1(cx - 5)},${f1(cy - 1)} Z`, deco: true, op: 0.9 });
    const [ax, ay] = S.P(-4, 4, 20.8); const [bx, by] = S.P(4, -4, 20.8);
    [[cx - rx + 1, ax, ay], [cx + rx - 1, bx, by]].forEach(([sx, ex, ey]) => S.poly(g, null, '#eceff1', { d: `M${f1(sx)},${f1(cy)} L${f1(ex)},${f1(ey)}`, line: true, sw: 0.7, deco: true }));
  },
  landed(S) {
    S.k = 1.9;
    crate(S, -6, -5, 11, '#8d6e63');
    crate(S, 6, -2, 7, '#795548', { band: '#ffb300' });
    cyl(S, 6, 8, 0.8, 4, '#e53935', { depth: 40 });
    smoke(S, 6, 8, 7, 2, 41, '#ef9a9a');
  },
  taken(S) {
    S.k = 1.7;
    const b = box(S, { x: -6, y: -5, w: 11, d: 11, h: 7, wall: '#9e9e9e', roof: '#616161' });
    void b;
    box(S, { x: -8, y: -11, w: 11, d: 1, h: 8, z: 3, wall: '#bdbdbd', depth: -20 });
  },
};

B.mev = {
  sos(S) {
    S.k = 1.4;
    const h = box(S, { x: -12, y: -2, w: 10, d: 8, h: 7, wall: '#90a4ae', roof: '#546e7a', roofType: 'gable', rh: 3 });
    door(S, h, 'L', 3.5, 2.5, 4.5, '#37474f');
    [[2, -10], [8, -10], [2, -4], [8, -4]].forEach(([x, y], i) => box(S, { x: x + (i % 2 ? -1.5 : 1.5) * 0, y, w: 1, d: 1, h: 26, wall: '#b0bec5', depth: x + y }));
    box(S, { x: 1.5, y: -10.5, w: 7.5, d: 7.5, h: 1, z: 13, wall: '#78909c', depth: 10 });
    box(S, { x: 1.5, y: -10.5, w: 7.5, d: 7.5, h: 1, z: 26, wall: '#78909c', depth: 11 });
    const [tx, ty] = S.P(5, -7, 27);
    const g = S.group(80);
    S.poly(g, null, '#e53935', { circle: [tx, ty - 6, 1.6] });
    S.poly(g, null, '#eceff1', { d: `M${f1(tx)},${f1(ty)} L${f1(tx)},${f1(ty - 5)}`, line: true, sw: 1 });
    [5, 9, 13].forEach((r, i) => {
      S.poly(g, null, '#29b6f6', { d: `M${f1(tx + r * 0.7)},${f1(ty - 6 - r * 0.7)} A${r},${r} 0 0 1 ${f1(tx + r * 0.7)},${f1(ty - 6 + r * 0.7)}`, line: true, sw: 1.6 - i * 0.2, deco: true, bounds: [[tx + r, ty - 6 - r]] });
      S.poly(g, null, '#29b6f6', { d: `M${f1(tx - r * 0.7)},${f1(ty - 6 - r * 0.7)} A${r},${r} 0 0 0 ${f1(tx - r * 0.7)},${f1(ty - 6 + r * 0.7)}`, line: true, sw: 1.6 - i * 0.2, deco: true, bounds: [[tx - r, ty - 6 - r]] });
    });
  },
  caravan(S) {
    S.k = 1.6;
    const cargo = box(S, { x: -14, y: -4, w: 16, d: 8, h: 9, z: 1.5, wall: '#ffca28', roof: '#ffe082' });
    faceRect(S, cargo, 'L', 1, 2, 15, 3.5, '#8d6e63', { stroke: 'none' });
    const cab = box(S, { x: 3, y: -4, w: 7, d: 8, h: 7, z: 1.5, wall: '#e53935', roof: '#ef9a9a' });
    faceRect(S, cab, 'R', 1, 3.5, 7, 6, '#bfe3ff');
    faceRect(S, cab, 'L', 3.5, 3.5, 6.5, 6, '#9cc9ea');
    [[-11, 4], [-3, 4], [7, 4]].forEach(([x, y]) => { const [cx, cy] = S.P(x, y, 1.5); S.poly(cargo.g, null, '#263238', { ell: [cx, cy, 2.4, 2.6] }); S.poly(cargo.g, null, '#90a4ae', { ell: [cx, cy, 1, 1.1], deco: true }); });
    crate(S, -12, -12, 6, '#a1887f', { band: '#ffb300' });
    crate(S, -5, -12, 5, '#8d6e63', { band: '#43a047' });
  },
  nest(S) {
    S.k = 1.3;
    const g = S.group(-50);
    const [cx, cy] = S.P(0, 0);
    S.ground.push([cx - 22, cy], [cx + 22, cy]);
    S.poly(g, null, '#6d4c41', { ell: [cx, cy, 22, 11] });
    S.poly(g, null, '#4a148c', { ell: [cx, cy + 0.5, 15, 7.5], deco: true });
    S.poly(g, null, '#ce93d8', { ell: [cx, cy + 1, 7, 3.4], deco: true, op: 0.9 });
    [[-14, -6, 9], [-4, -16, 12], [10, -12, 8], [16, 2, 10], [-16, 10, 7]].forEach(([x, y, h]) => {
      const gg = S.group(x + y);
      const [px, py] = S.P(x * 0.9, y * 0.9);
      S.poly(gg, [[px - 2.6, py], [px + 2.6, py], [px + 0.8, py - h], [px - 0.4, py - h * 0.6]], S.grad('#8e24aa', 'H'));
    });
    const [ex, ey] = S.P(0, 0);
    S.poly(S.group(40), [[ex - 3, ey + 1], [ex - 6, ey - 9], [ex - 1, ey - 5], [ex + 1, ey - 13], [ex + 3, ey - 4], [ex + 7, ey - 8], [ex + 3, ey + 1]], S.grad('#ab47bc', 'H'));
  },
  crash(S) {
    S.k = 1.5;
    const f = box(S, { x: -16, y: -3, w: 24, d: 6, h: 6, wall: '#eceff1', roof: '#cfd8dc', roofType: 'gable', rh: 2 });
    windows(S, f, 'L', 1, 6, { color: '#90caf9', bottom: 2.5, top: 1.6, hpct: 1 });
    faceRect(S, f, 'L', 0, 0.8, 24, 1.6, '#1e88e5', { stroke: 'none' });
    box(S, { x: -6, y: 3, w: 7, d: 13, h: 1, z: 1, wall: '#b0bec5', depth: 30 });
    box(S, { x: -6, y: -15, w: 6, d: 12, h: 1, z: 0, wall: '#90a4ae', depth: -30 });
    box(S, { x: -16, y: -1, w: 4, d: 1.4, h: 8, z: 6, wall: '#cfd8dc', depth: 5 });
    [[10, 2, 0], [13, -4, 0]].forEach(([x, y]) => box(S, { x, y, w: 3, d: 3, h: 1.5, wall: '#78909c', depth: x + y }));
    flame(S, 8, 0, 4, 4, 60);
    smoke(S, 6, -2, 14, 3, 61, '#616161');
  },
  /** dir：移動方向（0～15，每格 22.5 度；0＝右、4＝下、8＝左、12＝上，與畫面上的路線一致） */
  migrate(S, { dir = 0 } = {}) {
    S.k = 1.4;
    const g = S.group(-60);
    const P = (x, y) => S.P(x, y);
    const a = (dir * Math.PI) / 8;
    const [ux, uy] = [Math.cos(a), Math.sin(a)];
    const [ox, oy] = P(0, -4);
    const r = 40 - 6 * Math.abs(uy);
    const at = (f, s) => [ox + ux * f - uy * s, oy + uy * f + ux * s];
    S.poly(g, [at(-r, -4), at(r - 15, -4), at(r - 15, -10), at(r, 0), at(r - 15, 10), at(r - 15, 4), at(-r, 4)], '#ef5350', { op: 0.8, noOut: true, stroke: '#b71c1c' });
    S.ground.push(P(-22, 12), P(22, -22));
    const c = { skin: '#8bc34a' };
    [[-10, 4, 1.2], [-3, -2, 1.3], [4, -9, 1.2], [-6, -8, 1.1], [1, 5, 1.3], [8, -2, 1.1]].forEach(([x, y, s]) => fig(S, x, y, s, c));
  },
};

B.cm = {
  target(S) {
    S.k = 2;
    const b = box(S, { x: -9, y: -2, w: 14, d: 1.4, h: 9, z: 4, wall: '#8d6e63', roof: '#a1887f' });
    faceRect(S, b, 'L', 1, 1, 6, 7.5, '#fff8e1');
    faceRect(S, b, 'L', 7.5, 1.5, 12.5, 7, '#e3f2fd');
    [-8, 3].forEach((x) => box(S, { x, y: -1.5, w: 1, d: 1, h: 13, wall: '#6d4c41', depth: x - 1 }));
    crate(S, 4, 4, 6, '#a1887f', { band: '#4fc3f7' });
    flag(S, null, -8, -1, 13, '#4fc3f7', 8);
  },
};

B.boss = {
  beast(S) {
    S.k = 1.2;
    glow(S, 0, 0, 34, '#d50000', 0.35);
    const body = box(S, { x: -14, y: -8, w: 22, d: 14, h: 14, z: 7, wall: '#558b2f', roof: '#7cb342' });
    void body;
    [[-12, 4], [4, 4], [-12, -8], [4, -8]].forEach(([x, y]) => box(S, { x, y, w: 4, d: 3.5, h: 8, wall: '#33691e', depth: x + y }));
    const head = box(S, { x: 6, y: -6, w: 12, d: 10, h: 10, z: 14, wall: '#689f38', roof: '#8bc34a' });
    faceRect(S, head, 'R', 1.5, 6, 3.5, 7.8, '#ff1744', { stroke: 'none' });
    faceRect(S, head, 'R', 6.5, 6, 8.5, 7.8, '#ff1744', { stroke: 'none' });
    faceRect(S, head, 'R', 1, 1.5, 9, 3.5, '#3e2723');
    [[2, 2.6], [4.5, 2.6], [7, 2.6]].forEach(([u, v]) => faceRect(S, head, 'R', u, v - 1, u + 1, v + 0.6, '#ffffff', { stroke: 'none' }));
    [[-10, -4], [-4, -4], [2, -4]].forEach(([x, y], i) => {
      const [px, py] = S.P(x + 3, y + 3, 21);
      S.poly(S.group(20 + i), [[px - 2.4, py], [px + 2.4, py], [px, py - 7]], S.grad('#9e9d24', 'H'));
    });
  },
};

B.blockade = {
  zone(S) {
    S.k = 1.6;
    [[-14, 6], [-2, 12], [10, -2]].forEach(([x, y]) => {
      const b = box(S, { x, y, w: 10, d: 1.6, h: 6, z: 0, wall: '#eceff1', depth: x + y });
      for (let i = 0; i < 4; i += 1) faceRect(S, b, 'L', 0.5 + i * 2.5, 0.8, 1.7 + i * 2.5, 5.2, '#e53935', { stroke: 'none' });
    });
    [[-10, -8], [-4, -12], [2, -14]].forEach(([x, y]) => {
      const g = S.group(x + y);
      const [cx, cy] = S.P(x, y);
      S.ground.push([cx - 3, cy], [cx + 3, cy]);
      S.poly(g, [[cx - 3, cy], [cx + 3, cy], [cx, cy - 8]], S.grad('#ff9100', 'H'));
      S.poly(g, [[cx - 1.7, cy - 3.6], [cx + 1.7, cy - 3.6], [cx + 1.1, cy - 5], [cx - 1.1, cy - 5]], '#ffffff', { deco: true });
    });
    [[-16, -4], [-12, -2]].forEach(([x, y]) => box(S, { x, y, w: 4, d: 3, h: 2, wall: '#c8b27a', roof: '#d7c38e', depth: x + y }));
  },
};

B.infected = {
  base(S) {
    S.k = 1.25;
    glow(S, 0, 0, 30, '#76ff03', 0.25);
    const b = box(S, { x: -12, y: -10, w: 18, d: 14, h: 16, wall: '#78909c', roof: '#546e7a', rim: true });
    windows(S, b, 'L', 2, 3, { color: '#b2ff59' });
    windows(S, b, 'R', 2, 2, { color: '#b2ff59' });
    const [cx, cy] = S.P(-3, -3, 16);
    const g = S.group(60);
    S.poly(g, null, '#ffeb3b', { circle: [cx, cy - 9, 6] });
    [0, 120, 240].forEach((a) => { const r = (a - 90) * Math.PI / 180; S.poly(g, null, '#212121', { circle: [cx + Math.cos(r) * 2.6, cy - 9 + Math.sin(r) * 2.6, 2.1], deco: true }); });
    S.poly(g, null, '#ffeb3b', { circle: [cx, cy - 9, 1.2], deco: true });
    [[8, 2], [11, -3]].forEach(([x, y]) => cyl(S, x, y, 2, 5, '#689f38', { band: '#33691e' }));
    const gp = S.group(-40);
    const [px, py] = S.P(2, 8);
    S.poly(gp, null, '#64dd17', { ell: [px, py, 9, 3.6], deco: true, op: 0.85, stroke: '#33691e', sw: 0.6 });
  },
};

/** NPC 據點：深棕色要塞、黑旗 */
B.npc = {
  base(S) {
    B.shelter.huge(S, { flag: '#212121', wall: '#5d4037' });
  },
};


// ======== v19：道路事件（路障、車禍、損壞路段） ========
function roadBase(S, len = 30, wid = 11, color = '#6d6a64') {
  const x = -len / 2; const y = -wid / 2;
  const b = slab(S, x, y, len, wid, color);
  const g = S.group(-49);
  for (let i = 0; i < 5; i += 1) { const a = x + 2 + i * (len / 5); S.poly(g, [S.P(a, -0.35, 0.4), S.P(a + len / 10, -0.35, 0.4), S.P(a + len / 10, 0.35, 0.4), S.P(a, 0.35, 0.4)], '#ffd54f', { deco: true, op: 0.9 }); }
  return b;
}
function cone(S, x, y, s = 1) {
  const g = S.group(x + y + 0.5);
  const [bx, by] = S.P(x, y, 0.4); const [tx, ty] = S.P(x, y, 5 * s);
  S.poly(g, [[bx - 2.4 * s, by + 0.6], [bx + 2.4 * s, by + 0.6], [bx + 2.4 * s, by - 0.4], [bx - 2.4 * s, by - 0.4]], '#37474f');
  S.poly(g, [[bx - 1.7 * s, by - 0.4], [tx, ty], [bx + 1.7 * s, by - 0.4]], '#ff7043');
  S.poly(g, [[bx - 1.15 * s, by - 2.2 * s], [bx + 1.15 * s, by - 2.2 * s], [bx + 0.75 * s, by - 3.3 * s], [bx - 0.75 * s, by - 3.3 * s]], '#ffffff', { deco: true });
}
function stripeBoard(S, x, y, w, z, h, depth) {
  const b = box(S, { x, y, w, d: 0.8, h, z, wall: '#ffffff', depth });
  const n = 5; for (let i = 0; i < n; i += 2) faceRect(S, b, 'L', (w / n) * i, 0, (w / n) * (i + 1), h, '#e53935', { stroke: 'none' });
  return b;
}
function lamp(S, x, y, z, color = '#ffb300') {
  const g = S.group(x + y + 30); const [cx, cy] = S.P(x, y, z);
  S.poly(g, null, color, { circle: [cx, cy, 1.6] });
  S.poly(g, null, color, { circle: [cx, cy, 4], deco: true, op: 0.3 });
}
function crack(S, pts, w = 0.8) {
  const g = S.group(-48);
  const q = pts.map(([x, y]) => S.P(x, y, 0.42));
  S.poly(g, null, '#1E1E24', { d: `M${q.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' L')}`, line: true, sw: w, deco: true });
}
function hole(S, x, y, r, deep = '#2b2622') {
  const g = S.group(-47); const [cx, cy] = S.P(x, y, 0.42);
  const pts = []; for (let i = 0; i < 9; i += 1) { const a = (i / 9) * Math.PI * 2; const k = 0.75 + ((i * 37) % 7) / 20; pts.push([cx + Math.cos(a) * r * k * 1.6, cy + Math.sin(a) * r * k * 0.8]); }
  S.poly(g, pts, deep, { stroke: '#1E1E24', sw: 0.9 });
  S.poly(g, pts.map(([a, b]) => [a, b + 1]).slice(0, 5), '#4e443c', { deco: true, op: 0.8 });
}
function rubble(S, x, y, n = 5, c = '#9e9a92') { for (let i = 0; i < n; i += 1) { const s = 1.2 + ((i * 7) % 5) * 0.35; box(S, { x: x + ((i * 13) % 7) - 3, y: y + ((i * 5) % 5) - 2, w: s, d: s * 0.9, h: s * 0.7, z: 0.4, wall: c, roof: lt(c, 0.15) }); } }
function carAt(S, x, y, color, o = {}) {
  const z = o.z ?? 0.4;
  const b = box(S, { x, y, w: o.w || 6, d: o.d || 3.2, h: 1.8, z, wall: color, roof: color, depth: o.depth });
  box(S, { x: x + 1.3, y: y + 0.3, w: 3, d: (o.d || 3.2) - 0.6, h: 1.4, z: z + 1.8, wall: '#bfe3ff', roof: lt(color, 0.12), depth: (o.depth ?? x + y) + 0.5 });
  return b;
}
B.rev = {
  block(S) { S.k = 1.55; roadBase(S); stripeBoard(S, -8, -1, 16, 3, 2.6, 5); box(S, { x: -7.5, y: -0.8, w: 0.7, d: 0.7, h: 5.6, z: 0.4, wall: '#5d4037', depth: 4 }); box(S, { x: 6.8, y: -0.8, w: 0.7, d: 0.7, h: 5.6, z: 0.4, wall: '#5d4037', depth: 4.1 }); lamp(S, -7, -0.5, 7); lamp(S, 7, -0.5, 7, '#ff5252'); cone(S, -11, 3); cone(S, 11, 2.5); },
  crash(S) { S.k = 1.5; roadBase(S); carAt(S, -9, -2.5, '#e53935', { depth: 2 }); carAt(S, -1, 0.5, '#1e88e5', { w: 3.4, d: 6, depth: 5 }); smoke(S, -3, 0, 4.5, 1.6, 40); rubble(S, 5, 4, 4, '#b0bec5'); cone(S, 11, 3); },
  damage(S) { S.k = 1.5; roadBase(S); hole(S, 0, 0, 5, '#1f1a17'); const g = S.group(3); S.poly(g, [S.P(-6, -5.5, 0.4), S.P(-1, -5.5, 0.4), S.P(-1, -1, 3.4), S.P(-6, -1, 2.4)], S.grad('#7d7a73', 'T')); const g2 = S.group(6); S.poly(g2, [S.P(2, 1, 2.6), S.P(7, 1, 0.4), S.P(7, 5.5, 0.4), S.P(2, 5.5, 3)], S.grad('#7d7a73', 'T')); crack(S, [[-14, 2], [-9, 1], [-6, 3]]); crack(S, [[7, -3], [11, -2], [15, -4]]); stripeBoard(S, -14, -6, 5, 0.4, 2, 1); cone(S, 12, 3.5); },
};

export const ICON_SIZES = Object.fromEntries(Object.entries(B).map(([k, v]) => [k, Object.keys(v)]));

/** 回傳 { svg, w, h, ay }：crop 時裁到建築範圍，ay 為地面中心在圖中的高度比例（地圖錨點） */
export function poiIcon(type, size, { px = 100, id, ...o } = {}) {
  const def = B[type];
  if (!def) return null;
  const fn = def[size] || Object.values(def)[0];
  const S = new Scene(id || `${type}_${size}_`);
  fn(S, o);
  const svg = S.svg(px, true);
  return { svg, ...S.crop };
}

export function poiIconSvg(type, size, { px = 100, id, ...o } = {}) {
  const def = B[type];
  if (!def) return '';
  const fn = def[size] || def[Object.keys(def).find((k) => k === 'medium')] || Object.values(def)[0];
  const S = new Scene(id || `${type}_${size}_`);
  fn(S, o);
  return S.svg(px);
}

/** 圖示的 data URL（圖例、介面用）；size 省略時用該建築的第一個規模 */
const urlCache = new Map();
export function poiIconUrl(type, size, o = {}) {
  const sz = size && ICON_SIZES[type]?.includes(size) ? size : ICON_SIZES[type]?.[0];
  const key = `${type}|${sz}|${o.flag || ''}|${o.primary ? 1 : 0}`;
  if (!urlCache.has(key)) {
    const r = poiIcon(type, sz, { px: 120, id: `u${key.replace(/[^a-z0-9]/gi, '')}`, ...o });
    urlCache.set(key, r ? { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`, w: r.w, h: r.h } : null);
  }
  return urlCache.get(key);
}

/** 地圖標記用的圖片 HTML：寬度 w，回傳 { html, w, h, ay }（ay：地面錨點在圖中的高度比例） */
const imgCache = new Map();
export function poiIconImg(type, size, w, o = {}) {
  const key = `${type}|${size}|${o.flag || ''}|${o.wall || ''}|${o.primary ? 1 : 0}|${o.dir || 0}`;
  let it = imgCache.get(key);
  if (!it) {
    const r = poiIcon(type, size, { px: 200, id: `m${key.replace(/[^a-z0-9]/gi, '')}`, ...o });
    it = r ? { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`, rw: r.w, rh: r.h, ay: r.ay } : null;
    imgCache.set(key, it);
  }
  if (!it) return null;
  const h = Math.round((w * it.rh) / it.rw);
  return { html: `<img class="map-svg" src="${it.src}" width="${w}" height="${h}" alt="">`, w, h, ay: Math.round(h * it.ay) };
}

/** v19.18：陣地防線畫面共用同一套 2.5D 繪圖工具（與地圖圖示同畫風） */
export const ART = { Scene, box, cyl, slab, tree, flag, faceRect, windows, smoke, carAt, rubble, lt, dk, f1 };
