import { SUPPLIES, SUPPLY_CATS } from '../config/supplies.js';
import { RARITIES, rarityIndex, ITEM_TYPES } from '../config/equipment.js';
import { BLACK_MARKET, EXCHANGE, RESOURCE_BUYBACK } from '../systems/BlackMarketSystem.js';
import { RESOURCES } from '../config/constants.js';
import { escapeHtml } from '../utils/dom.js';
import { formatNumber } from '../utils/math.js';
import { LOCK_ITEM } from '../config/rebirth.js';
import {
  btn, itemCard, icoOf, helpQ,
} from './components.js';
import { iconImg } from './itemIcons.js';
import {
  subTabs, catChips, goodCell, gearCell, goodMeta, itemIc, detailTop, emptyDetail, qtyRow, pickOf,
} from './marketParts.js';

/** 依階級與名稱排序（不依數量，賣出一部分後順序不會跳動） */
const supplyOrder = (a, b) => SUPPLIES[b].tier - SUPPLIES[a].tier || SUPPLIES[a].name.localeCompare(SUPPLIES[b].name, 'zh-Hant') || a.localeCompare(b);

/** 裝備的詳細卡：摘要、主要按鈕、完整能力 */
const gearDetail = (it, act, note = '') => {
  const r = RARITIES[it.rarity] || RARITIES.common;
  return `<aside class="cg-detail mq-d">${detailTop(itemIc(it, 44), `<span style="color:${r.color}">${escapeHtml(it.name)}</span>`, `${r.name} ${ITEM_TYPES[it.type]?.name || ''}${it.tier ? ` T${it.tier}` : ''}・Lv${it.level}・戰力 ${it.power}${note}`)}
    <div class="mq-acts">${act}${btn('ⓘ 能力', 'bmGearInfo', { id: it.id })}</div></aside>`;
};

/** v19.14：出售頁每一項可賣的數量上限與價格 */
export function sellInfo(g, kind, key) {
  const bm = g.blackMarket;
  if (kind === 'r') {
    const max = Math.min(Math.floor(g.state.resources[key] || 0), bm.resourceLeft(key));
    return { max, price: (n) => bm.resourcePrice(key, Math.max(0, Math.min(max, n))) };
  }
  const max = g.state.supplies?.[key] || 0;
  return { max, price: (n) => bm.buybackPrice(key, Math.max(0, Math.min(max, n))) };
}

const SELL_CATS = [['res', '基礎'], ...Object.entries(SUPPLY_CATS).map(([k, c]) => [k, c.name]), ['gear', '裝備']];
const sellCatOf = (ui) => (SELL_CATS.some(([k]) => k === ui.bmSellCat) ? ui.bmSellCat : 'part');

/** 出售頁目前列出的項目（有搜尋文字時找全部分類）；id 為「種類:代號」 */
function sellList(ui) {
  const g = ui.game;
  const cat = sellCatOf(ui);
  const q = (ui.bmSearch || '').trim();
  const show = (c, name) => (q ? name.includes(q) : cat === c);
  const sup = g.state.supplies || {};
  return [
    ...Object.keys(RESOURCE_BUYBACK.price).filter((k) => show('res', RESOURCES[k].name) && sellInfo(g, 'r', k).max > 0).map((k) => ({ id: `r:${k}`, kind: 'r', key: k })),
    ...Object.keys(sup).filter((k) => SUPPLIES[k] && sup[k] > 0 && show(SUPPLIES[k].cat, SUPPLIES[k].name)).sort(supplyOrder).map((k) => ({ id: `s:${k}`, kind: 's', key: k })),
    ...g.equipment.storeItems().filter((it) => show('gear', it.name))
      .sort((a, b) => rarityIndex(b.rarity) - rarityIndex(a.rarity) || b.power - a.power || String(a.id).localeCompare(String(b.id)))
      .map((it) => ({ id: `g:${it.id}`, kind: 'g', key: it.id, item: it })),
  ];
}

