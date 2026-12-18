import { UPGRADE_CARDS, STAR_UP, starMul } from '../config/casino.js';
import { RARITIES } from '../config/equipment.js';
import { escapeHtml } from '../utils/dom.js';
import { btn } from './components.js';
import { starTag } from './cardArt.js';

const STAT_NAMES = {
  atk: '攻擊', def: '防禦', hp: '生命', atkSpeed: '攻速', crit: '暴擊率', critDmg: '暴擊傷害', dodge: '閃避',
  lifeSteal: '吸血', lootBonus: '搜刮加成', exploreSpeed: '探索速度',
};
const PCT = new Set(['crit', 'critDmg', 'dodge', 'lifeSteal', 'lootBonus', 'exploreSpeed', 'atkSpeed']);
const fmtStat = (k, v) => (PCT.has(k) ? `${(v * 100).toFixed(1)}%` : Number.isInteger(v) ? String(v) : v.toFixed(1));

/** v19.16：升星彈窗（裝備或載具） */
export function openStarUp(ui, kind, id) {
  const g = ui.game;
  const isV = kind === 'vehicle';
  const get = () => (isV ? g.vehicles.get(id) : g.equipment.getItem(id));
  const body = () => {
    const t = get();
    if (!t) return '<p class="muted">找不到。</p>';
    const info = g.casino.starInfo(t, isV);
    const card = UPGRADE_CARDS[info.key];
    const cur = info.cur;
    const nxt = Math.min(STAR_UP.max, cur + 1);
    let rows;
    if (isV) {
      const d = g.vehicles.def(t);
      rows = [['速度', `×${(d.speed * starMul(cur)).toFixed(2)}`, `×${(d.speed * starMul(nxt)).toFixed(2)}`],
        ['運載量', Math.round(d.cargo * starMul(cur)), Math.round(d.cargo * starMul(nxt))],
        ['最大耐久', Math.round(d.durability * starMul(cur)), Math.round(d.durability * starMul(nxt))]];
    } else {
      const base = g.equipment.itemStats({ ...t, star: 0 });
      rows = Object.entries(base).filter(([k, v]) => typeof v === 'number' && v && STAT_NAMES[k]).map(([k, v]) => [STAT_NAMES[k], fmtStat(k, v * starMul(cur)), fmtStat(k, v * starMul(nxt))]);
    }
    const name = isV ? `${g.vehicles.def(t).icon} ${g.vehicles.def(t).name}` : `<b style="color:${RARITIES[t.rarity]?.color}">${escapeHtml(t.name)}</b> Lv${t.level}`;
    const pct = Math.min(100, info.max ? 100 : (info.have / info.need) * 100);
    return `<div class="su-head">${name}${starTag(cur)}<small class="muted block">${card.icon} ${card.name}・目前 ★${cur}（全能力 +${Math.round(STAR_UP.pct * cur * 100)}%）</small></div>
      ${info.max ? `<p class="pos">已經是最高 ★${STAR_UP.max}。</p>` : `
      <table class="su-tbl"><tr><td>星級</td><td>★${cur} → ${starTag(nxt)}${nxt}</td></tr>${rows.map(([n, a, b]) => `<tr><td>${n}</td><td>${a} → <b class="pos">${b}</b></td></tr>`).join('')}</table>
      <div class="su-need">需要 ${card.icon} ${card.name}升級卡 <b>${info.have} / ${info.need}</b></div>
      <div class="cs-bar"><i style="width:${pct}%"></i></div>
      ${btn(info.ok ? `⭐ 升到 ★${nxt}（用掉 ${info.need} 張）` : `卡片不足（還差 ${info.need - info.have} 張）`, 'starUp', {}, { cls: 'btn-primary su-go', disabled: !info.ok })}
      <small class="muted block">${isV ? '升星後拆解載具不會退還卡片。' : '升過星的裝備會自動上鎖；拆解或丟棄不會退還卡片。'}升級卡可在「市場 → 地下賭場 → 🎟️ 兌換所」換取。</small>`}`;
  };
  ui.modal.open({
    title: isV ? '⭐ 載具升星' : '⭐ 裝備升星',
    body: body(),
    live: body,
    onAction: (action, data, m) => {
      if (action !== 'starUp') return;
      ui.result(g.casino.starUp(get(), isV));
      g.changed?.();
      m.update?.(body());
      ui.refresh(true);
    },
  });
}
