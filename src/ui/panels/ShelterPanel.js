import { shareBtn, openShareDialog } from '../ShareDialog.js';
import { FACILITIES } from '../../config/facilities.js';
import { DEFENSES } from '../../config/defenses.js';
import { PRIMARY_DANGER_COEF, MAX_OUTPOSTS, SIEGE_SCALING } from '../../config/civilization.js';
import { facilitiesHtml, defenseHtml, showDetail } from '../BuildViews.js';
import { openAbandonDialog } from '../AbandonDialog.js';
import { siegeDetailHtml, raidRewardHtml } from '../SiegeResult.js';
import { escapeHtml } from '../../utils/dom.js';
import { battlesSectionHtml } from '../BattleLog.js';
import {
  btn, progressBar, metaOf, icoOf, pawBadge, zombieBadge,
  helpQ,
} from '../components.js';
import { formatDuration, formatNumber, haversine } from '../../utils/math.js';
import { BROADCAST, BROADCAST_LEVELS } from '../../config/broadcast.js';
import { MAP_EVENT_TYPES } from '../../config/mapEvents.js';
import { zoneAt } from '../../config/zones.js';
import { BUILD_QUEUE_SIZE } from '../../config/constants.js';
import { SUPPLIES } from '../../config/supplies.js';
import { petsTabHtml, petAction } from '../PetView.js';
import { collectTabHtml, collectAction } from '../CollectView.js';
import { zpenTabHtml, zpenAction } from '../ZombiePenView.js';
import { tabIcon, iconImg, badge } from '../itemIcons.js';

/** 總覽的彈藥・藥品庫存：短名稱與偏低門檻 */
const STOCK_SHORT = {
  ammo9: '9mm', shell12: '霰彈', ammo556: '5.56', ammo762: '7.62', ammo308: '.308', arrow: '箭矢',
  smallKit: '小藥箱', mediumKit: '中藥箱', largeKit: '大藥箱',
};
const STOCK_LOW = { ammo: 50, med: 10 };

/**
 * 避難所分頁（側邊/底部抽屜）：設施升級、施工佇列、防禦建築、事件紀錄。
 */
/** 避難所面板的分頁 */
/** v18.6：屍潮預警和前一晚比較（沒有前一晚紀錄時不顯示） */
export function siegeCompare(f, last) {
  if (!last || !(last.waves > 0)) return '';
  const d = (a, b, unit) => (a === b ? '' : `${a > b ? '<span class="neg">' : '<span class="pos">'}${unit}${a > b ? '+' : '−'}${Math.abs(a - b)}</span>`);
  const parts = [d(f.waves, last.waves, '波數 '), d(f.level, last.level, '等級 '), d(f.total, last.total, '數量 ')].filter(Boolean);
  return `<small class="muted">比前一晚：</small>${parts.length ? parts.join('・') : '<small class="muted">和前一晚相同</small>'}`;
}

const SHELTER_TABS = ['overview', 'facilities', 'defense', 'storage', 'garage', 'pets', 'zpen', 'collect'];
/** 避難所面板本身處理的操作（其餘在倉庫、車庫分頁時交給倉庫面板） */
const SHELTER_ACTIONS = ['bcLevels', 'shareDefense', 'gotoMap', 'upgrade', 'slot', 'viewBase', 'abandon', 'cancelBuild', 'toggleAlert', 'fdrSel', 'gotoTab', 'defBuild', 'defDemolish', 'defGarrison'];