/** 出售頁的圖示格（搜尋時只重畫這一塊，輸入框不會失去焦點） */
export function sellGrid(ui, list = sellList(ui)) {
  const g = ui.game;
  const bm = g.blackMarket;
  const cells = list.map((x) => {
    const o = { action: 'bmPickSell', data: { id: x.id }, sel: ui.bmSel === x.id };
    if (x.item) return gearCell(x.item, { ...o, price: x.item.locked ? '已上鎖' : `💰${bm.gearBuyback(x.item).toLocaleString()}` });
    const { max, price } = sellInfo(g, x.kind, x.key);
    return goodCell(x.key, { ...o, n: formatNumber(max), price: `💰${formatNumber(price(max))}` });
  }).join('');
  return cells ? `<div class="mq-g">${cells}</div>` : `<p class="muted">${ui.bmSearch ? '找不到符合的物品。' : '這個分類沒有可以出售的東西。'}</p>`;
}

function sellDetail(ui) {
  const g = ui.game;
  const bm = g.blackMarket;
  const [kind, key] = [String(ui.bmSel || '').slice(0, 1), String(ui.bmSel || '').slice(2)];
  if (kind === 'g') {
    const it = g.equipment.getItem(key);
    if (it) return gearDetail(it, btn(it.locked ? '🔒 已上鎖' : `賣出　💰${bm.gearBuyback(it).toLocaleString()}`, 'bmSellItem', { id: it.id }, { cls: 'btn-primary', disabled: it.locked }));
  } else if (kind) {
    const m = goodMeta(key);
    const { max, price } = sellInfo(g, kind, key);
    if (max > 0) {
      const n = Math.min(max, ui.bmQty?.[key] ?? max);
      const p = price(n);
      return `<aside class="cg-detail mq-d">${detailTop(iconImg(key, 44, m.icon), m.name, `${kind === 'r' ? '基礎物資' : `${SUPPLY_CATS[m.cat].name}・${'★'.repeat(m.tier)}`}・倉庫 ${max.toLocaleString()}`)}
        ${qtyRow('bmQ', n, { max, attrs: `data-kind="${kind}" data-key="${key}"` })}
        ${btn(sellText(n, p), 'bmSellQ', { kind, key }, { cls: 'btn-primary bm-sbtn', disabled: p <= 0 })}</aside>`;
    }
  }
  return emptyDetail('點一格選擇要賣的東西');
}
export const sellText = (n, p) => `賣出 ${n.toLocaleString()} 個　💰${p.toLocaleString()}`;

/** v19.23：出售頁（搜尋、分類、圖示格，數量與賣出在詳細卡） */
function sellHtml(ui) {
  const list = sellList(ui);
  const cat = sellCatOf(ui);
  if (ui.bmSel === undefined) ui.bmSel = pickOf(undefined, list.map((x) => x.id));
  const q = ui.bmSearch || '';
  return `<div class="mq-f"><input type="search" placeholder="🔍 搜尋" value="${escapeHtml(q)}" data-role="bmSearch" aria-label="搜尋"><div class="chips mq-fc">${catChips(SELL_CATS, q ? '' : cat, 'bmSellCat')}</div></div>
    <div class="cg-lay st-lay mq-lay"><div class="mq-col">${cat === 'gear' ? `<div class="mq-right">${btn('一鍵賣出劣質/一般', 'bmSellCommon', {}, { cls: 'btn-xs btn-ghost' })}</div>` : ''}<div class="mq-box">${sellGrid(ui, list)}</div></div>${sellDetail(ui)}</div>`;
}

const BM_VIEWS = [['buy', '購買'], ['sell', '出售'], ['ex', '交換'], ['sp', '特殊品']];

