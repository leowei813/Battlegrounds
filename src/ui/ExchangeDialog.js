import { escapeHtml } from '../utils/dom.js';
import { RESOURCE_KEYS } from '../config/constants.js';
import { SUPPLIES, SUPPLY_KEYS, SUPPLY_CATS } from '../config/supplies.js';
import {
  MAX_LISTING_QTY, MAX_LISTING_PRICE, listingEnd, goodName, goodIcon, listingName, isSingle,
} from '../systems/MarketSystem.js';
import { formatDuration, formatNumber } from '../utils/math.js';
import { DG_CORES, DG_CORE_KEYS, DG_GEAR } from '../config/dungeons.js';
import {
  btn, metaOf, itemCard, helpQ,
} from './components.js';
import { iconImg, petIcon, gearIcon } from './itemIcons.js';
import {
  subTabs, catChips, cellBox, goodCell, gearCell, goodMeta, itemIc, detailTop, emptyDetail, qtyRow, syncQty, pickOf,
} from './marketParts.js';
import { RARITIES, ITEM_TYPES, ITEM_MODELS } from '../config/equipment.js';
import { PET_SPECIES, petRarityColor, petRarityName } from '../config/pets.js';
import { amountOf } from '../systems/costUtils.js';
import { TRADE_POST } from '../config/broadcast.js';
import { CommissionSystem } from '../systems/CommissionSystem.js';
import { petCard } from './petCards.js';

/** 剩餘時間：超過 1 天只寫天數 */
const leftText = (ms) => (ms >= 86400000 ? `${Math.floor(ms / 86400000)} 天` : formatDuration(Math.max(0, ms)));

/** 一筆刊登或收購單：圖示、名稱、說明、價格、按鈕 */
const line = ({
  icon, name, color = '', sub, price, per = '', act = '', info = '', cls = '',
}) => `<div class="mq-r ${cls}"${info ? ` data-action="exInfo" data-id="${info}"` : ''}>${icon}<span class="mq-nm"><b${color ? ` style="color:${color}"` : ''}>${name}</b><small>${sub}</small></span><span class="mq-p">${price}${per ? `<small>${per}</small>` : ''}</span><span class="mq-ra">${act}</span></div>`;

/** 刊登內容的圖示、名稱、顏色、補充說明 */
/** 設計圖：顯示要製作的裝備，右下角加上 📜 */
const bpIc = (bp) => {
  const dg = DG_GEAR[bp.model];
  const md = ITEM_MODELS[bp.model];
  return `<span class="mq-bp">${gearIcon(dg ? { dg: bp.model, slot: dg.slot } : { model: bp.model, type: md?.type }, 32, '📜')}<i>📜</i></span>`;
};
function goodsOf(g, d) {
  if (d.item) {
    const r = RARITIES[d.item.rarity] || RARITIES.common;
    return { icon: itemIc(d.item), name: escapeHtml(d.item.name), color: r.color, note: `Lv${d.item.level}・戰力 ${d.item.power}` };
  }
  if (d.bp) {
    const i = g.equipment.blueprintInfo(d.bp) || { name: d.bpName || '設計圖', label: '', color: '#90a4ae' };
    return { icon: bpIc(d.bp), name: escapeHtml(i.name), color: i.color, note: escapeHtml(i.label) };
  }
  if (d.pet) {
    const sp = PET_SPECIES[d.pet.species];
    return { icon: petIcon(d.pet, 32, sp?.icon || '🐾'), name: `${petRarityName(d.pet.rarity)} ${sp?.name || '寵物'}「${escapeHtml(d.pet.name)}」`, color: petRarityColor(d.pet.rarity), note: `Lv${d.pet.level || 1}` };
  }
  return { icon: iconImg(d.key, 32, goodIcon(d.key)), name: goodName(d.key), note: '' };
}
const have = (g, k) => Math.floor(RESOURCE_KEYS.includes(k) ? g.state.resources[k] || 0 : DG_CORES[k] ? g.state.dgCores?.[k] || 0 : g.state.supplies?.[k] || 0);

