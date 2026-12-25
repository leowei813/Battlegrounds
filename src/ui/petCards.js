import { escapeHtml } from '../utils/dom.js';
import {
  PET, PET_SPECIES, PET_STAT_NAMES, petRarityName, petRarityColor, petXpToNext,
} from '../config/pets.js';
import { lockIc } from './components.js';
import { badge, petIcon } from './itemIcons.js';

const fmt = (k, v) => (k === 'carry' ? `+${Math.round(v)}` : `+${+(v * 100).toFixed(1)}%`);

/** 能力文字：⚔️ 攻擊 +13.2%・暴擊率 +6.1% */
export function petStatText(g, p) {
  const sp = PET_SPECIES[p.species];
  const s = g.pets.stats(p);
  return `${sp?.type === 'combat' ? '⚔️' : '🧭'} ${Object.entries(s).map(([k, v]) => `${PET_STAT_NAMES[k] || k} ${fmt(k, v)}${petAptTag(g.pets.apt(p, k))}`).join('・')}`;
}

/** v19.7：素質字母（顏色同殭屍素質） */
export const petAptTag = (a) => `<i class="zp-apt a${a}" title="素質 ${a}">${a}</i>`;

/** 技能列表 */
export function petSkillHtml(g, p, cls = 'pet-sk') {
  const sk = g.pets.skills(p);
  if (!sk.length) return `<div class="${cls} muted">優良以上才有技能</div>`;
  return sk.map((x) => `<div class="${cls}"><b>${badge('ps', x.id, 18, x.icon)} ${x.name}</b>：${escapeHtml(x.desc)}</div>`).join('');
}

/** 寵物標題：🐺 傳奇 狼「疾風」 */
export function petTitle(p) {
  const sp = PET_SPECIES[p.species];
  return `${petIcon(p, 20, sp?.icon || '🐾', 'ic-inline')} <span style="color:${petRarityColor(p.rarity)}">${petRarityName(p.rarity)} ${sp?.name || '寵物'}「${escapeHtml(p.name)}」</span>`;
}

/** 寵物卡片（寵物屋、交易所共用）；opts.xp 顯示經驗條、opts.owner 主人文字、opts.actions 按鈕 */
export function petCard(g, p, { xp = false, owner = '', actions = '', extra = '' } = {}) {
  const sp = PET_SPECIES[p.species];
  const lv = p.level || 1;
  const need = petXpToNext(lv);
  const xpPct = lv >= PET.maxLevel ? 100 : Math.min(100, Math.round(((p.xp || 0) / need) * 100));
  return `<div class="pet-card" style="--rc:${petRarityColor(p.rarity)}">
    <div class="pet-top"><span class="pet-ic">${petIcon(p, 40, sp?.icon || '🐾')}</span><div><b>${petRarityName(p.rarity)} ${sp?.name || '寵物'}「${escapeHtml(p.name)}」</b>${lockIc(p)}<small>${sp?.type === 'combat' ? '⚔️ 戰鬥型' : '🧭 探索型'}・Lv ${lv}/${PET.maxLevel}${xp && lv < PET.maxLevel ? `・經驗 ${p.xp || 0}/${need}` : ''}</small></div></div>
    ${xp ? `<div class="bar xp"><div class="bar-fill" style="width:${xpPct}%"></div></div>` : ''}
    <div class="pet-st">${petStatText(g, p)}</div>
    ${petSkillHtml(g, p)}
    ${owner ? `<div class="pet-own">${owner}</div>` : ''}${extra}
    ${actions ? `<div class="btn-row">${actions}</div>` : ''}
  </div>`;
}