/** 購買頁：20 格商品＋詳細卡 */
function buyHtml(ui, boughtIds, bought) {
  const g = ui.game;
  const bm = g.blackMarket;
  const shelf = bm.shelf(Date.now());
  const gone = (x) => x.soldTo || boughtIds.includes(x.id);
  // 選取的商品換貨後就不在架上：清空選取，不自動換成別的商品
  ui.bmPick = ui.bmPick === undefined ? pickOf(undefined, shelf.filter((x) => !gone(x)).map((x) => x.id)) : pickOf(ui.bmPick, shelf.map((x) => x.id));
  const cells = shelf.map((x) => {
    const mine = boughtIds.includes(x.id);
    const o = {
      action: 'bmPick', data: { id: x.id }, sel: ui.bmPick === x.id, off: gone(x), price: mine ? '✅ 已買' : x.soldTo ? '已售出' : `💰${x.price.toLocaleString()}`,
    };
    return x.kind === 'gear' ? gearCell(x.item, o) : goodCell(x.key, { ...o, n: `×${x.qty}` });
  }).join('');
  const x = shelf.find((y) => y.id === ui.bmPick);
  let detail = emptyDetail('點一格查看商品');
  if (x) {
    const act = boughtIds.includes(x.id) ? btn('✅ 你買了', 'bmBuy', {}, { disabled: true })
      : x.soldTo ? btn(`已被 ${escapeHtml(String(x.soldTo).slice(0, 8))} 買走`, 'bmBuy', {}, { disabled: true })
        : bought ? btn('本輪已購買', 'bmBuy', {}, { disabled: true })
          : btn(`購買　${x.basePrice ? `<s class="muted">${x.basePrice.toLocaleString()}</s> ` : ''}💰${x.price.toLocaleString()}`, 'bmBuy', { id: x.id }, { cls: 'btn-primary', disabled: g.state.player.coins < x.price || ui.bmBusy === x.id });
    if (x.kind === 'gear') detail = gearDetail(x.item, act);
    else {
      const sp = SUPPLIES[x.key];
      detail = `<aside class="cg-detail mq-d">${detailTop(iconImg(x.key, 44, sp.icon), `${sp.name} ×${x.qty}`, `${SUPPLY_CATS[sp.cat].name}・${'★'.repeat(sp.tier)}${sp.heal ? `・回復 ${Math.round(sp.heal * 100)}%` : ''}・倉庫 ${(g.state.supplies?.[x.key] || 0).toLocaleString()}`)}${act}</aside>`;
    }
  }
  return `<div class="cg-lay st-lay mq-lay"><div class="mq-g">${cells}</div>${detail}</div>`;
}

/**
 * 黑市分頁：全體玩家共用的 20 格商品、出售、交換、特殊品。
 * @param {object} ui
 * @param {'buy'|'sell'|'ex'|'sp'} view
 */
export function blackMarketBody(ui, view = 'buy') {
  const g = ui.game;
  const bm = g.blackMarket;
  const now = Date.now();
  // 打開黑市：這一輪已經看過（導覽列的市場呼吸光停止）
  g.state.settings = g.state.settings || {};
  if (g.state.settings.bmSeenTick !== bm.tick(now)) {
    g.state.settings.bmSeenTick = bm.tick(now);
    ui.renderBadges?.();
  }
  const v = BM_VIEWS.some(([k]) => k === view) ? view : 'buy';
  const tabs = (right) => subTabs(BM_VIEWS, v, 'bmView', right);
  if (v === 'ex') {
    const rate = exNum(bm.exchangeRate());
    return tabs(`同價值 ${rate} 換 1${helpQ(`用倉庫裡的零件或布料，換成同類別的其他材料。黑市抽成很重：同價值 ${rate} 換 1，用低一階的材料換再 ×${EXCHANGE.crossMul}。只能用同階或低一階的材料交換，${'★'.repeat(EXCHANGE.maxTier + 1)} 最高階不開放。`, 'bmx-rule')}`) + exchangeHtml(ui);
  }
  if (v === 'sp') return tabs(helpQ(`黑市商人私藏的稀有貨，常駐販售、不會隨換貨下架，也不佔每輪 ${BLACK_MARKET.perRound} 件的購買額度。每天限購，台灣時間 00:00 重置。`, 'bm-sp')) + specialHtml(ui);
  if (v === 'sell') return tabs('') + sellHtml(ui);
  const boughtIds = bm.boughtIds(now);
  const bought = bm.boughtThisRound(now);
  const per = BLACK_MARKET.perRound;
  const min = Math.max(1, Math.ceil((bm.nextRotate(now).at - now) / 60000));
  return tabs(`⏱ ${min} 分後換貨・${bought ? '本輪已買' : `還可買 <b>${per - boughtIds.length}</b> 件`}${helpQ(`所有倖存者共用的黑市：${BLACK_MARKET.slots} 項商品每 ${Math.round(BLACK_MARKET.rotateMs / 60000)} 分鐘全部換新，先搶先贏，每輪每人限買 ${per} 件。${g.shared.online ? '' : '<br>目前未連線：只有自己看得到購買紀錄。'}`, 'bm-rule')}`)
    + buyHtml(ui, boughtIds, bought);
}

