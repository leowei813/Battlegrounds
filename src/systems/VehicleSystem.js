import { starMul } from '../config/casino.js';
import {
  VEHICLES, PERSON_CARRY, GARAGE_SIZE, WEAR_PER_KM, AMBUSH_WEAR, repairCost, VEHICLE_FIND_BY_POI, VEHICLE_TRAITS,
} from '../config/vehicles.js';
import { canAfford, payCost } from './costUtils.js';
import {
  uid, randFloat, weightedPick, randInt,
} from '../utils/math.js';

/**
 * 載具系統：車庫、維修、製作、探索時的速度／運載量／耗油／磨損。
 */
/** 載具耗油：每公里耗油倍率與每趟發動成本（每台有引擎的載具） */
export const VEHICLE_FUEL = { perKmMul: 3, perTrip: 1 };

/** 載具特性的倍率（多個特性相乘，沒有則 1） */
export const traitMul = (def, key) => (def.traits || []).reduce((m, t) => m * (VEHICLE_TRAITS[t]?.[key] ?? 1), 1);

const hasTrait = (def, key) => (def.traits || []).some((t) => VEHICLE_TRAITS[t]?.[key]);

export class VehicleSystem {
  constructor(game) {
    this.game = game;
  }

  get list() {
    return this.game.state.vehicles;
  }

  get(id) {
    return this.list.find((v) => v.id === id) || null;
  }

  def(v) {
    return VEHICLES[v.type];
  }

  /** v19.16：升星後最大耐久、速度、運載量提高 */
  maxDurability(v) {
    return Math.round(this.def(v).durability * starMul(v.star));
  }

  speedOf(v) {
    return +(this.def(v).speed * starMul(v.star)).toFixed(2);
  }

  cargoOf(v) {
    return Math.round(this.def(v).cargo * starMul(v.star));
  }

  isBroken(v) {
    return v.durability <= 0;
  }

  /** 可以出車：在車庫、未損壞 */
  isAvailable(v) {
    return v.status === 'idle' && !this.isBroken(v);
  }

  /** 車庫容量（研究「車庫擴建」增加） */
  garageSize() {
    return GARAGE_SIZE + Math.floor(this.game.research.bonus('garageSlots'));
  }

  isFull() {
    return this.list.length >= this.garageSize();
  }

  /** 每人徒步運載量（研究「負重訓練」與背包增加；背包在探索時另計） */
  personCarry() {
    return Math.round(PERSON_CARRY * (1 + this.game.research.bonus('carryPct')));
  }

  /** 隊員運載量：徒步基準 + 背包容量 */
  memberCarry(sv) {
    const bag = this.game.equipment.getItem(sv?.equipment?.backpack);
    // v18.6：寵物（馬）的運載量與技能「馱運」
    const pet = this.game.pets?.of(sv);
    const petCarry = pet ? (this.game.pets.stats(pet).carry || 0) + (this.game.pets.skillFx(pet).carryAdd || 0) : 0;
    return this.personCarry() + (bag?.stats?.carry || 0) + Math.round(petCarry);
  }

  create(type, durabilityRatio = 1) {
    const def = VEHICLES[type];
    return {
      id: uid('vh'), type, durability: Math.max(1, Math.round(def.durability * durabilityRatio)), status: 'idle', color: randInt(0, 3),
    };
  }

  /** v19.36：新取得、還沒查看的台數 */
  freshCount() {
    return this.list.filter((v) => v.isNew).length;
  }

  view(id) {
    const v = this.list.find((x) => x.id === id);
    if (v) delete v.isNew;
  }

  /** v19.23：探索找到時要保留的載具種類（null = 全部保留） */
  keepTypes() {
    const k = this.game.state.vehKeep;
    return Array.isArray(k) ? k.filter((t) => VEHICLES[t]) : null;
  }

  keeps(type) {
    const k = this.keepTypes();
    return !k || k.includes(type);
  }

  setKeep(types) {
    const all = Object.keys(VEHICLES);
    const list = all.filter((t) => types.includes(t));
    this.game.state.vehKeep = list.length === all.length ? null : list;
    this.game.bus.emit('vehicles:changed');
  }

