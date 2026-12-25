import { openStarUp, smartQuickEquip, quickEquipAll } from '../StarUpView.js';
import { starTag, starStats } from '../cardArt.js';
import { EquipmentSystem } from '../../systems/EquipmentSystem.js';
import { PET_SPECIES, petRarityColor } from '../../config/pets.js';
import { openPetPicker } from '../PetView.js';
import { petStatText } from '../petCards.js';
import { openRebirthDialog } from '../RebirthDialog.js';
import { formatDuration } from '../../utils/math.js';
import {
  CLASSES, JOBS, QUALITY_KEYS, QUALITY_NAMES, xpToNext, survivorRarityTable, FOOD_PER_SURVIVOR_HOUR, FOOD_PER_SURVIVOR_HOUR_OFFLINE, FOOD_LEVEL_STEP, MAX_SURVIVORS, MAX_SURVIVOR_LEVEL,
} from '../../config/survivors.js';
import { GENE, GENE_COLORS, geneHours } from '../../config/gene.js';
import { DUNGEONS } from '../../config/dungeons.js';
import { RESOURCE_KEYS } from '../../config/constants.js';
import { SUPPLIES, SUPPLY_KEYS, SUPPLY_CATS, unitWeight } from '../../config/supplies.js';
import { SLOT_KEYS, SLOTS } from '../../config/equipment.js';
import { escapeHtml } from '../../utils/dom.js';
import { TRAITS, CLASS_QUESTS } from '../../config/traits.js';

/** v16：特質標籤（綠＝正面、黃＝混合、紅＝負面） */
export function traitChips(game, sv) {
  const list = game.survivors.traitsOf(sv);
  return list.length ? `<div class="trait-row">${list.map((k) => `<span class="trait ${TRAITS[k].type}" title="${escapeHtml(TRAITS[k].desc)}">${badge('tr', k, 16, TRAITS[k].icon)} ${TRAITS[k].name}</span>`).join('')}</div>` : '';
}
import { LOADOUT_MAX, AMMO_CAP_OPTIONS, MED_NONE, KEEP_ORDER, AUTO_RECRUIT_ORDER, AUTO_RECRUIT_MAX } from '../../systems/SurvivorSystem.js';
import {
  btn, costHtml, survivorCard, geneStar, compareHtml, itemCard, statLine, progressBar, rarityTag, hpBar, survivorStatus, metaOf, icoOf, affixChips, towerTag, rallyFlag,
  helpQ, helpRow,
  lockIc,
} from '../components.js';
import {
  RARITIES, ITEM_MODELS, ITEM_TYPES, itemWeight, STACK_MAX,
} from '../../config/equipment.js';
import { iconImg, gearIcon, SLOT_ICON, badge, svIcon, statIcons, petIcon } from '../itemIcons.js';

/**
 * 倖存者分頁：招募、隊員列表、詳細資料（技能/裝備/工作指派）。
 */
