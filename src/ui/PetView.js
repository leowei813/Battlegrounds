import { escapeHtml } from '../utils/dom.js';
import { formatDuration } from '../utils/math.js';
import { btn, helpQ } from './components.js';
import { PET, PET_SPECIES, petRarityColor } from '../config/pets.js';
import { RARITIES } from '../config/equipment.js';
import { PET_KEEP_ORDER } from '../systems/PetSystem.js';
import { petCard, petStatText, petSkillHtml } from './petCards.js';
import { svIcon, petIcon } from './itemIcons.js';

/** v18.6：避難所「🐾 寵物」分頁與寵物相關視窗的操作 */
export const PET_ACTIONS = ['petFilter', 'petAdopt', 'petDismiss', 'petAssign', 'petRecall', 'petRelease', 'petSell', 'petStray', 'petPick'];

const ownerText = (g, p) => {
  const sv = p.owner ? g.survivors.get(p.owner) : null;
  return sv ? `🐾 跟隨：${escapeHtml(sv.name)}（${g.survivors.className(sv)} Lv${sv.level}）` : '<span class="muted">🏠 在寵物屋（未指派）</span>';
};

/** 待收養的流浪動物卡片 */
function strayCard(g, s, now) {
  const fee = g.pets.fee(s);
  const left = Math.max(0, PET.strayMs - (now - (s.at || 0)));
  return petCard(g, { ...s, level: 1, xp: 0 }, {
    owner: `<span class="muted">${s.where ? `在「${escapeHtml(s.where)}」遇到・` : ''}${formatDuration(left)}後離開</span>`,
    actions: btn(`🐾 收養（🥫${fee.toLocaleString()}）`, 'petAdopt', { id: s.id }, { cls: 'btn-xs btn-primary', disabled: g.pets.room() < 1 || (g.state.resources.food || 0) < fee })
      + btn('放走', 'petDismiss', { id: s.id }, { cls: 'btn-xs btn-ghost' }),
  });
}

