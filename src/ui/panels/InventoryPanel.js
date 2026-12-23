import { openStarUp } from '../StarUpView.js';
import { starTag } from '../cardArt.js';
import { dgCraftInfo } from '../DungeonView.js';
import {
  SLOTS, ITEM_TYPES, RARITIES, RARITY_ORDER, ITEM_MODELS, rarityIndex,
} from '../../config/equipment.js';
import { escapeHtml } from '../../utils/dom.js';
import { formatNumber } from '../../utils/math.js';
import {
  btn, itemCard, needHtml, progressBar, statRangeLine, affordable, metaOf, icoOf,
  helpQ,
} from '../components.js';
import { VEHICLES, VEHICLE_CATS, VEHICLE_TRAITS } from '../../config/vehicles.js';
import {
  SUPPLIES, SUPPLY_KEYS, SUPPLY_CATS, AMMO_RECIPES, MED_RECIPES, AMMO_FOR, AMMO_RECOVER,
} from '../../config/supplies.js';
import { STACK_MAX } from '../../config/equipment.js';
import { DG_GEAR } from '../../config/dungeons.js';
import { iconImg, gearIcon, gearIconKey, SUPPLY_CAT_ICON, svIcon, vehicleIcon } from '../itemIcons.js';

/** 設計圖的裝備部位標籤（遠程武器另外標示槍種） */
function slotTag(type, slot = ITEM_TYPES[type]?.slot) {
  const sl = SLOTS[slot];
  if (!sl) return '';
  const sub = slot === 'weapon' && ITEM_TYPES[type] ? `・${ITEM_TYPES[type].name}` : '';
  return `<span class="slot-tag">${iconImg(gearIconKey(null, type, slot), 16, sl.icon, 'ic-inline')} ${sl.name}${sub}</span>`;
}

/**
 * 製作分頁（裝備與載具製作）；倉庫裝備清單與車庫顯示在避難所頁的「倉庫」「車庫」分頁。
 */
export class InventoryPanel {
  constructor(ui) {
    this.ui = ui;
    this.game = ui.game;
    this.view = 'craft';
    // v19.4：快速拆解品級下拉（倉庫在避難所分頁或彈窗都適用）
    if (typeof document !== 'undefined') {
      document.addEventListener('change', (e) => {
        if (!e.target.classList?.contains('qd-max-sel')) return;
        const g = this.game;
        g.state.settings = { ...(g.state.settings || {}), qdMax: e.target.value };
        g.changed?.();
        g.requestSave?.();
        this.ui.refresh(true);
        const m = this.ui.modal.current;
        if (m?.el?.querySelector('.qd-max-sel')) m.update(this.renderItems());
      });
    }
    this.filter = 'all';
    this.rarityFilter = 'all';
    this.sort = 'power';
    this.craftCat = 'melee';
  }

  /** 製作分頁：裝備、彈藥、藥品、載具、設計圖（含副本圖紙）；每一類都是小卡片列表＋一張詳細卡 */
  render() {
    const g = this.game;
    const eq = g.equipment;
    const view = ['ammo', 'meds', 'vehicles', 'blueprints'].includes(this.view) ? this.view : 'craft';
    if (!ITEM_TYPES[this.craftCat]) this.craftCat = Object.keys(ITEM_TYPES)[0];
    const bpN = g.state.inventory.blueprints.filter((bp) => eq.blueprintInfo(bp)).length;
    const kinds = [['craft', '🛠️', '裝備'], ['ammo', '🎯', '彈藥'], ['meds', '💊', '藥品'], ['vehicles', '🚗', '載具'], ['blueprints', '📜', '設計圖', bpN || '']];
    const odds = Object.entries(eq.rarityOdds()).map(([r, p]) => `<span style="color:${RARITIES[r].color}">${RARITIES[r].name}</span> ${(p * 100).toFixed(p < 0.01 ? 2 : 1)}%`).join('・');
    const help = `<div>製作技術 Lv${eq.craftTech()}/15：研究可提高高品級機率。</div><div>裝備品級機率：${odds}</div><div>用設計圖製作會保底品級。倉庫空間不足時無法製作。</div>`;
    // 分類選單：網頁版在左側直排，手機版在上方一列
    const nav = `<nav class="sh-nav craft-nav" aria-label="製作分類">
      <div class="sh-base"><b>🛠️ 工作台 Lv ${eq.workbench()}</b><small class="muted">倉庫 ${eq.storeUsed()}/${eq.storeCap()}</small>${helpQ(help, 'craft-bench')}</div>
      <div class="craft-kinds">${kinds.map(([v, , l, n]) => `<button class="sv-tab ${view === v ? 'active' : ''}" data-action="view" data-v="${v}">${l}${n ? ` ${n}` : ''}</button>`).join('')}</div>
      <div class="sh-nav-list craft-cats">${kinds.map(([v, ic, l, n]) => `<button class="sh-nav-item ${view === v ? 'active' : ''}" data-action="view" data-v="${v}"><span>${ic} ${l}</span>${n ? `<small>${n}</small>` : ''}</button>`).join('')}</div>
    </nav>`;
    const body = view === 'ammo' ? this.renderAmmoCraft() : view === 'meds' ? this.renderMedCraft() : view === 'vehicles' ? this.renderVehicleCraft() : view === 'blueprints' ? this.renderBlueprints() : this.renderCraft();
    return `<div class="sh-layout craft-layout">${nav}<div class="sh-main">${body}</div></div>`;
  }

  /** 材料不足的種類數 */
  lackCount(cost) {
    return Object.entries(cost).filter(([k, v]) => !affordable(this.game.state, { [k]: v })).length;
  }

  /** 製作狀態：lock 未解鎖／lack 材料不足／ok 可製作，以及小卡片上的短文字 */
  craftState(check, cost) {
    if (!check.ok) return { st: 'lock', text: `🔒 ${(check.reason || '').match(/Lv\d+|\d+ 級/)?.[0] || '未解鎖'}` };
    const n = this.lackCount(cost);
    return n ? { st: 'lack', text: `缺 ${n} 種` } : { st: 'ok', text: '可製作' };
  }

