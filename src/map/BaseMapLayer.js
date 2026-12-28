import L from 'leaflet';
import { zoneValue, zoneIndexAt, ZONE_THRESHOLDS as TH } from '../config/zones.js';
import { WORLD_BOUNDS as WB } from '../config/world.js';
import {
  roadNet, nearestRoad, toM, fromM, rhash, WORLD_W, WORLD_H,
} from './roads.js';
import { generateWorldPois } from './WorldGen.js';

/**
 * v19：繪本插畫風底圖（取代 OpenStreetMap 與區域底色）。
 * 地面顏色依危險度漸變（深淵區有暗紅斑、枯樹、裂縫、骨頭與霧氣），畫上等距路網、河流、橋、湖與公園。
 * 以圖磚繪製，所有圖案都用世界座標計算，圖磚之間無縫接合。
 */

const INK = '#4a3b2f';
const ROAD = '#f4e9cf';
const WATER = '#9fd3e0';
/** v19.23.1：道路不透明度（主幹道較清楚，支線與小路淡化，讓建築與事件更醒目） */
const ROAD_ALPHA = { main: 0.68, minor: 0.36, lane: 0.24 };
const PARK = '#9ccc65';
const GROUND = ['#bcd88a', '#cdd690', '#e3d49b', '#e0b98f', '#c3a6b9', '#8f7c8c'].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));
const groundAt = (d) => { const i = Math.min(4, Math.floor(d)); return mix(GROUND[i], GROUND[i + 1], d - i); };
const inWorld = (lat, lon) => lat <= WB.n && lat >= WB.s && lon >= WB.w && lon <= WB.e;

/** 連續的危險度 0～5（區域交界平滑過渡） */
export function dangerAt(lat, lon) {
  const v = zoneValue(lat, lon);
  let i = TH.findIndex((t) => v < t);
  if (i < 0) i = TH.length;
  const lo = i ? TH[i - 1] : TH[0] - (TH[1] - TH[0]);
  const hi = TH[i] ?? TH[TH.length - 1] + (TH[1] - TH[0]);
  return Math.max(0, Math.min(5, i - 0.5 + (v - lo) / (hi - lo)));
}

/** 每個地點接到最近道路的小徑 */
let LANES = null;
function driveways() {
  if (!LANES) LANES = generateWorldPois().map((p) => { const m = toM(p.lat, p.lon); const r = nearestRoad(m); return r && r.off < 90 ? [m, r.q] : null; }).filter(Boolean);
  return LANES;
}

const densify = (pts, step = 30) => pts.flatMap(([x, y], i) => {
  if (!i) return [[x, y]];
  const [x0, y0] = pts[i - 1];
  const n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / step));
  return Array.from({ length: n }, (_, k) => [x0 + ((x - x0) * (k + 1)) / n, y0 + ((y - y0) * (k + 1)) / n]);
});

/** 每一幀最多花多少時間補畫底圖（毫秒）：一次畫完一整排會讓拖動地圖卡住 */
const TILE_BUDGET_MS = 6;

/** 重複使用的暫存畫布（每次清空），不必每格重新建立 */
const scratch = {};
function tempCanvas(name, w, h) {
  const cv = scratch[name] || (scratch[name] = document.createElement('canvas'));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  return [cv, c];
}