const exNum = (v) => (Number.isInteger(v) ? v : Number(v.toFixed(2)));

/** 換到 n 個需要給出幾個（無條件進位） */
export function exchangeNeed(g, f, n = f.get || 0) {
  if (!f.want || !f.give) return 0;
  return n > 0 ? Math.ceil(n * g.blackMarket.exchangeCostPer(f.give, f.want) - 1e-9) : 0;
}

/** 倉庫材料最多可以換到幾個 */
export function exchangeMax(g, f) {
  if (!f.want || !f.give) return 0;
  return Math.floor((g.state.supplies?.[f.give] || 0) / g.blackMarket.exchangeCostPer(f.give, f.want) + 1e-9);
}

/** 交換試算文字（數量輸入時即時更新）：輸入想換到幾個，自動算出要給出多少 */
export function exchangePreview(g, f) {
  if (!f.want || !f.give) return '<span class="muted">先選「想換到什麼」，再選「用什麼換」</span>';
  const per = g.blackMarket.exchangeCostPer(f.give, f.want);
  const gs = SUPPLIES[f.give];
  const ws = SUPPLIES[f.want];
  const cross = gs.tier < ws.tier;
  const have = g.state.supplies?.[f.give] || 0;
  const need = exchangeNeed(g, f);
  const short = need > have;
  return `<div class="bmx-need">需要給出 <b class="${short ? 'neg' : 'bmx-give'}">${icoOf(f.give)} ${gs.name} ×${need}</b>
      ${short ? `<span class="neg">（倉庫只有 ${have}）</span>` : `<small class="muted">（倉庫 ${have}${need ? `，交換後剩 ${have - need}` : ''}）</small>`}</div>
    <small class="muted block">每換 1 個${ws.name}要 ${exNum(per)} 個${gs.name}（價值 ${exNum(EXCHANGE.value[f.want])} ÷ ${exNum(EXCHANGE.value[f.give])} × ${exNum(g.blackMarket.exchangeRate())}${cross ? ` × 跨階 ${EXCHANGE.crossMul}` : ''}）</small>`;
}

/** 交換按鈕能不能按 */
export function exchangeReady(g, f) {
  return !!(f.want && f.give && (f.get || 0) > 0 && exchangeNeed(g, f) <= (g.state.supplies?.[f.give] || 0));
}

/** 交換的「給出 ➜ 換到」與試算文字（數量輸入時只更新這一塊） */
export function exchangeSwap(g, f) {
  const need = exchangeNeed(g, f);
  const none = '<div class="st-cell mq-c mq-ph"><span>點 ② 選材料</span></div>';
  return `<div class="mq-swap">${f.give ? goodCell(f.give, { action: 'bmExNone', n: `−${need.toLocaleString()}` }) : none}<b>➜</b>${goodCell(f.want, { action: 'bmExNone', n: `+${(f.get || 0).toLocaleString()}` })}</div>${f.give ? exchangePreview(g, f) : ''}`;
}

