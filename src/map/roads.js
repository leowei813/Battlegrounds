/**
 * v19：等距斜向路網（純函式、決定性，所有玩家相同）。
 * 以兩組斜向道路為骨架再彎曲、斜切、拿掉部分支線，形成彎路、丁字路口、死巷與大小不一的街廓。
 * 河流由北往南穿過地圖；主幹道跨河一律有橋，支線約 35% 有橋，橋距太遠處再補橋；其餘跨河支線不存在（也不畫）。
 * 座標：世界左上角為原點的公尺座標（x 往東、y 往南）。
 */
import { WORLD_BOUNDS as WB } from '../config/world.js';
import { ROADS, ROAD_EVENT } from '../config/roads.js';
import { planRoute, pathLength } from './routing.js';

export const KX = 111320 * Math.cos((25.034 * Math.PI) / 180);
export const KY = 110574;
export const WORLD_W = (WB.e - WB.w) * KX;
export const WORLD_H = (WB.n - WB.s) * KY;

/** 經緯度 → 公尺座標 */
export const toM = (lat, lon) => [(lon - WB.w) * KX, (WB.n - lat) * KY];
/** 公尺座標 → 經緯度 */
export const fromM = (x, y) => ({ lat: WB.n - y / KY, lon: WB.w + x / KX });

