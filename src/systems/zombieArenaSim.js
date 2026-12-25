import { ZARENA, ZFIGHT, ZORDER_KEYS } from '../config/zombieArena.js';
import { ZSTAT_KEYS, ZRARITY_KEYS, ZNAMES } from '../config/zombiePen.js';
import { seedOf } from '../multiplayer/worldGrid.js';
import { rngOf, makeNpc } from './zombieRaceSim.js';

/**
 * v19.24：屍鬥大競技場的決定性模擬（所有玩家用同樣的名單與指令算出同樣的過程）。
 * 混戰對誤差很敏感：三角函數與次方在不同瀏覽器的最後幾位可能不同，一律四捨五入到小數第 6 位；距離只用開根號（各瀏覽器結果相同）。
 */
const q = (v) => Math.round(v * 1e6) / 1e6;
const cos = (a) => q(Math.cos(a));
const sin = (a) => q(Math.sin(a));
const len = (x, y) => Math.sqrt(x * x + y * y);
const D = (a, b) => len(a.x - b.x, a.y - b.y);
const PI2 = 6.283185;

/** 進場位置（0～23）→ 圓形場地座標（半徑 1） */
export function spotPos(i) {
  const a = (i / ZARENA.spots) * PI2 + 0.13;
  const k = i % 2 ? 0.9 : 0.68;
  return { x: q(cos(a) * k), y: q(sin(a) * k) };
}

/** 毒氣圈與補給位置（和指令無關，所以能提前一個階段預告）：補給在圈的偏外側，兩箱大致相對 */
export function arenaPlan(seed) {
  const zrnd = rngOf(`${seed}:zone`), brnd = rngOf(`${seed}:crate`);
  let x = 0, y = 0, r = 1;
  const zones = [], boxes = [];
  for (let ph = 0; ph < ZARENA.phases; ph += 1) {
    const nr = ZFIGHT.safe[ph];
    if (ph) { const a = zrnd() * PI2; const m = Math.max(0, r - nr) * zrnd(); x += cos(a) * m; y += sin(a) * m; }
    r = nr;
    zones.push([q(x), q(y), r]);
    const a0 = brnd() * PI2;
    boxes.push(!ZFIGHT.supPh.includes(ph) ? [] : Array.from({ length: ZFIGHT.supN }, (_, b) => {
      const a = a0 + (b * PI2) / ZFIGHT.supN + (b ? (brnd() - 0.5) * 1.2 : 0);
      const [r0, r1] = ZFIGHT.supR;
      const m = r * q(Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * brnd()));
      return [q(x + cos(a) * m), q(y + sin(a) * m)];
    }));
  }
  return { zones, boxes };
}

/** 分場：玩家依種子排序平均分配，每場補滿 24 隻；想要的進場位置重複時換到最近的空位 */
export function arenaGroups(day, players) {
  if (!players.length) return [];
  const key = (p, e) => seedOf(`${p}:${day}:${e.key}`);
  const sorted = [...players].sort((a, b) => key('ar', a) - key('ar', b) || (a.key < b.key ? -1 : 1));
  const n = Math.ceil(sorted.length / ZARENA.size);
  const out = Array.from({ length: n }, (_, g) => ({ g, list: [] }));
  sorted.forEach((e, i) => out[i % n].list.push({ ...e }));
  out.forEach((grp) => {
    const ps = [...grp.list];
    const avgLv = ps.reduce((s, e) => s + e.lv, 0) / ps.length;
    const avgR = ps.reduce((s, e) => s + Math.max(0, ZRARITY_KEYS.indexOf(e.r)), 0) / ps.length;
    const names = new Set(ps.map((e) => e.name));
    const free = new Set(Array.from({ length: ZARENA.spots }, (_, i) => i));
    ps.forEach((e) => {
      const want = Math.max(0, Math.min(ZARENA.spots - 1, Math.floor(e.spot) || 0));
      let best = want;
      if (!free.has(want)) {
        let bd = 99;
        free.forEach((s) => { const d = Math.abs(s - want); const w = Math.min(d, ZARENA.spots - d); if (w < bd) { bd = w; best = s; } });
      }
      e.spot = best;
      free.delete(best);
    });
    const left = [...free];
    for (let i = 0; grp.list.length < ZARENA.size; i += 1) {
      const npc = makeNpc(`ar:${day}:${grp.g}`, i, avgLv, avgR);
      const k0 = ZNAMES.indexOf(npc.name);
      for (let j = 0; j < ZNAMES.length && names.has(npc.name); j += 1) npc.name = ZNAMES[(k0 + j) % ZNAMES.length];
      names.add(npc.name);
      grp.list.push({ ...npc, spot: left[i], tac: 0 });
    }
  });
  return out;
}

