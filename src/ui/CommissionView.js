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

const stars = (n) => '★'.repeat(n);
const left = (ms) => formatDuration(Math.max(0, ms));
/** 聲望列放不下全名 */
const FACTION_SHORT = { med: '白十字', trade: '鐵輪', militia: '灰狼' };

/** 聲望：一行三個，底色為到下一級的進度 */
function repHtml(cm) {
  return `<div class="qx-rep">${CM_FACTION_KEYS.map((fac) => {
    const lv = cm.repLevel(fac);
    const next = cm.repNext(fac);
    const prev = CM_REP.need[lv - 1] || 0;
    const ratio = next == null ? 1 : (cm.repOf(fac) - prev) / (next - prev);
    return `<div style="--p:${Math.round(ratio * 100)}%">${badge('cmf', fac, 18, CM_FACTIONS[fac].icon)}<span>${FACTION_SHORT[fac] || CM_FACTIONS[fac].name}</span><em>Lv${lv}</em></div>`;
  }).join('')}</div>`;
}

function repHelp(cm) {
  return CM_FACTION_KEYS.map((fac) => {
    const next = cm.repNext(fac);
    const mul = cm.repMul(fac);
    return `<b>${CM_FACTIONS[fac].name}</b>：聲望 ${cm.repOf(fac)}${next == null ? '（已滿）' : `/${next}`}${mul > 1 ? `・酬勞 ×${mul}` : ''}`;
  }).join('<br>');
}

/** 選取的委託：內容、狀態與操作 */
function detailHtml(cm, c, now) {
  const team = cm.myTeam(c);
  const full = cm.activeCount() >= cm.maxActive();
  let status = '';
  let act = '';
  if (c.state === 'open') {
    const rerolls = Math.max(0, cm.maxRerolls() - (cm.st.rerolls || 0));
    status = c.type !== 'collect' && full ? `同時最多進行 ${cm.maxActive()} 個` : `${c.special ? '✨ 特別委託' : `今天 24:00 前${c.type === 'collect' ? '交付' : '接受'}`}`;
    if (!c.special) act = btn(`🔄 換一個（剩 ${rerolls}）`, 'cmReroll', { id: c.id }, { cls: 'btn-sm btn-ghost', disabled: !rerolls });
    act += c.type === 'collect'
      ? btn('📦 交付', 'cmDeliver', { id: c.id }, { cls: 'btn-sm btn-primary' })
      : btn('接受', 'cmAccept', { id: c.id }, { cls: 'btn-sm btn-primary', disabled: full });
  } else if (c.state === 'active') {
    const p = cm.progress(c);
    status = `剩 ${left(c.expAt - now)}`;
    if (c.type === 'scout' || c.type === 'hunt') status += `・進度 ${p.cur}/${p.max}`;
    if (team) {
      const arrive = team.startAt + (team.travelMs || 0);
      status += `・${now < arrive ? `隊伍 ${left(arrive - now)}後抵達` : '隊伍返程中'}`;
    }
    if (c.type === 'deliver' || c.type === 'clear') {
      act = `${btn('📍 地圖', 'cmMap', { id: c.id }, { cls: 'btn-sm btn-ghost' })}${team ? '' : btn('🚩 派隊前往', 'cmGo', { id: c.id }, { cls: 'btn-sm btn-primary' })}`;
    }
  } else if (c.state === 'done') {
    status = '✓ 已完成';
    act = btn('🎁 領取酬勞', 'cmClaim', { id: c.id }, { cls: 'btn-sm btn-primary' });
  }
  return `<div class="qx-d"><b>${badge('cmf', c.fac, 18, CM_FACTIONS[c.fac].icon)} ${CM_FACTIONS[c.fac].name}・${CM_TYPES[c.type].name}</b>
    <span>${escapeHtml(cm.text(c))}</span><span class="qx-rw">🎁 ${escapeHtml(cm.rewardText(c))}</span>
    <div class="qx-f"><small class="muted">${status}</small>${act}</div></div>`;
}

/** 任務頁：NPC 委託（小方塊＋點選後在下方顯示內容與操作） */
export function commissionsHtml(g, sel = null, now = Date.now()) {
  const cm = g.commissions;
  if (!cm || !g.shelter.hasShelter()) return '';
  cm.ensure(now);
  const order = { done: 0, active: 1, open: 2 };
  const list = [...cm.list()].sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3));
  const cur = list.find((c) => c.id === sel) || list[0];
  const mk = { done: '<i class="qx-mk gold">領</i>', active: '<i class="qx-mk">進行</i>' };
  const tiles = list.map((c) => `<button class="${c === cur ? 'sel' : ''}" data-action="cmSel" data-id="${c.id}" aria-pressed="${c === cur}">${badge('cmt', c.type, 28, CM_TYPES[c.type].icon)}<b>${CM_TYPES[c.type].name}</b><small>${c.special ? '✨' : ''}${stars(c.star)}</small>${mk[c.state] || ''}</button>`).join('');
  return `<section class="qx-s" data-s="cm"><h3>📻 NPC 委託 <small class="muted">進行中 ${cm.activeCount()}/${cm.maxActive()}</small>${helpQ(`每天 00:00 刷新 ${cm.dailyCount()} 個委託，同時進行 ${cm.maxActive()} 個，每天可免費換 ${cm.maxRerolls()} 次；接受後 24 小時內完成。完成委託也會為全服目標加 💠 點數。<br>聲望 Lv${CM_REP.star3} 開放 ★3 委託，Lv${CM_REP.special} 每週多 1 個特別委託。<br>${repHelp(cm)}`, 'cm-rule')}</h3>
    ${repHtml(cm)}
    ${cur ? `<div class="qx-t qx-cm">${tiles}</div>${detailHtml(cm, cur, now)}` : '<p class="muted">今天的委託都完成了，明天 00:00 會有新的委託。</p>'}</section>`;
}

