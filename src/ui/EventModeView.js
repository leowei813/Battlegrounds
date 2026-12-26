import {
  WORLD_BOSS, WORLD_BOSS_PHASES, WORLD_BOSS_REWARD, BLOCKADE, WORLD_BOSS_ROSTER,
} from '../config/eventModes.js';
import { zoneAt } from '../config/zones.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration, haversine } from '../utils/math.js';
import { btn, helpQ, helpRow } from './components.js';
import { openTeamPicker } from './TeamPicker.js';
import { fmtWan } from '../systems/WorldBossSystem.js';
import { lootBrief } from '../systems/BlockadeSystem.js';
import { MapEventSystem } from '../systems/MapEventSystem.js';
import { MAP_EVENT_TYPES, NEST } from '../config/mapEvents.js';
import { SUPPLIES } from '../config/supplies.js';
import { cmPins } from './CommissionView.js';
import { revPins } from './RoadEventView.js';
import { iconImg, svIcon, badge } from './itemIcons.js';
import { zombieImg } from './zombieArt.js';
import { poiIconImg } from '../map/poiIcons.js';

const left = (ms) => formatDuration(Math.max(0, ms));
const zoneTag = (lat, lon) => { const z = zoneAt(lat, lon); return `<span class="zone-tag" style="--zc:${z.color}">${z.name}</span>`; };
const hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const wd = (t) => '日一二三四五六'[new Date(t).getDay()];

/** 路線在畫面上的方向（0～15；0＝右、4＝下），給屍群遷徙的箭頭用；沒有路線＝0 */
export function pathDir(path) {
  if (!path?.[1]) return 0;
  const [a, b] = path;
  const x = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180);
  return (Math.round(Math.atan2(a.lat - b.lat, x) / (Math.PI / 8)) + 16) % 16;
}

/** 地圖圖示資料：屍王、封鎖區、限時事件（dim：自己的次數用完，圖示變淡；次數恢復後變回原色） */
export function eventPins(game, now = Date.now()) {
  const out = [];
  const b = game.worldBoss?.active(now);
  if (b) {
    const st = game.worldBoss.status(b, now);
    out.push({
      kind: 'boss', dim: game.worldBoss.usedUp(b), id: b.id, lat: b.lat, lon: b.lon, icon: b.icon, pct: st.pct, art: `wb${Math.max(0, WORLD_BOSS_ROSTER.findIndex((x) => x.name === b.name))}`,
      label: `${b.name}・${Math.ceil(st.pct * 100)}%・剩 ${Math.max(1, Math.ceil((b.end - now) / 3600000))} 時`,
    });
  }
  const z = game.blockade?.current(now);
  if (z) {
    const mine = game.blockade.myTeam(z);
    const ms = z.close - now;
    out.push({
      kind: 'bz', dim: game.blockade.usedUp(z), id: z.id, lat: z.lat, lon: z.lon, r: BLOCKADE.radiusM,
      label: `封鎖區・剩 ${Math.floor(ms / 3600000)}:${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}・${game.blockade.zoneName(z)}`,
      team: mine && !mine.bz?.done ? (mine.bz.exitAt != null ? '🚁 撤離中' : now >= mine.startAt + (mine.travelMs || 0) ? `你的隊伍・第 ${mine.bz.round} 輪` : '你的隊伍・前往中') : '',
    });
  }
  // v17.7：地圖限時事件
  (game.mapEvents?.list(now) || []).forEach((e) => {
    const T = MAP_EVENT_TYPES[e.type];
    const left = game.mapEvents.persists?.(e) ? '直到被打掉' : `剩 ${Math.max(1, Math.ceil((e.end - now) / 60000))} 分`;
    let label = `${T.name}・${left}`;
    let { lat, lon } = e;
    if (e.type === 'nest') label = `${T.name}・${MapEventSystem.pctText(game.mapEvents.status(e, now).pct)}・${left}`;
    if (e.type === 'crash' || e.type === 'sos') label = `${T.name}・建議 ${fmtWan(game.mapEvents.guardDef(e, now).power)}・${left}`;
    if (e.type === 'migrate') ({ lat, lon } = game.mapEvents.migratePos(e, now));
    out.push({
      kind: 'mev', type: e.type, id: e.id, lat, lon, dim: game.mapEvents.usedUp(e, now), icon: T.icon, color: T.color, label, ...(e.path ? { path: e.path, dir: pathDir(e.path) } : {}),
    });
  });
  // v18.4：廣播塔情報：即將出現的事件
  (game.mapEvents?.upcoming?.(now) || []).forEach((e) => {
    const T = MAP_EVENT_TYPES[e.type];
    out.push({
      kind: 'mev', type: e.type, id: e.id, lat: e.lat, lon: e.lon, dir: pathDir(e.path), icon: T.icon, color: T.color, label: `${T.name}・⏳ ${Math.max(1, Math.ceil((e.start - now) / 60000))} 分後出現`,
    });
  });
  // v18.1：進行中的委託目的地
  out.push(...cmPins(game, now));
  // v19：道路事件
  out.push(...revPins(game, now));
  return out;
}