  /**
   * 列表＋詳細卡的共用版面。選取記在 craftSel（依分類），沒選過時選第一個可製作的。
   * @param {{key:string, title:string, help:string, items:object[], pre?:string, empty:string}} o
   *   items：{ id, st, icon, name, sub, tl, tr, color, detail:()=>string }
   */
  craftPage({ key, title, help, items, pre = '', empty }) {
    this.craftSel = this.craftSel || {};
    const cur = items.find((x) => x.id === this.craftSel[key]);
    const shown = this.onlyOk ? items.filter((x) => x.st === 'ok' || x === cur) : items;
    const sel = cur || shown.find((x) => x.st === 'ok') || shown[0];
    if (sel) this.craftSel[key] = sel.id;
    const cards = shown.map((x) => `<button class="cg-card mk ${x.st} ${x === sel ? 'sel' : ''} ${x.color ? 'own' : ''}" ${x.color ? `style="--rc:${x.color}"` : ''} data-action="craftSel" data-k="${key}" data-id="${escapeHtml(x.id)}" title="${escapeHtml(x.name)}">
      ${x.tl ? `<span class="cg-tl">${x.tl}</span>` : ''}${x.tr ? `<span class="cg-tr bp">${x.tr}</span>` : ''}${x.icon}<b>${escapeHtml(x.name)}</b><small>${x.sub}</small></button>`).join('');
    return `<div class="cg"><div class="cg-head">${title}${helpQ(help, `craft-${key}`)}<span class="cg-r"><button class="chip ${this.onlyOk ? 'active' : ''}" data-action="craftOnlyOk">只看可製作</button></span></div>
      ${pre}
      ${sel ? `<div class="cg-lay"><div class="cg-list">${cards}</div><aside class="cg-detail veh">${sel.detail()}</aside></div>` : `<p class="muted">${this.onlyOk && items.length ? '目前沒有材料足夠的項目。' : empty}</p>`}</div>`;
  }

  /** 詳細卡的標題列 */
  craftTop(icon, name, sub, right = '') {
    return `<div class="cg-top">${icon}<div class="grow"><b>${name}</b><small>${sub}</small></div>${right}</div>`;
  }

  /** 製作按鈕：不能製作時直接寫原因 */
  craftBtn(st, label, action, data, reason = '') {
    if (st === 'ok') return btn(label, action, data, { cls: 'btn-sm btn-primary' });
    return btn(st === 'lock' ? `🔒 ${escapeHtml(reason)}` : reason || '材料不足', action, data, { cls: `btn-sm ${st === 'lack' ? 'btn-lack' : ''}`, disabled: true });
  }

  modelIcon(id, px) {
    const md = ITEM_MODELS[id];
    const t = ITEM_TYPES[md.type];
    return iconImg(gearIconKey(id, md.type, t.slot), px, md.icon || t.icon);
  }

  /** 設計圖分組：同型號、同保底品級（副本圖紙另外分組）合併 */
  bpGroups() {
    const groups = [];
    this.game.state.inventory.blueprints.forEach((bp) => {
      if (!this.game.equipment.blueprintInfo(bp)) return;
      const key = `${bp.dg ? 'dg' : ''}:${bp.model}:${bp.rarity}`;
      const hit = groups.find((x) => x.key === key);
      if (hit) hit.list.push(bp); else groups.push({ key, bp, list: [bp] });
    });
    return groups;
  }

  /** 裝備：選部位後列出型號；有設計圖的型號可以直接用設計圖製作 */
  renderCraft() {
    const g = this.game;
    const eq = g.equipment;
    const cat = this.craftCat;
    const types = `<div class="craft-types">${Object.entries(ITEM_TYPES).map(([id, it]) => `<button class="${cat === id ? 'active' : ''}" data-action="craftCat" data-c="${id}">${iconImg(gearIconKey(null, id, it.slot), 20, it.icon)}<span>${it.name.replace('武器', '')}</span></button>`).join('')}</div>`;
    const groups = this.bpGroups().filter((x) => !x.bp.dg);
    const items = Object.entries(ITEM_MODELS).filter(([, md]) => md.type === cat).sort((a, b) => a[1].tier - b[1].tier).map(([id, md]) => {
      const check = eq.canCraftModel(id);
      const cost = eq.craftCost(id);
      const s = this.craftState(check, cost);
      const bps = groups.filter((x) => x.bp.model === id).sort((a, b) => rarityIndex(b.bp.rarity) - rarityIndex(a.bp.rarity));
      const bpN = bps.reduce((n, x) => n + x.list.length, 0);
      const bpCheck = eq.canCraftModel(id, true);
      const bpCost = eq.craftCost(id, true);
      const bs = bpN ? this.craftState(bpCheck, bpCost) : null;
      const byBp = s.st !== 'ok' && bs?.st === 'ok'; // 槍械沒研究時，有設計圖也能製作
      return {
        id, name: md.name, st: byBp ? 'ok' : s.st, sub: byBp ? '用設計圖' : s.text, icon: this.modelIcon(id, 38), tl: `T${md.tier}`, tr: bpN ? `📜${bpN}` : '',
        detail: () => {
          const extra = md.extra?.carry ? `・運載 +${md.extra.carry}` : md.fuel ? `・每場耗油 ${md.fuel}` : '';
          const bpBtns = bps.map(({ bp, list }) => {
            const r = RARITIES[bp.rarity];
            return `<button class="btn btn-sm craft-bp" style="--rc:${r.color}" data-action="craftBp" data-id="${bp.id}" data-type="${id}" ${bs.st === 'ok' ? '' : 'disabled'} title="${escapeHtml(bs.st === 'ok' ? '使用一張設計圖，品級保底' : bpCheck.reason || '材料不足')}">📜 保底${r.name}${list.length > 1 ? ` ×${list.length}` : ''}</button>`;
          }).join('');
          const more = (bpCost.parts || 0) - (cost.parts || 0);
          return `${this.craftTop(this.modelIcon(id, 50), md.name, `T${md.tier}・裝備 Lv${eq.craftLevel(id)}${extra}`, `<span class="tier">${'★'.repeat(Math.ceil(md.tier / 2))}</span>`)}
            <div class="stat-line range">${statRangeLine(eq.craftStatRange(id))}</div>
            <div class="needs">${needHtml(g.state, cost)}</div>
            ${bpN && more > 0 ? `<small class="muted">用設計圖製作另需 ${metaOf('parts').name} ×${more}</small>` : ''}
            <div class="cg-btns">${this.craftBtn(s.st, '製作', 'craft', { type: id }, check.reason)}${bpBtns}</div>`;
        },
      };
    });
    const help = '<div>能力為製作出來的範圍（最低～最高，已含品級差異；另有依品級隨機出現的詞綴）。</div><div>槍械需要研究「槍械製造」，用設計圖製作則不需要。</div><div>標示 📜 的型號有設計圖，用設計圖製作會保底品級。</div>';
    return this.craftPage({ key: `craft-${cat}`, title: ITEM_TYPES[cat].name, help, items, pre: types, empty: '沒有符合的型號。' });
  }