export function rhash(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const D1 = [0.866, 0.5];
export const D2 = [-0.866, 0.5];
export const N1 = [-0.5, 0.866];
export const N2 = [-0.5, -0.866];
const C0 = [WORLD_W / 2, WORLD_H / 2];
const L = Math.max(WORLD_W, WORLD_H) * 1.6;
const DET = N1[0] * N2[1] - N1[1] * N2[0];

const offsets = (seed) => {
  const out = [];
  let o = -L;
  let k = 0;
  while (o < L) { out.push(o); o += ROADS.spacing + rhash(k, seed, 77) * ROADS.spacingVary; k += 1; }
  return out;
};

/** 線段 ab 與 cd 是否相交，相交時回傳 ab 上的比例 */
function segT(a, b, c, d) {
  const r = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (!r) return null;
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / r;
  const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / r;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

let NET = null;

/** 道路的彎曲：平滑位移（公尺），讓平行道路變成彎路，鄰近路口一起移動所以不會打結 */
const bend = (x, y) => [
  (Math.sin(y / 210 + 1.3) * 0.6 + Math.sin((x + y) / 330 + 4) * 0.6 + Math.sin((x - y * 0.6) / 140) * 0.25) * ROADS.bend,
  (Math.sin(x / 230 + 0.4) * 0.6 + Math.sin((x - y) / 300 + 2) * 0.6 + Math.sin((y + x * 0.5) / 150 + 1) * 0.25) * ROADS.bend,
];

/**
 * 路網（第一次呼叫時建立）。
 * nodes：Map(key → { key, i, j, x, y })；edges：Map(id → { id, a, b, main, bridge, len })；adj：Map(key → [{ to, e }])
 */
export function roadNet() {
  if (NET) return NET;
  const o1 = offsets(1);
  const o2 = offsets(2);
  const main1 = o1.map((_, k) => rhash(k, 3, 78) < ROADS.mainFrac);
  const main2 = o2.map((_, k) => rhash(k, 4, 78) < ROADS.mainFrac);
  const corner = (a, b) => [C0[0] + (a * N2[1] - b * N1[1]) / DET, C0[1] + (N1[0] * b - N2[0] * a) / DET];
  // 河（與底圖相同）
  const river = [];
  for (let i = 0; i <= 200; i += 1) { const t = i / 200; river.push([WORLD_W * 0.62 + Math.sin(t * 5.2) * 160 + Math.sin(t * 13) * 40, t * WORLD_H]); }
  const lake = { x: WORLD_W * 0.3, y: WORLD_H * 0.62, rx: 120, ry: 80, rot: 0.3 };
  const inLake = ([x, y], pad = 1.12) => { const c = Math.cos(lake.rot); const n = Math.sin(lake.rot); const u = ((x - lake.x) * c + (y - lake.y) * n) / lake.rx; const v = ((y - lake.y) * c - (x - lake.x) * n) / lake.ry; return u * u + v * v < pad * pad; };
  const crossT = (a, b) => {
    for (let i = 1; i < river.length; i += 1) { const t = segT(a, b, river[i - 1], river[i]); if (t != null) return t; }
    return null;
  };
  const PAD = 300;
  const nodes = new Map();
  const key = (i, j) => `${i}_${j}`;
  o1.forEach((a, i) => o2.forEach((b, j) => {
    const p = corner(a, b);
    if (!(p[0] > -PAD && p[1] > -PAD && p[0] < WORLD_W + PAD && p[1] < WORLD_H + PAD)) return;
    const w = bend(p[0], p[1]);
    const jt = main1[i] || main2[j] ? 0.4 : 1;
    nodes.set(key(i, j), { key: key(i, j), i, j, x: p[0] + w[0] + (rhash(i, j, 31) - 0.5) * ROADS.jitter * jt, y: p[1] + w[1] + (rhash(i, j, 32) - 0.5) * ROADS.jitter * jt });
  }));
  // 落在河裡的路口移到較近的岸邊（路不會沿著河走）
  nodes.forEach((n) => {
    if (n.y < 0 || n.y > WORLD_H) return;
    for (let k = 0; k < 4; k += 1) {
      let d = Infinity; let c = null;
      for (let i = 1; i < river.length; i += 1) {
        const [ax, ay] = river[i - 1]; const dx = river[i][0] - ax; const dy = river[i][1] - ay;
        const t = Math.max(0, Math.min(1, ((n.x - ax) * dx + (n.y - ay) * dy) / (dx * dx + dy * dy)));
        const q = [ax + dx * t, ay + dy * t]; const l = Math.hypot(n.x - q[0], n.y - q[1]);
        if (l < d) { d = l; c = q; }
      }
      if (d >= ROADS.bankM - 0.5) break;
      const u = d > 0.5 ? [(n.x - c[0]) / d, (n.y - c[1]) / d] : [1, 0];
      n.x = c[0] + u[0] * ROADS.bankM; n.y = c[1] + u[1] * ROADS.bankM;
    }
  });
  const edges = new Map();
  const adj = new Map();
  /** 被河切斷的支線：補橋的候選，沒補到的就不存在 */
  const cut = [];
  const add = (p, q, id, isMain, lane = false) => {
    const t = crossT([p.x, p.y], [q.x, q.y]);
    let bridge = false;
    if (t != null) {
      if (!lane && (isMain || rhash(p.i, p.j, 90) < ROADS.subBridge)) bridge = true;
      else { if (!lane) cut.push({ id, a: p.key, b: q.key, t }); return; }
    }
    if ([0.15, 0.5, 0.85].some((f) => inLake([p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f]))) return;
    const e = { id, a: p.key, b: q.key, main: !!isMain, bridge, lane, len: Math.hypot(q.x - p.x, q.y - p.y), ...(bridge ? { bt: t } : {}) };
    edges.set(id, e);
    if (!adj.has(p.key)) adj.set(p.key, []);
    if (!adj.has(q.key)) adj.set(q.key, []);
    adj.get(p.key).push({ to: q.key, e });
    adj.get(q.key).push({ to: p.key, e });
  };
  nodes.forEach((p) => {
    [[p.i, p.j + 1, main1[p.i], 'a'], [p.i + 1, p.j, main2[p.j], 'b']].forEach(([ni, nj, isMain, dir]) => {
      const q = nodes.get(key(ni, nj));
      if (q) add(p, q, `${p.key}${dir}`, isMain);
    });
  });
  // 斜向小路：部分街廓由對角切開（走勢兩種）
  nodes.forEach((p) => {
    const r = rhash(p.i, p.j, 95);
    if (r >= ROADS.diagonal) return;
    const [a, b] = r < ROADS.diagonal / 2 ? [key(p.i, p.j), key(p.i + 1, p.j + 1)] : [key(p.i + 1, p.j), key(p.i, p.j + 1)];
    const A = nodes.get(a); const B = nodes.get(b);
    if (A && B) add(A, B, `${p.key}d`, false, true);
  });
  const gone = [];
  // 拿掉部分支線：形成丁字路口、死巷與大小不一的街廓；拿掉後兩端仍要在 8 段路以內互通
  const unlink = (e) => { [e.a, e.b].forEach((k) => { adj.set(k, adj.get(k).filter((x) => x.e !== e)); }); };
  const near = (from, to, max) => {
    let front = [from]; const seen = new Set(front);
    for (let d = 0; d < max && front.length; d += 1) {
      const next = [];
      for (const k of front) for (const { to: v } of adj.get(k) || []) { if (v === to) return true; if (!seen.has(v)) { seen.add(v); next.push(v); } }
      front = next;
    }
    return false;
  };
  [...edges.values()].filter((e) => !e.main && !e.bridge && !e.lane && rhash(nodes.get(e.a).i, nodes.get(e.a).j, e.id.endsWith('a') ? 96 : 97) < ROADS.drop)
    .sort((a, b) => (a.id < b.id ? -1 : 1)).forEach((e) => {
      const back = [adj.get(e.a), adj.get(e.b)];
      unlink(e);
      if (near(e.a, e.b, 8)) { edges.delete(e.id); gone.push(e); } else { adj.set(e.a, back[0]); adj.set(e.b, back[1]); }
    });
  // 兩座橋相距太遠時，在中間挑一條被河切斷的支線補橋
  const crossY = (e, t) => { const p = nodes.get(e.a); const q = nodes.get(e.b); return p.y + (q.y - p.y) * t; };
  for (;;) {
    const ys = [0, ...[...edges.values()].filter((e) => e.bridge).map((e) => crossY(e, e.bt)).sort((a, b) => a - b), WORLD_H];
    let g = 0;
    for (let i = 1; i < ys.length - 1; i += 1) if (ys[i + 1] - ys[i] > ys[g + 1] - ys[g]) g = i;
    if (ys[g + 1] - ys[g] < ROADS.bridgeGapM) break;
    const mid = (ys[g] + ys[g + 1]) / 2;
    const c = cut.filter((v) => { const y = crossY(v, v.t); return y > ys[g] + 60 && y < ys[g + 1] - 60 && adj.get(v.a)?.length && adj.get(v.b)?.length; })
      .sort((a, b) => Math.abs(crossY(a, a.t) - mid) - Math.abs(crossY(b, b.t) - mid))[0];
    if (!c) break;
    const p = nodes.get(c.a); const q = nodes.get(c.b);
    const e = { id: c.id, a: c.a, b: c.b, main: false, bridge: true, lane: false, len: Math.hypot(q.x - p.x, q.y - p.y), bt: c.t };
    edges.set(e.id, e); adj.get(e.a).push({ to: e.b, e }); adj.get(e.b).push({ to: e.a, e });
  }
  // v19.27.1：拿掉支線後兩端要繞太遠的缺口，把原本的支線接回去（最嚴重的先接）
  const walk = (from, to, max = Infinity) => {
    const d = new Map([[from, 0]]);
    const h = [[0, from]];
    while (h.length) {
      const [c, k] = heapPop(h);
      if (k === to) return c;
      if (c > max) return Infinity;
      if (c > d.get(k)) continue;
      (adj.get(k) || []).forEach(({ to: v, e }) => { if (c + e.len < (d.get(v) ?? Infinity)) { d.set(v, c + e.len); heapPush(h, [c + e.len, v]); } });
    }
    return Infinity;
  };
  gone.map((e) => ({ e, d: walk(e.a, e.b) })).filter((x) => x.d > ROADS.gapM).sort((a, b) => b.d - a.d || (a.e.id < b.e.id ? -1 : 1)).forEach(({ e }) => {
    if (walk(e.a, e.b, ROADS.gapM) <= ROADS.gapM) return;
    edges.set(e.id, e);
    adj.get(e.a).push({ to: e.b, e });
    adj.get(e.b).push({ to: e.a, e });
  });
  // 公園（菱形街廓）
  const parks = [];
  for (let i = 0; i < o1.length - 1; i += 1) {
    for (let j = 0; j < o2.length - 1; j += 1) {
      if (rhash(i, j, 84) < 0.09) {
        const c4 = [key(i, j), key(i + 1, j), key(i + 1, j + 1), key(i, j + 1)].map((k) => nodes.get(k));
        if (c4.some((n) => !n) || edges.has(`${key(i, j)}d`)) continue;
        const mx = c4.reduce((v, n) => v + n.x / 4, 0);
        const my = c4.reduce((v, n) => v + n.y / 4, 0);
        parks.push(c4.map((n) => { const l = Math.hypot(n.x - mx, n.y - my) || 1; const f = Math.max(0.3, (l - 24) / l); return [mx + (n.x - mx) * f, my + (n.y - my) * f]; }));
      }
    }
  }
  NET = {
    nodes, edges, adj, river, lake, parks, crossT, key, grid: gridOf(nodes, edges),
  };
  return NET;
}

/** 路段的空間索引：每格 CELL 公尺 */
const CELL = 120;
function gridOf(nodes, edges) {
  const g = new Map();
  edges.forEach((e) => {
    const a = nodes.get(e.a); const b = nodes.get(e.b);
    for (let x = Math.floor(Math.min(a.x, b.x) / CELL); x <= Math.floor(Math.max(a.x, b.x) / CELL); x += 1) {
      for (let y = Math.floor(Math.min(a.y, b.y) / CELL); y <= Math.floor(Math.max(a.y, b.y) / CELL); y += 1) {
        const k = `${x},${y}`; if (!g.has(k)) g.set(k, []); g.get(k).push(e);
      }
    }
  });
  return g;
}

/** 點到河道中心線的距離（公尺） */
export function riverDist(p) {
  const { river } = roadNet();
  let best = Infinity;
  for (let i = 1; i < river.length; i += 1) {
    const a = river[i - 1];
    const b = river[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]));
  }
  return best;
}

