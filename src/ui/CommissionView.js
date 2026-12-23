import {
  CM, CM_FACTIONS, CM_FACTION_KEYS, CM_TYPES, CM_STAR, CM_REP, GOAL,
} from '../config/commissions.js';
import { SUPPLIES } from '../config/supplies.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration, haversine, fmtQty } from '../utils/math.js';
import { GoalSystem } from '../systems/GoalSystem.js';
import { btn, progressBar, icoOf, helpQ, helpRow } from './components.js';
import { openTeamPicker } from './TeamPicker.js';
import { badge } from './itemIcons.js';

const stars = (n) => `<span class="stars">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span>`;
const left = (ms) => formatDuration(Math.max(0, ms));

/** 聲望條 */
function repHtml(g) {
  const cm = g.commissions;
  return `<div class="rep-row">${CM_FACTION_KEYS.map((fac) => {
    const F = CM_FACTIONS[fac];
    const lv = cm.repLevel(fac);
    const r = cm.repOf(fac);
    const next = cm.repNext(fac);
    const prev = CM_REP.need[lv - 1] || 0;
    const ratio = next == null ? 1 : (r - prev) / (next - prev);
    const tip = next == null ? '聲望已滿・每週 1 個特別委託' : `${r}/${next}${lv + 1 === CM_REP.star3 ? ` → Lv${CM_REP.star3} 開放 ★3 委託` : lv + 1 === CM_REP.special ? ` → Lv${CM_REP.special} 每週特別委託` : ''}`;
    return `<div class="rep"><b>${badge('cmf', fac, 20, F.icon)} ${F.name}</b> <small>聲望 Lv${lv}${cm.repMul(fac) > 1 ? `・酬勞 ×${cm.repMul(fac)}` : ''}</small>${progressBar(ratio)}<small>${tip}</small></div>`;
  }).join('')}</div>`;
}

/** 一張委託卡片 */
function cardHtml(g, c, now) {
  const cm = g.commissions;
  const F = CM_FACTIONS[c.fac];
  const T = CM_TYPES[c.type];
  const team = cm.myTeam(c);
  const p = cm.progress(c);
  let status = '';
  let act = '';
  if (c.state === 'open') {
    status = c.special ? '<span class="tag tag-amber">✨ 特別委託</span>' : '';
    act = c.type === 'collect'
      ? btn('📦 交付', 'cmDeliver', { id: c.id }, { cls: 'btn-xs btn-primary' })
      : btn(cm.activeCount() >= cm.maxActive() ? `接受（同時最多 ${cm.maxActive()} 個）` : '接受', 'cmAccept', { id: c.id }, { cls: 'btn-xs btn-primary', disabled: cm.activeCount() >= cm.maxActive() });
    if (!c.special) act += ` ${btn('🔄 換一個', 'cmReroll', { id: c.id }, { cls: 'btn-xs btn-ghost', disabled: cm.st.rerolls >= cm.maxRerolls() })}`;
  } else if (c.state === 'active') {
    status = `<span class="tag tag-blue">進行中・剩 ${left(c.expAt - now)}</span>`;
    if (c.type === 'scout' || c.type === 'hunt') status += ` <small class="muted">進度 ${p.cur}/${p.max}</small>`;
    if (team) {
      const arrive = team.startAt + (team.travelMs || 0);
      status += ` <small class="muted">${now < arrive ? `隊伍抵達還要 ${left(arrive - now)}` : '隊伍返程中'}</small>`;
    }
    if (c.type === 'deliver' || c.type === 'clear') {
      act = `${team ? '' : btn('🚩 派隊前往', 'cmGo', { id: c.id }, { cls: 'btn-xs btn-primary' })} ${btn('📍 在地圖上查看', 'cmMap', { id: c.id }, { cls: 'btn-xs' })}`;
    }
  } else if (c.state === 'done') {
    status = '<span class="tag tag-green">✓ 已完成</span>';
    act = btn('🎁 領取酬勞', 'cmClaim', { id: c.id }, { cls: 'btn-xs btn-primary' });
  }
  return `<div class="cm-card ${c.state === 'active' ? 'on' : ''} ${c.state === 'done' ? 'ready' : ''}">
    <div class="t"><b>${badge('cmt', c.type, 20, T.icon)} ${T.name}</b>${stars(c.star)}</div>
    <div class="who">${badge('cmf', c.fac, 16, F.icon)} ${F.name}${c.state === 'open' ? '・今天 24:00 前接受' : ''}</div>
    <div>${escapeHtml(cm.text(c))}</div>
    ${status ? `<div>${status}</div>` : ''}
    <div class="rw">🎁 ${escapeHtml(cm.rewardText(c))}</div>
    ${act ? `<div class="btn-row">${act}</div>` : ''}
  </div>`;
}

