import { HORDE } from '../config/roads.js';
import {
  roadNet, worldNodes, fromM,
} from '../map/roads.js';
import { zoneAt } from '../config/zones.js';

/**
 * v19.28：屍群沿道路移動與合併（純計算，不依賴遊戲狀態）。
 * 路線只由屍群編號的亂數決定，合併只看「位置＋基本人數＋擊退紀錄」，所有玩家算出相同的結果，移動本身不需要同步。
 */
export const HORDE_STEP_MS = 30 * 1000;

let GRAPH = null;
/** 屍群可以走的路口與路段（只走世界範圍內的路） */
export function hordeGraph() {
  if (GRAPH) return GRAPH;
  const net = roadNet();
  const nodes = worldNodes();
  const ok = new Set(nodes.map((n) => n.key));
  const danger = new Map(nodes.map((n) => { const ll = fromM(n.x, n.y); return [n.key, zoneAt(ll.lat, ll.lon).danger]; }));
  const adj = new Map(nodes.map((n) => [n.key, (net.adj.get(n.key) || []).filter(({ to }) => ok.has(to)).map(({ to, e }) => ({ to, e: e.id, len: e.len })).sort((a, b) => (a.e < b.e ? -1 : 1))]));
  GRAPH = { net, nodes, adj, danger };
  return GRAPH;
}

/** 從某個路口出發、走到 end 為止的路線（通常不走回頭路；不會闖進比出生地安全兩級以上的區域） */
export function hordeLegs(node, born, end, rnd) {
  const { adj, danger } = hordeGraph();
  const low = (danger.get(node) ?? 0) - HORDE.zoneDrop;
  const legs = [];
  let at = node;
  let prev = null;
  let t = born;
  while (t < end) {
    const all = (adj.get(at) || []).filter((x) => (danger.get(x.to) ?? 0) >= low);
    const fwd = all.filter((x) => x.to !== prev);
    const list = fwd.length ? fwd : all;
    if (!list.length) break;
    const x = list[Math.min(list.length - 1, Math.floor(rnd() * list.length))];
    const t1 = t + (x.len / HORDE.speedMps) * 1000;
    legs.push({ e: x.e, a: at, b: x.to, t0: t, t1 });
    prev = at;
    at = x.to;
    t = t1;
  }
  return legs;
}

/** 某個時間在哪裡（公尺座標、所在路段、進度） */
export function legPos(g, t) {
  const { net } = hordeGraph();
  const l = g.legs.find((x) => t < x.t1) || g.legs[g.legs.length - 1];
  if (!l) { const n = net.nodes.get(g.node); return { x: n.x, y: n.y, node: g.node, leg: null, k: 0 }; }
  const a = net.nodes.get(l.a);
  const b = net.nodes.get(l.b);
  const k = Math.min(1, Math.max(0, (t - l.t0) / (l.t1 - l.t0)));
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, node: k < 0.5 ? l.a : l.b, leg: l, k };
}

/**
 * 推算一輪（start～end）到時間 t 為止的屍群。
 * @param {object} o
 * @param {(slot:number, gen:number, used:Set<string>) => object} o.spawn 產生屍群（含 id、node、base、solo）
 * @param {(slot:number) => object} o.kills 擊退紀錄 { 屍群編號: 時間 }
 * @param {(t:number) => boolean} o.night 是否夜晚（夜晚人數較多）
 */
export class HordeSim {
  constructor(o) {
    Object.assign(this, o);
    this.t = this.start - HORDE_STEP_MS;
    this.groups = [];
    this.pending = Array.from({ length: HORDE.count }, (_, slot) => ({ slot, gen: 0, at: this.start }));
    /** 每個屍群（包含已被合併的）→ 目前屬於哪一群 */
    this.owner = new Map();
  }

  run(t) {
    while (this.t + HORDE_STEP_MS <= Math.min(t, this.end - 1)) { this.t += HORDE_STEP_MS; this.step(this.t); }
    return this;
  }

  weight(g, t) {
    const k = this.night(t) ? HORDE.nightCount : 1;
    return g.parts.reduce((s, p) => s + Math.min(HORDE.sizeMax, Math.max(1, Math.round(p.base * k))), 0);
  }