/** v18.4：市場行情（其他玩家的最低賣價、最高收購價，黑市與商隊價格） */
export function quoteOf(g, key, now = Date.now()) {
  const list = (g.market?.listings(now) || []).filter((d) => d.key === key && !d.item && !d.bp);
  const sells = list.filter((d) => d.side === 'sell');
  const buys = list.filter((d) => d.side === 'buy');
  return {
    sell: sells.length ? Math.min(...sells.map((d) => d.price)) : null,
    sellN: sells.length,
    sellQty: sells.reduce((n, d) => n + (d.qty - d.filled), 0),
    buy: buys.length ? Math.max(...buys.map((d) => d.price)) : null,
    buyN: buys.length,
  };
}

/** 行情摘要（一行）：最低賣價、最高收購、黑市回收、商隊收購 */
function quoteText(g, key, now) {
  const q = quoteOf(g, key, now);
  const out = [q.sell != null ? `最低賣價 💰${q.sell.toLocaleString()}` : '沒有人在賣', q.buy != null ? `最高收購 💰${q.buy.toLocaleString()}` : '沒有人在收購'];
  if (SUPPLIES[key]) {
    out.push(`黑市回收 💰${Math.round(g.blackMarket.buybackUnit(key) * 100) / 100}`);
    if (CommissionSystem.valueOf(key) > 0 && g.caravan?.level()) out.push(`商隊約 💰${Math.round(g.caravan.unitPrice(key) * 10) / 10}`);
  }
  return out.join('・');
}

/** v18.4：商隊收購單 */
function caravanHtml(g, now) {
  const cards = g.caravan.orders(now).map((o) => {
    const sp = SUPPLIES[o.key];
    const n = Math.floor(amountOf(g.state, o.key));
    const act = o.done ? '<span class="tag tag-green">✓ 已賣</span>'
      : n >= o.qty ? btn('賣出', 'cvSell', { id: o.id }, { cls: 'btn-sm btn-primary' })
        : btn(`差 ${(o.qty - n).toLocaleString()}`, 'cvSell', { id: o.id }, { cls: 'btn-sm', disabled: true });
    return line({
      icon: iconImg(o.key, 32, sp.icon), name: `${sp.name} ×${o.qty}`, sub: `${'★'.repeat(sp.tier)}${o.done ? '' : `・有 ${n.toLocaleString()}`}`, price: `💰${o.coins.toLocaleString()}`, per: o.done ? '' : `黑市 ${Math.floor(g.blackMarket.buybackUnit(o.key) * o.qty).toLocaleString()}`, act, cls: o.done ? 'done' : '',
    });
  }).join('');
  return cards ? `<div class="mq-l">${cards}</div>` : '<p class="muted">今天沒有收購單。</p>';
}

/** 我的刊登 */
function mineHtml(ui, now) {
  const g = ui.game;
  const rows = g.market.mine().map((m) => {
    const d = m.live || m;
    const o = goodsOf(g, m);
    const pending = (d.filled || 0) - (d.paid || 0);
    const single = isSingle(m);
    const last = (d.fills || []).slice(-1)[0];
    return line({
      ...o,
      name: `${o.name}${single ? '' : ` ×${m.qty}`}`,
      sub: `${m.side === 'sell' ? '📤 賣出' : '📥 收購'}・成交 ${d.filled || 0}/${m.qty}${pending > 0 ? `・待收 ${pending}` : ''}・${d.status === 'open' ? `剩 ${leftText(listingEnd(d) - now)}` : '已結束'}${last ? `・🤝 ${escapeHtml(last.name)}` : ''}`,
      price: `💰${(m.price * (single ? 1 : m.qty)).toLocaleString()}`,
      per: single ? '' : `每個 ${m.price.toLocaleString()}`,
      act: `${pending > 0 ? btn('收取', 'exCollect', { id: m.id }, { cls: 'btn-sm btn-primary', disabled: ui.exBusy }) : ''}${d.status === 'open' ? btn('下架', 'exCancel', { id: m.id }, { cls: 'btn-sm btn-ghost', disabled: ui.exBusy }) : ''}`,
    });
  }).join('');
  return `<div class="mq-right">${btn('＋ 刊登', 'exView', { v: 'post' }, { cls: 'btn-sm btn-primary' })}</div>${rows ? `<div class="mq-l">${rows}</div>` : '<p class="muted">目前沒有刊登。</p>'}`;
}

