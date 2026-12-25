import { POI_TYPES } from '../config/poiTypes.js';
import { zoneIndexAt } from '../config/zones.js';
import { WORLD_CENTER, WORLD_HALF_DIAG_M, inWorld } from '../config/world.js';
import {
  toM, fromM, nearestRoad, riverDist,
} from './roads.js';

/**
 * v10 隨機地圖：地點不再來自真實地圖的建築，而是由「固定格子」決定。
 * 世界切成約 48 公尺的格子，每一格有沒有地點、是什麼建築、在格子內的位置，都只由格子座標決定，
 * 因此所有玩家在同一個位置看到的地點完全相同（不需要網路，也不需要另外存檔）。
 *
 * 比例（整體平均）：食物 26%、木材 18%、燃料 7%、零件布料 18%、藥品 13%、裝備彈藥 18%。
 * 區域限定：藥局只在警戒區以下、醫院只在警戒區以上、軍事基地只在深淵區（約佔全部地點 0.6%）。
 */
export const WORLD_GEN = {
  cellM: 48,
  /** 有地點的格子比例：v18 整張地圖約 1,000 個地點 */
  fill: 0.495,
  /** 軍事基地在深淵區內的比例（v18：地點減為 1,000 個後提高，軍事基地約佔全部地點 0.5%） */
  militaryInAbyss: 0.025,
};

/**
 * 各建築的權重：v15 依新的區域劃分（左安全→右深淵，各區約 14／13／15／16／16／25%）的面積，以實際產生的地點重新校正，扣掉區域限定後整體平均符合目標比例
 * （住宅 15.2、商店 6.5、超市 4.3、樹林 18、加油站 7、工廠 7、修車廠 5、回收站 6、藥局 10、醫院 3、倉庫 6.5、學校 6.5、警察局 4.4）。
 */
export const WEIGHTS = {
  residential: 13.27, shop: 5.31, supermarket: 3.51, forest: 17.3, gasStation: 6.11, factory: 5.67, garage: 4.35,
  recycling: 5.22, pharmacy: 21.73, hospital: 3.4, warehouse: 5.4, school: 4.96, police: 3.75,
};
/** 可出現的區域（0 安全、1 一般、2 警戒、3 危險、4 致死、5 深淵） */
const ALLOW = { pharmacy: [0, 1, 2], hospital: [2, 3, 4, 5] };
const ABYSS = 5;

const RUIN_PREFIX = ['廢棄的', '燒毀的', '荒廢的', '被封鎖的', '倒塌的'];

function hash(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const M_PER_DEG = 111320;
const LAT_STEP = WORLD_GEN.cellM / M_PER_DEG;
/** 每一列格子的經度寬度（依該列緯度，取到 0.1 度讓結果固定） */
const lonStepOf = (r) => WORLD_GEN.cellM / (M_PER_DEG * Math.cos((Math.round((r + 0.5) * LAT_STEP * 10) / 10) * Math.PI / 180));

/**
 * v19：地點移到最近道路的路邊（離道路中心 RS.min～RS.max 公尺，保持在原本那一側）；
 * 會落在河裡或世界範圍外時維持原位置。
 */
const RS = { min: 14, max: 26, row: 40, river: 34 };
function roadside(lat, lon, h) {
  // 世界範圍外的格子維持原位（之後會被濾掉，地點總數不變）
  if (!inWorld(lat, lon)) return { lat, lon };
  const p = toM(lat, lon);
  const nr = nearestRoad(p);
  if (!nr) {
    const q = awayFromRiver(p);
    const ll = fromM(q[0], q[1]);
    return inWorld(ll.lat, ll.lon) ? { lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7) } : { lat, lon };
  }
  let nx = p[0] - nr.q[0];
  let ny = p[1] - nr.q[1];
  let l = Math.hypot(nx, ny);
  if (l < 1) { nx = 1; ny = 0; l = 1; }
  // 原本離道路較遠的地點排在第二、三排，避免和前排的地點疊在一起
  const row = Math.min(2, Math.floor(nr.off / RS.row));
  const d = RS.min + row * RS.row + h * (RS.max - RS.min);
  const x = nr.q[0] + (nx / l) * d;
  const y = nr.q[1] + (ny / l) * d;
  const ok = (q) => riverDist(q) >= RS.river && inWorld(fromM(q[0], q[1]).lat, fromM(q[0], q[1]).lon);
  // 落在河邊：改放到道路另一側；還是不行就往遠離河的方向推
  let q = [x, y];
  if (!ok(q)) q = [nr.q[0] - (nx / l) * d, nr.q[1] - (ny / l) * d];
  if (!ok(q)) q = awayFromRiver([x, y]);
  if (!ok(q)) q = awayFromRiver(p);
  // 正好在河道中心（推不出方向）：往東或往西移到河岸
  if (!ok(q)) q = [p[0] + RS.river + 45, p[1]];
  if (!ok(q)) q = [p[0] - RS.river - 45, p[1]];
  if (!ok(q)) return { lat, lon };
  const ll = fromM(q[0], q[1]);
  return { lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7) };
}

/** 往遠離河道的方向推到安全距離 */
function awayFromRiver(p) {
  const r = riverDist(p);
  if (r >= RS.river) return p;
  const e = 2;
  const gx = riverDist([p[0] + e, p[1]]) - riverDist([p[0] - e, p[1]]);
  const gy = riverDist([p[0], p[1] + e]) - riverDist([p[0], p[1] - e]);
  const g = Math.hypot(gx, gy) || 1;
  const k = RS.river + 2 - r;
  return [p[0] + (gx / g) * k, p[1] + (gy / g) * k];
}

