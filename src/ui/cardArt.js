import { tunedStats } from '../config/weaponTraits.js';
import { UPGRADE_CARDS, STAR_UP, GENE_STAR_COLORS, starMul } from '../config/casino.js';

/** v19.16：升級卡的卡片造型（兌換所、卡片蒐集冊、小瑪莉中獎特效共用） */
export function upgradeCard(key, { dim = false } = {}) {
  const c = UPGRADE_CARDS[key];
  if (!c) return '';
  const v = key === 'vehicle';
  return `<div class="tcard ${v ? 'v' : ''} ${dim ? 'dim' : ''}"><div class="tc-in"><div class="tc-top">UPGRADE</div><div class="tc-art">${c.icon}</div><div class="tc-nm">${c.name}升級卡</div><div class="tc-sub">${v ? '所有載具通用' : '裝備強化'}</div><div class="tc-st">★ +${Math.round(STAR_UP.pct * 100)}%</div></div></div>`;
}

/** 裝備／載具的星星（顏色與倖存者基因改造相同） */
export function starTag(n) {
  const k = Number(n) || 0;
  return k > 0 ? `<i class="gene-st${k >= STAR_UP.max ? ' max' : ''}" style="color:${GENE_STAR_COLORS[k]}" title="升星 ${k}/${STAR_UP.max}：全能力 +${Math.round(STAR_UP.pct * k * 100)}%">★</i>` : '';
}

/** 裝備基礎數值加上星級加成（顯示用） */
export function starStats(item) {
  const base = tunedStats(item?.type, item?.stats);
  if (!(item?.star > 0)) return base;
  const m = starMul(item.star);
  return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, typeof v === 'number' ? +(v * m).toFixed(4) : v]));
}
