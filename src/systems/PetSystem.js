import { uniqueName } from '../config/names.js';
import {
  PET, PET_APT, PET_APT_ODDS, PET_RARITY, PET_SPECIES, PET_SPECIES_KEYS, PET_ENCOUNTER, PET_ODDS, PET_ZONE_ORDER, PET_NAMES, PET_LOOKS,
  petLook, petRarityF, petRarityName, petXpToNext,
} from '../config/pets.js';
import { chance, pick, randInt, uid, weightedPick } from '../utils/math.js';

/** v19.2：留存品級（低到高） */
export const PET_KEEP_ORDER = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'];

/**
 * v18.6：寵物系統。
 * 存檔 state.pets = {
 *   list:   [{ id, species, rarity, look(外觀 1～4), name, level, xp, owner(倖存者編號或 null) }],
 *   strays: [{ id, species, rarity, name, at(遇到時間), where(地點名稱), zone, fee }]
 * }
 */
export class PetSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.pets || typeof s.pets !== 'object') s.pets = {};
    if (!Array.isArray(s.pets.list)) s.pets.list = [];
    if (!Array.isArray(s.pets.strays)) s.pets.strays = [];
    return s.pets;
  }

  /** v19.24：自訂卡片順序：把一隻移到另一隻的前面或後面 */
  move(id, targetId, after = false) {
    const { list } = this.st;
    const from = list.findIndex((p) => p.id === id);
    if (from < 0 || id === targetId || !list.some((p) => p.id === targetId)) return false;
    const [p] = list.splice(from, 1);
    list.splice(list.findIndex((x) => x.id === targetId) + (after ? 1 : 0), 0, p);
    return true;
  }

  get list() {
    return this.st.list.filter((p) => PET_SPECIES[p.species] && PET_RARITY[p.rarity]);
  }

  get(id) {
    return this.list.find((p) => p.id === id) || null;
  }

  /** 倖存者帶著的寵物 */
  of(sv) {
    if (!sv) return null;
    return this.list.find((p) => p.owner === sv.id) || null;
  }

  // ---------- 寵物屋 ----------

  houseLevel() {
    return this.game.shelter?.maxLevel?.('petHouse') || 0;
  }

  cap() {
    return PET.cap(this.houseLevel());
  }

  /** v19.10.1：掛在交易所還沒賣出的寵物（下架或到期會退回寵物屋，所以也佔名額） */
  listedCount() {
    const mine = this.game.state.market?.mine || {};
    return Object.values(mine).filter((m) => m?.pet && m.side === 'sell' && !m.closed).length;
  }

  room() {
    return Math.max(0, this.cap() - this.list.length - this.listedCount());
  }

  // ---------- 能力 ----------

  /** 等級帶來的能力比例（Lv1 40% → Lv30 100%） */
  levelPct(p) {
    const lv = Math.min(PET.maxLevel, Math.max(1, p.level || 1));
    return PET.startPct + ((1 - PET.startPct) * (lv - 1)) / (PET.maxLevel - 1);
  }

  /** 寵物的能力（套到主人身上）：{ atkPct, hpPct, defPct, crit, dodge, lootBonus, exploreSpeed, carry } */
  stats(p) {
    const sp = PET_SPECIES[p?.species];
    const R = PET_RARITY[p?.rarity];
    if (!sp || !R) return {};
    const f = petRarityF(p.rarity);
    const lp = this.levelPct(p);
    const out = {};
    Object.entries(sp.stats).forEach(([k, v]) => {
      const base = (v === 'combat' ? R.combat : v === 'explore' ? R.explore : v * f) * PET_APT[this.apt(p, k)];
      out[k] = k === 'carry' ? Math.round(base * lp) : base * lp;
    });
    return out;
  }

  /** v19.7：某項能力的素質（沒有資料或資料不對時為 B） */
  apt(p, k) {
    const a = p?.apt?.[k];
    return PET_APT[a] ? a : 'B';
  }

  /** v19.7：依物種擲兩項能力的天生素質 */
  rollApt(species) {
    const sp = PET_SPECIES[species];
    return Object.fromEntries(Object.keys(sp?.stats || {}).map((k) => [k, weightedPick(PET_APT_ODDS)]));
  }

  /** 複製素質（只留這個物種的能力、合法的字母） */
  cleanApt(p) {
    const sp = PET_SPECIES[p?.species];
    return Object.fromEntries(Object.keys(sp?.stats || {}).map((k) => [k, this.apt(p, k)]));
  }

  /** 已解鎖的技能（優良以上 1 個，罕見以上 2 個），fx 依稀有度縮放 */
  skills(p) {
    const sp = PET_SPECIES[p?.species];
    const R = PET_RARITY[p?.rarity];
    if (!sp || !R) return [];
    const f = petRarityF(p.rarity);
    return sp.skills.slice(0, R.skills).map((sk) => {
      const fx = Object.fromEntries(Object.entries(sk.fx).map(([k, v]) => [k, typeof v === 'number' ? v * f : v]));
      return { ...sk, fx, desc: sk.text(fx) };
    });
  }

  /** 寵物技能合併的效果（加進主人的技能效果） */
  skillFx(p) {
    const fx = {};
    this.skills(p).forEach((sk) => Object.entries(sk.fx).forEach(([k, v]) => {
      fx[k] = typeof v === 'number' ? (fx[k] || 0) + v : v;
    }));
    return fx;
  }

  /** 戰力加成（顯示用）：攻擊與生命的平均 */
  powerPct(p) {
    const s = this.stats(p);
    return ((s.atkPct || 0) + (s.hpPct || 0)) / 2;
  }

  name(p) {
    const sp = PET_SPECIES[p.species];
    return `${petRarityName(p.rarity)} ${sp?.name || '寵物'}「${p.name}」`;
  }

  // ---------- 取得 ----------

  /** 隨機一隻寵物（依區域的稀有度機率） */
  roll(zone = 'normal', extra = {}) {
    const z = PET_ODDS[zone] ? zone : 'normal';
    const rarity = weightedPick(Object.fromEntries(Object.entries(PET_ODDS[z]).filter(([, w]) => w > 0)));
    const species = pick(PET_SPECIES_KEYS);
    return {
      id: uid('pet'), species, rarity, look: randInt(1, PET_LOOKS), apt: this.rollApt(species), name: uniqueName(PET_NAMES, [...this.st.list, ...this.st.strays].map((x) => x.name)), level: 1, xp: 0, owner: null, ...extra,
    };
  }

  /** 收養費（食物） */
  fee(p) {
    return PET_RARITY[p?.rarity]?.fee || PET_RARITY.poor.fee;
  }

  /** 放進待收養名單 */
  addStray(p, where = '', now = Date.now()) {
    const st = this.st;
    // v19.2：品級不到留存設定的自動放走（不進待收養、不提示）
    if (!this.keeps(p)) return null;
    const s = {
      id: p.id || uid('pet'), species: p.species, rarity: p.rarity, look: petLook(p), apt: p.apt ? this.cleanApt(p) : this.rollApt(p.species), name: p.name, at: now, where, zone: p.zone || null,
    };
    st.strays.push(s);
    while (st.strays.length > PET.strayMax) st.strays.shift();
    const name = this.name(s);
    this.game.log(`🐾 ${where ? `在「${where}」` : ''}遇到流浪動物：${name}（到寵物屋決定是否收養）`, 'success');
    this.game.toast?.(`🐾 遇到流浪動物：${name}`, 'success');
    this.game.bus?.emit?.('pet:stray', s);
    return s;
  }

  /** 探索完一個地點：依區域機率遇到流浪動物 */
  rollExplore(poi, zone, report, rnd = chance) {
    if (!this.game.shelter?.hasShelter?.()) return null;
    // v19.3：蒐集品「鳥巢」提高樹林遇到流浪動物的機率
    const p = (PET_ENCOUNTER[zone] ?? PET_ENCOUNTER.normal) * (1 + (poi?.type ? this.game.collect?.bonus(poi.type).pet || 0 : 0));
    if (!rnd(p)) return null;
    const s = this.addStray(this.roll(zone), poi?.name || '');
    if (!s) return null;
    report?.events?.push(`🐾 遇到一隻流浪的${this.name(s)}，牠跟著隊伍回到避難所（到寵物屋決定是否收養）`);
    return s;
  }

  /** 限時事件、空投、委託額外遇到：稀有度表比所在區域高一級 */
  rollBonus(source, zone = 'normal', where = '', rnd = chance) {
    if (!this.game.shelter?.hasShelter?.()) return null;
    if (!rnd(PET.bonusChance[source] || 0)) return null;
    const i = Math.max(0, PET_ZONE_ORDER.indexOf(zone));
    const up = PET_ZONE_ORDER[Math.min(PET_ZONE_ORDER.length - 1, i + 1)];
    return this.addStray(this.roll(up), where);
  }

  /** v19.2：探索遇到的流浪動物留下的最低品級（預設全部留下） */
  keepMin() {
    const k = this.st.keepMin;
    return PET_KEEP_ORDER.includes(k) ? k : 'poor';
  }

  setKeepMin(k) {
    if (!PET_KEEP_ORDER.includes(k)) return { ok: false, reason: '沒有這個品級' };
    this.st.keepMin = k;
    return { ok: true };
  }

  keeps(p) {
    const r = PET_KEEP_ORDER.indexOf(p?.rarity);
    return r < 0 || r >= PET_KEEP_ORDER.indexOf(this.keepMin());
  }

  /** 待收養名單（過期的自動離開） */
  strays(now = Date.now()) {
    const st = this.st;
    const before = st.strays.length;
    st.strays = st.strays.filter((s) => now - (s.at || 0) < PET.strayMs && PET_SPECIES[s.species] && PET_RARITY[s.rarity]);
    if (st.strays.length < before) this.game.log(`🐾 ${before - st.strays.length} 隻流浪動物等太久，自己離開了`, 'info');
    return st.strays;
  }

  adopt(id, now = Date.now()) {
    const g = this.game;
    const s = this.strays(now).find((x) => x.id === id);
    if (!s) return { ok: false, reason: '這隻流浪動物已經離開了' };
    if (this.houseLevel() < 1) return { ok: false, reason: '需要先建造🐾寵物屋' };
    if (this.room() < 1) return { ok: false, reason: `寵物屋已滿（${this.list.length}/${this.cap()}${this.listedCount() ? `，另有 ${this.listedCount()} 隻掛在交易所` : ''}），升級寵物屋或先放生一隻` };
    const fee = this.fee(s);
    if ((g.state.resources.food || 0) < fee) return { ok: false, reason: `食物不足（收養要 🥫${fee.toLocaleString()}）` };
    g.state.resources.food -= fee;
    this.st.strays = this.st.strays.filter((x) => x.id !== id);
    const p = {
      id: uid('pet'), species: s.species, rarity: s.rarity, look: petLook(s), apt: this.cleanApt(s), name: s.name, level: 1, xp: 0, owner: null,
    };
    this.st.list.push(p);
    g.state.stats.petsAdopted = (g.state.stats.petsAdopted || 0) + 1;
    g.log(`🐾 收養了${this.name(p)}（🥫${fee.toLocaleString()}）`, 'success');
    g.changed?.();
    return { ok: true, msg: `🐾 收養了${this.name(p)}`, pet: p };
  }

  /** 放走待收養的流浪動物 */
  dismiss(id) {
    const s = this.st.strays.find((x) => x.id === id);
    if (!s) return { ok: false, reason: '這隻流浪動物已經離開了' };
    this.st.strays = this.st.strays.filter((x) => x.id !== id);
    this.game.changed?.();
    return { ok: true, msg: `放走了${this.name(s)}` };
  }

  // ---------- 指派、放生 ----------

  /** 指派給倖存者（null 為收回寵物屋）；倖存者原本的寵物會回到寵物屋 */
  assign(petId, svId) {
    const g = this.game;
    const p = this.get(petId);
    if (!p) return { ok: false, reason: '找不到這隻寵物' };
    if (!svId) {
      p.owner = null;
      g.changed?.();
      return { ok: true, msg: `${this.name(p)} 回到寵物屋` };
    }
    const sv = g.survivors.get(svId);
    if (!sv) return { ok: false, reason: '找不到這位倖存者' };
    if (sv.status !== 'idle' || (p.owner && g.survivors.get(p.owner)?.status && g.survivors.get(p.owner).status !== 'idle')) return { ok: false, reason: '外出中的倖存者不能更換寵物' };
    this.list.forEach((x) => { if (x.owner === sv.id) x.owner = null; });
    p.owner = sv.id;
    g.changed?.();
    return { ok: true, msg: `🐾 ${this.name(p)} 跟著 ${sv.name}` };
  }

  /** v19.23：上鎖／解鎖（上鎖後不能放生、不能刊登交易所） */
  toggleLock(petId) {
    const p = this.get(petId);
    if (!p) return { ok: false, reason: '找不到這隻寵物' };
    p.locked = !p.locked;
    this.game.changed?.();
    return { ok: true, msg: p.locked ? `🔒 已上鎖${this.name(p)}：不能放生、不能刊登交易所` : `🔓 已解鎖${this.name(p)}` };
  }

  release(petId) {
    const g = this.game;
    const p = this.get(petId);
    if (!p) return { ok: false, reason: '找不到這隻寵物' };
    if (p.locked) return { ok: false, reason: '已上鎖的寵物不能放生，請先解鎖' };
    if (p.owner) return { ok: false, reason: '請先把寵物收回寵物屋' };
    const back = Math.round(this.fee(p) * PET.releaseRefund);
    this.st.list = this.st.list.filter((x) => x.id !== p.id);
    g.state.resources.food = (g.state.resources.food || 0) + back;
    g.log(`🐾 放生了${this.name(p)}（退回 🥫${back.toLocaleString()}）`, 'info');
    g.changed?.();
    return { ok: true, msg: `放生了${this.name(p)}，退回 🥫${back.toLocaleString()}` };
  }

  /** 倖存者離開：寵物回到寵物屋 */
  ownerGone(svId) {
    this.list.forEach((p) => { if (p.owner === svId) p.owner = null; });
  }

  // ---------- 成長 ----------

  /** 主人得到經驗時寵物也得到（食物見底時不會成長） */
  gainXp(sv, amount) {
    const p = this.of(sv);
    if (!p || !(amount > 0) || p.level >= PET.maxLevel) return;
    if (this.game.survivors.isStarving?.()) return;
    p.xp = (p.xp || 0) + Math.round(amount);
    while (p.level < PET.maxLevel && p.xp >= petXpToNext(p.level)) {
      p.xp -= petXpToNext(p.level);
      p.level += 1;
      this.game.log(`🐾 ${this.name(p)} 升到 Lv${p.level}`, 'success');
    }
    if (p.level >= PET.maxLevel) p.xp = 0;
  }

  /** 每小時吃的食物 */
  foodPerHour() {
    return this.list.length * PET.foodPerHour;
  }

  // ---------- 交易所 ----------

  /** 從寵物屋拿出來刊登（必須在寵物屋） */
  takeForListing(petId) {
    const p = this.get(petId);
    if (!p) return { ok: false, reason: '找不到這隻寵物' };
    if (p.locked) return { ok: false, reason: '已上鎖的寵物不能刊登，請先解鎖' };
    if (p.owner) return { ok: false, reason: '請先把寵物收回寵物屋再刊登' };
    this.st.list = this.st.list.filter((x) => x.id !== p.id);
    return { ok: true, pet: { ...p } };
  }

  /** 放回寵物屋（刊登失敗、下架；交易買來的換新編號） */
  put(p, fresh = false) {
    const copy = {
      id: fresh ? uid('pet') : p.id, species: p.species, rarity: p.rarity, look: petLook(p), apt: this.cleanApt(p), name: p.name, level: Math.min(PET.maxLevel, Math.max(1, Math.floor(p.level) || 1)), xp: Math.max(0, Math.floor(p.xp) || 0), owner: null,
    };
    if (!fresh && this.get(copy.id)) return copy;
    this.st.list.push(copy);
    return copy;
  }
}
