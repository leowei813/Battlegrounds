import { AssistSystem } from './AssistSystem.js';
import { BASE_SIZES } from '../config/civilization.js';
import { HOME_DEFENSE_DOWN } from '../config/enemies.js';
import { RESOURCE_KEYS } from '../config/constants.js';
import { planRoute, crossings, pathLength, shortPath } from '../map/routing.js';
import { roadRoute } from '../map/roads.js';
import { NPC_BASE } from '../config/npcs.js';
import {
  uid, chance, randFloat, haversine, unitPower,
} from '../utils/math.js';
import { WorldEventSystem } from './WorldEventSystem.js';

/** 驗證攻擊事件裡附帶的協防結果 */
function cleanHelpers(h) {
  if (!h || typeof h !== 'object') return null;
  const out = {};
  Object.entries(h).slice(0, 5).forEach(([id, x]) => {
    if (!x || typeof x !== 'object') return;
    out[String(id).slice(0, 40)] = {
      name: String(x.name || '').slice(0, 16), kills: Math.min(50, Math.max(0, Math.floor(Number(x.kills) || 0))),
      units: (Array.isArray(x.units) ? x.units : []).slice(0, 6).map((u) => ({
        i: Math.min(5, Math.max(0, Math.floor(Number(u?.i) || 0))), hp: Math.max(0, Math.floor(Number(u?.hp) || 0)), down: !!u?.down,
      })),
    };
  });
  return Object.keys(out).length ? out : null;
}

/** v18：NPC 據點的封鎖範圍（公尺）：裡面的建築不能採集，探索路線會繞開（不受天候影響） */
export const npcAlert = () => NPC_BASE.blockM;
/** 攻擊其他玩家成功時，對方損失的資源比例 */
export const PVP_LOSS = 0.1;

/** 公開戰鬥數值的戰力（與倖存者戰力同一公式） */
/** 突襲時公開、應戰的駐守人員上限（與公開資料的駐守人數上限相同） */
export const GUARD_UNITS_MAX = 20;

const powerOf = (units) => units.reduce((t, u) => t + unitPower(u), 0);

/** v19.35.1：超過這麼久沒上線，回來時跟好友核對一次關係（3 天沒上線會被對方收起來，提早核對） */
const FRIEND_SYNC_MS = 2 * 86400000;

/**
 * 領地與外交：
 *  - 每個據點（玩家與 NPC）都有警戒範圍。
 *  - 玩家之間預設中立；攻擊後雙方敵對；可以互相提出並接受友好。NPC 一律敵對。
 *  - 探索路線預設繞開「非敵對」據點的警戒範圍；經過敵對且有駐守人員的據點範圍時會遭到攻擊。
 */
export class TerritorySystem {
  constructor(game) {
    this.game = game;
  }

  get rel() {
    return this.game.state.relations;
  }

  // ---------- 警戒範圍 ----------

  /** 自己據點的警戒範圍：依規模，探照燈每級 +3 公尺 */
  alertRadius(base) {
    return Math.round(((BASE_SIZES[base.size]?.alert || 55) + base.facilities.watchtower.level * 3) * WorldEventSystem.fx('alert')); // v15.18：濃霧 −30%
  }

  /** 自己據點的駐守人員：避難所為「防禦駐守」工作的人與瞭望塔駐守；前哨站只有瞭望塔駐守 */
  garrison(base) {
    const g = this.game;
    const list = g.state.survivors.filter((s) => s.status === 'idle' && !s.severe && (
      (g.shelter.garrisonOf(s.id)?.base.id === base.id && g.shelter.onTower(s.id))
      || (g.shelter.isPrimary(base) && s.job === 'guard' && !g.survivors.isGarrisoned(s.id))));
    const level = list.length ? Math.round(list.reduce((s, v) => s + v.level, 0) / list.length) : 1;
    return { list, count: list.length, level };
  }

  /**
   * 公開的駐守人員戰鬥數值（已含裝備、品級、素質與技能；全部駐守人員，最多 GUARD_UNITS_MAX 人）：其他玩家突襲時依此應戰
   */
  guardUnits(base, gar = this.garrison(base)) {
    const sv = this.game.survivors;
    return gar.list.map((m) => ({ m, s: sv.stats(m) })).sort((a, b) => b.s.power - a.s.power).slice(0, GUARD_UNITS_MAX)
      .map(({ m }, i) => AssistSystem.unitData(this.game, m, i));
  }