/** 🔄 交換：用倉庫裡的零件或布料換成想要的材料 */
function exchangeHtml(ui) {
  const g = ui.game;
  const bm = g.blackMarket;
  const sup = g.state.supplies || {};
  const f = ui.bmEx || (ui.bmEx = { cat: 'part', tier: 1, want: null, give: null, get: 0 });
  const cell = (k, action, sel) => goodCell(k, { action, data: { key: k }, sel, n: formatNumber(sup[k] || 0) });
  // 固定順序（階級高的在前，再依價值、名稱），不依倉庫數量排序，交換後順序不會跳動；兩排的排法一致
  const exOrder = (a, b) => SUPPLIES[b].tier - SUPPLIES[a].tier || EXCHANGE.value[b] - EXCHANGE.value[a] || supplyOrder(a, b);
  const wants = Object.keys(EXCHANGE.value).filter((k) => bm.exchangeable(k) && SUPPLIES[k].cat === f.cat && SUPPLIES[k].tier === f.tier).sort(exOrder);
  // 只列出倉庫裡有的材料（沒有的不列，清單才不會太長）
  const gives = f.want ? bm.exchangeSources(f.want).filter((k) => sup[k] > 0).sort(exOrder) : [];
  const detail = f.want ? `<aside class="cg-detail mq-d"><div class="bmx-preview">${exchangeSwap(g, f)}</div>
      ${f.give ? `${qtyRow('bmExQty', f.get || 0, { max: exchangeMax(g, f), hard: 99999 })}${btn('🔄 交換', 'bmExDo', {}, { cls: 'btn-primary', disabled: !exchangeReady(g, f) })}` : ''}</aside>` : emptyDetail('先點 ① 選想換到的材料');
  return `<div class="cg-lay st-lay mq-lay"><div class="mq-col">
      <div class="mq-f"><b>① 想換到</b><div class="chips mq-fc">${catChips([['part', '零件'], ['fabric', '布料']], f.cat, 'bmExCat')}${catChips([1, 2, 3, 4].map((t) => [t, `★${t}`]), f.tier, 'bmExTier')}</div></div>
      ${wants.length ? `<div class="mq-g">${wants.map((k) => cell(k, 'bmExWant', f.want === k)).join('')}</div>` : '<p class="muted">這一階沒有可以交換的材料。</p>'}
      ${f.want ? `<b class="mq-h">② 用什麼換</b>${gives.length ? `<div class="mq-g">${gives.map((k) => cell(k, 'bmExGive', f.give === k)).join('')}</div>` : '<p class="muted">倉庫裡沒有可以拿來換的材料。</p>'}` : ''}
    </div>${detail}</div>`;
}

/** ✨ 特殊品：常駐販售、不佔每輪購買額度、每天限購（台灣時間 00:00 重置） */
function specialHtml(ui) {
  const g = ui.game;
  const rb = g.rebirth;
  const left = rb.bmLeft();
  const afford = g.state.player.coins >= LOCK_ITEM.bmPrice;
  return `<div class="bm-sp-item">
      <div class="bm-sp-ic">${LOCK_ITEM.icon}</div>
      <div class="bm-sp-mid"><b class="bm-sp-nm">${LOCK_ITEM.name}</b>
        <small class="muted block">持有 ${rb.locks()}${helpQ('在「脫胎換骨還你漂漂重生器」超渡倖存者時，鎖住 1 種素質不改變（每鎖 1 種消耗 1 個）。', 'bm-lock')}</small>
        <span class="bm-sp-lim">今日已買 ${rb.bmBoughtToday()} / ${LOCK_ITEM.bmDaily}</span></div>
      ${btn(`💰${formatNumber(LOCK_ITEM.bmPrice)} 購買`, 'bmSpBuy', {}, { cls: 'bm-sp-buy', disabled: !left || !afford, title: !left ? '今天已經買滿了' : !afford ? '金錢不足' : '' })}
    </div>
    <div class="bm-sp-item soon"><div class="bm-sp-ic">❔</div><div class="bm-sp-mid"><b class="muted">更多特殊品敬請期待</b><small class="muted block">之後新增的稀有道具也會放在這一區</small></div></div>`;
}

