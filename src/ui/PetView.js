import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn, helpQ, lockIc, progressBar } from './components.js';
import { PET, PET_SPECIES, petRarityColor, petRarityName, petXpToNext } from '../config/pets.js';
import { RARITIES } from '../config/equipment.js';
import { PET_KEEP_ORDER } from '../systems/PetSystem.js';
import { petCard, petStatText, petSkillHtml } from './petCards.js';
import { svIcon, petIcon } from './itemIcons.js';
import { svPickCard } from './survivorCard.js';

/** v18.6：避難所「🐾 寵物」分頁與寵物相關視窗的操作 */
export const PET_ACTIONS = ['petSel', 'petFilter', 'petAdopt', 'petDismiss', 'petAssign', 'petRecall', 'petRelease', 'petLock', 'petSell', 'petStray', 'petPick'];

/** 小卡片：等級（或待收養）、圖案、名字、主人（或剩餘時間） */
function petMini(g, p, sel, stray, now) {
  const sp = PET_SPECIES[p.species];
  const o = p.owner ? g.survivors.get(p.owner) : null;
  const sub = stray ? `剩 ${formatDuration(Math.max(0, PET.strayMs - (now - (p.at || 0))))}` : o ? `${svIcon(g, o, 14)}<span>${escapeHtml(o.name)}</span>` : '未指派';
  return `<button class="cg-card ${sel ? 'sel' : ''} ${stray ? 'new' : ''}" style="--rc:${petRarityColor(p.rarity)}" data-action="petSel" data-id="${p.id}" title="${escapeHtml(g.pets.name(p))}">
    ${stray ? '<span class="cg-tr new">待收養</span>' : `<span class="cg-tl">${lockIc(p)}Lv${p.level || 1}</span>`}${petIcon(p, 44, sp.icon)}<b>${escapeHtml(p.name)}</b><small>${sub}</small></button>`;
}

/** 選取的寵物（或待收養的流浪動物）：能力、技能與操作按鈕 */
function petDetail(g, p, stray, now) {
  const sp = PET_SPECIES[p.species];
  const pet = stray ? { ...p, level: 1, xp: 0 } : p;
  const lv = pet.level || 1;
  const max = lv >= PET.maxLevel;
  const need = petXpToNext(lv);
  let sub;
  let actions;
  let why = '';
  if (stray) {
    const fee = g.pets.fee(p);
    why = g.pets.houseLevel() < 1 ? '需要先建造寵物屋' : g.pets.room() < 1 ? '寵物屋已滿' : (g.state.resources.food || 0) < fee ? '食物不足' : '';
    sub = `${p.where ? `在「${escapeHtml(p.where)}」遇到・` : ''}${formatDuration(Math.max(0, PET.strayMs - (now - (p.at || 0))))}後離開`;
    actions = btn(`🐾 收養（🥫${fee.toLocaleString()}）`, 'petAdopt', { id: p.id }, { cls: 'btn-sm btn-primary', disabled: !!why, title: why }) + btn('放走', 'petDismiss', { id: p.id }, { cls: 'btn-sm btn-ghost' });
  } else {
    const o = p.owner ? g.survivors.get(p.owner) : null;
    sub = `Lv${lv}/${PET.maxLevel}・${o ? `跟隨 ${escapeHtml(o.name)}` : '未指派'}`;
    const lk = btn(p.locked ? '🔓 解鎖' : '🔒 上鎖', 'petLock', { id: p.id }, { cls: 'btn-sm', title: '上鎖後不能放生、不能刊登交易所' });
    const lockTip = p.locked ? '已上鎖，請先解鎖' : '';
    actions = p.owner
      ? btn('更換主人', 'petAssign', { id: p.id }, { cls: 'btn-sm btn-primary' }) + btn('收回', 'petRecall', { id: p.id }, { cls: 'btn-sm' }) + lk
      : btn('指派主人', 'petAssign', { id: p.id }, { cls: 'btn-sm btn-primary' })
        + ((g.market?.level() || 0) >= 1 ? btn('📤 交易所', 'petSell', {}, { cls: 'btn-sm', disabled: !!p.locked, title: lockTip || '刊登交易所' }) : '') + lk
        + btn('放生', 'petRelease', { id: p.id }, { cls: 'btn-sm btn-ghost', disabled: !!p.locked, title: lockTip });
  }
  return `<aside class="cg-detail" style="--rc:${petRarityColor(p.rarity)}">
    <div class="cg-top">${petIcon(p, 54, sp.icon)}<div class="grow"><b>${petRarityName(p.rarity)} ${sp.name}「${escapeHtml(p.name)}」</b><small>${sub}</small></div></div>
    ${stray ? '' : progressBar(max ? 1 : (p.xp || 0) / need, 'xp', max ? '已滿級' : `經驗 ${p.xp || 0}/${need}`)}
    <div class="pet-st">${petStatText(g, pet)}</div>
    ${petSkillHtml(g, pet)}
    ${why ? `<small class="neg">${why}</small>` : ''}
    <div class="cg-btns">${actions}</div>
  </aside>`;
}