/** NPC 每階段的指令 */
export function npcOrders(day, g, i) {
  const rnd = rngOf(`arnpc:${day}:${g}:${i}`);
  return Array.from({ length: ZARENA.phases }, () => Math.floor(rnd() * ZORDER_KEYS.length));
}

/** 玩家每階段實際的指令：沒下令時沿用上一階段，從沒下令用報名時選的打法。值＝指令索引＋4（保留絕招） */
export function fillOrders(raw, tac) {
  let cur = Math.max(0, Math.min(3, Math.floor(tac) || 0));
  return Array.from({ length: ZARENA.phases }, (_, p) => {
    const v = raw?.[p];
    if (Number.isInteger(v) && v >= 0 && v < 8) cur = v;
    return cur;
  });
}

/** 「會操作」的玩家每階段怎麼下令（只用來算賠率） */
function smartOrder(e, ph, all, st) {
  const hp = e.hp / e.mx;
  const foes = all.filter((x) => x !== e && !x.dead);
  const near = foes.filter((x) => D(x, e) < 0.22);
  if (st.crate && D(e, st.crate) < 0.45 && hp < 0.8 && foes.filter((x) => D(x, st.crate) < 0.2).length <= 3) return 3;
  if (hp < 0.4) return near.length ? 1 : 2;
  if (near.length <= 3 && near.some((x) => x.hp / x.mx < hp - 0.1)) return 0;
  if (near.length >= 4) return 2;
  return ph === 0 ? 1 : ph >= 4 ? 0 : 2;
}

/**
 * 賠率：模擬多場（指令隨機），算出每隻進入前 1／3／8 名的機率。
 * 玩家的殭屍以「會操作」的場次計算（輪流，每 3 場 1 場），避免賠率過高被套利。
 * 回傳 { step(毫秒上限) → 是否算完, get() → 每隻 { win, top3, top8 } }
 */
export function oddsRunner(list, seed, sims = ZARENA.oddsSims) {
  const types = Object.entries(ZARENA.betTypes);
  const pl = list.map((e, i) => (e.npc ? -1 : i)).filter((i) => i >= 0);
  const mod = Math.max(1, Math.min(3, pl.length));
  const hit = list.map(() => types.map(() => 0));
  const cnt = list.map(() => 0);
  let k = 0;
  const one = () => {
    const rnd = rngOf(`${seed}:odds:${k}`);
    const ord = list.map(() => Array.from({ length: ZARENA.phases }, () => Math.floor(rnd() * ZORDER_KEYS.length)));
    const use = list.map((e) => !!e.npc);
    pl.forEach((i, j) => { if ((k + j) % mod === 0) { ord[i] = 'smart'; use[i] = true; } });
    const { rank } = fight(list, ord, `${seed}:odds:${k}`, { light: true });
    rank.forEach((r, i) => { if (!use[i]) return; cnt[i] += 1; types.forEach(([, t], j) => { if (r <= t.top) hit[i][j] += 1; }); });
    k += 1;
  };
  return {
    step(ms = 12) { const t = Date.now(); while (k < sims) { one(); if (Date.now() - t >= ms) break; } return k >= sims; },
    get progress() { return k / sims; },
    get: () => list.map((_, i) => Object.fromEntries(types.map(([key, t], j) => {
      const p = (hit[i][j] + t.top / list.length) / (cnt[i] + 1); // 樣本少時往平均機率靠
      return [key, Math.round(Math.max(t.odds[0], Math.min(t.odds[1], ZARENA.rtp / p)) * 100) / 100];
    }))),
  };
}

