import { EXPLORE_DURATIONS, MAX_TEAM_SIZE } from '../config/constants.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration, haversine } from '../utils/math.js';
import { survivorStatus, geneStar, helpQ, helpRow } from './components.js';
import { VEHICLES, VEHICLE_TRAITS } from '../config/vehicles.js';
import { ROADS } from '../config/roads.js';
const traitChips = (def) => (def.traits || []).map((t) => `<span class="vh-trait" title="${VEHICLE_TRAITS[t].desc}">${VEHICLE_TRAITS[t].icon}${VEHICLE_TRAITS[t].name}</span>`).join('');
import { iconImg, svIcon, vehicleIcon } from './itemIcons.js';

/** 載具選擇：座位、速度、運載量、耗油。選了臨時小隊時以小隊成員與目前使用中的載具判定 */
function vehicleHtml(game, cars, members, distanceM, squad = null, showAll = false) {
  const vs = game.vehicles;
  if (!game.state.vehicles.length) return `<p class="muted">🚗 沒有載具（可在「製作」頁製作，或探索時找到）・隊伍運載量 ${vs.tripStats(members, []).cargo}（背包可增加）</p>`;
  const current = squad ? (squad.vehicleIds || []) : [];
  const locked = squad && (squad.nextVehicleIds || []).length > 0;
  // 排序：可用的（含這支小隊自己的）在上面，依載貨量、耐久由高到低；無法使用的排到最下面。
  // 只看載具本身的狀態，選擇／取消小隊時順序不變
  const isMine = (v) => current.includes(v.id) || !!(squad && (squad.nextVehicleIds || []).includes(v.id));
  const usable = (v) => vs.isAvailable(v) || isMine(v);
  // v19.4：無法使用的載具（出勤中、損壞、指定給其他小隊）不顯示
  const sorted = game.state.vehicles.filter(usable).sort((a, b) => (usable(b) - usable(a))
    || (isMine(b) - isMine(a)) || VEHICLES[b.type].cargo - VEHICLES[a.type].cargo || b.durability - a.durability);
  // 收合時：已選的＋可用的第一台（依載貨量最高）；其餘收在「顯示其他」裡
  const chosen = (v) => cars.has(v.id) || isMine(v);
  const bestFree = sorted.find((v) => usable(v) && !chosen(v));
  void bestFree;
  const visible = showAll || sorted.length <= 5 ? sorted : [...sorted.filter(chosen), ...sorted.filter((v) => !chosen(v))].slice(0, Math.max(4, sorted.filter(chosen).length));
  const hidden = sorted.length - visible.length;
  const firstOff = visible.findIndex((v) => !usable(v));
  const off = game.state.vehicles.length - sorted.length;
  if (!sorted.length) return `<p class="muted">🚗 目前沒有可用的載具（${off} 台出勤中、損壞或已指定給其他小隊）・隊伍運載量 ${vs.tripStats(members, []).cargo}</p>`;
  // v19.20：載具改成可多選的小標籤（可用的全部列出，太多時收合）
  const rows = visible.map((v) => {
    const def = VEHICLES[v.type];
    const mine = isMine(v);
    const ok = vs.isAvailable(v) && !locked;
    const on = cars.has(v.id) || mine;
    const why = mine ? (current.includes(v.id) ? '小隊使用中' : '已指定給這支小隊') : '';
    return `<button class="tp-car ${on ? 'on' : ''}" data-action="car" data-id="${v.id}" ${ok ? '' : 'disabled'} title="速度 ×${def.speed}・📦${def.cargo}・⛽${def.fuelPerKm || '不耗油'}・耐久 ${v.durability}/${def.durability}${why ? `・${why}` : ''}">${vehicleIcon(v, 18, def.icon, 'ic-inline')} ${def.name}・🪑${def.seats}・📦${def.cargo}</button>`;
  }).join('') + (hidden > 0 || showAll ? `<button class="tp-car more" data-action="carsMore">${showAll ? '▲ 收合' : `＋${hidden} 台`}</button>` : '');
  void firstOff; void traitChips;
  const all = [...new Set([...current, ...(squad?.nextVehicleIds || []), ...cars])].map((id) => vs.get(id)).filter(Boolean);
  const st = vs.tripStats(members, all, distanceM);
  const warn = all.length > members.length ? `<span class="neg">每台載具至少需要一名駕駛（${squad ? '小隊' : '隊伍'} ${members.length} 人，載具 ${all.length} 台）</span>`
    : all.length && !st.seated ? '<span class="neg">座位不足，全隊仍以步行速度移動</span>' : '';
  const fuelWarn = st.fuel > game.state.resources.fuel ? '<span class="neg">（燃料不足）</span>' : '';
  const note = !squad ? '' : locked ? '<small class="block muted">🔒 這支小隊已指定載具，回到避難所後下一次出門時生效，無法取消或變更。</small>'
    : helpRow('選擇的載具會在小隊回到避難所後、下一次出門時自動生效；確認後無法取消或變更，期間其他人不能選用，也不能維修或拆解；回程時損壞會自動解除指定。', '指定載具說明');
  return `<div class="label pk-label">🚗 載具（可多選）<span class="pk-r">已選 ${all.length} 台・運載量 ${st.cargo}</span></div><div class="tp-cars">${rows}</div>
    ${all.length ? `<p class="muted tp-carsum">速度 ×${st.speed}・運載量 <b>${st.cargo}</b>・耗油 ${st.fuel}${fuelWarn} ${warn}</p>` : ''}${note}`;
}

