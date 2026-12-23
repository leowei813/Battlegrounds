import { ACHIEVEMENTS, MAIN_QUESTS } from '../../config/quests.js';
import { btn, progressBar, helpQ } from '../components.js';
import { formatNumber } from '../../utils/math.js';
import { escapeHtml } from '../../utils/dom.js';
import { WEEK_GOALS, WEEK_REWARD } from '../../config/weekly.js';
import { weekHead, weekSpan } from '../WeatherDialog.js';
import {
  commissionsHtml, goalHtml, openDonate, openGoalRank, openCmGo,
} from '../CommissionView.js';
import { badge } from '../itemIcons.js';

/**
 * 任務分頁：主線、每日、成就。
 */
export class QuestPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
  }

  /** v15.12：精簡卡片：第 1 行名稱、說明、按鈕；第 2 行進度條與完整獎勵 */
  questCard(def, prog, claimable, claimAction, data, claimed = false) {
    const q = this.game.quests;
    return `<div class="quest q2 ${claimed ? 'claimed' : claimable ? 'ready' : ''}">
      <div class="q2-top"><b>${def.name}</b><small class="muted q2-desc">${def.desc}</small>${claimed ? '<span class="tag">已領取</span>' : btn(claimable ? '領取' : '進行中', claimAction, data, { cls: 'btn-xs btn-primary', disabled: !claimable })}</div>
      <div class="q2-bot">${progressBar(prog.cur / prog.max, 'q2-bar', `${formatNumber(Math.min(prog.cur, prog.max))}/${formatNumber(prog.max)}`)}<small class="reward q2-rw">🎁 ${q.rewardText(def.reward)}</small></div>
    </div>`;
  }

  /** v17.6：本週目標（主題橫幅、5 個目標、每週物資箱） */
  weekHtml() {
    const g = this.game;
    const wk = g.weekly;
    if (!wk) return '';
    wk.ensure();
    const t = wk.theme();
    const sp = t ? weekSpan(t) : null;
    const ids = wk.goals();
    const rows = ids.map((id) => {
      const d = WEEK_GOALS[id];
      const p = wk.progress(id);
      const done = p.cur >= p.max;
      const claimed = wk.claimed(id);
      const act = claimed ? '<span class="tag">已領取</span>' : btn(done ? '領取' : '進行中', 'claimWeek', { id }, { cls: `btn-xs ${done ? 'btn-primary' : ''}`, disabled: !done });
      return `<div class="wk-goal ${claimed ? 'done' : ''}"><span class="gi">${badge('go', id, 24, d.icon, '')}</span><span><b>${d.name} ${d.value.toLocaleString()} ${d.unit}</b>${t?.goal === id ? ' <span class="tag tag-red">主題</span>' : ''}<small class="block">🎁 ${wk.rewardText(id)}</small></span>${progressBar(p.cur / p.max, 'q2-bar', `${Math.floor(Math.min(p.cur, p.max)).toLocaleString()}/${p.max.toLocaleString()}`)}${act}</div>`;
    }).join('');
    const n = ids.filter((id) => wk.claimed(id)).length;
    const chest = `<div class="wk-chest"><div><b>🎁 每週物資箱</b> <small class="muted">${n}/${ids.length}</small>${helpQ(`完成並領取全部 ${ids.length} 個本週目標可開啟・約 ${WEEK_REWARD.chest.mul} 個每日物資箱的量，保底 1 件精良以上裝備`)}</div>
      ${wk.st.chest ? '<span class="tag">本週已開啟</span>' : btn('開啟', 'openWeekChest', {}, { cls: 'btn-xs btn-primary', disabled: !wk.chestReady() })}</div>`;
    return `<h3>📅 本週目標 <small class="muted">${sp ? `剩 ${sp.left}・` : ''}每週一 00:00 重置</small></h3>
      ${t ? weekHead(t, `${t.short}・與每日天候效果疊加`) : ''}
      <div class="card">${rows}</div>${chest}`;
  }

  render() {
    const g = this.game;
    const q = g.quests;
    const main = q.currentMain();
    const mainHtml = main
      ? this.questCard(main, q.progress(main.cond), q.isDone(main.cond), 'claimMain', {})
      : '<p class="muted">🎉 你已完成所有主線任務！</p>';
    // 每日任務：已完成未領取 → 進行中 → 已領取（同一類維持原本順序）
    const dailies = q.dailyDefs().map((d) => ({ d, done: q.isDone(d.def.cond, d.baseline) }))
      .map((x, i) => ({ ...x, i, rank: x.d.claimed ? 2 : x.done ? 0 : 1 }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map(({ d, done }) => this.questCard(d.def, q.progress(d.def.cond, d.baseline), done, 'claimDaily', { id: d.id }, d.claimed)).join('');
    // 成就：可領取的排最前面，已領取的收合到最下方（點擊展開）
    const card = (a) => this.questCard(a, q.progress(a.cond), q.isDone(a.cond), 'claimAch', { id: a.id }, !!g.state.quests.achievements[a.id]);
    const open = ACHIEVEMENTS.filter((a) => !g.state.quests.achievements[a.id])
      .sort((a, b) => Number(q.isDone(b.cond)) - Number(q.isDone(a.cond)));
    const done = ACHIEVEMENTS.filter((a) => g.state.quests.achievements[a.id]);
    const ach = `${open.map(card).join('') || '<p class="muted">所有成就都已達成！</p>'}`;
    const doneHtml = done.length ? `<div class="btn-row">${btn(`${this.showDone ? '▲ 收合' : '▼ 展開'}已達成的成就（${done.length}）`, 'toggleDoneAch', {}, { cls: 'btn-sm btn-ghost' })}</div>
      ${this.showDone ? `<div class="grid q2-grid">${done.map(card).join('')}</div>` : ''}` : '';
    const doneAch = Object.keys(g.state.quests.achievements).length;
    const claimedN = q.dailyDefs().filter((d) => d.claimed).length;
    const opened = g.state.quests.chestDate === g.state.quests.dailyDate;
    const chest = `<div class="card row-between chest-card q2-chest ${q.chestReady() ? 'ready' : ''}"><div><b>🎁 每日物資箱</b> <small class="muted">領完全部每日任務（${claimedN}/${q.dailyDefs().length}）可開啟</small></div>
      ${opened ? '<span class="tag">今天已開啟</span>' : btn('開啟', 'openChest', {}, { cls: 'btn-xs btn-primary', disabled: !q.chestReady() })}</div>`;
    return `<div class="panel-inner">
      <h2>📜 任務</h2>
      <h3>主線 <small>${Math.min(g.state.quests.mainIndex + 1, MAIN_QUESTS.length)}/${MAIN_QUESTS.length}</small></h3>${mainHtml}
      <h3>每日任務 <small class="muted">每天 00:00 重置</small></h3><div class="grid q2-grid">${dailies}</div>${chest}
      ${commissionsHtml(g)}
      ${goalHtml(g)}
      ${this.weekHtml()}
      <h3>成就 <small>${doneAch}/${ACHIEVEMENTS.length}</small></h3><div class="grid q2-grid">${ach}</div>${doneHtml}
    </div>`;
  }

  onAction(action, data) {
    const q = this.game.quests;
    if (action === 'claimMain') this.ui.result(q.claimMain());
    if (action === 'claimDaily') this.ui.result(q.claimDaily(data.id));
    if (action === 'claimAch') this.ui.result(q.claimAchievement(data.id));
    if (action === 'toggleDoneAch') {
      this.showDone = !this.showDone;
      this.ui.refresh(true);
    }
    const cm = this.game.commissions;
    if (action === 'cmAccept') this.ui.result(cm.accept(data.id));
    if (action === 'cmDeliver') this.ui.result(cm.deliver(data.id));
    if (action === 'cmReroll') this.ui.result(cm.reroll(data.id));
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