/**
 * 移到路邊後太靠近的地點互相推開（依編號決定先後，所有玩家相同）。
 * @param {object[]} pois 會直接修改座標
 */
const MIN_GAP = 16;
const ROAD_GAP = 13;
function spreadOut(pois) {
  const m = pois.map((p) => toM(p.lat, p.lon));
  const order = pois.map((_, i) => i).sort((a, b) => (pois[a].id < pois[b].id ? -1 : 1));
  for (let pass = 0; pass < 6; pass += 1) {
    let moved = 0;
    // 不壓在道路上：離道路中心至少 ROAD_GAP
    m.forEach((q, i) => {
      const nr = nearestRoad(q);
      if (!nr || nr.off >= ROAD_GAP) return;
      let u = [q[0] - nr.q[0], q[1] - nr.q[1]]; let l = Math.hypot(...u);
      if (l < 0.5) { u = [0.5, 0.866]; l = 1; }
      m[i] = [nr.q[0] + (u[0] / l) * (ROAD_GAP + 0.5), nr.q[1] + (u[1] / l) * (ROAD_GAP + 0.5)];
      moved += 1;
    });
    order.forEach((i, oi) => {
      for (let oj = 0; oj < oi; oj += 1) {
        const j = order[oj];
        const dx = m[i][0] - m[j][0];
        const dy = m[i][1] - m[j][1];
        const dd = Math.hypot(dx, dy);
        if (dd >= MIN_GAP) continue;
        // 從較早的地點往外推開（完全重疊時沿最近道路方向推）
        let ux = 1;
        let uy = 0;
        if (dd > 0.01) { ux = dx / dd; uy = dy / dd; } else {
          const nr = nearestRoad(m[i]);
          if (nr) { const A = nr.q; const n2 = [m[i][0] - A[0], m[i][1] - A[1]]; const l2 = Math.hypot(...n2) || 1; ux = -n2[1] / l2; uy = n2[0] / l2; }
        }
        const k = MIN_GAP - dd + 0.5;
        m[i] = [m[i][0] + ux * k, m[i][1] + uy * k];
        moved += 1;
      }
    });
    if (!moved) break;
  }
  pois.forEach((p, i) => { const ll = fromM(m[i][0], m[i][1]); p.lat = +ll.lat.toFixed(7); p.lon = +ll.lon.toFixed(7); });
  return pois;
}

/** 格子 (r, c) 的地點；這一格沒有地點時回傳 null */
export function poiAtCell(r, c) {
  if (hash(c, r, 1) >= WORLD_GEN.fill) return null;
  const lonStep = lonStepOf(r);
  const lat0 = (r + 0.1 + 0.8 * hash(c, r, 2)) * LAT_STEP;
  const lon0 = (c + 0.1 + 0.8 * hash(c, r, 3)) * lonStep;
  const { lat, lon } = roadside(lat0, lon0, hash(c, r, 8));
  const z = zoneIndexAt(lat, lon);
  let type = null;
  if (z === ABYSS && hash(c, r, 6) < WORLD_GEN.militaryInAbyss) type = 'military';
  else {
    const w = Object.entries(WEIGHTS).filter(([k]) => !ALLOW[k] || ALLOW[k].includes(z));
    const tot = w.reduce((s, [, v]) => s + v, 0);
    let x = hash(c, r, 4) * tot;
    type = w[w.length - 1][0];
    for (const [k, v] of w) { x -= v; if (x < 0) { type = k; break; } }
  }
  const def = POI_TYPES[type];
  const no = 1 + Math.floor(hash(c, r, 5) * 899);
  const prefix = def.generated ? '' : RUIN_PREFIX[Math.floor(hash(c, r, 7) * RUIN_PREFIX.length)];
  return { id: `w_${r}_${c}`, type, name: `${prefix}${def.name} ${no}號`, lat, lon, osm: false };
}

/** 圓形範圍內的所有地點（依格子決定，所有玩家相同） */
export function generatePois(lat0, lon0, radius) {
  const out = [];
  const cos0 = Math.cos((lat0 * Math.PI) / 180);
  const r0 = Math.floor((lat0 - radius / M_PER_DEG) / LAT_STEP);
  const r1 = Math.ceil((lat0 + radius / M_PER_DEG) / LAT_STEP);
  const dLon = radius / (M_PER_DEG * cos0);
  for (let r = r0; r <= r1; r += 1) {
    const lonStep = lonStepOf(r);
    const c0 = Math.floor((lon0 - dLon) / lonStep);
    const c1 = Math.ceil((lon0 + dLon) / lonStep);
    for (let c = c0; c <= c1; c += 1) {
      const p = poiAtCell(r, c);
      if (!p) continue;
      const dy = (p.lat - lat0) * M_PER_DEG;
      const dx = (p.lon - lon0) * M_PER_DEG * cos0;
      if (dx * dx + dy * dy <= radius * radius) out.push(p);
    }
  }
  return out;
}

let WORLD_CACHE = null;
/** v13：整張固定世界地圖的地點（所有玩家相同）；v19：移到路邊並推開太近的地點 */
export function generateWorldPois() {
  if (!WORLD_CACHE) WORLD_CACHE = spreadOut(generatePois(WORLD_CENTER.lat, WORLD_CENTER.lon, WORLD_HALF_DIAG_M + 50).filter((p) => inWorld(p.lat, p.lon)));
  return WORLD_CACHE.map((p) => ({ ...p }));
}