/** 購買特殊品的確認視窗（選擇數量） */
function openSpecialBuy(ui) {
  const g = ui.game;
  const rb = g.rebirth;
  const body = () => {
    const left = rb.bmLeft();
    const max = Math.min(left, Math.floor((g.state.player.coins || 0) / LOCK_ITEM.bmPrice));
    const opts = Array.from({ length: Math.max(0, max) }, (_, i) => i + 1)
      .map((n) => btn(`${n} 個（💰${formatNumber(n * LOCK_ITEM.bmPrice)}）`, 'spQty', { n }, { cls: 'btn-sm' })).join('');
    return `<p>${LOCK_ITEM.icon} <b>${LOCK_ITEM.name}</b>：每個 💰${formatNumber(LOCK_ITEM.bmPrice)}・今天還能買 ${left} 個・你的金錢 💰${formatNumber(g.state.player.coins)}</p>
      <div class="btn-row">${opts || '<span class="muted">金錢不足或今天已經買滿了</span>'}</div>`;
  };
  ui.modal.open({
    title: '✨ 購買特殊品',
    body: body(),
    onAction: (action, data, m) => {
      if (action !== 'spQty') return;
      ui.result(rb.buyLocks(Number(data.n)));
      m.close();
      ui.refresh(true);
    },
  });
}

/** 黑市分頁的操作；處理了回傳 true */
export function blackMarketAction(ui, action, data) {
  const g = ui.game;
  const bm = g.blackMarket;
  if (action === 'bmGearInfo') {
    // 彈出完整能力
    const it = bm.shelf(Date.now()).find((x) => x.kind === 'gear' && x.item.id === data.id)?.item || g.equipment.getItem(data.id);
    if (it) ui.modal.open({ title: it.name, body: itemCard(it) });
    return true;
  }
  if (action === 'bmView') {
    ui.bmView = data.v;
    if (data.v === 'buy') bm.refresh().then(() => ui.refresh(true));
    return true;
  }
  if (action === 'bmBuy') {
    if (ui.bmBusy) return true;
    ui.bmBusy = data.id;
    bm.buy(data.id).then((r) => { ui.bmBusy = null; ui.result(r); ui.refresh(true); });
    return true;
  }
  if (action === 'bmPick') { ui.bmPick = data.id; return true; }
  if (action === 'bmPickSell') { ui.bmSel = data.id; return true; }
  if (action === 'bmSellCat') { ui.bmSellCat = data.v; ui.bmSearch = ''; ui.bmSel = undefined; return true; }
  if (action === 'bmSellQ') {
    const { max } = sellInfo(g, data.kind, data.key);
    const n = Math.min(max, ui.bmQty?.[data.key] ?? max);
    ui.result(data.kind === 'r' ? bm.sellResource(data.key, n) : bm.sell(data.key, n));
    if (ui.bmQty) delete ui.bmQty[data.key];
    return true;
  }
  if (action === 'bmSpBuy') { openSpecialBuy(ui); return true; }
  const f = ui.bmEx || (ui.bmEx = { cat: 'part', tier: 1, want: null, give: null, get: 0 });
  if (action === 'bmExCat') { f.cat = data.v; f.want = null; f.give = null; f.get = 0; return true; }
  if (action === 'bmExTier') { f.tier = Number(data.v); f.want = null; f.give = null; f.get = 0; return true; }
  if (action === 'bmExWant') { f.want = data.key; f.give = null; f.get = 0; return true; }
  if (action === 'bmExGive') {
    f.give = data.key;
    // 預設換 1 個（材料不夠時為 0）
    f.get = Math.min(1, exchangeMax(g, f));
    return true;
  }
  if (action === 'bmExDo') {
    if (!exchangeReady(g, f)) return true;
    const r = ui.result(bm.exchange(f.give, f.want, exchangeNeed(g, f)));
    if (r?.ok !== false) f.get = Math.min(f.get || 0, exchangeMax(g, f));
    return true;
  }
  if (action === 'bmSellItem') { ui.result(bm.sellItem(data.id)); return true; }
  if (action === 'bmSellCommon') {
    if (confirm('確定賣出倉庫裡所有未上鎖的劣質與一般裝備？')) ui.result(bm.sellCommonGear());
    return true;
  }
  return false;
}
