import { WEAPON_TRAITS } from '../config/weaponTraits.js';
import { starTag, starStats } from './cardArt.js';
import { DG_PIN_SVG } from './DungeonView.js';
import { RESOURCES, CURRENCIES } from '../config/constants.js';
import {
  RARITIES, SLOTS, AFFIXES, ITEM_TYPES, ITEM_MODELS, itemWeight,
} from '../config/equipment.js';
import { CLASSES, JOBS, xpToNext } from '../config/survivors.js';
import { GENE, GENE_COLORS } from '../config/gene.js';
import { escapeHtml } from '../utils/dom.js';
import { formatNumber, formatDuration } from '../utils/math.js';
import { canAfford, amountOf } from '../systems/costUtils.js';
import { SUPPLIES } from '../config/supplies.js';
import { iconImg, gearIcon, SLOT_ICON, badge, svIcon } from './itemIcons.js';

/** 共用 UI 片段（回傳 HTML 字串）。 */

const META = { ...RESOURCES, ...CURRENCIES, ...SUPPLIES };
/** 資源、貨幣、材料物品的名稱與圖示 */
export const metaOf = (k) => META[k] || { name: k, icon: '❔' };
/** 資源、貨幣、材料物品的行內圖示（v18.10：有新圖示就用新圖示，否則用原本的 emoji） */
export const icoOf = (k, px = 16) => iconImg(k, px, metaOf(k).icon, 'ic-inline');

export function costHtml(state, cost = {}) {
  return Object.entries(cost)
    .map(([k, v]) => {
      const have = amountOf(state, k);
      const ok = have >= v;
      const m = metaOf(k);
      // 材料物品顯示名稱，避免只看圖示分不出種類
      const label = SUPPLIES[k] ? `${icoOf(k)}${m.name}×` : icoOf(k);
      return `<span class="cost ${ok ? '' : 'lack'}" title="${m.name}（擁有 ${formatNumber(have)}）">${label}${formatNumber(v)}</span>`;
    })
    .join('');
}

/** 所需材料：每項顯示「名稱 擁有/需要」，不夠的以紅色標示 */
export function needHtml(state, cost = {}, highlight = []) {
  return Object.entries(cost)
    .map(([k, v]) => {
      const have = amountOf(state, k);
      const m = metaOf(k);
      return `<span class="need ${have >= v ? (highlight.includes(k) ? 'prev' : '') : 'lack'}" title="${m.name}：擁有 ${formatNumber(have)}，需要 ${formatNumber(v)}">${icoOf(k)} ${m.name} <b>${formatNumber(Math.floor(have))}</b>/${formatNumber(v)}</span>`;
    })
    .join('');
}

export function gainsHtml(gains = {}) {
  const parts = Object.entries(gains)
    .filter(([, v]) => Math.round(v) !== 0)
    .map(([k, v]) => `<span class="gain ${v < 0 ? 'neg' : ''}" title="${metaOf(k).name}">${icoOf(k)}${SUPPLIES[k] ? metaOf(k).name : ''}${v > 0 ? '+' : ''}${formatNumber(v)}</span>`);
  return parts.length ? parts.join('') : '<span class="muted">無</span>';
}

export const affordable = (state, cost) => canAfford(state, cost);

export function progressBar(ratio, cls = '', label = '') {
  const pct = Math.max(0, Math.min(100, ratio * 100));
  return `<div class="bar ${cls}"><div class="bar-fill" style="width:${pct}%"></div>${label ? `<span>${label}</span>` : ''}</div>`;
}

export function timerBar(startAt, endAt, now = Date.now()) {
  const ratio = (now - startAt) / Math.max(1, endAt - startAt);
  return progressBar(ratio, 'timer', formatDuration(endAt - now));
}

export function rarityTag(rarity) {
  const r = RARITIES[rarity] || RARITIES.common;
  return `<span class="rarity r-${rarity}" style="--rc:${r.color}">${r.name}</span>`;
}

