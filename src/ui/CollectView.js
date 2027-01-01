import { helpQ, NEW_N } from './components.js';
import {
  COLLECT, COLLECT_BUILDINGS, COLLECT_TIERS, collectiblesOf, collectFxText,
} from '../config/collectibles.js';
import { POI_TYPES } from '../config/poiTypes.js';
import { glyphIcon } from './badgeIcons.js';

/** v19.3：蒐集品圖示（沒找到的顯示剪影；max：滿星時右下角加小金星；fresh：左上角加 N） */
export function collectIcon(c, px = 34, dim = false, max = false, fresh = false) {
  return `<span class="cl-ic${dim ? ' dim' : ''}${max ? ' max' : ''}${fresh ? ' fresh' : ''}">${fresh ? NEW_N : ''}${glyphIcon(COLLECT_TIERS[c.tier].color, c.icon, px, `cl${c.id}${px}`, c.tier === 'legendary' ? 'silver' : 'bronze')}</span>`;
}

/** 避難所的收藏冊分頁 */
export function collectTabHtml(ui) {
  const g = ui.game;
  const C = g.collect;
  const sum = C.summary();
  const fresh = C.fresh();
  const just = [...fresh, ...(ui.colJust || [])]; // 剛點開的那幾件：上方詳細卡片仍標 N，換看別的建築才取消
  const filter = ui.colFilter || 'all';
  const shown = COLLECT_BUILDINGS.map((b) => {
    const list = collectiblesOf(b);
    return { b, list, n: list.filter((c) => C.star(c.id) > 0).length, pt: POI_TYPES[b] || { name: b, icon: '🏚️' } };
  }).filter((x) => (filter === 'found' ? x.n > 0 : filter === 'missing' ? x.n < x.list.length : true));
  const cur = shown.find((x) => x.b === ui.colSel) || shown[0];
  const TC = { common: 'c', rare: 'r', legendary: 'l' };
  const tiles = shown.map((x) => `<button class="cl-c ${x === cur ? 'sel' : ''} ${C.setDone(x.b) ? 'full' : ''}" data-action="colSel" data-b="${x.b}" aria-pressed="${x === cur}"><span>${x.pt.icon}</span><b>${x.pt.name}</b><span class="d">${x.list.map((c) => collectIcon(c, 24, !C.star(c.id), C.star(c.id) >= COLLECT.maxStar, fresh.includes(c.id))).join('')}</span></button>`).join('');
  const item = (c) => {
    const s = C.star(c.id);
    if (!s) return `<div class="cl-it ${TC[c.tier]} no"><div class="ic">${collectIcon(c, 34, true)}</div><b>？？？</b><div class="st"><i>${'★'.repeat(COLLECT.maxStar)}</i></div><small>${COLLECT_TIERS[c.tier].name}・尚未發現</small></div>`;
    return `<div class="cl-it ${TC[c.tier]}" title="每星 ${collectFxText(c, 1).replace(c.fx.text, '').trim()}"><div class="ic">${collectIcon(c, 34, false, false, just.includes(c.id))}</div><b>${c.name}</b><div class="st">${'★'.repeat(s)}<i>${'★'.repeat(COLLECT.maxStar - s)}</i></div><small>${collectFxText(c, s)}</small></div>`;
  };
  const det = cur ? `<div class="cl-group ${C.setDone(cur.b) ? 'full' : ''}"><div class="cl-gh"><span>${cur.pt.icon} ${cur.pt.name} <small>${cur.n}/${cur.list.length}</small></span>${C.setDone(cur.b) ? '<span class="set">✨ 套組：多 1 種物資</span>' : '<small>集滿 3 件：多 1 種物資</small>'}</div><div class="cl-row">${cur.list.map(item).join('')}</div></div>` : '';
  const chip = (k, l) => `<button class="chip ${filter === k ? 'active' : ''}" data-action="colFilter" data-f="${k}">${l}</button>`;
  return `<h3 class="sh-title">🏆 收藏冊${helpQ(`探索搜刮建築時，有極低機率找到蒐集品；同一種建築的蒐集品，搜刮那種建築時自動生效。<br>重複找到同一件會升一星（最高 ★${COLLECT.maxStar}）；滿星的圖示右下角有小金星，再找到改得金錢。危險的區域與少見的建築比較容易找到。蒐集品不能交易。`, 'col-intro')}<small class="cl-ts muted">${sum.found}/${sum.total}・★${sum.stars}・套組 ${sum.sets}/${COLLECT_BUILDINGS.length}</small></h3>
    <div class="cl-sum"><span class="pill">已收集 <b>${sum.found}</b>/${sum.total}</span><span class="pill">總星數 <b>${sum.stars}</b>/${sum.maxStars}</span><span class="pill">✨ 完成套組 <b>${sum.sets}</b>/${COLLECT_BUILDINGS.length}</span></div>
    <div class="chips">${chip('all', '全部')}${chip('found', '已收集')}${chip('missing', '未收集')}</div>
    ${cur ? `${det}<div class="cl-cells">${tiles}</div>` : '<p class="muted">沒有符合的蒐集品。</p>'}`;
}

export function collectAction(ui, action, data) {
  if (action === 'colFilter') ui.colFilter = data.f;
  else if (action === 'colSel') {
    ui.colSel = data.b;
    ui.colJust = ui.game.collect.view(data.b);
  }
  else return false;
  ui.refresh(true);
  return true;
}