export class ShelterPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    // 設施、防禦分頁目前選取的項目
    this.selFac = 'wall';
    this.selSlot = 0;
    this.selBuild = 'barricade';
  }

  /** 總覽：防守卡（警戒、屍潮、圍牆、火力、文明度）；計算方式與細項收在問號 */
  defenseCard(sh, siege) {
    const g = this.game;
    const civ = g.civilization;
    const b = civ.breakdown();
    const tier = civ.tier(b.total);
    const isPrimary = g.shelter.isPrimary(sh);
    const alert = g.shelter.alert;
    const wall = g.shelter.wallHp(sh) / g.shelter.wallMax(sh);
    const repairers = g.shelter.repairers().length;
    const noRepair = wall < 0.999 && !repairers;
    const wave = this.waveTile(sh, siege);
    const tile = (label, value, sub = '', cls = '', tail = '') => `<div class="ov-tile ${cls}"><div><small>${label}</small><b>${value}${sub ? ` <i>${sub}</i>` : ''}</b></div>${tail}</div>`;
    const cost = Object.entries(g.shelter.repairCostPerHp()).map(([k, v]) => `${metaOf(k).name} ${+(v * 100).toFixed(v * 100 < 10 ? 1 : 0)}`).join('・');
    const help = [
      `<b>警戒</b>：全部倖存者暫時改為防禦駐守，解除後恢復原本的工作。`,
      wave.help,
      `<b>圍牆</b>：${Math.floor(g.shelter.wallHp(sh))} / ${g.shelter.wallMax(sh)}，不會自行修復。目前修繕 ${repairers} 人・每秒 +${g.shelter.repairRate().toFixed(1)}，每 100 點耗 ${cost}。`,
      `<b>文明度</b>：建築 ${b.buildings}・玩家等級 ${b.player}・裝備 ${b.equipment}・科技 ${b.research}。文明度越高屍潮越強（殭屍 +${civ.levelBonus()} 級、頻率 ×${civ.spawnMul().toFixed(2)}），與天數無關；避難所屍潮倍率 ×${siege.sizeMul().toFixed(2)}。`,
      `<b>據點危險度 ${g.shelter.dangerLevel(sh)}</b>（${siege.zone().name}）= 建築基礎 ${g.shelter.baseDanger(sh)} + 文明度 ${b.total} × ${PRIMARY_DANGER_COEF}${isPrimary ? '' : '（前哨站不受文明度加成）'}，越高殭屍等級與屍潮頻率越高。`,
    ].filter(Boolean).map((x) => `<div>${x}</div>`).join('');
    // 平常不顯示，有狀況時才出現的提醒
    const notes = [];
    const note = (cls, text, tail = '') => notes.push(`<div class="ov-note ${cls}"><span>${text}</span>${tail}</div>`);
    const repairNote = this.repairWarn();
    if (repairNote) note('warn', repairNote);
    const used = g.equipment.storeUsed();
    const cap = g.equipment.storeCap();
    const full = used / Math.max(1, cap);
    if (full >= 0.85) note(full >= 1 ? 'warn' : 'info', `🗄️ 倉庫 ${used}/${cap}，${full >= 1 ? '已經滿了' : '快滿了'}`, btn('整理', 'shelterTab', { t: 'storage' }, { cls: 'btn-xs' }));
    const food = g.resources.rates().net.food || 0;
    if (food < 0) note('warn', `${icoOf('food')} 食物每小時 ${Math.round(food)}，升級農場或多探索食物來源`);
    const assist = this.assistText(sh);
    if (assist) note('info', assist);
    return `<section class="ov-card ${alert ? 'on' : ''}">
      <div class="ov-head">🛡️ ${alert ? '警戒中' : '防守'}${helpQ(help, 'ov-def')}${btn(alert ? '解除警戒' : '🚨 切換警戒', 'toggleAlert', {}, { cls: `btn-sm ov-r ${alert ? '' : 'btn-danger'}` })}</div>
      <div class="ov-tiles">
        ${tile(wave.label, wave.value, wave.sub)}
        ${tile('圍牆', `${Math.floor(wall * 100)}%`, noRepair ? '無人修繕' : `修繕 ${repairers} 人`, noRepair ? 'warn' : '', noRepair ? btn('指派', 'gotoTab', { tab: 'survivors' }, { cls: 'btn-xs btn-primary' }) : '')}
        ${tile('防禦 DPS', siege.defenseDps())}
        ${tile('文明度', b.total, `${tier.name}・${tier.next ? `差 ${tier.next.min - b.total} 升級` : '最高階段'}`)}
      </div>
      ${notes.join('')}
    </section>`;
  }

  /** 防守卡的屍潮格；廣播塔 Lv9 起天黑前預告波數與數量 */
  waveTile(sh, siege) {
    const g = this.game;
    const w = siege.waveInfo();
    if (siege.quiet()) return { label: '屍潮', value: '防線已破', sub: '今晚不再來襲' };
    if (w.active) {
      const help = `<b>屍潮</b>：殭屍 Lv${siege.zombieLevel()}・每波約 ${Math.round(siege.waveSize())} 隻，今晚共 ${w.maxWaves} 波。`;
      if (w.attacking) return { label: '屍潮進攻中', value: `第 ${w.wave}/${w.maxWaves} 波`, sub: `剩 ${w.left} 隻`, help };
      if (w.wave >= w.maxWaves) return { label: '今晚屍潮', value: '全部擊退', sub: `共 ${w.maxWaves} 波`, help };
      return { label: `下一波（${w.wave + 1}/${w.maxWaves}）`, value: `${w.nextIn} 秒後`, help };
    }
    const label = '今晚 22:00 屍潮';
    if (g.shelter.isPrimary(sh) && g.shelter.maxLevel('broadcast') >= BROADCAST.siegeWarn && !g.time.phase().zombies) {
      const f = siege.forecast();
      const cmp = siegeCompare(f, sh.lastSiege);
      return {
        label, value: `${f.waves} 波`, sub: `Lv${f.level}・約 ${f.total} 隻`,
        help: `<b>今晚屍潮</b>：每波約 ${f.first === f.last ? f.first : `${f.first}～${f.last}`} 隻。${cmp}`,
      };
    }
    return { label, value: `約 Lv${Math.min(SIEGE_SCALING.maxZombieLevel ?? Infinity, siege.zombieLevel() + 1)}` };
  }

  /** 總覽：施工中的項目（一項一行），空位合成一顆按鈕 */
  buildCard(sh, now) {
    const n = sh.buildQueue.length;
    const free = BUILD_QUEUE_SIZE - n;
    const rows = sh.buildQueue.map((q, i) => {
      const start = q.startAt || now;
      const name = q.kind === 'facility' ? FACILITIES[q.id].name : `${DEFENSES[q.id].name}（槽位 ${q.slot + 1}）`;
      return `<div class="ov-row"><span class="ov-name">${name} → Lv${q.targetLevel}</span>${progressBar((now - start) / Math.max(1, q.endAt - start), 'timer')}<small>${formatDuration(Math.max(0, q.endAt - now))}</small>${btn('取消', 'cancelBuild', { i }, { cls: 'btn-xs btn-ghost' })}</div>`;
    }).join('');
    return `<section class="ov-card"><div class="ov-head">🔨 施工 ${n}/${BUILD_QUEUE_SIZE}${free > 0 ? btn(`＋ 空位 ${free}`, 'shelterTab', { t: 'facilities' }, { cls: 'btn-xs btn-ghost ov-r' }) : ''}</div>${rows}</section>`;
  }

  /** 總覽：廣播塔提早偵測到的限時事件與空投（沒有時不顯示） */
  upcomingCard(sh, now) {
    const g = this.game;
    if (!g.shelter.isPrimary(sh) || g.shelter.maxLevel('broadcast') < BROADCAST.early) return '';
    const list = [...(g.mapEvents?.upcoming?.(now) || [])].sort((a, b) => a.start - b.start);
    if (!list.length) return '';
    return `<section class="ov-card"><div class="ov-head">📡 即將出現</div>${list.map((e) => {
      const T = MAP_EVENT_TYPES[e.type];
      const z = zoneAt(e.lat, e.lon);
      return `<div class="ov-row">${badge('mev', e.type, 18, T.icon)}<span class="ov-name">${T.name}</span><span class="zone-tag" style="--zc:${z.color}">${z.name}</span><small class="ov-r">${(haversine(sh.lat, sh.lon, e.lat, e.lon) / 1000).toFixed(1)} 公里・<b>${Math.max(1, Math.ceil((e.start - now) / 60000))} 分後</b></small></div>`;
    }).join('')}</section>`;
  }

  /** 總覽：彈藥與藥品庫存（倉庫數量；倖存者背包裡的收在問號） */
  stockCard() {
    const g = this.game;
    const store = g.state.supplies || {};
    const bag = {};
    g.state.survivors.forEach((sv) => Object.entries(sv.bag || {}).forEach(([k, v]) => { bag[k] = (bag[k] || 0) + (v || 0); }));
    const list = ['ammo', 'med'].flatMap((cat) => Object.entries(SUPPLIES).filter(([, d]) => d.cat === cat));
    const cells = list.map(([k, d]) => {
      const n = Math.floor(store[k] || 0);
      const cls = n <= 0 ? 'zero' : n < STOCK_LOW[d.cat] ? 'low' : '';
      return `<div class="ov-stk ${cls}" title="${escapeHtml(d.name)}${d.heal ? `・回復 ${Math.round(d.heal * 100)}%` : ''}">${icoOf(k)}<b>${formatNumber(n)}</b><small>${escapeHtml(STOCK_SHORT[k] || d.name)}</small></div>`;
    }).join('');
    const carried = list.filter(([k]) => Math.floor(bag[k] || 0) > 0).map(([k, d]) => `${escapeHtml(d.name)} ${formatNumber(Math.floor(bag[k]))}`).join('・');
    return `<section class="ov-card"><div class="ov-head">🎒 彈藥・藥品${helpQ(`<div>數量為倉庫庫存；橘色為偏低，紅色為沒有庫存。</div><div>倖存者背包另有：${carried || '無'}</div>`, 'ov-stock')}</div><div class="ov-stks">${cells}</div></section>`;
  }

  /** v18.4：廣播塔下一級（集結隊伍 +1，或下一個新效果） */
  bcNextText(lv) {
    const parts = [];
    if (lv + 2 <= BROADCAST.rallyMax) parts.push(`集結最多 ${lv + 2} 支隊伍`);
    const n = BROADCAST_LEVELS.find((x) => x.lv === lv + 1 && x.lv > 1);
    if (n) parts.push(n.text);
    if (parts.length) return parts.join('・');
    const f = BROADCAST_LEVELS.find((x) => x.lv > lv + 1);
    return f ? `沒有新效果（Lv${f.lv}：${f.text}）` : '沒有新效果';
  }

  /** v18.4：廣播塔各級效果 */
  openBroadcastLevels() {
    const lv = this.game.shelter.maxLevel('broadcast');
    const next = BROADCAST_LEVELS.find((x) => x.lv > lv);
    const done = BROADCAST_LEVELS.filter((x) => x.lv <= lv).length;
    this.ui.modal.open({
      title: '📡 廣播塔各級效果',
      body: `<p>📡 廣播塔 <b>Lv${lv}</b>：已開啟 ${done} 項效果。</p>${BROADCAST_LEVELS.map((x) => `<div class="lv-row ${x.lv <= lv ? 'ok' : x === next ? 'next' : ''}"><b>${x.lv <= lv ? '✓ ' : ''}Lv${x.lv}</b><span>${x.text}${x === next ? ' <small class="muted">（下一個）</small>' : ''}</span></div>`).join('')}`,
    });
  }

  waveText(siege) {
    const w = siege.waveInfo();
    if (siege.quiet()) return '💥 防線已破，今晚不再來襲';
    if (!w.active) return '☀️ 白天無屍潮';
    if (w.attacking) return `第 ${w.wave}/${w.maxWaves} 波進攻中（剩 ${w.left} 隻）`;
    if (w.wave >= w.maxWaves) return `✅ 今晚 ${w.maxWaves} 波屍潮已全部擊退`;
    return `下一波 ${w.nextIn} 秒後（今晚共 ${w.maxWaves} 波）`;
  }

  render() {
    const g = this.game;
    const st = g.state;
    const sh = this.ui.viewBase();
    const ui = this.ui;
    const head = `<div class="drawer-head"><b>${sh && g.shelter.isPrimary(sh) ? '⭐' : '🏴'} ${escapeHtml(sh?.name || '避難所')}</b>
      </div>`;
    if (!sh) {
      return `${head}<div class="empty">尚未建立避難所。<br>${btn('🗺️ 前往地圖選擇建築', 'gotoMap', {}, { cls: 'btn-primary' })}</div>`;
    }
    const now = Date.now();
    const tabs = st.bases.map((b) => {
      return `<button class="chip ${b.id === sh.id ? 'active' : ''}" data-action="viewBase" data-id="${b.id}">${g.shelter.isPrimary(b) ? '⭐' : '🏴'} ${escapeHtml(b.name)}</button>`;
    }).join('');
    const siege = g.siege.of(sh.id);
    const z = g.shelter.sizeInfo(sh);
    const tab = SHELTER_TABS.includes(ui.shelterTab) ? ui.shelterTab : 'overview';
    const inv = ui.panels.inventory;
    const storeN = `${g.equipment.storeUsed()}/${g.equipment.storeCap()}`;
    // 分頁選單：網頁版在左側直排，手機版在上方一列可左右滑動
    const navItem = (id, label, extra = '') => `<button class="sh-nav-item ${tab === id ? 'active' : ''}" data-action="shelterTab" data-t="${id}"><span>${label}</span>${extra ? `<small>${extra}</small>` : ''}</button>`;
    const nav = `<nav class="sh-nav" aria-label="避難所分頁">
      <div class="sh-base">
        <div class="sh-base-row"><b>${g.shelter.isPrimary(sh) ? '⭐' : '🏴'} ${escapeHtml(sh.name)}</b>${tab === 'overview' ? btn(g.shelter.isPrimary(sh) ? '🚚 搬遷' : '🏚️ 放棄', 'abandon', {}, { cls: 'btn-xs btn-ghost', title: g.shelter.isPrimary(sh) ? '搬遷避難所' : '放棄前哨站' }) : ''}</div>
        ${st.bases.length > 1 ? `<div class="sh-bases">${tabs}</div>` : ''}
      </div>
      <div class="sh-nav-list">
        ${navItem('overview', `${iconImg('tabShelter', 20, '🏠', 'ic-inline')} 總覽`)}
        ${navItem('facilities', `${iconImg('wall', 20, '🏗️', 'ic-inline')} 設施`, `施工 ${sh.buildQueue.length}/${BUILD_QUEUE_SIZE}`)}
        ${navItem('defense', `${iconImg('defMachineGun', 20, '🛡️', 'ic-inline')} 防禦`)}
        ${navItem('storage', `${iconImg('itemStore', 20, '🗄️', 'ic-inline')} 倉庫`, storeN)}
        ${navItem('garage', `${iconImg('car', 20, '🚗', 'ic-inline')} 車庫`, `${st.vehicles.length}/${g.vehicles.garageSize()}`)}
        ${g.shelter.isPrimary(sh) ? navItem('pets', `${iconImg('petHouse', 20, '🐾', 'ic-inline')} 寵物${g.pets.strays().length ? ` <i class="paw-b paw-inline">${pawBadge(g.pets.strays().length)}</i>` : ''}`, g.pets.houseLevel() ? `${g.pets.list.length}/${g.pets.cap()}` : '') : ''}
        ${g.shelter.isPrimary(sh) ? navItem('zpen', `${iconImg('zombiePen', 20, '🧟', 'ic-inline')} 殭屍${g.zpen.pending().length ? ` <i class="zb-b paw-inline">${zombieBadge(g.zpen.pending().length)}</i>` : ''}`, g.zpen.level() ? `${g.zpen.list.length}/${g.zpen.cap()}` : '') : ''}
        ${g.shelter.isPrimary(sh) ? navItem('collect', '🏆 收藏冊', (() => { const s = g.collect.summary(); return `${s.found}/${s.total}`; })()) : ''}
      </div>
    </nav>`;

    const sections = {
      overview: tab === 'overview' ? `<div class="ov">
        ${g.shelter.hasShelter() ? '' : `<div class="card warn">🏚️ 目前沒有避難所，無法生產與探索。${btn('🗺️ 到地圖選擇新的避難所', 'gotoMap', {}, { cls: 'btn-sm btn-primary' })}</div>`}
        ${this.defenseCard(sh, siege)}
        <div class="ov-grid">${this.buildCard(sh, now)}${this.upcomingCard(sh, now)}${this.stockCard()}</div>
      </div>` : '',
      facilities: tab === 'facilities' ? facilitiesHtml(this, sh) : '',
      defense: tab === 'defense' ? defenseHtml(this, sh) : '',
      storage: tab === 'storage' ? `<h3 class="sh-title">🗄️ 物品倉庫（${storeN} 格）</h3>${inv.renderItems()}` : '',
      garage: tab === 'garage' ? inv.renderGarage() : '',
      pets: tab === 'pets' ? petsTabHtml(ui) : '',
      zpen: tab === 'zpen' ? zpenTabHtml(ui) : '',
      collect: tab === 'collect' ? collectTabHtml(ui) : '',
    };
    void head;
    return `<div class="sh-layout">${nav}<div class="sh-main">${sections[tab]}</div></div>`;
  }

  /** 友好玩家的協防（避難所）：誰在協防、火力與今晚累計戰果 */
  assistText(base) {
    const g = this.game;
    if (!g.shelter.isPrimary(base)) return '';
    const list = g.assist.incoming();
    const log = base.assistLog?.list || {};
    if (!list.length && !Object.keys(log).length) return '';
    const names = list.map((h) => `${escapeHtml(h.name)}${h.kind === 'cover' ? '（防禦設施）' : `（${h.count} 人）`} 每秒 ${h.dps}`).join('、');
    const done = Object.values(log).map((x) => `${escapeHtml(x.name)} 傷害 ${x.dmg}・擊殺 ${x.kills}`).join('、');
    return `<div class="wide"><small>🛡️ 友好協防</small><b>${names || '目前沒有'}</b>${done ? `<small class="muted block">今晚累計：${done}</small>` : ''}</div>`;
  }

  /** 據點遭襲紀錄：防禦成功或失敗、損失資源、毀損建築、受重傷的人 */
  /** 地窖目前實際藏起了多少 */
  cellarNowHtml() {
    const c = this.game.shelter.cellarStatus();
    const res = Object.entries(c.res).map(([k, v]) => `${icoOf(k)} ${formatNumber(v)}`).join('・');
    return `<div class="cellar-now">🕳️ 目前藏起：${res}・💰 ${formatNumber(c.coins)}${c.matKinds ? `<small class="block">🔩 零件與布料 ${c.matKinds} 種，共藏起 ${formatNumber(c.mats)} 個（每種最多 ${c.matCap}）</small>` : ''}</div>`;
  }

  defenseLogHtml(since = Infinity, openBattle = null) {
    const list = this.game.state.defenseLog || [];
    const rows = list.slice(0, 15).map((e) => this.defenseCardHtml(e, { since, openBattle })).join('');
    return `<h4>🛡️ 據點遭襲紀錄</h4>${rows || '<p class="muted">據點還沒有被攻擊過。</p>'}`;
  }

  /** 一筆據點紀錄的卡片。shared：聊天室分享的詳細（不顯示未讀、分享按鈕與戰鬥明細，明細展開） */
  defenseCardHtml(e, { since = Infinity, openBattle = null, shared = false } = {}) {
    {
      const t = new Date(e.at);
      const pad = (v) => String(v).padStart(2, '0');
      const when = `${t.getMonth() + 1}/${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
      if (e.retreat) {
        return `<div class="card defense-log retreat">
        <div class="row-between"><b>${(e.at || 0) > since ? '<span class="tag tag-blue">未讀</span>' : ''}🏴‍☠️ 掠奪隊撤退</b><small class="muted">${when}</small></div>
        <div>${escapeHtml(e.attacker)}的掠奪隊見屍潮來襲，撤退了</div>
        <small class="muted block">目標：「${escapeHtml(e.baseName)}」・沒有交戰</small>
      </div>`;
      }
      const lost = Object.entries(e.lost || {}).map(([k, v]) => `${icoOf(k)}${metaOf(k).name} −${v}`);
      if (e.coins) lost.push(`💰 −${e.coins}`);
      const lines = [
        e.waves ? `🌊 擋下 ${e.waves} 波` : '',
        e.kills ? `☠️ 擊殺 ${e.kills}` : '',
        e.siege?.wallPct != null && e.success ? `🧱 城牆剩 ${e.siege.wallPct}%` : e.wallLost ? `🧱 圍牆 −${e.wallLost}` : '',
      ].filter(Boolean).join('・');
      const html = `<div class="card defense-log ${e.success ? 'ok' : 'fail'}">
        <div class="row-between"><b>${(e.at || 0) > since ? '<span class="tag tag-blue">未讀</span>' : ''}${e.success ? '🛡️ 防禦成功' : '💥 防禦失敗'}</b><span class="row-gap">${e.id && !shared ? shareBtn(this.game, 'defense', e.id) : ''}<small class="muted">${when}</small></span></div>
        <div>「${escapeHtml(e.baseName)}」遭 ${escapeHtml(e.attacker)} 攻擊</div>
        ${lines ? `<small class="muted block">${lines}</small>` : ''}
        ${e.reward ? `${raidRewardHtml(e, 'summary')}<details class="sr-details"><summary>查看獎勵明細</summary>${raidRewardHtml(e, 'detail')}</details>` : ''}
        ${e.siege ? `${siegeDetailHtml(e, 'summary')}<details class="sr-details"><summary>查看${e.success ? '獎勵' : '損失'}明細</summary>${siegeDetailHtml(e, 'detail')}</details>` : `
        ${lost.length ? `<div class="neg">損失資源：${lost.join('、')}</div>` : (e.success ? '<div class="pos">沒有損失資源</div>' : '')}
        ${e.damaged?.length ? `<div class="neg">毀損建築：${e.damaged.map(escapeHtml).join('、')}</div>` : ''}
        ${e.injured?.length ? `<div class="neg">🩸 重傷：${e.injured.map(escapeHtml).join('、')}</div>` : ''}`}
        ${e.assists?.length ? `<div class="chips">${e.assists.map((x) => `<span class="ally-chip">🛡️ 協防：${escapeHtml(x.name)}${x.cover ? ' 防禦設施' : ''}${x.dmg ? ` ${x.dmg.toLocaleString()} 傷害` : ''}${x.kills ? `・擊殺 ${x.kills}` : ''}${x.down ? `・${x.down} 人重傷` : ''}</span>`).join('')}</div>` : ''}
        ${e.note ? `<small class="muted block">${escapeHtml(e.note)}</small>` : ''}
        ${shared ? '' : battlesSectionHtml(this.game, e.battleIds, openBattle)}
      </div>`;
      return shared ? html.replace(/<details class="sr-details">/g, '<details class="sr-details" open>') : html;
    }
  }

  onAction(action, data) {
    const g = this.game;
    if (petAction(this.ui, action, data)) return;
    if (collectAction(this.ui, action, data)) return;
    if (zpenAction(this.ui, action, data)) return;
    if (action === 'gotoMap') this.ui.switchTab('map');
    const base = this.ui.viewBase();
    if (action === 'upgrade') this.ui.result(g.shelter.upgradeFacility(base, data.id));
    if (action === 'bcLevels') this.openBroadcastLevels();
    if (action === 'cancelBuild' && confirm(`取消施工？${this.refundText(base, +data.i)}`)) this.ui.result(g.shelter.cancelBuild(base, +data.i));
    if (action === 'slot') {
      this.selSlot = +data.slot;
      this.showDet = true;
      return;
    }
    if (action === 'fdrSel') {
      this.showDet = true;
      if (data.kind === 'build') this.selBuild = data.id;
      if (data.kind === 'fac') { this.selFac = data.id; this.ui.shelterTab = 'facilities'; }
      if (data.kind === 'def') { this.selSlot = +data.id; this.ui.shelterTab = 'defense'; }
      return;
    }
    if (action === 'defBuild') this.ui.result(g.shelter.buildDefense(base, +data.slot, data.type));
    if (action === 'defDemolish' && confirm('確定拆除？（不退還資源）')) this.ui.result(g.shelter.demolish(base, +data.slot));
    if (action === 'defGarrison') this.ui.result(g.shelter.garrison(base, +data.slot, data.id || null));
    if (action === 'viewBase') this.ui.setViewBase(data.id);
    if (action === 'abandon') openAbandonDialog(this.ui, base);
    if (action === 'toggleAlert') this.ui.result(g.shelter.setAlert(!g.shelter.alert));
    if (action === 'shareDefense') { openShareDialog(this.ui, 'defense', data.id); return; }
    if (action === 'gotoTab') {
      this.ui.switchTab(data.tab);
      return;
    }
    const tab = this.ui.shelterTab;
    const root = this.ui.panelEl;
    if ((tab === 'storage' || tab === 'garage') && !SHELTER_ACTIONS.includes(action)) {
      const inv = this.ui.panels.inventory;
      const input = root?.querySelector('#inv-drop-qty');
      if (input) inv.dropQty = Number(input.value) || 1;
      inv.onAction(action, data);
      this.ui.refresh(true);
      // 手機上詳細資訊在格子下方：選取後捲動到可見位置
      if (action === 'selSupply' || action === 'selItem') root?.querySelector('.inv-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  /** 取消施工的確認文字：目前會退還多少材料 */
  refundText(base, i) {
    const q = base?.buildQueue?.[i];
    if (!q) return '';
    const now = Date.now();
    const start = q.startAt || now;
    const done = Math.min(1, Math.max(0, (now - start) / Math.max(1, q.endAt - start)));
    return `目前可退還約 ${Math.round(90 * (1 - done))}% 材料，完成度越高退得越少。`;
  }

  /** 保留輸入中的值（面板每秒重新繪製） */
  afterRender(el) {
    if (this.showDet) {
      this.showDet = false;
      showDetail(el);
    }
    // 每秒重新繪製：保留手機版分頁列的捲動位置與「計算方式」的展開狀態
    const list = el.querySelector('.sh-nav-list');
    if (list) {
      list.scrollLeft = this.navScroll || 0;
      list.addEventListener('scroll', () => { this.navScroll = list.scrollLeft; }, { passive: true });
    }
    if (this.boundEl === el) return;
    this.boundEl = el;
    el.addEventListener('change', (e) => {
      // v19.2：寵物的探索遇到留存品級
      if (this.ui.tab === 'shelter' && e.target.classList?.contains('pet-keep-min')) {
        this.ui.result(this.game.pets.setKeepMin(e.target.value));
        this.game.changed?.();
        this.ui.refresh(true);
        return;
      }
      // v19.10：殭屍詳細資料的下拉選單（訓練能力、時數、陪練、血清、吞噬）記住選擇，面板每秒重畫時不會被重設
      if (this.ui.tab === 'shelter' && e.target.tagName === 'SELECT' && e.target.closest?.('.zp-detail')) {
        const cls = [...e.target.classList].find((c) => /^zp-(tr|se|fu)/.test(c));
        if (cls) {
          const id = this.game.zpen?.st?.sel || null;
          if (this.ui.zpFormId !== id) { this.ui.zpForm = {}; this.ui.zpFormId = id; }
          this.ui.zpForm[cls] = e.target.value;
          if (cls === 'zp-tr-stat' || cls === 'zp-tr-p') this.ui.refresh(true); // v19.17：時數選項依能力、陪練重算
          return;
        }
      }
      // v19.5：殭屍的捕捉留存品級
      if (this.ui.tab === 'shelter' && e.target.classList?.contains('zp-keep-min')) {
        this.ui.result(this.game.zpen.setKeepMin(e.target.value));
        this.game.changed?.();
        this.ui.refresh(true);
        return;
      }
      if (this.ui.tab !== 'shelter' || !e.target.classList?.contains('def-gar-sel')) return;
      this.ui.result(this.game.shelter.garrison(this.ui.viewBase(), +e.target.dataset.slot, e.target.value || null));
      this.game.changed?.();
      this.ui.refresh(true);
    });
    const save = (e) => {
      if (e.target.id === 'inv-drop-qty') this.ui.panels.inventory.dropQty = Number(e.target.value) || 1;
    };
    el.addEventListener('input', save);
    el.addEventListener('change', save);
  }

  /** 點避難所畫面上的防禦欄位：展開「防禦」分頁並選取該欄位 */
  openSlot(slot) {
    if (!this.ui.viewBase()) {
      this.ui.toastEl.show('請先建立避難所', 'danger');
      return;
    }
    this.selSlot = slot;
    this.showDet = true;
    this.game.bus.emit('ui:shelterTab', { tab: 'defense' });
  }

  /** 修繕狀態提示：缺零件改用純木材、木材不足無法修繕 */
  repairWarn() {
    const g = this.game;
    const rs = g.shelter.repairStatus();
    if (rs.mode === 'woodOnly') return `<small class="block" style="color:#ffb74d">⚠️ 缺少${rs.missing.map((k) => `${icoOf(k)}${metaOf(k).name}`).join('、')}，改用純木材修繕（每點耗木材 ×1.5、速度減半）</small>`;
    if (rs.mode === 'noWood') return '<small class="neg block">⚠️ 木材不足，無法修繕圍牆</small>';
    return '';
  }
}

