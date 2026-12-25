import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn, progressBar, helpQ, lockIc } from './components.js';
import { iconImg } from './itemIcons.js';
import { zombieImg } from './zombieArt.js';
import { clock } from './ZombieRaceView.js';
import { openArena, arenaEntry } from './ZombieArenaView.js';
import { ZombieRaceSystem } from '../systems/ZombieRaceSystem.js';
import {
  ZPEN, ZRACE, ZSTATS, ZSTAT_KEYS, ZSPECIES, ZITEMS, ZAPT_KEYS, ZRARITY_KEYS, zXpToNext, zRarityName, zRarityColor, zTrainCap,
} from '../config/zombiePen.js';
import { SUPPLIES } from '../config/supplies.js';
import { RESOURCES } from '../config/constants.js';

/** v19.4：避難所「🧟 殭屍圈養欄」分頁 */
export const ZPEN_ACTIONS = ['zpFilter', 'zpSel', 'zpAccept', 'zpDismiss', 'zpRelease', 'zpFeed', 'zpTrain', 'zpSerum', 'zpAnti', 'zpFuse', 'zpProcess', 'zpCraft', 'zpBuyCage', 'zpSign', 'zpUnsign', 'zpHeal', 'zpGoRace', 'zpLock', 'zpArena', 'zpTab', 'zpShop'];
const ZTABS = [['train', '訓練'], ['feed', '餵食'], ['serum', '血清'], ['fuse', '融合'], ['race', '競賽']];

const nameOf = (k) => (k === 'tissue' ? ZITEMS.tissue.name : RESOURCES[k]?.name || SUPPLIES[k]?.name || k);
const costText = (cost) => Object.entries(cost).map(([k, v]) => `${nameOf(k)} ${v}`).join('＋');
const aptCls = (a) => `zp-apt a${a}`;
const val = (sel) => document.querySelector(sel)?.value || '';

/** v19.17：說明一律收進問號，點開才顯示（同一時間只開一個） */
const zHelp = (ui, k, html) => helpQ(html, `zp-${k}`);

/** v19.4：競賽相關標籤（已報名、休息、受傷） */
function raceTags(P, z, now) {
  const out = [];
  if (P.game.zrace?.lockedId() === z.id) out.push('<span class="tag zp-t-race">🏁 已報名</span>');
  if (P.game.zarena?.lockedId() === z.id) out.push('<span class="tag zp-t-race">🏟️ 今晚大競技場</span>');
  // v19.17：比賽後的休息與受傷合併顯示成「休息」；被咬傷時註明可用止痛藥提前治好
  const i = P.injDays(z, now);
  const r = Math.max(P.restDays(z, now), i);
  if (r) out.push(`<span class="tag zp-t-rest">💤 休息 ${r} 天${i ? '（比賽被咬傷，可用止痛藥提前治好）' : ''}</span>`);
  return out.join('');
}

function statusTag(P, z, now) {
  const t = P.busy(z, now);
  if (t) return `<span class="tag zp-t-train">🏋️ 訓練${ZSTATS[t.stat].name} ${formatDuration(t.until - now)}</span>`;
  const host = P.partnerOf(z.id, now);
  if (host) return `<span class="tag zp-t-train">🤝 陪練 ${formatDuration(host.train.until - now)}</span>`;
  const rt = raceTags(P, z, now);
  return rt || '<span class="tag zp-t-ok">待命</span>';
}

