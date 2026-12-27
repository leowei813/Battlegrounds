/**
 * v19.27：陣地防線重播的走位。戰報只記錄每一波前後的結果，這裡排出每隻殭屍幾時走到哪裡，
 * 設施與防線的耐久都跟著「殭屍實際碰到」才下降（只影響畫面，不影響戰果）。
 */
import { PDEF, PDEF_ZT, PDEF_BOSS } from '../config/posDefense.js';
import { TURRET_RANGE } from './turretArt.js';
import { COLS, ROWS, Y0, YW, cellOf } from '../systems/posDefSim.js';

const MIX = Object.keys(PDEF_ZT);
const LEN = YW - Y0;
/** 首領走到防線的波內進度（會撞上防線時早一點到，留時間攻擊） */
export const bossEnd = (hit) => (hit ? 0.8 : 1 / 1.1);
/** 衝到防線的殭屍留在牆前攻擊到這個進度 */
export const SIEGE_END = 0.97;
/** 停下來攻擊每座設施的秒數，以及停下來的時間最多占整段路程多少 */
const HIT_SEC = 1.4;
const STOP_MAX = 0.4;
/** 停在設施前多遠攻擊 */
const REACH = 1.4;
/** 設施前後多遠算碰到（與戰鬥模擬相同） */
const TOUCH = 2;
/** 完整：照實際數量畫（上限只是保險）；精簡：畫一半，且手機最多 120 隻、網頁最多 250 隻 */
export const REPLAY_CAP = { full: 600, web: 250, mobile: 120 };
export const replayCap = (g, mobile) => (g.state.settings?.pdLite ? REPLAY_CAP[mobile ? 'mobile' : 'web'] : REPLAY_CAP.full);

/** 殭屍走到某個位置（y）的行進進度；中途會停下來攻擊設施 */
export function timeAt(z, y, after = false) {
  const st = z.stops || [];
  const walk = 1 - st.length * (z.stop || 0);
  const n = st.filter((s) => (after ? s <= y : s < y)).length;
  return ((y - Y0) / LEN) * walk + n * (z.stop || 0);
}

