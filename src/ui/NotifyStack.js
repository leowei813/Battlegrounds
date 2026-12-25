import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { rallyFlag, btn } from './components.js';
import { DungeonSystem } from '../systems/DungeonSystem.js';
import { weatherBrief } from './WeatherDialog.js';
import { CLASS_QUESTS } from '../config/traits.js';
import { DUNGEONS, DUNGEON_KEYS } from '../config/dungeons.js';
import { openDungeon } from './DungeonView.js';
import { badge } from './itemIcons.js';


/** 聊天預覽顯示時間 */
export const CHAT_POP_MS = 5000;
/** 集結邀請顯示時間 */
export const RALLY_POP_MS = 8000;
/** 太舊的聊天訊息（例如剛登入讀到的歷史訊息）不跳出預覽 */
const CHAT_FRESH_MS = 3 * 60000;

/**
 * 右下角提醒（v12.1）：新的聊天訊息與好友的集結邀請，在任何分頁都看得到；點一下打開聊天或集結視窗。
 * 集結（紫）在上、聊天（藍）在下。
 */
export class NotifyStack {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    this.el = document.createElement('div');
    this.el.className = 'notify-stack';
    document.body.appendChild(this.el);
    this.chatSeen = null;
    this.rallySeen = new Set();
    this.el.addEventListener('click', (e) => {
      const card = e.target.closest('.notify-card');
      if (!card) return;
      if (card.dataset.kind === 'chat') this.ui.chatView?.open();
      if (card.dataset.kind === 'rally') this.ui.panels.map.openRally(card.dataset.id);
      if (card.dataset.kind === 'dg' && DUNGEONS[card.dataset.id]) openDungeon(this.ui, card.dataset.id);
      card.remove();
    });
  }

  /** 每次重繪時檢查有沒有新的訊息或邀請 */
  tick(now = Date.now()) {
    const g = this.game;
    // 聊天：最新一則別人的未讀訊息
    const chat = g.chat;
    if (chat) {
      const seen = chat.st.seenId || 0;
      const fresh = chat.visible().filter((m) => !m.mine && m.id > seen);
      const last = fresh[fresh.length - 1];
      if (this.chatSeen == null) this.chatSeen = last?.id || 0;
      else if (last && last.id > this.chatSeen) {
        this.chatSeen = last.id;
        if (!this.ui.chatView?.isOpen && now - (last.at || now) < CHAT_FRESH_MS) {
          const more = fresh.length - 1;
          this.show('chat', '', `<span class="nc-ic">💬</span><div><b>${escapeHtml(last.name)}</b><p>${escapeHtml(String(last.text).slice(0, 60))}</p><small>全服聊天・點一下查看${more > 0 ? `（還有 ${more} 則未讀）` : ''}</small></div>`, CHAT_POP_MS);
        }
      }
    }
    this.dungeonRemind(now);
    this.advRemind();
    // 集結邀請：好友剛發起、自己還沒參加
    (g.rally?.invites(now) || []).forEach((d) => {
      if (this.rallySeen.has(d.id)) return;
      this.rallySeen.add(d.id);
      this.show('rally', d.id, `<span class="nc-ic">${rallyFlag(26)}</span><div><b>好友「${escapeHtml(d.ownerName)}」發起集結</b><p>目標：${escapeHtml(d.target.name)}</p><small>${formatDuration(Math.max(0, d.departAt - now))}後出發・隊伍 ${(d.teams || []).length}/${d.maxTeams}・點一下查看並參加</small></div>`, RALLY_POP_MS);
    });
  }

  /**
   * v15.18：每天第一次開遊戲（或遊戲開著跨過 00:00）跳出「今日情報」：一定有今日天候；
   * 地下城報名時間內、一個副本都還沒報名時，再加上地下城報名提醒。
   * 已經有其他視窗開著（更新內容、離線收益…）時，等它關掉再跳出。
   */
  dungeonRemind(now = Date.now()) {
    const g = this.game;
    const ui = this.ui;
    const dgs = g.dungeon;
    // v15.15.1：登入流程（離線收益、更新內容…）全部開完之後才檢查，否則提醒會被接著跳出的視窗蓋掉
    if (!this.ready || !dgs || !g.shelter?.hasShelter?.()) return;
    const day = DungeonSystem.dayKey(now);
    if (g.state.briefDay === day || ui.modal.current) return;
    g.state.briefDay = day;
    const w = g.worldEvent.today(now);
    const left = DUNGEON_KEYS.filter((dg) => { const r = dgs.record(dg, now); return !r || r.cancelled; });
    // 地下城：報名時間內、一個副本都還沒報名才提醒
    const remind = DungeonSystem.phase(now) === 'signup' && g.state.dgRemindDay !== day && left.length === DUNGEON_KEYS.length;
    if (remind) g.state.dgRemindDay = day;
    let dgHtml = '';
    if (remind) {
      const close = DungeonSystem.times(DungeonSystem.dayStart(now)).close;
      const rows = DUNGEON_KEYS.map((dg) => `<div class="row-between dg-remind-row"><span>🕳️ ${escapeHtml(DUNGEONS[dg].name)}</span>${btn('前往報名', 'dgGo', { d: dg }, { cls: 'btn-sm btn-primary' })}</div>`).join('');
      dgHtml = `<p>今天還沒有報名任何地下城副本，<b>${formatDuration(Math.max(0, close - now))}</b>後（17:40）截止。</p>
        <div class="dg-remind">${rows}</div>`;
    }
    const foot = remind
      ? `${btn('稍後再說', 'close', {}, { cls: 'btn-ghost' })}${btn('前往報名', 'dgGo', { d: left[0] }, { cls: 'btn-primary' })}`
      : btn('知道了', 'close', {}, { cls: 'btn-primary' });
    let went = false;
    const m = ui.modal.open({
      title: remind ? '🕳️ 今天還沒報名地下城' : '📰 今日情報',
      body: `${weatherBrief(w)}${dgHtml}<div class="btn-row end">${foot}</div>`,
      onAction: (action, data) => {
        if (action === 'dgGo' && DUNGEONS[data.d]) { went = true; openDungeon(ui, data.d); }
      },
      // 被其他自動跳出的視窗取代（不是玩家關掉或前往報名）：那個視窗關掉後再提醒一次
      onClose: () => queueMicrotask(() => {
        if (!went && ui.modal.current && ui.modal.current !== m && g.state.briefDay === day) {
          delete g.state.briefDay;
          if (remind) delete g.state.dgRemindDay;
        }
      }),
    });
  }

  /** v16：倖存者完成個人任務：跳出轉職二選一（每位只自動跳一次，之後在能力技能頁選） */
  advRemind() {
    const g = this.game;
    const ui = this.ui;
    if (!this.ready || ui.modal.current) return;
    const sv = g.state.survivors.find((x) => x.pqDone && !x.adv && !x.advPrompted && g.survivors.questDone(x));
    if (!sv) return;
    sv.advPrompted = true;
    const q = CLASS_QUESTS[sv.classId];
    const cards = q.adv.map((a, i) => `<div class="spec ${i === 0 ? 'pick' : ''}"><b style="font-size:16px">${badge('adv', a.id, 24, a.icon)} ${a.name}</b><small class="muted block">${escapeHtml(a.desc)}</small>${btn(`轉職為${a.name}`, 'advPick', { adv: a.id }, { cls: `btn-sm ${i === 0 ? 'btn-primary' : ''}` })}</div>`).join('');
    ui.modal.open({
      title: `🎖️ ${sv.name}完成個人任務：轉職`,
      body: `<p>完成「${q.name}」！選擇轉職方向（<b>永久</b>，之後不能更換）。轉職後職業名稱與圖示會改變，原本的技能全部保留：</p>
        <div class="spec-grid">${cards}</div>
        <p class="muted">沒選之前可以先關掉，之後在倖存者的「技能」頁再選。</p>`,
      onAction: (action, data, m) => {
        if (action !== 'advPick') return;
        const r = ui.result(g.survivors.chooseAdv(sv.id, data.adv));
        if (r?.ok) m.close();
      },
    });
  }

  show(kind, id, html, ms) {
    this.el.querySelectorAll(`.notify-card[data-kind="${kind}"]`).forEach((x) => x.remove());
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `notify-card ${kind}`;
    card.dataset.kind = kind;
    card.dataset.id = id;
    card.innerHTML = html;
    if (kind === 'rally') this.el.prepend(card);
    else this.el.appendChild(card);
    setTimeout(() => card.remove(), ms);
  }
}
