import { UPGRADE_CARDS, STAR_UP, starMul } from '../config/casino.js';
import { RARITIES } from '../config/equipment.js';
import { escapeHtml } from '../utils/dom.js';
import { btn, helpRow } from './components.js';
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
      <small class="muted block">${isV ? '升星後拆解載具不會退還卡片。' : '升過星的裝備會自動上鎖；拆解或丟棄不會退還卡片。'}升級卡可在「市場 → 地下賭場 → 🎟️ 兌換所」換取。</small>`}
      ${isV ? '' : moveHtml(g, t)}`;
  };
  ui.modal.open({
    title: isV ? '⭐ 載具升星' : '⭐ 裝備升星',
    body: body(),
    live: body,
    onAction: (action, data, m) => {
      if (action === 'moveStar') {
        const t = get();
        const to = g.equipment.getItem(data.to);
        if (!t || !to || !confirm(`把「${t.name}」的 ★${t.star} 轉移到「${to.name}」，花費 💰${g.casino.moveCost(t).toLocaleString()}？${to.star ? `（「${t.name}」會換成 ★${to.star}）` : `（「${t.name}」會變回 ★0）`}`)) return;
        ui.result(g.casino.moveStars(t.id, to.id));
        g.changed?.();
        m.update?.(body());
        ui.refresh(true);
        return;
      }
      if (action !== 'starUp') return;
      ui.result(g.casino.starUp(get(), isV));
      g.changed?.();
      m.update?.(body());
      ui.refresh(true);
    },
  });
}

/** 星級轉移：同部位、星數較少的裝備（基底戰力較高的排前面） */
function moveHtml(g, t) {
  const cs = g.casino;
  if (!(t.star > 0)) return '';
  const cost = cs.moveCost(t);
  const base = cs.basePower(t);
  const list = cs.moveTargets(t).sort((a, b) => cs.basePower(b) - cs.basePower(a)).slice(0, 8);
  const rows = list.map((i) => {
    const bp = cs.basePower(i);
    const who = g.equipment.equippedBy(i.id);
    return `<div class="su-mv"><span class="grow"><b style="color:${RARITIES[i.rarity]?.color}">${escapeHtml(i.name)}</b>${starTag(i.star)} <small class="muted">Lv${i.level}${who ? `・${escapeHtml(who.name)} 裝備中` : ''}</small><small class="block">基底戰力 ${bp.toLocaleString()} ${bp > base ? `<b class="pos">▲ 比目前高 ${(bp - base).toLocaleString()}</b>` : `<span class="muted">（目前 ${base.toLocaleString()}）</span>`}</small></span>${btn(`轉移 💰${cost.toLocaleString()}`, 'moveStar', { to: i.id }, { cls: 'btn-xs', disabled: g.state.player.coins < cost })}</div>`;
  }).join('');
  return `<h4 class="su-h">🔁 星級轉移 <small class="muted">每顆星 💰${(cost / t.star).toLocaleString()}，共 💰${cost.toLocaleString()}</small></h4>
    ${rows || '<small class="muted block">沒有同部位、星數較少的裝備可以轉移。</small>'}
    ${helpRow('把這件的星級轉給同部位、星數較少的裝備（兩件星數互換），不用重新花卡片。', '轉移說明')}`;
}

/**
 * v19.16：快速換裝＋星級轉移。換上倉庫裡的裝備並把星級轉過去比較強時，
 * 先詢問一次（可勾選以後自動轉移）；沒有建議就直接快速換裝。
 */
