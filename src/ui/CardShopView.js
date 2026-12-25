import { UPGRADE_CARDS, CARD_KEYS, STAR_UP, starCost } from '../config/casino.js';
import { fmtTok } from '../systems/CasinoSystem.js';
import { btn, helpQ } from './components.js';
import { upgradeCard } from './cardArt.js';

/** 兌換所右上角：兌換幣與升星說明 */
export function cardShopHead(ui) {
  const need = Array.from({ length: STAR_UP.max }, (_, i) => `★${i + 1}：${starCost(i)} 張`).join('、');
  return `🎟️ <b>${fmtTok(ui.game.casino.tokens)}</b>${helpQ(`賭場中獎拿兌換幣，在這裡換升級卡。<br>到倉庫的裝備詳情或車庫按「⭐ 升星」使用，每顆星全能力 +${Math.round(STAR_UP.pct * 100)}%，★${STAR_UP.max} 共 +${Math.round(STAR_UP.pct * STAR_UP.max * 100)}%；升過星的裝備會自動上鎖。<br>升星需要的卡片：${need}。`, 'star-need')}`;
}

/** v19.16：兌換所（用兌換幣換升級卡）；v19.23：蒐集冊併入，每張卡直接顯示持有數 */
export function cardShopBody(ui) {
  const cs = ui.game.casino;
  const tok = cs.tokens;
  const price = STAR_UP.cardPrice;
  return `<div class="xc-grid">${CARD_KEYS.map((k) => {
    const n = Number(cs.cards[k]) || 0;
    return `<div class="xc-it">${upgradeCard(k)}<div class="xc-cnt ${n ? '' : 'zero'}">持有 <b>${n.toLocaleString()}</b></div><div class="xc-buy">${btn(`🎟️${price.toLocaleString()}`, 'xcBuy', { k, n: 1 }, { cls: 'btn-xs xc-pr', disabled: tok < price })}${btn('×10', 'xcBuy', { k, n: 10 }, { cls: 'btn-xs btn-ghost', disabled: tok < price * 10, title: `🎟️ ${(price * 10).toLocaleString()}` })}</div></div>`;
  }).join('')}</div>`;
}

export function cardShopAction(ui, action, data) {
  if (action !== 'xcBuy') return false;
  const r = ui.game.casino.buyCard(data.k, Number(data.n) || 1);
  ui.result(r);
  ui.game.changed?.();
  return true;
}

export { UPGRADE_CARDS };