/** 素質（該品級範圍內的位置），例如「素質 132%（精良 120–145%）」 */
export function qualityTag(item) {
  if (!item.quality) return '';
  const r = RARITIES[item.rarity];
  const pos = Math.max(0, Math.min(1, (item.quality / 100 - r.min) / (r.max - r.min)));
  return `<span class="quality" title="${r.name}素質範圍 ${Math.round(r.min * 100)}–${Math.round(r.max * 100)}%">素質 ${item.quality}%<i style="--p:${Math.round(pos * 100)}%"></i></span>`;
}

const STAT_FMT = {
  atk: ['攻擊', (v) => Math.round(v)], def: ['防禦', (v) => Math.round(v)], hp: ['生命', (v) => Math.round(v)],
  crit: ['暴擊', (v) => `${(v * 100).toFixed(1)}%`], critDmg: ['暴傷', (v) => `+${(v * 100).toFixed(0)}%`],
  dodge: ['閃避', (v) => `${(v * 100).toFixed(1)}%`], atkSpeed: ['攻速', (v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))],
  lootBonus: ['搜刮', (v) => `+${(v * 100).toFixed(0)}%`],
  lifeSteal: ['吸血', (v) => `${(v * 100).toFixed(1)}%`],
  exploreSpeed: ['探索速度', (v) => `+${(v * 100).toFixed(1)}%`],
  carry: ['運載', (v) => `+${v}`],
  slots: ['背包格', (v) => `+${v}`],
};

export function statLine(stats) {
  return Object.entries(stats)
    .filter(([k]) => STAT_FMT[k])
    .map(([k, v]) => `<span>${STAT_FMT[k][0]} ${STAT_FMT[k][1](v)}</span>`)
    .join('');
}

/**
 * 與目前裝備比較：列出所有能力（含附加詞條）的差異，較好▲綠、較差▼紅。
 * @param {object} game
 * @param {object} item 候選裝備
 * @param {object|null} cur 目前的裝備
 */
export function compareHtml(game, item, cur, { who = null, delta = null } = {}) {
  const a = game.equipment.itemStats(item);
  const b = cur ? game.equipment.itemStats(cur) : {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => STAT_FMT[k]);
  const rows = keys.map((k) => {
    const d = (a[k] || 0) - (b[k] || 0);
    if (Math.abs(d) < 1e-9) return '';
    const [name, f] = STAT_FMT[k];
    const good = k === 'weight' ? d < 0 : d > 0;
    return `<span class="${good ? 'pos' : 'neg'}">${name} ${d > 0 ? '▲' : '▼'}${f(Math.abs(d))}</span>`;
  }).filter(Boolean);
  // v15.13：有指定倖存者時顯示「對他的戰力變化」（含職業技能、研究加成），否則比較裝備本身的戰力
  const pd = delta ?? ((item.power || 0) - (cur?.power || 0));
  const head = who != null ? `⚔️ 對 ${escapeHtml(who)} 戰力` : '戰力';
  return `<div class="compare"><b class="${pd >= 0 ? 'pos' : 'neg'} ${who != null ? 'cmp-who' : ''}">${head} ${pd >= 0 ? '▲' : '▼'}${Math.abs(pd)}</b>${rows.join('') || '<span class="muted">能力相同</span>'}</div>`;
}

/** 能力範圍（最小值～最大值） */
export function statRangeLine(range) {
  return Object.entries(range)
    .filter(([k]) => STAT_FMT[k])
    .map(([k, [a, b]]) => {
      const [name, f] = STAT_FMT[k];
      return `<span>${name} ${a === b ? f(a) : `${f(a)}～${f(b)}`}</span>`;
    })
    .join('');
}

