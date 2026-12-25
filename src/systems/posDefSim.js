/**
 * v19.18：陣地防線的屍潮模擬（固定種子，所有玩家算出同樣的結果）。
 * 戰場座標與畫面相同：屍潮從 y=-50 往防線 y=18.6 前進，7 列 x = -12～12（每列 4），6 排 y = -6～14。
 */
import {
  PDEF, PDEF_FACS, PDEF_BRANCH, PDEF_LVM, PDEF_WALL, PDEF_ZT, PDEF_BOSS, PDEF_BOSS_KEYS, PDEF_WAVES,
  PDEF_TRAITS, PDEF_HORDE, PDEF_CARDS, PDEF_CARD, PDEF_FAC_HP, facHpMax, triggerWave,
} from '../config/posDefense.js';
import { rngOf } from './zombieRaceSim.js';

export const COLS = [-12, -8, -4, 0, 4, 8, 12];
export const ROWS = [-6, -2, 2, 6, 10, 14];
export const Y0 = -50;
export const YW = 18.6;
/** 戰術卡的位置：左（第 1～3 列）、中（第 3～5 列）、右（第 5～7 列） */
export const LANES = { L: [0, 2], M: [2, 4], R: [4, 6] };
export const LANE_NAMES = { L: '左側 1～3 列', M: '中間 3～5 列', R: '右側 5～7 列' };

const keyOf = (c, r) => `${c},${r}`;
export const cellOf = (k) => String(k).split(',').map(Number);

/** 設施的實際數值（含 Lv3 分支） */
export function facStat(f) {
  const F = { ...PDEF_FACS[f.t] };
  const br = f.br ? (PDEF_BRANCH[f.t] || []).find((b) => b.id === f.br) : null;
  if (br) {
    Object.entries(br.mod).forEach(([k, v]) => {
      if (typeof v === 'boolean') F[k] = v;
      else if (k === 'maxT' || k === 'reach') F[k] = v;
      else if (k === 'pierce') F[k] = v;
      else if (k === 'dps' && !F.dps) F.dps = v; // 連鎖電擊：電網本身沒有傷害
      else F[k] = (F[k] || 0) * v;
    });
  }
  return F;
}

/** 防線評分：所有設施等級倍率的總和（受損的算一半） */
export function ratingOf(slots) {
  return Object.values(slots || {}).reduce((s, f) => s + (PDEF_LVM[f.lv] || 1) * (f.dmg ? 0.5 : 1), 0);
}

/** 每晚的屍潮計畫（只依日期決定：特性、首領、每波進攻列、強度浮動） */
export function nightPlan(day) {
  const rnd = rngOf(`pdef:${day}`);
  const tk = Object.keys(PDEF_TRAITS);
  const traits = [tk[Math.floor(rnd() * tk.length)]];
  if (rnd() < 0.5) { const t2 = tk[Math.floor(rnd() * tk.length)]; if (!traits.includes(t2)) traits.push(t2); }
  const boss = PDEF_BOSS_KEYS[Math.floor(rnd() * PDEF_BOSS_KEYS.length)];
  // 第 1 波全線；其他波隨機 3 列一組
  const lanes = PDEF_WAVES.map((_, i) => (i === 0 ? [0, 6] : (() => { const c0 = Math.floor(rnd() * 5); return [c0, c0 + 2]; })()));
  const bossCol = lanes[4][0] + 1;
  const g = Math.exp((rnd() + rnd() + rnd() - 1.5) * PDEF_HORDE.vary);
  return { day, traits, boss, lanes, bossCol, g };
}

/** 種類權重（含今晚特性） */
function mixOf(w, traits) {
  const m = { ...PDEF_WAVES[w].mix };
  if (traits.includes('armor') && m.armored) m.armored *= 1.5;
  if (traits.includes('climb')) m.climber = (m.climber || 0) * 1.5 + (w >= 1 ? 0.1 : 0);
  if (traits.includes('rush')) m.runner = (m.runner || 0) * 1.5 + (w >= 1 ? 0.08 : 0);
  return m;
}