/** 行進進度 p（0～1）時的位置與是否正在攻擊設施 */
export function placeAt(z, p) {
  const st = z.stops || [];
  const walk = 1 - st.length * (z.stop || 0);
  for (let i = 0; i < st.length; i += 1) {
    const a = timeAt(z, st[i]);
    if (p < a) return { y: Y0 + ((p - i * z.stop) / walk) * LEN, hit: false };
    if (p < a + z.stop) return { y: st[i], hit: true };
  }
  return { y: Math.min(YW, Y0 + ((p - st.length * (z.stop || 0)) / walk) * LEN), hit: false };
}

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
function assignGuns(rep, w, zs, touch) {
  const guns = Object.entries(slotsOf.get(rep)?.slots || {}).filter(([key, s]) => s.t !== 'light' && (rep.facHp?.[key]?.[w] ?? 100) > 0).map(([key, s]) => {
    const [c, r] = cellOf(key);
    // 這一波會被打壞的設施：只安排在殭屍可能碰到它之前
    const until = rep.broke?.[key]?.[0] === w ? touch(c, r) : 1;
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
        const a = Math.max(T(0.02), T(timeAt(z, g.y - half))); // 進入射程
        const b = Math.min(T(hi), T(timeAt(z, Math.min(YW, g.y + half), true)), g.until); // 離開射程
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

/** 牆前的殭屍站的位置 */
export const siegeY = (i) => YW - 0.6 - (i % 4) * 0.55;
/** 在牆前至少攻擊多久才會被打倒（波內進度） */
const SIEGE_MIN = 1.2 / WAVE_SEC;

/**
 * 衝到防線、防線守住時：砲塔繼續射擊牆前的殭屍，在這一波結束前一隻隻打倒（siege＝倒下的波內進度）。
 * 砲塔排不過來的，由守軍在同一段時間內打倒（不顯示血條）。
 */
function assignSiege(rep, w, zs, R) {
  const guns = Object.entries(slotsOf.get(rep)?.slots || {}).filter(([key, s]) => s.t in TURRET_RANGE && s.t !== 'light' && (rep.facHp?.[key]?.[w + 1] ?? 100) > 0).map(([key, s]) => {
    const [c, r] = cellOf(key);
    return { key, x: COLS[c], y: ROWS[r], range: TURRET_RANGE[s.t], busy: zs.filter((z) => z.gun === key).map((z) => z.hit) };
  });
  const gap = TURN_SEC / WAVE_SEC;
  zs.filter((z) => !z.dies).sort((a, b) => (a.ph + a.dur) - (b.ph + b.dur)).forEach((z) => {
    const at = z.ph + z.dur;
    const from = Math.min(SIEGE_END, at + SIEGE_MIN);
    z.siege = from + (SIEGE_END - from) * (0.35 + R(z.i, 9) * 0.65);
    const x = -14 + z.col * 4;
    let best = null;
    for (const sec of [0.9, 0.45, 0.2]) {
      const d = sec / WAVE_SEC;
      guns.filter((g) => Math.hypot(g.x - x, g.y - siegeY(z.i)) < g.range - 0.5).forEach((g) => {
        [Math.max(from, at + d), z.siege, SIEGE_END, ...g.busy.map(([, v]) => v + gap + d)].forEach((e) => {
          if (e < from || e - d < at || e > SIEGE_END || g.busy.some(([u, v]) => e > u - gap + 1e-9 && e - d < v + gap - 1e-9)) return;
          if (!best || e < best.e) best = { g, s: e - d, e };
        });
      });
      if (best) break;
    }
    if (!best) return;
    best.g.busy.push([best.s, best.e]);
    z.gun = best.g.key; z.hit = [best.s, best.e]; z.siege = best.e;
  });
}

/** 一波的走位：zs 每隻殭屍、cell 各設施的接觸時段、wall 衝到防線的時間 */
export function wavePlan(rep, w, cap = REPLAY_CAP.full) {
  const W = rep?.waves?.[w];
  if (!W) return null;
  if (!cache.has(rep)) cache.set(rep, new Map());
  const id = `${w}:${cap}`;
  const store = cache.get(rep);
  if (store.has(id)) return store.get(id);
  const R = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7 + w * 17.3) * 43758.5453; return s - Math.floor(s); };
  const N = cap >= REPLAY_CAP.full ? Math.max(1, Math.min(cap, W.n)) : Math.max(6, Math.min(cap, Math.round(W.n / 2)));
  const lanes = rep.plan?.lanes?.[w] || [0, 6];
  const zs = Array.from({ length: N }, (_, i) => {
    const ph = R(i, 2) * 0.25;
    return {
      i, kind: MIX[Math.floor(R(i, 7) * (w === 2 ? 3 : w === 1 ? 2 : 4))] || 'walker', col: lanes[0] + R(i, 1) * (lanes[1] - lanes[0] + 1),
      ph, dur: (0.92 - ph) * (0.8 + R(i, 3) * 0.2), dies: true, dieAt: 0.45 + R(i, 5) * 0.5,
    };
  });
  const evs = (rep.events || []).filter((e) => e[0] === w && e[3] === 'boss');
  const bossHit = w === 4 && evs.some((e) => e[2].includes('衝到防線'));
  const lost = W.wallBefore - W.wall;
  const bossDmg = bossHit ? Math.min(Math.max(0, lost), PDEF_BOSS[rep.plan?.boss]?.wall || 0) : 0;
  // 衝到防線的數量與戰報相同（防線被突破時，沒被擊倒的都算）
  const last = W.wall <= 0 ? W.n - W.kills : W.leak - (bossHit ? 1 : 0);
  const reach = Math.min(N, Math.max(lost > bossDmg ? 1 : 0, Math.round((last * N) / Math.max(1, W.n))));
  zs.map((z) => [R(z.i, 4), z]).sort((a, b) => b[0] - a[0]).slice(0, reach).forEach(([, z]) => { z.dies = false; z.dur = (0.82 - z.ph) * (0.8 + R(z.i, 3) * 0.2); });
  // 有設施受損的列：至少安排兩隻走過整列（不會還沒碰到就扣血）
  const hurt = Object.entries(rep.facHp || {}).filter(([, h]) => h[w] != null && h[w + 1] != null && h[w + 1] < h[w]).map(([key]) => { const [c, r] = cellOf(key); return { key, c, r }; });
  const cols = [...new Set(hurt.map((h) => h.c))];
  const spare = zs.filter((z) => z.dies);
  cols.forEach((c) => { for (let n = 0; n < 2 && spare.length; n += 1) { const z = spare.shift(); z.col = c + 0.3 + n * 0.4; z.dieAt = 0.975; z.keep = true; } });
  // 經過會受損的設施時停下來攻擊
  zs.forEach((z) => {
    z.stops = hurt.filter((h) => h.c === Math.floor(z.col)).map((h) => ROWS[h.r] - REACH).sort((a, b) => a - b);
    z.stop = z.stops.length ? Math.min(HIT_SEC / WAVE_SEC / z.dur, STOP_MAX / z.stops.length) : 0;
  });
  const end = bossEnd(bossHit);
  const touch = (c, r) => Math.min(w === 4 && c === lanes[0] + 1 ? ((ROWS[r] - TOUCH - Y0) / LEN) * end : 1, ...zs.filter((z) => Math.floor(z.col) === c).map((z) => z.ph + timeAt(z, ROWS[r] - TOUCH) * z.dur));
  assignGuns(rep, w, zs, touch);
  if (W.wall > 0) assignSiege(rep, w, zs, R);
  const cell = {};
  hurt.forEach(({ key, c, r }) => {
    const p0 = (ROWS[r] - TOUCH - Y0) / LEN; const p1 = (ROWS[r] + TOUCH - Y0) / LEN;
    const hits = zs.filter((z) => Math.floor(z.col) === c).map((z) => [z, timeAt(z, ROWS[r] - REACH)]).filter(([z, a]) => !z.dies || z.dieAt >= a + z.stop).map(([z, a]) => [z.ph + a * z.dur, z.ph + (a + z.stop) * z.dur]);
    if (w === 4 && c === lanes[0] + 1 && (bossHit || !hits.length)) hits.push([p0 * end, p1 * end]);
    cell[key] = hits;
  });
  const wall = zs.filter((z) => !z.dies).map((z) => [z.ph + z.dur, z.siege || SIEGE_END]);
  const out = { zs, cell, wall, bossHit, bossDmg, lost, bossEnd: end };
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

/** 重播到目前時間點的防線耐久：殭屍在牆前攻擊時逐漸下降 */
export function wallAt(rep, w, f, cap) {
  const W = rep?.waves?.[w];
  if (!W) return rep?.wallEnd ?? 0;
  const P = wavePlan(rep, w, cap);
  if (P.lost <= 0) return W.wallBefore - P.lost * clamp(f);
  const hit = (x, end = SIEGE_END) => clamp((f - x) / (end - x));
  const boss = P.bossHit ? P.bossDmg * hit(P.bossEnd) : 0;
  const n = P.wall.length;
  return W.wallBefore - boss - (n ? ((P.lost - P.bossDmg) * P.wall.reduce((s, [a, b]) => s + hit(a, b), 0)) / n : 0);
}

/** 事件在重播中出現的時間：設施被打壞、首領撞防線要對上畫面 */
export function eventAt(rep, e, cap) {
  if (e[3] === 'boss' && e[2].includes('衝到防線')) return bossEnd(true);
  const m = /第 (\d+) 排第 (\d+) 格/.exec(e[2]);
  const hits = m && wavePlan(rep, e[0], cap)?.cell[`${m[2] - 1},${m[1] - 1}`];
  return hits?.length ? Math.max(...hits.map((x) => x[1])) : e[1];
}

/** 正在被攻擊的殭屍剩下的血量比例；還沒被打到時是 1 */
export const zombieHp = (z, f) => (z.hit && f > z.hit[0] ? clamp((z.hit[1] - f) / (z.hit[1] - z.hit[0])) : 1);