  /** 車庫裡不在保留名單的載具（上鎖、升過星、出勤或已指定的不算） */
  unkept() {
    return this.list.filter((v) => !this.keeps(v.type) && !v.locked && !v.star && v.status === 'idle');
  }

  /** 拆解車庫裡不在保留名單的載具 */
  scrapUnkept() {
    const list = this.unkept();
    if (!list.length) return { ok: false, reason: '沒有可以拆解的載具' };
    const n = list.filter((v) => this.scrap(v.id).ok).length;
    return { ok: true, n, msg: `🔨 已拆解 ${n} 台沒有保留的載具` };
  }

  /** 拆解可得的材料 */
  scrapGain(v) {
    const n = Math.round(this.def(v).durability * 0.06);
    return { scrap: n * 2, bolt: n, rubber: Math.ceil(n / 2) };
  }

  /** 加入車庫（滿了則回傳 false）；探索找到但不保留的種類直接拆成材料，不佔車位 */
  add(v, source = '') {
    if (source === '探索' && !this.keeps(v.type)) {
      const g = this.game.grant(this.scrapGain(v));
      this.game.log(`🔨 找到 ${this.def(v).name}，不在保留名單，已自動拆解：廢鐵 ${g.scrap || 0}、螺栓 ${g.bolt || 0}、橡膠 ${g.rubber || 0}`, 'info');
      return true;
    }
    if (this.isFull()) return false;
    v.isNew = 1; // v19.36：還沒查看，點選後取消
    this.list.push(v);
    this.game.log(`🚗 獲得載具 ${this.def(v).icon} ${this.def(v).name}${source ? `（${source}）` : ''}`, 'success');
    this.game.bus.emit('vehicles:changed');
    return true;
  }

  /** 探索時找到的載具（依建築類型），耐久 20～70% */
  rollFind(poiType) {
    const mul = VEHICLE_FIND_BY_POI[poiType] ?? 1;
    const type = weightedPick(Object.fromEntries(Object.entries(VEHICLES).map(([k, d]) => [k, d.find * (d.findAt?.[poiType] ?? 1)])));
    return { type, chance: 0.06 * mul * (1 + this.game.research.bonus('vehicleFindPct')), vehicle: this.create(type, randFloat(0.2, 0.7)) };
  }

  /** v19.17：載具上鎖／解鎖（上鎖後不能拆解） */
  toggleLock(id) {
    const v = this.get(id);
    if (!v) return { ok: false, reason: '找不到載具' };
    v.locked = !v.locked;
    this.game.bus.emit('vehicles:changed');
    return { ok: true, msg: v.locked ? `🔒 已上鎖 ${this.def(v).name}：不能拆解` : `🔓 已解鎖 ${this.def(v).name}` };
  }

  scrap(id) {
    const v = this.get(id);
    if (!v) return { ok: false, reason: '找不到載具' };
    if (v.locked) return { ok: false, reason: '載具已上鎖，請先解鎖' };
    if (v.status === 'reserved') return { ok: false, reason: '已指定給臨時小隊，無法拆解' };
    if (v.status !== 'idle') return { ok: false, reason: '載具出勤中' };
    this.game.state.vehicles = this.list.filter((x) => x.id !== id);
    const gain = this.game.grant(this.scrapGain(v));
    this.game.bus.emit('vehicles:changed');
    return { ok: true, msg: `已拆解 ${this.def(v).name}，回收廢鐵 ${gain.scrap || 0}、螺栓 ${gain.bolt || 0}、橡膠 ${gain.rubber || 0}` };
  }

  // ---------- 維修 / 製作 ----------

  repairCostOf(v) {
    const mul = Math.max(0.3, 1 - this.game.research.bonus('repairCostReduce'));
    return Object.fromEntries(Object.entries(repairCost(v.type, this.maxDurability(v) - v.durability)).map(([k, n]) => [k, Math.max(1, Math.ceil(n * mul))]));
  }