/** 任務頁：NPC 委託 */
export function commissionsHtml(g, now = Date.now()) {
  const cm = g.commissions;
  if (!cm || !g.shelter.hasShelter()) return '';
  cm.ensure(now);
  const list = cm.list();
  const order = { done: 0, active: 1, open: 2 };
  const cards = [...list].sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3)).map((c) => cardHtml(g, c, now)).join('');
  return `<h3 class="cm-head">📻 NPC 委託 <small class="muted">進行中 ${cm.activeCount()}/${cm.maxActive()}・每天 00:00 刷新</small></h3>
    ${repHtml(g)}
    <div class="cm-grid">${cards || '<p class="muted">今天的委託都完成了，明天 00:00 會有新的委託。</p>'}</div>
    <p class="muted cm-note">今天還能換 ${Math.max(0, cm.maxRerolls() - (cm.st.rerolls || 0))} 次${helpQ(`每天 ${cm.dailyCount()} 個委託・同時進行 ${cm.maxActive()} 個・每天可免費換 ${cm.maxRerolls()} 次・接受後 24 小時內完成・完成委託也會為全服目標加 💠 點數`, 'cm-rule')}</p>`;
}

/** 任務頁：全服共同目標 */
export function goalHtml(g, now = Date.now()) {
  const gl = g.goal;
  if (!gl) return '';
  const s = gl.status(now);
  const top = GOAL.stages[GOAL.stages.length - 1].pts;
  const stages = GOAL.stages.map((x, i) => `<div class="gl-st ${s.pts >= x.pts ? 'ok' : ''}"><b>${'①②③'[i]} ${x.pts.toLocaleString()}${s.pts >= x.pts ? ' ✓' : ''}</b>下週${x.text}</div>`).join('');
  const active = gl.activeStages(now);
  const last = gl.last(now);
  const reward = gl.rewardReady(now)
    ? `<div class="gl-me"><span>🎁 上週貢獻 💠${last.mine}${last.rank ? `（第 ${last.rank} 名）` : ''}，可以領取貢獻獎勵</span>${btn('🎁 領取', 'goalClaim', {}, { cls: 'btn-xs btn-primary' })}</div>` : '';
  return `<h3>🌐 全服共同目標</h3>
    <div class="gl-card"><div class="gl-top"><b>${GOAL.icon} ${GOAL.name}${helpQ('大家捐材料、完成委託累積 💠 點數。達到的階段在<b>下週全服生效</b>。', 'gl-desc')}</b><small class="muted">本週剩 ${left(s.endAt - now)}・下週一 00:00 結算</small></div>
    ${progressBar(s.pts / top, 'gl', `💠 ${s.pts.toLocaleString()} / ${top.toLocaleString()}（參與 ${s.players} 人）`)}
    <div class="gl-stages">${stages}</div>
    <div class="gl-me"><span>你的貢獻 💠 <b>${s.mine.toLocaleString()}</b>${s.rank ? `（第 ${s.rank} 名）` : ''}${s.mine >= GOAL.minReward ? '・已達 200 點：下週可領 🎁 貢獻獎勵' : `・達 ${GOAL.minReward} 點下週可領 🎁 貢獻獎勵`}</span>
      <span>${gl.dayLeft(now) > 0 ? btn('🎁 捐材料', 'goalDonate', {}, { cls: 'btn-xs btn-primary' }) : btn('🎁 捐材料', 'goalDonate', {}, { cls: 'btn-xs', disabled: true, title: '今天的捐獻已達上限，明天再來' })} ${btn('🏆 貢獻排行', 'goalRank', {}, { cls: 'btn-xs' })}</span></div>
    ${reward}
    <p class="muted gl-active">本週生效中：${active.length ? active.map((x, i) => `${'①②③'[i]} ${x.text}`).join('、') : '沒有（上週未達到第 ① 階段）'}</p></div>`;
}