/** 詞條素質：數值落在該品級可擲出範圍內的位置（0～100%） */
export function affixQuality(item, { id, value }) {
  const a = AFFIXES[id];
  const r = RARITIES[item.rarity];
  if (!a || !r) return null;
  const base = a.value + (a.perLevel || 0) * ((item.level || 1) - 1);
  if (!(base > 0) || r.max <= r.min) return null;
  return Math.round(Math.max(0, Math.min(1, (value / base - r.min) / (r.max - r.min))) * 100);
}

/** 附加詞條（裝備欄）：數值與素質，滿素質（100%）才以金色底標示 */
export function affixChips(item) {
  return (item.affixes || []).map((af) => {
    const a = AFFIXES[af.id];
    if (!a) return '';
    const { value } = af;
    const v = a.pct ? `${(value * 100).toFixed(1)}%` : value < 1 ? value.toFixed(2) : Math.round(value);
    const q = affixQuality(item, af);
    return `<span class="affix-chip ${q === 100 ? 'max' : ''}">✦ ${a.name.replace('%', '')} +${v}${q != null ? `<small>素質 ${q}%</small>` : ''}</span>`;
  }).join('');
}

export function affixLines(item) {
  return item.affixes
    .map(({ id, value }) => {
      const a = AFFIXES[id];
      const v = a.pct ? `${(value * 100).toFixed(1)}%` : value < 1 ? value.toFixed(2) : Math.round(value);
      return `<li>+${v} ${a.name.replace('%', '')}</li>`;
    })
    .join('');
}

/** 遠程武器特性：只標圖示與名稱（不增加版面高度）；help 時加問號，點開才顯示說明 */
export function weaponTag(type, help = false) {
  const w = WEAPON_TRAITS[type];
  if (!w) return '';
  return `<span class="wt-tag" title="${w.desc}">${w.icon}${w.name}</span>${help ? helpQ(`<b>${w.icon} ${w.name}</b>：${w.desc}`, `wt-${type}`) : ''}`;
}

export function itemCard(item, {
  actions = '', equippedBy = null, compact = false, carrier = null, ammoWarn = null,
} = {}) {
  if (!item) return '';
  const r = RARITIES[item.rarity];
  return `
  <div class="item-card r-${item.rarity} ${compact ? 'compact' : ''} ${ammoWarn ? 'noammo' : ''}" style="--rc:${r.color}">
    <div class="item-head">
      <span class="item-icon" style="--rc:${r.color}">${gearIcon(item, 36, ITEM_MODELS[item.model]?.icon || ITEM_TYPES[item.type]?.icon || '❔')}</span>
      <div class="item-title">
        <b>${escapeHtml(item.name)}</b>${starTag(item.star)}${item.locked ? ` ${lockIc(item)}` : ''}${compact ? weaponTag(item.type) : ''}${ammoWarn ? ` <span class="ammo-badge">⚠️ ${ammoWarn.level === 'low' ? '彈藥不足' : '無彈藥'}</span>` : ''}
        <small>${rarityTag(item.rarity)} ${ITEM_TYPES[item.type]?.name || ''}${item.tier ? ` T${item.tier}` : ''} · Lv${item.level} · 戰力 ${item.power} · ⚖️${itemWeight(item)} ${compact ? '' : qualityTag(item)}${compact ? '' : weaponTag(item.type, true)}</small>
      </div>
    </div>
    ${compact ? '' : `<div class="stat-line">${statLine(starStats(item))}</div>
    ${item.affixes.length ? `<ul class="affixes">${affixLines(item)}</ul>` : ''}`}
    ${ammoWarn ? `<small class="neg block">需要${escapeHtml(ammoWarn.name)}：${ammoWarn.level === 'low' ? '不夠一場戰鬥使用' : '沒有彈藥時戰鬥只能用近戰武器'}</small>` : ''}
    ${equippedBy ? `<div class="equipped-by">已裝備：${escapeHtml(equippedBy.name)}</div>` : carrier ? `<div class="equipped-by">🎒 ${escapeHtml(carrier.name)} 攜帶中</div>` : ''}
    ${actions ? `<div class="btn-row">${actions}</div>` : ''}
  </div>`;
}

