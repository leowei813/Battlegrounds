import { svPickCard } from './survivorCard.js';
import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn, metaOf, icoOf, helpQ, helpRow, needHtml, affordable } from './components.js';
import { DungeonSystem } from '../systems/DungeonSystem.js';
import {
  DUNGEONS, DUNGEON_KEYS, DG_TIME, DG_FLOORS, DG_TEAM, DG_CLASS_NOTES, DG_OBSTACLES, DG_BOSSES, DG_FINAL_SKILL, DG_DROPS,
  DG_CORES, DG_RULES, DG_GEAR, DG_SLOTS, DG_CRAFT,
} from '../config/dungeons.js';
import { CLASSES } from '../config/survivors.js';
import { SUPPLIES } from '../config/supplies.js';
import { iconImg } from './itemIcons.js';

const DAY = 24 * 3600 * 1000;
const fmt = (n) => Math.round(n || 0).toLocaleString();
const cap = (x) => String(x).charAt(0).toUpperCase() + String(x).slice(1);
const clsIcon = (c, px = 18) => iconImg(`cls${cap(c)}`, px, CLASSES[c]?.icon || '❔', 'ic-inline');
const obIcon = (ob, px = 18) => iconImg(`dgo${cap(Object.keys(DG_OBSTACLES).find((k) => DG_OBSTACLES[k] === ob) || '')}`, px, ob.icon, 'ic-inline');
const coreIcon = (k, px = 18) => iconImg(k, px, DG_CORES[k]?.icon || '', 'ic-inline');
const bossIcon = (dg, f, px = 18) => (DG_BOSSES[f] ? iconImg(`dgb${f}`, px, DG_BOSSES[f].icon, 'ic-inline') : iconImg(`dgf${cap(dg)}`, px, DUNGEONS[dg].final.icon, 'ic-inline'));
/** 行內的副本圖示（與地圖上的入口圖示相同） */
export const dgIcon = () => `<span class="dg-ic-inline">${DG_PIN_SVG}</span>`;

/** 地下感染區圖示：地裂獸口（v18.9 改為和道具圖示同風格） */
export const DG_PIN_SVG = iconImg('dungeon', 48, '🕳️', 'dg-svg');

/** 今天（結算後到隔天 00:00 前）要顯示在地圖左上角的報名紀錄 */
export function hudRecords(g, now = Date.now()) {
  return Object.values(g.dungeon.state.sign).filter((r) => !r.cancelled && now >= r.day0 && now < r.day0 + DAY + DG_TIME.open)
    .sort((a, b) => DUNGEON_KEYS.indexOf(a.dg) - DUNGEON_KEYS.indexOf(b.dg));
}

/**
 * 一筆報名目前的狀態（資訊框與詳細資訊共用）。
 * @returns {{tag:string, cls:string, sub:string, floor:string, time:string, inf:number|null, hp:number|null, run?:object, i?:number}}
 */
export function statusOf(g, rec, now = Date.now()) {
  const t = DungeonSystem.times(rec.day0);
  const data = g.dungeon.data(rec.dg, rec.day);
  const n = (data?.list || []).length;
  const base = {
    floor: `—/${DG_FLOORS}`, time: '', inf: null, hp: null, sub: '',
  };
  if (rec.settled && rec.excluded === 'nomed') return { ...base, floor: '—', tag: '無法出擊', cls: 't-fail', sub: '重傷且倉庫沒有藥品，今天無法參加' };
  if (rec.excluded === 'nomed') return { ...base, floor: '—', tag: '無法出擊', cls: 't-fail', sub: '重傷且倉庫沒有藥品，今天無法參加' };
  const short = cntHtml(n, now);
  if (now < t.close) return { ...base, floor: short, tag: '已報名', cls: 't-sign', sub: `目前 ${n} 人報名・17:40 截止，18:00 開打` };
  if (now < t.lock) return { ...base, floor: short, tag: '已截止', cls: 't-sign', sub: `${n} 人報名・17:50 鎖定、18:00 開打` };
  if (now < t.start) {
    const gp = DungeonSystem.groupsOf(data);
    const me = g.dungeon.myId();
    if (gp.cancelled) return { ...base, floor: '—', tag: '無法出擊', cls: 't-cancel', sub: '沒有人可以出擊，開打時取消' };
    const gi = gp.groups.findIndex((x) => x.some((e) => e.p === me));
    const size = gi >= 0 ? gp.groups[gi].length : 0;
    // 超過 8 人（分成兩團以上）才顯示第幾團
    const team = gp.groups.length > 1 ? `第 ${gi + 1} 團 ${size} 人` : `${size} 人`;
    if (now < t.depart) return { ...base, floor: team, tag: '🔒 已鎖定', cls: 't-lock', sub: `${team}・17:55 出發集結` };
    return { ...base, floor: team, tag: '集結中', cls: 't-gather', sub: `前往副本入口・${team}・剩 ${formatDuration(t.start - now)} 開打` };
  }
  const mine = g.dungeon.myRun(rec);
  if (!mine) return { ...base, tag: '同步中', cls: 't-sign', sub: '正在讀取副本資料…' };
  if (mine.cancelled) return { ...base, floor: '—', tag: '今日取消', cls: 't-cancel', sub: '沒有人可以出擊・倖存者已回到避難所，沒有扣除任何東西' };
  if (mine.out || mine.missing) return { ...base, floor: '—', tag: '無法出擊', cls: 't-fail', sub: '鎖定時重傷且藥品不足，今天無法參加' };
  const { run, i } = mine;
  const shown = DungeonSystem.revealed(run, now);
  const last = run.floors[shown - 1];
  const out = {
    ...base, run, i, inf: last?.inf2 ?? last?.inf ?? 0, hp: last ? last.hp?.[i] ?? null : 100,
  };
  if (now >= run.endAt) {
    const clear = run.result === 'clear';
    const rw = run.rewards[i];
    return {
      ...out, tag: clear ? '🏆 通關' : '失敗', cls: clear ? 't-win' : 't-fail', floor: `${run.endFloor}/${DG_FLOORS} 層`, time: formatDuration(run.endAt - run.start),
      sub: clear ? `${rw.bps.length ? '✨ 拿到圖紙！' : ''}點這裡看副本報告` : `停在第 ${run.endFloor} 層・已通過的獎勵保留`, done: true,
    };
  }
  const f = DungeonSystem.floorAt(run, now);
  out.floor = `${f}/${DG_FLOORS} 層`;
  out.time = formatDuration(now - run.start);
  const sevNow = last ? last.hp?.[i] === 0 : false;
  const restJust = shown > 0 && shown % DG_RULES.restEvery === 0 && run.floors[shown - 1]?.rest && now - (run.start + shown * DG_TIME.floorMs) < 3 * 60000;
  if (sevNow) return { ...out, tag: '🩸 重傷・隨隊', cls: 't-down', sub: run.members.some((m) => m.c === 'medic') ? '下一個休息站醫生可以救回' : '隊上沒有醫生，結束前都無法救回' };
  if (restJust) {
    const r = run.floors[shown - 1].rest;
    return { ...out, tag: '⛺ 休息站', cls: 't-rest', sub: `${r.revived.length ? `救回 ${r.revived.length} 名重傷隊員・` : ''}感染 −${Math.round(r.inf[0] - r.inf[1])}` };
  }
  const bossName = DG_BOSSES[f]?.name || (f === DG_FLOORS ? DUNGEONS[rec.dg].final.name : null);
  if (bossName) return { ...out, tag: '👹 首領戰', cls: 't-boss', sub: bossName };
  return { ...out, tag: '攻略中', cls: 't-run', sub: '' };
}