/** v19.27.1：限時清單的內容：世界王在最前，空投與地圖事件由近到遠（被拿走的空投不列） */
export function limitedList(game, now = Date.now()) {
  const sh = game.shelter?.primary?.();
  const far = (x) => (sh ? Math.round(haversine(sh.lat, sh.lon, x.lat, x.lon)) : 0);
  const mins = (ms) => `${Math.max(1, Math.ceil(ms / 60000))} 分`;
  const rest = [];
  const b = game.worldBoss?.active(now);
  const boss = b ? [{ key: `boss:${b.id}`, kind: 'boss', id: b.id, lat: b.lat, lon: b.lon, name: b.name, icon: b.icon, art: `wb${Math.max(0, WORLD_BOSS_ROSTER.findIndex((x) => x.name === b.name))}`, done: !!game.worldBoss.usedUp?.(b), time: b.end - now >= 3600000 ? `${Math.floor((b.end - now) / 3600000)} 時` : mins(b.end - now) }] : [];
  (game.airdrop?.list(now) || []).forEach((d) => {
    const { state } = game.airdrop.status(d, now);
    if (state !== 'falling' && state !== 'landed') return;
    rest.push({ key: `drop:${d.id}`, kind: 'drop', id: d.id, lat: d.lat, lon: d.lon, state, name: zoneAt(d.lat, d.lon).name, time: state === 'falling' ? `${mins(d.landAt - now)}後` : mins(Math.min(d.expireAt, d.npcAt) - now) });
  });
  const soon = game.mapEvents?.upcoming?.(now) || [];
  [...(game.mapEvents?.list(now) || []), ...soon].forEach((e) => {
    const pos = e.type === 'migrate' && !soon.includes(e) ? game.mapEvents.migratePos(e, now) : e;
    rest.push({ key: `mev:${e.id}`, kind: 'mev', type: e.type, id: e.id, lat: pos.lat, lon: pos.lon, name: MAP_EVENT_TYPES[e.type].name, icon: MAP_EVENT_TYPES[e.type].icon, done: !!game.mapEvents.usedUp?.(e, now), time: soon.includes(e) ? `${mins(e.start - now)}後` : game.mapEvents.persists?.(e) ? '直到清除' : mins(e.end - now) });
  });
  rest.forEach((x) => { x.dist = far(x); });
  boss.forEach((x) => { x.dist = far(x); });
  // 次數用完的排到最後
  return [...boss, ...rest.sort((x, y) => x.dist - y.dist)].sort((x, y) => (x.done ? 1 : 0) - (y.done ? 1 : 0));
}

function limitedIcon(x, px) {
  if (x.kind === 'boss') return zombieImg(x.art, px, '#b71c1c');
  if (x.kind === 'drop') return poiIconImg('drop', x.state === 'falling' ? 'falling' : 'landed', px).html;
  return badge('mev', x.type, px, x.icon);
}

