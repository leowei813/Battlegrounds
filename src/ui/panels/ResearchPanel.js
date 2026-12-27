import {
  RESEARCH, RESEARCH_BRANCHES, labLevelFor, effectText,
} from '../../config/research.js';
import {
  btn, needHtml, timerBar, affordable, metaOf, icoOf,
  helpQ,
} from '../components.js';
import { formatDuration } from '../../utils/math.js';
import { PARALLEL_LAB } from '../../systems/ResearchSystem.js';
import { badge } from '../itemIcons.js';
import {
  queueChip, queueLine, mark, refundPct, showDetail,
} from '../BuildViews.js';

const TIER_NAMES = { 1: '基礎', 2: '進階', 3: '高階', 4: '頂尖', 5: '傳說' };

/**
 * 研究頁：小方塊總覽＋點選後在同一處顯示詳細與操作（樣式前綴 .fdr-，與設施、防禦分頁共用）。
 * 網頁版左側為 10 個科技分支、中間依階段排列、右側為詳細與佇列；手機版分支為兩排小按鈕、詳細在方塊下方。
 */
export class ResearchPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    this.branch = 'weapons';
    /** 各分支目前選取的科技 */
    this.sel = {};
    /** 這次瀏覽看過的剛完成科技（離開分支或研究頁時清除 NEW） */
    this.seen = new Set();
    this.seenBranch = null;
  }

  fresh() {
    return this.game.state.research.fresh || {};
  }

  /** 離開分支或研究頁：看過的 NEW 標示消失 */
  clearSeen() {
    const f = this.game.state.research.fresh;
    if (f && this.seen.size) {
      this.seen.forEach((id) => { delete f[id]; });
      this.game.requestSave();
    }
    this.seen.clear();
  }

  onLeave() {
    this.clearSeen();
    this.seenBranch = null;
  }

  /**
   * 科技狀態（以研究佇列全部完成後的等級判斷）：
   * max 已滿級／planned 已排到最高級／lock 未解鎖／lack 材料不足／ok 可研究或加入佇列
   */
  stateOf(id) {
    const g = this.game;
    const r = RESEARCH[id];
    const planned = g.research.plannedLevels();
    const lv = planned[id] || 0;
    if (g.research.level(id) >= r.maxLevel) return { state: 'max' };
    if (lv >= r.maxLevel) return { state: 'planned' };
    const next = lv + 1;
    const lab = labLevelFor(id, next);
    if (g.research.labLevel() < lab) return { state: 'lock', reason: `Lv${next} 需要研究中心 Lv${lab}（目前 Lv${g.research.labLevel()}）` };
    const missing = r.requires.find(([rid, need]) => (planned[rid] || 0) < need);
    if (missing) return { state: 'lock', reason: `前置：${RESEARCH[missing[0]].name} Lv${missing[1]}（目前 Lv${g.research.level(missing[0])}）` };
    if (!affordable(g.state, g.research.cost(id, next))) return { state: 'lack' };
    return { state: 'ok' };
  }

  /** 科技方塊：名稱、等級、進度條與狀態標記 */
  tile([id, r]) {
    const rs = this.game.research;
    const lv = rs.level(id);
    const { state } = this.stateOf(id);
    const isNew = !!this.fresh()[id];
    if (isNew) this.seen.add(id);
    const on = this.sel[this.branch] === id;
    const off = state === 'lock' && !lv;
    let m = '';
    if (rs.actives().some((x) => x.a.id === id)) m = mark('⏳', 'run');
    else if (rs.queue.some((q) => q.id === id)) m = mark('排', 'run');
    else if (state === 'ok') m = mark('▲');
    return `<button class="fdr-t ${off ? 'off' : ''} ${on ? 'sel' : ''}" data-action="rsSel" data-id="${id}" aria-pressed="${on}">
      <b>${r.name}</b><small>${lv >= r.maxLevel ? 'MAX' : off ? '🔒' : `Lv ${lv}/${r.maxLevel}`}</small><span class="fdr-bar"><i style="width:${(lv / r.maxLevel) * 100}%"></i></span>${m}${isNew ? mark('NEW', 'new') : ''}</button>`;
  }

  /** 選取的科技：效果、材料、開始或加入佇列；研究中、排隊中的可在這裡取消與調整順序 */
  detail(id) {
    const g = this.game;
    const rs = g.research;
    const r = RESEARCH[id];
    const lv = rs.level(id);
    const planned = rs.plannedLevel(id);
    const next = planned + 1;
    const { state, reason } = this.stateOf(id);
    const done = state === 'max' || state === 'planned';
    const now = Date.now();
    const runs = rs.actives().filter((x) => x.a.id === id).map(({ key, a }) => `<div class="fdr-run"><small class="muted">⏳ 研究中 Lv${a.level}</small>${timerBar(a.startAt, a.endAt)}${btn(`取消（退 ${refundPct(a)}%）`, 'cancelResearch', { key }, { cls: 'btn-xs btn-ghost' })}</div>`).join('');
    const queued = rs.queue.map((q, i) => ({ q, i })).filter((x) => x.q.id === id).map(({ q, i }) => `<div class="fdr-run"><small class="muted">📋 第 ${rs.actives().length + i + 1} 項：Lv${q.level}・約 ${formatDuration(Math.max(0, rs.queueStartAt(i, now) - now))}後開始</small>
      ${btn('▲', 'qUp', { i }, { cls: 'btn-xs btn-ghost', disabled: i === 0, title: '往前' })}${btn('▼', 'qDown', { i }, { cls: 'btn-xs btn-ghost', disabled: i === rs.queue.length - 1, title: '往後' })}${btn('取消', 'qCancel', { i }, { cls: 'btn-xs btn-ghost' })}</div>`).join('');
    const direct = rs.freeSlot() && !runs;
    const full = rs.used() >= rs.slots();
    const ok = state === 'ok' && !full;
    const label = state === 'lock' ? '未解鎖' : state === 'lack' ? '材料不足' : full ? '佇列已滿' : direct ? (lv ? `升到 Lv${next}` : '開始研究') : `＋ 排入 Lv${next}`;
    const req = r.requires.map(([rid, need]) => `${RESEARCH[rid].name} Lv${need}${rs.level(rid) >= need ? ' ✓' : ''}`).join('、');
    const help = helpQ(`${r.desc}${r.unlock.length ? '（第 1 級解鎖）' : ''}${req ? `<br>前置：${req}` : ''}${done ? '' : `<br>Lv${next} 需要研究中心 Lv${labLevelFor(id, next)}`}`, `fdr-rs-${id}`);
    return `<section class="fdr-d fdr-det">
      <div class="fdr-h"><b>${r.name}</b><span class="lv">Lv${lv}${state === 'max' ? '・MAX' : done ? '' : ` → ${next}`}</span>${help}${done || state === 'lock' ? '' : `<span class="r">⏱ ${formatDuration(rs.researchTime(id, next) * 1000)}</span>`}</div>
      <div class="fdr-ef"><i>目前</i><span>${lv ? effectText(id, lv) : '尚未研究'}</span>${done ? '' : `<i>Lv${next}</i><span class="n">${effectText(id, next)}</span>`}</div>
      ${runs}${queued}
      ${done ? (state === 'planned' ? '<small class="muted">已排到最高等級</small>' : '') : `${state === 'lock' ? `<small class="neg">🔒 ${reason}</small>` : `<div class="needs">${needHtml(g.state, rs.cost(id, next))}</div>`}
      <div class="fdr-f">${btn(label, 'start', { id }, { cls: ok ? 'btn-primary' : state === 'lack' ? 'btn-lack' : '', disabled: !ok })}</div>`}
    </section>`;
  }

  render() {
    const g = this.game;
    const rs = g.research;
    const lab = rs.labLevel();
    if (!RESEARCH_BRANCHES[this.branch]) this.branch = 'weapons';
    // 換分支：上一個分支看過的 NEW 消失
    if (this.seenBranch !== this.branch) {
      this.clearSeen();
      this.seenBranch = this.branch;
    }
    const fresh = this.fresh();
    const all = Object.entries(RESEARCH);
    const items = all.filter(([, r]) => r.branch === this.branch).sort((a, b) => a[1].tier - b[1].tier);
    // 第一次進入分支：先選可以研究的
    if (!items.some(([id]) => id === this.sel[this.branch])) {
      this.sel[this.branch] = (items.find(([id]) => this.stateOf(id).state === 'ok') || items[0])[0];
    }

    const two = rs.parallel() > 1;
    const slots = rs.slots();
    const total = all.reduce((s, [, r]) => s + r.maxLevel, 0);
    const doneLv = Object.values(g.state.research.levels).reduce((s, v) => s + v, 0);
    const help = (key) => helpQ(`研究速度 +${lab * 10}%，各項最高可研究到 Lv${lab}。總等級 ${doneLv}/${total}。<br>
      ▲ 可研究・⏳ 研究中・排＝排隊中・🔒 未解鎖。<br>
      佇列依順序自動進行，加入時就扣除材料；取消排隊中的全額退還，研究中的依完成度退還。點佇列項目可以調整順序或取消。<br>
      研究中心每升 5 級多 1 格佇列${two ? '' : `，Lv${PARALLEL_LAB} 起可以同時研究 2 項`}。`, key);

    const line = (fn, note) => [
      ...rs.actives().map(({ a }) => fn(`${RESEARCH[a.id].name} Lv${a.level}`, a, 'rsSel', { id: a.id })),
      ...rs.queue.map((q) => fn(`${RESEARCH[q.id].name} Lv${q.level}`, null, 'rsSel', { id: q.id }, note)),
    ].join('');
    const free = slots - rs.used();
    const top = `<div class="fdr-top fdr-mb"><b><i>🔬 </i>Lv${lab}・${rs.used()}/${slots}</b><span class="fdr-chips">${line(queueChip)}${free > 0 ? `<span class="fdr-q e"><span>＋</span><em>空${free > 1 ? free : ''}</em></span>` : ''}</span>${help('fdr-rs-m')}</div>`;
    const queue = `<section class="fdr-d fdr-qs"><h3>🔬 研究佇列 ${rs.used()}/${slots}</h3>${line(queueLine, '排隊中')}${free > 0 ? `<small class="muted">還有 ${free} 格空位</small>` : ''}</section>`;

    const branches = Object.entries(RESEARCH_BRANCHES).map(([bid, b]) => {
      const list = all.filter(([, r]) => r.branch === bid);
      return {
        bid,
        b,
        on: this.branch === bid,
        ok: list.filter(([id]) => this.stateOf(id).state === 'ok').length,
        nNew: Object.keys(fresh).filter((id) => RESEARCH[id]?.branch === bid).length,
        lv: list.reduce((s, [id]) => s + rs.level(id), 0),
        max: list.reduce((s, [, r]) => s + r.maxLevel, 0),
      };
    });
    const nav = `<nav class="sh-nav fdr-dk" aria-label="科技分支">
      <div class="sh-base"><b>🔬 研究中心 Lv ${lab} ${help('fdr-rs-w')}</b></div>
      <div class="sh-nav-list">${branches.map((x) => `<button class="sh-nav-item ${x.on ? 'active' : ''}" data-action="branch" data-b="${x.bid}">
        <span>${badge('rs', x.bid, 20, x.b.icon)} ${x.b.name}${x.nNew ? ` <i class="rs-new-dot">NEW ${x.nNew}</i>` : ''}</span><small>${x.lv}/${x.max}${x.ok ? `<i class="fdr-ok">▲${x.ok}</i>` : ''}</small></button>`).join('')}</div>
    </nav>`;
    const tabs = `<div class="fdr-br fdr-mb">${branches.map((x) => `<button class="fdr-b ${x.on ? 'sel' : ''}" data-action="branch" data-b="${x.bid}" aria-label="${x.b.name}" aria-pressed="${x.on}">${badge('rs', x.bid, 18, x.b.icon)}${x.b.name.replace('科技', '')}${x.nNew ? '<u class="new"></u>' : x.ok ? '<u></u>' : ''}</button>`).join('')}</div>`;
    let tier = 0;
    const tiles = items.map((it) => {
      const t = it[1].tier;
      const head = t === tier ? '' : `<div class="fdr-tier">T${t}・${TIER_NAMES[t] || ''}</div>`;
      tier = t;
      return head + this.tile(it);
    }).join('');
    return `<div class="sh-layout">${nav}<div class="sh-main"><div class="fdr fdr-rs">
      ${lab < 1 ? `<div class="card warn">需要先在避難所建造「研究中心」。${btn('前往避難所', 'gotoShelter', {}, { cls: 'btn-sm' })}</div>` : ''}
      ${top}${tabs}
      <div class="fdr-two"><div class="fdr-tiles">${tiles}</div><div class="fdr-side">${this.detail(this.sel[this.branch])}${queue}</div></div>
    </div></div></div>`;
  }

  afterRender(el) {
    if (!this.showDet) return;
    this.showDet = false;
    showDetail(el);
  }

  /** 取消排隊中的項目：列出會全額退還的材料，以及會一併取消的後續項目 */
  confirmCancelQueued(i) {
    const g = this.game;
    const q = g.research.queue[i];
    if (!q) return;
    const rest = g.research.queue.filter((_, k) => k !== i);
    const keep = [...rest];
    const dropped = [];
    while (keep.length && !g.research.validOrder(keep)) {
      const bad = keep.findIndex((_, k) => !g.research.validOrder(keep.slice(0, k + 1)));
      dropped.push(...keep.splice(bad, 1));
    }
    const refund = {};
    [q, ...dropped].forEach((x) => Object.entries(x.cost || {}).forEach(([k, v]) => { refund[k] = (refund[k] || 0) + v; }));
    const chips = Object.entries(refund).map(([k, v]) => `<span class="sr-chip">${icoOf(k)} ${metaOf(k).name} +${v}</span>`).join('');
    this.ui.modal.open({
      title: `取消「${RESEARCH[q.id].name} Lv${q.level}」？`,
      body: `<p class="muted">還沒開始研究，材料全額退還：</p><div class="sr-items">${chips || '<span class="muted">（沒有材料）</span>'}</div>
        ${dropped.length ? `<p class="neg">需要這項先完成的「${dropped.map((x) => `${RESEARCH[x.id].name} Lv${x.level}`).join('、')}」也會一併取消並全額退還。</p>` : ''}
        <div class="btn-row end">${btn('保留', 'close', {}, { cls: 'btn-ghost' })}${btn('取消並退還', 'doCancel', {}, { cls: 'btn-danger' })}</div>`,
      onAction: (a, _d, m) => {
        if (a !== 'doCancel') return;
        m.close();
        this.ui.result(g.research.cancelQueued(i));
        this.ui.refresh(true);
      },
    });
  }

  onAction(action, data) {
    if (action === 'start') this.ui.result(this.game.research.start(data.id));
    if (action === 'cancelResearch' && confirm('取消研究中的項目？依完成度退還材料，完成度越高退得越少。')) this.ui.result(this.game.research.cancel(Date.now(), { key: data.key || 'active' }));
    if (action === 'qUp' || action === 'qDown') this.ui.result(this.game.research.move(+data.i, action === 'qUp' ? -1 : 1));
    if (action === 'qCancel') this.confirmCancelQueued(+data.i);
    if (action === 'branch') {
      this.branch = data.b;
      this.ui.panelEl.scrollTop = 0;
    }
    if (action === 'rsSel' && RESEARCH[data.id]) {
      this.branch = RESEARCH[data.id].branch;
      this.sel[this.branch] = data.id;
      this.showDet = true;
    }
    if (action === 'gotoShelter') {
      this.ui.shelterTab = 'facilities';
      this.ui.panels.shelter.selFac = 'researchCenter';
      this.ui.switchTab('shelter');
    }
  }
}