  repair(id) {
    const v = this.get(id);
    if (!v) return { ok: false, reason: '找不到載具' };
    if (v.status === 'reserved') return { ok: false, reason: '已指定給臨時小隊，無法維修' };
    if (v.status === 'out') return { ok: false, reason: '載具出勤中' };
    if (v.durability >= this.maxDurability(v)) return { ok: false, reason: '不需要維修' };
    if (!payCost(this.game.state, this.repairCostOf(v))) return { ok: false, reason: '資源不足' };
    v.durability = this.maxDurability(v);
    this.game.bus.emit('vehicles:changed');
    return { ok: true, msg: `${this.def(v).name} 已修好` };
  }

  /**
   * 全部維修的內容：在車庫裡需要維修的載具，耐久比例最低的先修；材料不夠時略過付不起的。
   * @returns {{list:object[], cost:object, ok:object[], okCost:object}} 全部與材料足夠的載具、各自的總材料
   */
  repairAllPlan() {
    const list = this.list.filter((v) => v.status === 'idle' && v.durability < this.maxDurability(v))
      .sort((a, b) => a.durability / this.maxDurability(a) - b.durability / this.maxDurability(b));
    const plus = (a, b) => Object.entries(b).reduce((o, [k, n]) => ({ ...o, [k]: (o[k] || 0) + n }), a);
    let cost = {};
    let okCost = {};
    const ok = [];
    list.forEach((v) => {
      const c = this.repairCostOf(v);
      cost = plus(cost, c);
      const sum = plus(okCost, c);
      if (canAfford(this.game.state, sum)) { okCost = sum; ok.push(v); }
    });
    return { list, cost, ok, okCost };
  }

  repairAll() {
    const { list, ok } = this.repairAllPlan();
    if (!list.length) return { ok: false, reason: '沒有需要維修的載具' };
    const n = ok.filter((v) => this.repair(v.id).ok).length;
    if (!n) return { ok: false, reason: '資源不足' };
    return { ok: true, n, msg: `🔧 已修好 ${n} 台載具${n < list.length ? `，還有 ${list.length - n} 台材料不足` : ''}` };
  }

  canCraft(type) {
    const c = VEHICLES[type].craft;
    if (!c) return { ok: false, reason: '無法製作' };
    if (this.game.shelter.maxLevel('workbench') < c.workbench) return { ok: false, reason: `需工作台 Lv${c.workbench}` };
    if (this.isFull()) return { ok: false, reason: `車庫已滿（${this.garageSize()}）` };
    if (!canAfford(this.game.state, c.cost)) return { ok: false, reason: '資源不足' };
    return { ok: true };
  }

  craft(type) {
    const check = this.canCraft(type);
    if (!check.ok) return check;
    payCost(this.game.state, VEHICLES[type].craft.cost);
    this.add(this.create(type), '製作');
    return { ok: true, msg: `製作完成：${VEHICLES[type].name}` };
  }

  // ---------- 探索 ----------

  /**
   * 隊伍的移動與運載。
   * @param {number} members 人數
   * @param {object[]} vehicles 載具
   * @param {number} distanceM 單程距離
   */
  tripStats(members, vehicles, distanceM = 0) {
    const rb = this.game.research.bonuses();
    const defs = vehicles.map((v) => this.def(v));
    // members 可以是人數或隊員陣列（陣列時計入背包容量）
    const list = Array.isArray(members) ? members : null;
    const count = list ? list.length : members;
    const seats = defs.reduce((s, d) => s + d.seats, 0);
    const seated = vehicles.length > 0 && seats >= count;
    const people = list ? list.reduce((s, m) => s + this.memberCarry(m), 0) : count * this.personCarry();
    return {
      seats,
      seated,
      // 所有隊員都有座位才能以載具速度移動（取最慢的一台），否則全隊步行
      speed: seated ? +(Math.min(...vehicles.map((v) => this.speedOf(v))) * (1 + (rb.vehicleSpeedPct || 0))).toFixed(2) : 1,
      cargo: Math.round(people + vehicles.reduce((s, v) => s + this.cargoOf(v), 0) * (1 + (rb.vehicleCargoPct || 0))),
      // 耗油：每公里耗油 × 倍率 × 往返距離，加上每台有引擎的載具每趟的發動成本
      fuel: Math.ceil((defs.reduce((s, d) => s + d.fuelPerKm, 0) * VEHICLE_FUEL.perKmMul * (distanceM / 1000) * 2
        + defs.filter((d) => d.fuelPerKm > 0).length * VEHICLE_FUEL.perTrip) * Math.max(0.3, 1 - (rb.vehicleFuelReduce || 0))),
      // 特性：伏擊機率與受傷取最差的一台（沒有載具 = 1）
      ambushMul: defs.length ? Math.max(...defs.map((d) => traitMul(d, 'ambush'))) : 1,
      hurtMul: defs.length ? Math.max(...defs.map((d) => traitMul(d, 'hurt'))) : 1,
      // v19.23：穿過路障、越野：每台都有這個特性，而且全隊都有座位
      pass: seated && defs.every((d) => hasTrait(d, 'pass')),
      cross: seated && defs.every((d) => hasTrait(d, 'cross')),
    };
  }