/** 今晚的殭屍總數 */
export function hordeSize(streak, players) {
  const H = PDEF_HORDE;
  const s = Math.min(H.maxStreak, Math.max(0, streak || 0));
  const p = Math.min(H.maxPlayers, Math.floor(Math.max(0, players || 0) / 10) * H.per10);
  return Math.round(H.base * (1 + H.perStreak * s) * (1 + p));
}

/** 每波的數量與組成（雷達情報用） */
export function waveInfo(plan, total) {
  return PDEF_WAVES.map((W, i) => {
    const n = Math.round(total * W.share);
    const m = mixOf(i, plan.traits);
    const sum = Object.values(m).reduce((a, b) => a + b, 0) || 1;
    return { name: W.name, n, mix: Object.entries(m).filter(([, v]) => v > 0).map(([k, v]) => [k, v / sum]), lanes: plan.lanes[i] };
  });
}

/** 強度倍率 */
export function hpMulOf(rating, streak, g = 1) {
  const H = PDEF_HORDE;
  const s = Math.min(H.maxStreak, Math.max(0, streak || 0));
  return Math.max(0.05, (H.k0 + H.kStreak * s) * H.hpA * Math.max(1, rating) ** H.hpP * g * Math.min(1, (Math.max(1, rating) / H.lowR) ** H.lowP));
}

const pick = (w, r) => {
  const tot = Object.values(w).reduce((a, b) => a + b, 0) * r;
  let s = 0;
  for (const [k, v] of Object.entries(w)) { s += v; if (tot <= s) return k; }
  return Object.keys(w)[0];
};

/** 相鄰（上下左右）的設施 */
function neighbors(facs, f, reach = 1) {
  return facs.filter((o) => o !== f && Math.abs(o.c - f.c) + Math.abs(o.r - f.r) <= reach);
}

/**
 * 模擬一晚的戰鬥。
 * @param {{day:number, slots:object, wallLv:number, wallHp:number, base:object, streak:number, players:number, cards:Array<{pid:string,k:string,trig:string,lane:string,name?:string}>}} input
 * @returns 結果（可放進共用物件與報告）
 */