/** 任務頁：全服共同目標 */
export function goalHtml(g, now = Date.now()) {
  const gl = g.goal;
  if (!gl) return '';
  const s = gl.status(now);
  const top = GOAL.stages[GOAL.stages.length - 1].pts;
  const active = gl.activeStages(now);
  const last = gl.last(now);
  const can = gl.dayLeft(now) > 0;
  const stages = GOAL.stages.map((x, i) => `<span class="${s.pts >= x.pts ? 'ok' : ''}"><b>${'①②③'[i]} ${x.pts.toLocaleString()}${s.pts >= x.pts ? ' ✓' : ''}</b>${x.text}</span>`).join('');
  return `<section class="qx-s qx-goal" data-s="week"><h3>🌐 全服目標 <small class="muted">${GOAL.name}・剩 ${left(s.endAt - now)}</small>${helpQ(`大家捐材料、完成委託累積 💠 點數，達到的階段在<b>下週全服生效</b>（下週一 00:00 結算）。<br>貢獻達 ${GOAL.minReward} 點，下週可領貢獻獎勵。<br>本週生效中：${active.length ? active.map((x) => x.text).join('、') : '沒有（上週未達到第 ① 階段）'}`, 'gl-desc')}</h3>
    ${progressBar(s.pts / top, 'gl', `💠 ${s.pts.toLocaleString()} / ${top.toLocaleString()}（${s.players} 人）`)}
    <div class="qx-st">${stages}</div>
    ${gl.rewardReady(now) ? `<div class="qx-f"><small>🎁 上週貢獻 💠${last.mine}${last.rank ? `（第 ${last.rank} 名）` : ''}</small>${btn('領取獎勵', 'goalClaim', {}, { cls: 'btn-sm btn-primary' })}</div>` : ''}
    <div class="qx-f"><small>我的貢獻 💠 <b>${s.mine.toLocaleString()}</b>${s.mine >= GOAL.minReward ? ' ✓' : `/${GOAL.minReward}`}${s.rank ? `（第 ${s.rank} 名）` : ''}</small>${btn('🏆 排行', 'goalRank', {}, { cls: 'btn-sm btn-ghost' })}${btn(can ? '捐材料' : '今天已捐滿', 'goalDonate', {}, { cls: `btn-sm ${can ? 'btn-primary' : ''}`, disabled: !can, title: can ? '' : '今天的捐獻已達上限，明天再來' })}</div></section>`;
}

/** 捐材料視窗：點選要捐的材料（會記住），數量自動分配 */
export function openDonate(ui) {
  const g = ui.game;
  // 開啟時把選好的排在前面，之後點選不重新排序
  const order = g.goal.donatable().sort((a, b) => g.goal.givePicked(b.key) - g.goal.givePicked(a.key) || b.have * b.value - a.have * a.value || a.key.localeCompare(b.key)).map((x) => x.key);
  const pos = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const body = () => {
    const left = g.goal.dayLeft();
    const list = g.goal.donatable().sort((a, b) => pos(a.key) - pos(b.key));
    const all = g.goal.donatePlan(1);
    const half = g.goal.donatePlan(0.5);
    const any = list.some((x) => g.goal.givePicked(x.key));
    const mats = list.map((x) => {
      const n = all.mats[x.key] || 0;
      const off = !g.goal.givePicked(x.key);
      return `<button class="${off ? 'off' : ''}" data-action="goalEx" data-k="${x.key}" aria-pressed="${!off}" title="倉庫 ${fmtQty(x.have)}・每個 💠${x.value}"><i>${icoOf(x.key)}</i><span>${SUPPLIES[x.key].name}</span><b>${off ? '' : `<em>${fmtQty(n)}</em>/`}${fmtQty(x.have)}</b></button>`;
    }).join('');
    return `<div class="gd-top">今天還能捐 <b>💠${left}</b>${helpQ(`捐出的零件、布料依黑市交換的價值換算成 💠 點數（不會退還），每天最多捐 ${GOAL.dailyCap} 點。<br>數量會自動分配，先用庫存最多的材料，最多先捐一半，不夠才捐另一半。<br>點材料選擇要不要捐，下次開啟會記住。金色數字是這次要捐的數量，後面是庫存。`, 'goal-give')}${list.length ? btn(any ? '全不選' : '全選', 'goalAll', { on: any ? '' : 1 }, { cls: 'btn-sm btn-ghost' }) : ''}</div>
      ${mats ? `<div class="gd-mats">${mats}</div>` : '<p class="muted">倉庫裡沒有可以捐的零件或布料。</p>'}
      <div class="rr-go">${btn('捐一半', 'goalGive', { f: 0.5 }, { disabled: !half.pts })}${btn(`🎁 ${all.pts >= left ? '一鍵捐滿' : '全部捐出'} 💠${all.pts}`, 'goalGive', { f: 1 }, { cls: 'btn-primary', disabled: !all.pts })}</div>`;
  };
  ui.modal.open({
    title: `🎁 捐材料給${GOAL.name}`,
    body: body(),
    live: body,
    onAction: (action, d, md) => {
      if (action === 'goalEx') { g.goal.toggleGive(d.k); g.changed?.(); md.update(body()); return; }
      if (action === 'goalAll') { g.goal.giveAll(!!d.on); g.changed?.(); md.update(body()); return; }
      if (action !== 'goalGive') return;
      const r = ui.result(g.goal.donate(g.goal.donatePlan(Number(d.f) || 1).mats));
      if (r.ok) { if (g.goal.dayLeft() > 0) md.update(body()); else md.close(); ui.refresh(true); }
    },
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