  /**
   * 正在前來攻打這個據點的隊伍（NPC 掠奪隊、其他玩家的突襲隊），公開給友好玩家看。
   * @returns {{by:string, kind:'npc'|'player', at:number}[]}
   */
  incomingRaids(base, now = Date.now()) {
    const g = this.game;
    const out = [];
    (g.state.npcs?.list || []).forEach((n) => {
      const t = n.trip;
      if (t?.kind === 'raid' && t.baseId === base.id && !t.resolved && !t.hidden && now < t.startAt + t.travelMs) {
        // 行軍路線與時間：友好玩家的地圖上也會畫出 NPC 部隊
        out.push({
          by: `NPC「${n.name}」`, kind: 'npc', at: t.startAt + t.travelMs, npc: n.name, level: n.level,
          from: t.from, startAt: t.startAt, ...(t.path?.length >= 2 ? { path: shortPath(t.path, 20) } : {}),
        });
      }
    });
    (g.world?.others || []).forEach((p) => (p.trips || []).forEach((t) => {
      if (this.relation(p.id) === 'friend') return;
      if (t.kind || t.defeated || now >= t.startAt + (t.travelMs || 0)) return;
      if (haversine(base.lat, base.lon, t.to.lat, t.to.lon) < 40) out.push({ by: `玩家「${p.name}」`, kind: 'player', at: t.startAt + (t.travelMs || 0) });
    }));
    return out.sort((a, b) => a.at - b.at).slice(0, 5);
  }

  /** 與其他玩家的關係：neutral | hostile | friend（NPC 一律 hostile） */
  relation(playerId) {
    return this.rel.players[playerId]?.status || 'neutral';
  }

  /** 所有其他據點的警戒範圍 */
  zones() {
    const out = this.game.npcs.list.filter((n) => !n.hq).map((n) => ({
      id: n.id, kind: 'npc', name: n.name, baseName: n.name, lat: n.lat, lon: n.lon, r: npcAlert(n),
      relation: 'hostile', guards: this.game.npcs.garrison(n).length, level: n.level,
    }));
    (this.game.world?.others || []).forEach((p) => p.bases.forEach((b, i) => {
      out.push({
        id: `${p.id}#${i}`, kind: 'player', playerId: p.id, name: p.name, baseName: b.name, lat: b.lat, lon: b.lon,
        r: b.alert || BASE_SIZES[b.size]?.alert || 80, relation: this.relation(p.id), guards: b.guards || 0, level: b.guardLevel || 1,
        wall: b.wall || 0, dps: b.dps || 0, units: b.guardUnits || [],
      });
    }));
    return out;
  }

  /**
   * 規劃探索路線：一律繞開 NPC、敵對與中立玩家據點的警戒範圍；友好玩家的範圍可以直接通過。
   * @param {string[]} ignore 不需要繞開的範圍（例如攻擊目標本身）
   */
  route(from, to, opts = {}) {
    return this.routeInfo(from, to, opts).path;
  }

  /**
   * v19：沿道路規劃（mode 'road'），或抄捷徑走直線（mode 'cut'）。
   * 路障、車禍封住的路段會繞開；載具在主幹道較快、損壞路段較慢；avoidHorde 時盡量避開會遇到屍群的路段（依經過的時間判斷）。
   * @returns {{ path, lengthM, costM, mainM, bridges:string[], hordes:string[], road:boolean, cut?:boolean }}
   */
  routeInfo(from, to, {
    ignore = [], mode = null, routeMode = null, vehicle = false, avoidHorde = false, pass = false, cross = false,
    hordeAt = Date.now(), msPerM = 50,
  } = {}) {
    const m = mode || routeMode || 'road';
    const avoid = this.zones().filter((z) => !ignore.includes(z.id) && z.relation !== 'friend');
    if (m === 'cut') {
      const path = planRoute(from, to, avoid);
      const len = pathLength(path);
      return {
        path, lengthM: len, costM: len, mainM: 0, bridges: [], hordes: [], road: false, cut: true,
      };
    }
    const rs = this.game.roadEvents?.routeState?.() || {};
    // 前往清除路障、車禍時，目的地那段路本身不算封住
    // v19.23：人力載具穿過路障與車禍；越野載具在損壞路段不減速
    let blocked = pass ? null : rs.blocked;
    const own = [from?.roadEdge, to?.roadEdge].filter(Boolean);
    if (blocked && own.length) blocked = new Set([...blocked].filter((x) => !own.includes(x)));
    const hordes = this.game.zombies?.forecast?.(hordeAt, msPerM) || null;
    return roadRoute(from, to, {
      vehicle, blocked, damaged: cross ? null : rs.damaged, hordes, avoidHorde, avoid,
    });
  }