/** v19.17：卡片上的短剩餘時間（2時25分／40分／<1分） */
const shortLeft = (ms) => {
  const m = Math.max(0, Math.ceil(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}時${String(m % 60).padStart(2, '0')}分` : m ? `${m}分` : '<1分';
};

/** v19.17：狀態徽章（卡片右上角圖示＋卡片下方狀態列，訓練中顯示剩餘時間） */
function cardStatus(P, z, now) {
  const t = P.busy(z, now);
  if (t) return { cls: 'tr', ic: '🏋️', txt: `${ZSTATS[t.stat].name} ${shortLeft(t.until - now)}` };
  const host = P.partnerOf(z.id, now);
  if (host) return { cls: 'tr', ic: '🤝', txt: `陪練 ${shortLeft(host.train.until - now)}` };
  if (P.game.zrace?.lockedId() === z.id) return { cls: 'rc', ic: '🏁', txt: '已報名' };
  if (P.game.zarena?.lockedId() === z.id) return { cls: 'rc', ic: '🏟️', txt: '大競技場' };
  // v19.17：比賽後的休息與受傷都顯示成「休息」（取較長的天數）
  const rd = Math.max(P.injDays(z, now), P.restDays(z, now));
  if (rd) return { cls: 'rs', ic: '💤', txt: `休息 ${rd} 天` };
  return null;
}

/** v19.17：精簡卡片（直式小卡：圖、名稱、等級、腐化條、狀態） */
function card(P, z, now, sel) {
  const sp = ZSPECIES[z.sp];
  const c = zRarityColor(z.r);
  const dc = Math.round(P.decay(z, now) * 100);
  const st = cardStatus(P, z, now);
  return `<button class="zp-card ${sel ? 'sel' : ''}" style="--rc:${c}" data-action="zpSel" data-id="${z.id}" title="${zRarityName(z.r)} ${sp.name}・腐化 ${dc}%">
    <span class="zp-lv">Lv${z.lv}</span>${st ? `<i class="zp-dot ${st.cls}">${st.ic}</i>` : ''}${z.locked ? `<span class="zp-lock">${lockIc(z)}</span>` : ''}
    <span class="zp-ic">${zombieImg(z.sp, 52, c)}</span>
    <b class="zp-nm">${escapeHtml(z.name)}</b>
    <small class="zp-sp">${zRarityName(z.r)}・${sp.name}</small>
    <span class="zp-dc ${dc >= 80 ? 'hi' : ''}" title="腐化 ${dc}%"><i style="width:${dc}%"></i></span>
    ${st ? `<span class="zp-st ${st.cls}">${st.ic} ${st.txt}</span>` : ''}</button>`;
}

function pendingCard(P, p, now) {
  const sp = ZSPECIES[p.sp];
  const left = Math.max(0, ZPEN.pendingMs - (now - (p.at || 0)));
  const title = `${zRarityName(p.r)} ${sp.name}${p.where ? `・在「${p.where}」抓到` : ''}`;
  return `<div class="zp-pd" style="--rc:${zRarityColor(p.r)}" title="${escapeHtml(title)}">${zombieImg(p.sp, 40, zRarityColor(p.r))}
    <span class="t"><b>${sp.name}</b><small class="zp-apts">${ZSTAT_KEYS.map((k) => `<i class="${aptCls(p.apt[k])}" title="${ZSTATS[k].name}">${p.apt[k]}</i>`).join('')}</small><small>剩 ${shortLeft(left)}</small></span>
    ${btn('✓', 'zpAccept', { id: p.id }, { cls: 'btn-primary', disabled: P.room() < 1, title: '收容' })}${btn('✕', 'zpDismiss', { id: p.id }, { cls: 'btn-ghost', title: '放生' })}</div>`;
}

function detail(ui, P, z, now) {
  const g = ui.game;
  const sp = ZSPECIES[z.sp];
  const c = zRarityColor(z.r);
  const lock = P.raceLock(z);
  const busy = P.busy(z, now) || P.partnerOf(z.id, now) || lock;
  const xpPct = z.lv >= ZPEN.maxLevel ? 1 : (z.xp || 0) / zXpToNext(z.lv);
  const stats = ZSTAT_KEYS.map((k) => {
    const v = P.stat(z, k);
    const mx = P.statMax(z, k);
    return `<div class="zp-stat" title="${v}/${mx}"><span>${ZSTATS[k].icon} ${ZSTATS[k].name}</span>${progressBar(v / Math.max(1, mx), '', '')}<i class="${aptCls(z.apt[k])}">${z.apt[k]}</i><b>${v}</b></div>`;
  }).join('');
  const meat = Math.floor(g.state.resources.meat || 0);
  const mLeft = P.feedLeft(z, 'meat', now);
  const tLeft = P.feedLeft(z, 'tissue', now);
  const maxed = z.lv >= ZPEN.maxLevel;
  const others = P.list.filter((o) => o.id !== z.id);
  const idleOthers = others.filter((o) => !P.busy(o, now) && !P.partnerOf(o.id, now) && !o.locked); // v19.17：鎖定的不能被吞噬
  // v19.10：記住這隻殭屍的下拉選單選擇（面板每秒重畫）
  const f = ui.zpFormId === z.id ? (ui.zpForm || {}) : {};
  const sel = (cls, v) => (f[cls] === String(v) ? ' selected' : '');
  // v19.14：訓練選單：已到這個等級上限的能力標示「已滿」且不能選
  const tcap = zTrainCap(z.lv);
  const trainOpts = () => `<select class="zp-tr-stat">${ZSTAT_KEYS.map((k) => { const full = (z.tr?.[k] || 0) >= tcap; return `<option value="${k}"${full ? ' disabled' : k === curStat ? ' selected' : ''}>${ZSTATS[k].name}${full ? '（已滿）' : `（還能 +${P.trainLeft(z, k)}）`}</option>`; }).join('')}</select>`;
  // v19.17：時數依「選的能力剩多少可練」與「有沒有陪練」決定，會練超過的時數不能選
  const okStats = ZSTAT_KEYS.filter((k) => P.trainLeft(z, k) > 0);
  const curStat = okStats.includes(f['zp-tr-stat']) ? f['zp-tr-stat'] : okStats[0];
  const withP = !!f['zp-tr-p'] && others.some((o) => o.id === f['zp-tr-p']);
  const mulP = withP ? ZPEN.spar.mainMul : 1;
  const okH = ZPEN.trainHours.filter((h) => curStat && P.trainHourOk(z, curStat, h, withP));
  const curH = okH.includes(+f['zp-tr-h']) ? +f['zp-tr-h'] : okH[okH.length - 1];
  const hourOpts = ZPEN.trainHours.map((h) => {
    const ok = okH.includes(h);
    const pt = Math.round(h * ZPEN.trainPtPerHour * mulP * 10) / 10;
    return `<option value="${h}"${ok ? (h === curH ? ' selected' : '') : ' disabled'}>${h} 小時（+${pt}）${ok ? '' : '・會超過'}</option>`;
  }).join('');
  const statOpts = (cls) => `<select class="${cls}">${ZSTAT_KEYS.map((k) => `<option value="${k}"${sel(cls, k)}>${ZSTATS[k].name}</option>`).join('')}</select>`;
  const cores = Object.entries(P.st.cores).filter(([, n]) => n > 0);
  const fuseOpts = [
    ...idleOthers.map((o) => `<option value="z:${o.id}"${sel('zp-fu', `z:${o.id}`)}>${escapeHtml(`${o.name}（${zRarityName(o.r)} ${ZSPECIES[o.sp].name} Lv${o.lv}）`)}</option>`),
    ...cores.map(([r, n]) => `<option value="c:${r}"${sel('zp-fu', `c:${r}`)}>${zRarityName(r)}殭屍核心 ×${n}</option>`),
  ].join('');
  const sMax = P.serumMax(z);
  // v19.27：操作分成五個小分頁，一次只顯示一種
  const tab = ZTABS.some(([k]) => k === ui.zpTab) ? ui.zpTab : 'train';
  const pane = {
    train: () => `<div class="zp-form zp-tf">${trainOpts()}<select class="zp-tr-h">${hourOpts}</select>
      <select class="zp-tr-p"><option value="">不陪練</option>${idleOthers.filter((o) => !P.canTrain(o, now)).map((o) => `<option value="${o.id}"${sel('zp-tr-p', o.id)}>🤝 ${escapeHtml(o.name)} 陪練</option>`).join('')}</select>
      ${btn('開始訓練', 'zpTrain', { id: z.id }, { cls: 'btn-sm btn-primary', disabled: !!busy })}${zHelp(ui, 'train', `每小時花 🍖${ZPEN.trainMeatPerHour}，能力 +${ZPEN.trainPtPerHour}、經驗 +${ZPEN.trainXpPerHour}。找另一隻待命的殭屍陪練，效果 ×${ZPEN.spar.mainMul}（陪練的那隻也拿一半經驗）。會練超過上限的時數不能選。`)}</div>`,
    feed: () => `<h4>🍖 餵食 <small class="muted">今天還能吃 🍖${mLeft}・🧠${tLeft}</small></h4>
    ${maxed ? '' : `<div class="zp-xp">${progressBar(xpPct, '', `經驗 ${z.xp || 0}/${zXpToNext(z.lv)}`)}</div>`}
    <div class="btn-row">${btn(`🍖×1（+${ZPEN.meatXp}）`, 'zpFeed', { id: z.id, k: 'meat', n: 1 }, { cls: 'btn-sm', disabled: !!lock || maxed || !mLeft || meat < 1 })}${btn('🍖×10', 'zpFeed', { id: z.id, k: 'meat', n: 10 }, { cls: 'btn-sm', disabled: !!lock || maxed || !mLeft || meat < 1 })}${btn(`🍖吃滿 ${Math.min(mLeft, meat)}`, 'zpFeed', { id: z.id, k: 'meat', n: mLeft }, { cls: 'btn-sm btn-primary', disabled: !!lock || maxed || !mLeft || meat < 1 })}${btn(`🧠×1（+${ZPEN.tissueXp}）`, 'zpFeed', { id: z.id, k: 'tissue', n: 1 }, { cls: 'btn-sm', disabled: !!lock || maxed || !tLeft || P.item('tissue') < 1 })}</div>`,
    serum: () => `<h4>💉 突變血清 <small class="muted">擁有 ${P.item('serum')}・防腐劑已用 ${z.anti || 0}/${ZPEN.antiMax}</small>${zHelp(ui, 'serumUse', '指定一項能力，素質提升一級（最高 S，一定成功）。旁邊的防腐劑可以延長壽命。')}</h4>
    <div class="zp-form">${statOpts('zp-se-stat')}${btn(`使用（${z.serum || 0}/${sMax}）`, 'zpSerum', { id: z.id }, { cls: 'btn-sm', disabled: !!lock || (z.serum || 0) >= sMax || P.item('serum') < 1 })}
      ${btn(`🧴 防腐劑 +${ZPEN.antiDays} 天（擁有 ${P.item('anti')}）`, 'zpAnti', { id: z.id }, { cls: 'btn-sm', disabled: (z.anti || 0) >= ZPEN.antiMax || P.item('anti') < 1 })}</div>`,
    fuse: () => `<h4>🧬 吞噬融合 <small class="muted">繼承 ${z.inh || 0}/${ZPEN.inheritMax}</small>${zHelp(ui, 'fuse', `吞掉另一隻殭屍或殭屍核心換大量經驗，有機率繼承較好的素質（同種類機率較高，每隻最多繼承 ${ZPEN.inheritMax} 次）。被吞噬的殭屍會消失；🔒 鎖定的殭屍不會出現在名單裡。`)}</h4>
    <div class="zp-form"><select class="zp-fu">${fuseOpts || '<option value="">沒有可以吞噬的對象</option>'}</select>${btn('吞噬', 'zpFuse', { id: z.id }, { cls: 'btn-sm btn-danger', disabled: !fuseOpts || !!busy })}</div>`,
    race: () => raceBox(ui, P, z, now),
  }[tab]();
  return `<aside class="zp-detail" style="--rc:${c}">
    <div class="zp-dh"><span class="zp-big">${zombieImg(z.sp, 84, c)}</span><div class="zp-di">
      <div class="zp-dt"><div class="zp-dl"><b class="zp-dn">${escapeHtml(z.name)}</b><span>Lv${z.lv}</span>${zHelp(ui, 'stats', `${sp.trait.icon} <b>${sp.trait.name}</b>：${sp.trait.desc}<br>字母＝素質（成長速度，D→S）。長條＝目前能力／上限（含訓練 +${ZPEN.trainMax}）。Lv${z.lv} 每項最多訓練 +${tcap}，升級後上限提高。<br>腐化滿了會自然死亡，留下殭屍核心。`)}</div><small class="muted">${zRarityName(z.r)}・${sp.name}</small>
        <span class="zp-ops">${btn(z.locked ? '🔒' : '🔓', 'zpLock', { id: z.id }, { cls: `btn-sm ${z.locked ? 'btn-primary' : 'btn-ghost'}`, title: z.locked ? '已上鎖，點一下解除' : '上鎖：不會被吞噬、不能放生' })}${btn('放生', 'zpRelease', { id: z.id }, { cls: 'btn-sm btn-ghost', disabled: !!busy || !!z.locked })}</span></div>
      <div class="zp-stats">${stats}</div></div></div>
    <p class="zp-line">🧪 腐化 ${Math.round(P.decay(z, now) * 100)}%・約 ${Math.ceil(P.daysLeft(z, now))} 天 ${statusTag(P, z, now)}</p>
    <div class="zp-tabs">${ZTABS.map(([k, l]) => `<button class="${k === tab ? 'sel' : ''}" data-action="zpTab" data-t="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div>
    <div class="zp-pane">${pane}</div>
  </aside>`;
}

/** v19.4：殭屍詳細資料的競賽區塊（報名、取消、治療、戰績） */
function raceBox(ui, P, z, now) {
  const R = ui.game.zrace;
  if (!R) return '';
  const locked = R.lockedId() === z.id;
  const phase = R.phase(now);
  const why = R.canSignup(z, now);
  const inj = P.injDays(z, now);
  const rec = `出賽 ${z.races || 0} 場・冠軍 ${z.wins || 0}・前三 ${z.podium || 0}`;
  const sign = locked
    ? (phase === 'signup' ? btn('取消報名', 'zpUnsign', {}, { cls: 'btn-sm btn-ghost' }) : '<span class="tag zp-t-race">🏁 已報名，等待開賽</span>')
    : btn('🏁 報名今天的競賽', 'zpSign', { id: z.id }, { cls: 'btn-sm btn-primary', disabled: !!why, title: why });
  const T = ZombieRaceSystem.times(ZombieRaceSystem.day(now));
  const cd = phase === 'signup' ? `⏳ 報名截止倒數 <b>${clock(T.lock - now)}</b>` : phase === 'bet' || phase === 'wait' ? `⏳ 今天報名已截止・開賽倒數 <b>${clock(T.race - now)}</b>` : `⏳ 明天報名開放倒數 <b>${clock(ZombieRaceSystem.times(ZombieRaceSystem.day(now) + 1).start - now)}</b>`;
  return `<h4>🏁 殭屍競賽 <small class="muted">${rec}</small>${zHelp(ui, 'race', `每天 00:00～17:00 報名、21:00 開賽，每人每天派 1 隻。比賽後要休息才能再報名；被咬傷時可用止痛藥提前治好。${locked ? '<br>已報名：開賽結算前不能訓練、餵食、融合、使用血清、治療或放生。' : ''}`)}</h4>
    <div class="zp-count">${cd}</div>
    <div class="btn-row">${sign}${inj ? btn(`🩸 治療（止痛藥 ×${ZRACE.healCost.painkiller}）`, 'zpHeal', { id: z.id }, { cls: 'btn-sm', disabled: locked }) : ''}${btn('查看競賽', 'zpGoRace', {}, { cls: 'btn-sm btn-ghost' })}</div>
    ${!locked && why && phase === 'signup' && why !== '已經報名了' ? `<small class="muted block">${escapeHtml(why)}</small>` : ''}
    ${inj && !locked ? `<small class="neg block">⚠️ 帶傷出賽：能力 −${Math.round((1 - ZRACE.injuredMul) * 100)}%，比賽中有 ${Math.round(ZRACE.injuredDeathP * 100)}% 機率死亡</small>` : ''}
`;
}

function workshop(ui, P) {
  const g = ui.game;
  const it = (k) => `${ZITEMS[k].icon}${ZITEMS[k].name} <b>${P.item(k)}</b>`;
  const pr = ZPEN.process;
  const cage = P.cagePrice();
  const left = P.cageBuyLeft();
  // v19.5：每個道具的問號說明（點開）
  const help = (k, html) => zHelp(ui, k, html);
  const H = {
    cage: help('cage', `<b>🪤 捕捉籠</b>：探索隊伍搜完地點時，倉庫有捕捉籠就有機會抓到殭屍（安全區 ${Math.round(ZPEN.capture.safe * 100)}%～深淵 ${Math.round(ZPEN.capture.abyss * 100)}%），每位倖存者可以在裝備頁攜帶 1 個（在避難所時自動從倉庫補充），探索遇到殭屍時身上有籠子才能帶回家，帶回時用掉 1 個；收容或放生不消耗，低於留存品級的不帶回、也不消耗。黑市每天限購 ${ZPEN.cageBuyDaily} 個。`),
    tissue: help('tissue', `<b>🧠 變異組織</b>：高級飼料，每個 +${ZPEN.tissueXp} 經驗（腐肉的 ${ZPEN.tissueXp / ZPEN.meatXp} 倍），每隻每天最多吃 ${ZPEN.tissueDaily} 個；也是製作突變血清的材料。打倒 Boss、變異巢穴與世界 BOSS 結算、危險區以上的空投會取得。`),
    anti: help('anti', `<b>🧴 防腐劑</b>：每劑讓殭屍的壽命延長 ${ZPEN.antiDays} 天（每隻最多 ${ZPEN.antiMax} 劑）。殭屍約 30～45 天腐化滿會自然死亡並留下殭屍核心，適合用在想長期培養的主力。`),
    serum: help('serum', `<b>💉 突變血清</b>：指定一項能力，素質提升一級（D→C→B→A→S，最高 S，一定成功）。每隻一輩子最多 ${ZPEN.serumMax} 劑，傳奇 ${ZPEN.serumMax + 1} 劑。`),
    meat: help('meat', `<b>🍖 腐肉</b>：一般飼料，每塊 +${ZPEN.meatXp} 經驗，每隻每天最多吃 ${ZPEN.feedDaily} 塊；訓練也會用到。打倒殭屍每隻 ${ZPEN.meatPerKill}、屍潮守城每隻 ${ZPEN.meatPerSiegeKill}、離線防守每隻 ${ZPEN.meatPerOfflineKill}，也可以用食物加工。`),
  };
  const itH = (k) => `<span>${it(k)}${H[k]}</span>`;
  return `<section class="sh-card zp-shop"><h4>擁有${help('src', `🍖 腐肉：打倒殭屍每隻 ${ZPEN.meatPerKill}、屍潮守城每隻 ${ZPEN.meatPerSiegeKill}、離線防守每隻 ${ZPEN.meatPerOfflineKill}。<br>🧠 變異組織：打倒 Boss、變異巢穴與世界 BOSS 結算、危險區以上的空投。`)}</h4>
    <div class="zp-items">${['cage', 'tissue', 'anti', 'serum'].map(itH).join('')}<span>${iconImg('meat', 18, '🍖')}腐肉 <b>${Math.floor(g.state.resources.meat || 0)}</b>${H.meat}</span></div>
    <div class="zp-row"><span>🍖 加工腐肉：🥫${pr.food}＋粗布 ${pr.coarse} → 🍖${pr.meat}</span><span>${btn('×1', 'zpProcess', { n: 1 }, { cls: 'btn-sm' })}${btn('×10', 'zpProcess', { n: 10 }, { cls: 'btn-sm' })}</span></div>
    <div class="zp-row"><span>🪤 捕捉籠：${costText(ZPEN.cageCost)}</span><span>${btn('製作', 'zpCraft', { k: 'cage', n: 1 }, { cls: 'btn-sm', disabled: !P.canCraft('cage') })}${btn(`黑市買 💰${cage.toLocaleString()}（今天剩 ${left}/${ZPEN.cageBuyDaily}）`, 'zpBuyCage', { n: 1 }, { cls: 'btn-sm', disabled: (g.state.player.coins || 0) < cage || left < 1 })}</span></div>
    <div class="zp-row"><span>🧴 防腐劑：${costText(ZPEN.antiCost)}</span><span>${btn('製作', 'zpCraft', { k: 'anti', n: 1 }, { cls: 'btn-sm', disabled: !P.canCraft('anti') })}</span></div>
    <div class="zp-row"><span>💉 突變血清：${costText(ZPEN.serumCost)}</span><span>${btn('製作', 'zpCraft', { k: 'serum', n: 1 }, { cls: 'btn-sm', disabled: !P.canCraft('serum') })}</span></div>
  </section>`;
}

/** 工坊視窗（製作籠子、藥劑、加工腐肉） */
function openShop(ui) {
  const body = () => workshop(ui, ui.game.zpen);
  ui.modal.open({
    title: '🛠️ 圈養欄工坊',
    body: body(),
    live: body,
    onAction: (action, data, m) => { if (zpenAction(ui, action, data)) m.update(body()); },
  });
}

export function zpenTabHtml(ui) {
  const g = ui.game;
  const P = g.zpen;
  const now = Date.now();
  const lv = P.level();
  P.initOrder();
  const list = P.list;
  const pend = P.pending(now);
  const f = ui.zpFilter || 'all';
  const resting = (z) => P.restDays(z, now) || P.injDays(z, now);
  const canRace = (z) => !P.busy(z, now) && !P.partnerOf(z.id, now) && !P.restDays(z, now) && g.zarena?.lockedId() !== z.id;
  const shown = list.filter((z) => (f === 'idle' ? !P.busy(z, now) && !P.partnerOf(z.id, now) : f === 'train' ? P.busy(z, now) || P.partnerOf(z.id, now) : f === 'race' ? canRace(z) : f === 'rest' ? resting(z) : true));
  if (!P.get(P.st.sel)) P.st.sel = list[0]?.id || null;
  const sel = P.get(P.st.sel);
  const head = `<h3 class="sh-title">${iconImg('zombiePen', 22, '🧟', 'ic-inline')} 殭屍圈養欄 <small class="muted">${lv > 0 ? `Lv${lv}・${list.length}/${P.cap()} 隻` : '尚未建造'}</small>${zHelp(ui, 'intro', `探索搜完地點時，隊員身上帶著 🪤捕捉籠（每人 1 個，在裝備頁設定，出門時從倉庫自動補充；倉庫 ${P.item('cage')}）就有機會抓到殭屍。用 🍖腐肉餵食、訓練培養；殭屍會慢慢腐化，腐化滿了會自然死亡並留下殭屍核心。每天可以派 1 隻參加殭屍競賽（市場→地下賭場→殭屍競賽）。<br>卡片可以自己排位子：電腦按住卡片拖曳，手機長按卡片再拖。`)}${lv > 0 ? arenaEntry(g, now) : ''}</h3>
    ${lv < 1 ? '<p class="neg">需要先在「🏗️ 設施」建造🧟殭屍圈養欄，才能收容殭屍。</p>' : ''}`;
  const chips = `<div class="chips zp-ch">${[['all', `全部 ${list.length}`], ['idle', '待命'], ['train', '訓練中'], ['race', '可出賽'], ['rest', '休息']].map(([k, l]) => `<button class="chip ${f === k ? 'active' : ''}" data-action="zpFilter" data-f="${k}">${l}</button>`).join('')}${btn('🛠️ 工坊', 'zpShop', {}, { cls: 'btn-sm zp-sb' })}</div>`;
  // v19.5：捕捉留存品級
  const cur = P.keepMin();
  const keepOpts = ZRARITY_KEYS.map((r, i) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${i === 0 ? '全部留下' : i === ZRARITY_KEYS.length - 1 ? `只留${zRarityName(r)}` : `${zRarityName(r)}以上`}</option>`).join('');
  const keepRow = lv > 0 ? `留存<select class="keep-min zp-keep-min" aria-label="捕捉到的殭屍留下品級">${keepOpts}</select>${zHelp(ui, 'keep', '低於這個品級的殭屍不會抓回來，也不消耗捕捉籠。')}` : '';
  const pendHtml = lv > 0 ? `<div class="zp-ph">🪤 待收容 <b>${pend.length}</b>${zHelp(ui, 'pend', `抓回來的殭屍要在 ${Math.round(ZPEN.pendingMs / 60000)} 分鐘內決定收容或放生，沒有收容會掙脫跑掉。<br>✓ 收容、✕ 放生。`)}<span class="zp-keep">${keepRow}</span></div>${pend.length ? `<div class="zp-pds">${pend.map((p) => pendingCard(P, p, now)).join('')}</div>` : ''}` : '';
  const cards = shown.map((z) => card(P, z, now, sel && z.id === sel.id)).join('');
  return `${head}${pendHtml}${sel ? detail(ui, P, sel, now) : ''}
    ${chips}<div class="zp-grid zp-list">${cards || '<p class="muted">還沒有殭屍。</p>'}</div>`;
}

export function zpenAction(ui, action, data) {
  if (!ZPEN_ACTIONS.includes(action)) return false;
  const g = ui.game;
  const P = g.zpen;
  if (action === 'zpFilter') ui.zpFilter = data.f;
  else if (action === 'zpSel') P.st.sel = data.id;
  else if (action === 'zpLock') ui.result(P.toggleLock(data.id));
  else if (action === 'zpAccept') ui.result(P.accept(data.id));
  else if (action === 'zpDismiss') ui.result(P.dismiss(data.id));
  else if (action === 'zpRelease') {
    const z = P.get(data.id);
    if (z && confirm(`放生${P.name(z)}？不能復原。`)) ui.result(P.release(data.id));
  } else if (action === 'zpFeed') ui.result(P.feed(data.id, data.k, +data.n || 1));
  else if (action === 'zpTrain') ui.result(P.train(data.id, val('.zp-tr-stat'), +val('.zp-tr-h') || 1, val('.zp-tr-p') || null));
  else if (action === 'zpSerum') ui.result(P.useSerum(data.id, val('.zp-se-stat')));
  else if (action === 'zpAnti') ui.result(P.useAnti(data.id));
  else if (action === 'zpFuse') {
    const v = val('.zp-fu');
    const z = P.get(data.id);
    if (!v || !z) return true;
    if (v.startsWith('c:')) ui.result(P.fuseCore(z.id, v.slice(2)));
    else {
      const o = P.get(v.slice(2));
      if (o && confirm(`讓 ${z.name} 吞噬${P.name(o)}？被吞噬的殭屍會消失，不能復原。`)) ui.result(P.fuse(z.id, o.id));
    }
  } else if (action === 'zpProcess') ui.result(P.process(+data.n || 1));
  else if (action === 'zpCraft') ui.result(P.craft(data.k, +data.n || 1));
  else if (action === 'zpBuyCage') ui.result(P.buyCage(+data.n || 1));
  else if (action === 'zpSign') {
    const z = P.get(data.id);
    if (z && (!P.injDays(z) || confirm(`${z.name} 受傷中，帶傷出賽能力 −20%、有 15% 機率死亡。確定要報名？`))) ui.result(g.zrace.signup(data.id));
  } else if (action === 'zpUnsign') ui.result(g.zrace.cancel());
  else if (action === 'zpHeal') ui.result(P.heal(data.id));
  else if (action === 'zpGoRace') ui.openRace?.();
  else if (action === 'zpArena') openArena(ui);
  else if (action === 'zpTab') ui.zpTab = data.t;
  else if (action === 'zpShop') { openShop(ui); return true; }
  ui.refresh(true);
  return true;
}

void ZAPT_KEYS;