/** 瞭望塔標示：在塔上（棕色）或設定了但待命（灰色） */
export function towerTag(game, sv) {
  if (!game.shelter.garrisonOf(sv.id)) return '';
  return game.shelter.onTower(sv.id) ? '<span class="tag tw-tag">🛖 瞭望塔</span>' : '<span class="tag tw-tag off">🛖 瞭望塔待命</span>';
}

/** 外出中的倖存者正在做什麼（依所在隊伍的任務類型） */
const OUT_LABELS = {
  rally: '🚩 集結中', raid: '⚔️ 攻打中', pvp: '⚔️ 突襲中', infect: '☣️ 淨化中', assist: '🛡️ 協防中', intercept: '🎯 攔截中', hunt: '🧟 獵殺中',
};
export function outLabel(game, sv) {
  const ex = (game.state.expeditions || []).find((e) => e.memberIds?.includes(sv.id));
  if (sv.dungeon && !ex) return `<span class="dg-ic-inline">${DG_PIN_SVG}</span>副本中`;
  return OUT_LABELS[ex?.kind] ? flagText(OUT_LABELS[ex.kind]) : `${badge('sts', 'out', 14, '')} 探索中`;
}

/** v19.7：基因改造星星（顏色代表改造次數） */
export function geneStar(game, sv) {
  const n = game.survivors.geneStars(sv);
  return n ? `<i class="gene-st${n >= GENE.maxStars ? ' max' : ''}" style="color:${GENE_COLORS[n]}" title="基因改造 ${n}/${GENE.maxStars}：全能力 +${Math.round(GENE.statPct * n * 100)}%">★</i>` : '';
}

export function survivorStatus(game, sv, now = Date.now(), { job = true } = {}) {
  const tags = [];
  const death = game.survivors.deathCountdown(sv, now);
  if (death != null) tags.push(`<span class="tag tag-red blink">${badge('sts', 'death', 14, '⚰️')} ${formatDuration(death)} 後死亡</span>`);
  if (sv.severe) tags.push(`<span class="tag tag-red">${badge('sts', 'severe', 14, '🩸')} 重傷</span>`);
  if (game.survivors.isStarving()) tags.push(`<span class="tag tag-red">${badge('sts', 'starving', 14, '🍽️')} 飢餓</span>`);
  if (sv.status === 'exploring') tags.push(`<span class="tag tag-blue">${outLabel(game, sv)}</span>`);
  else if (sv.geneJob) tags.push(`<span class="tag tag-gene">🧬 基因改造中（${sv.geneJob.to - 1}/${GENE.maxStars} → ${sv.geneJob.to}/${GENE.maxStars}）・剩 ${formatDuration(Math.max(0, sv.geneJob.endAt - now))}</span>`);
  else if (job && !sv.severe) tags.push(`<span class="tag">${badge('job', JOBS[sv.job] ? sv.job : 'idle', 14, JOBS[sv.job]?.icon || '')} ${JOBS[sv.job]?.name || '閒置'}</span>`);
  // 副本：今天已報名（還沒結算）
  const dg = !sv.dungeon && game.dungeon?.signedDungeon(sv.id, now);
  if (dg && !game.dungeon.state.sign[`${dg}-${game.dungeon.constructor.dayKey(now)}`]?.settled) tags.push(`<span class="tag tag-dg" title="今天報名地下感染區，17:50 鎖定"><span class="dg-ic-inline">${DG_PIN_SVG}</span>副本${game.dungeon.isLocked(sv, now) ? '・已鎖定' : ''}</span>`);
  const tw = towerTag(game, sv);
  if (tw) tags.push(tw);
  return tags.length || job ? `<span class="tags">${tags.join('')}</span>` : '';
}