export function simulate(input) {
  const plan = nightPlan(input.day);
  const rnd = rngOf(`pdefsim:${input.day}`);
  const base = input.base || {};
  const fog = plan.traits.includes('fog');
  const dmgMul = 1 + (base.ammo || 0) * 0.03 + ((base.radar || 1) >= 6 ? 0.05 : 0);
  const wallMax = PDEF_WALL.hp[input.wallLv || 1];
  let wall = Math.min(wallMax, Math.max(1, input.wallHp ?? wallMax));
  const wallStart = wall;
  const rating = ratingOf(input.slots);
  const total = hordeSize(input.streak, input.players);
  const hpMul = hpMulOf(rating, input.streak, plan.g);
  // 設施
  const facs = Object.entries(input.slots || {}).map(([k, s]) => {
    const [c, r] = cellOf(k);
    return { key: k, c, r, x: COLS[c], y: ROWS[r], t: s.t, lv: s.lv || 1, br: s.br || null, dmg: !!s.dmg, ...{ F: facStat(s) }, kills: 0, dealt: 0, crit: 0, combo: 1, armed: true, dead: false, hpMax: facHpMax(s.t, s.lv || 1), hp: facHpMax(s.t, s.lv || 1) * (s.dmg ? 0.5 : 1) };
  }).filter((f) => PDEF_FACS[f.t]);
  // 組合技
  const combos = { 照明暴擊: 0, 麻痺引爆: 0, 減速灼燒: 0 };
  const link = () => {
    const live = facs.filter((f) => !f.dead);
    live.forEach((f) => { f.crit = 0; f.critBy = null; f.combo = 1; f.comboName = null; });
    live.forEach((f) => {
    if (f.t === 'light') {
      neighbors(live, f, f.F.reach || 1).filter((o) => o.t === 'mg').forEach((o) => { const cr = (f.F.buff || 0.25) * (PDEF_LVM[f.lv] / 1.6) * (fog ? 2 : 1) * (f.dmg ? 0.5 : 1); if (cr > o.crit) { o.crit = cr; o.critBy = f; } o.comboName = '照明暴擊'; });
    }
    if (f.t === 'fence') neighbors(live, f).filter((o) => o.t === 'mine').forEach((o) => { o.combo = 2; o.comboName = '麻痺引爆'; });
    if (f.t === 'spike') neighbors(live, f).filter((o) => o.t === 'fire').forEach((o) => { o.combo = 1.4; o.comboName = '減速灼燒'; });
    });
  };
  link();
  // 設施被破壞：當晚停用，連動也跟著失效
  const broke = {};
  const wreck = (f, w, t, text, type) => { f.dead = true; f.hp = 0; smashed.add(f.key); broke[f.key] = [w, Math.round(t * 100) / 100]; link(); ev(w, t, text, type); };
  const facHp = Object.fromEntries(facs.map((f) => [f.key, [Math.round((f.hp / f.hpMax) * 100)]]));
  const events = [];
  const ev = (w, t, text, type = '') => { if (events.length < 120) events.push([w, Math.round(t * 100) / 100, text, type]); };
  const waves = [];
  const cardKills = {};
  const cardDmg = {};
  const cardPts = {}; // 有發動的戰術卡：固定加分
  const cardHit = (pid, d) => { if (pid && d > 0) cardDmg[pid] = (cardDmg[pid] || 0) + d; };
  /** 傷害記給誰（只影響貢獻，不影響戰鬥）：探照燈分到暴擊多打的部分，電網、尖刺分到受控殭屍所受傷害的一部分 */
  const credit = (f, z, d, critPart) => {
    let left = Math.min(z.hp, d);
    if (left <= 0) return;
    if (critPart > 0 && f.critBy) { const a = left * critPart; f.critBy.dealt += a; left -= a; }
    const by = z.stun > 0 && z.stunBy ? z.stunBy : z.slowBy;
    if (by && by !== f) { const a = left * PDEF.assist; by.dealt += a; left -= a; }
    f.dealt += left;
  };
  const smashed = new Set();
  let kills = 0;
  // 依波次整理戰術卡（同一波同種卡效果遞減）
  const cardsBy = (w, cond) => (input.cards || []).filter((cd) => PDEF_CARDS[cd.k] || cd.k === 'season').filter((cd) => (cond ? cd.trig === cond : triggerWave(cd.trig) === w));
  const stackMul = (list, i) => PDEF_CARD.stack[Math.min(i, PDEF_CARD.stack.length - 1)];
  for (let w = 0; w < 5; w += 1) {
    const W = PDEF_WAVES[w];
    let n = Math.round(total * W.share);
    const mix = mixOf(w, plan.traits);
    const [l0, l1] = plan.lanes[w];
    const zs = [];
    const spawn = (t, cnt) => {
      for (let i = 0; i < cnt; i += 1) {
        const ty = pick(mix, rnd());
        const Z = PDEF_ZT[ty];
        const col = l0 + rnd() * (l1 - l0 + 1);
        zs.push({ ty, x: -14 + col * 4, y: Y0 - rnd() * 18 - t, hp: Z.hp * hpMul, max: Z.hp * hpMul, sp: Z.sp, armor: Z.armor || 0, climb: !!Z.climb, wall: Z.wall, stun: 0, slow: 0, fenced: false, gas: 0 });
      }
    };
    spawn(0, n);
    let boss = null;
    if (w === 4) {
      const B = PDEF_BOSS[plan.boss];
      boss = { ty: plan.boss, boss: true, x: COLS[plan.bossCol], y: Y0, hp: B.hp * hpMul, max: B.hp * hpMul, sp: B.sp, armor: B.armor, wall: B.wall, stun: 0, slow: 0, fenced: false, gas: 0, lured: 0 };
      zs.push(boss);
      ev(w, 0.05, `💀 首領「${B.name}」出現：${B.skill}`, 'boss');
      if (plan.boss === 'screamer') { const add = Math.round(n * 0.15); spawn(10, add); n += add; ev(w, 0.2, `📢 尖叫者召來增援 ${add} 隻`, 'boss'); }
    }
    facs.forEach((f) => { if (f.t === 'mine') f.armed = true; });
    // 這一波的戰術卡
    const fired = new Set();
    const waveCards = cardsBy(w);
    const bossCards = w === 4 ? cardsBy(w, 'boss') : [];
    const special = [...cardsBy(w, 'low'), ...cardsBy(w, 'near')];
    let flare = 0;
    let slowZone = null;
    const temp = [];
    const fire = (list, t) => {
      const kinds = {};
      list.forEach((cd) => {
        if (fired.has(cd)) return;
        fired.add(cd);
        if (cd.pid) cardPts[cd.pid] = (cardPts[cd.pid] || 0) + PDEF.cardPts[PDEF_CARDS[cd.k]?.r || 3];
        const i = (kinds[cd.k] = (kinds[cd.k] || 0) + 1) - 1;
        const m = stackMul(list, i);
        const alive = zs.filter((z) => z.hp > 0 && z.y < YW);
        const [a, b] = LANES[cd.lane] || LANES.M;
        const inLane = alive.filter((z) => z.x >= COLS[a] - 2 && z.x <= COLS[b] + 2);
        let k0 = kills;
        const hurt = (z, d) => { cardHit(cd.pid, Math.min(z.hp, d)); z.hp -= d; if (z.hp <= 0) { kills += 1; } };
        const C = PDEF_CARDS[cd.k];
        const nm = cd.name ? `${cd.name}的` : '';
        if (cd.k === 'repair') { const add = Math.round(wallMax * 0.08 * m); wall = Math.min(wallMax, wall + add); ev(w, t, `🔧 ${nm}緊急修補：防線 +${add}`, 'sup'); return; }
        if (cd.k === 'flare') { flare = Math.max(flare, 0.2 * m); ev(w, t, `🎆 ${nm}照明彈：這一波暴擊 +${Math.round(0.2 * m * 100)}%`, 'sup'); return; }
        if (cd.k === 'barrier') { slowZone = { a, b, until: t * 400 + 10 }; ev(w, t, `🚧 ${nm}拒馬：${LANE_NAMES[cd.lane] || ''}減速`, 'sup'); return; }
        if (cd.k === 'rearm') { facs.forEach((f) => { if (f.t === 'mine') f.armed = true; }); ev(w, t, `🧨 ${nm}地雷補給：所有地雷重新裝填`, 'sup'); return; }
        if (cd.k === 'lure') { if (boss) { boss.lured = 1; boss.x = COLS[a + 1]; } ev(w, t, `📢 ${nm}誘敵廣播：首領被引開、受傷 +30%`, 'sup'); return; }
        if (cd.k === 'airmg') { temp.push({ key: `air${temp.length}`, c: a + 1, r: 2, x: COLS[a + 1], y: ROWS[2], t: 'mg', lv: 3, F: facStat({ t: 'mg', br: 'hmg' }), kills: 0, dealt: 0, crit: 0, combo: m, armed: true, temp: true, pid: cd.pid }); ev(w, t, `🪂 ${nm}空投重機槍到${LANE_NAMES[cd.lane] || ''}`, 'sup'); return; }
        if (cd.k === 'gas') { alive.forEach((z) => { if (0.004 * m > z.gas) { z.gas = 0.004 * m; z.gasBy = cd.pid; } }); ev(w, t, `☣️ ${nm}毒氣罐：整波持續掉血`, 'sup'); return; }
        // 直接傷害：直升機（一整排）、迫擊砲（指定區域）、賽季卡（全場）
        const base = PDEF_ZT.walker.hp * hpMul;
        if (cd.k === 'heli') inLane.filter(() => rnd() < 0.5).slice(0, Math.ceil(n * 0.08 * m)).forEach((z) => hurt(z, base * 2.5));
        if (cd.k === 'mortar') inLane.sort((p, q) => q.y - p.y).slice(0, Math.ceil(n * 0.07 * m)).forEach((z) => hurt(z, base * 3));
        if (cd.k === 'season') alive.filter(() => rnd() < 0.5).slice(0, Math.ceil(n * 0.1 * m)).forEach((z) => hurt(z, base * 2.5));
        const got = kills - k0;
        if (cd.pid) cardKills[cd.pid] = (cardKills[cd.pid] || 0) + got;
        ev(w, t, `${C?.icon || '🎄'} ${nm}${C?.name || cd.label || '賽季卡'}：擊殺 ${got} 隻`, 'sup');
        k0 = kills;
      });
    };
    if (waveCards.length) fire(waveCards, 0.12);
    const dt = 0.5;
    let t = 0;
    const startKills = kills;
    const wallBefore = wall;
    let leak = 0;
    const comboStart = { ...combos };
    while (t < 400) {
      t += dt;
      const frac = Math.min(0.98, t / 160);
      let any = false;
      const buckets = [[], [], [], [], [], [], []];
      for (const z of zs) {
        if (z.hp <= 0 || z.y >= YW) continue;
        any = true;
        if (z.gas) { cardHit(z.gasBy, Math.min(z.hp, z.max * z.gas * dt * 5)); z.hp -= z.max * z.gas * dt * 5; if (z.hp <= 0) { kills += 1; continue; } }
        if (z.stun > 0) { z.stun -= dt; } else {
          let sp = z.sp * (1 - z.slow);
          if (z.lured) sp *= 0.5;
          if (slowZone && t < slowZone.until && z.x >= COLS[slowZone.a] - 2 && z.x <= COLS[slowZone.b] + 2) sp *= 0.5;
          z.y += sp * dt;
        }
        z.slow = 0;
        z.slowBy = null;
        if (z.y >= YW) {
          wall -= z.wall;
          leak += 1;
          if (z.boss) ev(w, frac, `💥 首領「${PDEF_BOSS[z.ty].name}」衝到防線：城牆 -${z.wall}`, 'boss');
          continue;
        }
        const ci = Math.max(0, Math.min(6, Math.round((z.x + 12) / 4)));
        buckets[ci].push(z);
      }
      if (!any) break;
      // 特殊條件的戰術卡
      if (special.length) {
        const low = special.filter((cd) => cd.trig === 'low' && !fired.has(cd) && wall < wallMax * 0.3);
        if (low.length) fire(low, frac);
        const near = special.filter((cd) => cd.trig === 'near' && !fired.has(cd) && zs.some((z) => z.hp > 0 && z.y > ROWS[4] && z.y < YW));
        if (near.length) fire(near, frac);
      }
      if (bossCards.length && boss && boss.y > Y0 + 6) { const bc = bossCards.filter((cd) => !fired.has(cd)); if (bc.length) fire(bc, frac); }
      for (const f of [...facs, ...temp]) {
        if (f.dead) continue;
        const F = f.F;
        if (!F.range) continue;
        const span = (F.cols || 0);
        const lvm = PDEF_LVM[f.lv] * dmgMul * (f.dmg ? 0.5 : 1);
        const near = [];
        for (let c = Math.max(0, f.c - span); c <= Math.min(6, f.c + span); c += 1) {
          for (const z of buckets[c]) if (z.hp > 0 && z.y > f.y - F.range && z.y < f.y + 3 && Math.abs(z.x - f.x) <= 2 + span * 4) near.push(z);
        }
        if (!near.length) continue;
        const hit = (z, d, critPart = 0) => {
          const ar = z.armor ? 1 - z.armor * (1 - (F.pierce ?? 1)) : 1;
          credit(f, z, d * ar * (z.lured ? 1.3 : 1), critPart);
          z.hp -= d * ar * (z.lured ? 1.3 : 1);
          if (z.hp <= 0) { kills += 1; f.kills += 1; if (f.comboName) combos[f.comboName] += 1; }
        };
        if (f.t === 'fence') {
          near.forEach((z) => {
            if (z.climb || z.fenced || z.boss) return;
            z.stun = F.stun; z.stunBy = f; z.fenced = true;
            if (F.dps) hit(z, F.dps * lvm);
          });
          continue;
        }
        if (f.t === 'spike') { near.forEach((z) => { const sl = Math.min(0.8, F.slow); if (sl > z.slow) { z.slow = sl; z.slowBy = f; } hit(z, F.dps * lvm * dt); }); continue; }
        if (f.t === 'mine') {
          if (!f.armed) continue;
          const close = near.filter((z) => Math.abs(z.y - f.y) < 2 * (F.range / 3));
          if (!close.length) continue;
          close.forEach((z) => { hit(z, F.burst * lvm * f.combo); if (F.stun) { z.stun = Math.max(z.stun, F.stun); z.stunBy = f; } });
          f.armed = false;
          continue;
        }
        if (F.aoe) { near.slice(0, F.maxT || 999).forEach((z) => hit(z, F.dps * lvm * f.combo * dt)); continue; }
        near.sort((p, q) => q.y - p.y);
        hit(near[0], F.dps * lvm * (1 + f.crit + flare) * dt, f.crit / (1 + f.crit + flare));
      }
      // 殭屍經過設施時會攻擊它
      for (const f of facs) {
        if (f.dead) continue;
        let d = 0;
        for (const z of buckets[f.c]) if (z.hp > 0 && z.stun <= 0 && Math.abs(z.y - f.y) <= 2) d += Math.min(z.wall, 40);
        if (!d) continue;
        f.hp -= d * PDEF_FAC_HP.atk * dt;
        if (f.hp <= 0) wreck(f, w, frac, `🔨 第 ${f.r + 1} 排第 ${f.c + 1} 格的${PDEF_FACS[f.t].name}被打壞了`, 'brk');
      }
      // 坦克衝撞：路線上的設施被摧毀（這晚之後受損）
      if (boss && boss.hp > 0 && boss.ty === 'tank' && boss.stun <= 0) {
        facs.forEach((f) => {
          if (!f.dead && Math.abs(f.x - boss.x) < 2 && Math.abs(f.y - boss.y) < 1) {
            wreck(f, w, frac, `🛡️ 坦克撞毀了第 ${f.r + 1} 排第 ${f.c + 1} 格的${PDEF_FACS[f.t].name}`, 'boss');
          }
        });
      }
      if (wall <= 0) break;
    }
    facs.forEach((f) => facHp[f.key].push(Math.max(0, Math.round((f.hp / f.hpMax) * 100))));
    const wk = kills - startKills;
    const combo = Object.fromEntries(Object.entries(combos).map(([k, v]) => [k, v - comboStart[k]]).filter(([, v]) => v > 0));
    Object.entries(combo).forEach(([k, v]) => { if (v >= 5) ev(w, 0.6, `${k === '照明暴擊' ? '🔦' : k === '麻痺引爆' ? '⚡' : '🔥'} ${k}！連鎖擊殺 ${v} 隻`, 'cb'); });
    if (boss && boss.hp <= 0) ev(w, 0.9, `🎉 首領「${PDEF_BOSS[boss.ty].name}」被擊倒！`, 'win');
    temp.forEach((f) => { cardHit(f.pid, f.dealt); if (f.pid) cardKills[f.pid] = (cardKills[f.pid] || 0) + f.kills; });
    waves.push({ name: W.name, n, kills: wk, leak, wall: Math.max(0, Math.round(wall)), wallBefore: Math.round(wallBefore) });
    if (wall <= 0) {
      ev(w, 0.95, '☠️ 防線被突破了！', 'lose');
      return finish(false);
    }
  }
  return finish(true);

  function finish(held) {
    const facKills = {};
    const facDmg = {};
    facs.forEach((f) => { if (f.kills) facKills[f.key] = f.kills; if (f.dealt > 0) facDmg[f.key] = f.dealt; });
    return {
      day: input.day, held, total, hpMul: Math.round(hpMul * 1000) / 1000, rating: Math.round(rating * 10) / 10,
      wallMax, wallStart: Math.round(wallStart), wallEnd: Math.max(0, Math.round(wall)),
      waves, kills, facKills, cardKills, facDmg, cardDmg, cardPts, smashed: [...smashed], facHp, broke, events, plan: { traits: plan.traits, boss: plan.boss, lanes: plan.lanes },
    };
  }
}

export { keyOf };
export const PDEF_SIM_VERSION = 1;
export const PDEF_KIND = PDEF.kind;
