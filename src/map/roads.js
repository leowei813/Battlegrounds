/**
 * v19：等距斜向路網（純函式、決定性，所有玩家相同）。
 * 兩組平行道路，方向與建築牆面一致（東偏南 30°、西偏南 30°），間距 170～320 公尺，約四成是主幹道。
 * 河流由北往南穿過地圖；主幹道跨河一律有橋，支線約 35% 有橋，其餘在河邊中斷。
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
  const crossT = (a, b) => {
    for (let i = 1; i < river.length; i += 1) { const t = segT(a, b, river[i - 1], river[i]); if (t != null) return t; }
    return null;
  };
  const PAD = 300;
  const nodes = new Map();
  const key = (i, j) => `${i}_${j}`;
  o1.forEach((a, i) => o2.forEach((b, j) => {
    const p = corner(a, b);
    if (p[0] > -PAD && p[1] > -PAD && p[0] < WORLD_W + PAD && p[1] < WORLD_H + PAD) nodes.set(key(i, j), { key: key(i, j), i, j, x: p[0], y: p[1] });
  }));
  const edges = new Map();
  const adj = new Map();
  /** 被河切斷的支線（底圖畫到河邊為止） */
  const cut = [];
  nodes.forEach((p) => {
    [[p.i, p.j + 1, main1[p.i], 'a'], [p.i + 1, p.j, main2[p.j], 'b']].forEach(([ni, nj, isMain, dir]) => {
      const q = nodes.get(key(ni, nj));
      if (!q) return;
      const id = `${p.key}${dir}`;
      const t = crossT([p.x, p.y], [q.x, q.y]);
      let bridge = false;
      if (t != null) {
        if (isMain || rhash(p.i, p.j, 90) < ROADS.subBridge) bridge = true;
        else { cut.push({ id, a: p.key, b: q.key, t }); return; }
      }
      const e = { id, a: p.key, b: q.key, main: !!isMain, bridge, len: Math.hypot(q.x - p.x, q.y - p.y), ...(bridge ? { bt: t } : {}) };
      edges.set(id, e);
      if (!adj.has(p.key)) adj.set(p.key, []);
      if (!adj.has(q.key)) adj.set(q.key, []);
      adj.get(p.key).push({ to: q.key, e });
      adj.get(q.key).push({ to: p.key, e });
    });
  });
  // 公園（菱形街廓）
  const parks = [];
  for (let i = 0; i < o1.length - 1; i += 1) {
    for (let j = 0; j < o2.length - 1; j += 1) {
      if (rhash(i, j, 84) < 0.09) {
        const ins = 16;
        parks.push([corner(o1[i] + ins, o2[j] + ins), corner(o1[i + 1] - ins, o2[j] + ins), corner(o1[i + 1] - ins, o2[j + 1] - ins), corner(o1[i] + ins, o2[j + 1] - ins)]);
      }
    }
  }
  NET = {
    o1, o2, main1, main2, nodes, edges, adj, cut, river, lake, parks, crossT, key,
    /** 完整的道路直線（底圖用）：[[起點, 終點], main] */
    lines: [
      ...o1.map((o, k) => [[[C0[0] + N1[0] * o - D1[0] * L, C0[1] + N1[1] * o - D1[1] * L], [C0[0] + N1[0] * o + D1[0] * L, C0[1] + N1[1] * o + D1[1] * L]], main1[k]]),
      ...o2.map((o, k) => [[[C0[0] + N2[0] * o - D2[0] * L, C0[1] + N2[1] * o - D2[1] * L], [C0[0] + N2[0] * o + D2[0] * L, C0[1] + N2[1] * o + D2[1] * L]], main2[k]]),
    ],
  };
  return NET;
}

const dotN = (p, n) => (p[0] - C0[0]) * n[0] + (p[1] - C0[1]) * n[1];
const idx = (arr, v) => {
  let lo = 0;
  let hi = arr.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m; else hi = m; }
  return lo;
};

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
 * 點所在街廓的四條邊（可以從這個點走上的路段）。
 * @returns {{ edge:object, t:number, q:number[], off:number }[]} t 為落在路段上的比例，q 為路邊的落點，off 為離道路的距離
 */
export function accessOf(p) {
  const net = roadNet();
  const i = idx(net.o1, dotN(p, N1));
  const j = idx(net.o2, dotN(p, N2));
  const out = [];
  [[i, j, 'a'], [i + 1, j, 'a'], [i, j, 'b'], [i, j + 1, 'b']].forEach(([a, b, dir]) => {
    const e = net.edges.get(`${a}_${b}${dir}`);
    if (!e) return;
    const A = net.nodes.get(e.a);
    const B = net.nodes.get(e.b);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const t = Math.max(0, Math.min(1, ((p[0] - A.x) * dx + (p[1] - A.y) * dy) / (dx * dx + dy * dy)));
    const q = [A.x + dx * t, A.y + dy * t];
    // 不能跨河走上道路（橋上的落點除外）
    if (net.crossT(p, q) != null) return;
    out.push({ edge: e, t, q, off: Math.hypot(q[0] - p[0], q[1] - p[1]) });
  });
  return out;
}

/** 最近的道路（路邊落點、法線方向） */
export function nearestRoad(p) {
  const a = accessOf(p);
  if (!a.length) return null;
  return a.reduce((m, x) => (x.off < m.off ? x : m));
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
  const hordes = opts.hordes || new Set();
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
  const A = accessOf(P);
  const B = accessOf(Q);
  // 同一個街廓：直接走過去
  const sameBlock = A.length && B.length && A.some((x) => B.some((y) => y.edge.id === x.edge.id)) && net.crossT(P, Q) == null && straight < 260;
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
    if (!qIn(a) || !qIn(b)) c *= 6;
    if (circles.length && circles.some((x) => segCircle(a, b, x.c) < x.r)) c *= 8;
    return c;
  };
  const xy = (k) => { const n = net.nodes.get(k); return [n.x, n.y]; };
  // 起點：走到街廓邊上，再沿路段到兩端路口
  const dist = new Map();
  const prev = new Map();
  const heap = [];
  const push = (k, c, pv) => {
    if (c < (dist.get(k) ?? Infinity)) { dist.set(k, c); prev.set(k, pv); heapPush(heap, [c, k]); }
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
    const extra = opts.avoidHorde && hordes.has(k) ? ROADS.hordeAvoidM : 0;
    (net.adj.get(k) || []).forEach(({ to: v, e }) => {
      if (blocked.has(e.id)) return;
      const nv = net.nodes.get(v);
      const nk = net.nodes.get(k);
      push(v, c + extra + edgeCost(e, e.len, [nk.x, nk.y], [nv.x, nv.y]), { k, e });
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
  segs.forEach(([a, b, e]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (e.main) mainM += l;
    costM += l / speedOf(e);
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
    hordes: keys.filter((x) => hordes.has(x)),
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