/** 生命條（重傷時顯示脫離重傷的門檻） */
export function hpBar(game, sv) {
  const max = game.survivors.maxHp(sv);
  const hp = game.survivors.hpOf(sv);
  const cls = sv.severe || hp / max < 0.3 ? 'danger' : 'hp';
  return progressBar(hp / max, cls, `❤️ ${Math.floor(hp)}/${max}${sv.severe ? '（30% 脫離重傷）' : ''}`);
}

export function survivorCard(game, sv, { actions = '', selected = false } = {}) {
  const cls = CLASSES[sv.classId];
  const s = game.survivors.stats(sv);
  const r = sv.isLeader ? { color: '#ffd54f' } : RARITIES[sv.rarity] || RARITIES.common;
  return `
  <div class="sv-card r-${sv.rarity} ${sv.severe ? 'severe' : ''} ${selected ? 'selected' : ''}" style="--cc:${cls.color};--rc:${r.color}">
    <div class="sv-head">
      <span class="sv-icon">${svIcon(game, sv, 38, '')}</span>
      <div class="sv-title">
        <b>${escapeHtml(sv.name)}${sv.isLeader ? ' 👑' : ''}${geneStar(game, sv)}</b>
        <small>${sv.isLeader ? '' : rarityTag(sv.rarity)} ${game.survivors.className(sv)} Lv${sv.level} · 戰力 ${s.power} · 成長 ×${game.survivors.growthMul(sv)}</small>
      </div>
    </div>
    <div class="sv-status">${survivorStatus(game, sv)}</div>
    ${hpBar(game, sv)}
    ${progressBar(sv.xp / xpToNext(sv.level), 'xp', `XP ${sv.xp}/${xpToNext(sv.level)}`)}
    ${(() => {
    // 負重狀況
    const load = Math.floor(game.survivors.bagLoad(sv));
    const cap = game.survivors.bagCap(sv);
    return progressBar(cap ? load / cap : 0, load >= cap ? 'danger' : 'load', `🎒 負重 ${load}/${cap}・格子 ${game.equipment.bagSlotsUsed(sv)}/${game.equipment.bagSlotCap(sv)}`);
  })()}
    <div class="stat-line">${statLine({ hp: s.hp, atk: s.atk, def: s.def, crit: s.crit, dodge: s.dodge })}<span>攻速 ${s.atkSpeed}</span></div>
    ${actions ? `<div class="btn-row">${actions}</div>` : ''}
  </div>`;
}

export function slotName(slot) {
  return `${iconImg(SLOT_ICON[slot], 16, SLOTS[slot].icon, 'ic-inline')} ${SLOTS[slot].name}`;
}

export function btn(label, action, data = {}, { cls = '', disabled = false, title = '' } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(v)}"`).join(' ');
  return `<button class="btn ${cls}" data-action="${action}" ${attrs} ${disabled ? 'disabled' : ''} ${title ? `title="${escapeHtml(title)}"` : ''}>${label}</button>`;
}

/** 集結戰旗小圖示（紫底金框＋金旗，與地圖上的集結圖示相同；不用表情符號，各種手機顯示一致） */
export function rallyFlag(size = 16) {
  return `<svg class="rally-flag" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#311b92" stroke="#ffd54f" stroke-width="2.5"/><path d="M8 5v14" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M9 5h9l-2.6 3.5L18 12H9z" fill="#ffd54f"/></svg>`;
}

/** 文字中的 🚩（集結）換成集結戰旗小圖示；傳入的字串必須已經過 escapeHtml */
export function flagText(html, size = 14) {
  return String(html).replace(/🚩/g, rallyFlag(size));
}

/** v19.5：待收容殭屍的殭屍頭數字徽章（數字在臉上，與寵物掌印分開顯示） */
export function zombieBadge(n) {
  return `<svg viewBox="0 0 26 24" aria-hidden="true"><path d="M5 9 Q5 2 13 2 Q21 2 21 9 L21 17 Q21 22 13 22 Q5 22 5 17 Z" fill="#8bc34a" stroke="#1b2e12" stroke-width="1"/><path d="M5 8 Q9 3 13 6 Q17 3 21 8 L21 5 Q17 1 13 2 Q9 1 5 5 Z" fill="#4e342e"/><path d="M15 3 l1 3 M17 3 l0 3" stroke="#1b2e12" stroke-width=".8"/></svg><b>${Math.min(99, n)}</b>`;
}

