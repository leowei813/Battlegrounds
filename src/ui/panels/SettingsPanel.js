import { NET } from '../../cloud/netStats.js';
import { isApp, openInstall } from '../AppInstall.js';
import { openGuide } from '../GuideDialog.js';
import { INTROS, openFeatureIntro } from '../FeatureIntro.js';
import { GAME_TITLE, MAP_FPS_OPTIONS, MAP_FPS_DEFAULT } from '../../config/constants.js';
import { escapeHtml } from '../../utils/dom.js';
import { formatNumber } from '../../utils/math.js';
import { btn, helpQ, helpRow } from '../components.js';
import { COPYRIGHT } from '../../config/legal.js';
import { APP_VERSION } from '../../config/version.js';
import { showChangelog } from '../ChangelogView.js';
import { accessGateEnabled, lockDevice } from '../../security/AccessGate.js';

const STAT_NAMES = {
  kills: '總擊殺', siegeKills: '防線擊殺', bossKills: 'Boss 擊殺', eliteKills: '精英擊殺', explorations: '探索次數',
  battlesWon: '戰鬥勝利', battlesLost: '戰鬥失敗', itemsFound: '獲得裝備', rareItems: '精良以上', legendaryItems: '傳奇（橘）裝備',
  crafted: '製作次數', upgrades: '建築升級', recruits: '招募人數', researchDone: '完成研究', breaches: '防線失守', daysSurvived: '存活天數',
};

/**
 * 設定分頁：帳號與雲端存檔（立即存檔/登出/重置）、多人互動、顯示選項、統計。
 */