/** 資訊框是否展開（v13.2：預設展開；記在設定裡） */
export const hudOpen = (g) => g.state.settings?.dgHudOpen !== false;
const foldBtn = (open) => `<span class="dg-fold" data-action="dgFold" role="button" title="${open ? '收起' : '展開'}">${open ? '▾' : '▸'}</span>`;
/** 報名人數：0 人灰色、報名中不到 3 人橘紅色、3 人以上或已截止（NPC 補滿）綠色 */
const cntHtml = (n, now = Date.now()) => `<span class="dg-cnt ${n === 0 ? 'zero' : n < DG_TEAM.min && DungeonSystem.phase(now) === 'signup' ? 'low' : 'ok'}">👥 ${n} 人</span>`;

/**
 * 地圖左上角的資訊框（v13.2：一直顯示、預設展開，列出全部地下城；沒報名的顯示報名人數，0 人也顯示）。
 * 右上角 ▸／▾ 收合。
 */
export function hudHtml(g, now = Date.now()) {
  const recs = hudRecords(g, now);
  const byDg = Object.fromEntries(recs.map((r) => [r.dg, r]));
  const open = hudOpen(g);
  const day = DungeonSystem.dayKey(now);
  const ph = DungeonSystem.phase(now);
  let total = 0;
  const rows = DUNGEON_KEYS.map((dg) => {
    const rec = byDg[dg];
    const n = (g.dungeon.data(dg, day)?.list || []).length;
    total += n;
    if (rec) {
      const st = statusOf(g, rec, now);
      return { dg, rec, st, icon: clsIcon(g.survivors.get(rec.svId)?.classId), tag: st.tag, cls: st.cls, right: st.floor };
    }
    const icon = clsIcon(DUNGEONS[dg].cls);
    if (ph === 'run') {
      // 沒報名的副本也依實際戰況顯示：全部的團都打完（通關或失敗）就顯示今日已結束，不要一直顯示攻略中到 21:00
      const res = n ? g.dungeon.results(dg, day) : null;
      if (res?.cancelled || !n) return { dg, icon, tag: '今日休息', cls: 't-cancel', right: cntHtml(n), done: true };
      if (res?.runs?.length && res.runs.every((r) => now >= r.endAt)) return { dg, icon, tag: '今日已結束', cls: 't-cancel', right: cntHtml(n), done: true };
      return { dg, icon, tag: '攻略中', cls: 't-run', right: cntHtml(n) };
    }
    if (ph === 'after') return { dg, icon, tag: n ? '今日已結束' : '今日休息', cls: 't-cancel', right: cntHtml(n) };
    return { dg, icon, tag: ph === 'signup' || ph === 'before' ? '未報名' : '未參加', cls: 't-none', right: cntHtml(n) };
  });
  const sts = rows.filter((r) => r.st).map((r) => r.st);
  const any = sts.find((x) => x.time);
  const right = any ? `⏱ ${any.time}` : ph === 'signup' ? '17:40 截止' : ph === 'closed' ? '17:50 鎖定' : ph === 'locked' || ph === 'gather' ? '18:00 開打' : ph === 'run' && !rows.every((r) => r.done || r.st?.done) ? '攻略中' : '00:00 開放報名';
  const glow = sts.some((x) => x.cls === 't-boss') ? 'boss-glow' : sts.some((x) => x.cls === 't-win') ? 'win-glow' : '';
  // 點標題列收合／展開（不會直接打開某一個副本）
  const head = `<div class="t" data-action="dgFold"><span class="dg-ic">${DG_PIN_SVG}</span>地下感染區<span class="fl">${open ? '' : `<span class="dg-sm">報名 ${recs.length}・</span>`}${right}</span>${foldBtn(open)}</div>`;
  if (!open) {
    return `<div class="dg-hud multi fold ${glow}" data-action="dgFold">${head}<div class="r sum">已報名 ${recs.length}・共 ${total} 人報名・點一下展開</div></div>`;
  }
  const html = rows.map((r) => `<div class="row ${r.rec ? 'mine' : ''}" data-action="${r.rec ? 'dgStatus' : 'dgOpen'}" data-dg="${r.dg}">${r.icon} ${escapeHtml(DUNGEONS[r.dg].short)}<span class="tag ${r.cls}">${r.tag}</span><span class="push">${r.right}</span></div>`).join('');
  return `<div class="dg-hud multi ${glow}">${head}${html}</div>`;
}