/** v19.2：待收養寵物的掌印數字徽章（數字在掌心） */
export function pawBadge(n) {
  const c = (x, y) => `<circle cx="${x}" cy="${y}" r="3" fill="#ffb300" stroke="#3e2723" stroke-width="1"/>`;
  return `<svg viewBox="0 0 26 24" aria-hidden="true"><ellipse cx="13" cy="15" rx="8" ry="7" fill="#ffb300" stroke="#3e2723" stroke-width="1"/>${c(4.5, 7.5)}${c(10, 3.6)}${c(16, 3.6)}${c(21.5, 7.5)}</svg><b>${Math.min(99, n)}</b>`;
}

// ---------- v19.17：說明問號（點開才顯示說明，一次只開一個，重繪時保持展開） ----------
const HELP = { key: null, dx: 0 };
const helpKey = (html) => {
  const t = String(html).replace(/<[^>]+>/g, '').replace(/[\d,.%+\-−×]+/g, '#').slice(0, 60);
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return `h${(h >>> 0).toString(36)}`;
};
/** v19.23：卡片上的上鎖小圖示（裝備、寵物、殭屍、載具共用） */
export const lockIc = (x) => (x?.locked ? '<i class="lk-ic" title="已上鎖">🔒</i>' : '');

/** 說明問號：html＝點開後顯示的說明；key 不給時依說明文字（忽略數字）自動產生 */
/** v19.36：新取得、還沒查看的小標記 */
export const NEW_N = '<i class="new-n" title="有新的，還沒查看">N</i>';

export function helpQ(html, key = '', label = '') {
  const k = key || helpKey(html);
  const open = HELP.key === k;
  const st = open && HELP.dx ? ` style="--dx:${HELP.dx}px"` : '';
  return `<details class="help-q${label ? ' lbl' : ''}"${open ? ' open' : ''}><summary aria-label="說明" data-k="${k}">${label ? `<i>?</i>${label}` : '?'}</summary><div class="help-tip"${st}>${html}</div></details>`;
}
/** 沒有標題可以掛的說明段落：一顆「? 說明」小膠囊，點開才顯示 */
export const helpRow = (html, label = '說明', key = '') => `<div class="help-row">${helpQ(html, key, label)}</div>`;
/** 全域：記住哪個問號展開、超出畫面右側時改往左展開、點其他地方收起 */
export function bindHelpQ(root = document) {
  root.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.classList?.contains('help-q')) return;
    const k = d.querySelector('summary')?.dataset.k;
    if (d.open) {
      HELP.key = k;
      root.querySelectorAll('details.help-q[open]').forEach((x) => { if (x !== d) x.open = false; });
      // 說明框超出畫面左右時往內推（重繪後沿用同樣的位移）
      const tip = d.querySelector('.help-tip');
      if (tip) {
        tip.style.removeProperty('--dx');
        const r = tip.getBoundingClientRect();
        const W = document.documentElement.clientWidth;
        let dx = 0;
        if (r.right > W - 8) dx = W - 8 - r.right;
        if (r.left + dx < 8) dx = 8 - r.left;
        HELP.dx = Math.round(dx);
        if (HELP.dx) tip.style.setProperty('--dx', `${HELP.dx}px`);
      }
    } else if (HELP.key === k) {
      HELP.key = null;
    }
  }, true);
  root.addEventListener('click', (e) => {
    if (!HELP.key || e.target.closest?.('details.help-q')) return;
    HELP.key = null;
    root.querySelectorAll('details.help-q[open]').forEach((x) => { x.open = false; });
  });
}