/** 捐材料視窗 */
export function openDonate(ui) {
  const g = ui.game;
  const body = () => {
    const rows = g.goal.donatable().map((x) => `<div class="dn-row"><span>${icoOf(x.key)} ${SUPPLIES[x.key].name}（${x.tier} 階）・倉庫 ${fmtQty(x.have)}</span><small>每個 💠${x.value}</small><input type="number" min="0" max="${x.have}" step="1" value="0" data-key="${x.key}"></div>`).join('');
    return `<p>捐出的零件、布料依黑市交換的價值換算成 💠 點數（不會退還）。每天最多捐 ${GOAL.dailyCap} 點，今天還能捐 <b>💠${g.goal.dayLeft()}</b>。</p>
      <div class="dn-list">${rows || '<p class="muted">倉庫裡沒有可以捐的零件或布料。</p>'}</div>
      <p>合計 <b class="dn-total">💠 0</b></p>
      <div class="btn-row">${btn('🎁 捐出', 'goalGive', {}, { cls: 'btn-primary' })}${btn('取消', 'close')}</div>`;
  };
  const read = (m) => Object.fromEntries([...m.body.querySelectorAll('input[data-key]')].map((el) => [el.dataset.key, Math.max(0, Math.floor(Number(el.value) || 0))]).filter(([, v]) => v > 0));
  const m = ui.modal.open({
    title: `🎁 捐材料給${GOAL.name}`,
    body: body(),
    onAction: (action, _d, md) => {
      if (action !== 'goalGive') return;
      const r = ui.result(g.goal.donate(read(md)));
      if (r.ok) { md.close(); ui.refresh(true); }
    },
  });
  m.body.addEventListener('input', () => {
    const t = m.body.querySelector('.dn-total');
    if (t) t.textContent = `💠 ${GoalSystem.pointsOf(read(m))}`;
  });
}

/** 貢獻排行視窗 */
export function openGoalRank(ui) {
  const g = ui.game;
  const s = g.goal.status();
  const rank = g.goal.ranking(g.goal.record(s.week));
  const me = g.goal.me();
  const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;
  const rows = rank.map((x, i) => `<div class="mk-row ${x.p === me ? 'me' : ''}"><span>${medal(i)} ${escapeHtml(x.name)}${x.p === me ? '（你）' : ''}</span><b>💠 ${x.pts.toLocaleString()}</b></div>`).join('');
  ui.modal.open({
    title: '🏆 本週貢獻排行',
    body: `${rows || '<p class="muted">本週還沒有人貢獻。</p>'}
      ${helpRow(`貢獻 ${GOAL.minReward} 點以上的玩家，下週可領「貢獻獎勵」（約 1 個每日物資箱的量）。前 ${GOAL.top} 名另外 +💰${GOAL.topCoins.toLocaleString()}。`, '貢獻獎勵')}`,
  });
}

/** 派隊前往運送、清剿的地點 */
export function openCmGo(ui, id, onDone) {
  const g = ui.game;
  const c = g.commissions.get(id);
  if (!c?.target) return;
  const ok = g.commissions.canGo(c);
  if (!ok.ok) { ui.result(ok); return; }
  const T = CM_TYPES[c.type];
  const sh = g.shelter.primary();
  openTeamPicker(ui, {
    title: `${T.icon} 委託：${T.name}`,
    intro: c.type === 'deliver' ? `<p class="muted">出發時帶上貨物（${escapeHtml(g.commissions.text(c))}）</p>${helpRow('抵達就完成；沒送達會把貨物帶回。')}` : `<p class="muted">建議隊伍總戰力 ${Math.round(CM_STAR[c.star].power / 10000)} 萬以上</p>${helpRow('抵達後和屍群交戰。打輸可以在期限內再派隊。')}`,
    vehicles: true,
    distanceM: sh ? haversine(sh.lat, sh.lon, c.target.lat, c.target.lon) : 0,
    trip: { poi: { id: `cm:${c.id}`, lat: c.target.lat, lon: c.target.lon, type: 'military', cm: true }, searchMin: 0 },
    routeOption: true,
    confirmLabel: '出發！',
    onConfirm: (ids, _dur, _auto, vids, opts) => {
      const r = ui.result(g.commissions.start(c.id, ids, { vehicleIds: vids, ...opts }));
      if (r.ok) onDone?.();
      return r;
    },
  });
}

/** 地圖圖示：進行中的運送、清剿委託 */
export function cmPins(g, now = Date.now()) {
  return (g.commissions?.list() || []).filter((c) => c.state === 'active' && c.target && (!c.expAt || now < c.expAt)).map((c) => {
    const T = CM_TYPES[c.type];
    return {
      kind: 'cm', id: c.id, lat: c.target.lat, lon: c.target.lon, icon: T.icon, color: '#4fc3f7',
      label: `委託・${T.name}${c.type === 'clear' ? `・建議 ${Math.round(CM_STAR[c.star].power / 10000)} 萬` : ''}・剩 ${Math.max(1, Math.ceil((c.expAt - now) / 3600000))} 時`,
    };
  });
}