/** 避難所的寵物分頁 */
export function petsTabHtml(ui) {
  const g = ui.game;
  const P = g.pets;
  const now = Date.now();
  const lv = P.houseLevel();
  const strays = P.strays(now);
  const list = P.list;
  const filter = ui.petFilter || 'all';
  const shown = list.filter((p) => (filter === 'combat' ? PET_SPECIES[p.species].type === 'combat' : filter === 'explore' ? PET_SPECIES[p.species].type === 'explore' : filter === 'idle' ? !p.owner : true));
  const head = `<h3 class="sh-title">🐾 寵物屋 <small class="muted">${lv > 0 ? `Lv${lv}・可養 ${P.cap()} 隻（${list.length}/${P.cap()}${P.listedCount() ? `・交易所 ${P.listedCount()}` : ''}）・每隻每小時吃 🥫${PET.foodPerHour}` : '尚未建造'}</small>${helpQ(`寵物跟著主人出門：戰鬥型提高戰力，探索型提高物資、探索速度與運載量。跟著主人探索、戰鬥會升級（最高 Lv${PET.maxLevel}，食物見底時不會成長）。探索時有機會遇到流浪動物，可以付食物收養。`, 'pet-intro')}</h3>`;
  const noHouse = lv < 1 ? `<p class="neg">需要先在「🏗️ 設施」建造🐾寵物屋，才能收養寵物。</p>` : '';
  // v19.2：探索遇到的流浪動物留下的最低品級
  const cur = P.keepMin();
  const keepOpts = PET_KEEP_ORDER.map((r, i) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${i === 0 ? '全部留下' : i === PET_KEEP_ORDER.length - 1 ? `只留${RARITIES[r].name}` : `${RARITIES[r].name}以上`}</option>`).join('');
  const keepRow = lv > 0 ? `<div class="keep-row">⚙️ 探索遇到留存品級<select class="keep-min pet-keep-min" aria-label="探索遇到的流浪動物留下品級">${keepOpts}</select>${helpQ('低於這個品級的流浪動物自動放走。', 'pet-keep')}</div>` : '';
  const strayHtml = strays.length ? `<h4>🐾 待收養（${strays.length}）${helpQ(`遇到的流浪動物會在這裡等 ${Math.round(PET.strayMs / 3600000)} 小時，沒有收養就會自己離開。`, 'pet-stray')}</h4>${keepRow}<div class="pet-grid">${strays.map((s) => strayCard(g, s, now)).join('')}</div>` : '';
  const chips = `<div class="chips">${[['all', `全部 ${list.length}`], ['combat', '⚔️ 戰鬥型'], ['explore', '🧭 探索型'], ['idle', `未指派 ${list.filter((p) => !p.owner).length}`]]
    .map(([k, l]) => `<button class="chip ${filter === k ? 'active' : ''}" data-action="petFilter" data-f="${k}">${l}</button>`).join('')}</div>`;
  const mkOk = (g.market?.level() || 0) >= 1;
  const cards = shown.map((p) => petCard(g, p, {
    xp: true,
    owner: ownerText(g, p),
    actions: p.owner
      ? btn('更換主人', 'petAssign', { id: p.id }, { cls: 'btn-xs' }) + btn('收回', 'petRecall', { id: p.id }, { cls: 'btn-xs btn-ghost' })
      : btn('指派主人', 'petAssign', { id: p.id }, { cls: 'btn-xs btn-primary' })
        + (mkOk ? btn('📤 刊登交易所', 'petSell', {}, { cls: 'btn-xs btn-ghost' }) : '')
        + btn('放生', 'petRelease', { id: p.id }, { cls: 'btn-xs btn-ghost' }),
  })).join('');
  return `${head}${noHouse}${strayHtml || (keepRow ? `<h4>🐾 待收養</h4>${keepRow}<p class="muted">目前沒有待收養的流浪動物。</p>` : '')}<h4>🐾 我的寵物</h4>${chips}<div class="pet-grid">${cards || '<p class="muted">還沒有寵物。</p>'}</div>`;
}

/** 選擇主人的視窗：在避難所、沒有外出的倖存者 */
export function openAssign(ui, petId) {
  const g = ui.game;
  const p = g.pets.get(petId);
  if (!p) return;
  const rows = g.state.survivors.filter((sv) => sv.status === 'idle').map((sv) => {
    const cur = g.pets.of(sv);
    return `<div class="card row-between"><div><b>${svIcon(g, sv, 20)} ${escapeHtml(sv.name)}</b> <small class="muted">${g.survivors.className(sv)} Lv${sv.level}</small>
      <small class="muted block">${cur ? `目前帶著 ${escapeHtml(g.pets.name(cur))}（會回到寵物屋）` : '沒有寵物'}</small></div>${btn(cur?.id === p.id ? '目前主人' : '選擇', 'petPick', { pet: p.id, sv: sv.id }, { cls: 'btn-xs btn-primary', disabled: cur?.id === p.id })}</div>`;
  }).join('');
  ui.modal.open({
    title: `🐾 ${g.pets.name(p)} 要跟著誰？`,
    body: `<p class="muted">${petStatText(g, p)}</p><div class="grid">${rows || '<p class="muted">沒有在避難所的倖存者（外出中的不能更換寵物）。</p>'}</div>`,
    onAction: (action, data) => { if (action === 'petPick') { ui.result(g.pets.assign(data.pet, data.sv)); ui.modal.close(); ui.refresh(true); } },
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
  if (action === 'petFilter') ui.petFilter = data.f;
  else if (action === 'petAdopt') ui.result(g.pets.adopt(data.id));
  else if (action === 'petDismiss') ui.result(g.pets.dismiss(data.id));
  else if (action === 'petAssign') openAssign(ui, data.id);
  else if (action === 'petRecall') ui.result(g.pets.assign(data.id, null));
  else if (action === 'petRelease') {
    const p = g.pets.get(data.id);
    if (p && confirm(`放生${g.pets.name(p)}？會退回 🥫${Math.round(g.pets.fee(p) * PET.releaseRefund).toLocaleString()}，不能復原。`)) ui.result(g.pets.release(data.id));
  } else if (action === 'petSell') {
    ui.switchTab('market');
    const mp = ui.panels.market;
    if (mp) { mp.sub = 'exchange'; mp.exForm = { ...(mp.exForm || {}), view: 'post', side: 'sell' }; }
  } else if (action === 'petStray') openStray(ui, data.id);
  else if (action === 'petPick') { ui.result(g.pets.assign(data.pet, data.sv)); }
  ui.refresh(true);
  return true;
}