  /**
   * 檢查出車：每台需要一名駕駛、不可損壞、油量足夠。
   * @returns {{ok:boolean, reason?:string, vehicles?:object[], stats?:object}}
   */
  validate(vehicleIds, members, distanceM) {
    const vehicles = vehicleIds.map((id) => this.get(id));
    if (vehicles.some((v) => !v || !this.isAvailable(v))) return { ok: false, reason: '有載具無法出車' };
    const count = Array.isArray(members) ? members.length : members;
    if (vehicles.length > count) return { ok: false, reason: '每台載具至少需要一名駕駛' };
    const stats = this.tripStats(members, vehicles, distanceM);
    if (stats.fuel > this.game.state.resources.fuel) return { ok: false, reason: `燃料不足（需要 ${stats.fuel}）` };
    return { ok: true, vehicles, stats };
  }

  depart(vehicles, fuel) {
    this.game.state.resources.fuel -= fuel;
    vehicles.forEach((v) => { v.status = 'out'; });
  }

  /** 返回車庫並計算磨損 */
  returnHome(vehicleIds, distanceM, ambushes = 0) {
    const out = [];
    vehicleIds.forEach((id) => {
      const v = this.get(id);
      if (!v) return;
      v.status = 'idle';
      let wear = (distanceM / 1000) * 2 * WEAR_PER_KM * randFloat(0.7, 1.3) * Math.max(0.3, 1 - this.game.research.bonus('vehicleWearReduce'))
        * traitMul(this.def(v), 'wear');
      for (let i = 0; i < ambushes; i += 1) wear += randInt(...AMBUSH_WEAR);
      v.durability = Math.max(0, Math.round(v.durability - wear));
      if (v.durability <= 0) out.push(`🔧 ${this.def(v).name} 損壞了，需要維修才能再出車`);
    });
    if (vehicleIds.length) this.game.bus.emit('vehicles:changed');
    return out;
  }

  /** 指定給臨時小隊：下一次出門時一起出車；期間其他人不能選用，也不能拆解 */
  reserve(vehicleIds, expId) {
    vehicleIds.forEach((id) => {
      const v = this.get(id);
      if (v) Object.assign(v, { status: 'reserved', reservedFor: expId });
    });
    if (vehicleIds.length) this.game.bus.emit('vehicles:changed');
  }

  /** 取消指定（小隊出門前、或小隊結束時） */
  unreserve(vehicleIds) {
    vehicleIds.forEach((id) => {
      const v = this.get(id);
      if (v && v.status === 'reserved') v.status = 'idle';
      if (v) delete v.reservedFor;
    });
  }

  /** 撤退或召回：載具回到車庫（不計磨損以外的損失） */
  release(vehicleIds) {
    vehicleIds.forEach((id) => {
      const v = this.get(id);
      if (v) v.status = 'idle';
    });
  }

  /**
   * 搬家（放棄避難所）時能帶走的資源量：所有可行動的人 + 有人駕駛且未損壞的載具。
   */
  relocationCapacity() {
    const able = this.game.state.survivors.filter((s) => !s.severe);
    const people = able.length;
    const usable = this.list.filter((v) => !this.isBroken(v))
      .sort((a, b) => this.cargoOf(b) - this.cargoOf(a))
      .slice(0, people);
    return { people, vehicles: usable, cargo: this.tripStats(able, usable).cargo };
  }
}