/** v17.7：地圖上的限時清單（網頁版直接列出，手機版收成小標籤） */
export function mevListHtml(panel, now = Date.now()) {
  const list = limitedList(panel.game, now);
  if (!list.length) return '';
  const open = panel.mevOpen ?? (typeof window === 'undefined' || window.innerWidth >= 700);
  if (!open) {
    const groups = new Map();
    list.filter((x) => !x.done).forEach((x) => {
      const k = x.kind === 'mev' ? x.type : x.kind;
      const g = groups.get(k);
      if (g) g.n += 1; else groups.set(k, { x: x.kind === 'drop' ? { ...x, state: 'landed' } : x, n: 1 });
    });
    return `<div class="mev-list"><button class="mev-head" data-action="mevFold" aria-label="展開限時清單，可參加 ${list.filter((x) => !x.done).length} 項"><b>⏱️</b>${[...groups.values()].map((g) => `<span><i class="ic">${limitedIcon(g.x, 16)}</i>${g.n}</span>`).join('')} ▴</button></div>`;
  }
  const dist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${m} 公尺`);
  const rows = list.map((x) => `<button class="mev-row ${panel.mevSel === x.key ? 'sel' : ''} ${x.done ? 'done' : ''}" style="--zc:${zoneAt(x.lat, x.lon).color}" data-action="limitedGo" data-key="${x.key}"${x.kind === 'drop' ? ` title="空投・${escapeHtml(x.name)}"` : ''}><i class="ic">${limitedIcon(x, 24)}</i><b>${escapeHtml(x.name)}</b><small>${x.done ? `✓ ${x.type === 'nest' || x.kind === 'boss' ? '次數用完' : '已完成'}` : dist(x.dist)}・${x.time}</small></button>`).join('');
  return `<div class="mev-list open"><button class="mev-head" data-action="mevFold">⏱️ 限時 ${list.filter((x) => !x.done).length} ▾</button><div class="mev-rows">${rows}</div></div>`;
}

/** 點清單：第一下把地圖移過去，再點一下打開詳細視窗 */
export function limitedGo(panel, key) {
  const x = limitedList(panel.game).find((y) => y.key === key);
  if (!x) return;
  if (panel.mevSel !== key) {
    panel.mevSel = key;
    panel.service.focus(x.lat, x.lon);
    return;
  }
  if (x.kind === 'boss') openBoss(panel, x.id);
  else if (x.kind === 'drop') panel.openDrop(x.id);
  else openMev(panel, x.id);
}

// ---------- 屍王降臨 ----------

function bossBody(game, b) {
  const wb = game.worldBoss;
  const now = Date.now();
  const st = wb.status(b, now);
  const R = WORLD_BOSS_REWARD;
  const tag = st.state === 'upcoming' ? `<span class="tag tag-blue">⏳ 即將降臨</span> ${left(b.start - now)}後`
    : st.state === 'active' ? `<span class="tag tag-amber">🔥 降臨中</span> 剩 <b>${left(b.end - now)}</b>`
      : st.state === 'killed' ? '<span class="tag tag-green">🏆 已被擊倒</span>' : '<span class="tag">🏃 已經離開</span>';
  const ph = wb.phaseOf(st.pct);
  const phases = WORLD_BOSS_PHASES.map((p, i) => `<span class="${p === ph && st.state === 'active' ? 'on' : ''}"><b>${'①②③'[i]} ${Math.round(p.from * 100)}～${Math.round(p.to * 100)}%${p === ph && st.state === 'active' ? '（目前）' : ''}</b><br>${badge('wbp', p.id, 18, p.icon)} ${p.name}：${p.text}</span>`).join('');
  const rank = wb.ranking(b);
  const me = wb.me();
  const mi = rank.findIndex((x) => x.p === me);
  const medal = ['🥇', '🥈', '🥉'];
  const rows = rank.slice(0, 10).map((x, i) => `<div class="ev-row${x.p === me ? ' me' : ''}"><span>${medal[i] || `${i + 1}.`} ${escapeHtml(x.n)}${x.p === me ? '（你）' : ''}</span><b>${fmtWan(x.d)}</b></div>`).join('')
    + (mi >= 10 ? `<div class="ev-row me"><span>${mi + 1}. ${escapeHtml(rank[mi].n)}（你）</span><b>${fmtWan(rank[mi].d)}</b></div>` : '');
  const team = wb.myTeam(b);
  const tries = wb.triesLeft(b);
  const myD = mi >= 0 ? rank[mi].d : 0;
  const box = mi < 0 ? '' : mi === 0 ? '金箱' : mi < R.silverTop ? '銀箱' : '銅箱';
  const card = (title, text) => `<div class="ev-card"><b>${title}</b>${text}</div>`;
  const boxes = Object.entries(R.box).map(([k, s]) => card(`${iconImg(`chest${k.charAt(0).toUpperCase()}${k.slice(1)}`, 22, s.icon, 'ic-inline')} ${s.name}・${k === 'gold' ? '第 1 名' : k === 'silver' ? `2～${R.silverTop} 名` : '其他參與者'}`,
    k === 'gold' ? `大量 4～5 階材料、稀有材料、設計圖（保底精良）、🎟️ 兌換幣 ×${s.tokens}` : k === 'silver' ? `3～5 階材料、稀有材料、${s.bp >= 1 ? '設計圖（保底精良）' : '設計圖機率'}、🎟️ 兌換幣 ×${s.tokens}` : `依傷害比例的材料與金錢${s.bp >= 1 ? '、設計圖' : s.bp ? `、${Math.round(s.bp * 100)}% 機率有設計圖` : ''}、🎟️ 兌換幣 ×${s.tokens}`)).join('');
  const canGo = st.state === 'active' && tries > 0 && !team && game.shelter.hasShelter();
  const wbi = WORLD_BOSS_ROSTER.findIndex((x) => x.name === b.name);
  return `<div class="wb-head">${zombieImg(`wb${Math.max(0, wbi)}`, 72, '#b71c1c')}<p>${tag}・${zoneTag(b.lat, b.lon)}・距避難所 ${wb.distanceTo(b).toLocaleString()} 公尺</p></div>
    <div class="label">全服共同血量</div>
    <div class="bar wb"><div class="bar-fill" style="width:${Math.round(st.pct * 1000) / 10}%"></div><i class="ev-tick" style="left:70%"></i><i class="ev-tick" style="left:40%"></i><span>${fmtWan(st.left)} / ${fmtWan(st.hp)}（${Math.ceil(st.pct * 100)}%）・參與 ${st.players} 人</span></div>
    <div class="ev-ph">${phases}</div>
    <div class="ev-sec">我的挑戰</div>
    <div class="ev-grid">
      ${card(`剩餘次數 ${tries} / ${wb.maxTries(b)}`, `每次派 1 支隊伍、戰鬥 ${WORLD_BOSS.fightSec} 秒`)}
      ${card(`累積傷害 ${fmtWan(myD)}`, mi >= 0 ? `目前第 ${mi + 1} 名（${box}）` : '還沒有出擊')}
      ${card('建議隊伍總戰力', `${fmtWan(WORLD_BOSS.power)} 以上（太弱很快就會倒下）`)}
    </div>
    ${team ? `<p class="muted">🚶 你的隊伍正在前往挑戰（${left(team.startAt + (team.travelMs || 0) - now)}後抵達）</p>` : ''}
    <div class="ev-sec">傷害排行</div>
    ${rows || '<p class="muted">還沒有人出擊</p>'}
    <div class="ev-sec">結算獎勵（依傷害排名）</div>
    <div class="ev-grid">${boxes}</div>
    ${helpRow(`每次出擊結束立即獲得依傷害計算的材料與金錢；屍王被擊倒後依排名發箱，參戰隊員各得升級所需經驗的 ${Math.round(R.xpPct * 100)}%。${Math.round(WORLD_BOSS.stayMs / 3600000)} 小時內沒擊倒，屍王離開，結算獎勵減半。之後每一隻的血量會依上一隻被擊倒的速度自動調整。`, '獎勵說明')}
    ${st.state === 'active' ? `<div class="btn-row">${btn(`⚔️ 派隊挑戰（剩 ${tries} 次）`, 'bossGo', {}, { cls: 'btn-danger', disabled: !canGo })}</div>` : ''}`;
}

export function openBoss(panel, id) {
  const { game: g, ui } = panel;
  const b = g.worldBoss?.get(id) || g.worldBoss?.active();
  if (!b) return;
  ui.modal.open({
    title: `${b.icon} 屍王降臨・${b.name} Lv${WORLD_BOSS.boss.level}`,
    body: bossBody(g, b),
    live: () => bossBody(g, b),
    wide: true,
    onAction: (action, _d, m) => {
      if (action !== 'bossGo') return;
      m.close();
      const sh = g.shelter.primary();
      openTeamPicker(ui, {
        title: `${b.icon} 挑戰${b.name}`,
        intro: `<p class="muted">建議隊伍總戰力 ${fmtWan(WORLD_BOSS.power)} 以上</p>${helpRow(`隊伍移動到${escapeHtml(b.name)}所在地，抵達後交戰 ${WORLD_BOSS.fightSec} 秒，造成的傷害計入全服排行；倒下的隊員重傷回避難所休養。`)}`,
        vehicles: true,
        distanceM: sh ? haversine(sh.lat, sh.lon, b.lat, b.lon) : 0,
        trip: { poi: { id: `boss:${b.id}`, lat: b.lat, lon: b.lon, type: 'military', boss: true }, searchMin: 0 },
        routeOption: true,
        confirmLabel: '出發挑戰！',
        onConfirm: (ids, _dur, _auto, vids, opts) => {
          const r = ui.result(g.worldBoss.start(ids, { vehicleIds: vids, ...opts }));
          if (r.ok) panel.renderMap(true);
          return r;
        },
      });
    },
  });
}

// ---------- 封鎖區撤離 ----------

function autoHtml(a) {
  const chip = (on, label, action, data = {}) => btn(`${on ? '✅' : '⬜'} ${label}`, action, data, { cls: `btn-xs ${on ? 'btn-primary' : 'btn-ghost'}` });
  return `<div class="ev-set">威脅值達 ${BLOCKADE.threatChoices.map((v) => chip(a.threat === v, `${v}%`, 'bzThreat', { v })).join('')}</div>
    <div class="ev-set">${chip(a.down, '有隊員倒下', 'bzDown')}${chip(a.full, '背包滿了', 'bzFull')}<small class="muted">（關閉前 ${Math.round(BLOCKADE.closeExitMs / 60000)} 分鐘一定會撤離）</small></div>`;
}

function bzInfoBody(game, z) {
  const bz = game.blockade;
  const now = Date.now();
  const Z = bz.zoneDef(z);
  const can = bz.canEnter(z, now);
  const card = (title, text) => `<div class="ev-card"><b>${title}</b>${text}</div>`;
  return `<p><span class="tag tag-amber">🚧 開放中</span> 剩 <b>${left(z.close - now)}</b> 關閉・${zoneTag(z.lat, z.lon)}・距避難所 ${bz.distanceTo(z).toLocaleString()} 公尺</p>
    <div class="label">玩法</div>
    <p>隊伍進入後每 <b>${Math.round(BLOCKADE.roundMs / 60000)} 分鐘</b>搜刮一輪，越搜越好，但<b>威脅值</b>也越來越高，可能被屍群包圍。隨時可下令<b>撤離</b>：撤離途中要擺脫一次追擊戰，打贏才把東西全部帶回。</p>
    <div class="ev-grid">
      ${card('✅ 撤離成功', '帶回全部搜刮物')}
      ${card('⚠️ 追擊戰失敗', '丟失一半搜刮物，隊員重傷')}
      ${card('💀 全隊被擊潰', '這趟搜刮物全部丟失（裝備保留）')}
    </div>
    <div class="label">可能內容（越後面的輪次越好）</div>
    <p>🔩 零件、🧵 布料（最高 ${Math.max(...Object.keys(Z.part).map(Number))} 階）、⚙️ 稀有材料、💰 金錢${helpQ(`第 ${BLOCKADE.bpFrom} 輪起有機率出現設計圖；收穫約為同區探索的 1.2 倍起，每多一輪再 +${Math.round(BLOCKADE.grow * 100)}%`)}</p>
    <div class="label">建議隊伍總戰力</div>
    <p><b>${fmtWan(Z.power)} 以上</b>${helpQ('威脅值越高，遭遇的屍群越強；夜晚威脅上升較快。')}</p>
    <div class="label">自動撤離（離線時也會執行）</div>
    ${autoHtml(bz.st.auto)}
    <p class="muted">${helpQ('每次封鎖區開放，每位玩家可派 1 支隊伍。')} 下一次開放：${(() => { const n = bz.next(now); return n ? `週${wd(n.start)} ${hm(n.start)}` : '—'; })()}</p>
    <div class="btn-row">${btn('🚧 派隊進入', 'bzGo', {}, { cls: 'btn-primary', disabled: !can.ok || !game.shelter.hasShelter() })}</div>
    ${can.ok ? '' : `<p class="muted">${escapeHtml(can.reason)}</p>`}`;
}

function bzRunBody(game, exp) {
  const bz = game.blockade;
  const now = Date.now();
  const b = exp.bz;
  const z = bz.get(b.id);
  const arrive = exp.startAt + (exp.travelMs || 0);
  let tag;
  if (b.done) tag = `<span class="tag ${b.result === 'ok' ? 'tag-green' : 'tag-red'}">${b.result === 'ok' ? '✅ 撤離成功' : b.result === 'half' ? '⚠️ 丟失一半' : '💀 全隊被擊潰'}</span> 返回避難所中・${left(exp.endAt - now)}後到家`;
  else if (now < arrive) tag = `<span class="tag tag-blue">🚶 前往中</span> ${left(arrive - now)}後抵達`;
  else if (b.exitAt != null) tag = `<span class="tag tag-amber">🚁 撤離中</span> ${left(b.exitAt + BLOCKADE.exitMs - now)}後打追擊戰（${escapeHtml(b.exitWhy)}）`;
  else tag = `<span class="tag tag-blue">🔍 搜刮中</span> 第 <b>${b.round}</b> 輪・下一輪 ${left(arrive + (b.round + 1) * BLOCKADE.roundMs - now)}後・封鎖區剩 ${left(b.close - now)}`;
  const ld = bz.load(exp);
  const members = exp.memberIds.map((id) => game.survivors.get(id)).filter(Boolean);
  const rows = members.map((m) => `<div class="ev-row"><span>${svIcon(game, m, 18)} ${escapeHtml(m.name)} Lv${m.level}</span><small>${m.severe ? '🩸 重傷' : `❤️ ${Math.round(game.survivors.hpOf(m)).toLocaleString()} / ${Math.round(game.survivors.maxHp(m)).toLocaleString()}`}</small></div>`).join('');
  const inside = !b.done && b.exitAt == null && now >= arrive;
  return `<p>${tag}</p>
    <div class="label">威脅值</div>
    <div class="bar threat"><div class="bar-fill" style="width:${b.threat}%"></div><i class="ev-tick" style="left:${b.auto.threat}%;background:#00e5ff"></i><span>${b.threat}%・下一輪遭遇機率 ${b.threat}%・自動撤離 ${b.auto.threat}%</span></div>
    <div class="label">隊伍（${members.length} 人）</div>${rows}
    <div class="label">已搜刮（背包 ${Math.round(ld.ratio * 100)}%）</div>
    <p>${lootBrief(b.gained) || '（還沒有收穫）'}${b.bps.length ? `、📜 設計圖 ×${b.bps.length}` : ''}</p>
    ${b.log.length ? `<div class="label">紀錄</div><div class="ev-log">${b.log.map((l) => `<div>${escapeHtml(l)}</div>`).join('')}</div>` : ''}
    ${!b.done ? `<div class="label">自動撤離</div>${autoHtml(b.auto)}` : ''}
    ${inside ? `<p class="muted">現在撤離：${Math.round(BLOCKADE.exitMs / 60000)} 分鐘後打追擊戰，強度依威脅值 ${b.threat}%。</p><div class="btn-row">${btn('🚁 立即撤離', 'bzExit', {}, { cls: 'btn-danger' })}</div>` : ''}
    ${z ? '' : ''}`;
}

export function openBz(panel, id) {
  const { game: g, ui } = panel;
  const bz = g.blockade;
  const z = bz?.get(id) || bz?.current();
  if (!z) return;
  const mine = () => bz.myTeam(z);
  const body = () => (mine() ? bzRunBody(g, mine()) : bzInfoBody(g, z));
  ui.modal.open({
    title: mine() ? '🚧 封鎖區・你的隊伍' : `🚧 封鎖區・${z.place || ''}`,
    body: body(),
    live: body,
    wide: true,
    onAction: (action, data, m) => {
      const exp = mine();
      if (action === 'bzThreat') { bz.setAuto({ threat: Number(data.v) }, exp); m.update(body()); return; }
      if (action === 'bzDown') { bz.setAuto({ down: !(exp?.bz?.auto || bz.st.auto).down }, exp); m.update(body()); return; }
      if (action === 'bzFull') { bz.setAuto({ full: !(exp?.bz?.auto || bz.st.auto).full }, exp); m.update(body()); return; }
      if (action === 'bzExit' && exp) {
        ui.result(g.exploration.recall(exp.id));
        m.update(body());
        return;
      }
      if (action !== 'bzGo') return;
      m.close();
      const sh = g.shelter.primary();
      openTeamPicker(ui, {
        title: '🚧 進入封鎖區',
        intro: `<p class="muted">建議隊伍總戰力 ${fmtWan(bz.zoneDef(z).power)} 以上</p>${helpRow(`隊伍移動到封鎖區後每 ${Math.round(BLOCKADE.roundMs / 60000)} 分鐘搜刮一輪，達到自動撤離條件或你下令撤離時離開；撤離要打贏追擊戰才能全部帶回。`)}`,
        vehicles: true,
        distanceM: sh ? haversine(sh.lat, sh.lon, z.lat, z.lon) : 0,
        trip: { poi: { id: `bz:${z.id}`, lat: z.lat, lon: z.lon, type: 'military', blockade: true }, searchMin: 0 },
        routeOption: true,
        confirmLabel: '進入封鎖區！',
        onConfirm: (ids, _dur, _auto, vids, opts) => {
          const r = ui.result(bz.start(ids, { vehicleIds: vids, ...opts }));
          if (r.ok) panel.renderMap(true);
          return r;
        },
      });
    },
  });
}

/** 自己的封鎖區隊伍（地圖點擊隊伍時改開封鎖區畫面） */
export function openBzTeam(panel, exp) {
  openBz(panel, exp.bz?.id);
}

export { WORLD_BOSS };

// ---------- v17.7：地圖限時事件 ----------

function mevBody(game, e, sel) {
  const mv = game.mapEvents;
  const now = Date.now();
  const st = mv.status(e, now);
  const T = MAP_EVENT_TYPES[e.type];
  const live = st.state === 'active';
  const soon = st.state === 'upcoming';
  const head = `<p>${live ? '<span class="tag tag-amber">🔥 進行中</span>' : soon ? '<span class="tag tag-blue">📡 廣播塔情報</span>' : '<span class="tag">已結束</span>'} ${live ? (mv.persists(e) ? '<b>直到被打掉</b>・' : `剩 <b>${left(e.end - now)}</b>・`) : soon ? `<b>${left(e.start - now)}</b>後出現・` : ''}${zoneTag(e.lat, e.lon)}・距避難所 ${mv.distanceTo(e).toLocaleString()} 公尺</p>`;
  const can = mv.canGo(e, now);
  const team = mv.myTeam(e);
  const teamLine = team ? `<p class="muted">🚶 你的隊伍正在前往（${left(team.startAt + (team.travelMs || 0) - now)}後抵達）</p>` : '';
  const card = (title, text) => `<div class="ev-card"><b>${title}</b>${text}</div>`;
  const go = (label, cls = 'btn-danger') => (live ? `<div class="btn-row">${btn(label, 'mevGo', {}, { cls, disabled: !can.ok })}</div>${can.ok ? '' : `<p class="muted">${escapeHtml(can.reason)}</p>`}` : '');
  if (e.type === 'sos' || e.type === 'crash') {
    const gd = mv.guardDef(e, now);
    const taken = st.state === 'taken' ? `<p class="neg">已經被「${escapeHtml(st.by)}」搶先了</p>` : '';
    const reward = e.type === 'sos'
      ? card('🙋 救出一名倖存者', `可以加入避難所（品級保底${e.zone === 'lethal' ? '精良' : '優良'}）；人數已滿時改給物資`)
      : card('📦 物資', '3～5 階材料、稀有材料、金錢，30% 機率有設計圖');
    return `${head}${taken}
      <p>${e.type === 'sos' ? '收到受困倖存者的求救訊號，附近有殭屍守著。' : '一架運輸機墜毀，殘骸附近有強大的殭屍守著。'}<b>先到先得</b>：第一支打贏守衛的隊伍拿走全部。</p>
      <div class="ev-grid">${card('🧟 守衛殭屍', `建議隊伍總戰力 <b>${fmtWan(gd.power)}</b> 以上`)}${reward}</div>
      ${teamLine}${go(`${T.icon} 派隊前往`)}`;
  }
  if (e.type === 'nest') {
    const rank = mv.ranking(e);
    const me = mv.me();
    const mi = rank.findIndex((x) => x.p === me);
    const medal = ['🥇', '🥈', '🥉'];
    const rows = rank.slice(0, 8).map((x, i) => `<div class="ev-row${x.p === me ? ' me' : ''}"><span>${medal[i] || `${i + 1}.`} ${escapeHtml(x.n)}${x.p === me ? '（你）' : ''}</span><b>${fmtWan(x.d)}</b></div>`).join('');
    const tries = NEST.tries - mv.triesUsed(e, now);
    const keep = mv.persists(e);
    return `${head}
      <div class="label">巢穴耐久（全服共同）</div>
      <div class="bar nest"><div class="bar-fill" style="width:${Math.round((st.pct ?? 1) * 1000) / 10}%"></div><span>${fmtWan(st.left ?? NEST.hp)} / ${fmtWan(st.hp ?? NEST.hp)}（${MapEventSystem.pctText(st.pct)}）・參與 ${rank.length} 人</span></div>
      ${helpRow(keep ? `巢穴會一直存在到被打掉為止（每週一凌晨 0 點換新的一輪）。打掉後參與的玩家依傷害分獎勵，約 2 分鐘後結算，明細出現在「戰報」。出現超過 45 分鐘還沒打掉：附近（${NEST.burst.radiusM / 1000} 公里內）殭屍群數量 +${Math.round((NEST.burst.count - 1) * 100)}%，打掉後恢復。${st.burst ? '<b>（目前已爆發）</b>' : ''}` : `45 分鐘內打掉：參與的玩家依傷害分獎勵，約 2 分鐘後結算，明細出現在「戰報」。沒打掉：巢穴爆發，接下來 ${NEST.burst.hours} 小時附近（${NEST.burst.radiusM / 1000} 公里內）殭屍群數量 +${Math.round((NEST.burst.count - 1) * 100)}%。`, '規則說明')}
      ${rows ? `<div class="ev-sec">參與排行</div>${rows}` : ''}${mi >= 8 ? `<div class="ev-row me"><span>${mi + 1}. 你</span><b>${fmtWan(rank[mi].d)}</b></div>` : ''}
      <div class="ev-sec">打掉後的獎勵（依傷害比例分配）</div>
      <div class="ev-grid">${card('🔩 3～5 階材料', '依傷害比例分配')}${card('⚙️ 稀有材料', `傷害最高的人另外 +${NEST.topParts}`)}${card('⭐ 經驗', `參戰隊員各得升級所需的 ${Math.round(NEST.xpPct * 100)}%`)}</div>
      ${helpRow(`每位玩家${keep ? '每 2 小時' : '同一個巢穴'}最多出擊 ${NEST.tries} 次，每次交戰 ${NEST.fightSec} 秒。建議隊伍總戰力 40 萬以上，一般需要 2～3 位玩家合作。`, '出擊規則')}
      ${teamLine}${go(`⚔️ 派隊攻擊（剩 ${Math.max(0, tries)} 次）`)}`;
  }
  if (e.type === 'caravan') {
    const offers = mv.offers(e);
    const rows = offers.map((o) => {
      const sp = SUPPLIES[o.key];
      const on = sel.has(o.id);
      return `<div class="tr-row"><span>${sp?.icon || ''} ${sp?.name || o.key} ×${o.qty}</span><span><s>💰 ${o.full.toLocaleString()}</s> <b>💰 ${o.price.toLocaleString()}</b></span>${btn(on ? '✓ 已選' : '選擇', 'mevPick', { id: o.id }, { cls: `btn-xs ${on ? 'btn-primary' : ''}`, disabled: !live || !can.ok })}</div>`;
    }).join('');
    const sum = offers.filter((o) => sel.has(o.id)).reduce((s, o) => s + o.price, 0);
    return `${head}
      <p>流浪商隊路過，每位玩家可以派一支隊伍去交易一次。<b>先在這裡選好要買的東西</b>，隊伍抵達後取貨，背著回避難所（回程可能被攔截）。</p>
      <div class="label">今天的貨（價格為黑市的 ${Math.round(CARAVAN_MUL * 10)} 折）</div>${rows}
      <p>已選合計：<b>💰 ${sum.toLocaleString()}</b>（出發時先扣款；隊伍沒抵達就全額退回）</p>
      ${teamLine}${live ? `<div class="btn-row">${btn('🚚 派隊交易', 'mevGo', {}, { cls: 'btn-primary', disabled: !can.ok || !sum })}</div>${can.ok ? '' : `<p class="muted">${escapeHtml(can.reason)}</p>`}` : ''}`;
  }
  // 屍群遷徙
  const gd = mv.guardDef(e, now);
  const f = mv.migratePos(e, now).f;
  return `${head}
    <p>一大群殭屍正沿著紅色虛線移動。派隊時會<b>自動算出攔截點</b>（抵達時屍群所在的位置）。每位玩家每次遷徙可以攔截一次，多位玩家可以各自攔截。</p>
    <div class="ev-grid">${card('🧟 目前強度', `建議隊伍總戰力 <b>${fmtWan(gd.power)}</b> 以上（45 分鐘內增強到 1.5 倍）`)}${card('📦 獎勵', `材料、金錢與稀有材料；越晚攔截越多（目前 ×${(1 + 0.5 * f).toFixed(2)}）`)}</div>
    ${teamLine}${go('🧟 派隊攔截')}`;
}

const CARAVAN_MUL = 0.6;

export function openMev(panel, id) {
  const { game: g, ui } = panel;
  const e = g.mapEvents?.get(id);
  if (!e) return;
  const T = MAP_EVENT_TYPES[e.type];
  const sel = new Set();
  const body = () => mevBody(g, e, sel);
  ui.modal.open({
    title: `${T.icon} ${T.name}${e.type === 'nest' ? `・Lv${NEST.enemy.level}` : ''}`,
    body: body(),
    live: body,
    wide: true,
    onAction: (action, data, m) => {
      if (action === 'mevPick') {
        if (sel.has(data.id)) sel.delete(data.id); else sel.add(data.id);
        m.update(body());
        return;
      }
      if (action !== 'mevGo') return;
      m.close();
      const sh = g.shelter.primary();
      const pt = e.type === 'migrate' ? g.mapEvents.migratePos(e) : e;
      const buy = [...sel];
      openTeamPicker(ui, {
        title: `${T.icon} ${T.name}`,
        intro: helpRow(`${e.type === 'caravan' ? '隊伍抵達商隊後取貨，背著回避難所。' : e.type === 'migrate' ? '隊伍前往攔截點，和遷徙的屍群交戰。' : e.type === 'nest' ? `隊伍抵達後攻擊巢穴 ${NEST.fightSec} 秒，傷害計入全服共同耐久。` : '隊伍抵達後和守衛殭屍交戰，先到先得。'}`),
        vehicles: true,
        distanceM: sh ? haversine(sh.lat, sh.lon, pt.lat, pt.lon) : 0,
        trip: { poi: { id: `mev:${e.id}`, lat: pt.lat, lon: pt.lon, type: 'military', mev: true }, searchMin: 0 },
        routeOption: true,
        confirmLabel: '出發！',
        onConfirm: (ids, _dur, _auto, vids, opts) => {
          const r = ui.result(g.mapEvents.start(e.id, ids, { vehicleIds: vids, ...opts, buy }));
          if (r.ok) panel.renderMap(true);
          return r;
        },
      });
    },
  });
}
