import { escapeHtml } from '../utils/dom.js';
import { SUPPLIES } from '../config/supplies.js';
import { RESOURCES } from '../config/constants.js';
import { DG_CORES } from '../config/dungeons.js';
import { RARITIES, ITEM_TYPES, ITEM_MODELS } from '../config/equipment.js';
import { iconImg, gearIcon } from './itemIcons.js';
import { lockIc } from './components.js';

/** v19.23：市場各分頁共用的小零件（子分頁列、圖示格、詳細卡、數量列） */
const TIER_COLOR = ['#78909c', '#90a4ae', '#66bb6a', '#42a5f5', '#ab47bc', '#ffa726'];

export const goodMeta = (key) => SUPPLIES[key] || RESOURCES[key] || DG_CORES[key] || { name: key, icon: '📦' };

/** 子分頁列：分頁在左，狀態文字與問號說明在右 */
export const subTabs = (list, cur, action, right = '') => `<div class="mq-sub"><div class="chips mq-subl">${list.map(([v, t]) => `<button class="${v === cur ? 'on' : ''}" data-action="${action}" data-v="${v}">${t}</button>`).join('')}</div>${right ? `<em>${right}</em>` : ''}</div>`;

/** 分類列（手機版可左右滑） */
export const catChips = (list, cur, action) => list.map(([v, t]) => `<button class="chip ${v === cur ? 'active' : ''}" data-action="${action}" data-v="${v}">${t}</button>`).join('');

/** 圖示格的外框 */
export const cellBox = ({
  action, data = {}, color, sel, off, tl = '', n = '', icon, name, price = '', title = '',
}) => `<button class="st-cell mq-c ${sel ? 'sel' : ''} ${off ? 'off' : ''}" style="--rc:${color}" data-action="${action}" ${Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(String(v))}"`).join(' ')} title="${escapeHtml(title || name)}">${tl ? `<i class="st-tl">${tl}</i>` : ''}${n !== '' ? `<b>${n}</b>` : ''}${icon}<span>${escapeHtml(name)}</span>${price ? `<span class="mq-pr">${price}</span>` : ''}</button>`;

/** 材料、基礎物資、副本核心的圖示格 */
export const goodCell = (key, o) => {
  const m = goodMeta(key);
  return cellBox({
    color: m.color || TIER_COLOR[m.tier] || TIER_COLOR[0], tl: m.tier ? `★${m.tier}` : '', icon: iconImg(key, 32, m.icon), name: m.name, ...o,
  });
};

export const itemIc = (it, size = 32) => gearIcon(it, size, ITEM_MODELS[it.model]?.icon || ITEM_TYPES[it.type]?.icon || '❔');

/** 裝備的圖示格 */
export const gearCell = (it, o) => cellBox({
  color: (RARITIES[it.rarity] || RARITIES.common).color, n: it.level, tl: lockIc(it), icon: itemIc(it), name: it.name, ...o,
});

/** 詳細卡上方：圖示、名稱、說明 */
export const detailTop = (icon, name, sub) => `<div class="cg-top">${icon}<div class="grow"><b>${name}</b><small>${sub}</small></div></div>`;
export const emptyDetail = (text) => `<aside class="cg-detail mq-d mq-none">${text}</aside>`;

/** 數量：拉桿與輸入框（兩個連動，data-role 相同） */
export const qtyRow = (role, n, { min = 0, max = 1, hard = max, attrs = '' } = {}) => `<div class="mq-q"><input type="range" min="${min}" max="${Math.max(min, max)}" value="${Math.min(n, Math.max(min, max))}" data-role="${role}" ${attrs} aria-label="數量" ${max <= min ? 'disabled' : ''}><input type="number" inputmode="numeric" min="${min}" max="${hard}" value="${n}" data-role="${role}" ${attrs} aria-label="數量"></div>`;

/** 拉桿與輸入框連動（輸入其中一個時更新另一個） */
export function syncQty(target) {
  target.closest('.mq-q')?.querySelectorAll('input').forEach((x) => { if (x !== target) x.value = target.value; });
}

/** 決定目前選取的項目：第一次自動選第一個；選的東西賣完或下架後不自動換成別的，避免連點誤買誤賣 */
export function pickOf(cur, keys) {
  if (cur === undefined) return keys.length ? keys[0] : undefined;
  return keys.includes(cur) ? cur : null;
}
