import { escapeHtml } from '../utils/dom.js';
import { svIcon } from './itemIcons.js';

/** v19.27：選人用的小卡（職業圖示、名字、戰力，第二行小字）：每列數量依視窗寬度調整 */
export function svPickCard(g, sv, { action, sub = '', sel = false, off = false } = {}) {
  return `<button class="svc${sel ? ' sel' : ''}" data-action="${action}" data-sv="${sv.id}" aria-pressed="${sel}"${off ? ' disabled' : ''}>
    <span>${svIcon(g, sv, 20)}</span><b>${escapeHtml(sv.name)}</b><em>⚔️${Math.round(g.survivors.stats(sv).power).toLocaleString()}</em>
    <small>${g.survivors.className(sv)} Lv${sv.level}${sub ? `・${sub}` : ''}</small></button>`;
}