/** 這筆刊登目前最多能買（或賣給對方）幾個 */
function dealMax(g, d) {
  const left = d.qty - d.filled;
  if (d.side === 'buy') return Math.min(left, have(g, d.key));
  const n = Math.floor(g.state.player.coins / Math.max(1, d.price));
  return Math.min(isSingle(d) ? 1 : left, n);
}

/** 市場清單（搜尋時只重畫這一塊） */
export function marketList(ui, form = {}) {
  const g = ui.game;
  const mk = g.market;
  const now = Date.now();
  const side = form.mside === 'buy' ? 'buy' : 'sell';
  const q = (form.q || '').trim();
  const rows = mk.listings(now).filter((d) => d.side === side && (!q || (d.key ? goodName(d.key) : listingName(d)).includes(q))).map((d) => {
    const single = isSingle(d);
    const left = d.qty - d.filled;
    const o = goodsOf(g, d);
    const act = d.mine ? btn('下架', 'exCancel', { id: d.id }, { cls: 'btn-sm btn-ghost', disabled: ui.exBusy || !mk.state.mine[d.id] })
      : btn(side === 'sell' ? '購買' : '賣給他', 'exDeal', { id: d.id }, { cls: 'btn-sm btn-primary', disabled: dealMax(g, d) < 1 || ui.exBusy });
    const who = d.mine ? `👤 你・剩 ${leftText(listingEnd(d) - now)}` : `👤 ${escapeHtml(d.ownerName)}`;
    return line({
      ...o,
      name: `${o.name}${single ? '' : ` ×${left.toLocaleString()}`}`,
      sub: `${who}${o.note ? `・${o.note}` : ''}${side === 'buy' && !d.mine ? `・你有 ${have(g, d.key).toLocaleString()}` : ''}`,
      price: `💰${(d.price * (single ? 1 : left)).toLocaleString()}`,
      per: single ? (d.item ? 'ⓘ 能力' : d.pet ? 'ⓘ 詳細' : '設計圖') : `每個 ${d.price.toLocaleString()}`,
      act,
      info: d.item || d.pet ? d.id : '',
      cls: d.mine ? 'mine' : '',
    });
  }).join('');
  if (rows) return `<div class="mq-l">${rows}</div>`;
  return `<p class="muted">${q ? '找不到符合的刊登。' : side === 'sell' ? '目前沒有人在賣東西。' : '目前沒有人在收購。'}</p>`;
}

const POST_CATS = [['res', '基礎'], ...Object.entries(SUPPLY_CATS).map(([k, c]) => [k, c.name]), ['core', '核心']];
const POST_SINGLE = [['gear', '裝備'], ['bp', '圖紙'], ['pet', '寵物']];
/** 分類裡可以刊登的項目：材料類為代號，裝備、圖紙、寵物為物件 */
function postList(g, side, cat) {
  if (cat === 'gear') return g.equipment.storeItems().filter((i) => !i.locked && !i.bound);
  if (cat === 'bp') return g.state.inventory.blueprints.filter((b) => g.equipment.blueprintInfo(b));
  if (cat === 'pet') return (g.pets?.list || []).filter((p) => !p.owner && !p.locked);
  const keys = cat === 'res' ? RESOURCE_KEYS : cat === 'core' ? DG_CORE_KEYS : SUPPLY_KEYS.filter((k) => SUPPLIES[k].cat === cat).sort((a, b) => SUPPLIES[b].tier - SUPPLIES[a].tier);
  return side === 'sell' ? keys.filter((k) => have(g, k) > 0) : keys;
}
/** 裝備、圖紙、寵物刊登時的價格欄位、預設價格與操作 */
const SINGLE_POST = { gear: ['gearPrice', 100, 'exPostItem'], bp: ['bpPrice', 500, 'exPostBp'], pet: ['petPrice', 5000, 'exPostPet'] };

export const exchangeTotal = (f) => `總額 💰${(Math.max(0, Math.floor(Number(f.qty ?? 10) || 0)) * Math.max(0, Math.floor(Number(f.price ?? 5) || 0))).toLocaleString()}`;