/** 時程：截止、鎖定、開打（細節收進問號），目前要等的那一格亮起 */
function timeline(now) {
  const t = DungeonSystem.times(DungeonSystem.dayStart(now));
  const steps = [[t.close, '17:40', '報名截止'], [t.lock, '17:50', '鎖定'], [t.start, '18:00', '開打']];
  const next = steps.find(([at]) => now < at);
  const cell = (x) => `<span class="${x === next ? 'n' : now >= x[0] ? 'past' : ''}"><b>${x[1]}</b>${x[2]}${x === next ? `・剩 ${formatDuration(x[0] - now)}` : now >= x[0] ? ' ✓' : ''}</span>`;
  return `<div class="dg-tm">${steps.map(cell).join('')}${helpQ(`<b>00:00</b> 開放報名<br><b>17:40</b> 報名截止<br><b>17:50</b> 鎖定倖存者：外出中自動回家、重傷自動用藥治療<br><b>17:55</b> 出發集結<br><b>18:00</b> 開始攻略，${DG_FLOORS} 層`, 'dg-time')}</div>`;
}

const ROLE = ['warrior', 'medic', 'engineer', 'scout', 'farmer'];

/** 職業燈號：有人報名就亮燈（圖示＋人數） */
function lamps(list, mini = false) {
  return ROLE.map((c) => {
    const n = list.filter((e) => e.c === c).length;
    return mini ? `<span class="${n ? 'on' : ''}" title="${CLASSES[c].name} ${n}">${clsIcon(c, 16)}</span>`
      : `<span class="dg-lamp ${n ? 'on' : ''}" title="${CLASSES[c].name}"><i>${clsIcon(c, 18)}</i><b>${n}</b></span>`;
  }).join('');
}

/** 名單：報名的玩家，加上不足 3 人時補位的 NPC（17:40 截止後才補，排在最後） */
function withNpc(data, gp, now = Date.now()) {
  const list = (data?.list || []).filter((e) => e && e.c && CLASSES[e.c]).sort((a, b) => (a.at || 0) - (b.at || 0));
  return DungeonSystem.phase(now) === 'signup' ? list : [...list, ...(gp?.groups || []).flat().filter((e) => e.npc)];
}

/** 報名名單：職業燈號＋名單（超過 8 人分成兩團以上才依團分開） */
function rosterHtml(g, data, gp) {
  const list = withNpc(data, gp);
  if (!list.length) return '';
  const me = g.dungeon.myId();
  const miss = ROLE.filter((c) => !list.some((e) => e.c === c));
  const who = (e) => `<div class="${e.p === me ? 'me' : ''}">${clsIcon(e.c)} <b>${escapeHtml(e.sn || '')}</b> <small class="muted">Lv${e.lv || '?'}${DungeonSystem.powerOf(e) ? `・戰力 ${fmt(DungeonSystem.powerOf(e))}` : ''}・${escapeHtml(e.n || '')}${e.p === me ? '（我）' : ''}</small>${e.x || (e.sev && !e.med) ? '<small class="neg">無法出擊</small>' : ''}</div>`;
  const groups = gp && !gp.cancelled && gp.groups.length > 1
    ? gp.groups.map((x, i) => `<div class="dg-grp"><h5>第 ${i + 1} 團・${x.length} 人<span class="dg-mini">${lamps(x, true)}</span></h5><div class="dg-who">${x.map(who).join('')}</div></div>`).join('')
      + (gp.out.length ? `<div class="dg-grp"><h5>無法出擊</h5><div class="dg-who">${gp.out.map(who).join('')}</div></div>` : '')
    : `<div class="dg-who">${list.filter((e) => !e.npc).map(who).join('')}</div>`;
  const npcs = list.filter((e) => e.npc);
  return `<div class="dg-roster"><div class="dg-lamps">${lamps(list)}</div>
    <small class="muted">${npcs.length ? `🤖 NPC 補位：${npcs.map((e) => `${clsIcon(e.c)} ${e.sn}`).join('、')}・戰力 ${fmt(npcs[0].pw)}` : miss.length ? `目前缺：${miss.map((c) => `${clsIcon(c)} ${CLASSES[c].name}`).join('、')}` : `五職業到齊 ✓（全隊攻擊／防禦 +${DG_RULES.all5 * 100}%）`}</small>
    ${groups}${gp && !gp.cancelled && gp.groups.length > 1 ? helpRow('分團依目前報名順序預估，17:40 截止時才確定；鎖定時無法出擊的人會被移出。', '分團說明') : ''}</div>`;
}

