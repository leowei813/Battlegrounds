import { TRADE_POST } from '../config/broadcast.js';
import { SUPPLIES, SUPPLY_KEYS } from '../config/supplies.js';
import { EXCHANGE } from './BlackMarketSystem.js';
import { CommissionSystem, twDay } from './CommissionSystem.js';
import { amountOf, canAfford, payCost } from './costUtils.js';
import { pick, uid } from '../utils/math.js';

/**
 * v18.4：交易所的商隊收購單。鐵輪商隊每天（台灣時間 00:00）用高於黑市的價格收購材料，交出就拿到金錢。
 *  - 張數：交易所 Lv1 2 張，每 3 級 +1 張
 *  - 收購價：黑市基準回收價 × TRADE_POST.priceMul(等級)
 *  - 材料：依等級的階級，優先挑倉庫裡夠交、數量多的材料
 * 存檔 state.caravan = { day, orders: [{ id, key, qty, coins, done }] }
 */
export class CaravanSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.caravan || typeof s.caravan !== 'object') s.caravan = {};
    if (!Array.isArray(s.caravan.orders)) s.caravan.orders = [];
    return s.caravan;
  }

  level() {
    return this.game.shelter?.maxLevel?.('exchange') || 0;
  }

  /** 收購單張數 */
  count(lv = this.level()) {
    return TRADE_POST.orders(lv);
  }

  /** 每個的收購價（黑市基準回收價 × 倍率；不含研究與交易所的回收加成） */
  unitPrice(key, lv = this.level()) {
    const bm = this.game.blackMarket;
    return bm.baseSupplyPrice(key) * bm.buybackRate(key) * TRADE_POST.priceMul(lv);
  }

  /** 某個材料這張收購單要收的數量（依價值點數） */
  qtyOf(key, lv = this.level()) {
    const v = CommissionSystem.valueOf(key) || 1;
    return Math.max(5, Math.round(TRADE_POST.value(lv) / v / 5) * 5);
  }

  /** 挑材料：倉庫夠交的材料中數量最多的 3 種隨機 1 種；都不夠就挑同階價值最低的 */
  pickKey(tier, used, lv) {
    const keys = SUPPLY_KEYS.filter((k) => ['part', 'fabric'].includes(SUPPLIES[k].cat) && SUPPLIES[k].tier === tier && EXCHANGE.value[k] != null && !used.includes(k));
    if (!keys.length) return null;
    const st = this.game.state;
    const ok = keys.filter((k) => amountOf(st, k) >= this.qtyOf(k, lv)).sort((a, b) => amountOf(st, b) - amountOf(st, a) || a.localeCompare(b));
    if (ok.length) return pick(ok.slice(0, 3));
    const cheap = [...keys].sort((a, b) => EXCHANGE.value[a] - EXCHANGE.value[b] || a.localeCompare(b));
    return pick(cheap.slice(0, 3));
  }

  make(lv, used) {
    const tiers = TRADE_POST.tiers(lv);
    const tier = tiers[used.length % tiers.length];
    const key = this.pickKey(tier, used, lv) || this.pickKey(tiers[0], used, lv);
    if (!key) return null;
    const qty = this.qtyOf(key, lv);
    const coins = Math.max(10, Math.round((qty * this.unitPrice(key, lv)) / 10) * 10);
    return {
      id: uid('cv'), key, qty, coins, done: false,
    };
  }

  /** 換日刷新；當天交易所升級時補上新增的張數 */
  ensure(now = Date.now()) {
    const st = this.st;
    const lv = this.level();
    if (lv < 1) return false;
    const day = twDay(now);
    if (st.day !== day) {
      st.day = day;
      st.orders = [];
    }
    let added = false;
    while (st.orders.length < this.count(lv)) {
      const o = this.make(lv, st.orders.map((x) => x.key));
      if (!o) break;
      st.orders.push(o);
      added = true;
    }
    return added;
  }

  orders(now = Date.now()) {
    this.ensure(now);
    return this.st.orders;
  }

  /** 還沒交的張數 */
  openCount(now = Date.now()) {
    return this.orders(now).filter((o) => !o.done).length;
  }

  /** 把材料賣給商隊 */
  sell(id, now = Date.now()) {
    const g = this.game;
    const o = this.orders(now).find((x) => x.id === id);
    if (!o || o.done) return { ok: false, reason: '這張收購單已經結束了' };
    if (!g.shelter.hasShelter()) return { ok: false, reason: '請先建立避難所' };
    const need = { [o.key]: o.qty };
    if (!canAfford(g.state, need)) return { ok: false, reason: `材料不足（需要 ${SUPPLIES[o.key].name} ×${o.qty}）` };
    payCost(g.state, need);
    g.state.player.coins += o.coins;
    o.done = true;
    g.state.stats.caravanSold = (g.state.stats.caravanSold || 0) + 1;
    g.log(`🚚 賣給鐵輪商隊：${SUPPLIES[o.key].name} ×${o.qty}（💰${o.coins}）`, 'loot');
    g.changed?.();
    return { ok: true, msg: `🚚 賣出 ${SUPPLIES[o.key].name} ×${o.qty}，得到 💰${o.coins}` };
  }
}