/** 刊登：分類、圖示格，數量與價格在詳細卡 */
function postHtml(ui, form, now) {
  const g = ui.game;
  const mk = g.market;
  const side = form.side === 'buy' ? 'buy' : 'sell';
  const cats = side === 'sell' ? [...POST_CATS, ...POST_SINGLE] : POST_CATS;
  const cat = cats.some(([k]) => k === form.cat) ? form.cat : 'part';
  const list = postList(g, side, cat);
  const ids = list.map((x) => x.id || x);
  const sel = pickOf(form.key, ids);
  const full = mk.openCount(side) >= mk.limit();
  const o = (id) => ({ action: 'exPick', data: { key: id }, sel: id === sel });
  const single = SINGLE_POST[cat];
  const cells = list.map((x) => {
    if (cat === 'gear') return gearCell(x, o(x.id));
    if (single) { const i = goodsOf(g, { [cat]: x }); return cellBox({ ...o(x.id), color: i.color, icon: i.icon, name: cat === 'pet' ? x.name : g.equipment.blueprintInfo(x).name, tl: cat === 'pet' ? `Lv${x.level || 1}` : '' }); }
    return goodCell(x, { ...o(x), n: formatNumber(have(g, x)) });
  }).join('');
  let detail = emptyDetail(list.length ? '點一格選擇要刊登的東西' : '沒有可以刊登的東西');
  if (sel) {
    const off = { cls: 'btn-primary', disabled: full || ui.exBusy };
    if (single) {
      const x = list.find((y) => y.id === sel);
      const i = goodsOf(g, { [cat]: x });
      const [field, def, action] = single;
      const note = cat === 'gear' ? `${(RARITIES[x.rarity] || RARITIES.common).name} ${ITEM_TYPES[x.type]?.name || ''}・${i.note}` : cat === 'bp' ? `${i.note}・黑市回收 💰${g.blackMarket.blueprintBuyback(x).toLocaleString()}` : i.note;
      detail = `<aside class="cg-detail mq-d demand-form">${detailTop(i.icon, `<span style="color:${i.color}">${i.name}</span>`, note)}
        <label class="mq-price">價格 💰<input type="number" class="d-single" data-f="${field}" min="1" max="${MAX_LISTING_PRICE}" value="${form[field] ?? def}" inputmode="numeric"></label>
        <div class="mq-acts">${btn('📤 刊登賣出', action, { id: sel }, off)}${cat === 'bp' ? '' : btn('ⓘ 詳細', 'exPostInfo', { id: sel, cat })}</div></aside>`;
    } else {
      const max = side === 'sell' ? Math.min(MAX_LISTING_QTY, have(g, sel)) : 500;
      const want = Math.max(1, Math.floor(Number(form.qty ?? 10)) || 1);
      const n = side === 'sell' ? Math.min(want, max) : want;
      detail = `<aside class="cg-detail mq-d demand-form">${detailTop(iconImg(sel, 44, goodMeta(sel).icon || metaOf(sel).icon), goodName(sel), quoteText(g, sel, now))}
        ${qtyRow('exQty', n, { min: 1, max, hard: side === 'sell' ? max : MAX_LISTING_QTY, attrs: 'class="d-qty"' })}
        <label class="mq-price">單價 💰<input type="number" class="d-price" min="${side === 'buy' ? 1 : 0}" max="${MAX_LISTING_PRICE}" value="${form.price ?? 5}" inputmode="numeric"><small class="d-total">${exchangeTotal({ ...form, qty: n })}</small></label>
        ${btn(side === 'sell' ? '📤 刊登賣出' : '📥 刊登收購', 'exPost', { key: sel }, off)}</aside>`;
    }
  }
  return `<div class="mq-f">${btn('‹ 返回', 'exView', { v: 'mine' }, { cls: 'btn-xs btn-ghost' })}<div class="chips mq-fc">${catChips([['sell', '📤 賣出'], ['buy', '📥 收購']], side, 'exSide')}</div></div>
    <div class="chips mq-fc">${catChips(cats, cat, 'exCat')}</div>
    ${full ? `<p class="neg">${side === 'sell' ? '賣單' : '收購'}已達上限，升級交易所可增加。</p>` : ''}
    <div class="cg-lay st-lay mq-lay"><div class="mq-g">${cells}</div>${detail}</div>`;
}

