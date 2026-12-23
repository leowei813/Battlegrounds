import { helpRow } from './components.js';
import { WORLD_EVENTS, WORLD_EVENT_KEYS } from '../config/worldEvents.js';
import { WEEK_THEMES, WEEK_THEME_KEYS } from '../config/weekly.js';
import { formatDuration } from '../utils/math.js';
import { badge } from './itemIcons.js';

/** v15.18：今日天候的提示區塊（每日情報視窗共用） */
export function weatherBrief(w) {
  return `<div class="wx-brief wx-${w.id}"><span class="wx-ic">${badge('we', w.id, 36, w.icon, '')}</span><div><b>今日天候：${w.name}</b><small class="muted block">${w.short}</small></div></div>`;
}

/** 點狀態列天候標籤：今天的效果＋全部天候一覽 */
export function openWeather(ui) {
  const w = ui.game.worldEvent.today();
  const list = WORLD_EVENT_KEYS.filter((k) => WORLD_EVENTS[k].weight > 0).map((k) => {
    const e = WORLD_EVENTS[k];
    return `<div class="wx-row ${k === w.id ? 'on' : ''}"><span>${badge('we', k, 20, e.icon)} <b>${e.name}</b></span><small class="muted">${e.short}</small></div>`;
  }).join('');
  ui.modal.open({
    title: `${w.icon} 今日天候：${w.name}`,
    body: `<p>今天（00:00～24:00）全服都是 <b>${w.name}</b>：</p>
      <ul>${w.lines.map((x) => `<li>${x}</li>`).join('')}</ul>
      <p class="muted">每天 00:00 更換，所有玩家相同。地下城不受影響。</p>
      <div class="label">全部天候</div><div class="wx-list">${list}</div>
      <div class="btn-row end"><button class="btn btn-primary" data-action="close">知道了</button></div>`,
  });
}

/** v17.6：本週主題的剩餘時間與日期 */
export function weekSpan(t, now = Date.now()) {
  const md = (x) => { const d = new Date(x + 8 * 3600000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const ms = Math.max(0, t.end - now);
  const d = Math.floor(ms / 86400000);
  const left = d >= 1 ? `${d} 天 ${Math.floor((ms % 86400000) / 3600000)} 小時` : formatDuration(ms);
  return { range: `${md(t.start)}（一）～${md(t.end - 1)}（日）`, left };
}

/** v17.6：本週主題橫幅（說明視窗、任務頁共用） */
export function weekHead(t, sub) {
  return `<div class="wk-head"><span class="ic">${badge('wk', t.id, 36, t.icon, '')}</span><div><b>本週主題：${t.name}</b><small class="muted block">${sub}</small></div></div>`;
}

/** v17.6：點狀態列本週主題標籤：本週效果＋全部主題一覽 */
export function openWeek(ui) {
  const g = ui.game;
  const t = g.weekly.theme();
  if (!t) return;
  const sp = weekSpan(t);
  const w = g.worldEvent.today();
  const list = WEEK_THEME_KEYS.map((k) => {
    const e = WEEK_THEMES[k];
    return `<div class="wk-row ${k === t.id ? 'on' : ''}"><span>${badge('wk', k, 20, e.icon)} <b>${e.name}</b></span><small class="muted">${e.short}</small></div>`;
  }).join('');
  ui.modal.open({
    title: `${t.icon} 本週主題：${t.name}`,
    body: `${weekHead(t, `${sp.range}・剩 ${sp.left}`)}
      <ul>${t.lines.map((x) => `<li>${x}</li>`).join('')}<li>本週目標包含「${g.weekly.goalName(t.goal)}」</li></ul>
      ${helpRow(`每週一 00:00 更換，所有玩家相同，效果和今天的天候（${w.icon} ${w.name}）疊加。地下城不受影響。`)}
      <div class="label">全部主題</div>${list}
      <div class="btn-row end"><button class="btn" data-action="goWeek">📅 查看本週目標</button><button class="btn btn-primary" data-action="close">知道了</button></div>`,
    onAction: (action, _d, m) => {
      if (action !== 'goWeek') return;
      m.close();
      ui.panels.quests.tab = 'week';
      ui.switchTab('quests');
    },
  });
}