/**
 * 模擬一場混戰。list：24 隻 { sp, s, spot }；orders：每隻每階段的指令（0～7）
 * 回傳 { rank, surv, pts, ko, dmg, sup, frames, zones, boxes }；frames[t] = { e:[[x, y, 血量比例, 能量, 指令, 狀態, 咬倒, 積分]], ev:[…] }
 */
export function fight(list, orders, seed, { light = false } = {}) {
  const c = ZFIGHT;
  const rnd = rngOf(seed);
  const { zones, boxes } = arenaPlan(seed);
  const n = list.length;
  const mean = list.reduce((t, e) => t + ZSTAT_KEYS.reduce((a, k) => a + (e.s[k] || 0), 0) / 4, 0) / n || 1;
  const all = list.map((e, i) => {
    const s = {};
    ZSTAT_KEYS.forEach((k) => { s[k] = q(60 * (Math.max(1, e.s[k] || 0) / mean) ** c.power); });
    if (e.sp === 'mutant') { const k = ZSTAT_KEYS[Math.floor(rnd() * 4)]; s[k] *= rnd() < 0.5 ? 1.2 : 0.85; }
    const f = c.form[e.sp] || 1;
    const hp = (c.hp0 + s.sta * c.hpSta) * f;
    const p = spotPos(e.spot ?? i);
    return { i, sp: e.sp, s, x: p.x, y: p.y, hp, mx: hp, atk: (c.atk0 + s.fer * c.atkFer) * f, v: c.spd0 + s.spd * c.spdK, cd: rnd() * c.cd, ch: 0, ko: 0, dead: 0, iron: 0, rage: 0, hide: 0, amb: false, ord: 'hunt', keep: false, jx: rnd() * PI2, dmg: 0, sup: 0, last: null };
  });
  const mh = all.reduce((t, e) => t + e.mx, 0) / n;
  /** 目前積分（存活分、咬倒、傷害、補給） */
  const score = (e, sv) => Math.round((sv + e.ko * c.ptKO + e.sup * c.ptSup + Math.min(c.ptDmgMax, e.dmg / mh) * c.ptDmg) * 10) / 10;
  let cx = 0, cy = 0, sr = 1, tick = 0;
  let crates = [];
  /** 離這隻最近、還沒被拿走的補給 */
  const crateOf = (e) => crates.reduce((p, b) => (!p || D(e, b) < D(e, p) ? b : p), null);
  let ev = [];
  const frames = [];
  const alive = () => all.filter((e) => !e.dead);
  const hurt = (t, d0, by) => {
    if (t.dead) return;
    const d = t.iron > tick ? d0 * 0.45 : d0;
    t.hp -= d;
    if (by) { by.dmg += d; t.last = by; by.ch = Math.min(100, by.ch + c.chHit); t.ch = Math.min(100, t.ch + c.chHit * 0.6); }
    if (t.hp <= 0) {
      t.hp = 0; t.sv = n - alive().length; t.dead = tick;
      const k = by || t.last;
      if (k && !k.dead) { k.ko += 1; k.hp = Math.min(k.mx, k.hp + k.mx * c.koHeal); }
      ev.push(['ko', t.i, k ? k.i : -1, by ? 0 : 1]);
    }
  };
  const hit = (a, t, m = 1) => {
    let d = a.atk * m * (0.8 + rnd() * 0.4);
    if (a.ord === 'hunt') d *= c.huntOut;
    const crit = rnd() < 0.05 + a.s.bur * 0.0025;
    if (crit) d *= 1.6;
    if (a.rage > tick) { d *= 1.6; a.hp = Math.min(a.mx, a.hp + d * 0.35); }
    if (t.ord === 'roam') d *= c.roamIn;
    if (t.ord === 'hold') d *= c.holdIn;
    if (t.ord === 'hunt') d *= c.huntIn;
    if (t.ord === 'supply') d *= c.supIn;
    ev.push(['hit', t.i, a.i, Math.round(t.iron > tick ? d * 0.45 : d), crit ? 1 : 0]);
    hurt(t, d, a);
    if (t.ord === 'hold' && !t.dead) hurt(a, t.atk * c.holdCounter, t);
  };
  const ult = (a, L) => {
    const foes = L.filter((t) => t !== a && !t.dead && !(t.hide > tick));
    const near = foes.filter((t) => D(a, t) < 0.2);
    const use = () => { a.ch = 0; ev.push(['ult', a.i]); };
    if (a.sp === 'walker') { if (a.hp < a.mx * 0.7) { use(); a.hp = Math.min(a.mx, a.hp + a.mx * 0.22); } return; }
    if (a.sp === 'climber') {
      const t = foes.filter((x) => D(a, x) < 0.5 && len(x.x - cx, x.y - cy) < sr).sort((p, r) => p.hp - r.hp || p.i - r.i)[0];
      if (t) { use(); a.x = t.x + 0.03; a.y = t.y; hit(a, t, 3); }
      return;
    }
    if (!near.length) return;
    if (a.sp === 'infected') { const t = near.sort((p, r) => p.hp - r.hp || p.i - r.i)[0]; use(); for (let i = 0; i < 4 && !t.dead; i += 1) hit(a, t, 0.9); } else if (a.sp === 'tank') { if (near.length >= (tick > 120 ? 1 : 2)) { use(); near.forEach((t) => hit(a, t, 1.5)); } } else if (a.sp === 'berserker') { use(); a.rage = tick + 8; } else if (a.sp === 'night') { use(); a.hide = tick + 6; a.amb = true; } else if (a.sp === 'mutant') {
      const r = rnd();
      use();
      if (r < 0.34) a.hp = Math.min(a.mx, a.hp + a.mx * 0.25);
      else if (r < 0.67) a.rage = tick + 8;
      else near.forEach((t) => hit(a, t, 1.6));
    } else if (a.sp === 'armored') { use(); a.iron = tick + 9; }
  };
  const snap = () => {
    if (light) return;
    const left = alive().length;
    frames.push({ e: all.map((e) => [Math.round(e.x * 1e4) / 1e4, Math.round(e.y * 1e4) / 1e4, Math.max(0, Math.round((e.hp / e.mx) * 1000) / 1000), Math.round(e.ch), ZORDER_KEYS.indexOf(e.ord), e.dead ? 1 : e.hide > tick ? 2 : e.rage > tick ? 3 : e.iron > tick ? 4 : 0, e.ko, score(e, e.dead ? e.sv : n - left)]), ev, crate: crates.map((b) => b.i) });
    ev = [];
  };
  snap();
  for (let ph = 0; ph < ZARENA.phases; ph += 1) {
    [cx, cy, sr] = zones[ph];
    crates = boxes[ph].map(([x, y], i) => ({ i, x, y }));
    alive().forEach((e) => { const o = orders[e.i] === 'smart' ? smartOrder(e, ph, all, { crate: crateOf(e) }) : orders[e.i]?.[ph] ?? 0; e.ord = ZORDER_KEYS[o % 4]; e.keep = o >= 4; });
    for (let k = 0; k < ZARENA.ticks; k += 1) {
      tick += 1;
      const L = alive();
      if (L.length <= 1) { snap(); continue; }
      for (let z = L.length - 1; z > 0; z -= 1) { const j = Math.floor(rnd() * (z + 1)); [L[z], L[j]] = [L[j], L[z]]; }
      for (const e of L) {
        if (e.dead) continue;
        const dc = len(e.x - cx, e.y - cy);
        const out = dc > sr * 0.94;
        if (dc > sr) { hurt(e, e.mx * c.gas[ph], null); if (e.dead) continue; }
        e.ch = Math.min(100, e.ch + (c.chTick + e.s.bur * c.chBur) * (e.ord === 'roam' ? c.roamCh : 1));
        if (e.ch >= 100 && !e.keep) ult(e, L);
        if (e.dead) continue;
        const vis = L.filter((t) => t !== e && !t.dead && !(t.hide > tick));
        let t = null, td = 9;
        for (const x of vis) { const d = D(e, x) * (e.ord === 'hunt' ? 0.6 + (0.4 * x.hp) / x.mx : 1); if (d < td) { td = d; t = x; } }
        const rd = t ? D(e, t) : 9;
        const crate = e.ord === 'supply' ? crateOf(e) : null;
        let gx = e.x, gy = e.y;
        if (out) { gx = cx; gy = cy; } else if (e.ord === 'hunt' && t) { gx = t.x; gy = t.y; } else if (e.ord === 'supply' && crate) { gx = crate.x; gy = crate.y; } else if (e.ord === 'supply' && t) { gx = t.x; gy = t.y; } else if (e.ord === 'roam') {
          e.jx += (rnd() - 0.5) * 0.8;
          let ax = cos(e.jx) * 0.05, ay = sin(e.jx) * 0.05;
          for (const x of vis) { const d = D(e, x) + 0.02; if (d < 0.3) { ax += ((e.x - x.x) / d) * (0.012 / d); ay += ((e.y - x.y) / d) * (0.012 / d); } }
          const pull = dc / sr;
          ax -= ((e.x - cx) / sr) * pull * 0.12; ay -= ((e.y - cy) / sr) * pull * 0.12;
          gx = e.x + ax; gy = e.y + ay;
        }
        const d = len(gx - e.x, gy - e.y);
        const v = e.v * (e.ord === 'roam' ? 1.1 : 1);
        if (d > 0.001 && !(e.ord === 'hunt' && !out && rd < c.reach * 0.8)) { const m = Math.min(v, d); e.x += ((gx - e.x) / d) * m; e.y += ((gy - e.y) / d) * m; }
        const w = len(e.x, e.y);
        if (w > 0.97) { e.x *= 0.97 / w; e.y *= 0.97 / w; }
        if (crate && len(e.x - crate.x, e.y - crate.y) < 0.05) {
          e.hp = Math.min(e.mx, e.hp + e.mx * c.supHeal); e.ch = Math.min(100, e.ch + c.supCh); e.sup += 1; crates = crates.filter((b) => b !== crate); ev.push(['sup', e.i]);
        }
        e.cd -= 1;
        if (t && !t.dead && e.cd <= 0 && D(e, t) < c.reach) {
          e.cd = c.cd - (e.s.spd - 60) * 0.006;
          if (e.ord === 'roam' && rnd() < c.roamMiss) continue;
          let m = 1;
          if (e.amb) { m = 3; e.amb = false; e.hide = 0; }
          hit(e, t, m);
        }
      }
      snap();
    }
  }
  const surv = [];
  [...all].sort((a, b) => (b.dead || 999) - (a.dead || 999) || b.hp / b.mx - a.hp / a.mx || b.ko - a.ko || a.i - b.i).forEach((e, r) => { surv[e.i] = r + 1; });
  const pts = all.map((e) => score(e, n - surv[e.i]));
  const rank = [];
  all.map((e) => e.i).sort((a, b) => pts[b] - pts[a] || surv[a] - surv[b]).forEach((i, r) => { rank[i] = r + 1; });
  return { rank, surv, pts, ko: all.map((e) => e.ko), dmg: all.map((e) => Math.round(e.dmg)), sup: all.map((e) => e.sup), dead: all.map((e) => e.dead), zones, boxes, frames };
}