  /** 路線會經過的「敵對且有駐守人員」的警戒範圍（依經過順序） */
  threats(path, ignore = []) {
    const zones = this.zones().filter((z) => z.relation === 'hostile' && z.guards > 0 && !ignore.includes(z.id));
    return crossings(path, zones).map(({ index, at }) => ({
      zoneId: zones[index].id, kind: zones[index].kind, name: zones[index].baseName, owner: zones[index].name,
      guards: Math.min(6, zones[index].guards), level: zones[index].level, at,
    }));
  }

  /**
   * 駐守人員化為戰鬥中的敵人：其他玩家有公開駐守者能力時依真實能力應戰（不限人數），否則（舊版）以掠奪者代替
   * @param {number} cap 以掠奪者代替時的人數上限（經過警戒範圍的遭遇戰 6 人；突襲據點不限）
   */
  defenders(threat, cap = 6) {
    if (threat.kind === 'player' && threat.units?.length) {
      return threat.units.map((u) => {
        const e = AssistSystem.unitOf({ id: threat.playerId || 'p', name: threat.owner || threat.name || '駐守' }, u);
        delete e.ally;
        e.name = String(u.name || '駐守人員').slice(0, 12);
        e.ranged = true;
        return e;
      });
    }
    const n = Math.max(1, Math.min(cap, threat.guards));
    return Array.from({ length: n }, (_, i) => this.game.combat.createEnemy(i === 0 && threat.kind === 'npc' ? 'raiderChief' : 'raider', threat.level));
  }

  // ---------- 攻擊其他玩家 ----------

  /** 讓探索系統把其他玩家的據點當成目的地：id = pvp:玩家ID#據點索引 */
  asPoi(id) {
    if (!String(id).startsWith('pvp:')) return null;
    const zone = this.zones().find((z) => `pvp:${z.id}` === id);
    return zone && {
      id, name: `${zone.name}・${zone.baseName}`, lat: zone.lat, lon: zone.lon, type: 'military', icon: '⚔️', pvp: true, zoneId: zone.id, playerId: zone.playerId,
    };
  }