/**
 * 交易所分頁：商隊收購、交易市場（與其他玩家即時成交）、我的刊登（含刊登）。
 * @param {{view?:string, side?:string, cat?:string, key?:string, qty?:number, price?:number, mside?:string, q?:string}} form 目前的選擇與輸入
 */
export function exchangeBody(ui, form = {}) {
  const g = ui.game;
  const mk = g.market;
  const lv = mk.level();
  if (lv < 1) return '<p class="muted">需要先在避難所建造🏪交易所，才能使用交易市場。</p>';
  const now = Date.now();
  const view = ['market', 'mine', 'post'].includes(form.view) ? form.view : 'caravan';
  const list = mk.listings(now);
  const tabs = (right) => subTabs([['caravan', `商隊 ${g.caravan?.openCount(now) || 0}`], ['market', `市場 ${list.length}`], ['mine', `我的刊登 ${mk.mine().length}`]], view === 'post' ? 'mine' : view, 'exView', right);
  if (view === 'caravan') {
    const h = Math.max(1, Math.ceil((86400000 - ((now + 8 * 3600000) % 86400000)) / 3600000));
    return tabs(`⏱ ${h} 小時內刷新${helpQ(`鐵輪商隊用高於黑市的價格收購材料，交出就拿到金錢，每天 00:00 刷新。交易所 Lv${lv}：每天 ${g.caravan.count()} 張，收購價為黑市回收價的 ×${TRADE_POST.priceMul(lv).toFixed(1)}；升級交易所，張數與收購價都會提高。收購單會優先挑你倉庫裡夠交、數量多的材料。`, 'cv-rule')}`) + caravanHtml(g, now);
  }
  const rule = helpQ(`刊登時物品（賣單）或金錢（收購）會先保管在市場上；其他玩家即時成交，對方不在線上也可以。成交的貨款或物品在你上線時自動收進倉庫。刊登 ${Math.round(mk.listingMs() / 86400000)} 天後自動下架退還（交易所等級越高越久，最多 7 天）。`, 'ex-rule');
  if (view === 'market') {
    const cnt = (s) => list.filter((d) => d.side === s).length;
    return `${tabs(rule)}${g.shared.online ? '' : '<p class="neg">目前未連線到伺服器，看不到其他玩家的刊登。</p>'}
      <div class="mq-f mq-mk"><div class="chips mq-fc">${catChips([['sell', `出售中 ${cnt('sell')}`], ['buy', `收購中 ${cnt('buy')}`]], form.mside === 'buy' ? 'buy' : 'sell', 'exMside')}</div><input type="search" placeholder="🔍 搜尋" value="${escapeHtml(form.q || '')}" data-role="exSearch" aria-label="搜尋">${btn('🔄', 'exRefresh', {}, { cls: 'btn-sm btn-ghost', title: '重新整理' })}${btn('＋ 刊登', 'exView', { v: 'post' }, { cls: 'btn-sm btn-primary' })}</div>
      <div class="mq-box">${marketList(ui, form)}</div>`;
  }
  return tabs(`賣單 ${mk.openCount('sell')}/${mk.limit()}・收購 ${mk.openCount('buy')}/${mk.limit()}${rule}`) + (view === 'post' ? postHtml(ui, form, now) : mineHtml(ui, now));
}

/** 讀取刊登詳細卡目前輸入的值 */
export function exchangeForm(root, prev = {}) {
  const f = root?.querySelector('.demand-form');
  if (!f) return prev;
  const one = f.querySelector('.d-single');
  if (one) return { ...prev, [one.dataset.f]: one.value };
  return { ...prev, qty: f.querySelector('.d-qty[type=number]')?.value ?? prev.qty, price: f.querySelector('.d-price')?.value ?? prev.price };
}

