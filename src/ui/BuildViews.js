import { FACILITIES, FACILITY_MAX_LEVEL, OUTPOST_FACILITIES, facilityBuildTime } from '../config/facilities.js';
import { DEFENSES, DEFENSE_MAX_LEVEL, defenseBuildTime } from '../config/defenses.js';
import { BUILD_QUEUE_SIZE } from '../config/constants.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import {
  btn, needHtml, timerBar, metaOf, affordable, helpQ,
} from './components.js';
import { facIcon, defIcon } from './itemIcons.js';

/**
 * 避難所「設施」「防禦」分頁（樣式前綴 .fdr-，研究頁共用）：
 * 上方小方塊總覽，點選後在同一處（手機版在下方、網頁版在右側）顯示詳細與操作。
 */

/** 方塊上放不下的名稱用短名稱，詳細區仍顯示全名 */
const SHORT_NAME = { warehouse: '消耗倉庫', rebirth: '重生器' };

const ratio = (startAt, endAt) => Math.min(1, Math.max(0, (Date.now() - startAt) / Math.max(1, endAt - startAt)));

/** 剩餘時間：第二個單位在佇列項目多時由樣式隱藏 */
const shortLeft = (ms) => formatDuration(ms).replace(/ (.+)$/, '<i> $1</i>');

/** 佇列小膠囊（手機版一行）：上面名稱、下面剩餘時間（排隊中顯示等級）；data 為點選時的操作 */
export const queueChip = (name, item, action, data) => {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${k}="${v}"`).join('');
  return `<button class="fdr-q" data-action="${action}"${attrs} style="--p:${item ? Math.round(ratio(item.startAt, item.endAt) * 100) : 0}%"><span>${name.replace(/ Lv\d+$/, '').replace(/(.{3,})精通$/, '$1')}</span><em>${item ? shortLeft(item.endAt - Date.now()) : `排 ${name.match(/Lv\d+$/)?.[0] || ''}`}</em></button>`;
};
/** 佇列清單列（網頁版右側） */
export const queueLine = (name, item, action, data, note = '') => {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${k}="${v}"`).join('');
  return `<button class="fdr-ql" data-action="${action}"${attrs} style="--p:${item ? Math.round(ratio(item.startAt, item.endAt) * 100) : 0}%"><span>${name}</span><em>${item ? formatDuration(item.endAt - Date.now()) : note}</em><span class="muted">›</span></button>`;
};
/** 方塊右上角的標記 */
export const mark = (text, cls = '') => `<i class="fdr-mk ${cls}">${text}</i>`;
/** 取消施工／研究時的退還比例（與系統的計算一致） */
export const refundPct = (item) => Math.round(90 * (1 - ratio(item.startAt, item.endAt)));

const queueName = (q) => `${(q.kind === 'facility' ? FACILITIES : DEFENSES)[q.id].name} Lv${q.targetLevel}`;
const queueSel = (q) => (q.kind === 'facility' ? { kind: 'fac', id: q.id } : { kind: 'def', id: q.slot });

function queueSide(sh, help = '') {
  const l = sh.buildQueue;
  return `<section class="fdr-d fdr-qs"><h3>🔨 施工佇列 ${l.length}/${BUILD_QUEUE_SIZE} ${help}</h3>${l.map((q) => queueLine(queueName(q), q, 'fdrSel', queueSel(q))).join('') || '<small class="muted">沒有施工中的項目</small>'}</section>`;
}

/** 施工中：進度與取消 */
function busyHtml(sh, q) {
  return `<div class="fdr-run"><small class="muted">🔨 施工中 Lv${q.targetLevel}</small>${timerBar(q.startAt, q.endAt)}</div>
    <div class="fdr-f">${btn(`取消（退 ${refundPct(q)}%）`, 'cancelBuild', { i: sh.buildQueue.indexOf(q) }, { cls: 'btn-ghost' })}</div>`;
}