  /**
   * 可批量製作的項目（彈藥、藥品）：選批數、材料依批數相乘、不足時說明最多可做幾批。
   * @param {{effect:string, unit:string, highlight?:string[]}} o
   */
  batchItem(key, rc, o) {
    const g = this.game;
    const eq = g.equipment;
    const sp = SUPPLIES[key];
    const check = eq.canCraftAmmo(key);
    const stock = Math.floor(g.state.supplies?.[key] || 0);
    const { max, limit } = eq.ammoMaxBatches(key);
    return {
      id: key, name: sp.name, st: !check.ok ? 'lock' : max > 0 ? 'ok' : 'lack', icon: iconImg(key, 38, sp.icon),
      sub: check.ok ? `庫存 ${formatNumber(stock)}` : this.craftState(check, {}).text,
      detail: () => {
        const n = eq.ammoBatch(key);
        const st = !check.ok ? 'lock' : n <= max ? 'ok' : 'lack';
        const lackName = limit === 'room' ? '倉庫空間' : metaOf(limit)?.name || '材料';
        const chip = (v, label) => `<button class="chip ${n === v ? 'active' : ''}" data-action="ammoBatch" data-key="${key}" data-n="${v}">${label}</button>`;
        const qty = check.ok ? `<div class="ammo-qty"><span class="ammo-step">${btn('−', 'ammoBatch', { key, n: n - 1 }, { disabled: n <= 1 })}<b>${n}</b>${btn('＋', 'ammoBatch', { key, n: n + 1 }, { disabled: n >= eq.constructor.AMMO_BATCH_MAX })}</span><small class="muted">批</small>
          <span class="ammo-quick">${[1, 5, 10].map((v) => chip(v, `×${v}`)).join('')}${max > 0 ? chip(max, `最多 ${max}`) : ''}</span></div>` : '';
        return `${this.craftTop(iconImg(key, 50, sp.icon), sp.name, `${o.effect}・每批 ${rc.batch} ${o.unit}`, `<small class="muted">庫存 ${formatNumber(stock)}</small>`)}
          ${qty}<div class="needs">${needHtml(g.state, eq.ammoCost(key, check.ok ? n : 1), o.highlight || [])}</div>
          <div class="cg-btns">${this.craftBtn(st, `製作 ${rc.batch * n} ${o.unit}`, 'craftAmmo', { key }, check.ok ? `${lackName}不足${max > 0 ? `，最多 ${max} 批` : ''}` : check.reason)}</div>`;
      },
    };
  }

  /** 彈藥與箭矢製作：槍械需要彈藥、弓弩需要箭矢 */
  renderAmmoCraft() {
    const users = (key) => Object.entries(AMMO_FOR).filter(([, a]) => a.ammo === key).map(([t]) => ITEM_TYPES[t].name).join('、');
    const items = Object.entries(AMMO_RECIPES).map(([key, rc]) => this.batchItem(key, rc, { effect: key === 'casing' ? '子彈的主要材料' : users(key), unit: key === 'casing' ? '個' : '發' }));
    const per = Object.entries(AMMO_FOR).map(([t, a]) => `${ITEM_TYPES[t].name} ${a.perFight}`).join('、');
    const help = `<div>槍械需要彈藥、弓弩需要箭矢；沒有彈藥時改用近戰武器。</div><div>每場戰鬥消耗：${per}。</div><div>子彈以彈殼製作：戰鬥勝利與屍潮防守後會回收約 ${Math.round(AMMO_RECOVER * 100)}% 的彈殼（箭矢直接回收），也能用廢鐵壓製，或在警察局、軍事基地、回收站找到。</div>`;
    return this.craftPage({ key: 'ammo', title: '🎯 彈藥', help, items, empty: '沒有符合的項目。' });
  }

  /** 藥品製作：依醫療站等級解鎖 */
  renderMedCraft() {
    const items = Object.entries(MED_RECIPES).map(([key, rc]) => this.batchItem(key, rc, {
      effect: `回復 ${Math.round((SUPPLIES[key].heal || 0) * 100)}%`, unit: '個', highlight: Object.keys(rc.cost).filter((k) => SUPPLIES[k]?.cat === 'med'),
    }));
    const help = `<div>目前醫療站 Lv${this.game.equipment.clinicLevel()}，依等級解鎖：${Object.entries(MED_RECIPES).map(([k, rc]) => `Lv${rc.clinic} ${SUPPLIES[k].name}`).join('、')}。</div><div>大型醫藥箱不能製作，只能探索取得。</div><div>藍色標示的是當作材料的藥品，投入的回復量不超過做出來的 6 成，製作一定划算。</div>`;
    return this.craftPage({ key: 'meds', title: '💊 藥品', help, items, empty: '沒有符合的項目。' });
  }

