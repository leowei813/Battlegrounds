/**
 * v19.27：陣地防線重播的走位。戰報只記錄每一波前後的結果，這裡排出每隻殭屍幾時走到哪裡，
 * 設施與防線的耐久都跟著「殭屍實際碰到」才下降（只影響畫面，不影響戰果）。
 */
import { PDEF, PDEF_ZT, PDEF_BOSS } from '../config/posDefense.js';
import { TURRET_RANGE } from './turretArt.js';
import { COLS, ROWS, Y0, YW, cellOf } from '../systems/posDefSim.js';

const MIX = Object.keys(PDEF_ZT);
const LEN = YW - Y0;
/** 首領走到防線的波內進度 */
const BOSS_END = 1 / 1.1;
/** 設施前後多遠算碰到（與戰鬥模擬相同） */
const TOUCH = 2;
export const REPLAY_CAP = { web: 250, mobile: 120 };

const cache = new WeakMap();
const slotsOf = new WeakMap();
const battleCache = new WeakMap();
/** 開戰當下的設施；舊戰報沒有記錄時，用現在的設施並排除戰後才建造的（等級只能用現在的） */
export function battleSlots(rep, now) {
  if (!rep.slots) return Object.fromEntries(Object.entries(now || {}).filter(([k]) => !rep.facHp || rep.facHp[k]));
  let x = battleCache.get(rep);
  if (!x) {
    x = Object.fromEntries(Object.entries(rep.slots).map(([k, [t, lv, br, dmg]]) => [k, { t, lv, br: br || null, dmg: dmg || 0 }]));
    battleCache.set(rep, x);
  }
  return x;
}

/** 告訴走位這場戰鬥有哪些設施（用來安排誰打倒哪一隻） */
export function bindSlots(rep, slots) {
  const sig = Object.entries(slots || {}).map(([k, s]) => `${k}${s.t}`).join();
  if (slotsOf.get(rep)?.sig === sig) return;
  slotsOf.set(rep, { sig, slots });
  cache.delete(rep);
}

const WAVE_SEC = PDEF.replayMs / 5000;
/** 貼近才有作用的設施：射程與每隻的作用秒數 */
const TRAP = 4;
const TRAP_SEC = 0.5;
/** 砲塔換目標時轉向所需的秒數 */
const TURN_SEC = 0.25;

/**
 * 安排每隻會倒下的殭屍由哪座設施打倒：hit＝開始與結束被攻擊的波內進度，血條只在這段時間下降。
 * 一座砲塔同時只打一隻；附近沒有空的設施時延後倒下，真的排不到就直接倒下（不顯示血條）。
 */
function assignGuns(rep, w, zs) {
  const guns = Object.entries(slotsOf.get(rep)?.slots || {}).filter(([key, s]) => s.t !== 'light' && (rep.facHp?.[key]?.[w] ?? 100) > 0).map(([key, s]) => {
    const [c, r] = cellOf(key);
    // 這一波會被打壞的設施：只安排在殭屍可能碰到它之前
    const until = rep.broke?.[key]?.[0] === w ? ((ROWS[r] - TOUCH - Y0) / LEN) * 0.736 : 1;
    return { key, x: COLS[c], y: ROWS[r], tur: s.t in TURRET_RANGE, range: TURRET_RANGE[s.t] || TRAP, until, busy: [] };
  });
  if (!guns.length) return;
  const dying = zs.filter((z) => z.dies).sort((a, b) => (b.keep ? 1 : 0) - (a.keep ? 1 : 0) || (a.ph + a.dieAt * a.dur) - (b.ph + b.dieAt * b.dur));
  const turN = guns.filter((g) => g.tur).length;
  const full = Math.max(0.3, Math.min(1.5, (turN * WAVE_SEC * 0.35) / Math.max(1, dying.length)));
  const gap = TURN_SEC / WAVE_SEC;
  dying.forEach((z) => {
    const x = -14 + z.col * 4;
    const T = (p) => z.ph + p * z.dur;
    const lo = z.keep ? 0.965 : 0.3; const hi = z.keep ? 0.99 : 0.95;
    const want = T(z.dieAt);
    let best = null;
    for (const sec of [full, full * 0.6, 0.2]) {
      guns.forEach((g) => {
        const dx = Math.abs(g.x - x);
        if (dx >= g.range - 0.5) return;
        const half = Math.sqrt((g.range - 0.5) ** 2 - dx * dx);
        const a = Math.max(T(0.02), T((g.y - half - Y0) / LEN)); // 進入射程
        const b = Math.min(T(hi), T((g.y + half - Y0) / LEN), g.until); // 離開射程
        const d = (g.tur ? sec : TRAP_SEC) / WAVE_SEC;
        const e0 = Math.max(a + d, T(lo));
        if (e0 > b) return;
        const ends = [Math.max(e0, Math.min(b, want))];
        if (g.tur) g.busy.forEach(([u, v]) => ends.push(u - gap, v + gap + d));
        ends.forEach((e) => {
          if (e < e0 || e > b || (g.tur && g.busy.some(([u, v]) => e > u - gap + 1e-9 && e - d < v + gap - 1e-9))) return;
          const cost = Math.abs(e - want);
          if (!best || cost < best.cost) best = { cost, g, s: e - d, e };
        });
      });
      if (best) break;
    }
    if (!best) return;
    best.g.busy.push([best.s, best.e]);
    z.gun = best.g.key; z.hit = [best.s, best.e];
    z.dieAt = (best.e - z.ph) / z.dur;
  });
}
const clamp = (x) => Math.max(0, Math.min(1, x));