  /** 探索系統結算「攻擊其他玩家的據點」 */
  resolvePvp(exp) {
    const g = this.game;
    const poi = this.asPoi(exp.poiId) || exp.pvpTarget;
    const members = exp.memberIds.map((id) => g.survivors.get(id)).filter(Boolean);
    const report = {
      id: uid('rp'), poiName: `⚔️ ${poi?.name || '其他玩家的據點'}`, poiType: 'military', at: exp.endAt,
      events: [...(exp.travelEvents || [])], resources: {}, items: [], blueprints: [],
      kills: exp.travelKills || 0, xp: exp.travelXp || 0, success: false, members: members.map((m) => m.name),
    };
    if (!poi || !members.length) {
      report.events.push('🏚️ 目標據點已經不在了。');
      return report;
    }
    this.setHostile(poi.playerId, poi.name.split('・')[0]);
    const zone = this.zones().find((z) => z.id === poi.zoneId) || { guards: exp.pvpGuards || 0, level: exp.pvpLevel || 1, kind: 'player', wall: 0, dps: 0 };
    let win = true;
    // 1. 先打破圍牆：期間對方的防禦設施持續射擊，被擊倒的隊員重傷
    const attackers = members.map((m) => {
      const st = g.survivors.stats(m);
      return { sv: m, maxHp: Math.max(1, g.survivors.hpOf(m)), atk: st.atk };
    });
    // 對方的友好玩家協防隊：守城時一起射擊、破牆後一起迎戰
    const allyFoes = g.assist.defendersOf(poi.playerId, exp.endAt);
    const helperNames = Object.fromEntries((g.world?.others || []).filter((p) => p.assist?.to === poi.playerId).map((p) => [p.id, p.name]));
    const allyDps = (g.world?.others || []).filter((p) => p.assist?.to === poi.playerId && p.assist.until > exp.endAt && (p.assist.at || 0) <= exp.endAt).reduce((s, p) => s + (p.assist.dps || 0), 0);
    // v15.3.1：對方好友的防禦範圍涵蓋對方據點時，防禦設施也會協助守城
    const myId = g.world?.myId;
    const coverDps = (g.world?.others || []).filter((p) => p.id !== myId && p.id !== poi.playerId && (p.cover?.to || []).includes(poi.playerId)).reduce((s, p) => s + (p.cover.dps || 0), 0);
    let helperResult = null;
    let downs = 0; // 對方駐守人員被擊倒的人數（對方據此結算傷勢）
    const as = g.combat.wallAssault(attackers, zone.wall || 0, (zone.dps || 0) + allyDps + coverDps);
    if (coverDps > 0) report.events.push(`🛡️ 對方好友的防禦設施協助守城（每秒 ${Math.round(coverDps).toLocaleString()} 傷害）`);
    attackers.forEach((a) => {
      if (!as.alive.includes(a)) g.survivors.battleDown(a.sv, '在突襲中被防禦設施擊倒', exp.endAt);
      else g.survivors.setHp(a.sv, a.hp);
    });
    if (zone.wall > 0) report.events.push(`🧱 攻擊圍牆 ${as.sec} 秒（耐久 −${Math.round(as.wallLost)}）${as.killed ? `，${as.killed} 名隊員被防禦設施擊倒` : ''}`);
    const fighters = as.alive.map((a) => a.sv);
    if (zone.wall > 0 && !as.breached) {
      win = false;
      report.events.push(fighters.length ? '🧱 圍牆太堅固，久攻不下只好撤退' : '💀 隊員全被防禦設施擊倒');
    } else if (zone.guards > 0 || allyFoes.length) {
      // 2. 圍牆被打破後才能和駐守人員（與對方的友好協防隊）交戰，打贏才可掠奪
      const foes = zone.guards > 0 ? this.defenders(zone, GUARD_UNITS_MAX) : [];
      const result = g.combat.simulate(fighters, [...foes, ...allyFoes], { title: `⚔️ 突襲「${poi.name}」`, ref: exp });
      g.combat.applyOutcome(fighters, result, exp.endAt);
      report.kills += result.kills.length;
      win = result.victory;
      helperResult = AssistSystem.summarize(result.foes.filter((f) => f.ally), helperNames);
      downs = result.foes.filter((f) => !f.ally && f.down).length;
      report.events.push(`⚔️ 圍牆被打破！對方據點有 ${foes.length} 名駐守人員迎戰${allyFoes.length ? `，還有 ${allyFoes.length} 名友好玩家的協防隊員` : ''}`);
      if (zone.units?.length) {
        report.events.push(`🛡️ 對方駐守：${zone.units.map((u) => `${String(u.name || '駐守人員').slice(0, 12)} Lv${u.lv}（戰力 ${powerOf([u])}）`).join('、')}・合計戰力 ${powerOf(zone.units)}`);
      } else report.events.push(`🛡️ 對方駐守 ${foes.length} 人（約 Lv${zone.level}；對方尚未更新版本，以掠奪者代替）`);
      if (allyFoes.length) report.events.push(`🤝 對方協防：${allyFoes.length} 人・合計戰力 ${powerOf(allyFoes)}`);
      report.events.push(`📊 我方出戰：${fighters.map((m) => `${m.name} Lv${m.level}（戰力 ${g.survivors.stats(m).power}）`).join('、')}・合計戰力 ${fighters.reduce((t, m) => t + g.survivors.stats(m).power, 0)}`);
      const ours = result.team.filter((u) => !u.ally);
      report.events.push(`⚔️ 交戰 ${Math.round(result.duration)} 秒：擊倒對方 ${result.foes.filter((f) => f.down).length}/${result.foes.length} 人，我方倒下 ${ours.filter((u) => u.down).length}/${ours.length} 人`);
      ours.forEach((u) => report.events.push(`　・${u.name}：造成 ${u.dealt} 傷害、擊倒 ${u.kills} 人、剩餘生命 ${u.hp}/${u.maxHp}${u.down ? '（倒下）' : ''}`));
      report.events.push('📜 逐筆攻擊歷程：見下方「本次戰鬥」');
    } else report.events.push('🏃 圍牆被打破，對方據點沒有駐守人員');
    report.battleIds = exp.battleIds?.length ? [...exp.battleIds] : undefined;
    if (win) {
      // 搶奪：依運載量取得物資與金錢（對方會損失 10% 資源）
      const carry = exp.cargo || members.length * 40;
      const each = Math.floor(carry / RESOURCE_KEYS.length);
      const loot = Object.fromEntries(RESOURCE_KEYS.map((k) => [k, Math.round(each * randFloat(0.5, 1))]));
      report.resources = g.grant({ ...loot, coins: 30 + Math.round(zone.level * 10) });
      report.success = true;
      report.events.push(`🏆 突襲成功，搶走了物資（對方損失 ${Math.round(PVP_LOSS * 100)}% 資源）`);
    } else {
      report.events.push('💀 突襲失敗，隊伍撤退！');
    }
    this.send(poi.playerId, 'attack', {
      base: poi.name.split('・')[1] || '', win, lossPct: win ? PVP_LOSS : 0, wallLost: Math.round(as.wallLost), downs,
      atkN: members.length, atkPower: members.reduce((t, m) => t + g.survivors.stats(m).power, 0), atkLv: members.map((m) => m.level),
      ...(helperResult ? { helpers: helperResult } : {}),
    });
    g.log(`⚔️ 攻擊玩家「${poi.name}」${win ? '成功' : '失敗'}，雙方進入敵對`, win ? 'success' : 'danger');
    return report;
  }

