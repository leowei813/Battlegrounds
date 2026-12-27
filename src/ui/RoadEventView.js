import {
  ROAD_EVENT, ROAD_EVENT_TYPES, ROAD_CLEAR_REWARD, ROAD_REPAIR,
} from '../config/roads.js';
import { RESOURCES } from '../config/constants.js';
import { zoneAt } from '../config/zones.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { edgeLine } from '../map/roads.js';
import { amountOf } from '../systems/costUtils.js';
import { btn, helpQ } from './components.js';
import { openTeamPicker } from './TeamPicker.js';

/** v19：道路事件（路障、車禍、損壞路段）的地圖圖示與視窗 */

const left = (ms) => formatDuration(Math.max(0, ms));
const zoneTag = (lat, lon) => { const z = zoneAt(lat, lon); return `<span class="zone-tag" style="--zc:${z.color}">${z.name}</span>`; };
const card = (title, text) => `<div class="ev-card"><b>${title}</b>${text}</div>`;
const resName = (k) => (k === 'coins' ? '💰 金錢' : `${RESOURCES[k]?.icon || ''} ${RESOURCES[k]?.name || k}`);

export function revPins(game, now = Date.now()) {
  return (game.roadEvents?.list(now) || []).map((e) => {
    const T = ROAD_EVENT_TYPES[e.type];
    let label = `${T.name}・剩 ${Math.max(1, Math.ceil((e.until - now) / 60000))} 分`;
    if (e.type === 'damage') label = `${T.name}・修復 ${Math.floor(game.roadEvents.repair(e).pct * 100)}%`;
    return {
      kind: 'rev', type: e.type, id: e.id, lat: e.lat, lon: e.lon, color: T.color, road: T.road, label, line: edgeLine(e.edge),
    };
  });
}

function rewardText(e) {
  const R = ROAD_CLEAR_REWARD[e.type];
  const mul = ROAD_CLEAR_REWARD.zoneMul[e.zi] || 1;
  return Object.entries(R).map(([k, [lo, hi]]) => `${resName(k)} ${Math.round(lo * mul)}～${Math.round(hi * mul)}`).join('<br>');
}

function clearBody(g, e) {
  const rv = g.roadEvents;
  const now = Date.now();
  const T = ROAD_EVENT_TYPES[e.type];
  const can = rv.canGo(e);
  const team = rv.myTeam(e);
  const teamLine = team ? `<p class="muted">🚶 你的隊伍正在前往（${left(team.startAt + (team.travelMs || 0) - now)}後抵達，再清除 1 分鐘）</p>` : '';
  return `<p><span class="tag tag-amber">🔥 進行中</span> 剩 <b>${left(e.until - now)}</b>・${zoneTag(e.lat, e.lon)}・距避難所 ${rv.distanceTo(e).toLocaleString()} 公尺</p>
    <p>${escapeHtml(T.desc)}</p>
    <div class="ev-grid">${card('⏱ 清除時間', `抵達後 <b>${Math.round(ROAD_EVENT.clearMs / 60000)} 分鐘</b>`)}${card('🎁 獎勵', rewardText(e))}${e.type === 'crash' ? card('⚠️ 注意', `油箱可能起火：清除時有 ${Math.round(ROAD_CLEAR_REWARD.crashHurt * 100)}% 機率隊員輕傷`) : card('🛣️ 影響', '所有玩家的路線都會繞開這段路')}</div>
    ${teamLine}<div class="btn-row">${btn(`${T.icon} 派隊清除`, 'revGo', {}, { cls: 'btn-danger', disabled: !can.ok })}</div>${can.ok ? '' : `<p class="muted">${escapeHtml(can.reason)}</p>`}`;
}

/** 損壞路段的說明（收在標題旁的「?」） */
function repairHelp(g, e) {
  const rv = g.roadEvents;
  const st = rv.repair(e);
  const me = rv.me();
  const rank = st.ranking.slice(0, 5).map((r, i) => `<div>${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${escapeHtml(r.n)}${r.p === me ? '（你）' : ''} ${r.u.toLocaleString()} 份</div>`).join('');
  return `<div>${escapeHtml(ROAD_EVENT_TYPES[e.type].desc)}</div>
    <div>距避難所 ${rv.distanceTo(e).toLocaleString()} 公尺，經過速度：載具 <b>×${ROAD_EVENT.damageSpeed}</b>、步行 <b>×${ROAD_EVENT.damageWalk}</b></div>
    <div>每份獎勵：${Object.entries(ROAD_REPAIR.coinPer).map(([k, n]) => `${rv.nameOf(k)} 💰${n}`).join('、')}；修好時每位捐獻者再得 💰${ROAD_REPAIR.done.coins.toLocaleString()}</div>
    <div>點材料可以排除不捐，下次會記住；倉庫不夠時有多少捐多少。你已捐 <b>${st.mine.toLocaleString()}</b> 份</div>${rank}`;
}