/** 避難所的寵物分頁：小卡片列表（待收養排最前）＋一張詳細卡 */
export function petsTabHtml(ui) {
  const g = ui.game;
  const P = g.pets;
  const now = Date.now();
  const lv = P.houseLevel();
  const strays = P.strays(now);
  const list = P.list;
  const filter = ui.petFilter || 'all';
  const shown = list.filter((p) => (filter === 'idle' ? !p.owner : filter === 'all' ? true : PET_SPECIES[p.species].type === filter));
  const help = `<div>寵物跟著主人出門：戰鬥型提高戰力，探索型提高物資、探索速度與運載量。跟著主人探索、戰鬥會升級（最高 Lv${PET.maxLevel}，食物見底時不會成長）。</div><div>每隻每小時吃 🥫${PET.foodPerHour}。</div><div>探索時有機會遇到流浪動物，會在這裡等 ${Math.round(PET.strayMs / 3600000)} 小時，付食物就能收養，沒有收養會自己離開。</div>`;
  // v19.2：探索遇到的流浪動物留下的最低品級
  const cur = P.keepMin();
  const keepOpts = PET_KEEP_ORDER.map((r, i) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${i === 0 ? '全部留下' : i === PET_KEEP_ORDER.length - 1 ? `只留${RARITIES[r].name}` : `${RARITIES[r].name}以上`}</option>`).join('');
  const keep = lv > 0 ? `<span class="cg-r">留存<select class="keep-min pet-keep-min" aria-label="探索遇到的流浪動物留下品級">${keepOpts}</select>${helpQ('探索遇到的流浪動物，低於這個品級的自動放走。', 'pet-keep')}</span>` : '';
  const listed = P.listedCount();
  const head = `<div class="cg-head">🐾 寵物屋${lv > 0 ? ` Lv${lv}・${list.length}/${P.cap()}` : ''}${helpQ(`${help}${listed ? `<div>另有 ${listed} 隻掛在交易所，也佔名額。</div>` : ''}`, 'pet-intro')}${keep}</div>`;
  const noHouse = lv < 1 ? '<p class="neg">需要先在「設施」建造寵物屋，才能收養寵物。</p>' : '';
  const chips = list.length ? `<div class="chips">${[['all', `全部 ${list.length}`], ['combat', '⚔️ 戰鬥'], ['explore', '🧭 探索'], ['idle', `未指派 ${list.filter((p) => !p.owner).length}`]]
    .map(([k, l]) => `<button class="chip ${filter === k ? 'active' : ''}" data-action="petFilter" data-f="${k}">${l}</button>`).join('')}${helpQ('卡片可以自己排位子：電腦按住卡片拖曳，手機長按卡片再拖到想放的位置。待收養的固定排在最前面。', 'pet-order')}</div>` : '';
  const all = [...strays, ...shown];
  const sel = all.find((p) => p.id === ui.petSel) || shown[0] || strays[0];
  const body = sel
    ? `<div class="cg-lay"><div class="cg-list pet-list">${all.map((p) => petMini(g, p, p === sel, strays.includes(p), now)).join('')}</div>${petDetail(g, sel, strays.includes(sel), now)}</div>`
    : `<p class="muted">${list.length ? '沒有符合的寵物。' : '還沒有寵物。'}</p>`;
  return `<div class="cg">${head}${noHouse}${chips}${body}</div>`;
}

/** 選擇主人的視窗：在避難所、沒有外出的倖存者 */
export function openAssign(ui, petId) {
  const g = ui.game;
  const p = g.pets.get(petId);
  if (!p) return;
  let pick = null;
  const body = () => {
    const cards = g.state.survivors.filter((sv) => sv.status === 'idle').map((sv) => {
      const cur = g.pets.of(sv);
      const own = cur?.id === p.id;
      return svPickCard(g, sv, { action: 'petTo', sel: pick === sv.id, off: own, sub: own ? '目前主人' : cur ? `🐾 ${escapeHtml(cur.name)}` : '' });
    }).join('');
    const to = g.survivors.get(pick);
    const cur = to && g.pets.of(to);
    return `<p class="gd-top">${petStatText(g, p)}</p>${cards ? `<div class="svc-grid">${cards}</div>
      <div class="pick-foot svc-foot">${cur ? `<small class="muted">${escapeHtml(cur.name)} 會回到寵物屋</small>` : ''}${btn(to ? `🐾 交給 ${escapeHtml(to.name)}` : '請選一名倖存者', 'petPick', { pet: p.id, sv: pick || '' }, { cls: 'btn-primary', disabled: !to })}</div>`
      : '<p class="muted">沒有在避難所的倖存者（外出中的不能更換寵物）。</p>'}`;
  };
  ui.modal.open({
    title: `🐾 ${g.pets.name(p)} 要跟著誰？`,
    body: body(),
    onAction: (action, data, m) => {
      if (action === 'petTo') { pick = data.sv; m.update(body()); }
      if (action === 'petPick') { ui.result(g.pets.assign(data.pet, data.sv)); ui.modal.close(); ui.refresh(true); }
    },
  });
}

/** 倖存者寵物欄的「選擇寵物」視窗 */
export function openPetPicker(ui, svId) {
  const g = ui.game;
  const sv = g.survivors.get(svId);
  if (!sv) return;
  const list = g.pets.list.filter((p) => p.owner !== sv.id);
  const rows = list.map((p) => {
    const owner = p.owner ? g.survivors.get(p.owner) : null;
    return petCard(g, p, { owner: owner ? `🐾 目前跟著 ${escapeHtml(owner.name)}` : '<span class="muted">🏠 在寵物屋</span>', actions: btn('帶這隻', 'petPick', { pet: p.id, sv: sv.id }, { cls: 'btn-xs btn-primary', disabled: !!owner && owner.status !== 'idle' }) });
  }).join('');
  ui.modal.open({
    title: `🐾 ${sv.name} 的寵物`,
    body: rows ? `<div class="pet-grid">${rows}</div>` : `<p class="muted">${g.pets.houseLevel() ? '寵物屋裡沒有其他寵物。探索時有機會遇到流浪動物。' : '需要先在避難所建造🐾寵物屋。'}</p>`,
    onAction: (action, data) => { if (action === 'petPick') { ui.result(g.pets.assign(data.pet, data.sv)); ui.modal.close(); ui.refresh(true); } },
  });
}

/** 遇到流浪動物的視窗 */
export function openStray(ui, id) {
  const g = ui.game;
  const s = g.pets.strays().find((x) => x.id === id);
  if (!s) return;
  const sp = PET_SPECIES[s.species];
  const fee = g.pets.fee(s);
  const room = g.pets.room();
  const lv = g.pets.houseLevel();
  const pet = { ...s, level: 1, xp: 0 };
  const max = { ...s, level: PET.maxLevel };
  const why = lv < 1 ? '需要先建造🐾寵物屋才能收養。' : room < 1 ? '寵物屋已經滿了，先升級寵物屋或放生一隻。' : `寵物屋還有 ${room} 個空位。`;
  ui.modal.open({
    title: '🐾 遇到流浪動物',
    body: `<div class="adopt" style="--rc:${petRarityColor(s.rarity)}">
      <div class="big">${petIcon(s, 72, sp.icon)}</div>
      <p>${s.where ? `探索「${escapeHtml(s.where)}」時，` : ''}一隻流浪的${sp.name}跟在隊伍旁邊……</p>
      <b class="n">${escapeHtml(g.pets.name(s))}</b>
      <p>${petStatText(g, pet)}（Lv1）<br><small class="muted">滿級：${petStatText(g, max)}</small></p>
      <div style="text-align:left">${petSkillHtml(g, pet)}</div>
      <p class="muted" style="font-size:12.5px">${why}收養要花 🥫${fee.toLocaleString()} 食物（目前 🥫${Math.floor(g.state.resources.food || 0).toLocaleString()}）。之後也可以到「避難所 → 🐾 寵物」再決定，${Math.round(PET.strayMs / 3600000)} 小時內沒有收養就會離開。</p>
      <div class="btn-row" style="justify-content:center">${btn(`🐾 收養（🥫${fee.toLocaleString()}）`, 'petAdopt', { id: s.id }, { cls: 'btn-primary', disabled: lv < 1 || room < 1 || (g.state.resources.food || 0) < fee })}${btn('稍後決定', 'close', {}, { cls: '' })}${btn('放走', 'petDismiss', { id: s.id }, { cls: 'btn-ghost' })}</div>
    </div>`,
    onAction: (action, data) => {
      if (action === 'petAdopt') ui.result(g.pets.adopt(data.id));
      else if (action === 'petDismiss') ui.result(g.pets.dismiss(data.id));
      else return;
      ui.modal.close();
      ui.refresh(true);
    },
  });
}

/** 寵物分頁的操作；回傳是否處理了 */
export function petAction(ui, action, data) {
  const g = ui.game;
  if (!PET_ACTIONS.includes(action)) return false;
  if (action === 'petSel') ui.petSel = data.id;
  else if (action === 'petFilter') ui.petFilter = data.f;
  else if (action === 'petAdopt') {
    const r = g.pets.adopt(data.id);
    ui.result(r);
    if (r.ok) ui.petSel = r.pet.id;
  }
  else if (action === 'petDismiss') ui.result(g.pets.dismiss(data.id));
  else if (action === 'petAssign') openAssign(ui, data.id);
  else if (action === 'petRecall') ui.result(g.pets.assign(data.id, null));
  else if (action === 'petLock') ui.result(g.pets.toggleLock(data.id));
  else if (action === 'petRelease') {
    const p = g.pets.get(data.id);
    if (p && confirm(`放生${g.pets.name(p)}？會退回 🥫${Math.round(g.pets.fee(p) * PET.releaseRefund).toLocaleString()}，不能復原。`)) ui.result(g.pets.release(data.id));
  } else if (action === 'petSell') {
    ui.switchTab('market');
    const mp = ui.panels.market;
    if (mp) { mp.sub = 'exchange'; mp.exForm = { ...(mp.exForm || {}), view: 'post', side: 'sell', cat: 'pet' }; }
  } else if (action === 'petStray') openStray(ui, data.id);
  else if (action === 'petPick') { ui.result(g.pets.assign(data.pet, data.sv)); }
  ui.refresh(true);
  return true;
}