/**
 * 附近可以走上的路段：由近到遠。建築一律從最近的路進出，不會斜切過街廓；
 * 最近的路被封住時才改走下一條。
 * @returns {{ edge:object, t:number, q:number[], off:number }[]} t 為落在路段上的比例，q 為路邊的落點，off 為離道路的距離
 */
export function accessOf(p, max = 3) {
  const net = roadNet();
  const cx = Math.floor(p[0] / CELL); const cy = Math.floor(p[1] / CELL);
  const seen = new Set(); const out = [];
  for (let r = 1; r <= 3 && !out.length; r += 1) {
    for (let x = cx - r; x <= cx + r; x += 1) for (let y = cy - r; y <= cy + r; y += 1) (net.grid.get(`${x},${y}`) || []).forEach((e) => {
      if (seen.has(e.id)) return; seen.add(e.id);
      const A = net.nodes.get(e.a); const B = net.nodes.get(e.b);
      const dx = B.x - A.x; const dy = B.y - A.y;
      const t = Math.max(0, Math.min(1, ((p[0] - A.x) * dx + (p[1] - A.y) * dy) / (dx * dx + dy * dy)));
      const q = [A.x + dx * t, A.y + dy * t];
      out.push({ edge: e, t, q, off: Math.hypot(q[0] - p[0], q[1] - p[1]) });
    });
  }
  // 不能跨河走上道路
  out.sort((a, b) => a.off - b.off);
  const ok = [];
  for (let i = 0; i < out.length && i < 12 && ok.length < max; i += 1) if (net.crossT(p, out[i].q) == null) ok.push(out[i]);
  return ok;
}

