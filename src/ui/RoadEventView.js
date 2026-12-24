import {
  ROAD_EVENT, ROAD_EVENT_TYPES, ROAD_CLEAR_REWARD, ROAD_REPAIR,
} from '../config/roads.js';
import { RESOURCES } from '../config/constants.js';
import { zoneAt } from '../config/zones.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { edgeLine } from '../map/roads.js';
import { amountOf } from '../systems/costUtils.js';
import { btn } from './components.js';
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

function repairBody(g, e) {
  const rv = g.roadEvents;
  const T = ROAD_EVENT_TYPES[e.type];
  const st = rv.repair(e);
  const medal = ['🥇', '🥈', '🥉'];
  const me = rv.me();
  const mats = Object.entries(ROAD_REPAIR.need).map(([k, need]) => {
    const got = Math.min(need, Number(st.got[k]) || 0);
    const have = amountOf(g.state, k);
    const [a, b] = ROAD_REPAIR.step[k];
    const full = got >= need;
    const give = (n, cls) => btn(`捐 ${n}`, 'revGive', { k, n }, { cls: `btn-xs ${cls}`, disabled: full || have < Math.min(n, need - got) });
    return card(`${rv.iconOf(k)} ${rv.nameOf(k)} ${got.toLocaleString()} / ${need.toLocaleString()}`, `<small class="muted">倉庫 ${Math.floor(have).toLocaleString()}・每份 💰${ROAD_REPAIR.coinPer[k]}</small><div class="btn-row">${full ? '<span class="pos">✓ 已捐滿</span>' : `${give(a, 'btn-primary')}${give(b, '')}`}</div>`);
  }).join('');
  const rank = st.ranking.slice(0, 5).map((r, i) => `<div class="ev-row${r.p === me ? ' me' : ''}"><span>${medal[i] || `${i + 1}.`} ${escapeHtml(r.n)}${r.p === me ? '（你）' : ''}</span><b>${r.u.toLocaleString()} 份</b></div>`).join('');
  return `<p><span class="tag">🛠️ 修復中</span> ${zoneTag(e.lat, e.lon)}・距避難所 ${rv.distanceTo(e).toLocaleString()} 公尺・經過速度：載具 <b>×${ROAD_EVENT.damageSpeed}</b>、步行 <b>×${ROAD_EVENT.damageWalk}</b></p>
    <p>${escapeHtml(T.desc)}</p>
    <div class="bar"><div class="bar-fill" style="width:${Math.round(st.pct * 1000) / 10}%"></div><span>修復進度 ${Math.floor(st.pct * 100)}%・參與 ${st.ranking.length} 人</span></div>
    <div class="ev-grid" style="margin-top:8px">${mats}</div>
    <div class="ev-grid" style="margin-top:8px">${card('🎁 每次捐獻', '依捐獻份量得到 💰 金錢')}${card('🏁 完成獎勵', `所有捐獻者各得 💰${ROAD_REPAIR.done.coins.toLocaleString()}`)}${card('🙋 你已捐', `<b>${st.mine.toLocaleString()}</b> 份`)}</div>
    ${rank ? `<div class="ev-sec">本段捐獻排行</div>${rank}` : ''}`;
}

export function openRev(panel, id) {
  const { game: g, ui } = panel;
  const e = g.roadEvents?.get(id);
  if (!e) return;
  const T = ROAD_EVENT_TYPES[e.type];
  const body = () => {
    const cur = g.roadEvents.get(id);
    if (!cur) return '<p class="muted">這個道路事件已經結束了。</p>';
    return cur.type === 'damage' ? repairBody(g, cur) : clearBody(g, cur);
  };
  ui.modal.open({
    title: `${T.icon} ${T.name}`,
    body: body(),
    live: body,
    wide: true,
    onAction: (action, data, m) => {
      if (action === 'revGive') {
        g.roadEvents.donate(e.id, data.k, Number(data.n)).then((r) => {
          ui.result(r);
          m.update(body());
        });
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
}
