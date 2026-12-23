import { helpQ } from './components.js';
import {
  COLLECT, COLLECT_BUILDINGS, COLLECT_TIERS, collectiblesOf, collectFxText,
} from '../config/collectibles.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { glyphIcon } from './badgeIcons.js';

/** v19.3：蒐集品圖示（沒找到的顯示剪影） */
export function collectIcon(c, px = 34, dim = false) {
  return `<span class="cl-ic${dim ? ' dim' : ''}">${glyphIcon(COLLECT_TIERS[c.tier].color, c.icon, px, `cl${c.id}${px}`, c.tier === 'legendary' ? 'silver' : 'bronze')}</span>`;
}

/** 避難所的收藏冊分頁 */
export function collectTabHtml(ui) {
  const g = ui.game;
  const C = g.collect;
  const sum = C.summary();
  const filter = ui.colFilter || 'all';
  const groups = COLLECT_BUILDINGS.map((b) => {
    const list = collectiblesOf(b);
    const n = list.filter((c) => C.star(c.id) > 0).length;
    if (filter === 'found' && !n) return '';
    if (filter === 'missing' && n === list.length) return '';
    const full = C.setDone(b);
    const pt = POI_TYPES[b] || { name: b, icon: '🏚️' };
    const tiles = list.map((c) => {
      const s = C.star(c.id);
      const cls = { common: 'c', rare: 'r', legendary: 'l' }[c.tier];
      if (!s) return `<div class="cl-it ${cls} no" title="${COLLECT_TIERS[c.tier].name}・尚未發現"><div class="ic">${collectIcon(c, 34, true)}</div><b>？？？</b><div class="st"><i>${'★'.repeat(COLLECT.maxStar)}</i></div><small>${COLLECT_TIERS[c.tier].name}・尚未發現</small></div>`;
      return `<div class="cl-it ${cls}" title="${c.name}：${collectFxText(c, s)}（每星 ${collectFxText(c, 1).replace(c.fx.text, '').trim()}）"><div class="ic">${collectIcon(c, 34)}</div><b>${c.name}</b><div class="st">${'★'.repeat(s)}<i>${'★'.repeat(COLLECT.maxStar - s)}</i></div><small>${collectFxText(c, s)}</small></div>`;
    }).join('');
    return `<div class="cl-group ${full ? 'full' : ''}"><div class="cl-gh"><span>${pt.icon} ${pt.name} <small>${n}/${list.length}</small></span>${full ? '<span class="set">✨ 套組：多 1 種物資</span>' : '<small>集滿 3 件：多 1 種物資</small>'}</div><div class="cl-row">${tiles}</div></div>`;
  }).join('');
  const chip = (k, l) => `<button class="chip ${filter === k ? 'active' : ''}" data-action="colFilter" data-f="${k}">${l}</button>`;
  return `<h3 class="sh-title">🏆 收藏冊${helpQ(`探索搜刮建築時，有極低機率找到蒐集品；同一種建築的蒐集品，搜刮那種建築時自動生效。<br>重複找到同一件會升一星（最高 ★${COLLECT.maxStar}）；滿星後再找到改得金錢。危險的區域與少見的建築比較容易找到。蒐集品不能交易。`, 'col-intro')}</h3>
    <div class="cl-sum"><span class="pill">已收集 <b>${sum.found}</b>/${sum.total}</span><span class="pill">總星數 <b>${sum.stars}</b>/${sum.maxStars}</span><span class="pill">✨ 完成套組 <b>${sum.sets}</b>/${COLLECT_BUILDINGS.length}</span></div>
    <div class="chips">${chip('all', '全部')}${chip('found', '已收集')}${chip('missing', '未收集')}</div>
    <div class="cl-grid">${groups || '<p class="muted">沒有符合的蒐集品。</p>'}</div>`;
}

export function collectAction(ui, action, data) {
  if (action !== 'colFilter') return false;
  ui.colFilter = data.f;
  ui.refresh(true);
  return true;
}