/** 副本資訊視窗的參與狀況（精簡）：職業燈號＋小標籤（職業・倖存者・等級・玩家），超過 8 人時依團分排 */
function rosterMiniHtml(g, data, gp) {
  const list = withNpc(data, gp);
  if (!list.length) return '';
  const me = g.dungeon.myId();
  const chip = (e) => `<span class="dg-chip ${e.p === me ? 'me' : e.npc ? 'npc' : ''}">${clsIcon(e.c)} <b>${escapeHtml(e.sn || '')}</b> <small class="muted">Lv${e.lv || '?'}・${escapeHtml(e.n || '')}${e.p === me ? '（我）' : ''}</small></span>`;
  const rows = gp && !gp.cancelled && gp.groups.length > 1
    ? gp.groups.map((x, i) => `<div class="dg-chips"><small class="dg-gl">第 ${i + 1} 團</small>${x.map(chip).join('')}</div>`).join('')
    : `<div class="dg-chips">${list.map(chip).join('')}</div>`;
  return `<div class="dg-roster mini"><div class="dg-lamps">${lamps(list)}</div>${rows}</div>`;
}

/** 報名頁 */
function signupTab(g, dg, now, pick) {
  const day = DungeonSystem.dayKey(now);
  const data = g.dungeon.data(dg, day);
  const n = (data?.list || []).length;
  const rec = g.dungeon.record(dg, now);
  const ph = DungeonSystem.phase(now);
  const gp = n ? DungeonSystem.groupsOf(data) : null;
  const groups = gp && !gp.cancelled && gp.groups.length > 1 ? `（${gp.groups.map((x, i) => `第 ${i + 1} 團 ${x.length}/${DG_TEAM.max}`).join('、')}）` : '';
  const active = rec && !rec.cancelled ? rec : null;
  const cards = g.state.survivors.map((sv) => {
    const other = g.dungeon.signedDungeon(sv.id, now);
    const mine = active?.svId === sv.id;
    const sub = sv.isLeader ? '指揮官不能參加' : mine ? '✓ 已報名' : other ? `已報名${escapeHtml(DUNGEONS[other].short)}` : sv.severe ? '🩸 重傷，自動用藥' : '';
    return svPickCard(g, sv, { action: 'dgPick', sub, sel: mine || (!active && pick === sv.id), off: !mine && (sv.isLeader || !!other || !!active || ph !== 'signup') });
  }).join('');
  const to = !active && ph === 'signup' ? g.survivors.get(pick) : null;
  const ok = to && !to.isLeader && !g.dungeon.signedDungeon(to.id, now);
  const foot = active
    ? (ph === 'signup' ? btn('取消報名', 'dgCancel', { dg }, { cls: 'btn-ghost' }) : '')
    : ph === 'signup' ? btn(ok ? `報名：${escapeHtml(to.name)}` : '請選一名倖存者', 'dgSign', { dg, sv: ok ? to.id : '' }, { cls: 'btn-primary', disabled: !ok })
      : btn('不在報名時間', 'dgSign', {}, { disabled: true });
  return `${timeline(now)}
    <div class="kv"><span>👥 已報名 <b>${n}</b> 人${groups}</span>${active ? '<span class="pos">今日已報名 ✓</span>' : `<small class="muted">選一名倖存者${helpQ('每個副本每天一次；同一名倖存者一天只能參加一個副本。<br>17:40 截止時不足 3 人，由 NPC 補滿 3 人：職業隨機、能力是參賽隊員的平均。<br>建議：隊伍裡沒有醫生時幾乎無法通關；五種職業都有時全隊攻擊／防禦 +10%。', 'dg-pick')}</small>`}</div>
    ${rosterHtml(g, data, gp)}
    ${g.shared.online ? '' : '<p class="neg">目前沒有連線到伺服器，只能看到自己的報名。</p>'}
    <div class="svc-grid">${cards}</div>${foot ? `<div class="pick-foot svc-foot">${foot}</div>` : ''}`;
}

/** 職業說明頁 */
export function classTab() {
  const rows = ['warrior', 'medic', 'engineer', 'scout', 'farmer'].map((c) => {
    const ob = Object.values(DG_OBSTACLES).find((o) => o.cls === c);
    return `<div class="dg-cls"><b>${clsIcon(c)} ${CLASSES[c].name}</b><div>${DG_CLASS_NOTES[c]}</div><small class="muted">處理障礙：${obIcon(ob)} ${ob.name}・沒有時：<span class="neg">${ob.fail}</span></small></div>`;
  }).join('');
  return `${rows}<p class="muted small">五職業齊全：全隊攻擊／防禦 +${DG_RULES.all5 * 100}%、獎勵 +${DG_RULES.all5 * 100}%。
    副本規則：吸血效果只剩 ${DG_RULES.lifeStealMul * 100}%；首領戰最長 ${DG_RULES.bossMaxSec / 60} 分鐘；感染每 10 點全隊攻擊／防禦 −${DG_RULES.infStatPer10 * 100}%，滿 100 全隊撤退。
    每 ${DG_RULES.restEvery} 層一個休息站；第 5、10、15 層有精英首領，第 20 層是最終首領。
    戰鬥中重傷的人會跟著隊伍前進（重傷期間不計經驗與獎勵），首領戰只要有參與就有首領獎勵；副本中重傷不會扣經驗。</p>`;
}

