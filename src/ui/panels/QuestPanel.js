import { ACHIEVEMENTS, MAIN_QUESTS } from '../../config/quests.js';
import { btn, helpQ } from '../components.js';
import { formatNumber } from '../../utils/math.js';
import { escapeHtml } from '../../utils/dom.js';
import { WEEK_GOALS, WEEK_REWARD } from '../../config/weekly.js';
import { weekSpan } from '../WeatherDialog.js';
import {
  commissionsHtml, goalHtml, openDonate, openGoalRank, openCmGo,
} from '../CommissionView.js';
import { badge } from '../itemIcons.js';

const TABS = [['day', '每日'], ['cm', '委託'], ['week', '本週'], ['ach', '成就']];

/**
 * 任務頁（樣式前綴 .qx-）：網頁版全部排在同一個畫面；手機版分為每日（含主線）、委託、本週（含全服目標）、成就四個分頁。
 */
export class QuestPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    this.tab = 'day'; // 手機版目前的分頁
    this.selCm = null;
    this.selAch = null;
  }

  /** 一項一行：底線為進度，可以領取時才出現按鈕 */
  row({
    title, reward = '', prog, claimed = false, action, data = {}, icon = '',
  }) {
    const ready = !claimed && prog.cur >= prog.max;
    const right = claimed ? '<span class="n">✓ 已領取</span>'
      : ready ? btn('領取', action, data, { cls: 'btn-sm btn-primary' })
        : `<span class="n">${formatNumber(Math.min(prog.cur, prog.max))}/${formatNumber(prog.max)}</span>`;
    return `<div class="qx-r ${claimed ? 'done' : ready ? 'ok' : ''}">${icon}<div><b>${title}</b>${reward ? `<span class="qx-rw">${reward}</span>` : ''}</div>${right}<i class="p" style="width:${Math.min(100, (prog.cur / prog.max) * 100)}%"></i></div>`;
  }

  /** 物資箱：領完全部任務後開啟 */
  chest({
    name, n, total, ready, opened, action, help = '',
  }) {
    return `<div class="qx-ch ${ready ? 'ok' : ''}"><b>🎁 ${name}</b><span class="d">${Array.from({ length: total }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>${help}<span class="r">${opened ? '<small class="muted">✓ 已開啟</small>' : ready ? btn('開啟', action, {}, { cls: 'btn-sm btn-primary' }) : `<small class="muted">${n}/${total}</small>`}</span></div>`;
  }

  dayHtml() {
    const g = this.game;
    const q = g.quests;
    const main = q.currentMain();
    const dailies = q.dailyDefs();
    // 已完成未領取 → 進行中 → 已領取（同一類維持原本順序）
    const rank = (d) => (d.claimed ? 2 : q.isDone(d.def.cond, d.baseline) ? 0 : 1);
    const rows = [...dailies].sort((a, b) => rank(a) - rank(b)).map((d) => this.row({
      title: d.def.desc, reward: q.rewardText(d.def.reward), prog: q.progress(d.def.cond, d.baseline), claimed: d.claimed, action: 'claimDaily', data: { id: d.id },
    })).join('');
    return `<div class="qx-c" data-s="day">
      <section class="qx-s"><h3>📜 主線 <small class="muted">${Math.min(g.state.quests.mainIndex + 1, MAIN_QUESTS.length)}/${MAIN_QUESTS.length}</small></h3>
        ${main ? this.row({ title: `${main.name}<small class="muted">${main.desc}</small>`, reward: q.rewardText(main.reward), prog: q.progress(main.cond), action: 'claimMain' }) : '<small class="muted">🎉 你已完成所有主線任務！</small>'}</section>
      <section class="qx-s"><h3>☀️ 每日任務 <small class="muted r">每天 00:00 重置</small></h3>${rows}
        ${this.chest({ name: '每日物資箱', n: dailies.filter((d) => d.claimed).length, total: dailies.length, ready: q.chestReady(), opened: g.state.quests.chestDate === g.state.quests.dailyDate, action: 'openChest' })}</section>
    </div>`;
  }

  /** v17.6：本週目標（主題、5 個目標、每週物資箱）；各項獎勵相同，只寫一次 */
  weekHtml() {
    const wk = this.game.weekly;
    if (!wk) return '';
    wk.ensure();
    const t = wk.theme();
    const ids = wk.goals();
    const plain = ids.find((id) => id !== t?.goal) || ids[0];
    const themed = t && ids.includes(t.goal) && plain !== t.goal;
    const rows = ids.map((id) => {
      const d = WEEK_GOALS[id];
      return this.row({
        title: `${d.name}${t?.goal === id ? '<span class="tag tag-red">主題</span>' : ''}`, prog: wk.progress(id), claimed: wk.claimed(id), action: 'claimWeek', data: { id }, icon: badge('go', id, 22, d.icon, ''),
      });
    }).join('');
    return `<section class="qx-s" data-s="week"><h3>📅 本週目標 <small class="muted">${t ? `剩 ${weekSpan(t).left}` : '每週一 00:00 重置'}</small></h3>
      ${t ? `<div class="qx-th">${badge('wk', t.id, 22, t.icon)}<b>${t.name}</b><small class="muted">${t.short}</small></div>` : ''}
      <span class="qx-rw">🎁 每項 ${wk.rewardText(plain)}${themed ? `（主題目標 💰 ${wk.rewardOf(t.goal).coins.toLocaleString()}）` : ''}</span>
      ${rows}
      ${this.chest({
    name: '每週物資箱', n: ids.filter((id) => wk.claimed(id)).length, total: ids.length, ready: wk.chestReady(), opened: wk.st.chest, action: 'openWeekChest', help: helpQ(`完成並領取全部 ${ids.length} 個本週目標可開啟，約 ${WEEK_REWARD.chest.mul} 個每日物資箱的量，保底 1 件精良以上裝備。`, 'qx-week'),
  })}</section>`;
  }

  /** 成就：可領取 → 進行中 → 已達成；點選後顯示條件與獎勵 */
  achHtml() {
    const g = this.game;
    const q = g.quests;
    const claimed = (a) => !!g.state.quests.achievements[a.id];
    const rank = new Map(ACHIEVEMENTS.map((a) => [a, claimed(a) ? 2 : q.isDone(a.cond) ? 0 : 1]));
    const list = [...ACHIEVEMENTS].sort((a, b) => rank.get(a) - rank.get(b));
    const cur = list.find((a) => a.id === this.selAch) || list[0];
    const num = (a) => { const p = q.progress(a.cond); return `${formatNumber(Math.min(p.cur, p.max))}/${formatNumber(p.max)}`; };
    const tiles = list.map((a) => {
      const p = q.progress(a.cond);
      const r = rank.get(a);
      return `<button class="${a === cur ? 'sel' : ''} ${r === 2 ? 'done' : ''}" data-action="achSel" data-id="${a.id}" aria-pressed="${a === cur}"><b>${a.name}</b><small>${r === 2 ? '✓' : num(a)}</small><span class="qx-bar"><i style="width:${r === 2 ? 100 : Math.min(100, (p.cur / p.max) * 100)}%"></i></span>${r === 0 ? '<i class="qx-mk gold">領</i>' : ''}</button>`;
    }).join('');
    const r = rank.get(cur);
    return `<section class="qx-s qx-ach" data-s="ach"><h3>🏅 成就 <small class="muted">${ACHIEVEMENTS.filter(claimed).length}/${ACHIEVEMENTS.length}</small></h3>
      <div class="qx-t">${tiles}</div>
      <div class="qx-ad"><b>${cur.name}</b><span>${cur.desc}</span><span class="qx-rw">🎁 ${q.rewardText(cur.reward)}</span>${r === 0 ? btn('領取', 'claimAch', { id: cur.id }, { cls: 'btn-sm btn-primary' }) : `<span class="muted">${r === 2 ? '✓ 已領取' : num(cur)}</span>`}</div></section>`;
  }

  render() {
    const g = this.game;
    const q = g.quests;
    const wk = g.weekly?.claimableCount?.() || 0;
    const ach = ACHIEVEMENTS.filter((a) => !g.state.quests.achievements[a.id] && q.isDone(a.cond)).length;
    const n = {
      day: q.claimableCount() - wk - ach, cm: g.commissions?.claimableCount?.() || 0, week: wk + (g.goal?.rewardReady?.() ? 1 : 0), ach,
    };
    const all = q.bulkCount();
    const claimBtn = (label) => btn(label, 'claimAll', {}, { cls: `btn-sm qx-all ${all ? 'btn-primary' : ''}`, disabled: !all });
    return `<div class="qx" data-t="${this.tab}">
      <div class="qx-top"><b>📜 任務</b>${claimBtn(`🎁 全部領取${all ? `（${all}）` : ''}`)}</div>
      <div class="qx-tabs">${TABS.map(([k, name]) => `<button class="${this.tab === k ? 'sel' : ''}" data-action="qTab" data-t="${k}" aria-pressed="${this.tab === k}">${name}${n[k] ? `<u>${n[k]}</u>` : ''}</button>`).join('')}${claimBtn(`全領${all ? ` ${all}` : ''}`)}</div>
      <div class="qx-g">${this.dayHtml()}<div class="qx-c qx-m">${commissionsHtml(g, this.selCm)}${goalHtml(g)}</div>${this.weekHtml()}</div>
      ${this.achHtml()}
    </div>`;
  }

  onAction(action, data) {
    const q = this.game.quests;
    if (action === 'claimMain') this.ui.result(q.claimMain());
    if (action === 'claimDaily') this.ui.result(q.claimDaily(data.id));
    if (action === 'claimAch') {
      this.ui.result(q.claimAchievement(data.id));
      this.selAch = null; // 接著顯示下一個可領取的
    }
    if (action === 'claimAll') {
      this.ui.result(q.claimAll());
      this.selAch = null;
    }
    if (action === 'qTab') {
      this.tab = data.t;
      this.ui.panelEl.scrollTop = 0;
    }
    if (action === 'cmSel') this.selCm = data.id;
    if (action === 'achSel') this.selAch = data.id;
    const cm = this.game.commissions;
    if (action === 'cmAccept') this.ui.result(cm.accept(data.id));
    if (action === 'cmDeliver') this.ui.result(cm.deliver(data.id));
    if (action === 'cmReroll') {
      const old = new Set(cm.list().map((c) => c.id));
      this.ui.result(cm.reroll(data.id));
      this.selCm = cm.list().find((c) => !old.has(c.id))?.id || this.selCm; // 選取換到的新委託
    }
    if (action === 'cmClaim') this.ui.result(cm.claim(data.id));
    if (action === 'cmGo') openCmGo(this.ui, data.id, () => this.ui.refresh(true));
    if (action === 'cmMap') {
      const c = cm.get(data.id);
      if (c?.target) { this.ui.switchTab('map'); this.ui.panels.map.service.focus(c.target.lat, c.target.lon, 16); }
    }
    if (action === 'goalDonate') openDonate(this.ui);
    if (action === 'goalRank') openGoalRank(this.ui);
    if (action === 'goalClaim') this.ui.result(this.game.goal.claimReward());
    if (action.startsWith('cm') || action.startsWith('goal')) this.ui.refresh(true);
    if (action === 'claimWeek') this.ui.result(this.game.weekly.claim(data.id));
    if (action === 'openWeekChest') {
      const r = this.ui.result(this.game.weekly.openChest());
      if (r.ok) this.ui.modal.open({ title: '🎁 每週物資箱', body: `<ul class="event-list">${r.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('') || '<li>倉庫已滿，什麼都放不下</li>'}</ul>` });
    }
    if (action === 'openChest') {
      const r = this.ui.result(q.openChest());
      if (r.ok) this.ui.modal.open({ title: '🎁 每日物資箱', body: `<ul class="event-list">${r.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('') || '<li>倉庫已滿，什麼都放不下</li>'}</ul>` });
    }
  }
}