export function facilitiesHtml(panel, sh) {
  const g = panel.game;
  const outpost = g.shelter.isOutpost(sh);
  const list = Object.entries(FACILITIES).filter(([id]) => !outpost || OUTPOST_FACILITIES.includes(id));
  if (!list.some(([id]) => id === panel.selFac)) panel.selFac = list[0][0];
  const tiles = list.map(([id, def]) => {
    const lv = sh.facilities[id].level;
    const m = g.shelter.isFacilityBusy(sh, id) ? mark('🔨', 'run') : g.shelter.canUpgradeFacility(sh, id).ok ? mark('▲') : '';
    return `<button class="fdr-t ${lv ? '' : 'off'} ${panel.selFac === id ? 'sel' : ''}" data-action="fdrSel" data-kind="fac" data-id="${id}" aria-pressed="${panel.selFac === id}">
      <span class="fdr-ic">${facIcon(id, 34, def.icon)}</span><b>${SHORT_NAME[id] || def.name}</b><small>${lv ? `Lv ${lv}` : '未建造'}</small>${m}</button>`;
  }).join('');

  const rates = Object.entries(g.resources.rates().net).filter(([, v]) => Math.round(v) !== 0)
    .map(([k, v]) => `${metaOf(k).name} ${v > 0 ? '+' : ''}${Math.round(v)}`).join('、');
  const help = (key) => helpQ(`▲ 可升級・🔨 施工中・虛線為尚未建造。<br>點施工中的項目可以查看進度或取消。<br><b>每小時產出</b>：${rates || '沒有產出'}`, key);
  const q = sh.buildQueue;
  return `<div class="fdr">
    <div class="fdr-top fdr-mb"><b>🔨 ${q.length}/${BUILD_QUEUE_SIZE}</b><span class="fdr-chips">${q.map((x) => queueChip(queueName(x), x, 'fdrSel', queueSel(x))).join('') || '<small class="muted">沒有施工中的項目</small>'}</span>${help('fdr-fac-m')}</div>
    <div class="fdr-two"><div class="fdr-tiles">${tiles}</div><div class="fdr-side">${facilityDetail(panel, sh, panel.selFac)}${queueSide(sh, help('fdr-fac-w'))}</div></div>
  </div>`;
}

function facilityDetail(panel, sh, id) {
  const g = panel.game;
  const def = FACILITIES[id];
  const lv = sh.facilities[id].level;
  const max = lv >= FACILITY_MAX_LEVEL;
  const q = sh.buildQueue.find((x) => x.kind === 'facility' && x.id === id);
  const check = g.shelter.canUpgradeFacility(sh, id);
  const lack = !check.ok && check.reason === '資源不足';
  const next = max ? '' : id === 'broadcast' ? panel.bcNextText(lv) : def.effectText(lv + 1);
  let foot = '';
  if (q) foot = busyHtml(sh, q);
  else if (!max) {
    foot = `<div class="needs">${needHtml(g.state, g.shelter.facilityCost(sh, id))}</div>
      <div class="fdr-f">${check.ok || lack ? '' : `<small>${escapeHtml(check.reason || '')}</small>`}${btn(check.ok ? (lv ? `升到 Lv${lv + 1}` : '建造') : lack ? '材料不足' : '無法升級', 'upgrade', { id }, { cls: check.ok ? 'btn-primary' : lack ? 'btn-lack' : '', disabled: !check.ok })}</div>`;
  }
  return `<section class="fdr-d fdr-det">
    <div class="fdr-h">${facIcon(id, 30, def.icon)}<b>${def.name}</b><span class="lv">${max ? `Lv${lv}・MAX` : lv ? `Lv${lv} → ${lv + 1}` : '未建造'}</span>${helpQ(def.desc, `fdr-fac-${id}`)}${max || q ? '' : `<span class="r">⏱ ${formatDuration(g.shelter.buildSeconds(facilityBuildTime(lv + 1)) * 1000)}</span>`}</div>
    <div class="fdr-ef">${lv ? `<i>目前</i><span>${def.effectText(lv)}</span>` : ''}${max ? '' : `<i>${lv ? '升級' : '建造'}</i><span class="n">${next}</span>`}</div>
    ${id === 'broadcast' ? `<div>${btn('📋 各級效果', 'bcLevels', {}, { cls: 'btn-xs' })}</div>` : ''}
    ${id === 'cellar' && lv > 0 ? panel.cellarNowHtml() : ''}
    ${foot}
  </section>`;
}