/** 購買（或賣給對方）的數量視窗；只有 1 件時直接成交 */
function openDeal(ui, id, run) {
  const g = ui.game;
  const mk = g.market;
  const d = mk.listings().find((x) => x.id === id);
  if (!d) { ui.result({ ok: false, reason: '這筆刊登已經結束了' }); return; }
  const sell = d.side === 'sell';
  const go = (n) => run(sell ? mk.buy(id, n) : mk.sellTo(id, n));
  const max = dealMax(g, d);
  if (isSingle(d) || max <= 1) { go(1); return; }
  const text = (n) => `${sell ? '購買' : '賣出'} ${n.toLocaleString()} 個　💰${(n * d.price).toLocaleString()}`;
  let n = max;
  const m = ui.modal.open({
    title: sell ? '購買' : '賣給收購者',
    body: `<div class="mq-d mq-deal">${detailTop(iconImg(d.key, 44, goodIcon(d.key)), goodName(d.key), `👤 ${escapeHtml(d.ownerName)}・每個 💰${d.price.toLocaleString()}・你有 ${have(g, d.key).toLocaleString()}`)}${qtyRow('deal', n, { min: 1, max })}${btn(text(n), 'dealGo', {}, { cls: 'btn-primary' })}</div>`,
    onAction: (a, _, h) => { if (a === 'dealGo' && n > 0) { h.close(); go(n); } },
  });
  m.body?.addEventListener('input', (e) => {
    syncQty(e.target);
    n = Math.max(0, Math.min(max, Math.floor(Number(e.target.value) || 0)));
    const b = m.body.querySelector('[data-action="dealGo"]');
    b.textContent = text(n);
    b.disabled = n < 1;
  });
}

/** 交易所分頁的操作；回傳是否處理了 */
export function exchangeAction(ui, action, data, root, form, setForm) {
  const g = ui.game;
  const mk = g.market;
  const run = (p) => {
    ui.exBusy = true;
    p.then((r) => { ui.exBusy = false; ui.result(r); ui.refresh(true); });
  };
  if (action === 'cvSell') {
    ui.result(g.caravan.sell(data.id));
    return true;
  }
  if (action === 'exRefresh') {
    mk.refresh().then(() => ui.refresh(true));
  } else if (action === 'exView') {
    setForm({ ...form, view: data.v });
    if (data.v === 'market') mk.refresh().then(() => ui.refresh(true));
  } else if (action === 'exSide') setForm({ ...form, side: data.v, key: undefined });
  else if (action === 'exCat') setForm({ ...form, cat: data.v, key: undefined });
  else if (action === 'exPick') setForm({ ...form, key: data.key });
  else if (action === 'exMside') setForm({ ...form, mside: data.v });
  else if (action === 'exInfo' || action === 'exPostInfo') {
    const d = action === 'exInfo' ? mk.listings().find((x) => x.id === data.id) : data.cat === 'pet' ? { pet: g.pets.get(data.id) } : { item: g.equipment.getItem(data.id) };
    if (d?.pet) ui.modal.open({ title: d.pet.name, body: petCard(g, d.pet) });
    else if (d?.item) ui.modal.open({ title: d.item.name, body: itemCard(d.item) });
  }
  else if (ui.exBusy && ['exPost', 'exPostItem', 'exPostBp', 'exPostPet', 'exDeal', 'exCancel', 'exCollect'].includes(action)) return true;
  else if (action === 'exPost') {
    const f = exchangeForm(root, form);
    setForm(f);
    run(mk.post({
      side: form.side === 'buy' ? 'buy' : 'sell', key: data.key, qty: f.qty, price: f.price,
    }));
  } else if (action === 'exPostItem') {
    const f = exchangeForm(root, form);
    setForm(f);
    run(mk.post({ side: 'sell', itemId: data.id, price: f.gearPrice ?? 100 }));
  } else if (action === 'exPostBp') {
    const f = exchangeForm(root, form);
    setForm(f);
    run(mk.post({ side: 'sell', bpId: data.id, price: f.bpPrice ?? 500 }));
  } else if (action === 'exPostPet') {
    const f = exchangeForm(root, form);
    setForm(f);
    run(mk.post({ side: 'sell', petId: data.id, price: f.petPrice ?? 5000 }));
  } else if (action === 'exDeal') openDeal(ui, data.id, run);
  else if (action === 'exCancel') {
    if (confirm('下架這筆刊登？未成交的部分會退還。')) run(mk.cancel(data.id));
  } else if (action === 'exCollect') run(mk.collect(data.id).then((r) => (r.ok ? { ok: true, msg: '已收取' } : r)));
  else return false;
  return true;
}