export const BaseMapLayer = L.GridLayer.extend({
  options: { tileSize: 256, updateWhenZooming: false, keepBuffer: 3, className: 'book-tiles' },

  createTile(coords, done) {
    const size = this.getTileSize();
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const cv = L.DomUtil.create('canvas', 'leaflet-tile');
    cv.width = size.x * dpr;
    cv.height = size.y * dpr;
    cv.style.width = `${size.x}px`;
    cv.style.height = `${size.y}px`;
    (this.queue = this.queue || []).push({ cv, coords, size, dpr, done });
    if (!this.pumping) { this.pumping = true; requestAnimationFrame(() => this.pump()); }
    return cv;
  },

  /** 分幀補畫底圖（離中心近的先畫）；已經移出畫面的不畫 */
  pump() {
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < TILE_BUDGET_MS) {
      const q = this.queue[0];
      if (!this._map || this._tiles[this._tileCoordsToKey(q.coords)]?.el !== q.cv) { this.queue.shift(); continue; }
      let end = true;
      try {
        q.job = q.job || this.steps(q.cv.getContext('2d'), q.coords, q.size, q.dpr);
        end = q.job.next().done;
      } catch { /* 繪製失敗時留白 */ }
      if (end) { this.queue.shift(); q.done(null, q.cv); }
    }
    this.pumping = this.queue.length > 0;
    if (this.pumping) requestAnimationFrame(() => this.pump());
  },

  /** 畫一格底圖：分成幾段，段與段之間可以先讓出時間給畫面 */
  * steps(ctx, coords, size, dpr) {
    ctx.scale(dpr, dpr);
    const map = this._map;
    const z = coords.z;
    const W = size.x;
    const H = size.y;
    const ox = coords.x * W;
    const oy = coords.y * H;
    const toLL = (x, y) => map.unproject([ox + x, oy + y], z);
    // 經度只跟 x 有關、緯度只跟 y 有關：先算好每一欄、每一列，不必逐格換算
    const lonAt = (n, step, off) => Array.from({ length: n }, (_, i) => toLL(i * step + off, 0).lng);
    const latAt = (n, step, off) => Array.from({ length: n }, (_, i) => toLL(0, i * step + off).lat);
    const P = (mx, my) => { const ll = fromM(mx, my); const p = map.project([ll.lat, ll.lon], z); return [p.x - ox, p.y - oy]; };
    const mid = toLL(W / 2, H / 2);
    const mPerPx = (156543.03392 * Math.cos((mid.lat * Math.PI) / 180)) / 2 ** z;
    const px = (m) => m / mPerPx;
    const c0 = toLL(0, 0);
    const c1 = toLL(W, H);
    const [ax, ay] = toM(c0.lat, c0.lng);
    const [bx, by] = toM(c1.lat, c1.lng);
    const margin = 60;
    const near = (x0, y0, x1, y1) => Math.max(x0, x1) > ax - margin && Math.min(x0, x1) < bx + margin && Math.max(y0, y1) > ay - margin && Math.min(y0, y1) < by + margin;
    ctx.fillStyle = '#2b2d26';
    ctx.fillRect(0, 0, W, H);
    if (bx < 0 || by < 0 || ax > WORLD_W || ay > WORLD_H) return;

    // ---------- 地面：依危險度漸變，紙張色斑與深淵暗紅斑 ----------
    const B = 4;
    const dGrid = [];
    const gw = Math.ceil(W / B);
    const gh = Math.ceil(H / B);
    const gLon = lonAt(gw, B, B / 2);
    const gLat = latAt(gh, B, B / 2);
    const [gcv, gctx] = tempCanvas('ground', gw, gh);
    const img = gctx.createImageData(gw, gh);
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        const ll = { lat: gLat[gy], lng: gLon[gx] };
        if (!inWorld(ll.lat, ll.lng)) { dGrid.push(-1); continue; }
        const [mx, my] = toM(ll.lat, ll.lng);
        const d = dangerAt(ll.lat, ll.lng);
        dGrid.push(d);
        let c = groundAt(d);
        const n = rhash(Math.round(mx / 2), Math.round(my / 2), 4);
        c = mix(c, [255, 250, 230], 0.05 + n * 0.06);
        const w = Math.sin(mx / 55 + Math.sin(my / 40) * 2) * 0.5 + 0.5;
        c = mix(c, [120, 100, 60], w * 0.06);
        if (d > 3) {
          const k = Math.min(1, (d - 3) / 2);
          const blot = Math.sin(mx / 37 + Math.cos(my / 29) * 2) * 0.5 + 0.5;
          c = mix(c, [92, 46, 52], k * (0.35 + blot * 0.2));
        }
        const o = (gy * gw + gx) * 4;
        [img.data[o], img.data[o + 1], img.data[o + 2]] = c;
        img.data[o + 3] = 255;
      }
    }
    gctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(gcv, 0, 0, gw * B, gh * B);
    ctx.imageSmoothingEnabled = true;
    yield;

    const net = roadNet();
    /** 目前的畫布：道路先畫在另一張畫布，再整層以透明度疊上（重疊處不會變深） */
    let c2 = ctx;
    const path = (pts) => { c2.beginPath(); pts.forEach(([mx, my], i) => { const [x, y] = P(mx, my); if (i) c2.lineTo(x, y); else c2.moveTo(x, y); }); };
    const stroke = (pts, w, color, dash) => {
      c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.setLineDash(dash || []);
      c2.strokeStyle = color; c2.lineWidth = w; path(pts); c2.stroke(); c2.setLineDash([]);
    };
    const layer = (alpha, fn) => {
      const [cv, c] = tempCanvas('road', Math.floor(W * dpr), Math.floor(H * dpr));
      c2 = c;
      c2.scale(dpr, dpr);
      fn();
      c2 = ctx;
      ctx.save(); ctx.globalAlpha = alpha; ctx.drawImage(cv, 0, 0, W, H); ctx.restore();
    };
    const jitter = (pts, a, s) => densify(pts).map(([x, y], i) => [x + (rhash(i, s, 1) - 0.5) * a * mPerPx, y + (rhash(i, s, 2) - 0.5) * a * mPerPx]);

    // ---------- 公園、湖、河 ----------
    net.parks.forEach((pts) => {
      const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
      if (!near(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) return;
      ctx.fillStyle = PARK; ctx.lineJoin = 'round'; path(pts); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.stroke();
      const m = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
      stroke([m(pts[0], pts[1]), m(pts[2], pts[3])], px(5), '#efe3c2');
    });
    const lk = net.lake;
    if (near(lk.x - lk.rx, lk.y - lk.rx, lk.x + lk.rx, lk.y + lk.rx)) {
      const [cx, cy] = P(lk.x, lk.y);
      ctx.beginPath(); ctx.ellipse(cx, cy, px(lk.rx), px(lk.ry), lk.rot, 0, 7);
      ctx.fillStyle = WATER; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.stroke();
    }
    const river = net.river;
    stroke(river, px(40), WATER);
    stroke(jitter(river.map(([x, y]) => [x - 20, y]), 4, 1), 1.6, INK);
    stroke(jitter(river.map(([x, y]) => [x + 20, y]), 4, 2), 1.6, INK);
    for (let k = 0; k < 160; k += 1) {
      const i = Math.floor(rhash(k, 1, 55) * river.length);
      const [rx, ry] = river[i];
      const [x, y] = P(rx + (rhash(k, 2, 55) - 0.5) * 24, ry);
      if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.quadraticCurveTo(x, y - 3, x + 4, y); ctx.stroke();
    }

    yield;

    // ---------- 道路 ----------
    const lanes = driveways().filter(([a, b]) => near(a[0], a[1], b[0], b[1]));
    const segs = [];
    net.edges.forEach((e) => {
      const a = net.nodes.get(e.a); const b = net.nodes.get(e.b);
      if (near(a.x, a.y, b.x, b.y)) segs.push({ pts: [[a.x, a.y], [b.x, b.y]], main: e.main, lane: e.lane, e, seed: rhash(a.i, a.j, e.id.endsWith('a') ? 1 : 2) * 1e6 });
    });
    const mains = segs.filter((s) => s.main);
    const minors = segs.filter((s) => !s.main);
    const normal = (s) => { const [[x0, y0], [x1, y1]] = s.pts; const l = Math.hypot(x1 - x0, y1 - y0) || 1; return [-(y1 - y0) / l, (x1 - x0) / l]; };
    /** 主幹道的範圍從下層挖掉，交會處不會透出支線 */
    const cutMain = () => { c2.globalCompositeOperation = 'destination-out'; mains.forEach((s) => stroke(s.pts, px(18), '#000')); c2.globalCompositeOperation = 'source-over'; };
    layer(ROAD_ALPHA.lane, () => {
      lanes.forEach((l) => stroke(l, px(4.5), '#e6d7b4'));
      minors.filter((s) => s.lane).forEach((s) => stroke(s.pts, px(8), ROAD));
      cutMain();
    });
    layer(ROAD_ALPHA.minor, () => {
      minors.filter((s) => !s.lane).forEach((s) => stroke(s.pts, px(11), ROAD));
      cutMain();
    });
    yield;
    layer(ROAD_ALPHA.main, () => {
      mains.forEach((s) => stroke(s.pts, px(17), ROAD));
      mains.forEach((s) => {
        const n = normal(s);
        [-9, 9].forEach((o, i) => stroke(jitter(s.pts.map(([x, y]) => [x + n[0] * o, y + n[1] * o]), 3, (s.seed | 0) + 1 + i), 1, INK));
        stroke(s.pts, 1, 'rgba(74,59,47,.4)', [px(6), px(8)]);
      });
    });
    // 橋：木板橋面與欄杆
    segs.filter((s) => s.e?.bridge && s.e.bt != null).forEach((s) => {
      const [[x0, y0], [x1, y1]] = s.pts;
      const l = Math.hypot(x1 - x0, y1 - y0) || 1;
      const d = [(x1 - x0) / l, (y1 - y0) / l];
      const n = [-d[1], d[0]];
      const c = [x0 + (x1 - x0) * s.e.bt, y0 + (y1 - y0) * s.e.bt];
      const half = 36;
      const w = s.main ? 11 : 8;
      const deck = [[c[0] - d[0] * half, c[1] - d[1] * half], [c[0] + d[0] * half, c[1] + d[1] * half]];
      stroke(deck, px(w * 2 + 4), INK);
      stroke(deck, px(w * 2), '#b08a5e');
      for (let k = -half + 4; k < half; k += 6) {
        stroke([[c[0] + d[0] * k - n[0] * w, c[1] + d[1] * k - n[1] * w], [c[0] + d[0] * k + n[0] * w, c[1] + d[1] * k + n[1] * w]], 1, 'rgba(74,59,47,.45)');
      }
      [-1, 1].forEach((sg) => stroke(deck.map(([x, y]) => [x + n[0] * w * sg, y + n[1] * w * sg]), Math.max(1.4, px(2)), '#6d4c33'));
    });

    yield;

    // ---------- 裝飾：草叢、花、石頭、枯樹、裂縫、骨頭 ----------
    const cell = 22;
    for (let gy = Math.floor((ay - 30) / cell); gy <= Math.ceil((by + 30) / cell); gy += 1) {
      for (let gx = Math.floor((ax - 30) / cell); gx <= Math.ceil((bx + 30) / cell); gx += 1) {
        const r = rhash(gx, gy, 3);
        if (r > 0.16) continue;
        const mx = (gx + rhash(gx, gy, 4)) * cell;
        const my = (gy + rhash(gx, gy, 5)) * cell;
        if (mx < 0 || my < 0 || mx > WORLD_W || my > WORLD_H) continue;
        const ll = fromM(mx, my);
        const d = dangerAt(ll.lat, ll.lon);
        const [x, y] = P(mx, my);
        const s = Math.max(3, px(5));
        ctx.lineCap = 'round';
        if (d < 2.5) {
          ctx.strokeStyle = 'rgba(74,90,40,.8)'; ctx.lineWidth = 1.1; ctx.beginPath();
          for (let j = -1; j <= 1; j += 1) { ctx.moveTo(x + j * s * 0.4, y); ctx.quadraticCurveTo(x + j * s * 0.5, y - s * 0.6, x + j * s * 0.9, y - s); }
          ctx.stroke();
          if (r < 0.04) { ctx.fillStyle = ['#ef5350', '#ffeb3b', '#f8bbd0'][Math.floor(r * 75) % 3]; ctx.beginPath(); ctx.arc(x, y - s, s * 0.3, 0, 7); ctx.fill(); }
        } else if (d < 4) {
          ctx.fillStyle = '#b8a48c'; ctx.strokeStyle = INK; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.ellipse(x, y, s * 0.8, s * 0.55, 0, 0, 7); ctx.fill(); ctx.stroke();
        } else {
          const k = r * 6.25;
          ctx.strokeStyle = INK;
          if (k < 0.35) { // 枯樹
            ctx.lineWidth = 1.8; ctx.beginPath();
            ctx.moveTo(x, y); ctx.lineTo(x, y - s * 2.2); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x - s * 0.8, y - s * 2);
            ctx.moveTo(x, y - s * 1.7); ctx.lineTo(x + s * 0.7, y - s * 2.5); ctx.moveTo(x - s * 0.5, y - s * 1.75); ctx.lineTo(x - s * 0.9, y - s * 1.6);
            ctx.stroke();
            ctx.fillStyle = 'rgba(40,20,25,.25)'; ctx.beginPath(); ctx.ellipse(x + s * 0.4, y, s * 0.9, s * 0.3, 0, 0, 7); ctx.fill();
          } else if (k < 0.75) { // 深裂縫（暗紅內光）
            const q = [[x - s * 1.6, y + s * 0.3], [x - s * 0.6, y - s * 0.3], [x + s * 0.2, y + s * 0.4], [x + s * 1.1, y - s * 0.2], [x + s * 1.8, y + s * 0.2]];
            ctx.lineWidth = 3; ctx.beginPath(); q.forEach(([u, v], i) => (i ? ctx.lineTo(u, v) : ctx.moveTo(u, v))); ctx.stroke();
            ctx.strokeStyle = 'rgba(180,40,40,.8)'; ctx.lineWidth = 1; ctx.stroke();
          } else { // 骨頭
            ctx.strokeStyle = '#efe6d2'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x - s * 0.7, y); ctx.lineTo(x + s * 0.7, y - s * 0.3); ctx.stroke();
            ctx.fillStyle = '#efe6d2';
            [[-0.75, 0], [0.75, -0.3]].forEach(([u, v]) => { ctx.beginPath(); ctx.arc(x + u * s, y + v * s - 1, 1.6, 0, 7); ctx.arc(x + u * s, y + v * s + 1, 1.6, 0, 7); ctx.fill(); });
          }
        }
      }
    }

    yield;

    // ---------- 區域邊界（紅色點線） ----------
    const E = 3;
    const cols = Math.ceil(W / E) + 2;
    const rows = Math.ceil(H / E) + 2;
    const zg = new Int8Array(cols * rows);
    const zLon = lonAt(cols, E, 0);
    const zLat = latAt(rows, E, 0);
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        zg[j * cols + i] = inWorld(zLat[j], zLon[i]) ? zoneIndexAt(zLat[j], zLon[i]) : -1;
      }
    }
    ctx.fillStyle = 'rgba(160,50,40,.8)';
    for (let j = 0; j < rows - 1; j += 1) {
      for (let i = 0; i < cols - 1; i += 1) {
        const za = zg[j * cols + i];
        if (za < 0) continue;
        const zr = zg[j * cols + i + 1];
        const zd = zg[(j + 1) * cols + i];
        if ((zr < 0 || za === zr) && (zd < 0 || za === zd)) continue;
        if ((ox + oy + (i + j) * E) % 10 < 5) ctx.fillRect(i * E, j * E, 1.6, 1.6);
      }
    }

    yield;

    // ---------- 深淵霧氣、紙張紋理 ----------
    const F = 12;
    for (let y = 0; y < H; y += F) {
      for (let x = 0; x < W; x += F) {
        const ll = toLL(x + F / 2, y + F / 2);
        if (!inWorld(ll.lat, ll.lng)) continue;
        const d = dGrid[Math.floor((y + F / 2) / B) * Math.ceil(W / B) + Math.floor((x + F / 2) / B)] ?? 0;
        if (d < 3.8) continue;
        const [mx, my] = toM(ll.lat, ll.lng);
        const f = Math.sin(mx / 90 + Math.sin(my / 70) * 2) * 0.5 + 0.5;
        ctx.fillStyle = `rgba(70,30,45,${Math.min(1, (d - 3.8) / 1.2) * (0.06 + f * 0.1)})`;
        ctx.fillRect(x, y, F, F);
      }
    }
    for (let k = 0; k < (W * H) / 40; k += 1) {
      ctx.fillStyle = `rgba(120,90,50,${rhash(k, coords.x, 91 + coords.y) * 0.05})`;
      ctx.fillRect(rhash(k, coords.y, 92 + coords.x) * W, rhash(k, coords.x + coords.y, 93) * H, 1.4, 1.4);
    }
  },
});