const kmOf = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} 公里` : `${Math.round(m)} 公尺`);

/** v19：路線選擇（沿道路／抄捷徑、避開危險路口） */
function routeHtml(game, trip, ids, vids, route) {
  if (!trip?.poi) return '';
  const members = ids.map((id) => game.survivors.get(id)).filter(Boolean);
  const vehicles = vids.map((id) => game.vehicles.get(id)).filter(Boolean);
  const plan = (o) => game.exploration.plan(trip.poi, members, trip.searchMin, Date.now(), vehicles, o);
  const road = plan({ routeMode: 'road', avoidHorde: route.avoidHorde });
  const raw = route.avoidHorde ? plan({ routeMode: 'road', avoidHorde: false }) : road;
  const cut = plan({ routeMode: 'cut' });
  const { pass, cross } = game.vehicles.tripStats(members, vehicles);
  const mainPct = road.distanceM ? Math.round((road.mainM / road.distanceM) * 100) : 0;
  const hordes = (road.hordes || []).length + (road.back?.hordes || []).length;
  const rawHordes = (raw.hordes || []).length + (raw.back?.hordes || []).length;
  const bridges = (road.bridges || []).length;
  const opt = (mode, on, title, lines) => `<button class="rt-opt ${on ? 'on' : ''}" data-action="route" data-mode="${mode}"><span><b>${title}</b><small>${lines}</small></span></button>`;
  void mainPct;
  const extra = Math.max(0, road.distanceM - raw.distanceM);
  return `<div class="label pk-label">🛣️ 路線${helpQ(`沿道路：走道路，主幹道載具速度 ×${ROADS.mainSpeed}；路障、車禍封住的路段會自動繞開，全隊都騎人力載具時可直接穿過。<br>抄捷徑：直線前進，速度 ×${ROADS.cutSpeed}、伏擊機率 ×${ROADS.cutAmbush}；全隊都搭越野載具時改為速度 ×${ROADS.cutOffroad}，伏擊機率不增加。<br>路線會自動繞開 NPC、敵對與中立玩家據點的警戒範圍。`, 'tp-route2')}</div>
    <div class="rt-opts">
      ${opt('road', route.routeMode !== 'cut', '🛣️ 沿道路', `單程 ${kmOf(road.distanceM)}・來回 ${formatDuration(road.travelMs * 2)}${bridges ? `・🌉${bridges}` : ''}`)}
      ${opt('cut', route.routeMode === 'cut', '🏃 抄捷徑', `來回 ${formatDuration(cut.travelMs * 2)}・${cross ? `<span class="pos">⛰️ 越野 ×${ROADS.cutOffroad}</span>` : `<span class="neg">速度 ×${ROADS.cutSpeed}・伏擊 ×${ROADS.cutAmbush}</span>`}`)}
    </div>
    ${route.routeMode !== 'cut' ? `<small class="muted block">${pass ? '🚲 直接穿過路障與車禍，不必繞路' : '🚧 路障、車禍封住的路段會自動繞開'}${rawHordes ? `・🧟 ${route.avoidHorde ? (hordes ? `仍會經過 ${hordes} 個屍群路口` : '已繞開屍群佔據的路口') : `會經過 ${rawHordes} 個屍群佔據的路口`}` : ''}</small>
    ${rawHordes ? `<label class="rt-avoid"><input type="checkbox" data-role="avoidHorde" ${route.avoidHorde ? 'checked' : ''}> 避開危險路口${route.avoidHorde && extra ? `（多 ${kmOf(extra)}）` : ''}</label>` : ''}` : ''}`;
}

/** 記住最近派出的隊伍數 */
export const RECENT_TEAMS = 6;
/** 最近派出的隊伍（新的在前）；沿用舊存檔的單一「上次隊伍」 */
export const recentTeams = (st) => st.lastTeams || (st.lastTeam?.ids?.length ? [st.lastTeam] : []);
/** 記住這次派出的隊伍：和舊隊伍有一半以上成員相同時視為同一隊，直接更新 */
export function rememberTeam(st, team) {
  const same = (t) => t.ids.filter((id) => team.ids.includes(id)).length * 2 >= Math.max(t.ids.length, team.ids.length);
  st.lastTeams = [team, ...recentTeams(st).filter((t) => !same(t))].slice(0, RECENT_TEAMS);
  delete st.lastTeam;
}

/** 固定在底部的出發列摘要：人數、載具、戰力與時間 */
function footHtml(game, trip, ids, vids, avoidHostile, power, squad, route = {}) {
  if (!ids.length) return '<span class="muted">選擇隊員後顯示時間</span>';
  const head = `${squad ? `🧭 ${escapeHtml(game.survivors.get(squad.memberIds[0])?.name || '臨時')}的小隊・佇列第 ${(squad.queue || []).length + 1} 個` : `👥 ${ids.length} 人`}${vids.length ? `・🚙 ${vids.length} 台` : ''}・⚔️ <b>${power}</b>`;
  if (!trip?.poi) return head;
  const members = ids.map((id) => game.survivors.get(id)).filter(Boolean);
  const vehicles = vids.map((id) => game.vehicles.get(id)).filter(Boolean);
  const p = game.exploration.plan(trip.poi, members, trip.searchMin, Date.now(), vehicles, { avoidHostile, ...route });
  const km = p.distanceM >= 1000 ? `${(p.distanceM / 1000).toFixed(2)} 公里` : `${p.distanceM} 公尺`;
  const search = trip.searchMin > 0 ? `・${trip.searchLabel || '搜索'} ${formatDuration(p.searchMs)}` : '';
  return `${head}<br><span title="單程 ${km}${squad ? `・來回 ${formatDuration(p.travelMs * 2)}${search}` : ''}">⏱ 總計 <b>${formatDuration(p.totalMs)}</b>${squad ? '' : `（來回 ${formatDuration(p.travelMs * 2)}${search}）`}</span>`;
}

/**
 * 隊伍選擇彈窗：探索與地圖戰鬥共用。
 * @param {import('./UIManager.js').UIManager} ui
 * @param {{title:string, intro:string, withDuration?:boolean, vehicles?:boolean, distanceM?:number,
 *   trip?:{poi:object, searchMin:number, searchLabel?:string},
 *   confirmLabel:string, onConfirm:(ids:string[], dur:number, auto:boolean, vehicleIds:string[])=>object}} opts
 */
export function openTeamPicker(ui, opts) {
  const { game } = ui;
  const available = game.state.survivors.filter((s) => game.survivors.isAvailable(s));
  // 不預設勾選任何人（由玩家自己選擇）
  const selected = new Set();
  void available;
  const cars = new Set();
  let avoidHostile = false;
  // v19：路線（沿道路／抄捷徑）與是否避開屍群佔據的路口
  const route = { routeMode: 'road', avoidHorde: false };
  // 臨時小隊：已派出探索的隊伍，可把這個地點加入它的探索佇列（與隊員二選一，點另一邊就切換）
  let squadId = null;
  const squads = opts.squads ? game.exploration.squads() : [];
  let duration = EXPLORE_DURATIONS[1];
  // 探索一律自動進行（不再提供開關）
  const auto = true;
  // 載具很多時預設收合：只顯示已選的與最適合的 1 台
  let showAllCars = false;
  // v19.20：無法派遣的人預設收起
  let showOff = false;
  const maxPick = opts.maxPick || MAX_TEAM_SIZE;

  const render = () => {
    const inSquad = new Set(squads.flatMap((e) => e.memberIds));
    // 排序：可派遣的在上面、依戰力由高到低；無法派遣的（探索中、重傷…）排到最下面。
    const list = game.state.survivors.filter((sv) => !opts.squads || !inSquad.has(sv.id))
      .map((sv) => ({ sv, s: game.survivors.stats(sv), free: game.survivors.isAvailable(sv) }))
      .sort((a, b) => (b.free - a.free) || b.s.power - a.s.power);
    // v19.20：精簡卡片（職業圖示＋名字＋等級＋戰力；❤️ 血量條、🎒 背包），點選後框起來，依視窗寬度自動排滿
    const card = ({ sv, s: st, free }) => {
      const on = selected.has(sv.id);
      const hp = game.survivors.hpOf(sv);
      const bag = Math.floor(game.survivors.bagLoad(sv));
      const cap = game.survivors.bagCap(sv);
      return `<button class="tp-sv ${on ? 'on' : ''}" data-action="toggle" data-id="${sv.id}" ${free ? '' : 'disabled'}>
        <b class="tp-nm">${svIcon(game, sv, 16)}<span>${escapeHtml(sv.name)}</span>${geneStar(game, sv)}</b><em>Lv${sv.level}</em><span class="tp-pw">${st.power.toLocaleString()}</span>
        <span class="tp-st">${free ? `<span class="tp-hh">❤️<span class="tp-hp"><i class="${hp < st.hp * 0.35 ? 'low' : ''}" style="width:${Math.max(0, Math.min(100, (hp / st.hp) * 100))}%"></i></span></span><span class="tp-bg ${bag >= cap ? 'full' : ''}">🎒 ${bag}/${cap}</span>` : `<span class="tp-off">${survivorStatus(game, sv)}</span>`}</span>
      </button>`;
    };
    const freeList = list.filter((x) => x.free);
    const offList = list.filter((x) => !x.free);
    const rows = freeList.map(card).join('');
    const offRows = showOff ? offList.map(card).join('') : '';
    const squad = squadId ? squads.find((e) => e.id === squadId) : null;
    // 選了臨時小隊：以小隊成員與小隊的載具判定（時間、座位、駕駛人數）
    const ids = squad ? [...squad.memberIds] : [...selected];
    const vids = squad ? [...new Set([...(squad.vehicleIds || []), ...(squad.nextVehicleIds || []), ...cars])] : [...cars];
    const power = ids.reduce((sum, id) => sum + (game.survivors.get(id) ? game.survivors.stats(game.survivors.get(id)).power : 0), 0);
    const vehicles = opts.vehicles ? vehicleHtml(game, cars, ids.map((id) => game.survivors.get(id)).filter(Boolean), opts.distanceM || 0, squad, showAllCars) : '';
    const durs = opts.withDuration
      ? `${opts.fixedDuration ? '' : `<div class="label">探索時長</div><div class="chips">${EXPLORE_DURATIONS.map((d) => `<button class="chip ${d === duration ? 'active' : ''}" data-action="dur" data-d="${d}">${d} 分鐘</button>`).join('')}</div>`}`
      : '';
    const squadPower = (e) => e.memberIds.reduce((sum, id) => { const m = game.survivors.get(id); return sum + (m ? game.survivors.stats(m).power : 0); }, 0);
    const squadFull = (e) => (e.queue || []).length >= game.exploration.queueLimit();
    // 臨時小隊：佇列還有空位的在上面，離這個地點近的優先（從佇列最後一站出發），再依總戰力
    const target = opts.trip?.poi;
    const squadDist = (e) => {
      const last = game.exploration.poi((e.queue || []).length ? e.queue[e.queue.length - 1] : e.poiId);
      return target && last ? Math.round(haversine(last.lat, last.lon, target.lat, target.lon)) : null;
    };
    const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${m} 公尺`);
    // v19.22：小隊卡片（帶頭的隊員、佇列格、距離、總戰力），完整名單與目前地點放在提示
    const limit = game.exploration.queueLimit();
    const squadCards = [...squads].sort((a, b) => (squadFull(a) - squadFull(b)) || ((squadDist(a) ?? Infinity) - (squadDist(b) ?? Infinity)) || squadPower(b) - squadPower(a)).map((e) => {
      const mem = e.memberIds.map((id) => game.survivors.get(id)).filter(Boolean);
      if (!mem.length) return '';
      const full = squadFull(e);
      const n = (e.queue || []).length;
      const d = squadDist(e);
      const tip = `${mem.map((m) => m.name).join('、')}\n探索「${game.exploration.poi(e.poiId)?.name || ''}」・佇列 ${n}/${limit}${full ? '（已滿）' : ''}${d == null ? '' : `\n距離從${n ? '佇列最後一站' : '目前地點'}計算`}`;
      return `<button class="sq-c ${full ? 'full' : ''} ${squadId === e.id ? 'on' : ''}" data-action="squad" data-id="${e.id}" ${full ? 'disabled' : ''} title="${escapeHtml(tip)}">
        <span><span class="sq-nm"><b>${escapeHtml(mem[0].name)}</b>${geneStar(game, mem[0])}${mem.length > 1 ? `<i class="sq-n">+${mem.length - 1}</i>` : ''}</span><span class="sq-q" role="img" aria-label="佇列 ${n}/${limit}">${Array.from({ length: limit }, (_, i) => `<u class="${i < n ? 'f' : ''}"></u>`).join('')}</span></span>
        <span><b class="sq-d">${d == null ? '' : `📍 ${fmtDist(d)}`}</b><span class="sq-p">⚔️ ${squadPower(e).toLocaleString()}</span></span>
      </button>`;
    }).join('');
    // 最近隊伍：全員在家的排前面，點一下就帶入；全員不在的不顯示
    const teams = recentTeams(game.state).map((t, i) => {
      const mem = t.ids.map((id) => game.survivors.get(id)).filter(Boolean);
      return { t, i, mem, free: mem.filter((sv) => game.survivors.isAvailable(sv)).length };
    }).filter((x) => x.free).sort((a, b) => (b.free === b.mem.length) - (a.free === a.mem.length) || a.i - b.i);
    const recent = teams.length ? `<div class="tp-rt">${teams.map(({ t, i, mem, free }) => {
      const on = selected.size > 0 && selected.size === mem.length && mem.every((sv) => selected.has(sv.id));
      const st = free === mem.length ? '<small class="ok">✓ 全員在家</small>' : `<small class="part">${mem.length - free} 人不在</small>`;
      return `<button class="tp-rc ${on ? 'on' : ''}" data-action="lastTeam" data-i="${i}" title="${mem.map((sv) => escapeHtml(sv.name)).join('、')}"><b>${escapeHtml(mem[0].name)}${geneStar(game, mem[0])}${mem.length > 1 ? `<i class="sq-n">+${mem.length - 1}</i>` : ''}${opts.vehicles && t.vids?.length ? ' 🚙' : ''}</b>${st}</button>`;
    }).join('')}</div>` : '';
    const quick = `<div class="tp-qk"><button class="tp-q" data-action="bestTeam">💪 最強 ${maxPick} 人</button><button class="tp-q" data-action="clearTeam" ${selected.size ? '' : 'disabled'}>清除</button></div>`;
    return `${opts.intro}
      <div class="tp-head"><span>👥 隊員 <b>${selected.size} / ${maxPick}</b>・戰力 <b>${power.toLocaleString()}</b></span>${quick}</div>
      ${recent}
      <div class="tp-list">${rows || `<p class="muted">沒有可派出的倖存者${squads.length ? '，可以加入下方的小隊' : ''}</p>`}${offRows}</div>
      ${offList.length ? `<button class="tp-more" data-action="offToggle">🚫 無法派遣 ${offList.length} 人 ${showOff ? '▾' : '▸'}</button>` : ''}
      ${squads.length ? `<div class="sq-h"><b>🧭 加入臨時小隊</b><small>${squads.length} 支・近的在前</small></div><div class="sq-g">${squadCards}</div>` : ''}
      ${vehicles}
      ${opts.routeOption && !squad ? routeHtml(game, opts.trip, ids, vids, route) : ''}
      ${durs}
      <div class="pick-foot"><div class="pk-sum">${footHtml(game, opts.trip, ids, vids, avoidHostile, power, squad, opts.routeOption ? route : {})}${ids.length && opts.footNote ? `<br>${opts.footNote(ids, vids)}` : ''}</div>
        ${opts.quickQueue ? (() => { const on = game.exploration.quickQueueOn(); return `<button class="pk-qq ${on ? 'on' : ''}" data-action="qqToggle" title="出發時自動把附近的探索點加入佇列（最多 ${game.exploration.queueLimit()} 個）">⚡ 快速佇列<small>${on ? `開・最多 ${game.exploration.queueLimit()} 個` : '關'}</small></button>`; })() : ''}
        <button class="btn btn-primary" data-action="confirm" ${ids.length || squadId ? '' : 'disabled'}>${squadId ? '加入小隊佇列' : opts.confirmLabel}</button></div>`;
  };

  const modal = ui.modal.open({
    title: opts.title,
    wide: true,
    body: render(),
    onAction(action, data, m, el) {
      if (action === 'toggle') {
        if (squadId) { squadId = null; cars.clear(); }
        if (selected.has(data.id)) selected.delete(data.id);
        else if (selected.size < (opts.maxPick || MAX_TEAM_SIZE)) selected.add(data.id);
      } else if (action === 'squad') {
        selected.clear();
        squadId = squadId === data.id ? null : data.id;
        cars.clear();
      } else if (action === 'car') {
        if (cars.has(data.id)) cars.delete(data.id);
        else cars.add(data.id);
      } else if (action === 'offToggle') {
        showOff = !showOff;
      } else if (action === 'clearTeam') {
        selected.clear(); cars.clear();
      } else if (action === 'bestTeam') {
        if (squadId) { squadId = null; cars.clear(); }
        selected.clear();
        game.state.survivors.filter((sv) => game.survivors.isAvailable(sv) && !(opts.squads && squads.some((e) => e.memberIds.includes(sv.id))))
          .sort((a, b) => game.survivors.stats(b).power - game.survivors.stats(a).power).slice(0, maxPick).forEach((sv) => selected.add(sv.id));
      } else if (action === 'lastTeam') {
        // 上次隊伍：連載具與路線一起帶入；已經不能派的人、不能用的載具略過
        squadId = null;
        const lt = recentTeams(game.state)[+data.i || 0] || {};
        selected.clear(); cars.clear();
        const skip = [];
        (lt.ids || []).forEach((id) => { const sv = game.survivors.get(id); if (sv && game.survivors.isAvailable(sv) && selected.size < maxPick) selected.add(id); else if (sv) skip.push(sv.name); });
        if (opts.vehicles) (lt.vids || []).forEach((id) => { const v = game.vehicles.get(id); if (v && game.vehicles.isAvailable(v)) cars.add(id); else if (v) skip.push(VEHICLES[v.type]?.name || '載具'); });
        if (opts.routeOption && lt.routeMode) route.routeMode = lt.routeMode === 'cut' ? 'cut' : 'road';
        if (skip.length) ui.result({ ok: true, msg: `略過目前無法使用的：${skip.join('、')}` });
      } else if (action === 'qqToggle') {
        game.exploration.setQuickQueue(!game.exploration.quickQueueOn());
      } else if (action === 'carsMore') {
        showAllCars = !showAllCars;
      } else if (action === 'route') {
        route.routeMode = data.mode === 'cut' ? 'cut' : 'road';
      } else if (action === 'dur') {
        duration = +data.d;
      } else if (action === 'confirm') {
        // 小隊在視窗開著時可能已經前往下一站（換了新的隊伍編號）：以成員找回目前的小隊
        const sq0 = squadId ? squads.find((e) => e.id === squadId) : null;
        const sqNow = sq0 ? game.exploration.squadNow(squadId, sq0.memberIds) : null;
        if (squadId && !sqNow) { ui.result({ ok: false, reason: '這支小隊已經回到避難所，請重新選擇' }); return; }
        const res = opts.onConfirm(squadId ? [] : [...selected], duration, auto, [...cars], { avoidHostile, squadId: sqNow ? sqNow.id : null, ...(opts.routeOption ? route : {}) });
        if (res?.ok !== false && !squadId && selected.size) rememberTeam(game.state, { ids: [...selected], vids: [...cars], routeMode: route.routeMode });
        if (res?.ok !== false) m.close();
        return;
      }
      m.update(render());
      void el;
    },
  });
  modal.body.addEventListener('change', (e) => {
    if (e.target.dataset.role === 'avoid') avoidHostile = e.target.checked;
    if (e.target.dataset.role === 'avoidHorde') { route.avoidHorde = e.target.checked; modal.update(render()); }
  });
  return modal;
}