  // ---------- 關係 ----------

  setHostile(playerId, name) {
    if (!playerId) return;
    this.rel.players[playerId] = { status: 'hostile', name, since: Date.now() };
    delete this.rel.away?.[playerId]; // 變成敵對：對方回來後不恢復好友
    delete this.rel.requestsIn[playerId];
    delete this.rel.requestsOut[playerId];
    this.game.bus.emit('relations:changed');
  }

  async send(playerId, type, data = {}) {
    const w = this.game.world;
    if (!w?.provider?.worldSend) return false;
    const { id, token } = w.identity();
    try {
      await w.provider.worldSend(id, token, playerId, type, data);
      return true;
    } catch (err) {
      // 伺服器拒絕這種事件：多半是資料庫函式還是舊版（需要重新執行 supabase/schema.sql 或更新伺服器）
      if (err?.kind === 'invalid' && !this.warnedInvalid) {
        this.warnedInvalid = true;
        this.game.log('⚠️ 伺服器不接受交易／收購事件：請管理者更新伺服器（Supabase 需重新執行 supabase/schema.sql）', 'danger');
        this.game.toast('⚠️ 伺服器尚未支援交易事件，交易已取消並退回', 'danger');
      }
      return false;
    }
  }

  /** 建立友好（v19.35.1：同時清掉請求、離線與已解除的紀錄） */
  befriend(playerId, name, extra = {}) {
    const r = this.rel;
    r.players[playerId] = { status: 'friend', name: name || '', since: Date.now(), ...extra };
    ['requestsIn', 'requestsOut', 'away', 'cut'].forEach((k) => { delete r[k]?.[playerId]; });
  }

  async requestFriend(playerId, name) {
    if (this.relation(playerId) === 'friend') return { ok: false, reason: '已經是友好關係' };
    const sent = await this.send(playerId, 'friendRequest');
    if (!sent) return { ok: false, reason: '無法送出（對方離線太久或連線失敗）' };
    // 對方先提出過：直接成為友好
    if (this.rel.requestsIn[playerId]) return this.acceptFriend(playerId, name);
    this.rel.requestsOut[playerId] = { name, at: Date.now() };
    this.game.changed();
    return { ok: true, msg: `已向「${name}」提出友好` };
  }