  /** 倉庫裝備（從避難所頁開啟） */
  openStorage() {
    this.sel = null;
    this.dropQty = 1;
    this.filter = 'all';
    const m = this.ui.modal.open({
      title: `🗄️ 物品倉庫（裝備 ${this.game.equipment.storeItems().length} 件）`,
      wide: true,
      body: this.renderItems(),
      live: () => this.renderItems(),
      onAction: (action, data, modal) => {
        const input = modal.el?.querySelector('#inv-drop-qty');
        if (input) this.dropQty = Number(input.value) || 1;
        this.onAction(action, data);
        if (this.ui.modal.current === modal) modal.update(this.renderItems());
        // 手機上詳細資訊在格子下方：選取後捲動到可見位置
        if (action === 'selSupply' || action === 'selItem') modal.el?.querySelector('.inv-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      },
    });
    m.el?.addEventListener('input', (e) => { if (e.target.id === 'inv-drop-qty') this.dropQty = Number(e.target.value) || 1; });
  }

  /** 車庫：小卡片列表＋一張詳細卡（維修、升星、上鎖、拆解） */
  renderGarage() {
    const g = this.game;
    const vs = g.vehicles;
    const cats = Object.keys(VEHICLE_CATS);
    const order = Object.keys(VEHICLES);
    const list = [...g.state.vehicles].sort((a, b) => cats.indexOf(VEHICLES[a.type].cat) - cats.indexOf(VEHICLES[b.type].cat) || order.indexOf(a.type) - order.indexOf(b.type));
    const help = `<div>點選載具查看詳細資料與維修。耐久歸零就不能出車。</div>${Object.values(VEHICLE_TRAITS).map((t) => `<div>${t.icon} <b>${t.name}</b>：${t.desc}</div>`).join('')}`;
    const plan = vs.repairAllPlan();
    const head = `<div class="cg-head">🚗 車庫 ${list.length}/${vs.garageSize()}${helpQ(help, 'garage')}${plan.list.length ? `<span class="cg-r">${btn(`🔧 全部維修 ${plan.list.length}`, 'repairAll', {}, { cls: 'btn-sm' })}</span>` : ''}</div>`;
    if (!list.length) return `<div class="cg">${head}<p class="muted">車庫是空的。</p></div>`;
    const sel = list.find((v) => v.id === this.vehSel) || list[0];
    const barCls = (r) => (r < 0.3 ? 'danger' : r < 0.7 ? 'mid' : '');
    const cards = list.map((v) => {
      const def = VEHICLES[v.type];
      const r = v.durability / vs.maxDurability(v);
      const st = v.status === 'out' ? ['出勤', 'out'] : v.status === 'reserved' ? ['已指定', 'rsv'] : vs.isBroken(v) ? ['損壞', 'bad'] : null;
      return `<button class="cg-card veh ${v === sel ? 'sel' : ''} ${vs.isBroken(v) ? 'dim' : ''}" data-action="vehSel" data-id="${v.id}">
        ${v.star || v.locked ? `<span class="cg-tl">${v.locked ? '🔒' : ''}${starTag(v.star)}</span>` : ''}${st ? `<span class="cg-tr ${st[1]}">${st[0]}</span>` : ''}
        ${vehicleIcon(v, 44, def.icon)}<b>${def.name}</b>${progressBar(r, barCls(r))}</button>`;
    }).join('');
    return `<div class="cg">${head}<div class="cg-lay"><div class="cg-list">${cards}</div>${this.vehicleDetail(sel, barCls)}</div></div>`;
  }

  /** 選取的載具：數值、耐久與維修材料、操作按鈕 */
  vehicleDetail(v, barCls) {
    const g = this.game;
    const vs = g.vehicles;
    const def = VEHICLES[v.type];
    const max = vs.maxDurability(v);
    const cost = vs.repairCostOf(v);
    const need = Object.keys(cost).length > 0;
    const idle = v.status === 'idle';
    const state = v.status === 'out' ? '出勤中' : v.status === 'reserved' ? '已指定給臨時小隊' : vs.isBroken(v) ? '<span class="neg">損壞，維修後才能出車</span>' : '可出車';
    const why = !need ? '耐久已滿' : v.status === 'reserved' ? '已指定給臨時小隊，無法維修' : !idle ? '出勤中不能維修' : !affordable(g.state, cost) ? '材料不足' : '';
    const cell = (k, x) => `<div><small>${k}</small><b>${x}</b></div>`;
    return `<aside class="cg-detail veh">
      <div class="cg-top">${vehicleIcon(v, 54, def.icon)}<div class="grow"><b>${def.name}</b>${starTag(v.star)}<small>${state}</small></div><span>${(def.traits || []).map((t) => `<span class="vh-trait" title="${VEHICLE_TRAITS[t].desc}">${VEHICLE_TRAITS[t].icon}${VEHICLE_TRAITS[t].name}</span>`).join('')}</span></div>
      <div class="cg-stats">${cell('座位', def.seats)}${cell('速度', `×${vs.speedOf(v)}`)}${cell('運載', vs.cargoOf(v).toLocaleString())}${cell('油／公里', def.fuelPerKm || '不耗油')}</div>
      ${progressBar(v.durability / max, barCls(v.durability / max), `耐久 ${v.durability}/${max}`)}
      ${need ? `<div class="needs">${needHtml(g.state, cost)}</div>` : ''}
      <div class="cg-btns">${btn('🔧 維修', 'repair', { id: v.id }, { cls: 'btn-sm btn-primary', disabled: !!why, title: why })}${btn('⭐ 升星', 'starUpVeh', { id: v.id }, { cls: 'btn-sm' })}${btn(v.locked ? '🔓 解鎖' : '🔒 上鎖', 'vehLock', { id: v.id }, { cls: 'btn-sm', title: '上鎖後不能拆解' })}${btn('拆解', 'scrap', { id: v.id }, { cls: 'btn-sm btn-ghost', disabled: !idle || !!v.locked, title: v.locked ? '已上鎖，請先解鎖' : '' })}</div>
    </aside>`;
  }

  /** 全部維修：先列出台數與總材料，確認後才維修 */
  openRepairAll() {
    const g = this.game;
    const body = () => {
      const p = g.vehicles.repairAllPlan();
      if (!p.list.length) return '<p class="muted">沒有需要維修的載具。</p>';
      const short = p.ok.length < p.list.length;
      return `<p>需要維修 <b>${p.list.length}</b> 台，總共需要（擁有/需要）：</p>
        <div class="needs">${needHtml(g.state, p.cost)}</div>
        ${short ? `<p class="${p.ok.length ? 'warn-text' : 'neg'}">${p.ok.length ? `材料只夠修 ${p.ok.length} 台，耐久最低的優先：${p.ok.map((v) => VEHICLES[v.type].name).join('、')}` : '材料不足，一台都不能修。'}</p>` : ''}
        <div class="btn-row end">${btn('取消', 'close', {}, { cls: 'btn-ghost' })}${btn(`🔧 維修 ${p.ok.length} 台`, 'repairAllOk', {}, { cls: 'btn-primary', disabled: !p.ok.length })}</div>`;
    };
    this.ui.modal.open({
      title: '🔧 全部維修',
      body: body(),
      live: body,
      onAction: (action, _d, m) => {
        if (action !== 'repairAllOk') return;
        this.ui.result(g.vehicles.repairAll());
        m.close();
        this.ui.refresh(true);
      },
    });
  }

  /** 載具製作 */
  renderVehicleCraft() {
    const g = this.game;
    const vs = g.vehicles;
    const items = Object.entries(VEHICLES).filter(([, d]) => d.craft).map(([type, d]) => {
      const check = vs.canCraft(type);
      // 等級不足、車庫已滿算未解鎖；只缺材料算材料不足
      const lock = !check.ok && check.reason !== '資源不足';
      const s = lock ? { st: 'lock', text: vs.isFull() && !/Lv/.test(check.reason) ? '車庫已滿' : this.craftState(check, {}).text } : this.craftState({ ok: true }, d.craft.cost);
      const cell = (k, x) => `<div><small>${k}</small><b>${x}</b></div>`;
      return {
        id: type, name: d.name, st: s.st, sub: s.text, icon: iconImg(type, 38, d.icon),
        detail: () => `${this.craftTop(iconImg(type, 50, d.icon), d.name, `工作台 Lv${d.craft.workbench}`, (d.traits || []).map((t) => `<span class="vh-trait" title="${VEHICLE_TRAITS[t].desc}">${VEHICLE_TRAITS[t].icon}${VEHICLE_TRAITS[t].name}</span>`).join(''))}
          <div class="cg-stats">${cell('座位', d.seats)}${cell('速度', `×${d.speed}`)}${cell('運載', d.cargo)}${cell('油／公里', d.fuelPerKm || '不耗油')}</div>
          <div class="needs">${needHtml(g.state, d.craft.cost)}</div>
          <div class="cg-btns">${this.craftBtn(s.st, '製作', 'craftVehicle', { type }, lock ? check.reason : '')}</div>`,
      };
    });
    return this.craftPage({ key: 'vehicles', title: `🚗 載具 <small class="muted">車庫 ${g.state.vehicles.length}/${vs.garageSize()}</small>`, help: '做好的載具會放進車庫，到避難所「車庫」管理、維修。', items, empty: '沒有符合的項目。' });
  }

  /** 設計圖：製作時保底品級；副本圖紙也在這裡製作；都可以出售（交易市場也能刊登） */
  renderBlueprints() {
    const g = this.game;
    const eq = g.equipment;
    // v15.15.1：×2 以上多一顆「全部出售」（單張價格 × 張數）
    const sell = (bp, list) => `${btn(`出售 💰${g.blackMarket.blueprintBuyback(bp).toLocaleString()}`, 'bpSell', { id: bp.id }, { cls: 'btn-sm btn-ghost bp-sell' })}${list.length > 1
      ? btn(`全部 💰${list.reduce((t, b) => t + g.blackMarket.blueprintBuyback(b), 0).toLocaleString()}`, 'bpSellAll', { id: bp.id }, { cls: 'btn-sm btn-ghost bp-sell' }) : ''}`;
    const groups = this.bpGroups();
    const items = groups.map(({ key, bp, list }) => {
      const info = eq.blueprintInfo(bp);
      const n = list.length > 1 ? `×${list.length}` : '';
      const base = { id: key, color: info.color };
      if (info.dungeon) {
        const dg = dgCraftInfo(g, bp.model);
        const s = dg.lock ? this.craftState({ ok: false, reason: dg.lock }, {}) : dg.lacks ? { st: 'lack', text: `缺 ${dg.lacks} 種` } : { st: dg.check.ok ? 'ok' : 'lack', text: dg.check.ok ? '可製作' : '空間不足' };
        const icon = (px) => iconImg(gearIconKey(null, null, DG_GEAR[bp.model].slot), px, '📜');
        return {
          ...base, name: info.name.split('・').pop(), st: s.st, sub: s.text, icon: icon(38), tl: n, tr: '副本',
          detail: () => `${this.craftTop(icon(50), `<span class="dg-name">${escapeHtml(info.name)}</span>`, dg.sub, slotTag(null, DG_GEAR[bp.model].slot))}
            <div class="needs">${dg.needs}</div>${dg.set}
            <div class="cg-btns">${this.craftBtn(s.st, '製作', 'dgCraft', { id: bp.model }, dg.lock || (dg.lacks ? '材料不足' : dg.check.reason))}${sell(bp, list)}</div>`,
        };
      }
      const md = ITEM_MODELS[bp.model];
      const check = eq.canCraftModel(bp.model, true);
      const cost = eq.craftCost(bp.model, true);
      const s = this.craftState(check, cost);
      return {
        ...base, name: md.name, st: s.st, sub: s.text, icon: this.modelIcon(bp.model, 38), tl: `T${md.tier}`, tr: n,
        detail: () => `${this.craftTop(this.modelIcon(bp.model, 50), md.name, `${ITEM_TYPES[md.type].name}・T${md.tier}・裝備 Lv${eq.craftLevel(bp.model)}`, `<span class="bp-rarity" style="--rc:${info.color}">${info.label}</span>`)}
          <div class="stat-line range">${statRangeLine(eq.craftStatRange(bp.model, bp.rarity))}</div>
          <div class="needs">${needHtml(g.state, cost)}</div>
          <div class="cg-btns">${this.craftBtn(s.st, '製作', 'craftBp', { id: bp.id, type: bp.model }, check.reason)}${sell(bp, list)}</div>`,
      };
    });
    const help = '<div>探索時有機會找到設計圖，用設計圖製作時保底品級；也可以在交易所的交易市場刊登。</div><div>副本圖紙：參加地下感染區，打倒第 5、10、15、20 層的首領有機會取得。</div><div>自動出售：品級或星級任一項有設定就啟用（兩項都設定時，符合其中一項就賣），之後拿到符合的設計圖會自動賣；按「一鍵出售」才會賣掉現有符合的（副本圖紙、交易所買來或撤回的不會賣）。</div>';
    const total = groups.reduce((t, x) => t + x.list.length, 0);
    return this.craftPage({ key: 'blueprints', title: `📜 設計圖${total ? ` ${total}` : ''}`, help, items, pre: this.bpAutoHtml(), empty: '沒有設計圖。探索時有機會找到。' });
  }

  /** 設計圖自動出售：保底品級＋星級兩個下拉（預設不設定）與「一鍵出售」（v15.17） */
  bpAutoHtml() {
    const cfg = this.game.blackMarket.bpAutoSell();
    const ropts = `<option value="" ${!cfg.r ? 'selected' : ''}>品級：無</option>${RARITY_ORDER.map((r, i) => `<option value="${r}" ${cfg.r === r ? 'selected' : ''}>${RARITIES[r].name}${i ? '以下' : ''}</option>`).join('')}`;
    const sopts = `<option value="" ${!cfg.s ? 'selected' : ''}>星級：無</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${cfg.s === n ? 'selected' : ''}>${'★'.repeat(n)}${n > 1 ? '以下' : ''}</option>`).join('')}`;
    const on = !!(cfg.r || cfg.s);
    return `<div class="bp-auto">🔁 自動出售<select class="keep-min bp-auto-sel" data-k="r" aria-label="自動出售的保底品級">${ropts}</select>或<select class="keep-min bp-auto-sel" data-k="s" aria-label="自動出售的星級">${sopts}</select>
      ${btn('一鍵出售', 'bpSellRule', {}, { cls: 'btn-xs', disabled: !on, title: on ? '把現有符合條件的設計圖一起賣掉' : '設定品級或星級後才能使用' })}</div>`;
  }

  /** 下拉選單變更：只記住設定（之後新拿到的設計圖適用），不賣任何東西 */
  afterRender(el) {
    if (this.boundEl === el) return;
    this.boundEl = el;
    el.addEventListener('change', (e) => {
      if (this.ui.tab !== 'inventory') return;
      const g = this.game;
      if (!e.target.classList?.contains('bp-auto-sel')) return;
      const k = e.target.dataset.k;
      g.blackMarket.setBpAutoSell({ [k]: e.target.value ? (k === 's' ? Number(e.target.value) : e.target.value) : null });
      const cfg = g.blackMarket.bpAutoSell();
      this.ui.toastEl.show(cfg.r || cfg.s ? '🔁 已更新：之後拿到符合條件的設計圖會自動出售' : '已關閉設計圖自動出售', 'info');
      g.changed?.();
      g.requestSave?.();
      this.ui.refresh(true);
    });
  }

  /** 丟棄設計圖前確認（可以改賣黑市） */
  confirmBpDiscard(id) {
    const g = this.game;
    const bp = g.state.inventory.blueprints.find((b) => b.id === id);
    const info = g.equipment.blueprintInfo(bp);
    if (!bp || !info) return;
    const price = g.blackMarket.blueprintBuyback(bp);
    this.ui.modal.open({
      title: '🗑️ 丟棄設計圖？',
      body: `<p>「${escapeHtml(info.name)}」${info.dungeon ? '副本圖紙' : '設計圖'}丟棄後無法復原。</p>
        <p class="muted">出售可以得到 💰${price.toLocaleString()}，或到交易市場賣給其他玩家。</p>
        <div class="btn-row end">${btn('取消', 'close', {}, { cls: 'btn-ghost' })}${btn('改為出售', 'bpSellNow', {}, { cls: '' })}${btn('確定丟棄', 'bpDropNow', {}, { cls: 'btn-danger' })}</div>`,
      onAction: (action, _d, m) => {
        if (action === 'bpSellNow') this.ui.result(g.blackMarket.sellBlueprint(id));
        else if (action === 'bpDropNow') this.ui.result(g.equipment.discardBlueprint(id));
        else return;
        m.close();
        g.changed?.();
        this.ui.refresh(true);
      },
    });
  }

  /** 倉庫頁顯示的裝備：不含隊員身上已裝備的物品 */
  storedItems() {
    const eq = this.game.equipment;
    return this.game.state.inventory.items.filter((i) => !eq.equippedBy(i.id));
  }

  /** 倉庫格子：材料依種類（零件→布料→藥品→彈藥）、階級排列，每 9999 個一格；裝備依部位、品級、戰力排列 */
  storeCells() {
    const g = this.game;
    const sup = g.state.supplies || {};
    const catOrder = Object.keys(SUPPLY_CATS);
    const cells = [];
    SUPPLY_KEYS.filter((k) => sup[k] > 0)
      .sort((a, b) => catOrder.indexOf(SUPPLIES[a].cat) - catOrder.indexOf(SUPPLIES[b].cat) || SUPPLIES[a].tier - SUPPLIES[b].tier || SUPPLY_KEYS.indexOf(a) - SUPPLY_KEYS.indexOf(b))
      .forEach((k) => {
        let left = sup[k];
        let i = 0;
        while (left > 0) {
          const n = Math.min(STACK_MAX, left);
          cells.push({ kind: 'supply', key: k, qty: n, cat: SUPPLIES[k].cat, idx: i });
          left -= n;
          i += 1;
        }
      });
    const slotOrder = Object.keys(SLOTS);
    g.equipment.storeItems()
      .sort((a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot) || rarityIndex(b.rarity) - rarityIndex(a.rarity) || b.power - a.power)
      .forEach((it) => cells.push({ kind: 'gear', item: it, cat: 'gear' }));
    return cells;
  }

  /** 選取的格子詳細資訊與操作（點選格子才顯示） */
  renderSelected() {
    const g = this.game;
    const sel = this.sel;
    if (!sel) return '<p class="muted inv-hint">👆 點選格子查看物品資訊，可以丟棄或交給隊員（出售請找流浪商人）。</p>';
    if (sel.kind === 'supply') {
      const sp = SUPPLIES[sel.key];
      const have = g.state.supplies?.[sel.key] || 0;
      if (!sp || have <= 0) { this.sel = null; return this.renderSelected(); }
      const qty = Math.min(have, Math.max(1, Math.floor(this.dropQty || 1)));
      return `<div class="card inv-detail">
        <div class="row-between"><b>${icoOf(sel.key, 22)} ${sp.name}</b><span class="muted">共 ${have} 個・佔 ${Math.ceil(have / STACK_MAX)} 格</span></div>
        <small class="muted block">${iconImg(SUPPLY_CAT_ICON[sp.cat], 16, SUPPLY_CATS[sp.cat].icon, 'ic-inline')} ${SUPPLY_CATS[sp.cat].name}・${'★'.repeat(sp.tier || 1)}${sp.heal ? `・回復 ${Math.round(sp.heal * 100)}% 生命` : ''}</small>
        <div class="inv-drop">🗑️ 丟棄數量
          <input id="inv-drop-qty" type="number" min="1" max="${have}" value="${qty}" inputmode="numeric">
          ${btn('丟棄', 'dropSupply', { key: sel.key }, { cls: 'btn-sm btn-danger' })}
          ${btn(`全部丟棄（${have}）`, 'dropSupplyAll', { key: sel.key }, { cls: 'btn-sm btn-ghost' })}</div>
      </div>`;
    }
    const it = g.equipment.getItem(sel.id);
    if (!it || !g.equipment.storeItems().includes(it)) { this.sel = null; return this.renderSelected(); }
    const actions = [
      btn('裝備', 'equipTo', { id: it.id }, { cls: 'btn-xs btn-primary' }),
      btn('交給隊員', 'toBag', { id: it.id }, { cls: 'btn-xs' }),
      btn('⭐ 升星', 'starUpItem', { id: it.id }, { cls: 'btn-xs' }),
      btn(it.locked ? '🔓 解鎖' : '🔒 上鎖', 'lock', { id: it.id }, { cls: 'btn-xs btn-ghost' }),
      btn('拆解', 'dismantle', { id: it.id }, { cls: 'btn-xs btn-ghost', disabled: it.locked }),
      btn('🗑️ 丟棄', 'dropItem', { id: it.id }, { cls: 'btn-xs btn-danger', disabled: it.locked }),
    ].join('');
    return `<div class="inv-detail">${itemCard(it, { actions, ammoWarn: this.game.equipment.ammoWarn(it) })}<small class="muted">💰 想換錢請在流浪商人出現時，到「回收」分頁賣給他。</small></div>`;
  }

  renderItems() {
    const g = this.game;
    const eq = g.equipment;
    const used = eq.storeUsed();
    const cap = eq.storeCap();
    const all = this.storeCells();
    const cats = [['all', '全部'], ...Object.entries(SUPPLY_CATS).map(([k, c]) => [k, `${iconImg(SUPPLY_CAT_ICON[k], 16, c.icon, 'ic-inline')}${c.name}`]), ['gear', `${iconImg('katana', 16, '⚔️', 'ic-inline')}裝備`]];
    const filters = cats.map(([k, n]) => `<button class="chip ${this.filter === k ? 'active' : ''}" data-action="filter" data-f="${k}">${n}</button>`).join('');
    if (!cats.some(([k]) => k === this.filter)) this.filter = 'all';
    const shown = this.filter === 'all' ? all : all.filter((c) => c.cat === this.filter);
    const isSel = (c) => (this.sel && (c.kind === 'supply' ? this.sel.kind === 'supply' && this.sel.key === c.key : this.sel.kind === 'gear' && this.sel.id === c.item.id));
    const cellHtml = shown.map((c) => {
      if (c.kind === 'supply') {
        const sp = SUPPLIES[c.key];
        return `<button class="inv-cell cat-${c.cat} ${isSel(c) ? 'sel' : ''}" data-action="selSupply" data-key="${c.key}" title="${sp.name} ×${c.qty}">
          <span class="inv-ic">${iconImg(c.key, 30, sp.icon)}</span><span class="inv-nm">${sp.name}</span><b class="inv-qty">${c.qty}</b></button>`;
      }
      const it = c.item;
      const r = RARITIES[it.rarity];
      return `<button class="inv-cell gear r-${it.rarity} ${isSel(c) ? 'sel' : ''}" style="--rc:${r.color}" data-action="selItem" data-id="${it.id}" title="${escapeHtml(it.name)}">
        <span class="inv-ic">${gearIcon(it, 30, ITEM_MODELS[it.model]?.icon || ITEM_TYPES[it.type]?.icon || '❔')}</span><span class="inv-nm">${escapeHtml(it.name)}</span>${it.locked ? '<i class="inv-lock">🔒</i>' : ''}<b class="inv-qty">Lv${it.level}</b></button>`;
    }).join('');
    const empty = this.filter === 'all' ? Math.max(0, cap - all.length) : 0;
    return `
      <p>🗄️ 物品倉庫空間 <b class="${used >= cap ? 'neg' : ''}">${used} / ${cap}</b> 格</p>
      <div class="row-between"><div class="chips">${filters}</div>${this.qdToolHtml()}</div>
      <div class="inv-grid">${cellHtml}${'<div class="inv-cell empty"></div>'.repeat(empty)}</div>
      ${shown.length ? '' : '<p class="muted">這個分類沒有物品。</p>'}
      ${this.renderSelected()}`;
  }

  /** v19.4：快速拆解只針對裝備：下拉選單選品級（會記住），按鈕直接拆解該品級以下的裝備（上鎖的不算） */
  qdMax() {
    const r = this.game.state.settings?.qdMax;
    return RARITY_ORDER.includes(r) ? r : 'common';
  }

  qdTargets() {
    const max = RARITY_ORDER.indexOf(this.qdMax());
    return this.game.equipment.storeItems().filter((i) => !i.locked && RARITY_ORDER.indexOf(i.rarity) <= max);
  }

  qdToolHtml() {
    const cur = this.qdMax();
    const opts = RARITY_ORDER.map((r, i) => `<option value="${r}" ${cur === r ? 'selected' : ''}>${RARITIES[r].name}${i ? '以下' : ''}</option>`).join('');
    const n = this.qdTargets().length;
    return `<div class="qd-tool"><select class="keep-min qd-max-sel" aria-label="快速拆解的品級">${opts}</select>${btn(`🔨 快速拆解${n ? ` ${n} 件` : ''}`, 'qdConfirm', {}, { cls: 'btn-sm btn-danger', disabled: !n, title: n ? `拆解倉庫裡${RARITIES[cur].name}${RARITY_ORDER.indexOf(cur) ? '以下' : ''}的裝備（上鎖的不會拆）` : '倉庫裡沒有符合品級的裝備' })}</div>`;
  }

  /** 快速拆解的確認視窗 */
  qdConfirm() {
    const g = this.game;
    const eq = g.equipment;
    const items = this.qdTargets();
    if (!items.length) return;
    const gain = eq.dismantlePreview(items.map((i) => i.id));
    const rows = items.map((it) => `<div class="sr-row"><span>${gearIcon(it, 18, ITEM_MODELS[it.model]?.icon || ITEM_TYPES[it.type]?.icon || '❔', 'ic-inline')} <span style="color:${RARITIES[it.rarity].color}">${RARITIES[it.rarity].name}</span> ${escapeHtml(it.name)} Lv${it.level}</span><span class="muted">戰力 ${it.power}</span></div>`).join('');
    this.ui.modal.open({
      title: `🔨 確定拆解 ${items.length} 件裝備？`,
      body: `<div class="qd-list">${rows}</div>
        <p class="muted">預計回收：</p><div class="sr-items">${Object.entries(gain).map(([k, v]) => `<span class="sr-chip">${icoOf(k)} ${metaOf(k).name} +${v}</span>`).join('')}</div>
        <p class="warn-text">⚠️ 拆解後無法復原（上鎖的裝備不會拆解）</p>
        <div class="btn-row end">${btn('取消', 'close', {}, { cls: 'btn-ghost' })}${btn('確認拆解', 'qdDo', {}, { cls: 'btn-danger' })}</div>`,
      onAction: (a, _d, m) => {
        if (a !== 'qdDo') return;
        m.close();
        const r = g.equipment.dismantleMany(items.map((i) => i.id));
        this.ui.result(r);
        this.ui.refresh(true);
      },
    });
  }

  onAction(action, data) {
    const g = this.game;
    switch (action) {
      case 'view': this.view = data.v; break;
      case 'craftCat': this.craftCat = data.c; this.view = 'craft'; break;
      case 'craftSel': this.craftSel = { ...(this.craftSel || {}), [data.k]: data.id }; break;
      case 'craftOnlyOk': this.onlyOk = !this.onlyOk; this.craftSel = {}; break;
      case 'filter': this.filter = data.f; break;
      case 'selSupply':
        this.sel = this.sel?.kind === 'supply' && this.sel.key === data.key ? null : { kind: 'supply', key: data.key };
        this.dropQty = 1;
        break;
      case 'selItem': this.sel = this.sel?.kind === 'gear' && this.sel.id === data.id ? null : { kind: 'gear', id: data.id }; break;
      case 'qdConfirm': this.qdConfirm(); break;
      case 'dropSupply': this.ui.result(g.equipment.discardSupply(data.key, this.dropQty)); break;
      case 'dropSupplyAll':
        if (confirm(`確定丟棄全部 ${SUPPLIES[data.key]?.name || ''}？丟棄後無法復原。`)) this.ui.result(g.equipment.discardSupply(data.key, Infinity));
        break;
      case 'dropItem': {
        const it = g.equipment.getItem(data.id);
        if (it && confirm(`確定丟棄「${it.name}」？丟棄後無法復原。`)) this.ui.result(g.equipment.discardItem(data.id));
        break;
      }
      case 'sort': this.sort = data.s; break;
      case 'rfilter': this.rarityFilter = data.r; break;
      case 'lock': g.equipment.toggleLock(data.id); break;
      case 'starUpItem': openStarUp(this.ui, 'item', data.id); break;
      case 'starUpVeh': openStarUp(this.ui, 'vehicle', data.id); break;
      case 'dismantle': this.ui.result(g.equipment.dismantle(data.id)); break;
      case 'craft': this.showCraftResult(g.equipment.craft(data.type)); break;
      case 'craftAmmo': this.ui.result(g.equipment.craftAmmo(data.key, g.equipment.ammoBatch(data.key))); break;
      case 'ammoBatch': g.equipment.setAmmoBatch(data.key, data.n); g.requestSave?.(); break;
      case 'craftBp': this.showCraftResult(g.equipment.craft(data.type, data.id)); break;
      case 'bpSell': {
        const bp = g.state.inventory.blueprints.find((b) => b.id === data.id);
        const info = g.equipment.blueprintInfo(bp);
        if (bp && confirm(`出售設計圖「${info?.name || ''}」，得到 💰${g.blackMarket.blueprintBuyback(bp).toLocaleString()}？`)) this.ui.result(g.blackMarket.sellBlueprint(data.id));
        break;
      }
      case 'bpSellAll': {
        // 同型號、同保底品級（副本圖紙另外分組）的設計圖一起賣
        const bp = g.state.inventory.blueprints.find((b) => b.id === data.id);
        if (!bp) break;
        const same = g.state.inventory.blueprints.filter((b) => !!b.dg === !!bp.dg && b.model === bp.model && b.rarity === bp.rarity);
        const coins = same.reduce((t, b) => t + g.blackMarket.blueprintBuyback(b), 0);
        const info = g.equipment.blueprintInfo(bp);
        if (confirm(`把 ${same.length} 張設計圖「${info?.name || ''}」一起賣掉，得到 💰${coins.toLocaleString()}？`)) this.ui.result(g.blackMarket.sellBlueprints(same.map((b) => b.id)));
        break;
      }
      case 'bpSellRule': {
        const bm = g.blackMarket;
        const list = bm.bpAutoTargets(bm.bpAutoSell(), false);
        if (!list.length) { this.ui.toastEl.show('目前沒有符合條件的設計圖', 'info'); break; }
        const coins = list.reduce((t, b) => t + bm.blueprintBuyback(b), 0);
        if (confirm(`依目前條件一鍵出售 ${list.length} 張設計圖，得到 💰${coins.toLocaleString()}？`)) this.ui.result(bm.sellBpByRule());
        break;
      }
      case 'bpDiscard': this.confirmBpDiscard(data.id); break;
      case 'dgCraft': {
        const r = g.dungeon.craft(data.id);
        this.ui.result(r);
        if (r.ok) this.ui.toastEl.show(`✨ ${r.msg}`, 'loot');
        break;
      }
      case 'equipTo': this.pickSurvivor(data.id); break;
      case 'toStore': this.ui.result(g.equipment.moveToStore(data.id)); break;
      case 'toBag': this.pickSurvivor(data.id, 'carry'); break;
      case 'repair': this.ui.result(g.vehicles.repair(data.id)); break;
      case 'vehSel': this.vehSel = data.id; break;
      case 'repairAll': this.openRepairAll(); break;
      case 'vehLock': this.ui.result(g.vehicles.toggleLock(data.id)); break;
      case 'scrap': if (confirm('確定拆解這台載具？會回收部分零件。')) this.ui.result(g.vehicles.scrap(data.id)); break;
      case 'craftVehicle': this.ui.result(g.vehicles.craft(data.type)); break;
      default: break;
    }
    this.ui.refresh(true);
  }

  showCraftResult(res) {
    this.ui.result(res);
    if (res.ok) this.ui.modal.open({ title: '🛠️ 製作完成', body: itemCard(res.item) });
  }

  /** 選擇倖存者：mode = equip（裝備）或 carry（放進背包攜帶） */
  pickSurvivor(itemId, mode = 'equip') {
    const g = this.game;
    const eq = g.equipment;
    const item = eq.getItem(itemId);
    const carry = mode === 'carry';
    const rows = g.state.survivors.map((sv) => {
      const cur = eq.getItem(sv.equipment[item.slot]);
      // v15.13：對這位倖存者的實際戰力變化（含職業技能、研究加成）
      const diff = eq.powerDelta(sv, item);
      const info = carry
        ? `<small class="muted">背包 ${eq.bagSlotsUsed(sv)}/${eq.bagSlotCap(sv)} 格・負重 ${Math.floor(g.survivors.bagLoad(sv))}/${g.survivors.bagCap(sv)}</small>`
        : `<small class="muted">目前：${cur ? escapeHtml(cur.name) : '無'}</small><span class="${diff >= 0 ? 'pos' : 'neg'}">${diff >= 0 ? '▲' : '▼'}${Math.abs(diff)}</span>`;
      return `<button class="pick-row" data-action="give" data-id="${sv.id}" ${sv.status === 'exploring' ? 'disabled' : ''}>
        <span>${svIcon(g, sv, 18)} <b>${escapeHtml(sv.name)}</b> Lv${sv.level}</span>${info}
      </button>`;
    }).join('');
    this.ui.modal.open({
      title: carry ? `交給誰攜帶「${item.name}」？` : `裝備「${item.name}」給…`,
      body: `<div class="pick-list">${rows}</div>`,
      onAction: (action, data, m) => {
        if (action === 'give') {
          const r = this.ui.result(carry ? eq.moveToBag(itemId, data.id) : eq.equip(data.id, itemId));
          if (r.ok) m.close();
        }
      },
    });
  }
}
