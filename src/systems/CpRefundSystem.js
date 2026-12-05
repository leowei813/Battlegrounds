import { fmtQty } from '../utils/math.js';
import { DEFENSES, DEFENSE_MAX_LEVEL } from '../config/defenses.js';
import { SUPPLIES } from '../config/supplies.js';
import { scaleCost } from './costUtils.js';

/**
 * v18：移除控制點後，退還玩家在控制點上蓋的建築。
 * 舊共用資料（種類 cpq，控制點 cp1～cp4）的 bld[玩家] 記錄每種建築的等級；
 * 依當時的費用（避難所同等級的一半，再套用目前的建造折扣）全額退還 Lv1～目前等級的花費。
 * 存檔 state.cpRefund = { pending, done, got }；讀到共用資料並退還後 done，已退還的紀錄從共用資料移除。
 */
export const OLD_CP = {
  kind: 'cpq',
  ids: ['cp1', 'cp2', 'cp3', 'cp4'],
  names: { cp1: '左上區', cp2: '左下區', cp3: '右上區', cp4: '右下區' },
  buildings: ['barricade', 'machineGun', 'watchPost', 'watchPost2'],
  costMul: 0.5,
  /** 讀取失敗時多久重試 */
  retryMs: 60000,
};
const defKey = (k) => (k === 'watchPost2' ? 'watchPost' : k);
const NAMES = { food: '食物', wood: '木材', fuel: '燃料', coins: '金錢' };

export class CpRefundSystem {
  constructor(game) {
    this.game = game;
    this.busy = false;
    this.nextAt = 0;
  }

  get st() {
    const s = this.game.state;
    if (!s.cpRefund || typeof s.cpRefund !== 'object') s.cpRefund = { pending: false, done: true, got: null };
    return s.cpRefund;
  }

  /** 某棟建築從 Lv1 蓋到 lv 的總花費 */
  static buildCost(key, lv, discount = (c) => c) {
    const def = DEFENSES[defKey(key)];
    const total = {};
    if (!def) return total;
    for (let i = 1; i <= Math.min(DEFENSE_MAX_LEVEL, lv); i += 1) {
      Object.entries(discount(scaleCost(def.cost(i), OLD_CP.costMul))).forEach(([k, v]) => { total[k] = (total[k] || 0) + v; });
    }
    return total;
  }

  /** 共用資料裡自己的建築 → 退還的資源 */
  static refundOf(records, me, discount = (c) => c) {
    const total = {};
    const list = [];
    records.forEach(({ id, data }) => {
      const b = data?.bld?.[me]?.b || {};
      OLD_CP.buildings.forEach((k) => {
        const lv = Math.min(DEFENSE_MAX_LEVEL, Number(b[k]) || 0);
        if (lv <= 0) return;
        list.push({ cp: id, key: k, lv });
        Object.entries(CpRefundSystem.buildCost(k, lv, discount)).forEach(([r, v]) => { total[r] = (total[r] || 0) + v; });
      });
    });
    return { total, list };
  }

  static text(got) {
    return Object.entries(got || {}).filter(([, v]) => v > 0)
      .map(([k, v]) => `${SUPPLIES[k]?.name || NAMES[k] || k} ×${fmtQty(v)}`).join('、');
  }

  myId() {
    return this.game.shared?.store?.()?.me || null;
  }

  /** 讀取舊控制點資料並退還（只做一次） */
  async run(now = Date.now()) {
    const g = this.game;
    const st = this.st;
    if (!st.pending || st.done || this.busy || now < this.nextAt) return null;
    const sh = g.shared;
    const me = this.myId();
    if (!sh || !me) {
      // 沒有連線（單機）：沒有控制點建築可以退還
      if (!sh) { st.pending = false; st.done = true; }
      return null;
    }
    this.busy = true;
    try {
      await sh.list(OLD_CP.kind, 5);
      const records = OLD_CP.ids.map((id) => ({ id, data: sh.get(OLD_CP.kind, id) }));
      const discount = (c) => (g.shelter?.discounted ? g.shelter.discounted(c) : c);
      const { total, list } = CpRefundSystem.refundOf(records, me, discount);
      const got = Object.keys(total).length ? g.grant(total) : {};
      st.pending = false;
      st.done = true;
      st.got = list.length ? got : null;
      if (list.length) {
        g.log(`🏗️ 控制點建築已拆除，資源全額退還：${CpRefundSystem.text(got)}`, 'loot');
        // 已退還的紀錄移除，避免其他裝置重複退還（失敗也不影響：存檔已記錄 done）
        records.filter(({ data }) => data?.bld?.[me]).forEach(({ id }) => {
          sh.update(OLD_CP.kind, id, (x) => {
            if (!x?.bld?.[me]) return { fail: 'none' };
            const bld = { ...x.bld };
            delete bld[me];
            return { data: { ...x, bld } };
          }).catch(() => {});
        });
      }
      g.bus?.emit?.('cpRefund:done', st.got);
      g.changed?.();
      return st.got;
    } catch {
      this.nextAt = now + OLD_CP.retryMs;
      return null;
    } finally {
      this.busy = false;
    }
  }

  update(now = Date.now()) {
    if (this.st.pending && !this.st.done) this.run(now).catch(() => {});
  }
}