  async acceptFriend(playerId, name) {
    await this.send(playerId, 'friendAccept');
    this.befriend(playerId, name || this.rel.requestsIn[playerId]?.name);
    this.game.log(`🤝 與「${this.rel.players[playerId].name}」建立友好關係`, 'success');
    this.game.bus.emit('relations:changed');
    return { ok: true, msg: '已建立友好關係' };
  }

  declineFriend(playerId) {
    delete this.rel.requestsIn[playerId];
    this.game.changed();
    return { ok: true, msg: '已拒絕' };
  }

  async removeFriend(playerId) {
    await this.send(playerId, 'friendRemove');
    delete this.rel.players[playerId];
    this.rel.cut = { ...this.rel.cut, [playerId]: Date.now() }; // 主動解除：對方核對時不恢復
    this.game.bus.emit('relations:changed');
    return { ok: true, msg: '已解除友好，回到中立' };
  }

  /**
   * v15.10：太久沒上線（超過 3 天）的玩家會從共用世界的玩家名單消失：
   * 連續兩次同步都不在名單裡的友好請求移除（名單整個是空的時候不判斷，避免連線異常誤刪）。
   * v19.35.1：好友改成先收進 away，對方重新上線後自動恢復。以前直接刪除又沒有通知對方，
   * 對方回來後會變成單方面的好友。
   */
  pruneGone(others = []) {
    const r = this.rel;
    if (!r || !others.length) return 0;
    this.restoreAway(others);
    const alive = new Set(others.map((o) => o.id));
    const ids = new Set([
      ...Object.entries(r.players || {}).filter(([, p]) => p.status === 'friend').map(([pid]) => pid),
      ...Object.keys(r.requestsIn || {}), ...Object.keys(r.requestsOut || {}),
    ]);
    r.gone = r.gone || {};
    let removed = 0;
    ids.forEach((pid) => {
      if (alive.has(pid)) { delete r.gone[pid]; return; }
      r.gone[pid] = (r.gone[pid] || 0) + 1;
      if (r.gone[pid] < 2) return;
      const name = r.players?.[pid]?.name || r.requestsIn?.[pid]?.name || r.requestsOut?.[pid]?.name || '玩家';
      if (r.players?.[pid]?.status === 'friend') {
        r.away = { ...r.away, [pid]: { name, epoch: r.players[pid].epoch || 0, at: Date.now() } };
        delete r.players[pid];
        this.game.log(`🤝「${name}」太久沒上線，暫時從好友名單隱藏，回來後自動恢復`, 'info');
      }
      delete r.requestsIn?.[pid];
      delete r.requestsOut?.[pid];
      delete r.gone[pid];
      removed += 1;
    });
    Object.keys(r.gone).forEach((pid) => { if (!ids.has(pid)) delete r.gone[pid]; });
    if (removed) { this.game.bus.emit('relations:changed'); this.game.changed?.(); }
    return removed;
  }

  /** v19.35.1：太久沒上線的好友回來了：恢復好友（對方刪除進度重新開始的不恢復） */
  restoreAway(others = []) {
    const r = this.rel;
    if (!Object.keys(r.away || {}).length) return;
    others.forEach((p) => {
      const a = r.away[p.id];
      if (!a) return;
      delete r.away[p.id];
      if (r.players[p.id] || (a.epoch && p.epoch && a.epoch !== p.epoch)) return;
      this.befriend(p.id, p.name || a.name, p.epoch ? { epoch: p.epoch } : {});
      this.game.log(`🤝 好友「${p.name || a.name}」回來了，已恢復友好關係`, 'success');
      this.game.bus.emit('relations:changed');
    });
  }

  /**
   * v19.35.1：核對好友：第一次更新、或超過 2 天沒上線後回來時，告訴每位好友「我這邊還是好友」，
   * 對方若因為我太久沒上線而移除過，就會恢復。必須在讀完信箱之後呼叫（先處理對方送來的解除）。
   */
  async syncFriends(now = Date.now()) {
    const r = this.rel;
    const last = r.seenAt || 0;
    r.seenAt = now;
    if (now - last < FRIEND_SYNC_MS) return;
    const ids = Object.entries(r.players).filter(([, p]) => p.status === 'friend').map(([pid]) => pid);
    await Promise.allSettled(ids.map((pid) => this.send(pid, 'friendAccept', { sync: 1 })));
  }