export class SettingsPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    this.cloud = ui.cloud;
    this.health = null; // null=未檢查 true/false
    this.busy = false;
  }

  /** 多人互動：公開自己的據點與探索隊伍給附近玩家 */
  renderWorld() {
    const w = this.game.world;
    if (!w?.available) {
      return '<p class="muted">此版本沒有連線伺服器，無法使用多人互動。需要設定內建伺服器或 Supabase（見 docs/06-CLOUD-SAVE.md）。</p>';
    }
    const status = { online: '🟢 已連線', offline: '🔴 無法連線', error: `❌ ${escapeHtml(w.error || '')}`, idle: '連線中…' }[w.status] || w.status;
    return `<div class="card">
      <p>在地圖上可以看見附近 5 公里內其他玩家的<b>據點</b>與<b>探索隊伍</b>（${status}・目前 ${w.others.length} 位）。</p>
      <small class="muted block">⚠️ 所有玩家的據點與探索隊伍都會公開：附近玩家會看到據點位置與你的玩家名稱「${escapeHtml(this.game.state.player.name)}」。據點是真實地圖上的建築，建議不要設在住家。</small>
      ${this.renderNet()}
    </div>
    ${this.renderRelations()}`;
  }

  /** v17.4：本次連線已下載的資料量與同步方式 */
  renderNet(now = Date.now()) {
    const mb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(0, Math.round(b / 1024))} KB`);
    const ms = Math.max(1, now - NET.since);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const dur = h ? `${h} 小時 ${m} 分` : `${m} 分`;
    const perH = ms >= 600000 ? `・平均每小時約 ${mb((NET.down * 3600000) / ms)}` : '';
    const full = this.game.shared?.sinceOff || this.game.world?.nearSinceOff;
    const mode = full ? '完整下載（資料庫尚未更新）' : '只下載有變動的資料（每小時完整同步一次）';
    // v17.5：依類別
    const cats = [['player', '👥', '玩家資料'], ['shared', '🗺️', '共用資料'], ['save', '💾', '存檔'], ['chat', '💬', '聊天'], ['other', '🔧', '其他']];
    const tot = Math.max(1, NET.down);
    const rows = cats.map(([k, ic, n]) => {
      const v = NET.cat?.[k] || 0;
      const pct = Math.round((v / tot) * 100);
      return `<div class="nu-row"><span class="nu-n">${ic} ${n}</span><span class="nu-bar"><b style="width:${pct}%"></b></span><span class="nu-v">${mb(v)}<small>${pct}%</small></span></div>`;
    }).join('');
    return `<div class="net-use">
      <div class="row-between"><span>📶 本次連線已下載 <b>約 ${mb(NET.down)}</b></span><small class="muted">開啟 ${dur}${perH}</small></div>
      <div class="nu-list">${rows}</div>
      ${helpRow('玩家資料＝其他玩家的據點與隊伍；共用資料＝建築、NPC 據點、空投等；存檔＝登入時下載一次')}
      <small class="muted block">同步方式：${mode}・目前每 30 秒同步一次（有戰鬥時 10 秒、背景 5 分鐘）</small>
    </div>`;
  }

  /** 外交：收到的友好請求、友好與敵對玩家 */
  renderRelations() {
    const r = this.game.territory.rel;
    const reqs = Object.entries(r.requestsIn).map(([id, x]) => `<div class="row-between"><span>🤝 「${escapeHtml(x.name)}」想建立友好</span>
      <span>${btn('接受', 'relAccept', { id }, { cls: 'btn-xs btn-primary' })}${btn('拒絕', 'relDecline', { id }, { cls: 'btn-xs btn-ghost' })}</span></div>`).join('');
    const list = Object.entries(r.players).map(([id, x]) => `<div class="row-between"><span>${x.status === 'friend' ? '🤝 友好' : '⚔️ 敵對'}：${escapeHtml(x.name || '玩家')}</span>
      ${x.status === 'friend' ? btn('解除', 'relRemove', { id }, { cls: 'btn-xs btn-ghost' }) : btn('🤝 提出友好', 'relRequest', { id, name: x.name || '' }, { cls: 'btn-xs', disabled: !!r.requestsOut[id] })}</div>`).join('');
    if (!reqs && !list) return '<p class="muted">與所有玩家都是中立。點地圖上其他玩家的據點可以提出友好或發動攻擊；NPC 一律敵對。</p>';
    return `<div class="card">${reqs}${list}</div>`;
  }

  /** 帳號與雲端存檔區塊 */
  renderCloud() {
    const c = this.cloud;
    if (this.health === null) {
      this.health = 'checking';
      c.provider.health().then((ok) => { this.health = ok; this.ui.refresh(true); }, () => { this.health = false; this.ui.refresh(true); });
    }
    const server = this.health === 'checking' ? '檢查中…' : this.health ? '🟢 可連線' : '🔴 無法連線';
    const labels = {
      idle: '已連線', syncing: '同步中…', synced: '✅ 已同步', offline: '⚠️ 離線（恢復連線後自動上傳）', error: `❌ ${escapeHtml(c.error)}`, locked: '🔒 已在其他裝置繼續',
    };
    const last = c.cfg.lastSyncAt ? new Date(c.cfg.lastSyncAt).toLocaleString() : '—';
    return `
      <div class="card">
        <div class="row-between"><span>👤 帳號 <b class="account-name">${escapeHtml(c.username)}</b></span><span>${labels[c.status] || c.status}</span></div>
        <small class="muted block">進度只儲存在雲端，換裝置登入同一個帳號即可接續。伺服器：${c.provider.name}（${server}）・雲端版本 #${c.cfg.rev || 0}・上次同步 ${last}</small>
        <div class="btn-row">
          ${btn('☁️ 立即存檔', 'cloudSync', {}, { cls: 'btn-sm btn-primary', disabled: c.status === 'syncing' })}
          ${btn('🚪 登出', 'cloudLogout', {}, { cls: 'btn-sm' })}
        </div>
      </div>`;
  }

  async onCloudAction(action) {
    const c = this.cloud;
    const g = this.game;
    if (action === 'cloudSync') {
      g.save();
      const ok = await c.pushNow();
      this.ui.toastEl.show(ok ? '☁️ 已存檔到雲端' : `存檔失敗：${c.error || '請稍後再試'}`, ok ? 'success' : 'danger');
    }
    if (action === 'cloudLogout' && confirm('登出前會先把進度存到雲端。確定登出？')) {
      g.save();
      await c.pushNow();
      g.stop();
      g.resetting = true;
      c.logout();
      location.reload();
      return;
    }
    if (action === 'cloudReset' && confirm('確定刪除這個帳號的所有進度並重新開始？此動作無法復原！') && confirm('真的確定嗎？所有進度都會消失。')) {
      try {
        g.stop();
        g.resetting = true;
        await c.resetProgress();
        location.reload();
      } catch (err) {
        g.resetting = false;
        this.ui.toastEl.show(`重置失敗：${err.message}`, 'danger');
      }
      return;
    }
    this.ui.refresh(true);
  }

  render() {
    const st = this.game.state;
    const stats = Object.entries(STAT_NAMES).map(([k, n]) => `<div><small>${n}</small><b>${formatNumber(st.stats[k] || 0)}</b></div>`).join('');
    return `<div class="panel-inner">
      <h2 class="app-ins">⚙️ 設定${isApp() ? '' : btn('📲 安裝 App', 'appInstall', {}, { cls: 'btn-sm btn-primary' })}</h2>
      <div class="card">
        <b>${escapeHtml(st.player.name)}</b> 的避難所・建立於 ${new Date(st.createdAt).toLocaleString()}
        <small class="muted block">上次存檔：${new Date(st.lastSaveAt).toLocaleTimeString()}（自動存到雲端，離開頁面時也會存檔）</small>
      </div>
      <h3>👥 多人互動</h3>
      ${this.renderWorld()}
      <h3>帳號與存檔</h3>
      ${this.renderCloud()}
      <h3>顯示</h3>
      <label class="toggle"><input type="checkbox" data-setting="showDamage" ${st.settings.showDamage ? 'checked' : ''}> 顯示傷害數字</label>
      <div class="toggle-row"><label class="toggle"><input type="checkbox" data-setting="fx" ${st.settings.fx ? 'checked' : ''}> ✨ 畫面特效</label>${helpQ('閃爍、呼吸光、按鈕發光、路線流動。預設關閉（全部靜態、較省電）；打開後恢復全部特效，較耗電。')}</div>
      <label class="toggle"><input type="checkbox" data-setting="autoMoveStar" ${st.settings.autoMoveStar ? 'checked' : ''}> ⭐ 快速換裝時自動轉移星級（花費金錢）</label>
      <div class="map-fps-row">🗺️ 地圖更新頻率${helpQ('地圖上隊伍移動、屍潮圖層的重畫次數。有屍潮或射擊特效時一律每秒 60 次。')} <span class="chips">${MAP_FPS_OPTIONS.map((f) => `<button class="chip ${(st.settings.mapFps || MAP_FPS_DEFAULT) === f ? 'active' : ''}" data-action="mapFps" data-fps="${f}">每秒 ${f} 次${f === MAP_FPS_DEFAULT ? '（省電）' : f === 60 ? '（流暢）' : ''}</button>`).join('')}</span></div>
      <div class="map-fps-row">🏰 陣地防線殭屍${helpQ('觀戰時畫出的殭屍數量。完整＝和實際數量相同；精簡＝畫一半，手機較省電。只影響畫面，不影響戰鬥結果。')} <span class="chips">${[['', '完整'], ['1', '精簡']].map(([k, n]) => `<button class="chip ${!!st.settings.pdLite === !!k ? 'active' : ''}" data-action="pdLite" data-on="${k}">${n}</button>`).join('')}</span></div>
      <h3>統計</h3>
      <div class="stat-grid">${stats}</div>
      ${accessGateEnabled() ? `<h3>通行碼</h3><div class="btn-row">${btn('🔒 鎖定此裝置（下次需重新輸入通行碼）', 'lockDevice', {}, { cls: 'btn-ghost' })}</div>` : ''}
      <h3>關於</h3>
      <div class="row-between"><span>目前版本 <span class="ver-tag">v${APP_VERSION}</span></span><span class="btn-row">${btn('📖 遊戲說明', 'guide', {}, { cls: 'btn-sm' })}${INTROS.map((x) => btn(`🆕 ${x.name}介紹`, 'featureIntro', { id: x.id }, { cls: 'btn-sm' })).join('')}${btn('📋 更新內容', 'changelog', {}, { cls: 'btn-sm' })}</span></div>
      <h3>危險區域</h3>
      <div class="btn-row">${btn('🗑️ 刪除進度重新開始', 'cloudReset', {}, { cls: 'btn-danger' })}</div>
      <p class="copyright left">${COPYRIGHT}</p>
      <p class="muted">${GAME_TITLE} v${APP_VERSION}・地圖底圖 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors；地圖上的地點為遊戲隨機產生。部分圖示來自 <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a>（Lorc、Delapouite 等人，<a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>）。</p>
    </div>`;
  }

  afterRender(root) {
    root.querySelectorAll('[data-setting]').forEach((el) => {
      el.addEventListener('change', () => {
        this.game.state.settings[el.dataset.setting] = el.checked;
        if (el.dataset.setting === 'fx') document.body.classList.toggle('fx-on', el.checked);
        this.game.changed();
      });
    });
  }

  onAction(action, data = {}) {
    const g = this.game;
    if (action === 'appInstall') { openInstall(this.ui); return; }
    if (action === 'guide') { openGuide(this.ui); return; }
    if (action === 'featureIntro') { openFeatureIntro(this.ui, data.id); return; }
    if (action === 'mapFps') {
      const f = Number(data.fps);
      if (MAP_FPS_OPTIONS.includes(f)) { g.state.settings.mapFps = f; g.changed(); this.ui.refresh?.(true); }
      return;
    }
    if (action === 'pdLite') { g.state.settings.pdLite = !!data.on; g.changed(); this.ui.refresh?.(true); return; }
    if (action === 'changelog') {
      showChangelog(this.ui);
      return;
    }
    if (action === 'lockDevice' && confirm('鎖定後重新整理頁面需要再次輸入通行碼。確定？')) {
      g.save();
      lockDevice();
      location.reload();
      return;
    }
    if (action.startsWith('rel')) {
      const t = g.territory;
      const run = {
        relAccept: () => t.acceptFriend(data.id), relDecline: () => t.declineFriend(data.id),
        relRemove: () => t.removeFriend(data.id), relRequest: () => t.requestFriend(data.id, data.name),
      }[action];
      Promise.resolve(run?.()).then((res) => { this.ui.result(res); this.ui.refresh(true); });
      return;
    }
    if (action.startsWith('cloud')) {
      this.onCloudAction(action);
      return;
    }
  }
}