/** 一波的走位：zs 每隻殭屍、cell 各設施的接觸時段、wall 衝到防線的時間 */
export function wavePlan(rep, w, cap = REPLAY_CAP.web) {
  const W = rep?.waves?.[w];
  if (!W) return null;
  if (!cache.has(rep)) cache.set(rep, new Map());
  const id = `${w}:${cap}`;
  const store = cache.get(rep);
  if (store.has(id)) return store.get(id);
  const R = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7 + w * 17.3) * 43758.5453; return s - Math.floor(s); };
  const N = Math.max(6, Math.min(cap, Math.round(W.n / 2)));
  const lanes = rep.plan?.lanes?.[w] || [0, 6];
  const killRate = W.n ? W.kills / W.n : 1;
  const zs = Array.from({ length: N }, (_, i) => {
    const ph = R(i, 2) * 0.25;
    return {
      i, kind: MIX[Math.floor(R(i, 7) * (w === 2 ? 3 : w === 1 ? 2 : 4))] || 'walker', col: lanes[0] + R(i, 1) * (lanes[1] - lanes[0] + 1),
      ph, dur: (0.92 - ph) * (0.8 + R(i, 3) * 0.2), dies: R(i, 4) < killRate, dieAt: 0.45 + R(i, 5) * 0.5,
    };
  });
  const evs = (rep.events || []).filter((e) => e[0] === w && e[3] === 'boss');
  const bossHit = w === 4 && evs.some((e) => e[2].includes('衝到防線'));
  const lost = W.wallBefore - W.wall;
  const bossDmg = bossHit ? Math.min(Math.max(0, lost), PDEF_BOSS[rep.plan?.boss]?.wall || 0) : 0;
  // 防線有受損：至少畫出一隻衝到防線的殭屍
  if (lost > bossDmg && !zs.some((z) => !z.dies)) zs[0].dies = false;
  // 有設施受損的列：至少安排兩隻走過整列（不會還沒碰到就扣血）
  const hurt = Object.entries(rep.facHp || {}).filter(([, h]) => h[w] != null && h[w + 1] != null && h[w + 1] < h[w]).map(([key]) => { const [c, r] = cellOf(key); return { key, c, r }; });
  const cols = [...new Set(hurt.map((h) => h.c))];
  const spare = zs.filter((z) => z.dies);
  cols.forEach((c) => { for (let n = 0; n < 2 && spare.length; n += 1) { const z = spare.shift(); z.col = c + 0.3 + n * 0.4; z.dieAt = 0.975; z.keep = true; } });
  assignGuns(rep, w, zs);
  const cell = {};
  hurt.forEach(({ key, c, r }) => {
    const p0 = (ROWS[r] - TOUCH - Y0) / LEN; const p1 = (ROWS[r] + TOUCH - Y0) / LEN;
    const hits = zs.filter((z) => Math.floor(z.col) === c && (!z.dies || z.dieAt >= p1)).map((z) => [z.ph + p0 * z.dur, z.ph + p1 * z.dur]);
    if (w === 4 && c === lanes[0] + 1 && (bossHit || !hits.length)) hits.push([p0 * BOSS_END, p1 * BOSS_END]);
    cell[key] = hits;
  });
  const wall = zs.filter((z) => !z.dies).map((z) => z.ph + z.dur);
  const out = { zs, cell, wall, bossHit, bossDmg, lost };
  store.set(id, out);
  return out;
}

/** 重播到目前時間點，設施剩下的耐久比例（0～1）；舊戰報沒有紀錄時回傳 null */
export function facHpAt(rep, key, w, f, cap) {
  const h = rep?.facHp?.[key];
  if (!h || h[w] == null) return null;
  const to = h[w + 1] ?? h[w];
  if (to >= h[w]) return h[w] / 100;
  const hits = wavePlan(rep, w, cap)?.cell[key] || [];
  const p = hits.length ? hits.reduce((s, [a, b]) => s + clamp((f - a) / (b - a)), 0) / hits.length : clamp(f);
  return Math.max(0, h[w] + (to - h[w]) * (p > 0.9999 ? 1 : p)) / 100;
}

/** 重播到目前時間點的防線耐久：每有一隻衝到才扣 */
export function wallAt(rep, w, f, cap) {
  const W = rep?.waves?.[w];
  if (!W) return rep?.wallEnd ?? 0;
  const P = wavePlan(rep, w, cap);
  if (P.lost <= 0) return W.wallBefore - P.lost * clamp(f);
  const boss = P.bossHit && f >= BOSS_END ? P.bossDmg : 0;
  const n = P.wall.length;
  return W.wallBefore - boss - (n ? ((P.lost - P.bossDmg) * P.wall.filter((x) => f >= x).length) / n : 0);
}

/** 事件在重播中出現的時間：設施被打壞、首領撞防線要對上畫面 */
export function eventAt(rep, e, cap) {
  if (e[3] === 'boss' && e[2].includes('衝到防線')) return BOSS_END;
  const m = /第 (\d+) 排第 (\d+) 格/.exec(e[2]);
  const hits = m && wavePlan(rep, e[0], cap)?.cell[`${m[2] - 1},${m[1] - 1}`];
  return hits?.length ? Math.max(...hits.map((x) => x[1])) : e[1];
}

/** 正在被攻擊的殭屍剩下的血量比例；還沒被打到時是 1 */
export const zombieHp = (z, f) => (z.hit && f > z.hit[0] ? clamp((z.hit[1] - f) / (z.hit[1] - z.hit[0])) : 1);