  /** 對方核對好友：這邊沒有紀錄就恢復；敵對或主動解除過則請對方也解除 */
  onFriendSync(from, name) {
    const st = this.relation(from);
    if (st === 'friend') return;
    if (st === 'hostile' || this.rel.cut?.[from]) { this.send(from, 'friendRemove'); return; }
    this.befriend(from, name);
    this.game.log(`🤝 已恢復與「${name}」的友好關係`, 'success');
  }

  /** 刪除進度時：通知所有好友與提出過友好請求的玩家解除關係 */
  async leaveAll() {
    const r = this.rel;
    if (!r) return;
    const ids = new Set([
      ...Object.entries(r.players || {}).filter(([, p]) => p.status === 'friend').map(([pid]) => pid),
      ...Object.keys(r.requestsOut || {}), ...Object.keys(r.away || {}),
    ]);
    await Promise.allSettled([...ids].map((pid) => this.send(pid, 'friendRemove')));
  }

  /**
   * 對方刪除進度重新開始（同一帳號、不同開局時間）：舊角色的友好／敵對關係與請求一律解除。
   * 第一次看到對方時記下開局時間。
   */
  checkEpochs(others = []) {
    const r = this.rel;
    if (!r) return;
    let changed = false;
    others.forEach((p) => {
      if (!p?.id || !p.epoch) return;
      const rel = r.players?.[p.id];
      if (rel) {
        if (!rel.epoch) {
          rel.epoch = p.epoch;
        } else if (rel.epoch !== p.epoch) {
          delete r.players[p.id];
          if (rel.status === 'friend') this.game.log(`「${rel.name || p.name}」已刪除進度重新開始，友好關係已解除`, 'info');
          changed = true;
        }
      }
      ['requestsIn', 'requestsOut'].forEach((k) => {
        const q = r[k]?.[p.id];
        if (!q) return;
        if (!q.epoch) q.epoch = p.epoch;
        else if (q.epoch !== p.epoch) {
          delete r[k][p.id];
          changed = true;
        }
      });
    });
    if (changed) this.game.bus.emit('relations:changed');
  }

  /**
   * 被玩家突襲時，對方回報擊倒了幾名駐守人員：隨機挑選在家駐守的人，各 30% 機率重傷，其餘剩 20% 生命。
   * @returns {string[]} 重傷的人
   */
  applyRaidDowns(base, downs) {
    const g = this.game;
    const n = Math.min(20, Math.max(0, Math.floor(Number(downs) || 0)));
    if (!n) return [];
    const { severeChance, hpPct } = HOME_DEFENSE_DOWN;
    const list = [...this.garrison(base).list].sort(() => Math.random() - 0.5).slice(0, n);
    const severe = [];
    list.forEach((sv) => {
      if (chance(severeChance)) {
        g.survivors.battleDown(sv, '防守玩家突襲時受傷', Date.now());
        severe.push(sv.name);
      } else {
        g.survivors.setHp(sv, Math.min(g.survivors.hpOf(sv), Math.max(1, g.survivors.maxHp(sv) * hpPct)));
      }
    });
    if (list.length) g.log(`🩹 防守玩家突襲時，${list.map((sv) => sv.name).join('、')}被擊倒${severe.length ? `（${severe.join('、')}重傷）` : ''}`, 'danger');
    return severe;
  }

