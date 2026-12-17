import {
  ZRACE, ZTRACKS, ZTRACK_KEYS, ZSTAT_KEYS, ZSPECIES, ZSPECIES_KEYS, ZRARITY, ZRARITY_KEYS, ZAPT, ZAPT_ODDS, ZNAMES, ZPEN, zTrainCap,
} from '../config/zombiePen.js';
import { seedOf } from '../multiplayer/worldGrid.js';

/**
 * v19.4：殭屍競賽的決定性模擬（所有玩家用同樣的種子算出同樣的分組、NPC、比賽過程與賠率）。
 * 參賽者 entry = { key, zid, name, sp, r, lv, s:{spd,sta,bur,fer}, inj, own, npc }
 */

/** 以字串為種子的亂數（mulberry32） */
export function rngOf(str) {
  let a = seedOf(str) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickW(table, rnd) {
  const e = Object.entries(table);
  const tot = e.reduce((s, [, w]) => s + Math.max(0, w), 0);
  let r = rnd() * tot;
  for (const [k, w] of e) {
    r -= Math.max(0, w);
    if (r <= 0) return k;
  }
  return e[e.length - 1][0];
}

/** 某一天的賽道 */
export const trackOf = (day) => ZTRACK_KEYS[Math.floor(rngOf(`ztrack:${day}`)() * ZTRACK_KEYS.length)];

/** 能力公式（與圈養欄相同） */
export function statOf(z, k) {
  const cap = ZRARITY[z.r]?.cap || 60;
  const bias = (z.bias || ZSPECIES[z.sp]?.bias || {})[k] ?? 1;
  const prog = Math.max(0, Math.min(1, ((z.lv || 1) - 1) / (ZPEN.maxLevel - 1)));
  return Math.round(cap * bias * (0.3 + 0.7 * prog * (ZAPT[z.apt?.[k]] || 0.6)) + (z.tr?.[k] || 0));
}

/** NPC 殭屍：等級與品級以這組玩家的平均為準 */
export function makeNpc(seed, i, avgLv, avgR) {
  const rnd = rngOf(`znpc:${seed}:${i}`);
  const sp = ZSPECIES_KEYS[Math.floor(rnd() * ZSPECIES_KEYS.length)];
  const ri = Math.max(0, Math.min(ZRARITY_KEYS.length - 1, Math.round(avgR + (rnd() < 0.3 ? -1 : rnd() < 0.3 ? 1 : 0))));
  const lv = Math.max(1, Math.min(ZPEN.maxLevel, Math.round(avgLv + (rnd() * 6 - 3))));
  const apt = Object.fromEntries(ZSTAT_KEYS.map((k) => [k, pickW(ZAPT_ODDS, rnd)]));
  const z = { sp, r: ZRARITY_KEYS[ri], lv, apt, tr: Object.fromEntries(ZSTAT_KEYS.map((k) => [k, Math.floor(rnd() * (zTrainCap(lv) + 1))])) };
  if (sp === 'mutant') {
    const keys = [...ZSTAT_KEYS].sort(() => rnd() - 0.5);
    z.bias = { [keys[0]]: 1.15, [keys[1]]: 1.15, [keys[2]]: 0.85, [keys[3]]: 0.9 };
  }
  return {
    key: `n:${i}`, zid: '', name: ZNAMES[Math.floor(rnd() * ZNAMES.length)], sp, r: z.r, lv,
    s: Object.fromEntries(ZSTAT_KEYS.map((k) => [k, statOf(z, k)])), inj: false, own: '野生', npc: true,
  };
}

/**
 * 分組：玩家依種子排序後平均分到 ceil(n/16) 組，每組不足 16 由 NPC 補滿。
 * 回傳 [{ g, list:[entry…16] }]
 */
export function groupsOf(day, players) {
  if (!players.length) return [];
  const sorted = [...players].sort((a, b) => seedOf(`${day}:${a.key}`) - seedOf(`${day}:${b.key}`) || (a.key < b.key ? -1 : 1));
  const n = Math.ceil(sorted.length / ZRACE.size);
  const out = Array.from({ length: n }, (_, g) => ({ g, list: [] }));
  sorted.forEach((e, i) => out[i % n].list.push(e));
  out.forEach((grp) => {
    const ps = grp.list;
    const avgLv = ps.reduce((s, e) => s + e.lv, 0) / ps.length;
    const avgR = ps.reduce((s, e) => s + Math.max(0, ZRARITY_KEYS.indexOf(e.r)), 0) / ps.length;
    const used = new Set(ps.map((e) => e.name));
    for (let i = 0; grp.list.length < ZRACE.size; i += 1) {
      const npc = makeNpc(`${day}:${grp.g}`, i, avgLv, avgR);
      // NPC 名字不重複
      const k0 = ZNAMES.indexOf(npc.name);
      for (let j = 0; j < ZNAMES.length && used.has(npc.name); j += 1) npc.name = ZNAMES[(k0 + j) % ZNAMES.length];
      if (used.has(npc.name)) npc.name = `${npc.name}${i + 2}`;
      used.add(npc.name);
      grp.list.push(npc);
    }
    // 跑道順序也依種子
    grp.list.sort((a, b) => seedOf(`lane:${day}:${grp.g}:${a.key}`) - seedOf(`lane:${day}:${grp.g}:${b.key}`));
  });
  return out;
}

/**
 * 模擬一場比賽。
 * 回傳 { order:[index…], dist:[[每段累計距離]…], ev:[[段, index, 事件]…], hurt:[index…], dead:[index…] }
 */
export function simulate(list, trackKey, seed, { light = false, chase = false } = {}) {
  const T = ZTRACKS[trackKey] || ZTRACKS.straight;
  const rnd = rngOf(seed);
  const segs = T.segs || ZRACE.segs;
  const decayFrom = T.decayFrom ?? ZRACE.decayFrom;
  const evMul = T.eventMul || 1;
  const n = list.length;
  // 每隻這場的能力（變異體隨機一項 ×1.3 或 ×0.7；帶傷 ×0.8）
  const st = list.map((e) => {
    const s = { ...e.s };
    if (e.sp === 'mutant') {
      const k = ZSTAT_KEYS[Math.floor(rnd() * 4)];
      s[k] = Math.round(s[k] * (rnd() < 0.5 ? 1.3 : 0.7));
    }
    if (e.inj) ZSTAT_KEYS.forEach((k) => { s[k] *= ZRACE.injuredMul; });
    return s;
  });
  const pos = new Array(n).fill(0);
  const dist = list.map(() => []);
  const ev = [];
  const hurt = new Set();
  for (let seg = 0; seg < segs; seg += 1) {
    const mul = new Array(n).fill(1);
    const add = new Array(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      const e = list[i];
      const s = st[i];
      // 每段距離：速度為主，耐力（配速）與爆發（起跑、衝刺）也有貢獻；耐力跟不上速度時後段衰減
      let base = (s.spd * ZRACE.wSpd * (T.spdMul || 1) + s.sta * ZRACE.wSta * (T.staMul || 1)
        + s.bur * (seg === 0 || seg === segs - 1 ? ZRACE.burstPct : ZRACE.wBur)) * (1 - ZRACE.jitter + rnd() * 2 * ZRACE.jitter);
      if (seg >= decayFrom) base *= Math.max(0.4, 1 - Math.max(0, s.spd - s.sta) * ZRACE.decayPer * (T.decayMul || 1) * (seg - decayFrom + 1));
      if (e.sp === 'infected' && seg < 2) base *= 1.15;
      if (e.sp === 'night') base *= 1 + (T.nightBonus || 0.05);
      if (e.sp === 'climber' && seg === 2 && rnd() < 0.2 * (T.climbMul || 1)) {
        base *= 1.6;
        if (!light) ev.push([seg, i, 'climb']);
      }
      add[i] = base * (T.form?.[e.sp] || 1); // 賽道適性
      const fallP = e.sp === 'armored' ? 0 : ZRACE.fallP * evMul * (e.sp === 'walker' ? 0.5 : 1);
      if (rnd() < fallP) {
        mul[i] *= 0.5;
        if (!light) ev.push([seg, i, 'fall']);
      } else if (e.sp !== 'armored' && rnd() < ZRACE.obstacleP * evMul) {
        mul[i] *= 0.7;
        if (!light) ev.push([seg, i, 'stuck']);
      }
    }
    // 相鄰衝突（依目前位置排序）
    const ord = [...Array(n).keys()].sort((a, b) => pos[b] - pos[a]);
    const duel = (a, b) => {
      const fa = st[a].fer ** ZRACE.ferPow;
      const pa = fa / Math.max(1, fa + st[b].fer ** ZRACE.ferPow);
      const [w, l] = rnd() < pa ? [a, b] : [b, a];
      mul[w] *= T.duelWinMul || ZRACE.duelWinMul;
      if (rnd() < ZRACE.duelFallP && list[l].sp !== 'armored') {
        mul[l] *= 0.5;
        if (!light) ev.push([seg, l, 'shoved', w]);
      } else {
        mul[l] *= list[l].sp === 'armored' ? 0.95 : list[w].sp === 'berserker' ? ZRACE.berserkMul : ZRACE.biteMul;
        const immune = list[l].sp === 'tank' || list[l].sp === 'armored';
        if (!immune && rnd() < ZRACE.injureP) hurt.add(l);
        if (!light) ev.push([seg, l, 'bitten', w]);
      }
    };
    for (let j = 0; j + 1 < n; j += 1) {
      if (rnd() >= ZRACE.duelP * (T.duelMul || 1)) continue;
      duel(ord[j], ord[j + 1]);
    }
    // v19.15.1：第 3 名也會追擊第 1 名（領先者不再只面對一隻）
    if (chase && n >= 3 && rnd() < ZRACE.duelP * (T.duelMul || 1)) duel(ord[0], ord[2]);
    for (let i = 0; i < n; i += 1) {
      pos[i] += add[i] * mul[i];
      dist[i].push(Math.round(pos[i] * 10) / 10);
    }
  }
  const order = [...Array(n).keys()].sort((a, b) => pos[b] - pos[a] || a - b);
  // 帶傷出賽：15% 死亡（坦克屍、裝甲殭屍不會受傷）
  const dead = [];
  list.forEach((e, i) => { if (e.inj && rnd() < ZRACE.injuredDeathP) dead.push(i); });
  return { order, dist, ev, hurt: [...hurt], dead, segs };
}

/** 依模擬算出每隻的奪冠、前三機率與賠率 */
export function oddsOf(list, trackKey, seed, sims = ZRACE.oddsSims, opts = {}) {
  const win = new Array(list.length).fill(0);
  const top = new Array(list.length).fill(0);
  for (let i = 0; i < sims; i += 1) {
    const r = simulate(list, trackKey, `${seed}:odds:${i}`, { ...opts, light: true });
    win[r.order[0]] += 1;
    r.order.slice(0, 3).forEach((x) => { top[x] += 1; });
  }
  const clamp = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));
  return list.map((_, i) => {
    const pw = win[i] / sims;
    const pt = top[i] / sims;
    return {
      pw, pt,
      win: Math.round(clamp(ZRACE.rtp / Math.max(pw, 1e-6), ZRACE.winOdds) * 100) / 100,
      top3: Math.round(clamp(ZRACE.rtp / Math.max(pt, 1e-6), ZRACE.top3Odds) * 100) / 100,
    };
  });
}

/** 能力評分（名單顯示用） */
export const ratingOf = (e) => Math.round(ZSTAT_KEYS.reduce((s, k) => s + (e.s[k] || 0), 0));