/** 最近的道路（路邊落點、法線方向） */
export function nearestRoad(p) {
  return accessOf(p, 1)[0] || null;
}

/** 最小堆積 */
function heapPush(h, item) {
  h.push(item);
  let i = h.length - 1;
  while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
}
function heapPop(h) {
  const top = h[0];
  const last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}

const segCircle = (a, b, c) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + dx * t - c[0], a[1] + dy * t - c[1]);
};

/**
 * 沿道路尋路。
 * @param {{lat,lon}} from
 * @param {{lat,lon}} to
 * @param {{ vehicle?:boolean, blocked?:Set<string>, damaged?:Set<string>, hordes?:Set<string>, avoidHorde?:boolean, avoid?:{lat,lon,r}[] }} opts
 * @returns {{ path:{lat,lon}[], lengthM:number, costM:number, mainM:number, bridges:string[], nodes:string[], edges:string[], hordes:string[], road:boolean }}
 */
export function roadRoute(from, to, opts = {}) {
  const net = roadNet();
  const P = toM(from.lat, from.lon);
  const Q = toM(to.lat, to.lon);
  const straight = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
  const blocked = opts.blocked || new Set();
  const damaged = opts.damaged || new Set();
  /** 屍群預測（HordeForecast）：依經過的時間判斷會不會遇到 */
  const { hordes } = opts;
  const circles = (opts.avoid || []).map((c) => ({ c: toM(c.lat, c.lon), r: c.r }))
    .filter((c) => c.r > 0 && Math.hypot(P[0] - c.c[0], P[1] - c.c[1]) > c.r && Math.hypot(Q[0] - c.c[0], Q[1] - c.c[1]) > c.r);
  // 沒有道路可走（例如在世界範圍外）：走直線，仍繞開警戒範圍
  const direct = () => {
    const path = planRoute(from, to, opts.avoid || []);
    const len = pathLength(path);
    return {
      path, lengthM: len, costM: len, mainM: 0, bridges: [], nodes: [], edges: [], hordes: [], road: false,
    };
  };
  // 從最近、沒有被封住的路進出
  const openOf = (list) => { const o = list.filter((x) => !blocked.has(x.edge.id)); return o.filter((x) => x.off <= o[0].off + 6); };
  const A = openOf(accessOf(P));
  const B = openOf(accessOf(Q));
  // 同一段路的鄰居：直接走過去
  const sameBlock = A.length && B.length && A.some((x) => B.some((y) => y.edge.id === x.edge.id)) && net.crossT(P, Q) == null && straight < 90;
  if (!A.length || !B.length || sameBlock || straight < 30) return direct();
  const speedOf = (e) => {
    let k = 1;
    if (opts.vehicle && e.main) k *= ROADS.mainSpeed;
    if (damaged.has(e.id)) k *= opts.vehicle ? ROAD_EVENT.damageSpeed : ROAD_EVENT.damageWalk;
    return k;
  };
  // v19.2：地圖範圍外的路段成本加重（盡量不走），最後的路線再收進地圖範圍內
  const qIn = (q) => q[0] >= 0 && q[1] >= 0 && q[0] <= WORLD_W && q[1] <= WORLD_H;
  const edgeCost = (e, len, a, b) => {
    let c = len / speedOf(e);
    // v19.23.2：另加固定成本，避開屍群時不會為了繞路走出地圖；警戒範圍的成本最高，有別的路就一定繞開
    if (!qIn(a) || !qIn(b)) c = c * 6 + ROADS.outsideM;
    if (circles.length && circles.some((x) => segCircle(a, b, x.c) < x.r)) c = c * 8 + ROADS.zoneM;
    return c;
  };
  const xy = (k) => { const n = net.nodes.get(k); return [n.x, n.y]; };
  // 起點：走到街廓邊上，再沿路段到兩端路口
  const dist = new Map();
  const prev = new Map();
  const real = new Map(); // 實際走到這裡的成本（不含避開屍群的額外成本）
  const heap = [];
  const push = (k, c, pv, r = c) => {
    if (c < (dist.get(k) ?? Infinity)) { dist.set(k, c); real.set(k, r); prev.set(k, pv); heapPush(heap, [c, k]); }
  };
  A.forEach((x) => {
    if (blocked.has(x.edge.id)) return;
    const ends = [[x.edge.a, x.t], [x.edge.b, 1 - x.t]];
    ends.forEach(([k, f]) => push(k, x.off + edgeCost(x.edge, x.edge.len * f, x.q, xy(k)), { start: x }));
  });
  const goal = new Map();
  B.forEach((x) => {
    if (blocked.has(x.edge.id)) return;
    [[x.edge.a, x.t], [x.edge.b, 1 - x.t]].forEach(([k, f]) => {
      const c = edgeCost(x.edge, x.edge.len * f, xy(k), x.q) + x.off;
      if (c < (goal.get(k)?.c ?? Infinity)) goal.set(k, { c, x });
    });
  });
  let best = Infinity;
  let bestK = null;
  while (heap.length) {
    const [c, k] = heapPop(heap);
    if (c > (dist.get(k) ?? Infinity)) continue;
    if (c >= best) break;
    const g = goal.get(k);
    if (g && c + g.c < best) { best = c + g.c; bestK = k; }
    (net.adj.get(k) || []).forEach(({ to: v, e }) => {
      if (blocked.has(e.id)) return;
      const nv = net.nodes.get(v);
      const nk = net.nodes.get(k);
      const r0 = real.get(k);
      const w = edgeCost(e, e.len, [nk.x, nk.y], [nv.x, nv.y]);
      const r1 = r0 + e.len / speedOf(e);
      const meet = opts.avoidHorde && hordes && (hordes.onEdge(e, r0, r1, e.a === k ? 0 : 1, e.a === k ? 1 : 0).length || hordes.near(nv.x, nv.y, r1).length);
      push(v, c + w + (meet ? ROADS.hordeAvoidM : 0), { k, e }, r1);
    });
  }
  if (bestK == null) return direct();
  // 組回路線
  const keys = [];
  const es = [];
  let k = bestK;
  let startX = null;
  for (;;) {
    keys.unshift(k);
    const pv = prev.get(k);
    if (pv.start) { startX = pv.start; break; }
    es.unshift(pv.e);
    k = pv.k;
  }
  const endX = goal.get(bestK).x;
  // 起點與終點所在的路段也算在內
  const allEdges = [startX.edge, ...es, endX.edge];
  // v19.2：路線收進地圖範圍內（不會跑到地圖外的黑色區域）
  const clamp = ([x, y]) => [Math.min(WORLD_W - 2, Math.max(2, x)), Math.min(WORLD_H - 2, Math.max(2, y))];
  const pts = [P, startX.q, ...keys.map(xy), endX.q, Q].map((p, i, arr) => (i === 0 || i === arr.length - 1 ? p : clamp(p)));
  // 去掉連續重複的點
  const clean = pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.5);
  let geoM = 0;
  for (let i = 1; i < clean.length; i += 1) geoM += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]);
  // 實際走過的長度（主幹道、橋）
  let mainM = 0;
  const segs = [[startX.q, xy(keys[0]), startX.edge], ...es.map((e, i) => [xy(keys[i]), xy(keys[i + 1]), e]), [xy(keys[keys.length - 1]), endX.q, endX.edge]];
  let costM = startX.off + endX.off;
  const met = new Set();
  let walked = startX.off;
  segs.forEach(([a, b, e]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (e.main) mainM += l;
    costM += l / speedOf(e);
    if (hordes) {
      const na = net.nodes.get(e.a);
      const c1 = walked + l / speedOf(e);
      const f = (q) => Math.min(1, Math.hypot(q[0] - na.x, q[1] - na.y) / e.len);
      [...hordes.onEdge(e, walked, c1, f(a), f(b)), ...hordes.near(b[0], b[1], c1)].forEach((id) => met.add(id));
      walked = c1;
    }
  });
  const path = clean.map(([x, y]) => { const ll = fromM(x, y); return { lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6) }; });
  // 長度以行程進度相同的量測方式計算（與 pathLength 一致），成本依比例換算
  const lengthM = pathLength(path);
  const scale = geoM ? lengthM / geoM : 1;
  const bridges = [...new Set(segs.filter(([a, b, e]) => e.bridge && net.crossT(a, b) != null).map(([, , e]) => e.id))];
  return {
    path,
    lengthM,
    costM: costM * scale,
    mainM: mainM * scale,
    bridges,
    nodes: keys,
    edges: [...new Set(allEdges.map((e) => e.id))],
    hordes: [...met],
    road: true,
  };
}