  /** 處理收到的事件（攻擊、友好請求…） */
  handleEvents(events = []) {
    const g = this.game;
    events.forEach((e) => {
      const name = String(e.fromName || '某位玩家').slice(0, 16);
      if (e.type === 'attack') {
        this.setHostile(e.from, name);
        const base = g.state.bases.find((b) => b.name === e.data?.base) || g.shelter.primary();
        // 協防隊員的結果（由攻擊方結算後附上）：公開給協防的人
        const helpers = cleanHelpers(e.data?.helpers);
        const assistNote = helpers ? g.assist.recordRaid(base, `玩家「${name}」`, !e.data?.win, helpers) : '';
        // 圍牆被攻擊的損傷（被打破時歸零）
        const wallLost = e.data?.win ? Infinity : Math.min(g.shelter.wallMax(base), Math.max(0, Number(e.data?.wallLost) || 0));
        const wallBefore = g.shelter.wallHp(base);
        base.wallHp = Math.max(0, wallBefore - wallLost);
        // 駐守人員被擊倒：各 30% 機率重傷，其餘剩 20% 生命（與防守 NPC 掠奪相同）
        const injured = this.applyRaidDowns(base, e.data?.downs);
        const atkN = Math.min(20, Math.max(0, Math.floor(Number(e.data?.atkN) || 0)));
        const atkPw = Math.min(1e7, Math.max(0, Math.round(Number(e.data?.atkPower) || 0)));
        const atkLv = (Array.isArray(e.data?.atkLv) ? e.data.atkLv : []).slice(0, 20).map((v) => Math.min(60, Math.max(1, Math.round(Number(v) || 1))));
        const who = atkN ? `對方出戰 ${atkN} 人${atkLv.length ? `（${atkLv.map((v) => `Lv${v}`).join('、')}）` : ''}・合計戰力 ${atkPw}` : '';
        if (e.data?.win) {
          const pct = Math.min(0.3, Math.max(0, Number(e.data.lossPct) || PVP_LOSS));
          const lost = {};
          RESOURCE_KEYS.forEach((k) => {
            lost[k] = Math.floor(g.shelter.exposed(k) * pct); // 地窖裡的搶不走
            g.state.resources[k] -= lost[k];
          });
          // 金錢也會被搶（地窖裡的除外）
          const coinsLost = Math.floor(g.shelter.exposed('coins') * pct);
          g.state.player.coins -= coinsLost;
          const damaged = g.siege.of(base.id).damageBuildings(base);
          g.shelter.recordDefense({ base, attacker: `玩家「${name}」`, success: false, lost, coins: coinsLost, damaged, injured, wallLost: wallBefore - base.wallHp, note: [`圍牆被打破，被搶走 ${Math.round(pct * 100)}% 資源與金錢`, who, assistNote].filter(Boolean).join('。') });
          g.log(`💀 玩家「${name}」突襲了「${e.data.base || '你的據點'}」，搶走 ${Math.round(pct * 100)}% 資源！雙方進入敵對`, 'danger');
          g.toast(`💀 玩家「${name}」突襲成功，搶走 ${Math.round(pct * 100)}% 資源！`, 'danger');
        } else {
          g.shelter.recordDefense({ base, attacker: `玩家「${name}」`, success: true, injured, wallLost: wallBefore - base.wallHp, note: [base.wallHp > 0 ? '圍牆撐住了，對方久攻不下撤退' : '圍牆被打破，駐守人員擊退了突襲', who, assistNote].filter(Boolean).join('。') });
          g.log(`🛡️ 擊退了玩家「${name}」的突襲！雙方進入敵對`, 'success');
          g.toast(`🛡️ 擊退了玩家「${name}」的突襲`, 'success');
        }
      } else if (e.type === 'friendRequest') {
        if (this.rel.requestsOut[e.from]) {
          this.befriend(e.from, name);
        } else {
          this.rel.requestsIn[e.from] = { name, at: e.at || Date.now() };
          g.toast(`🤝 玩家「${name}」想與你建立友好關係`, 'info');
        }
      } else if (e.type === 'friendAccept' && e.data?.sync) {
        this.onFriendSync(e.from, name);
      } else if (e.type === 'friendAccept') {
        this.befriend(e.from, name);
        g.log(`🤝 「${name}」接受了友好請求`, 'success');
      } else if (e.type === 'intercept') {
        g.intercept.handleIntercept(e);
      } else if (e.type === 'plunder') {
        g.intercept.handlePlunder(e);
      } else if (e.type === 'friendRemove') {
        const wasFriend = this.relation(e.from) === 'friend';
        if (wasFriend) delete this.rel.players[e.from];
        // 對方取消請求（或刪除進度）：收到的友好請求也一併移除
        ['requestsIn', 'requestsOut', 'away'].forEach((k) => { delete this.rel[k]?.[e.from]; });
        if (wasFriend) g.log(`「${name}」解除了友好關係`, 'info');
      }
    });
    if (events.length) g.bus.emit('relations:changed');
  }

  /** 戰鬥是否成功觸發（敵對據點的駐守人員主動攻擊；有機率沒注意到） */
  noticed(threat) {
    return chance(threat.kind === 'npc' ? 0.85 : 0.75);
  }
}