function repairBody(g, e, ex) {
  const rv = g.roadEvents;
  const st = rv.repair(e);
  const mats = Object.entries(ROAD_REPAIR.need).map(([k, need]) => {
    const lack = Math.max(0, need - (Number(st.got[k]) || 0));
    const have = Math.floor(amountOf(g.state, k));
    const cls = !lack ? 'done' : ex.has(k) ? 'off' : have < lack ? 'low' : '';
    return `<button class="${cls}" data-action="revEx" data-k="${k}" ${lack ? '' : 'disabled'}>${rv.iconOf(k)} ${rv.nameOf(k)} ${lack ? (have < lack && !ex.has(k) ? `${have}/${lack}` : lack) : '✓'}</button>`;
  }).join('');
  const all = rv.donatePlan(e, 1, ex);
  const half = rv.donatePlan(e, 0.5, ex);
  const fills = Object.entries(ROAD_REPAIR.need).every(([k, n]) => (Number(st.got[k]) || 0) + (all.use[k] || 0) >= n);
  const pct = Math.floor(st.pct * 100);
  return `<div class="bar"><div class="bar-fill" style="width:${pct}%"></div><span>修復 ${pct}%・${st.ranking.length} 人</span></div>
    <div class="rr-mats">${mats}</div>
    <div class="rr-go">${btn('捐一半', 'revGive', { f: 0.5 }, { disabled: !half.coins })}${btn(`🛠️ ${fills ? '一鍵捐滿' : '全部捐出'} 💰${all.coins.toLocaleString()}`, 'revGive', { f: 1 }, { cls: 'btn-primary', disabled: !all.coins })}</div>`;
}

export function openRev(panel, id) {
  const { game: g, ui } = panel;
  const e = g.roadEvents?.get(id);
  if (!e) return;
  const T = ROAD_EVENT_TYPES[e.type];
  const damage = e.type === 'damage';
  let busy = false;
  let el = null;
  // 標題列：區域標籤與說明（內容隨進度更新，不影響展開狀態）
  const head = (cur) => {
    const h = el?.querySelector('.modal-head h3');
    if (!h) return;
    if (!h.querySelector('.help-tip')) h.insertAdjacentHTML('beforeend', `${zoneTag(e.lat, e.lon)}${helpQ('', `rr-${id}`)}`);
    h.querySelector('.help-tip').innerHTML = repairHelp(g, cur);
  };
  const body = () => {
    const cur = g.roadEvents.get(id);
    if (!cur) return '<p class="muted">這個道路事件已經結束了。</p>';
    if (cur.type !== 'damage') return clearBody(g, cur);
    head(cur);
    return repairBody(g, cur, g.roadEvents.skipped());
  };
  const m0 = ui.modal.open({
    title: `${T.icon} ${T.name}`,
    body: body(),
    live: body,
    wide: !damage,
    onAction: (action, data, m) => {
      if (action === 'revGive') {
        const cur = g.roadEvents.get(id);
        if (busy || !cur) return;
        busy = true;
        g.roadEvents.donateMany(id, g.roadEvents.donatePlan(cur, Number(data.f) || 1, g.roadEvents.skipped()).use).then((r) => {
          ui.result(r);
          m.update(body());
        }).finally(() => { busy = false; });
        return;
      }
      if (action === 'revEx') {
        g.roadEvents.toggleSkip(data.k);
        g.changed?.();
        m.update(body());
        return;
      }
      if (action !== 'revGo') return;
      m.close();
      openTeamPicker(ui, {
        title: `${T.icon} 清除${T.name}`,
        intro: `<p class="muted">隊伍抵達後花 ${Math.round(ROAD_EVENT.clearMs / 60000)} 分鐘清除，先到先得。</p>`,
        vehicles: true,
        distanceM: g.roadEvents.distanceTo(e),
        trip: { poi: g.roadEvents.asPoi(`rev:${e.id}`), searchMin: ROAD_EVENT.clearMs / 60000 },
        routeOption: true,
        confirmLabel: '出發！',
        onConfirm: (ids, _dur, _auto, vids, opts) => {
          const r = ui.result(g.roadEvents.start(e.id, ids, { vehicleIds: vids, ...opts }));
          if (r.ok) panel.renderMap(true);
          return r;
        },
      });
    },
  });
  if (damage && m0?.el) {
    el = m0.el;
    el.querySelector('.modal').classList.add('rr-modal');
    head(e);
  }
}