/** 路口的經緯度 */
export function nodeLatLon(key) {
  const n = roadNet().nodes.get(key);
  return n ? fromM(n.x, n.y) : null;
}

/** 路段中點的經緯度 */
export function edgeMid(id) {
  const net = roadNet();
  const e = net.edges.get(id);
  if (!e) return null;
  const a = net.nodes.get(e.a);
  const b = net.nodes.get(e.b);
  return fromM((a.x + b.x) / 2, (a.y + b.y) / 2);
}

/** 世界範圍內的路口與路段（產生事件用，依編號排序確保決定性） */
/** 路段兩端的經緯度（畫在地圖上） */
export function edgeLine(id) {
  const net = roadNet();
  const e = net.edges.get(id);
  if (!e) return null;
  const a = net.nodes.get(e.a);
  const b = net.nodes.get(e.b);
  return [fromM(a.x, a.y), fromM(b.x, b.y)];
}

/** 路段在畫面上是否往右上（左下）斜：圖示預設畫往右下斜，這種路段要左右翻轉 */
export function lineRises(line) {
  return !!line && (line[1].lon - line[0].lon) * (line[1].lat - line[0].lat) > 0;
}

export function worldNodes(pad = 60) {
  return [...roadNet().nodes.values()].filter((n) => n.x > pad && n.y > pad && n.x < WORLD_W - pad && n.y < WORLD_H - pad).sort((a, b) => (a.key < b.key ? -1 : 1));
}
export function worldEdges(pad = 60) {
  const net = roadNet();
  return [...net.edges.values()].filter((e) => {
    const a = net.nodes.get(e.a);
    const b = net.nodes.get(e.b);
    const m = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    return m[0] > pad && m[1] > pad && m[0] < WORLD_W - pad && m[1] < WORLD_H - pad;
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}
