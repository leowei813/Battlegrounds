import { UPGRADE_CARDS, CARD_KEYS, STAR_UP, starCost } from '../config/casino.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { btn } from './components.js';
import { upgradeCard } from './cardArt.js';

/** v19.16：兌換所（用兌換幣換升級卡）＋卡片蒐集冊 */
export function cardShopBody(ui) {
  const cs = ui.game.casino;
  const tok = cs.tokens;
  const price = STAR_UP.cardPrice;
  const shop = CARD_KEYS.map((k) => `<div class="xc-it">${upgradeCard(k)}<div class="xc-buy">${btn(`🎟️ ${price.toLocaleString()}`, 'xcBuy', { k, n: 1 }, { cls: 'btn-xs xc-pr', disabled: tok < price })}${btn('×10', 'xcBuy', { k, n: 10 }, { cls: 'btn-xs btn-ghost', disabled: tok < price * 10, title: `🎟️ ${(price * 10).toLocaleString()}` })}</div></div>`).join('');
  const book = CARD_KEYS.map((k) => {
    const n = Number(cs.cards[k]) || 0;
    return `<div class="xc-it">${upgradeCard(k, { dim: !n })}<div class="xc-cnt ${n ? '' : 'zero'}">×${n}</div></div>`;
  }).join('');
  const need = Array.from({ length: STAR_UP.max }, (_, i) => `<tr><td>★${i + 1}${i + 1 === STAR_UP.max ? '（最高）' : ''}</td><td>${starCost(i)} 張</td></tr>`).join('');
  return `<div class="xc-head"><span class="xc-tok">🎟️ ${fmtTok(tok)}</span><small class="muted">賭場中獎拿兌換幣，在這裡換升級卡</small></div>
  <div class="cs-layout xc-layout">
    <div class="cs-card"><h4>🃏 兌換升級卡</h4><div class="xc-grid">${shop}</div></div>
    <div class="cs-side">
      <div class="cs-card"><h4>📖 卡片蒐集冊</h4><div class="xc-grid xc-book">${book}</div></div>
      <div class="cs-card"><h4>⭐ 升星需求</h4><table class="cs-pay">${need}</table><small class="muted block">每顆星全能力 +${Math.round(STAR_UP.pct * 100)}%，★${STAR_UP.max} 共 +${Math.round(STAR_UP.pct * STAR_UP.max * 100)}%。到倉庫的裝備詳情或車庫按「⭐ 升星」；升過星的裝備會自動上鎖。</small></div>
    </div>
  </div>`;
}

export function cardShopAction(ui, action, data) {
  if (action !== 'xcBuy') return false;
  const r = ui.game.casino.buyCard(data.k, Number(data.n) || 1);
  ui.result(r);
  ui.game.changed?.();
  return true;
}

export { UPGRADE_CARDS };
