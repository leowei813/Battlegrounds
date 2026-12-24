import { cardShopBody, cardShopHead, cardShopAction } from '../CardShopView.js';
import {
  exchangeBody, exchangeAction, exchangeForm, exchangeTotal, marketList,
} from '../ExchangeDialog.js';
import { casinoBody, casinoAction } from '../CasinoView.js';
import { raceBody, raceAction } from '../ZombieRaceView.js';
import { arenaBody, arenaBetAction } from '../ArenaBetView.js';
import {
  blackMarketBody, blackMarketAction, exchangeSwap, exchangeReady, sellInfo, sellGrid, sellText,
} from '../BlackMarketView.js';
import { subTabs, syncQty } from '../marketParts.js';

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
    const tab = (id, label, extra = '') => `<button class="${this.sub === id ? 'on' : ''}" data-action="marketSub" data-t="${id}">${label}${extra}</button>`;
    const cs = ['race', 'arena', 'shop'].includes(ui.csSub) ? ui.csSub : 'slot';
    const csTabs = () => subTabs([['slot', '廢墟小瑪莉'], ['race', '殭屍競賽'], ['arena', '大競技場'], ['shop', '兌換所']], cs, 'csSub', cs === 'shop' ? cardShopHead(ui) : '');
    const body = this.sub === 'blackmarket' ? blackMarketBody(ui, ui.bmView) : this.sub === 'casino' ? csTabs() + (cs === 'race' ? raceBody(ui) : cs === 'arena' ? arenaBody(ui) : cs === 'shop' ? cardShopBody(ui) : casinoBody(ui)) : exchangeBody(ui, this.exForm || {});
    return `<div class="market-page">
      <div class="mq-main">${tab('exchange', '🏪 交易所', n ? ` <span class="cnt-badge">${n}</span>` : '')}${tab('blackmarket', '🕶️ 黑市')}${tab('casino', '🎰 地下賭場')}</div>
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
      this.ui.csSub = ['race', 'arena', 'shop'].includes(data.v) ? data.v : 'slot';
      this.game.casino?.collect();
      this.ui.refresh(true);
      return;
    }
    if (this.sub === 'casino' && (raceAction(this.ui, action, data) || arenaBetAction(this.ui, action, data) || cardShopAction(this.ui, action, data) || casinoAction(this.ui, action, data))) {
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
      const t = e.target;
      const role = t.dataset?.role;
      // 搜尋框離開焦點時不重畫，否則正要點的格子會被換掉
      if (e.type === 'change' && t.type === 'search') return;
      // 拖曳拉桿時暫停每秒重畫，避免拉桿被換掉
      if (t.type === 'range') this.ui.hScrollAt = Date.now();
      syncQty(t);
      if (t.closest?.('.demand-form')) {
        this.exForm = exchangeForm(el, this.exForm || {});
        const tot = el.querySelector('.d-total');
        if (tot) tot.textContent = exchangeTotal(this.exForm);
      } else if (role === 'exSearch') {
        this.exForm = { ...this.exForm, q: t.value.trim() };
        const box = el.querySelector('.mq-box');
        if (box) box.innerHTML = marketList(this.ui, this.exForm);
      } else if (role === 'bmQ') {
        // 黑市出售數量：只更新賣出按鈕（不重畫）
        const { kind, key } = t.dataset;
        const { max, price } = sellInfo(this.game, kind, key);
        const n = Math.max(0, Math.min(max, Math.floor(Number(t.value) || 0)));
        (this.ui.bmQty = this.ui.bmQty || {})[key] = n;
        const b = el.querySelector('.bm-sbtn');
        if (b) { const p = price(n); b.textContent = sellText(n, p); b.disabled = p <= 0; }
      } else if (role === 'bmSearch') {
        // 黑市出售搜尋：找全部分類，只重畫圖示格
        this.ui.bmSearch = t.value.trim();
        const box = el.querySelector('.mq-box');
        if (box) box.innerHTML = sellGrid(this.ui);
      } else if (role === 'bmExQty' && this.ui.bmEx) {
        // 黑市交換：想換到幾個（可以輸入超過材料的數量：會標紅並停用交換按鈕）
        this.ui.bmEx.get = Math.max(0, Math.floor(Number(t.value) || 0));
        const pv = el.querySelector('.bmx-preview');
        if (pv) pv.innerHTML = exchangeSwap(this.game, this.ui.bmEx);
        const go = el.querySelector('[data-action="bmExDo"]');
        if (go) go.disabled = !exchangeReady(this.game, this.ui.bmEx);
      }
    };
    // 放開拉桿後移開焦點，畫面才會繼續每秒更新
    el.addEventListener('pointerup', (e) => { if (e.target.type === 'range') setTimeout(() => e.target.blur(), 0); });
    el.addEventListener('input', save);
    el.addEventListener('change', save);
  }
}
