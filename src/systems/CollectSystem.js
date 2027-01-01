import {
  COLLECT, COLLECTIBLES, COLLECT_TIER_KEYS, collectiblesOf, collectFxText,
} from '../config/collectibles.js';
import { SUPPLIES } from '../config/supplies.js';
import { chance } from '../utils/math.js';

/**
 * v19.3：特殊蒐集品（收藏冊）。
 * 存檔 state.collect = { 蒐集品編號: 星數 }
 */
export class CollectSystem {
  constructor(game) {
    this.game = game;
  }

  get st() {
    const s = this.game.state;
    if (!s.collect || typeof s.collect !== 'object') s.collect = {};
    return s.collect;
  }

  star(id) {
    return Math.max(0, Math.min(COLLECT.maxStar, Number(this.st[id]) || 0));
  }

  /** v19.36：新發現或升星、還沒查看的蒐集品（building：只看某種建築） */
  fresh(building) {
    return (this.game.state.collectNew || []).filter((id) => COLLECTIBLES[id] && (!building || COLLECTIBLES[id].building === building));
  }

  /** 查看某種建築：取消這些蒐集品的 N，回傳剛剛是新的編號 */
  view(building) {
    const ids = this.fresh(building);
    if (ids.length) this.game.state.collectNew = this.fresh().filter((id) => !ids.includes(id));
    return ids;
  }

  /** 收藏數、總星數、完成套組數 */
  summary() {
    const ids = Object.keys(COLLECTIBLES);
    const found = ids.filter((id) => this.star(id) > 0).length;
    const stars = ids.reduce((s, id) => s + this.star(id), 0);
    const sets = [...new Set(ids.map((id) => COLLECTIBLES[id].building))].filter((b) => this.setDone(b)).length;
    return { found, total: ids.length, stars, maxStars: ids.length * COLLECT.maxStar, sets };
  }

  /** 同一種建築 3 件都找到 */
  setDone(building) {
    const list = collectiblesOf(building);
    return list.length > 0 && list.every((c) => this.star(c.id) > 0);
  }

  /** 某種建築目前的增益 */
  bonus(building) {
    const out = {
      amount: 0, time: 0, cat: {}, med: {}, item: 0, vehicle: 0, gearUp: 0, kind: 0, pet: 0, set: false,
    };
    collectiblesOf(building).forEach((c) => {
      const s = this.star(c.id);
      if (!s) return;
      const v = c.fx.per * s;
      if (c.fx.type === 'cat') c.fx.cats.forEach((k) => { out.cat[k] = (out.cat[k] || 0) + v; });
      else if (c.fx.type === 'med') c.fx.tiers.forEach((t) => { out.med[t] = (out.med[t] || 0) + v; });
      else out[c.fx.type] = (out[c.fx.type] || 0) + v;
    });
    out.set = this.setDone(building);
    return out;
  }

  /** 某種物資在這種建築的搜刮量倍率 */
  lootMul(building, key) {
    const b = this.bonus(building);
    const sp = SUPPLIES[key];
    let m = 1 + b.amount;
    const cat = sp ? sp.cat : key; // 食物、木材、燃料直接用名稱
    if (b.cat[cat]) m *= 1 + b.cat[cat];
    if (sp?.cat === 'med' && b.med[sp.tier]) m *= 1 + b.med[sp.tier];
    if (key === 'casing' && b.cat.casing) m *= 1 + b.cat.casing;
    return m;
  }

  /** 目前生效的增益文字（地點資訊用） */
  activeLines(building) {
    const lines = collectiblesOf(building).filter((c) => this.star(c.id) > 0).map((c) => `${c.name} ★${this.star(c.id)}：${collectFxText(c, this.star(c.id))}`);
    if (this.setDone(building)) lines.push('✨ 套組：多 1 種物資');
    return lines;
  }

  /** 這次搜刮找到每件的機率 */
  chanceOf(c, zoneId) {
    return (COLLECT.chance[c.tier] || 0) * (COLLECT.typeMul[c.building] || 1) * (COLLECT.zoneMul[zoneId] || 1);
  }

  /**
   * 搜完一棟：依機率找到蒐集品（每次最多 1 件，傳說先判定）。
   * @returns {{id:string, name:string, tier:string, star:number, coins?:number}|null}
   */
  roll(building, zoneId, rnd = chance) {
    const list = collectiblesOf(building);
    if (!list.length) return null;
    for (const tier of [...COLLECT_TIER_KEYS].reverse()) {
      const c = list.find((x) => x.tier === tier);
      if (!c || !rnd(this.chanceOf(c, zoneId))) continue;
      return this.add(c.id);
    }
    return null;
  }

  /** 收進收藏冊（滿星改給金錢） */
  add(id) {
    const c = COLLECTIBLES[id];
    if (!c) return null;
    const s = this.star(id);
    const g = this.game;
    if (s >= COLLECT.maxStar) {
      const coins = COLLECT.dupeCoins[c.tier] || 0;
      g.state.player.coins += coins;
      g.log(`✨ 又找到蒐集品「${c.name}」（已滿星），換成 💰${coins.toLocaleString()}`, 'success');
      g.toast?.(`✨ 又找到「${c.name}」（已滿星）：💰${coins.toLocaleString()}`, 'success');
      return { id, name: c.name, tier: c.tier, star: s, coins };
    }
    this.st[id] = s + 1;
    g.state.collectNew = [...new Set([...(g.state.collectNew || []), id])]; // 新發現或升星、還沒查看
    g.log(`✨ 發現蒐集品「${c.name}」（★${s + 1}）：${collectFxText(c, s + 1)}`, 'success');
    g.toast?.(`✨ 發現蒐集品：${c.name}（★${s + 1}）`, 'success');
    g.bus?.emit?.('collect:found', { id, star: s + 1 });
    return { id, name: c.name, tier: c.tier, star: s + 1 };
  }
}