/** 獎勵頁 */
function rewardTab(g, dg) {
  const d = DUNGEONS[dg];
  const core = DG_CORES[d.core];
  const bpm = 1 + g.research.bonus('blueprintPct');
  const rows = Object.entries(DG_DROPS).map(([f, x]) => {
    const name = DG_BOSSES[f]?.name || d.final.name;
    return `<tr><td>第 ${f} 層・${bossIcon(dg, f)} ${escapeHtml(name)}</td><td>${Math.round(x.core * 100)}%（${x.coreN[0] === x.coreN[1] ? x.coreN[0] : `${x.coreN[0]}～${x.coreN[1]}`} 個）</td><td>${(x.bp * bpm * 100).toFixed(1)}%</td></tr>`;
  }).join('');
  const gear = DG_SLOTS.map((s) => `<span class="dg-name">${escapeHtml(DG_GEAR[`${dg}_${s}`].name)}</span>`).join('、');
  return `<p>每層通關：經驗、金錢、一般材料（偵察兵多一個隱藏房間；有農夫時全隊物資 +${DG_RULES.farmerLoot * 100}%）。</p>
    <table class="dg-tbl"><tr><th>首領</th><th>${coreIcon(d.core)} ${core.name}</th><th>📜 副本圖紙</th></tr>${rows}</table>
    ${helpRow('圖紙機率已套用你的研究「圖紙蒐集」。每位參加者各自擲。', '掉落說明')}
    <p>副本裝備（${clsIcon(d.cls)} ${CLASSES[d.cls].name}專用、製作後綁定）：${gear}</p>
    ${helpRow(`需要 ${DG_CRAFT.bench} 級工作台、圖紙、${core.name}、金錢與大量材料；圖紙與核心材料可以在交易市場交易。`, '製作條件')}`;
}

/** 今日紀錄頁：逐層紀錄（已公布的部分） */
function todayTab(g, dg, now) {
  const rec = g.dungeon.record(dg, now);
  if (!rec) return '<p class="muted">今天沒有參加這個副本。</p>';
  const mine = now >= DungeonSystem.times(rec.day0).start ? g.dungeon.myRun(rec) : null;
  if (!mine?.run) return `<p class="muted">${statusOf(g, rec, now).sub || '還沒開打。'}</p>`;
  return floorsHtml(g, dg, mine.run, DungeonSystem.revealed(mine.run, now), null);
}

/** 點副本圖示：報名畫面 */
export function openDungeon(ui, dg, tab0 = 'sign') {
  const g = ui.game;
  let tab = tab0;
  let busy = false;
  let pick = null;
  const body = () => {
    const now = Date.now();
    const d = DUNGEONS[dg];
    const tabs = [['sign', '報名'], ['cls', '職業說明'], ['reward', '獎勵'], ['today', '今日紀錄']]
      .map(([k, l]) => `<button class="chip ${tab === k ? 'active' : ''}" data-action="dgTab" data-t="${k}">${l}</button>`).join('');
    const content = tab === 'cls' ? classTab() : tab === 'reward' ? rewardTab(g, dg) : tab === 'today' ? todayTab(g, dg, now) : signupTab(g, dg, now, pick);
    // v15.15：上一個／下一個副本（手機版也可以左右滑動）
    const i = DUNGEON_KEYS.indexOf(dg);
    const prev = DUNGEON_KEYS[(i - 1 + DUNGEON_KEYS.length) % DUNGEON_KEYS.length];
    const next = DUNGEON_KEYS[(i + 1) % DUNGEON_KEYS.length];
    const arrow = (t, d2) => btn(t, 'dgNav', { d: d2 }, { cls: 'btn-sm btn-ghost dg-arrow', title: DUNGEONS[d2].name });
    return `<div class="dg-head">${arrow('‹', prev)}${dgIcon()}<b>地下感染區</b><span class="grow"></span><small class="muted">${i + 1} / ${DUNGEON_KEYS.length}</small>${arrow('›', next)}</div><p class="muted">產出 ${clsIcon(d.cls)} ${CLASSES[d.cls].name}副本裝備・${DG_FLOORS} 層・每天 18:00 開打</p><div class="chips">${tabs}</div>${content}`;
  };
  g.shared.list('dg', 5).then(() => ui.refresh(true)).catch(() => {});
  const go = (m, to) => {
    if (!DUNGEONS[to] || to === dg) return;
    dg = to;
    const h = m.el.querySelector('.modal-head h3');
    if (h) h.textContent = DUNGEONS[dg].name;
    m.update(body());
    m.body.scrollTop = 0;
  };
  const modal = ui.modal.open({
    title: DUNGEONS[dg].name,
    wide: true,
    body: body(),
    live: body,
    onAction: (action, data, m) => {
      if (action === 'dgNav') { go(m, data.d); return; }
      if (action === 'dgTab') tab = data.t;
      if (action === 'dgPick') pick = data.sv;
      if (action === 'dgSign' && data.sv && !busy) {
        busy = true;
        g.dungeon.signup(dg, data.sv).then((r) => { busy = false; ui.result(r); m.update(body()); ui.refresh(true); });
      }
      if (action === 'dgCancel' && !busy && confirm('取消今天的報名？')) {
        busy = true;
        g.dungeon.cancel(dg).then((r) => { busy = false; ui.result(r); m.update(body()); ui.refresh(true); });
      }
      m.update(body());
    },
  });
  // 手機版：左右滑動切換上一個／下一個副本（在可左右捲動的表格或頁籤上滑動不算）
  let t0 = null;
  modal.el.addEventListener('touchstart', (e) => {
    t0 = null;
    if (e.touches.length !== 1 || e.target.closest?.('.chips, .dg-tbl, .dg-scroll, input, select, textarea')) return;
    t0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now() };
    modal.holdUntil = Date.now() + 1500; // 滑動期間暫停每秒重繪
  }, { passive: true });
  // 綁在 document：視窗每秒重畫，手指下的元素被換掉時 touchend 不會冒泡到視窗
  const onEnd = (e) => {
    if (ui.modal.current !== modal) { document.removeEventListener('touchend', onEnd); return; }
    modal.holdUntil = 0;
    if (!t0) return;
    const p = e.changedTouches[0];
    const dx = p.clientX - t0.x;
    const dy = p.clientY - t0.y;
    const fast = Date.now() - t0.at < 800;
    t0 = null;
    if (!fast || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || ui.modal.current !== modal) return;
    const i = DUNGEON_KEYS.indexOf(dg);
    go(modal, DUNGEON_KEYS[(i + (dx < 0 ? 1 : -1) + DUNGEON_KEYS.length) % DUNGEON_KEYS.length]);
  };
  document.addEventListener('touchend', onEnd, { passive: true });
}