export class SurvivorPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
  }

  /** 能力技能頁的能力格：圖示、數值、素質 % 與底部細條（領袖不顯示素質） */
  abilityCells(sv, s) {
    const icon = statIcons(20);
    const val = {
      hp: s.hp.toLocaleString(), atk: s.atk.toLocaleString(), def: s.def.toLocaleString(), crit: `${(s.crit * 100).toFixed(1)}%`, dodge: `${(s.dodge * 100).toFixed(1)}%`, atkSpeed: s.atkSpeed,
    };
    return `<div class="abc-grid">${QUALITY_KEYS.map((k) => {
      const q = this.game.survivors.qualityOf(sv, k);
      const c = sv.isLeader ? '' : q >= 100 ? 'max' : q >= 70 ? 'hi' : q >= 40 ? 'mid' : '';
      return `<div class="abc ${c}"><span class="ic">${icon[k]}</span><small>${QUALITY_NAMES[k]}</small><small class="q">${sv.isLeader ? '' : `${q}%`}</small><b>${val[k]}</b>${sv.isLeader ? '' : `<i style="width:${q}%"></i>`}</div>`;
    }).join('')}</div>`;
  }

  /** 技能格：全部列出，綠框＝生效、黃框＝等級未到、灰色＝品級不足 */
  skillCells(sv) {
    const svs = this.game.survivors;
    const list = CLASSES[sv.classId].skills;
    const slots = svs.skillSlots(sv);
    const lv = svs.skillLevel(sv);
    const cells = list.map((sk, i) => {
      const st = i >= slots ? 'no' : lv >= sk.unlock ? 'on' : 'lv';
      const tag = { on: '✓ 生效', lv: `Lv${sk.unlock} 解鎖`, no: '🔒 品級' }[st];
      return { st, html: `<div class="skc ${st}"><b>${sk.name}</b><em>${tag}</em><small>${sk.desc}</small></div>` };
    });
    const help = '<div><b>綠框</b>：已生效。</div><div><b>黃框</b>：升到標示的等級就會生效。</div><div><b>灰色</b>：品級不足，無法解放；品級越高可解放的技能越多。</div>';
    return `<div class="ab-head"><b>技能${helpQ(help, 'sv-sk')}</b><small class="muted">${cells.filter((c) => c.st === 'on').length}/${list.length} 生效</small></div><div class="skc-grid">${cells.map((c) => c.html).join('')}</div>`;
  }

  /** 候選人的能力格（兩欄小方塊）：圖示＋能力、數值靠右，下方細素質條＋素質 %（100% 金色） */
  abilityGrid(sv, s) {
    const g = this.game;
    const val = {
      hp: s.hp, atk: s.atk, def: s.def, crit: `${(s.crit * 100).toFixed(1)}%`, dodge: `${(s.dodge * 100).toFixed(1)}%`, atkSpeed: s.atkSpeed,
    };
    const icon = statIcons(16);
    const cls = (q) => (q >= 100 ? 'max' : q >= 70 ? 'hi' : q >= 40 ? 'mid' : 'lo');
    // 兩欄：左欄生命／攻擊／防禦，右欄暴擊／閃避／攻速
    const order = ['hp', 'crit', 'atk', 'dodge', 'def', 'atkSpeed'].filter((k) => QUALITY_KEYS.includes(k));
    return `<div class="cd-grid">${order.map((k) => {
      const q = g.survivors.qualityOf(sv, k);
      return `<div class="cd-t ${cls(q)}"><div class="cd-r1"><span class="cd-k">${icon[k]} ${QUALITY_NAMES[k]}</span><b class="cd-v">${val[k]}</b></div>
        <div class="cd-r2"><span class="cd-bar"><i style="width:${Math.max(2, q)}%"></i></span><span class="cd-q">素質 ${q}%</span></div></div>`;
    }).join('')}</div>`;
  }

  /** 候選人卡片（招募三選一與探索遭遇共用） */
  candidateCard(c, actions) {
    const g = this.game;
    const cls = CLASSES[c.classId];
    const r = RARITIES[c.rarity] || RARITIES.common;
    const s = g.survivors.stats(c);
    const avg = g.survivors.avgQuality(c);
    const ring = avg >= 100 ? '#f2b134' : avg >= 70 ? '#66bb6a' : avg >= 40 ? '#ffb300' : '#ef5350';
    this.cdActions = this.cdActions || {};
    this.cdActions[c.id] = actions;
    const hit = this.hitCls(c);
    return `${this.candidateMini(c, s, avg, ring, actions)}<div class="card recruit sv-card cd-card r-${c.rarity}${hit}" style="--rc:${r.color};--cc:${cls.color}">
      <div class="cd-head"><span class="sv-icon">${svIcon(g, c, 38, '')}</span>
        <div class="sv-title"><b>${escapeHtml(c.name)}</b><small>${rarityTag(c.rarity)} ${cls.name} Lv${c.level}・成長 ×${g.survivors.growthMul(c)}</small>${traitChips(g, c)}</div>
        <div class="cd-avg" title="平均素質"><span class="cd-ring" style="--p:${avg};--ring:${ring}"><span>${avg}%</span></span><small>平均素質</small></div></div>
      ${this.abilityGrid(c, s)}
      <div class="cd-skill">✨ 可解放技能 ${g.survivors.skillSlots(c)}/${cls.skills.length}・${cls.skills[0].name}：${cls.skills[0].desc}</div>
      <div class="cd-foot"><small class="muted" title="素質 0～100%：越高能力與升級成長越好（招募後不會改變）">ⓘ 素質越高，能力與成長越好</small><div class="btn-row">${actions}</div></div>
    </div>`;
  }

  /**
   * 手機版的候選人小卡（v12.2）：一列兩張，約為完整卡片的 1/4；點卡片打開完整資訊。
   * 網頁版不顯示（CSS 控制）。
   */
  /** v19.10：連續招募命中目標品級的候選人加金框 */
  hitCls(c) {
    const g = this.game;
    return this.autoHit && (g.state.recruitOffer || []).some((x) => x.id === c.id) && KEEP_ORDER.indexOf(c.rarity) >= KEEP_ORDER.indexOf(this.autoHit) ? ' rc-hit' : '';
  }

  candidateMini(c, s, avg, ring, actions) {
    const g = this.game;
    const cls = CLASSES[c.classId];
    const r = RARITIES[c.rarity] || RARITIES.common;
    const val = { hp: s.hp, atk: s.atk, def: s.def, crit: `${(s.crit * 100).toFixed(1)}%`, dodge: `${(s.dodge * 100).toFixed(1)}%`, atkSpeed: s.atkSpeed };
    const icon = statIcons(13);
    const lv = (q) => (q >= 100 ? 'max' : q >= 70 ? 'hi' : q >= 40 ? 'mid' : 'lo');
    const order = ['hp', 'crit', 'atk', 'dodge', 'def', 'atkSpeed'].filter((k) => QUALITY_KEYS.includes(k));
    const rows = order.map((k) => { const q = g.survivors.qualityOf(c, k); return `<span class="cm-s"><i>${icon[k]}</i><b>${val[k]}</b><em class="${lv(q)}">${q}%</em></span>`; }).join('');
    return `<div class="cd-mini${this.hitCls(c)}" style="--rc:${r.color}" data-action="cdOpen" data-id="${c.id}">
      <div class="cm-h"><span class="cm-ic">${svIcon(g, c, 24, '')}</span><span class="cm-n"><b>${escapeHtml(c.name)}</b><small><span class="cm-tg">${r.name}</span> ${cls.name} Lv${c.level}</small></span><span class="cm-ring" style="--ring:${ring}">${avg}%</span></div>
      <div class="cm-g">${rows}</div>
      <div class="cm-sk">✨ 技能 ${g.survivors.skillSlots(c)}/${cls.skills.length}</div>
      <div class="cm-f">${actions}</div>
    </div>`;
  }

  /** 手機版：點小卡打開完整的候選人資訊 */
  openCandidate(id) {
    const st = this.game.state;
    const c = [...(st.recruitPool || []), ...(st.recruitOffer || []), ...(st.recruitBoard?.list || [])].find((x) => x.id === id);
    if (!c) return;
    const body = () => {
      const html = this.candidateCard(c, this.cdActions?.[id] || '');
      return `<div class="cd-modal">${html}</div>`;
    };
    this.ui.modal.open({
      title: `${CLASSES[c.classId].icon} ${c.name}`,
      body: body(),
      onAction: (action, data, m) => {
        m.close();
        this.onAction(action, data);
        this.ui.refresh(true);
      },
    });
  }

  /** 招募頁（列表下方的「招募倖存者」） */
  recruitHtml() {
    const g = this.game;
    const st = g.state;
    const full = g.survivors.isFull();
    const now = Date.now();
    const stay = (at) => `<span class="tag">⏱ ${formatDuration(Math.max(0, (at || now) - now))}後離開</span>`;
    const pool = st.recruitPool.map((c) => this.candidateCard(c,
      `${btn('✅ 接納', 'accept', { id: c.id }, { cls: 'btn-sm btn-primary', disabled: full, title: full ? g.survivors.fullReason() : '' })}${btn('拒絕', 'reject', { id: c.id }, { cls: 'btn-sm btn-ghost' })}${stay(c.leaveAt)}`)).join('');
    const offer = (st.recruitOffer || []).map((c) => this.candidateCard(c,
      `${btn(`✅ 雇用 💰${g.survivors.hireCost(c).coins}`, 'pick', { id: c.id }, { cls: 'btn-sm btn-primary', disabled: full, title: full ? g.survivors.fullReason() : '' })}${stay(st.recruitOfferUntil)}`)).join('');
    const fullNote = full ? `<div class="card warn rc-full">🛏️ 人數已滿：${escapeHtml(g.survivors.fullReason())}。候選人會停留 1 小時。</div>` : '';
    const cost = g.survivors.currentRecruitCost();
    const board = (st.recruitBoard?.list || []).map((c) => this.candidateCard(c,
      btn(`✅ 雇用 💰${g.survivors.hireCost(c).coins}`, 'hire', { id: c.id }, { cls: 'btn-sm btn-primary', disabled: full }))).join('');
    const fmtOdds = (table) => Object.entries(table)
      .map(([r, p]) => `<span class="odd" style="--rc:${RARITIES[r].color}">${RARITIES[r].name} ${p < 1 ? p.toFixed(2) : p.toFixed(1)}%</span>`).join('');
    const tech = g.research.level('r_tech');
    const nextOdds = tech < 15 ? fmtOdds(survivorRarityTable(tech + 1)) : '';
    const cap = g.survivors.housingBreakdown();
    const { net } = g.resources.rates();
    // 招募品級機率：標題旁的 ? 按鈕，點擊才浮出說明
    const oddsPop = this.showOdds ? `<div class="odds-pop"><button class="odds-x" data-action="oddsToggle" aria-label="關閉">✕</button><b>🎲 招募品級機率</b>
        <div class="odds">${fmtOdds(g.survivors.rarityOdds())}</div>
        <small class="muted block">研究「招募技術」可提高高品級機率：目前 Lv${tech}/15${tech < 15 ? '，升到下一級後：' : '（已滿級）'}</small>
        ${nextOdds ? `<div class="odds dim">${nextOdds}</div>` : ''}</div>` : '';
    return `<div class="sv-pane-head odds-anchor">${btn('‹ 返回', 'svBack', {}, { cls: 'btn-sm sv-back' })}<h3>📻 招募倖存者</h3><button class="odds-q ${this.showOdds ? 'on' : ''}" data-action="oddsToggle" title="招募品級機率" aria-label="招募品級機率說明">?</button>${oddsPop}</div>
      ${fullNote}
      ${offer ? `<h4>📻 招募候選人（三選一）</h4><div class="grid cd-list">${offer}</div><div class="btn-row">${btn('放棄此次招募（不退費）', 'abandon', {}, { cls: 'btn-ghost btn-sm' })}</div>` : `
      <div class="card row-between rc-broadcast">
        <div><b>📻 廣播招募</b><small class="muted block">招募後，停留一小時，雇傭需另外付費</small><div class="costs">${costHtml(st, cost)}</div></div>
        ${btn('招募', 'recruit', {}, { cls: 'btn-primary' })}
        ${this.autoRecruitHtml()}
      </div>`}
      <h4>🙋 等待加入（探索中遇到，停留 1 小時）</h4>
      ${this.keepMinHtml()}
      ${pool ? `<div class="grid cd-list">${pool}</div>` : ''}
      <h4>🏕️ 附近的倖存者 <small class="muted">每小時更新（${formatDuration(Math.max(0, st.recruitBoard.refreshAt - Date.now()))}後）</small></h4>
      <div class="grid cd-list">${board || '<p class="muted">目前沒有人。</p>'}</div>
      ${helpRow(`人數上限 = 基本 ${cap.base} + 領袖等級 ÷ 3（${cap.leader}），最多 ${cap.max} 人，且不能超過🛏️宿舍可住人數（${cap.dormLv ? `Lv${cap.dormLv}：${cap.dorm} 人` : `尚未建造：最多 ${cap.dorm} 人`}）。生命只會在據點內休息時回復，速度取決於🏥醫療站等級。每人每小時吃 ${FOOD_PER_SURVIVOR_HOUR} 食物（離線時 ${FOOD_PER_SURVIVOR_HOUR_OFFLINE}），等級越高吃得越多（每高 1 級 +${Math.round(FOOD_LEVEL_STEP * 100)}%），目前食物淨收入 ${net.food >= 0 ? '+' : ''}${net.food.toFixed(1)}/時。`, '人數上限與食物')}`;
  }

  /** v19.10：連續招募列（直到出現目標品級或到達次數） */
  autoRecruitHtml() {
    const sv = this.game.survivors;
    const { min, n } = sv.autoRecruitPref();
    const opts = AUTO_RECRUIT_ORDER.map((r, i) => `<option value="${r}" ${r === min ? 'selected' : ''}>${i === AUTO_RECRUIT_ORDER.length - 1 ? `只要${RARITIES[r].name}` : `${RARITIES[r].name}以上`}</option>`).join('');
    return `<div class="rc-auto">🔁 連續招募：直到出現<select class="rc-auto-min" aria-label="連續招募目標品級">${opts}</select>，最多<input class="rc-auto-n" type="number" min="1" max="${AUTO_RECRUIT_MAX}" step="1" value="${n}" aria-label="連續招募次數">次
      ${btn('開始連續招募', 'recruitAuto', {}, { cls: 'btn-primary btn-sm' })}<span class="rc-auto-cost">合計 ${costHtml(this.game.state, sv.autoRecruitCost(n))}</span></div>`;
  }

  /** 探索遇到的倖存者：只讓選定品級（含以上）留下，其他自動婉拒 */
  keepMinHtml() {
    const sv = this.game.survivors;
    const cur = sv.keepMin();
    const label = (r, i) => (i === 0 ? '全部留下' : i === KEEP_ORDER.length - 1 ? `只留${RARITIES[r].name}` : `${RARITIES[r].name}以上`);
    const opts = KEEP_ORDER.map((r, i) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${label(r, i)}</option>`).join('');
    return `<div class="keep-row">⚙️ 探索遇到留存品級<select class="keep-min" aria-label="探索遇到的倖存者留下品級">${opts}</select><small class="muted">其他自動婉拒</small></div>`;
  }

  /** 列表中每位倖存者的狀態分類 */
  stateOf(sv) {
    if (sv.severe) return 'hurt';
    if (sv.status === 'exploring') return 'out';
    return 'home';
  }

  /** 平均素質（70% 以上綠色、100% 金色） */
  avgQ(sv, label = '素質') {
    const q = this.game.survivors.avgQuality(sv);
    return `<span class="sv-aq ${q >= 100 ? 'max' : q >= 70 ? 'hi' : ''}">${label} <b>${q}%</b></span>`;
  }

  /**
   * 列表的小卡片，固定 3 行：①名字・等級 ②戰力・平均素質 ③血條＋背包空間（外出顯示倒數、重傷顯示重傷）。
   * 左側職業圖示，右下角小圖示是目前的工作（駐守瞭望塔顯示塔）。
   */
  rosterCard(sv) {
    const g = this.game;
    const max = g.survivors.maxHp(sv);
    const hp = g.survivors.hpOf(sv);
    const r = Math.max(0, Math.min(1, hp / max));
    const k = this.stateOf(sv);
    const exp = k === 'out' ? g.state.expeditions.find((e) => e.memberIds.includes(sv.id)) : null;
    // 集結中的倖存者顯示「集結」（打完返程時顯示返程）
    const rs = exp?.kind === 'rally' ? g.rally.statusOf(exp) : null;
    const job = JOBS[sv.job] ? sv.job : 'idle';
    let side = `<span>🎒 ${Math.floor(g.survivors.bagLoad(sv))}/${g.survivors.bagCap(sv)}</span>`;
    if (k === 'hurt') side = `<span class="sc-st hurt">${badge('sts', 'severe', 13, '🩸')} 重傷</span>`;
    else if (rs) {
      // 右側寬度固定：集結只顯示剩餘時間（沒有時間時顯示原文），完整說明放在提示文字
      const text = rs.line2.replace(/^⏱ /, '');
      side = `<span class="sc-st" title="${escapeHtml(text)}">${rs.tag === '集結' ? rallyFlag(11) : '🏃'} ${escapeHtml(text.match(/(\d+時 )?\d+分( \d+秒)?|\d+秒/)?.[0] || text)}</span>`;
    }
    else if (exp) side = `<span class="sc-st">🏃 ${formatDuration(Math.max(0, exp.endAt - Date.now()))}</span>`;
    else if (k === 'out') side = '<span class="sc-st">🏃 外出</span>';
    else if (sv.geneJob) side = `<span class="sc-st gene">🧬 ${formatDuration(Math.max(0, sv.geneJob.endAt - Date.now()))}</span>`;
    const tower = g.shelter.garrisonOf(sv.id);
    const mark = k === 'home' && !sv.geneJob ? `<i class="sc-job">${tower ? '<u>🛖</u>' : badge('job', job, 17, JOBS[job]?.icon || '')}</i>` : '';
    const doing = k === 'hurt' ? '重傷・需要治療' : k === 'out' ? '外出' : tower ? '駐守瞭望塔' : JOBS[job]?.name || '閒置';
    const color = sv.isLeader ? '#ffd54f' : (RARITIES[sv.rarity] || RARITIES.common).color;
    return `<button class="sv-mini sc ${this.selId === sv.id ? 'on' : ''} ${k}" data-action="selSv" data-id="${sv.id}" data-sv="${sv.id}" style="--rc:${color}" title="${g.survivors.className(sv)}・${doing}・生命 ${Math.floor(hp)}/${max}（長按可拖移調整順序）">
      <span class="sc-ic">${svIcon(g, sv, 32)}${mark}</span>
      <span class="sc-nm"><b>${escapeHtml(sv.name)}${sv.isLeader ? ' 👑' : ''}${geneStar(g, sv)}</b><small>Lv${sv.level}</small></span>
      <span class="sc-l2"><span>⚔️ <b>${g.survivors.stats(sv).power}</b></span>${sv.isLeader ? '' : this.avgQ(sv)}</span>
      <span class="sc-l3">❤️<span class="sv-mini-hp"><i style="width:${Math.round(r * 100)}%" class="${r >= 0.7 ? 'ok' : r >= 0.3 ? 'mid' : 'low'}"></i></span><span class="sc-side">${side}</span></span>
    </button>`;
  }

  /**
   * 拖移排序：長按卡片（約 0.45 秒）後拖到其他卡片上放開（滑鼠與觸控共用 Pointer 事件）。
   * 長按前移動手指就當作一般捲動。
   */
  bindDrag() {
    const root = this.ui.panelEl;
    if (!root || this.dragBound) return;
    this.dragBound = true;
    const HOLD_MS = 450;
    let drag = null;
    let hold = null;
    const clear = () => root.querySelectorAll('.sv-mini.drop-before, .sv-mini.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    // 長按期間暫停畫面每秒重繪（否則按住的卡片會被換掉）
    const cancelHold = () => { if (hold) { clearTimeout(hold.timer); if (!drag) this.ui.dragging = false; } hold = null; };
    root.addEventListener('pointerdown', (e) => {
      let card = e.target.closest?.('.sv-mini[data-sv]');
      if (!card || (e.pointerType === 'mouse' && e.button !== 0)) return;
      cancelHold();
      const sid = card.dataset.sv;
      this.ui.dragging = true;
      hold = { x: e.clientX, y: e.clientY, id: e.pointerId, timer: setTimeout(() => {
        const h = hold;
        hold = null;
        card = card.isConnected ? card : root.querySelector(`.sv-mini[data-sv="${sid}"]`);
        if (!h || !card) { this.ui.dragging = false; return; }
        drag = { id: card.dataset.sv, card, target: null, after: false };
        card.classList.add('dragging');
        this.ui.dragging = true;
        navigator.vibrate?.(30);
        try { card.setPointerCapture?.(h.id); } catch { /* 已放開 */ }
      }, HOLD_MS) };
    });
    // 拖移中擋掉觸控捲動
    root.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
    root.addEventListener('contextmenu', (e) => { if (drag || e.target.closest?.('.sv-mini[data-sv]')) e.preventDefault(); });
    root.addEventListener('pointermove', (e) => {
      if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) cancelHold();
      if (!drag) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.sv-mini');
      clear();
      if (!el || el === drag.card || !el.dataset.sv) { drag.target = null; return; }
      const r = el.getBoundingClientRect();
      // 兩欄排列：依滑到卡片的左右（同一列）或上下半決定放在前面或後面
      drag.after = e.clientY > r.top + r.height * 0.75 || (e.clientY > r.top + r.height * 0.25 && e.clientX > r.left + r.width / 2);
      drag.target = el.dataset.sv;
      el.classList.add(drag.after ? 'drop-after' : 'drop-before');
    });
    const end = () => {
      cancelHold();
      if (!drag) return;
      const d = drag;
      drag = null;
      this.ui.dragging = false;
      d.card.classList.remove('dragging');
      clear();
      // 拖移結束後擋掉這次點擊（不要打開詳情）
      this.dragEndAt = Date.now();
      if (d.target && this.game.survivors.move(d.id, d.target, d.after).ok) this.game.requestSave(); // 順序立即存檔
      this.ui.refresh(true);
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
  }

  /** 目前名單（依篩選，順序同左側名單）；選中的人不在篩選結果裡時用全部 */
  shownList() {
    const list = this.game.state.survivors;
    const filter = this.filter || 'all';
    const shown = list.filter((sv) => filter === 'all' || this.stateOf(sv) === filter);
    return shown.some((sv) => sv.id === this.selId) ? shown : list;
  }

  /** v15.13：上一位／下一位倖存者 */
  neighbors(id = this.selId) {
    const list = this.shownList();
    const i = list.findIndex((sv) => sv.id === id);
    return { list, i, prev: i > 0 ? list[i - 1] : null, next: i >= 0 && i < list.length - 1 ? list[i + 1] : null };
  }

  /** 詳情頁標題右側的切換：‹ 2/4 › */
  navHtml() {
    const { list, i, prev, next } = this.neighbors();
    if (list.length < 2 || i < 0) return '';
    const b = (sv, t, label) => btn(t, 'svNav', { id: sv?.id || '' }, { cls: 'btn-sm btn-ghost', disabled: !sv, title: sv ? `${label}：${sv.name}` : '' });
    return `<span class="sv-nav">${b(prev, '‹', '上一位')}<small class="muted">${i + 1}/${list.length}</small>${b(next, '›', '下一位')}</span>`;
  }

  /** 切換到另一位倖存者（停在同一個分頁） */
  goTo(id, dir = 0) {
    if (!id || id === this.selId) return;
    this.selId = id;
    this.view = 'detail';
    this.bagSel = null;
    this.swipeDir = dir;
    this.ui.refresh(true);
    this.ui.panelEl.scrollTop = 0;
  }

  /** 手機版：在倖存者詳情頁左右滑動切換上一位／下一位 */
  bindSwipe() {
    const root = this.ui.panelEl;
    if (!root || this.swipeBound) return;
    this.swipeBound = true;
    let t0 = null;
    const mobile = () => window.matchMedia?.('(max-width: 899px)').matches;
    root.addEventListener('touchstart', (e) => {
      t0 = null;
      if (this.ui.tab !== 'survivors' || !this.paneOpen || this.view !== 'detail' || !mobile() || e.touches.length !== 1) return;
      const tg = e.target;
      // 可以左右捲動的區塊、輸入框、名單上的拖移不觸發
      if (!tg.closest?.('.sv-pane') || tg.closest('.sv-tabs, .chips, .bt-wrap, input, select, textarea, .sv-drag')) return;
      const p = e.touches[0];
      t0 = { x: p.clientX, y: p.clientY, at: Date.now() };
    }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (!t0) return;
      const p = e.changedTouches[0];
      const dx = p.clientX - t0.x;
      const dy = p.clientY - t0.y;
      const fast = Date.now() - t0.at < 800;
      t0 = null;
      if (!fast || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || this.ui.modal?.current) return;
      const { prev, next } = this.neighbors();
      const target = dx < 0 ? next : prev;
      if (!target) return;
      this.goTo(target.id, dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  render() {
    this.bindDrag();
    this.bindSwipe();
    const g = this.game;
    const st = g.state;
    const list = st.survivors;
    if (!list.some((sv) => sv.id === this.selId)) this.selId = list[0]?.id || null;
    const filter = this.filter || 'all';
    const counts = { home: 0, out: 0, hurt: 0 };
    list.forEach((sv) => { counts[this.stateOf(sv)] += 1; });
    const shown = list.filter((sv) => filter === 'all' || this.stateOf(sv) === filter);
    const chip = (id, label) => `<button class="chip ${filter === id ? 'active' : ''}" data-action="svFilter" data-f="${id}">${label}</button>`;
    const recruitAll = [...(st.recruitOffer || []), ...(st.recruitPool || []), ...(st.recruitBoard?.list || [])];
    const recruitN = recruitAll.length;
    // v19.2：在招募頁看過就標記，之後只有新的傳說候選人才再發光
    if (this.view === 'recruit') g.survivors.markLegendSeen();
    const recruitLegend = g.survivors.legendUnseen();
    const roster = `<aside class="sv-roster">
      <div class="sv-roster-head"><h3>👥 倖存者 ${list.length}/${g.survivors.housing()}</h3>${(() => { const n = g.survivors.healableAtHome().length; return `<button class="sv-heal-chip ${n ? '' : 'off'}" data-action="healAll" ${n ? '' : 'disabled'} title="${n ? `用倉庫的藥品，從低階開始治療 ${n} 位在家、生命沒滿的倖存者（不溢出）` : '沒有需要治療的人，或倉庫沒有不會溢出的藥品'}">💊 治療${n ? ` <span class="n">${n}</span>` : ''}</button>`; })()}<button class="sv-recruit-chip ${this.view === 'recruit' ? 'on' : ''} ${recruitLegend ? 'legend' : ''}" data-action="svRecruit" title="${recruitLegend ? '有傳說倖存者等待招募！' : '可招募的候選人數'}">📻 招募 <span class="n">${recruitN}</span></button></div>
      ${g.survivors.housing() >= MAX_SURVIVORS && list.length >= MAX_SURVIVORS ? `<div class="sv-max-note">已達最高人數 ${MAX_SURVIVORS} 人（領袖 Lv21、宿舍 Lv9 以上）。宿舍繼續升級可提升休息回復、減少食物消耗、增加招募候選人。</div>` : ''}
      <div class="chips">${chip('all', '全部')}${chip('home', `在家 ${counts.home}`)}${chip('out', `外出 ${counts.out}`)}${chip('hurt', `重傷 ${counts.hurt}`)}</div>
      ${g.survivors.isStarving() ? '<div class="card warn">🍽️ <b>食物耗盡，全員飢餓中！</b>每分鐘流失 4% 生命直到重傷；飢餓時仍可治療，但生命會持續流失。</div>' : ''}
      ${btn('⚡ 全員換裝', 'equipAll', {}, { cls: 'btn-sm btn-primary sv-eqall', disabled: !list.some((sv) => sv.status === 'idle'), title: '在家的人一次換上戰力最高的裝備，戰力高的人先挑' })}
      <div class="sv-mini-grid">${shown.map((sv) => this.rosterCard(sv)).join('') || '<p class="muted">沒有符合的倖存者。</p>'}</div>
    </aside>`;
    const pane = this.view === 'recruit' ? this.recruitHtml() : this.detailBody(this.selId);
    return `<div class="sv-layout ${this.paneOpen ? 'pane-open' : ''}">${roster}<section class="sv-pane">${pane}</section></div>`;
  }

  onAction(action, data, el) {
    const g = this.game;
    const id = this.selId;
    const sel = (k) => this.ui.panelEl?.querySelector(k);
    if (action === 'cdOpen') { this.openCandidate(data.id); return; }
    if (action === 'svPet') { openPetPicker(this.ui, id); return; }
    if (action === 'svPetOff') { this.ui.result(g.pets.assign(data.id, null)); return; }
    if (action === 'selSv') {
      if (Date.now() - (this.dragEndAt || 0) < 400 || el?.closest?.('.sv-drag') || data.drag) return;
      this.selId = data.id;
      this.view = 'detail';
      this.paneOpen = true;
      this.bagSel = null;
      this.ui.refresh(true);
      this.ui.panelEl.scrollTop = 0;
      return;
    }
    if (action === 'geneOpen' && id) {
      this.openGene(id);
      return;
    }
    if (action === 'rebirth' && id) {
      openRebirthDialog(this.ui, id);
      return;
    }
    if (action === 'svNav') { this.goTo(data.id); return; }
    if (action === 'svFilter') this.filter = data.f;
    if (action === 'oddsToggle') this.showOdds = !this.showOdds;
    if (action === 'svRecruit') {
      this.view = 'recruit';
      this.paneOpen = true;
      this.ui.refresh(true);
      this.ui.panelEl.scrollTop = 0;
      return;
    }
    if (action === 'svBack') {
      this.paneOpen = false;
      this.view = 'detail';
    }
    if (action === 'svTab') this.tab = data.t;
    if (action === 'gearSel') this.gearSel = data.slot;
    if (action === 'equipAll') { quickEquipAll(this.ui); return; }
    if (action === 'questOpen') { this.openQuest(data.id); return; }
    if (action === 'accept') this.ui.result(g.survivors.acceptCandidate(data.id));
    if (action === 'reject') this.ui.result(g.survivors.rejectCandidate(data.id));
    if (action === 'recruit') { this.autoHit = null; this.ui.result(g.survivors.recruitRoll()); }
    if (action === 'recruitAuto') {
      const r = this.ui.result(g.survivors.recruitAuto());
      this.autoHit = r.ok && r.hit ? r.min : null;
    }
    if (action === 'pick') this.ui.result(g.survivors.pickRecruit(data.id));
    if (action === 'hire') this.ui.result(g.survivors.hireFromBoard(data.id));
    if (action === 'abandon' && confirm('放棄此次招募？已支付的費用不會退還。')) this.ui.result(g.survivors.abandonRecruit());
    if (action === 'healOpen') this.openHeal(id);
    if (action === 'dismiss') {
      if (this.confirmDismiss(id)) this.paneOpen = false;
    }
    // 背包：點格子選取，下方操作區處理
    if (action === 'bagSel') this.bagSel = this.bagSel === data.k ? null : data.k;
    const qty = () => Math.max(1, Math.floor(Number(sel('.bag-qty')?.value) || 1));
    if (action === 'bagStep') {
      const input = sel('.bag-qty');
      if (input) {
        const max = Number(input.max) || 1;
        this.bagQty = Math.min(max, Math.max(1, qty() + Number(data.d)));
      }
    }
    if (action === 'bagMax') this.bagQty = Number(sel('.bag-qty')?.max) || 1;
    if (action === 'bagIn') {
      const r = g.survivors.deposit(id, data.key, qty());
      if (!r.ok) this.ui.toastEl.show(r.reason, 'danger');
    }
    if (action === 'bagDrop') {
      const n = qty();
      if (confirm(`確定丟棄 ${metaOf(data.key).name}×${n}？丟棄後無法復原。`)) this.ui.result(g.survivors.discardBag(id, data.key, n));
    }
    if (action === 'bagAll') {
      const sv = g.survivors.get(id);
      const r = g.survivors.depositAll(id);
      g.equipment.bagItems(sv).forEach((it) => g.equipment.moveToStore(it.id));
      this.ui.result(r.ok || !g.equipment.bagItems(sv).length ? { ok: true, msg: '已存入倉庫' } : r);
    }
    if (action === 'bagDismantle') {
      const it = g.equipment.getItem(data.item);
      if (it && confirm(`確定拆解「${it.name}」？`)) this.ui.result(g.equipment.dismantle(data.item));
    }
    if (action === 'bagDropItem') {
      const it = g.equipment.getItem(data.item);
      if (it && confirm(`確定丟棄「${it.name}」？丟棄後無法復原。`)) this.ui.result(g.equipment.discardItem(data.item));
    }
    if (action === 'loLoad') {
      const key = el?.closest('.loadout-slot')?.querySelector('.lo-key')?.value;
      if (key) this.ui.result(g.survivors.loadSlot(id, data.kind, key));
    }
    if (action === 'loUnload') this.ui.result(g.survivors.unloadSlot(id, data.kind));
    if (action === 'equipBag') this.ui.result(g.equipment.equip(id, data.item));
    if (action === 'itemToStore') this.ui.result(g.equipment.moveToStore(data.item));
    if (action === 'pickFromStore') this.pickFromStore(id);
    if (action === 'heal') this.ui.result(g.survivors.heal(id, data.key || null));
    if (action === 'starUpItem') { openStarUp(this.ui, 'item', data.id); return; }
    if (action === 'unequip') this.ui.result(g.equipment.unequip(id, data.slot));
    if (action === 'quickEquip') { smartQuickEquip(this.ui, id); return; }
    if (action === 'quickUnequip') this.ui.result(g.equipment.unequipAll(id));
    if (action === 'healAll') {
      this.ui.result(g.survivors.healAll());
      this.ui.refresh(true);
      return;
    }
    if (action === 'pickItem') this.pickItem(id, data.slot);
    this.ui.refresh(true);
  }

  /** 從其他頁面打開某位倖存者 */
  openDetail(id) {
    this.selId = id;
    this.view = 'detail';
    this.paneOpen = true;
    this.ui.switchTab('survivors');
  }

  /** 保留輸入中的數量；彈藥／藥品自動補給開關 */
  afterRender(el) {
    if (this.boundEl === el) return;
    this.boundEl = el;
    el.addEventListener('input', (e) => {
      if (e.target.classList?.contains('bag-qty')) this.bagQty = Number(e.target.value) || 1;
    });
    el.addEventListener('change', (e) => {
      if (this.ui.tab !== 'survivors') return;
      if (e.target.classList?.contains('lo-cage')) {
        this.ui.result(this.game.zpen.setCarry(this.game.survivors.get(this.selId), e.target.value === '1'));
        this.game.changed();
        this.ui.refresh(true);
      }
      if (e.target.classList?.contains('sv-job')) {
        this.ui.result(this.game.survivors.setJob(this.selId, e.target.value));
        this.game.changed();
        this.ui.refresh(true);
      }
      if (e.target.classList?.contains('lo-med')) {
        this.ui.result(this.game.survivors.setSupply(this.selId, 'med', e.target.value));
        this.game.changed();
        this.ui.refresh(true);
      }
      if (e.target.classList?.contains('rc-auto-min') || e.target.classList?.contains('rc-auto-n')) {
        this.game.survivors.setAutoRecruitPref(e.target.classList.contains('rc-auto-min') ? { min: e.target.value } : { n: e.target.value });
        this.game.changed();
        this.ui.refresh(true);
      }
      if (e.target.classList?.contains('keep-min')) {
        this.game.survivors.setKeepMin(e.target.value);
        this.game.changed();
        this.ui.refresh(true);
      }
      if (e.target.classList?.contains('lo-cap')) {
        this.ui.result(this.game.survivors.setAmmoCap(this.selId, e.target.value));
        this.game.changed();
        this.ui.refresh(true);
      }
    });
  }

  confirmDismiss(id) {
    const sv = this.game.survivors.get(id);
    if (!sv) return false;
    if (!confirm(`確定驅逐「${sv.name}」？此動作無法復原。身上的裝備、背包物品，以及彈藥欄、藥品欄的彈藥與藥品都會歸還倉庫（倉庫放不下的彈藥與藥品放進其他倖存者的背包）。`)) return false;
    return this.ui.result(this.game.survivors.dismiss(id)).ok;
  }

  /** 工作說明（問號）：每項工作的內容與這位倖存者的每小時產出 */
  jobsHelp(sv) {
    const lvMul = 1 + sv.level * 0.03;
    const rows = Object.entries(JOBS).map(([jid, j]) => {
      const mul = (j.classBonus?.[sv.classId] || 1) * lvMul;
      const out = Object.entries(j.produce).map(([k, v]) => `${icoOf(k)}${metaOf(k).name} ${(v * mul).toFixed(1)}`).join('、');
      return `<li class="${sv.job === jid ? 'on' : ''}"><b>${badge('job', jid, 18, j.icon)} ${j.name}</b>${j.classBonus?.[sv.classId] ? ` <span class="tag">本職業 ×${j.classBonus[sv.classId]}</span>` : ''}：${j.desc || ''}${out ? `<small class="muted block">每小時約：${out}</small>` : ''}</li>`;
    }).join('');
    return `<b>工作（閒置在避難所時生效）</b><ul class="skill-list">${rows}</ul>`;
  }

  /** v16：特質（一行小標籤） */
  traitRow(sv) {
    const list = this.game.survivors.traitsOf(sv);
    if (!list.length) return '';
    return `<div class="trt"><b>特質</b>${list.map((k) => `<span>${badge('tr', k, 16, TRAITS[k].icon)}<b>${TRAITS[k].name}</b>${TRAITS[k].desc}</span>`).join('')}</div>`;
  }

  /** 轉職任務（一行）：三個步驟的進度，點開看完整內容；完成後亮起 */
  questRow(sv) {
    const svs = this.game.survivors;
    const q = CLASS_QUESTS[sv.classId];
    if (!q) return '';
    const adv = svs.advOf(sv);
    const ready = !adv && svs.questDone(sv);
    const num = (st) => (st.key === 'farmMin' ? `${Math.floor(st.have / 60)}/${st.need / 60}時` : `${st.have}/${st.need}`);
    const right = adv ? '<i class="ok">✓ 已轉職</i>' : ready ? '<i class="go">可以轉職</i>'
      : !svs.questUnlocked(sv) ? `<i>Lv${svs.questLevel(sv)} 解鎖</i>`
        : svs.questSteps(sv).map((st) => `<i class="${st.done ? 'ok' : ''}">${st.done ? '✓' : num(st)}</i>`).join('');
    return `<button class="pq-row ${ready ? 'ready' : ''}" data-action="questOpen" data-id="${sv.id}">📜 <b>轉職：${adv ? adv.name : q.name}</b><span class="st">${right}</span>▸</button>`;
  }

  /** 轉職任務的完整內容（視窗） */
  openQuest(id) {
    const get = () => this.game.survivors.get(id);
    if (!get()) return;
    this.ui.modal.open({
      title: `📜 轉職任務：${escapeHtml(get().name)}`,
      body: this.questCard(get()),
      onAction: (action, data, m) => {
        if (action !== 'advPick') return;
        this.pickAdv(data);
        m.update(this.questCard(get()));
        this.ui.refresh(true);
      },
    });
  }

  pickAdv(data) {
    const a = CLASS_QUESTS[this.game.survivors.get(data.id)?.classId]?.adv.find((x) => x.id === data.adv);
    if (a && confirm(`轉職為「${a.name}」？\n${a.desc}\n\n轉職是永久的，之後不能更換。`)) this.ui.result(this.game.survivors.chooseAdv(data.id, data.adv));
  }

  /** v16：個人任務與轉職 */
  questCard(sv) {
    const g = this.game;
    const svs = g.survivors;
    const q = CLASS_QUESTS[sv.classId];
    if (!q) return '';
    const lv = svs.questLevel(sv);
    const adv = svs.advOf(sv);
    const steps = svs.questSteps(sv);
    const done = svs.questDone(sv);
    const fmt = (st) => (st.key === 'farmMin' ? `${Math.floor(st.have / 60)}/${st.need / 60} 小時` : `${st.have}/${st.need}`);
    const rows = steps.map((st, i) => `<div class="pq-step ${st.done ? 'done' : ''}"><span class="n">${st.done ? '✓' : i + 1}</span><div class="t"><b>${st.name}</b><small class="muted">${st.desc}（${fmt(st)}）</small>${!st.done && svs.questUnlocked(sv) && !adv ? `<div class="pq-bar"><i style="width:${Math.round((st.have / st.need) * 100)}%"></i></div>` : ''}</div></div>`).join('');
    const opts = q.adv.map((a) => {
      const pick = adv?.id === a.id;
      const action = !adv && done ? btn(`轉職為${a.name}`, 'advPick', { id: sv.id, adv: a.id }, { cls: 'btn-sm btn-primary' }) : '';
      return `<div class="spec ${pick ? 'pick' : ''}"><b>${badge('adv', a.id, 22, a.icon)} ${a.name}</b><small class="muted block">${a.desc}</small>${action}</div>`;
    }).join('');
    const sub = adv ? '（已轉職）' : !svs.questUnlocked(sv) ? `（Lv${lv} 解鎖）` : done ? '（已完成，可以轉職）' : '（三個步驟同時計算・完成後轉職）';
    return `<section class="sh-card pq-card"><h3>${q.name} <small class="muted">${sub}</small></h3>${rows}
      <div class="label">${adv ? '已轉職' : '完成後可選擇的轉職（二選一，永久）'}</div><div class="spec-grid">${opts}</div></section>`;
  }

  /** 右側（手機版為全頁）的倖存者詳情：裝備／能力技能／背包 */
  detailBody(id) {
    const g = this.game;
    const sv = g.survivors.get(id);
    if (!sv) return '<p class="muted">沒有倖存者。</p>';
    const cls = CLASSES[sv.classId];
    const s = g.survivors.stats(sv);
    const tab = ['gear', 'overview', 'bag'].includes(this.tab) ? this.tab : 'gear';
    const hp = g.survivors.hpOf(sv);
    const max = g.survivors.maxHp(sv);
    const load = g.survivors.bagLoad(sv);
    const cap = g.survivors.bagCap(sv);
    const eq = g.equipment;
    const bar = (icon, name, v, m, cls2, text = '') => `<div class="sv-bar" title="${name}"><small><span>${icon}</span><b>${Math.floor(v).toLocaleString()}/${m.toLocaleString()}${text}</b></small>${progressBar(m ? v / m : 0, cls2)}</div>`;
    const hurt = hp < max;
    const starving = g.survivors.isStarving();
    const tabBtn = (t, label) => `<button class="sv-tab ${tab === t ? 'active' : ''}" data-action="svTab" data-t="${t}">${label}</button>`;
    const idle = sv.status === 'idle';
    const jobOpts = Object.entries(JOBS).map(([jid, j]) => `<option value="${jid}" ${sv.job === jid ? 'selected' : ''}>${j.icon} ${j.name}${j.classBonus?.[sv.classId] ? ` ×${j.classBonus[sv.classId]}` : ''}</option>`).join('');
    const status = survivorStatus(g, sv, Date.now(), { job: false });
    const head = `<div class="sv-top">
        ${btn('☰', 'svBack', {}, { cls: 'btn-sm sv-back', title: '返回列表' })}
        <span class="sv-top-ic">${svIcon(g, sv, 42, '')}</span>
        <div class="grow"><div class="sv-top-nm"><b class="sv-name">${escapeHtml(sv.name)}${sv.isLeader ? ' 👑' : ''}${geneStar(g, sv)}</b>${sv.isLeader ? '' : this.avgQ(sv)}</div>
          <small class="sv-top-sub">${sv.isLeader ? '' : `<b style="color:${RARITIES[sv.rarity]?.color}">${RARITIES[sv.rarity]?.name || ''}</b> `}${g.survivors.className(sv)} Lv${sv.level}　⚔️ <b>${s.power.toLocaleString()}</b></small></div>
        ${this.navHtml()}
      </div>
      ${status ? `<div class="sv-status2">${status}</div>` : ''}
      <div class="sv-bars">
        ${bar('❤️', '生命', hp, max, sv.severe || hp / max < 0.3 ? 'danger' : 'hp')}
        ${bar('⭐', '經驗', sv.xp, xpToNext(sv.level), 'xp')}
        ${bar('🎒', '負重', load, cap, load >= cap ? 'danger' : 'load')}
      </div>
      <div class="sv-acts2 ${hurt ? 'many' : ''}">
        <span class="sv-jobsel"><select class="sv-job" aria-label="工作指派">${jobOpts}</select>${helpQ(this.jobsHelp(sv), 'sv-jobs')}</span>
        ${hurt ? btn('💊 治療', 'healOpen', {}, { title: starving ? '飢餓中：治療後生命仍會持續流失' : '' }) : ''}
        ${sv.level >= MAX_SURVIVOR_LEVEL && !sv.geneJob && g.survivors.geneStars(sv) < GENE.maxStars ? btn('🧬 基因改造', 'geneOpen', {}, { cls: 'btn-gene' }) : ''}
        ${idle ? btn('⚡ 快速換裝', 'quickEquip', {}, { cls: 'btn-primary', title: '從倉庫與在家隊員的背包，每個部位換上戰力最高的裝備' }) : ''}
        ${idle ? btn('🧺 脫裝', 'quickUnequip', {}, { title: '卸下身上全部裝備放回倉庫（倉庫滿了放自己的背包）', disabled: !SLOT_KEYS.some((k) => sv.equipment[k]) }) : ''}
      </div>
      <div class="sv-tabs">${tabBtn('gear', '裝備')}${tabBtn('overview', '能力技能')}${tabBtn('bag', `背包 ${eq.bagSlotsUsed(sv)}/${eq.bagSlotCap(sv)}`)}</div>`;
    const abHelp = `<div>每升 1 級：生命 +${g.survivors.growthPerLevel(sv, 'hp').toFixed(1)}、攻擊 +${g.survivors.growthPerLevel(sv, 'atk').toFixed(1)}、防禦 +${g.survivors.growthPerLevel(sv, 'def').toFixed(1)}。</div><div>右上角的 % 是素質，素質越高，基礎能力與每次升級的成長越多；素質 100% 以金色顯示。</div><div>素質在招募時決定；建造「脫胎換骨還你漂漂重生器」後可以重新洗鍊。</div>${hurt ? '<div>受傷時有醫療站或醫生照護才會慢慢恢復，也可以直接用藥；重傷要回到 30% 生命才能行動。</div>' : ''}`;
    const statsCard = `<div class="ab-head"><b>能力${helpQ(abHelp, 'sv-ab')}</b><small class="muted">成長 ×${g.survivors.growthMul(sv)}・暴傷 +${Math.round((s.critDmg - 1) * 100)}%${s.lifeSteal ? `・吸血 ${(s.lifeSteal * 100).toFixed(1)}%` : ''}</small>${sv.isLeader ? '' : this.avgQ(sv, '平均素質')}</div>${this.abilityCells(sv, s)}`;
    const canRb = !sv.isLeader && g.rebirth.level() > 0;
    const foot = sv.isLeader ? '' : `<div class="sv-acts2">${canRb ? btn('🧬 超渡他', 'rebirth', {}, { cls: 'rb-go', disabled: !idle, title: idle ? '' : '倖存者要在避難所內才能超渡' }) : ''}${btn('🚪 驅逐', 'dismiss', {}, { cls: 'btn-ghost', disabled: sv.status === 'exploring' })}</div>`;
    const bagCard = `<section class="sh-card">${this.bagHtml(sv)}</section>`;
    const body = {
      gear: this.gearTab(sv),
      overview: `<div class="sv-ov">${statsCard}${this.skillCells(sv)}${this.traitRow(sv)}${this.questRow(sv)}${foot}</div>`,
      bag: bagCard,
    }[tab];
    // 滑動切換後的進場動畫（只播一次）
    const anim = this.swipeDir ? (this.swipeDir > 0 ? 'sv-in-next' : 'sv-in-prev') : '';
    this.swipeDir = 0;
    return `<div class="sv-detail2 ${anim}" style="--cc:${cls.color}">${head}${body}</div>`;
  }

  /** 裝備頁：10 個小圖示格＋選取部位的詳細資料（手機版詳細資料在上方） */
  gearTab(sv) {
    const g = this.game;
    const away = sv.status !== 'idle';
    const keys = [...SLOT_KEYS, 'pet'];
    const sel = keys.includes(this.gearSel) ? this.gearSel : 'weapon';
    const cells = SLOT_KEYS.map((slot) => {
      const it = g.equipment.getItem(sv.equipment[slot]);
      const warn = slot === 'weapon' && it && g.equipment.ammoWarn(it, sv);
      const n = it ? 0 : this.candidates(sv.id, slot).length;
      return `<button class="st-cell ${sel === slot ? 'sel' : ''} ${it ? '' : 'empty'} ${warn ? 'warn' : ''}" style="--rc:${it ? RARITIES[it.rarity].color : '#78909c'}" data-action="gearSel" data-slot="${slot}" title="${escapeHtml(`${SLOTS[slot].name}：${it?.name || '空'}`)}">
        <small>${SLOTS[slot].name.replace('武器', '')}${lockIc(it)}</small>${it ? `<b>${it.level}</b>` : ''}${it ? gearIcon(it, 34, SLOTS[slot].icon) : iconImg(SLOT_ICON[slot], 34, SLOTS[slot].icon)}
        <span>${warn ? `⚠️ ${warn.level === 'low' ? '彈藥不足' : '無彈藥'}` : it ? escapeHtml(it.name) : n ? `可裝 ${n} 件` : '空'}</span>${it?.star ? `<i class="sg-star">${starTag(it.star)}</i>` : ''}</button>`;
    }).join('');
    const p = g.pets.of(sv);
    const pet = `<button class="st-cell ${sel === 'pet' ? 'sel' : ''} ${p ? '' : 'empty'}" style="--rc:${p ? petRarityColor(p.rarity) : '#78909c'}" data-action="gearSel" data-slot="pet"><small>寵物${lockIc(p)}</small>${p ? `<b>${p.level}</b>${petIcon(p, 34, PET_SPECIES[p.species].icon)}` : iconImg('dog', 34, '🐾')}<span>${p ? escapeHtml(g.pets.name(p)) : '空'}</span></button>`;
    const help = '戰鬥時優先使用遠程武器，子彈不足時自動改用近戰武器；生命低於 35% 時自動使用藥品欄的藥。子彈與藥品都會自動補給。';
    return `<div class="sg-lay"><div class="sg-main"><div class="sg-grid">${cells}${pet}</div>
        <div class="gear-head sg-pills">${this.medPill(sv)}${this.cagePill(sv)}${helpQ(help, 'sv-gear')}</div>
        ${away ? '<small class="muted block">已派出，回到避難所後才能更換裝備。</small>' : ''}</div>
      ${sel === 'pet' ? this.petDetail(sv, away) : this.slotDetail(sv, sel, away)}</div>`;
  }

  /** 選取部位的詳細資料與操作 */
  slotDetail(sv, slot, away) {
    const g = this.game;
    const it = g.equipment.getItem(sv.equipment[slot]);
    const n = away ? 0 : this.candidates(sv.id, slot).length;
    if (!it) {
      return `<aside class="cg-detail sg-detail"><div class="cg-top">${iconImg(SLOT_ICON[slot], 40, SLOTS[slot].icon)}<div class="grow"><b>${SLOTS[slot].name}</b><small class="muted block">${n ? `有 ${n} 件可以裝備` : away ? '尚未裝備' : '沒有可以裝備的物品'}</small></div></div>
        ${away ? '' : `<div class="st-acts one">${btn('裝備', 'pickItem', { slot }, { cls: 'btn-sm btn-primary', disabled: !n })}</div>`}</aside>`;
    }
    const better = !away && g.casino.betterBase(it);
    return `<aside class="cg-detail sg-detail st-gear" style="--rc:${RARITIES[it.rarity].color}">${itemCard(it, { ammoWarn: slot === 'weapon' ? g.equipment.ammoWarn(it, sv) : null })}
      ${slot === 'weapon' ? this.ammoRow(sv) : ''}
      ${better ? `<small class="su-hint" data-action="starUpItem" data-id="${it.id}">💡 倉庫有基底更好的「${escapeHtml(better.name)}」，可轉移星級</small>` : ''}
      ${away ? '' : `<div class="st-acts">${btn('更換', 'pickItem', { slot }, { cls: 'btn-sm btn-primary', disabled: !n })}${btn('卸下', 'unequip', { slot }, { cls: 'btn-sm' })}${btn('⭐ 升星', 'starUpItem', { id: it.id }, { cls: 'btn-sm' })}</div>`}</aside>`;
  }

  /** 寵物的詳細資料與操作 */
  petDetail(sv, away) {
    const g = this.game;
    const p = g.pets.of(sv);
    const others = g.pets.list.filter((x) => x.id !== p?.id).length;
    const pct = p ? Math.round(g.pets.powerPct(p) * 100) : 0;
    const chips = p ? g.pets.skills(p).map((k) => `<span class="chip">${badge('ps', k.id, 16, k.icon)} ${k.name}</span>`).join(' ') : '';
    const sub = p ? `${PET_SPECIES[p.species].type === 'combat' ? '⚔️ 戰鬥型' : '🧭 探索型'}・Lv${p.level}${pct ? `・戰力 +${pct}%` : ''}`
      : g.pets.houseLevel() ? (others ? `寵物屋有 ${others} 隻可帶` : '寵物屋沒有寵物') : '需要先建造🐾寵物屋';
    return `<aside class="cg-detail sg-detail" ${p ? `style="--rc:${petRarityColor(p.rarity)}"` : ''}><div class="cg-top">${p ? petIcon(p, 44, PET_SPECIES[p.species].icon) : iconImg('dog', 40, '🐾')}<div class="grow"><b>${p ? escapeHtml(g.pets.name(p)) : '寵物'}</b><small class="muted block">${sub}</small></div></div>
      ${p ? `<div>${petStatText(g, p).replace(/^\S+ /, '')}</div>${chips ? `<div class="chips">${chips}</div>` : ''}` : ''}
      ${away ? '' : `<div class="st-acts ${p ? 'two' : 'one'}">${btn(p ? '更換' : '帶寵物', 'svPet', {}, { cls: 'btn-sm btn-primary', disabled: !others })}${p ? btn('收回', 'svPetOff', { id: p.id }, { cls: 'btn-sm' }) : ''}</div>`}</aside>`;
  }

  /** 遠程武器卡片底部：使用的子彈與彈藥欄（一律自動補給） */
  ammoRow(sv) {
    const g = this.game;
    const need = g.survivors.ammoNeed(sv);
    if (!need) return '';
    const lo = g.survivors.loadout(sv).ammo;
    const qty = lo?.key === need.ammo ? lo.qty : 0;
    const max = g.survivors.slotMax(sv, 'ammo');
    const store = Math.floor(g.state.supplies?.[need.ammo] || 0);
    const sp = SUPPLIES[need.ammo];
    const ratio = qty / max;
    const warn = qty < max && store <= 0 && !(sv.bag?.[need.ammo] > 0) ? `<span class="neg">・倉庫沒有${escapeHtml(sp.name)}了</span>` : '';
    return `<div class="ammo-row ${ratio < 0.3 ? 'low' : ''}">${icoOf(need.ammo, 18)} ${escapeHtml(sp.name)} <b>${qty}</b>/${max}<span class="ammo-bar"><i style="width:${Math.round(ratio * 100)}%"></i></span>${this.ammoCapChip(sv, max)}<span class="auto-tag">🔄 自動補給</span>${warn}</div>`;
  }

  /** 彈藥攜帶數量：小標籤，點一下跳出原生選單（透明的下拉選單蓋在標籤上） */
  ammoCapChip(sv, max) {
    const opts = AMMO_CAP_OPTIONS.map((n) => `<option value="${n}" ${n === max ? 'selected' : ''}>${n} 發</option>`).join('');
    return `<label class="cap-chip" title="點一下選擇要攜帶的子彈數量">攜帶 ${max} <span class="dd">▾</span><select class="lo-cap" aria-label="子彈攜帶數量">${opts}</select></label>`;
  }

  /** 裝備標題旁：藥品欄與自動補給的種類（下拉選擇） */
  medPill(sv) {
    const g = this.game;
    const svs = g.survivors;
    const lo = svs.loadout(sv).med;
    const rules = svs.supplyRules(sv);
    const store = g.state.supplies || {};
    const keys = SUPPLY_KEYS.filter((k) => SUPPLIES[k].cat === 'med' && (SUPPLIES[k].heal || 0) > 0);
    const none = rules.med === MED_NONE;
    const opts = `<option value="${MED_NONE}" ${none ? 'selected' : ''}>🚫 不攜帶（藥品欄留空）</option>` + keys.map((k) => `<option value="${k}" ${rules.med === k ? 'selected' : ''}>${SUPPLIES[k].icon} ${SUPPLIES[k].name}（回復 ${Math.round(SUPPLIES[k].heal * 100)}%・倉庫 ${Math.floor(store[k] || 0)}）</option>`).join('');
    // 小標籤：藥名與數量；點一下跳出原生選單（透明的下拉選單蓋在標籤上）
    const cur = SUPPLIES[rules.med];
    if (none) return `<label class="med-chip empty" title="不攜帶藥品：戰鬥後不會自動用藥，點一下選擇要攜帶的藥品">🚫 不攜帶藥品 <span class="dd">▾</span><select class="lo-med" aria-label="自動補給的藥品">${opts}</select></label>`;
    return `<label class="med-chip ${lo ? '' : 'empty'}" title="藥品欄一律自動補給，點一下更換種類">${cur?.icon || '💊'} ${escapeHtml(cur?.name || '藥品')} <b>${lo?.key === rules.med ? lo.qty : 0}</b>/${LOADOUT_MAX.med} <span class="auto-tag">🔄</span> <span class="dd">▾</span><select class="lo-med" aria-label="自動補給的藥品">${opts}</select></label>`;
  }

  /** v19.5：裝備標題旁：捕捉籠（每人最多 1 個，自動補充；身上有籠子遇到殭屍才能帶回家） */
  cagePill(sv) {
    const P = this.game.zpen;
    if (!P || P.level() < 1) return '';
    const on = P.carries(sv);
    const has = sv.cage > 0;
    const opts = `<option value="1" ${on ? 'selected' : ''}>🪤 攜帶捕捉籠（自動補充・倉庫 ${P.item('cage')}）</option><option value="0" ${on ? '' : 'selected'}>🚫 不攜帶捕捉籠</option>`;
    return `<label class="med-chip cage-chip ${on && !has ? 'empty' : ''} ${on ? '' : 'off'}" title="身上有捕捉籠，探索遇到殭屍時才能抓回家；每人最多 1 個，用掉後從倉庫自動補充">${on ? `🪤 捕捉籠 <b>${has ? 1 : 0}</b>/1 <span class="auto-tag">🔄</span>` : '🚫 不帶捕捉籠'} <span class="dd">▾</span><select class="lo-cage" aria-label="攜帶捕捉籠">${opts}</select></label>`;
  }

  /** 可使用的藥品：每種藥品回復不同比例的生命（大型醫藥箱 100%），由玩家選擇要用哪一種 */
  medsHtml(sv) {
    const g = this.game;
    const meds = g.survivors.medicines(sv).filter((m) => m.bag > 0 || g.survivors.atShelter(sv));
    if (!meds.length) return `<p class="muted">沒有可用的藥品${g.survivors.atShelter(sv) ? '' : '（不在避難所時只能用身上帶的）'}。探索住宅、商店、超市、醫院可找到紗布、繃帶、醫藥箱等。</p>`;
    const lost = g.survivors.maxHp(sv) - g.survivors.hpOf(sv);
    return `<div class="med-list">${meds.map((m) => {
      const amt = Math.round(g.survivors.healAmount(sv, m.key));
      const where = [m.bag ? `身上 ${m.bag}` : '', m.store && g.survivors.atShelter(sv) ? `倉庫 ${m.store}` : ''].filter(Boolean).join('・');
      return `<button class="med-btn" data-action="heal" data-key="${m.key}">
        <span class="med-icon">${m.icon}</span><span class="grow"><b>${m.name}</b><small class="muted block">回復 ${Math.round(m.heal * 100)}%（+${amt}${amt > lost ? `，<b class="overflow">⚠️ 會溢出 ${amt - Math.round(lost)}</b>` : ''}）・${where}</small></span></button>`;
    }).join('')}</div>`;
  }

  /** 治療彈窗：選擇藥品；生命回滿後自動關閉 */
  openHeal(id) {
    const g = this.game;
    const body = () => {
      const sv = g.survivors.get(id);
      if (!sv) return '<p class="muted">找不到倖存者</p>';
      return `${hpBar(g, sv)}
        ${g.survivors.isStarving() ? '<p class="tag tag-red">🍽️ 飢餓中：治療後生命仍會持續流失，請盡快補充食物</p>' : ''}${this.medsHtml(sv)}`;
    };
    this.ui.modal.open({
      title: `💊 治療：${escapeHtml(g.survivors.get(id)?.name || '')}`,
      body: body(),
      onAction: (action, data, m) => {
        if (action !== 'heal') return;
        const r = this.ui.result(g.survivors.heal(id, data.key));
        const sv = g.survivors.get(id);
        if (r.ok && sv && g.survivors.hpOf(sv) >= g.survivors.maxHp(sv)) {
          m.close();
          return;
        }
        m.update(body());
      },
    });
  }

  /** v19.7：基因改造確認視窗 */
  openGene(id) {
    const g = this.game;
    const sv = g.survivors.get(id);
    if (!sv) return;
    const n = g.survivors.geneStars(sv);
    const to = n + 1;
    const max = GENE.maxStars;
    const s0 = g.survivors.stats(sv);
    const after = g.survivors.stats({ ...sv, level: 1, xp: 0, gene: to, geneSkillLv: Math.max(sv.geneSkillLv || 0, sv.level) });
    const dg = g.dungeon?.pendingDungeon(sv.id);
    const c = GENE.cost;
    const row = (k, v, cls = '') => `<div class="gn-row"><span>${k}</span><span class="${cls}">${v}</span></div>`;
    const star = (k) => `<i class="gene-st" style="color:${GENE_COLORS[k]}">★</i>`;
    const body = `<div class="gn-dlg">
      ${row('改造次數', `${n}/${max} → ${to}/${max} ${star(to)}`, 'ok')}
      ${row('等級', `Lv${sv.level} → Lv1（經驗歸零）`, 'bad')}
      ${row('全能力', `+${Math.round(GENE.statPct * n * 100)}% → +${Math.round(GENE.statPct * to * 100)}%`, 'ok')}
      ${row('所需時間', `⏳ ${geneHours(to)} 小時`)}
      ${row('戰力（改造後 Lv1）', `${s0.power.toLocaleString()} → 約 ${after.power.toLocaleString()}`, 'bad')}
      ${dg ? `<div class="gn-warn">⚠️ ${escapeHtml(sv.name)} 已報名地下感染區「${DUNGEONS[dg]?.name || dg}」，進行改造會自動取消報名</div>` : ''}
      <div class="gn-cost">費用：🧠 變異組織 ×${c.tissue}（有 ${g.zpen.item('tissue')}）・💉 突變血清 ×${c.serum}（有 ${g.zpen.item('serum')}）・💰 ${c.coins.toLocaleString()}</div>
      <div class="btn-row">${btn('確認改造', 'geneGo', {}, { cls: 'btn-primary btn-gene' })}${btn('取消', 'geneCancel', {}, { cls: 'btn-ghost' })}</div>
    </div>`;
    this.ui.modal.open({
      title: `🧬 基因改造：${escapeHtml(sv.name)}`,
      body,
      onAction: async (action, data, m) => {
        if (action === 'geneCancel') { m.close(); return; }
        if (action !== 'geneGo') return;
        const r = this.ui.result(await g.survivors.startGene(id));
        if (r.ok) m.close();
        this.ui.refresh(true);
      },
    });
  }

  /**
   * 個人背包（資源與負重）；在避難所時右側顯示倉庫，可存入／取出。
   * 倉庫的每種基本物資都是固定格子，只能改變存取數量。
   */
  /** 背包：方格排列，點一格後在下方操作（數量、存入倉庫、丟棄…） */
  bagHtml(sv) {
    const g = this.game;
    const eq = g.equipment;
    const bag = g.survivors.bagOf(sv);
    const home = g.survivors.atShelter(sv);
    const slots = eq.bagSlotCap(sv);
    const stacks = Object.keys(bag).filter((k) => bag[k] >= 1);
    const items = eq.bagItems(sv);
    if (this.bagSel && !stacks.includes(this.bagSel) && !items.some((it) => `item:${it.id}` === this.bagSel)) this.bagSel = null;
    const cells = [
      ...stacks.map((k) => `<button class="bag-tile ${this.bagSel === k ? 'on' : ''}" data-action="bagSel" data-k="${k}" title="${metaOf(k).name}">
        <span class="bag-ico">${icoOf(k, 24)}</span><small>${metaOf(k).name}</small><b>×${Math.floor(bag[k])}</b></button>`),
      ...items.map((it) => `<button class="bag-tile item ${this.bagSel === `item:${it.id}` ? 'on' : ''}" data-action="bagSel" data-k="item:${it.id}" style="--rc:${RARITIES[it.rarity].color}" title="${escapeHtml(it.name)}">
        <span class="bag-ico">${gearIcon(it, 24, ITEM_MODELS[it.model]?.icon || ITEM_TYPES[it.type]?.icon || '❔')}</span>${lockIc(it)}<small>${escapeHtml(it.name)}</small><b>戰力 ${it.power}</b></button>`),
    ];
    const used = eq.bagSlotsUsed(sv);
    for (let i = used; i < slots; i += 1) cells.push('<span class="bag-tile empty"></span>');
    let action = '<p class="muted bag-hint">點選上方的物品來存入倉庫、丟棄或裝備。</p>';
    if (this.bagSel && !this.bagSel.startsWith('item:')) {
      const k = this.bagSel;
      const have = Math.floor(bag[k]);
      const q = Math.min(have, Math.max(1, Math.floor(this.bagQty || have)));
      action = `<div class="bag-act">
        <div class="row-between"><b>${icoOf(k)} ${metaOf(k).name} ×${have}</b><small class="muted">每個重 ${unitWeight(k)}</small></div>
        <div class="bag-qty-row">${btn('−', 'bagStep', { d: -1 }, { cls: 'btn-sm', title: '減少' })}<input class="bag-qty" type="number" min="1" max="${have}" value="${q}" inputmode="numeric" aria-label="數量">${btn('+', 'bagStep', { d: 1 }, { cls: 'btn-sm', title: '增加' })}${btn('全部', 'bagMax', {}, { cls: 'btn-sm btn-ghost' })}</div>
        <div class="bag-act-btns">${home ? btn('存入倉庫', 'bagIn', { key: k }, { cls: 'btn-sm btn-primary' }) : '<small class="muted">不在避難所，無法存入倉庫</small>'}${btn('🗑️ 丟棄', 'bagDrop', { key: k }, { cls: 'btn-sm btn-danger' })}</div>
      </div>`;
    } else if (this.bagSel) {
      const it = eq.getItem(this.bagSel.slice(5));
      if (it) {
        action = `<div class="bag-act">${itemCard(it, { compact: true })}
          <div class="bag-act-btns">${sv.status === 'idle' ? btn('裝備', 'equipBag', { item: it.id }, { cls: 'btn-sm btn-primary' }) : ''}${home ? btn('存入倉庫', 'itemToStore', { item: it.id }, { cls: 'btn-sm' }) : ''}${btn('🔨 拆解', 'bagDismantle', { item: it.id }, { cls: 'btn-sm', disabled: it.locked, title: it.locked ? '已上鎖' : `拆解可得：${Object.entries(eq.dismantleValue(it)).map(([kk, v]) => `${metaOf(kk).name}×${v}`).join('、')}` })}${btn('🗑️ 丟棄', 'bagDropItem', { item: it.id }, { cls: 'btn-sm btn-danger', disabled: it.locked })}</div>
        </div>`;
      }
    }
    return `<div class="row-between"><h3>🎒 背包 <small class="muted">${used}/${slots} 格・負重 ${Math.floor(g.survivors.bagLoad(sv))}/${g.survivors.bagCap(sv)}</small></h3>
        <span class="btn-row">${home ? `${btn('📦 從倉庫拿取', 'pickFromStore', {}, { cls: 'btn-xs' })}${used ? btn('全部存入倉庫', 'bagAll', {}, { cls: 'btn-xs' }) : ''}` : ''}</span></div>
      <div class="bag-grid2">${cells.join('')}</div>
      ${action}
      ${home ? '' : '<small class="muted block">不在避難所，無法存取倉庫。</small>'}`;
  }

  /** 從倉庫拿取：消耗品可選數量或全部；裝備一件一格 */
  pickFromStore(svId) {
    const g = this.game;
    const eq = g.equipment;
    const body = () => {
      const sv = g.survivors.get(svId);
      const res = g.state.resources;
      const head = `<div class="btn-row">${btn('← 完成', 'back', {}, { cls: 'btn-sm' })}</div><p class="muted">${escapeHtml(sv?.name || '')} 的背包 ${eq.bagSlotsUsed(sv)} / ${eq.bagSlotCap(sv)} 格・負重 ${Math.floor(g.survivors.bagLoad(sv))} / ${g.survivors.bagCap(sv)}</p>`;
      const stack = (k, have) => `
        <div class="slot-cell stack">
          <div class="slot-main"><span class="slot-icon">${icoOf(k, 20)}</span><b>${metaOf(k).name}</b><span class="slot-qty">倉庫 ${Math.floor(have)}</span></div>
          <div class="slot-ctrl"><input type="number" min="1" step="1" value="10" inputmode="numeric" aria-label="數量">
            ${btn('放入背包', 'take', { key: k }, { cls: 'btn-xs btn-primary' })}${btn('全部', 'takeAll', { key: k }, { cls: 'btn-xs btn-ghost' })}</div>
        </div>`;
      const stacks = RESOURCE_KEYS.filter((k) => res[k] >= 1).map((k) => stack(k, res[k])).join('');
      const sup = g.state.supplies || {};
      const supplyHtml = Object.entries(SUPPLY_CATS).map(([cat, c]) => {
        const keys = SUPPLY_KEYS.filter((k) => SUPPLIES[k].cat === cat && sup[k] > 0);
        return keys.length ? `<h4>${c.icon} ${c.name}</h4><div class="slot-grid-bag">${keys.map((k) => stack(k, sup[k])).join('')}</div>` : '';
      }).join('');
      const list = eq.storeItems();
      const items = list.map((it) => itemCard(it, { compact: true, actions: btn('放入背包', 'takeItem', { id: it.id }, { cls: 'btn-xs btn-primary' }) })).join('');
      return `${head}<h4>🥫 消耗品</h4><div class="slot-grid-bag">${stacks || '<p class="muted">倉庫沒有消耗品。</p>'}</div>${supplyHtml}
        <h4>🎒 裝備（倉庫 ${eq.storeUsed()} / ${eq.storeCap()} 格）</h4><div class="grid">${items || '<p class="muted">倉庫沒有裝備。</p>'}</div>`;
    };
    this.ui.modal.open({
      title: '📦 從倉庫拿取',
      wide: true,
      body: body(),
      onAction: (action, data, m, el) => {
        if (action === 'back') {
          m.close();
          this.ui.refresh(true);
          return;
        }
        let r = null;
        if (action === 'take' || action === 'takeAll') {
          const n = action === 'takeAll' ? Infinity : Math.max(1, Math.floor(+el.closest('.slot-cell').querySelector('input').value || 1));
          r = g.survivors.withdraw(svId, data.key, n);
        }
        if (action === 'takeItem') r = eq.moveToBag(data.id, svId);
        if (r && !r.ok) this.ui.toastEl.show(r.reason, 'danger');
        g.changed();
        m.update(body());
      },
    });
  }

  /** 可換上的裝備：同部位、不是這位倖存者身上已穿的（其他人身上的也可以換過來） */
  /** v15.13：只列現在能換上的裝備（不含自己穿著的、別人穿著的、外出中的人背包裡的） */
  candidates(svId, slot) {
    const g = this.game;
    const sv = g.survivors.get(svId);
    return g.state.inventory.items.filter((i) => i.slot === slot && g.equipment.equippedBy(i.id)?.id !== svId && g.equipment.swappable(sv, i));
  }

  /** 裝備選擇頁：有返回按鈕，返回時回到倖存者的裝備頁 */
  pickItem(svId, slot) {
    const g = this.game;
    const sv = g.survivors.get(svId);
    const cur = g.equipment.getItem(sv?.equipment[slot]);
    const body = () => {
      // 依「對這位倖存者的戰力變化」排序
      const delta = new Map(this.candidates(svId, slot).map((it) => [it.id, g.equipment.powerDelta(sv, it)]));
      const items = this.candidates(svId, slot).sort((a, b) => delta.get(b.id) - delta.get(a.id) || b.power - a.power);
      const list = items.length
        ? items.map((it) => {
          const owner = g.equipment.equippedBy(it.id);
          const carrier = !owner && it.loc && it.loc !== 'store' ? g.survivors.get(it.loc) : null;
          return itemCard(it, {
            equippedBy: owner,
            carrier,
            ammoWarn: slot === 'weapon' ? g.equipment.ammoWarn(it, sv) : null,
            actions: `${btn('裝備', 'equip', { id: it.id }, { cls: 'btn-sm btn-primary' })}${compareHtml(g, it, cur, { who: sv?.name, delta: delta.get(it.id) })}`,
          });
        }).join('')
        : '<p class="muted">沒有可以裝備的物品。</p>';
      return `<div class="btn-row">${btn('← 返回', 'back', {}, { cls: 'btn-sm' })}</div>
        <p class="muted">${escapeHtml(sv?.name || '')} 目前的${SLOTS[slot].name}：${cur ? `<b>${escapeHtml(cur.name)}</b>（裝備戰力 ${cur.power}）` : '無'}・${escapeHtml(sv?.name || '')} 目前戰力 <b>${sv ? g.survivors.stats(sv, EquipmentSystem.modeOf(slot)).power : 0}</b></p>
        <div class="grid">${list}</div>`;
    };
    this.ui.modal.open({
      title: `${SLOTS[slot].icon} 選擇${SLOTS[slot].name}`,
      wide: true,
      body: body(),
      onAction: (action, data, m) => {
        if (action === 'back') {
          m.close();
          this.ui.refresh(true);
          return;
        }
        if (action === 'equip') {
          const r = this.ui.result(g.equipment.equip(svId, data.id));
          if (r.ok) {
            m.close();
            this.ui.refresh(true);
          } else m.update(body());
        }
      },
    });
  }
}