export function defenseHtml(panel, sh) {
  const g = panel.game;
  const siege = g.siege.of(sh.id);
  const z = g.shelter.sizeInfo(sh);
  if (!sh.defenses[panel.selSlot]) panel.selSlot = 0;
  const full = g.shelter.queueFull(sh);
  const tiles = sh.defenses.map((d, i) => {
    const q = sh.buildQueue.find((x) => x.kind === 'defense' && x.slot === i);
    const type = d.type || q?.id;
    const def = DEFENSES[type];
    let m = '';
    if (q) m = mark('🔨', 'run');
    else if (def && DEFENSES[type].stats(1).garrison && !d.garrisonId) m = mark('缺人', 'bad');
    else if (def?.power && !siege.powered()) m = mark('沒電', 'bad');
    else if (def && d.level < DEFENSE_MAX_LEVEL && !full && affordable(g.state, g.shelter.defenseCost(type, d.level + 1))) m = mark('▲');
    return `<button class="fdr-t ${def ? '' : 'off'} ${panel.selSlot === i ? 'sel' : ''}" data-action="slot" data-slot="${i}" aria-pressed="${panel.selSlot === i}">
      <span class="fdr-ic">${def ? defIcon(type, 34, def.icon) : '＋'}</span><b>${def ? def.name : '空地'}</b><small>${!def ? '可建造' : d.level ? `Lv ${d.level}` : '建造中'}</small>${m}</button>`;
  }).join('');
  const help = helpQ(`▲ 可升級・🔨 施工中・<b>缺人</b>：瞭望塔還沒設定駐守人員・<b>沒電</b>：需要發電機運轉。<br>點空地可以選擇要蓋的防禦建築。<br>${z.name}據點：防禦欄位 ${z.slots}，共可建造 ${z.total} 棟建築。`, 'fdr-def');
  return `<div class="fdr fdr-def">
    <div class="fdr-top"><span class="fdr-line"><span>防禦 DPS <b>${siege.defenseDps()}</b></span><span>欄位 <b>${sh.defenses.filter((d) => d.type).length}/${sh.defenses.length}</b></span><span class="fdr-wave">${waveShort(panel, siege)}</span></span>${help}</div>
    <div class="fdr-two"><div class="fdr-tiles">${tiles}</div><div class="fdr-side">${defenseDetail(panel, sh, panel.selSlot)}${queueSide(sh)}</div></div>
  </div>`;
}

/** 屍潮狀態的短句（只有一行的空間） */
function waveShort(panel, siege) {
  const w = siege.waveInfo();
  if (siege.quiet() || !w.active) return panel.waveText(siege);
  if (w.attacking) return `進攻中 <b>${w.wave}/${w.maxWaves}</b> 波・剩 ${w.left} 隻`;
  if (w.wave >= w.maxWaves) return '✅ 今晚已全部擊退';
  return `下一波 <b>${w.nextIn} 秒</b>（${w.wave}/${w.maxWaves}）`;
}