export function smartQuickEquip(ui, svId, label = '') {
  const g = ui.game;
  const cs = g.casino;
  const done = (moved) => {
    const r = g.equipment.quickEquip(svId);
    const extra = moved?.n ? `（已轉移 ${moved.n} 件星級，💰${moved.cost.toLocaleString()}）` : '';
    const msg = r.ok ? `${label}${r.msg}${extra}` : r.reason;
    if (r.ok && r.warn) ui.toastEl.show(msg, 'warn', 6000);
    else ui.result(r.ok ? { ...r, msg } : r);
    g.changed?.();
    ui.refresh(true);
  };
  const plan = cs.quickMovePlan(svId);
  if (!plan.length) { done(); return; }
  const settings = g.state.settings || (g.state.settings = {});
  if (settings.autoMoveStar) { done(cs.applyMovePlan(plan)); return; }
  const total = plan.reduce((a, m) => a + m.cost, 0);
  const rows = plan.map((m) => {
    const a = g.equipment.getItem(m.from);
    const b = g.equipment.getItem(m.to);
    return `<div class="su-mv"><span class="grow"><small class="muted">${escapeHtml(a.name)}${starTag(a.star)} → </small><b style="color:${RARITIES[b.rarity]?.color}">${escapeHtml(b.name)}</b>${starTag(b.star)}<small class="block">戰力 <b class="pos">+${m.gain.toLocaleString()}</b>・★${m.star} 轉移 💰${m.cost.toLocaleString()}</small></span></div>`;
  }).join('');
  const short = g.state.player.coins < total;
  ui.modal.open({
    title: '⚡ 快速換裝',
    body: `<p>倉庫有基底更好的裝備，把星級轉移過去後會更強：</p>${rows}
      <p class="su-total">合計 💰${total.toLocaleString()}${short ? ' <span class="neg">（金錢不足，會略過付不起的）</span>' : ''}</p>
      <label class="su-auto"><input type="checkbox" id="su-auto"> 以後自動轉移，不再詢問（可在設定關閉）</label>
      <div class="btn-row">${btn(`⭐ 轉移並換裝（💰${total.toLocaleString()}）`, 'qeMove', {}, { cls: 'btn-primary' })}${btn('只換裝', 'qePlain', {}, { cls: 'btn-ghost' })}</div>`,
    onAction: (action, data, m, el) => {
      if (action !== 'qeMove' && action !== 'qePlain') return;
      if (action === 'qeMove' && (el?.ownerDocument || document).getElementById('su-auto')?.checked) settings.autoMoveStar = true;
      m.close?.();
      ui.modal.close?.();
      done(action === 'qeMove' ? cs.applyMovePlan(plan) : null);
    },
  });
}

/** 全員換裝：在家的人一次換好；有星級可以轉移時先詢問（已設定自動轉移就直接執行） */
export function quickEquipAll(ui) {
  const g = ui.game;
  const done = (moves) => {
    const r = g.equipment.quickEquipAll(moves);
    if (r.ok && r.warn) ui.toastEl.show(r.msg, 'warn', 6000);
    else ui.result(r);
    g.changed?.();
    ui.refresh(true);
  };
  const moves = g.casino.allMovePlan();
  if (!moves.length) { done(); return; }
  const settings = g.state.settings || (g.state.settings = {});
  if (settings.autoMoveStar) { done(moves); return; }
  const n = moves.reduce((a, x) => a + x.plan.length, 0);
  const total = moves.reduce((a, x) => a + x.plan.reduce((t, m) => t + m.cost, 0), 0);
  const short = g.state.player.coins < total;
  ui.modal.open({
    title: '⚡ 全員換裝',
    body: `<p>有 <b>${moves.length}</b> 人可以把 <b>${n}</b> 件裝備的星級轉移到基底更好的裝備，換上後會更強。</p>
      <p class="su-total">合計 💰${total.toLocaleString()}${short ? ' <span class="neg">（金錢不足，會略過付不起的）</span>' : ''}</p>
      <label class="su-auto"><input type="checkbox" id="su-auto"> 以後自動轉移，不再詢問（可在設定關閉）</label>
      <div class="btn-row">${btn(`⭐ 轉移並換裝（💰${total.toLocaleString()}）`, 'qeMove', {}, { cls: 'btn-primary' })}${btn('只換裝', 'qePlain', {}, { cls: 'btn-ghost' })}</div>`,
    onAction: (action, data, m, el) => {
      if (action !== 'qeMove' && action !== 'qePlain') return;
      if (action === 'qeMove' && (el?.ownerDocument || document).getElementById('su-auto')?.checked) settings.autoMoveStar = true;
      m.close?.();
      ui.modal.close?.();
      done(action === 'qeMove' ? moves : []);
    },
  });
}