  leave(g, at) {
    if (g.gen < 50) this.pending.push({ slot: g.slot, gen: g.gen + 1, at });
  }

  step(t) {
    // 擊退
    this.groups = this.groups.filter((g) => {
      const at = Number(this.kills(g.slot)?.[g.id]) || 0;
      if (!at || at > t) return true;
      this.leave(g, at + HORDE.respawnMs);
      return false;
    });
    // 出現（新的一輪、擊退後重生、合併後補充）
    const due = this.pending.filter((p) => p.at <= t).sort((a, b) => a.slot - b.slot);
    if (due.length) {
      this.pending = this.pending.filter((p) => p.at > t);
      const used = new Set(this.groups.map((g) => legPos(g, t).node));
      due.forEach((p) => {
        const s = this.spawn(p.slot, p.gen, used);
        used.add(s.node);
        const g = { ...s, slot: p.slot, gen: p.gen, born: t, parts: [s] };
        g.legs = hordeLegs(s.node, t, this.end, s.rnd);
        this.groups.push(g);
        this.owner.set(g.id, g);
      });
    }
    // 靠近的兩群合併：人數多的留下（相同時編號小的留下），首領帶隊的屍群不合併
    const pos = this.groups.map((g) => legPos(g, t));
    const gone = new Set();
    for (let i = 0; i < this.groups.length; i += 1) {
      for (let j = i + 1; j < this.groups.length && !gone.has(i); j += 1) {
        const a = this.groups[i];
        const b = this.groups[j];
        if (gone.has(j) || a.solo || b.solo || (pos[i].x - pos[j].x) ** 2 + (pos[i].y - pos[j].y) ** 2 > HORDE.mergeM ** 2) continue;
        const wa = this.weight(a, t);
        const wb = this.weight(b, t);
        if (wa + wb > HORDE.mergeMax) continue;
        const keepA = wa > wb || (wa === wb && a.slot < b.slot);
        const [k, d] = keepA ? [a, b] : [b, a];
        k.parts = [...k.parts, ...d.parts];
        d.parts.forEach((p) => this.owner.set(p.id, k));
        gone.add(keepA ? j : i);
        this.leave(d, t + HORDE.refillMs);
      }
    }
    if (gone.size) this.groups = this.groups.filter((_, i) => !gone.has(i));
  }
}

/** 尋路用：隊伍經過某路段、路口的時間會不會遇到屍群（依預定路線，不預測之後的合併） */
export class HordeForecast {
  constructor(groups, at, msPerM, radius) {
    Object.assign(this, { groups, at, msPerM, radius });
    this.byEdge = new Map();
    groups.forEach((g) => g.legs.forEach((l) => {
      if (!this.byEdge.has(l.e)) this.byEdge.set(l.e, []);
      this.byEdge.get(l.e).push({ g, l });
    }));
  }

  /** 走完一段路（成本 c0→c1 公尺、從路段的 f0 走到 f1，0＝e.a、1＝e.b）會遇到的屍群編號 */
  onEdge(e, c0, c1, f0, f1) {
    const list = this.byEdge.get(e.id);
    if (!list) return [];
    const t = this.at + ((c0 + c1) / 2) * this.msPerM;
    const pad = this.radius / e.len;
    return list.filter(({ l }) => {
      if (t < l.t0 || t >= l.t1) return false;
      const k = (t - l.t0) / (l.t1 - l.t0);
      const f = l.a === e.a ? k : 1 - k;
      return f >= Math.min(f0, f1) - pad && f <= Math.max(f0, f1) + pad;
    }).map(({ g }) => g.id);
  }

  /** 走到某一點時附近的屍群編號 */
  near(x, y, c) {
    const t = this.at + c * this.msPerM;
    return this.groups.filter((g) => {
      const p = legPos(g, t);
      return (p.x - x) ** 2 + (p.y - y) ** 2 <= this.radius ** 2;
    }).map((g) => g.id);
  }
}

/** 八個方向的文字 */
export function headingText(leg) {
  if (!leg) return '';
  const { net } = hordeGraph();
  const a = net.nodes.get(leg.a);
  const b = net.nodes.get(leg.b);
  const d = Math.round((Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) + 8) % 8;
  return ['東', '東南', '南', '西南', '西', '西北', '北', '東北'][d];
}