/** 隊伍表（截至已公布的層數） */
function teamTable(g, run, upto, me) {
  const fl = run.floors[Math.max(0, upto - 1)];
  const rows = run.members.map((m, i) => {
    const hp = upto ? fl?.hp?.[i] ?? 100 : 100;
    const st = upto ? fl?.st?.[i] || [0, 0, 0, 0] : [0, 0, 0, 0];
    const state = hp === 0 ? '<span class="tag t-down">重傷・隨隊</span>' : '戰鬥中';
    return `<tr class="${i === me ? 'me' : ''}"><td>${escapeHtml(m.n)}${i === me ? '（我）' : ''}</td><td>${clsIcon(m.c)} ${escapeHtml(m.sn)} <small class="muted">Lv${m.lv}</small></td>
      <td><span class="hpb"><i style="width:${hp}%;${hp < 50 ? 'background:#ffb74d' : ''}"></i></span> ${hp}%</td><td>${state}</td>
      <td class="hide-m">${fmt(st[0])}</td><td class="hide-m">${fmt(st[1])}</td><td class="hide-m">${st[2] ? fmt(st[2]) : '—'}</td><td class="hide-m">${st[3]}</td></tr>`;
  }).join('');
  return `<table class="dg-tbl"><tr><th>玩家</th><th>倖存者</th><th>生命</th><th>狀態</th><th class="hide-m">輸出</th><th class="hide-m">承傷</th><th class="hide-m">治療</th><th class="hide-m">障礙</th></tr>${rows}</table>`;
}

/** 某一層的紀錄 */
function floorHtml(g, dg, run, fl) {
  const name = (id) => escapeHtml(run.members[run.ids.indexOf(id)]?.sn || '?');
  const lines = [];
  fl.obs.forEach((o) => {
    const ob = DG_OBSTACLES[o.id];
    lines.push(o.ok ? `${obIcon(ob)} ${ob.name} → ${clsIcon(ob.cls)} ${name(o.by)} ${ob.ok}` : `${obIcon(ob)} ${ob.name} → <span class="neg">沒有可行動的${CLASSES[ob.cls].name}：${ob.fail}</span>`);
  });
  fl.events.forEach((e) => lines.push(escapeHtml(e)));
  fl.waves.forEach((w, k) => {
    const head = w.boss ? `👹 首領「${escapeHtml(w.name)}」` : `🧟 第 ${k + 1} 波：遭遇 ${w.enemies} 隻`;
    const res = w.victory ? `勝利，<span class="x">每人經驗 +${fmt(w.xpEach)}</span>（${w.sec} 秒）${w.boss ? '・參與首領戰的人都有首領獎勵' : ''}` : `<span class="neg">${w.sec >= DG_RULES.fightMaxSec - 1 ? '時間到，沒能擊敗敵人' : '全隊倒下'}</span>`;
    lines.push(`${head} → ${res}${w.downs.length ? `・<span class="neg">🩸 ${w.downs.map(name).join('、')} 重傷（隨隊前進）</span>` : ''}`);
  });
  if (fl.rest) {
    lines.push(`⛺ 休息站：${fl.rest.revived.length ? `<span class="pos">醫生救回 ${fl.rest.revived.map(name).join('、')}（恢復 ${DG_RULES.reviveHp * 100}% 生命）</span>・` : ''}全隊回復 ${Math.round(fl.rest.heal * 100)}% 生命${fl.farmer ? '（農夫在隊）' : ''}・感染 ${Math.round(fl.rest.inf[0])} → ${Math.round(fl.rest.inf[1])}${fl.rest.left.length ? `・<span class="neg">${fl.rest.left.map(name).join('、')} 仍重傷</span>` : ''}`);
  }
  const boss = fl.waves.some((w) => w.boss);
  const cls = boss ? 'boss' : fl.rest ? 'rest' : '';
  return `<details class="dg-fl ${cls}"><summary>${boss ? '👹' : fl.rest ? '⛺' : '✅'} 第 ${fl.f} 層<small class="muted">障礙 ${fl.obs.length}・戰鬥 ${fl.waves.length}・☣️ ${Math.round(fl.inf)}</small></summary><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></details>`;
}

/** 逐層紀錄 */
export function floorsHtml(g, dg, run, upto, me) {
  const list = run.floors.slice(0, upto);
  if (!list.length) return '<p class="muted">第 1 層進行中…</p>';
  return list.map((fl) => floorHtml(g, dg, run, fl)).reverse().join('');
}

