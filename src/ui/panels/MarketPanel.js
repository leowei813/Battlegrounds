import { cardShopBody, cardShopAction } from '../CardShopView.js';
import { exchangeBody, exchangeAction, exchangeForm } from '../ExchangeDialog.js';
import { casinoBody, casinoAction } from '../CasinoView.js';
import { raceBody, raceAction } from '../ZombieRaceView.js';
import { blackMarketBody, blackMarketAction, exchangePreview, exchangeReady, sellInfo } from '../BlackMarketView.js';

/**
 * 市場分頁（導覽列「🏪 市場」）：交易所（玩家之間的刊登）、黑市、地下賭場（v19.4）。
 */
export class MarketPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    /** 'exchange' | 'blackmarket' | 'casino' */
    this.sub = 'exchange';
    this.exForm = {};
  }

  /** 市場上刊登中的總筆數（含自己的；導覽列與分頁標籤顯示） */
  listingCount() {
    return this.game.market?.listings().length || 0;
  }

  onShow() {
    this.refreshData();
  }

  /** 切換到這個分頁時重新讀取共用資料 */
  refreshData() {
    if (this.sub === 'casino') return;
    const p = this.sub === 'blackmarket' ? this.game.blackMarket.refresh() : this.game.market?.refresh();
    p?.then(() => this.ui.refresh(true));
  }

  render() {
    const ui = this.ui;
    const n = this.listingCount();
    const tab = (id, label, extra = '') => `<button class="chip ${this.sub === id ? 'active' : ''}" data-action="marketSub" data-t="${id}">${label}${extra}</button>`;
    const cs = ['race', 'shop'].includes(ui.csSub) ? ui.csSub : 'slot';
    const csTabs = `<div class="chips cs-subs">${[['slot', '🎰 廢墟小瑪莉'], ['race', '🧟 殭屍競賽'], ['shop', '🎟️ 兌換所']].map(([k, l]) => `<button class="chip ${cs === k ? 'active' : ''}" data-action="csSub" data-t="${k}">${l}</button>`).join('')}</div>`;
    const body = this.sub === 'blackmarket' ? blackMarketBody(ui, ui.bmView) : this.sub === 'casino' ? csTabs + (cs === 'race' ? raceBody(ui) : cs === 'shop' ? cardShopBody(ui) : casinoBody(ui)) : exchangeBody(ui, this.exForm || {});
    return `<div class="market-page">
      <h3>🏪 市場</h3>
      <div class="chips market-subs">${tab('exchange', '🏪 交易所', n ? ` <span class="cnt-badge">${n}</span>` : '')}${tab('blackmarket', '🕶️ 黑市')}${tab('casino', '🎰 地下賭場')}</div>
      ${body}
    </div>`;
  }

  onAction(action, data) {
    if (action === 'marketSub') {
      this.sub = ['blackmarket', 'casino'].includes(data.t) ? data.t : 'exchange';
      // 離開賭場：待領的獎金自動收下
      if (this.sub !== 'casino') this.game.casino?.collect();
      this.refreshData();
      this.ui.refresh(true);
      return;
    }
    const root = this.ui.panelEl;
    if (this.sub === 'casino' && action === 'csSub') {
      this.ui.csSub = ['race', 'shop'].includes(data.t) ? data.t : 'slot';
      this.game.casino?.collect();
      this.ui.refresh(true);
      return;
    }
    if (this.sub === 'casino' && (raceAction(this.ui, action, data) || cardShopAction(this.ui, action, data) || casinoAction(this.ui, action, data))) {
      this.ui.refresh(true);
      return;
    }
    if (this.sub === 'blackmarket' && blackMarketAction(this.ui, action, data)) {
      this.ui.refresh(true);
      return;
    }
    if (this.sub === 'exchange' && exchangeAction(this.ui, action, data, root, this.exForm || {}, (f) => { this.exForm = f; })) {
      this.ui.refresh(true);
    }
  }

  /** 保留輸入中的值（面板每秒重新繪製） */
  afterRender(el) {
    if (this.boundEl === el) return;
    this.boundEl = el;
    const save = (e) => {
      if (this.ui.tab !== 'market') return;
      if (e.target.closest?.('.demand-form') || e.target.classList?.contains('d-gear-price')) this.exForm = exchangeForm(el, this.exForm || {});
      // v19.14：黑市出售數量：只更新該行的賣出金額（不重畫）
      if (e.target.dataset?.role === 'bmQ') {
        const { kind, key } = e.target.dataset;
        const { max, price } = sellInfo(this.game, kind, key);
        const n = Math.max(0, Math.min(max, Math.floor(Number(e.target.value) || 0)));
        (this.ui.bmQty = this.ui.bmQty || {})[key] = n;
        const b = e.target.parentElement?.querySelector('.bm-sbtn');
        if (b) { const p = price(n); b.textContent = `💰${p.toLocaleString()}`; b.disabled = p <= 0; }
      }
      // v19.14：黑市出售搜尋：直接隱藏不符合的項目
      if (e.target.dataset?.role === 'bmSearch') {
        const q = e.target.value.trim();
        this.ui.bmSearch = q;
        el.querySelectorAll('.bm-srow').forEach((r) => { r.hidden = !!q && !(r.dataset.nm || '').includes(q); });
      }
      // 黑市交換：數量輸入時只更新試算（不重畫，避免打斷輸入）
      if (e.target.dataset?.role === 'bmExQty' && this.ui.bmEx) {
        // 想換到幾個（可以輸入超過材料的數量：會標紅並停用交換按鈕）
        this.ui.bmEx.get = Math.max(0, Math.floor(Number(e.target.value) || 0));
        const pv = el.querySelector('.bmx-preview');
        if (pv) pv.innerHTML = exchangePreview(this.game, this.ui.bmEx);
        const go = el.querySelector('[data-action="bmExDo"]');
        if (go) go.disabled = !exchangeReady(this.game, this.ui.bmEx);
      }
    };
    el.addEventListener('input', save);
    el.addEventListener('change', save);
  }
}
