import { freeMoveLeft } from '../systems/freeMove.js';
import { ZONES, zoneAt } from '../config/zones.js';
import { NPC_BASE } from '../config/npcs.js';
import { CpRefundSystem } from '../systems/CpRefundSystem.js';
import { escapeHtml } from '../utils/dom.js';

/**
 * v18：更新後第一次開啟的說明視窗（地圖改版、免費重選避難所、控制點建築退還）。
 * 存檔 state.v18Notice＝true 時顯示一次，關閉後清除。
 */
export function v18Body(g) {
  const st = g.state;
  const sh = g.shelter.primary();
  const zone = sh ? zoneAt(sh.lat, sh.lon) : null;
  const safe = ZONES[0];
  const siege = !zone ? '' : zone.id === 'safe' || zone.id === 'normal'
    ? '，屍潮強度和改版前相同。'
    : `，屍潮數量約為安全區的 ${(zone.siegeMul / safe.siegeMul).toFixed(1)} 倍、殭屍等級 +${zone.siegeLevel}。`;
  const rf = st.cpRefund || {};
  const refund = rf.pending && !rf.done
    ? '<p class="muted">🏗️ 正在確認控制點上的建築，完成後會自動全額退還資源。</p>'
    : rf.got ? `<p>🏗️ 控制點建築已拆除，資源全額退還：</p><p class="muted">${escapeHtml(CpRefundSystem.text(rf.got))}</p>` : '';
  return `
    <p><b>🗺️ 地圖大改版</b></p>
    <ul class="v18-list">
      <li>危險區域改為整張地圖隨機分布</li>
      <li>移除控制點與三大勢力大本營</li>
      <li>NPC 據點全地圖最多 ${NPC_BASE.max} 個，約需 3 位玩家集結才能消滅</li>
      <li>避難所所在區域越危險，屍潮越強</li>
    </ul>
    ${zone ? `<p>🏠 你的避難所目前在 <span class="zone-tag" style="--zc:${zone.color}">${zone.name}</span>${siege}</p>` : ''}
    ${freeMoveLeft(st) ? '<p>✨ 這次更新可以<b>免費重選一次避難所</b>（任何區域都可以，區域越危險屍潮越強；隊伍都在家時才能搬，3 天內有效）。</p>' : ''}
    ${refund}
    <div class="btn-row">${freeMoveLeft(st) ? '<button class="btn btn-primary" data-action="v18Go">🗺️ 前往地圖重選避難所</button>' : ''}<button class="btn" data-action="close">${freeMoveLeft(st) ? '之後再說' : '知道了'}</button></div>
    ${freeMoveLeft(st) ? '<p class="muted" style="font-size:12px">之後也可以在地圖上點建築，選「🏠 免費搬到這裡」。</p>' : ''}`;
}

/** 需要時顯示；有顯示回傳 true */
export function showV18Notice(ui, { onClose } = {}) {
  const g = ui.game;
  if (!g.state.v18Notice) return false;
  g.state.v18Notice = false;
  g.requestSave?.();
  ui.modal.open({
    title: '📢 v18.0.0 更新',
    body: v18Body(g),
    live: () => v18Body(g),
    onClose,
    onAction: (action, _d, m) => {
      if (action === 'v18Go') {
        m.close();
        ui.switchTab('map');
        ui.toastEl?.show('🏠 點地圖上的建築，選「免費搬到這裡」', 'info', 6000);
      }
    },
  });
  return true;
}