/** 點資訊框：詳細資訊 */
export function openStatus(ui, dg0) {
  const g = ui.game;
  let dg = dg0;
  const body = () => {
    const now = Date.now();
    const recs = hudRecords(g, now);
    const rec = recs.find((r) => r.dg === dg) || recs[0];
    if (!rec) return '<p class="muted">今天沒有參加副本。</p>';
    dg = rec.dg;
    const s = statusOf(g, rec, now);
    const tabs = recs.length > 1 ? `<div class="chips">${recs.map((r) => `<button class="chip ${r.dg === dg ? 'active' : ''}" data-action="dgPick" data-dg="${r.dg}">${clsIcon(g.survivors.get(r.svId)?.classId)} ${DUNGEONS[r.dg].short}</button>`).join('')}</div>` : '';
    const head = `<h4>${dgIcon()}${escapeHtml(DUNGEONS[dg].name)} <span class="tag ${s.cls}">${s.tag}</span></h4>`;
    if (!s.run) {
      const data = g.dungeon.data(dg, DungeonSystem.dayKey(now));
      const gp = data?.list?.length ? DungeonSystem.groupsOf(data) : null;
      return `${tabs}${head}<p>${s.sub}</p>${rosterMiniHtml(g, data, gp)}${timeline(now)}${btn('打開副本畫面', 'dgOpen', { dg }, { cls: 'btn-sm' })}`;
    }
    const run = s.run;
    const upto = DungeonSystem.revealed(run, now);
    const f = DungeonSystem.floorAt(run, now);
    const done = now >= run.endAt;
    const nextRest = Math.ceil((f) / DG_RULES.restEvery) * DG_RULES.restEvery;
    const nextBoss = [5, 10, 15, 20].find((x) => x >= f);
    const inf = s.inf || 0;
    const kv = `<div class="kv"><span>📍 第 <b>${done ? run.endFloor : f}</b>/${DG_FLOORS} 層</span><span>⏱ ${s.time}</span>${done ? '' : `<span>⏭ 下一層 ${formatDuration(run.start + upto * DG_TIME.floorMs + DG_TIME.floorMs - now)} 後</span>`}
      <span>☣️ 感染 <b>${Math.round(inf)}</b>（攻擊／防禦 −${Math.round(DG_RULES.infStatPer10 * 100 * Math.floor(inf / 10))}%）</span>${done ? '' : `<span>⛺ 下一個休息站：第 ${nextRest} 層</span><span>👹 下一個首領：第 ${nextBoss} 層</span>`}</div>`;
    const comp = new Set(run.members.map((m) => m.c));
    const all5 = ['warrior', 'medic', 'engineer', 'scout', 'farmer'].every((c) => comp.has(c));
    const notes = `<small class="muted">${all5 ? `五職業齊全 ✓（全隊攻擊／防禦 +${DG_RULES.all5 * 100}%）` : `缺少：${['warrior', 'medic', 'engineer', 'scout', 'farmer'].filter((c) => !comp.has(c)).map((c) => `${clsIcon(c)}${CLASSES[c].name}`).join('、')}`}${comp.has('farmer') ? '・農夫在隊：帶回物資增加 ✓' : ''}</small>`;
    return `${tabs}${head}${kv}${teamTable(g, run, upto, s.i)}${notes}<h4>逐層紀錄</h4>${floorsHtml(g, dg, run, upto, s.i)}`;
  };
  ui.modal.open({
    title: '地下感染區・副本資訊',
    wide: true,
    body: body(),
    live: body,
    onAction: (action, data, m) => {
      if (action === 'dgPick') dg = data.dg;
      if (action === 'dgOpen') { m.close(); openDungeon(ui, data.dg); return; }
      m.update(body());
    },
  });
}