function defenseDetail(panel, sh, slot) {
  const g = panel.game;
  const st = g.state;
  const d = sh.defenses[slot];
  const q = sh.buildQueue.find((x) => x.kind === 'defense' && x.slot === slot);
  const empty = !d.type && !q;
  const lockOf = (t) => g.shelter.defenseLockReason(t) || g.shelter.defenseLimitReason(sh, slot, t);
  if (empty && !DEFENSES[panel.selBuild]) panel.selBuild = Object.keys(DEFENSES)[0];
  const type = empty ? panel.selBuild : d.type || q.id;
  const def = DEFENSES[type];
  const lv = empty ? 0 : d.level || 0;
  const max = lv >= DEFENSE_MAX_LEVEL;
  const s = lv ? def.stats(lv) : null;
  const n = max ? null : def.stats(lv + 1);
  const rows = [];
  const row = (label, has, f) => {
    if (!has(s || n)) return;
    const cur = s && f(s);
    const next = n && f(n);
    rows.push(`<i>${label}</i><span>${cur ?? ''}${next != null && next !== cur ? `${s ? ' ' : ''}<span class="n">${s ? '→ ' : ''}${next}</span>` : ''}</span>`);
  };
  row('傷害', (x) => x.damage, (x) => x.damage);
  row('攻速', (x) => x.fireRate && !x.garrison, (x) => `${x.fireRate}/秒`);
  row('圍牆', (x) => x.wallBonus, (x) => `+${x.wallBonus}`);
  row('駐守倍率', (x) => x.garrisonMul, (x) => `×${x.garrisonMul.toFixed(2)}`);
  if (def.power) {
    const on = g.siege.of(sh.id).powered();
    rows.push(`<i>電力</i><span class="${on ? 'pos' : 'neg'}">⚡ ${on ? '通電中' : '沒有電，需要發電機運轉（有燃料）'}</span>`);
  }

  let foot;
  if (q) foot = busyHtml(sh, q);
  else {
    const demolish = empty ? '' : btn('拆除', 'defDemolish', { slot }, { cls: 'btn-ghost' });
    if (max) foot = `<div class="fdr-f">${demolish}</div>`;
    else {
      const cost = g.shelter.defenseCost(type, lv + 1);
      const lock = empty ? lockOf(type) : '';
      const lack = !affordable(st, cost);
      const full = g.shelter.queueFull(sh);
      const can = !lock && !lack && !full;
      foot = `<div class="needs">${needHtml(st, cost)}</div>
        <div class="fdr-f">${lock ? `<small class="neg">🔒 ${lock}</small>` : full ? `<small>施工佇列已滿（${BUILD_QUEUE_SIZE}）</small>` : ''}${demolish}${btn(can ? (empty ? '建造' : `升到 Lv${lv + 1}`) : lock ? '無法建造' : lack ? '材料不足' : '佇列已滿', 'defBuild', { slot, type }, { cls: can ? 'btn-primary' : lack && !lock ? 'btn-lack' : '', disabled: !can })}</div>`;
    }
  }
  const pick = empty ? `<div class="fdr-h"><b>空地 ${slot + 1}</b><span class="r">選擇要蓋的防禦</span></div>
    <div class="fdr-tiles fdr-pick">${Object.entries(DEFENSES).map(([t, x]) => {
    const lock = lockOf(t);
    return `<button class="fdr-t ${lock ? 'off' : ''} ${t === type ? 'sel' : ''}" data-action="fdrSel" data-kind="build" data-id="${t}" aria-pressed="${t === type}"><span class="fdr-ic">${defIcon(t, 34, x.icon)}</span><b>${x.name}</b>${lock ? mark('🔒', 'lock') : ''}</button>`;
  }).join('')}</div>` : '';
  return `<section class="fdr-d fdr-det">${pick}
    <div class="fdr-h">${defIcon(type, 30, def.icon)}<b>${def.name}</b><span class="lv">${max ? `Lv${lv}・MAX` : lv ? `Lv${lv} → ${lv + 1}` : 'Lv1'}</span>${helpQ(`${def.desc}${def.limit ? `<br>每個據點限 ${def.limit} 座。` : ''}`, `fdr-def-${type}`)}${max || q ? '' : `<span class="r">⏱ ${formatDuration(g.shelter.buildSeconds(defenseBuildTime(lv + 1)) * 1000)}</span>`}</div>
    ${rows.length ? `<div class="fdr-ef">${rows.join('')}</div>` : ''}
    ${def.stats(1).garrison && lv > 0 ? garrisonHtml(panel, sh, d, slot) : ''}
    ${foot}
  </section>`;
}

/** 瞭望塔駐守人員（.def-gar-sel 的 change 由 ShelterPanel.afterRender 處理） */
function garrisonHtml(panel, sh, d, slot) {
  const g = panel.game;
  const cur = d.garrisonId ? g.survivors.get(d.garrisonId) : null;
  const ts = g.shelter.towerStatus(sh, d);
  const chip = { on: '<span class="tw-st on">🟢 在塔上</span>', standby: '<span class="tw-st off">⚪ 待命</span>' }[ts.state] || '';
  return `<div class="fdr-gar"><span class="muted">駐守</span><select class="def-gar-sel" data-slot="${slot}" aria-label="駐守人員"><option value="">${cur ? '清除設定' : '選擇駐守人員'}</option>${g.state.survivors.filter((sv) => sv.id === d.garrisonId || !sv.severe).map((sv) => `<option value="${sv.id}" ${sv.id === d.garrisonId ? 'selected' : ''}>${g.survivors.classIcon(sv)} ${escapeHtml(sv.name)}（攻擊 ${g.survivors.stats(sv).atk}）</option>`).join('')}</select>${chip}</div>
    ${cur && ts.why ? `<small class="${ts.state === 'on' ? 'pos' : 'warn-text'}">${escapeHtml(ts.why)}</small>` : ''}`;
}

/** 點選方塊後，詳細區在畫面外時捲到看得見的位置（小螢幕手機） */
export function showDetail(root) {
  root?.querySelector('.fdr-det')?.scrollIntoView({ block: 'nearest' });
}