/** 副本報告（探索報告列表中的一張卡片） */
export function dungeonReportHtml(g, r, open, fresh, NEW, hhmm) {
  const d = DUNGEONS[r.dg] || { name: '副本', short: '' };
  const glow = (r.bps || []).length ? 'dg-glow' : '';
  const icon = r.status === 'clear' ? '🏆' : r.status === 'fail' ? '💀' : '⚪';
  const badge = r.status === 'clear' ? `<span class="tag t-win">通關 ${DG_FLOORS}/${DG_FLOORS}</span>` : r.status === 'fail' ? '<span class="tag t-fail">失敗</span>' : `<span class="tag t-cancel">${r.status === 'cancel' ? '今日取消' : '未出擊'}</span>`;
  if (r.status === 'cancel' || r.status === 'out') {
    return `<div class="card report dg-rep ${fresh ? 'unread' : ''}"><div class="row-between"><b>${fresh ? NEW : ''}${icon} ${dgIcon()}${escapeHtml(d.name)}</b><small class="muted">${hhmm(r.at)}</small></div>
      <div class="gains">${badge}</div><small class="muted">${escapeHtml(r.why || '')}。倖存者已回到避難所，沒有扣除任何東西；00:00 換日後可以重新報名。</small></div>`;
  }
  const run = open ? g.dungeon.reportRun(r) : null;
  // v19.16.1：表格與 MVP 一律以結算當下的快照為準；重算結果不同時不顯示逐層紀錄
  const snap = r.snap || null;
  const myRw = run?.rewards?.[r.me];
  const legacySame = !!myRw && myRw.bps.length === (r.bps || []).length
    && JSON.stringify(myRw.cores) === JSON.stringify(r.cores || {});
  const same = run ? (snap ? DungeonSystem.sameRun(run, snap) : legacySame) : false;
  const core = Object.entries(r.cores || {}).map(([k, n]) => `<span class="c core">${coreIcon(k)} ${DG_CORES[k]?.name} ×${n}</span>`).join('');
  const bps = (r.bps || []).map((m) => `<span class="c bp">📜 副本圖紙「${escapeHtml(DG_GEAR[m]?.name || m)}」</span>`).join('');
  const mats = Object.entries(r.mats || {}).sort((a, b) => (SUPPLIES[b[0]]?.tier || 0) - (SUPPLIES[a[0]]?.tier || 0)).slice(0, open ? 99 : 6)
    .map(([k, n]) => `<span class="c">${icoOf(k)} ${metaOf(k).name} +${n}</span>`).join('');
  const more = !open && Object.keys(r.mats || {}).length > 6 ? `<span class="c muted">…共 ${Object.keys(r.mats).length} 種</span>` : '';
  const chips = `${bps}${core}<span class="xp-chip">⭐ 經驗 +${fmt(r.xpGot)}</span><span class="c">💰 +${fmt(r.coins)}</span>${mats}${more}`;
  let detail = '';
  if (open && run) {
    const name = (id) => {
      const k = run.ids.indexOf(id);
      return k >= 0 ? `${escapeHtml(run.members[k].n)}・${escapeHtml(run.members[k].sn)}` : '—';
    };
    const S = snap ? snap.stat : run.stat;
    const MVP = snap ? snap.mvp : run.mvp;
    const mvpBox = (label, k, unit) => `<div>${label}<b>${MVP[k] ? name(MVP[k]) : '—'}</b>${MVP[k] ? `${fmt(S[run.ids.indexOf(MVP[k])]?.[k] || 0)}${unit}` : ''}</div>`;
    const mvp = `<div class="dg-mvp">${mvpBox('⚔️ 輸出 MVP', 'dealt', '')}${mvpBox('🛡️ 承傷 MVP', 'taken', '')}${mvpBox('💚 治療 MVP', 'healed', '')}${mvpBox('🧰 障礙 MVP', 'obs', ' 次')}</div>`;
    const rows = run.members.map((m, i) => {
      const st = S[i] || run.stat[i];
      const rw = run.rewards[i];
      const dp = m.npc ? { bp: 0, core: 0 } : snap?.drop?.[i] || { bp: rw.bps.length, core: Object.values(rw.cores).reduce((a, b) => a + b, 0) };
      return `<tr class="${i === r.me ? 'me' : ''}"><td>${escapeHtml(m.n)}・${clsIcon(m.c)} ${escapeHtml(m.sn)}</td><td>${fmt(st.dealt)}</td><td>${fmt(st.taken)}</td><td>${st.healed ? fmt(st.healed) : '—'}</td><td>${st.obs}</td><td class="hide-m">${st.downs ? `${st.downs} 次` : '0'}</td><td>${m.npc ? '—' : `+${fmt(st.xp)}`}</td><td class="hide-m">${dp.bp ? '📜' : ''}${dp.core ? `🧬${dp.core}` : ''}</td></tr>`;
    }).join('');
    const tbl = `<table class="dg-tbl"><tr><th>玩家・倖存者</th><th>輸出</th><th>承傷</th><th>治療</th><th>障礙</th><th class="hide-m">重傷</th><th>經驗</th><th class="hide-m">掉落</th></tr>${rows}</table>`;
    const fin = run.final[r.me];
    const floors = same ? floorsHtml(g, r.dg, run, run.endFloor, r.me) : '<p class="muted">戰鬥規則已更新，這場的逐層紀錄無法重現。</p>';
    detail = `${snap || same ? `${mvp}${tbl}` : ''}<h4>逐層紀錄</h4>${floors}
      <small class="muted block">🏁 最終結算：副本中重傷不扣經驗；${fin?.sev ? '結束時仍是重傷，回家後依一般重傷規則休養。' : '倖存者已回到避難所。'}${r.status === 'fail' ? `第 ${run.endFloor} 層${run.reason === 'infection' ? '感染值滿 100 全隊撤退' : run.reason === 'timeout' ? '時間內沒能擊敗敵人' : '全隊倒下'}；已通過層數的獎勵全部保留。` : ''}</small>`;
  } else if (open) detail = '<p class="muted">副本資料已清除，無法顯示逐層紀錄。</p>';
  return `<div class="card report dg-rep ${glow} ${r.status === 'fail' ? 'fail' : ''} ${fresh ? 'unread' : ''}">
    <div class="row-between" data-action="toggleReport" data-id="${r.id}"><b>${fresh ? NEW : ''}${icon} ${dgIcon()}${escapeHtml(d.name)} ${badge}${(r.bps || []).length ? '<span class="dg-tag">✨ 副本圖紙</span>' : ''}</b><small class="muted">${hhmm(r.at)} ${open ? '▲' : '▼'}</small></div>
    <div class="gains dg-chips">${chips}</div>${detail}</div>`;
}

/** 工作台製作副本裝備的詳細資料：需求（核心、金錢、材料依階級排列）、套裝效果、還缺幾種 */
export function dgCraftInfo(g, id) {
  const def = DG_GEAR[id];
  const d = DUNGEONS[def.dg];
  const core = d.core;
  const needCore = DG_CRAFT.core[def.slot];
  const haveCore = g.dungeon.cores()[core] || 0;
  const { coins, ...mats } = g.dungeon.craftCost(id);
  const cost = { coins, ...Object.fromEntries(Object.entries(mats).sort((a, b) => SUPPLIES[a[0]].tier - SUPPLIES[b[0]].tier)) };
  const lacks = (haveCore < needCore ? 1 : 0) + Object.entries(cost).filter(([k, v]) => !affordable(g.state, { [k]: v })).length;
  return {
    check: g.dungeon.canCraft(id),
    lock: g.shelter.maxLevel('workbench') < DG_CRAFT.bench ? `需要工作台 Lv${DG_CRAFT.bench}` : '',
    lacks,
    sub: `${clsIcon(def.cls)} ${CLASSES[def.cls].name}專用・製作後綁定`,
    needs: `<span class="need ${haveCore < needCore ? 'lack' : ''}">${coreIcon(core)} ${DG_CORES[core].name} <b>${haveCore}</b>/${needCore}</span>${needHtml(g.state, cost)}`,
    set: `<div class="dg-set"><b>套裝「${escapeHtml(d.short)}」</b>${DungeonSystem.setText(def.cls).map((t) => `<div>${t}</div>`).join('')}</div>`,
  };
}
