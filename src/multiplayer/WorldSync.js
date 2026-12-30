import { WORLD_CENTER } from '../config/world.js';
import { BASE_SIZES } from '../config/civilization.js';
import { bus } from '../core/EventBus.js';
import { sha256 } from '../utils/sha256.js';
import { uid } from '../utils/math.js';
import { MAX_ASSIST_DPS } from '../systems/AssistSystem.js';
import { shortPath } from '../map/routing.js';

/** 隊伍路線公開的最多點數（超過時精簡，保留起點與終點） */
const TRIP_PATH_MAX = 40;
/** 其他玩家看得到隊伍在做什麼（地圖標籤用） */
const TRIP_ACTS = ['bz', 'drop', 'boss', 'mev', 'rev', 'cm', 'hunt', 'raid', 'infect'];

/** 上傳／下載間隔 */
const SYNC_MS = 30000;
/** 自己或友好玩家正遭到屍潮攻擊（或正在協防）時加快同步，讓對方即時看到狀況 */
const FAST_SYNC_MS = 10000;
/** 背景分頁的同步間隔 */
const HIDDEN_SYNC_MS = 5 * 60000; // v17.4：60 秒 → 5 分鐘（省流量）
/** v17.5：自己的公開資料沒有變動時，最久多久上傳一次（讓其他玩家知道你還在） */
export const PRESENCE_HEARTBEAT_MS = 5 * 60000;
/** v17.5：其他玩家的資料多久完整下載一次（其他時候只下載有變動的） */
export const WORLD_FULL_MS = 60 * 60000;
/** 顯示多遠範圍內的其他玩家（公里） */
export const WORLD_RADIUS_KM = 5;
export const WORLD_EVT = 'world:updated';

const finite = (v) => Number.isFinite(v);
const validPoint = (p) => p && finite(p.lat) && finite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

/** 對方還沒更新、上傳的路線被截斷時：補上終點，隊伍才不會停在半路 */
const wholePath = (path, to) => {
  const e = path[path.length - 1];
  return Math.abs(e.lat - to.lat) + Math.abs(e.lon - to.lon) > 1e-4 ? [...path, { lat: to.lat, lon: to.lon }] : path;
};

/** 下載資料也要驗證（Supabase 後端不會替我們清理玩家上傳的內容） */
/** 屍潮狀況（只有正在被攻擊時才有） */
function cleanSiege(s) {
  if (!s || typeof s !== 'object') return null;
  const int = (v, max) => (finite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
  return {
    wave: int(s.wave, 99), maxWaves: int(s.maxWaves, 99), left: int(s.left, 9999), wallPct: int(s.wallPct, 100), helpers: int(s.helpers, 20),
  };
}

/** 據點今晚的協防戰果（公開） */
export function assistedOf(b) {
  const log = b.assistLog;
  if (!log || !Object.keys(log.list || {}).length) return null;
  return {
    night: log.night, result: log.result,
    list: Object.entries(log.list).slice(0, 10).map(([id, x]) => ({ id, kind: x.kind, dmg: Math.round(x.dmg), kills: x.kills })),
  };
}

function cleanAssisted(a) {
  if (!a || typeof a !== 'object' || !Array.isArray(a.list)) return null;
  return {
    night: String(a.night ?? '').slice(0, 20),
    result: ['ok', 'breached'].includes(a.result) ? a.result : 'ongoing',
    list: a.list.slice(0, 10).map((x) => ({
      id: String(x?.id || '').slice(0, 50), kind: x?.kind === 'cover' ? 'cover' : 'team',
      dmg: finite(x?.dmg) ? Math.min(1e8, Math.max(0, Math.round(x.dmg))) : 0,
      kills: finite(x?.kills) ? Math.min(1e5, Math.max(0, Math.round(x.kills))) : 0,
    })).filter((x) => x.id),
  };
}

/** 最近一場防守戰的協防結果保留多久（讓協防的人有時間讀到） */
const RAID_ASSIST_KEEP_MS = 6 * 60 * 60 * 1000;

function cleanRaidAssist(r) {
  if (!r || typeof r !== 'object' || !r.list || typeof r.list !== 'object') return null;
  const list = {};
  Object.entries(r.list).slice(0, 5).forEach(([id, x]) => {
    if (!x || typeof x !== 'object') return;
    list[String(id).slice(0, 40)] = {
      name: String(x.name || '').slice(0, 16), kills: finite(x.kills) ? Math.min(50, Math.max(0, Math.floor(x.kills))) : 0,
      units: (Array.isArray(x.units) ? x.units : []).slice(0, 6).map((u) => ({
        i: finite(u?.i) ? Math.min(5, Math.max(0, Math.floor(u.i))) : 0, hp: finite(u?.hp) ? Math.max(0, Math.floor(u.hp)) : 0, down: !!u?.down,
      })),
    };
  });
  return {
    id: String(r.id || '').slice(0, 40), at: finite(r.at) ? r.at : 0, attacker: String(r.attacker || '').slice(0, 40),
    result: r.result === 'ok' ? 'ok' : 'breached', list,
  };
}

/** 協防資料：要協防的玩家與火力 */
function cleanAssist(a) {
  if (!a || typeof a !== 'object' || !finite(a.until) || !a.to) return null;
  return {
    to: String(a.to).slice(0, 40), until: a.until, at: finite(a.at) ? a.at : 0,
    dps: finite(a.dps) ? Math.min(MAX_ASSIST_DPS, Math.max(0, Math.round(a.dps))) : 0,
    count: finite(a.count) ? Math.min(20, Math.max(1, Math.round(a.count))) : 1,
    tripId: String(a.tripId || '').slice(0, 40),
    // 協防隊員的戰鬥數值（使用時會再限制範圍）
    units: (Array.isArray(a.units) ? a.units : []).slice(0, 6).filter((u) => u && typeof u === 'object').map((u) => ({
      i: finite(u.i) ? Math.min(5, Math.max(0, Math.floor(u.i))) : 0, name: String(u.name || '').slice(0, 12),
      lv: u.lv, hp: u.hp, maxHp: u.maxHp, atk: u.atk, def: u.def, crit: u.crit, critDmg: u.critDmg, dodge: u.dodge, atkSpeed: u.atkSpeed,
      ...(u.skills && typeof u.skills === 'object' ? { skills: u.skills } : {}), ...(Number.isFinite(u.ls) ? { ls: u.ls } : {}),
    })),
  };
}

/** 駐守人員的戰鬥數值（最多 20 人；使用時會再限制範圍） */
function cleanUnits(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).filter((u) => u && typeof u === 'object').map((u) => ({
    i: finite(u.i) ? Math.min(19, Math.max(0, Math.floor(u.i))) : 0, name: String(u.name || '').slice(0, 12),
    lv: u.lv, hp: u.hp, maxHp: u.maxHp, atk: u.atk, def: u.def, crit: u.crit, critDmg: u.critDmg, dodge: u.dodge, atkSpeed: u.atkSpeed,
      ...(u.skills && typeof u.skills === 'object' ? { skills: u.skills } : {}), ...(Number.isFinite(u.ls) ? { ls: u.ls } : {}),
  }));
}

export function cleanPlayer(p) {
  if (!p || typeof p !== 'object') return null;
  const bases = (Array.isArray(p.bases) ? p.bases : []).filter(validPoint).slice(0, 5)
    .map((b) => ({
      lat: b.lat, lon: b.lon, name: String(b.name || '').slice(0, 40), primary: !!b.primary,
      size: BASE_SIZES[b.size] ? b.size : 'medium',
      alert: finite(b.alert) ? Math.min(500, Math.max(0, b.alert)) : BASE_SIZES[b.size]?.alert || 80,
      guards: finite(b.guards) ? Math.min(20, Math.max(0, Math.round(b.guards))) : 0,
      guardLevel: finite(b.guardLevel) ? Math.min(60, Math.max(1, Math.round(b.guardLevel))) : 1,
      guardUnits: cleanUnits(b.guardUnits),
      wall: finite(b.wall) ? Math.min(1e6, Math.max(0, b.wall)) : 0,
      dps: finite(b.dps) ? Math.min(1e5, Math.max(0, b.dps)) : 0,
      siege: cleanSiege(b.siege),
      assisted: cleanAssisted(b.assisted),
      raidAssist: cleanRaidAssist(b.raidAssist),
      raids: (Array.isArray(b.raids) ? b.raids : []).slice(0, 5).filter((r) => r && finite(r.at))
        .map((r) => ({
          by: String(r.by || '不明隊伍').slice(0, 30), kind: r.kind === 'npc' ? 'npc' : 'player', at: r.at,
          ...(r.kind === 'npc' && validPoint(r.from) && finite(r.startAt) && r.startAt < r.at ? {
            npc: String(r.npc || '').slice(0, 30), level: finite(r.level) ? Math.min(60, Math.max(1, Math.round(r.level))) : 1,
            from: { lat: r.from.lat, lon: r.from.lon }, startAt: r.startAt,
            ...(Array.isArray(r.path) && r.path.length >= 2 && r.path.length <= 20 && r.path.every(validPoint) ? { path: r.path.map((q) => ({ lat: q.lat, lon: q.lon })) } : {}),
          } : {}),
        })),
    }));
  if (!bases.length) return null;
  const trips = (Array.isArray(p.trips) ? p.trips : []).slice(0, 10).filter((t) => validPoint(t?.from) && validPoint(t?.to)
    && finite(t.startAt) && finite(t.endAt) && t.endAt > t.startAt)
    .map((t) => ({
      from: t.from, to: t.to, startAt: t.startAt, endAt: t.endAt,
      ...(Array.isArray(t.path) && t.path.length >= 2 && t.path.every(validPoint) ? { path: wholePath(t.path.slice(0, TRIP_PATH_MAX), t.to) } : {}),
      ...(Array.isArray(t.backPath) && t.backPath.length >= 2 && t.backPath.every(validPoint) && finite(t.backMs) ? { backPath: t.backPath.slice(0, TRIP_PATH_MAX), backMs: t.backMs } : {}),
      ...(TRIP_ACTS.includes(t.act) ? { act: t.act } : {}),
      travelMs: finite(t.travelMs) ? t.travelMs : 0, searchMs: finite(t.searchMs) ? t.searchMs : t.endAt - t.startAt,
      members: finite(t.members) ? Math.min(10, Math.max(1, t.members)) : 1, target: String(t.target || '').slice(0, 40),
      id: String(t.id || '').slice(0, 40), level: finite(t.level) ? Math.min(60, Math.max(1, Math.round(t.level))) : 1,
      defeated: !!t.defeated,
      ...(['assist', 'explore'].includes(t.kind) ? { kind: t.kind } : {}),
      ...(t.rally ? { rally: String(t.rally).slice(0, 60) } : {}),
    }));
  return {
    id: String(p.id || ''), name: String(p.name || '倖存者').slice(0, 16), civ: finite(p.civ) ? p.civ : 0, bases, trips,
    // 這個角色的開局時間：同一個帳號刪除進度重新開始後會改變（用來解除舊角色的關係）
    epoch: finite(p.epoch) ? p.epoch : 0,
    assist: cleanAssist(p.assist),
    // 最後一次上傳的時間（判斷對方是否開著遊戲）
    updatedAt: finite(p.updatedAt) ? p.updatedAt : 0,
    cover: p.cover && finite(p.cover.r) && finite(p.cover.dps)
      ? {
        r: Math.min(400, Math.max(0, p.cover.r)), dps: Math.min(MAX_ASSIST_DPS, Math.max(0, Math.round(p.cover.dps))),
        ...(Array.isArray(p.cover.to) ? { to: p.cover.to.slice(0, 20).map((x) => String(x).slice(0, 50)) } : {}),
      } : null,
  };
}

/** 據點正在被屍潮攻擊時的狀況（公開給友好玩家看） */
export function siegeStatus(g, b) {
  const w = g.siege.of(b.id).waveInfo();
  if (!w.active || !w.attacking) return null;
  const max = g.shelter.wallMax(b) || 1;
  return {
    wave: w.wave, maxWaves: w.maxWaves, left: w.left, wallPct: Math.round((g.shelter.wallHp(b) / max) * 100),
    helpers: g.shelter.isPrimary(b) ? g.assist.incoming().length : 0,
  };
}

/**
 * 多人互動：把自己的據點與探索隊伍公開給附近玩家，並顯示附近其他玩家。
 * 需要伺服器（內建 server/ 或 Supabase）；所有玩家一律公開。
 */
export class WorldSync {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {object|null} provider 與雲端存檔共用的後端
   */
  constructor(game, provider, cloud = null) {
    this.game = game;
    this.cloud = cloud;
    this.provider = provider?.worldNearby ? provider : null;
    this.others = [];
    this.status = this.provider ? 'idle' : 'off';
    this.lastSyncAt = 0;
    this.timer = null;
  }

  get available() {
    return !!this.provider;
  }

  /** 所有玩家一律公開據點與探索隊伍 */
  get sharing() {
    return true;
  }

  /**
   * 玩家身分：由帳號推導（同一帳號重新開始也是同一個身分，舊的據點會被取代），token 只上傳雜湊。
   * 沒有帳號時（例如測試）才使用存檔中的隨機身分。
   */
  identity() {
    const auth = this.cloud?.cfg?.auth;
    if (auth) return { id: sha256(`jdqs-world:${auth.id}`).slice(0, 32), token: sha256(`jdqs-world-token:${auth.token}`) };
    const p = this.game.state.player;
    if (!p.worldId) {
      p.worldId = sha256(uid('world')).slice(0, 32);
      p.worldSecret = sha256(`${uid('secret')}${Math.random()}`);
    }
    return { id: p.worldId, token: sha256(`jdqs-world:${p.worldSecret}`) };
  }

  /** 舊版（存檔內隨機身分）留下的公開資料：刪除後改用帳號身分 */
  async dropLegacy() {
    const p = this.game.state.player;
    if (!this.cloud?.cfg?.auth || !p.worldId || !p.worldSecret) return;
    const legacy = { id: p.worldId, token: sha256(`jdqs-world:${p.worldSecret}`) };
    await this.provider.worldDelete(legacy.id, legacy.token).catch(() => {});
    delete p.worldId;
    delete p.worldSecret;
  }

  /** 從世界上移除自己（刪除進度時） */
  async clear() {
    if (!this.provider) return;
    // 先通知好友與提出過友好請求的人解除關係（離開世界後就無法再送出事件）
    await this.game.territory?.leaveAll?.().catch(() => {});
    const { id, token } = this.identity();
    await this.provider.worldDelete(id, token).catch(() => {});
    this.shared = false;
  }

  start() {
    if (!this.provider || this.timer) return;
    this.dropLegacy().finally(() => this.sync());
    this.timer = setInterval(() => {
      const gap = Date.now() - (this.lastTryAt || 0);
      // v15.7 省電：切到背景時每 60 秒同步一次（回到前景立刻同步）
      if (typeof document !== 'undefined' && document.hidden) {
        if (gap >= HIDDEN_SYNC_MS) this.sync();
        return;
      }
      if (gap >= SYNC_MS || (gap >= FAST_SYNC_MS && this.urgent())) this.sync();
    }, FAST_SYNC_MS);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.timer && Date.now() - (this.lastTryAt || 0) >= FAST_SYNC_MS) this.sync();
      });
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** 是否需要加快同步 */
  urgent() {
    const g = this.game;
    return (g.assist?.trips().length || 0) > 0 || g.threats().length > 0 || (g.assist?.friendSieges().length || 0) > 0
      || (g.assist?.friendRaids().length || 0) > 0 || !!g.rally?.active?.();
  }

  /** 盡快同步一次（例如剛出發協防） */
  syncSoon() {
    clearTimeout(this.soonTimer);
    this.soonTimer = setTimeout(() => this.sync(), 500);
  }

  /** 自己公開的內容：據點、進行中的探索隊伍（只含地圖顯示需要的資料） */
  presence() {
    const g = this.game;
    const primary = g.shelter.primary();
    return {
      name: g.state.player.name,
      civ: g.civilization.value(),
      epoch: g.state.createdAt || 0,
      assist: g.assist.published(),
      // 屍潮防禦範圍與可分出的防禦火力（涵蓋友好據點時自動協助）
      cover: g.assist.publishedCover(),
      bases: g.state.bases.map((b) => {
        const gar = g.territory.garrison(b);
        return {
          lat: b.lat, lon: b.lon, name: b.name, primary: b === primary, size: b.size,
          alert: g.territory.alertRadius(b), guards: gar.count, guardLevel: gar.level,
          // 駐守人員的真實戰鬥數值（其他玩家突襲時依此應戰）
          guardUnits: g.territory.guardUnits(b, gar),
          // 攻擊者要先打破圍牆，期間防禦設施會射擊（只公開看得到的強度，不含彈藥存量）
          wall: Math.round(g.shelter.wallHp(b)), dps: g.siege.of(b.id).defenseDps({ apparent: true, raw: true }),
          // 正在被屍潮攻擊：友好玩家可以看到狀況並前來協防
          siege: siegeStatus(g, b),
          // 正在前來攻打的隊伍（友好玩家可以看到）
          raids: g.territory.incomingRaids(b),
          // 友好玩家協防的戰果（協防的人據此收到戰報）
          assisted: assistedOf(b),
          // 最近一場 NPC／玩家攻打的協防結果（協防的人據此套用傷勢、收到戰報）
          raidAssist: b.raidAssist && Date.now() - b.raidAssist.at < RAID_ASSIST_KEEP_MS ? b.raidAssist : null,
        };
      }),
      // 被攔截而撤回的隊伍也會顯示移動，但其他玩家的地圖不顯示時間，也無法再攔截
      trips: g.state.expeditions.map((ex) => {
        const poi = g.exploration.poi(ex.poiId);
        const members = ex.memberIds.map((id) => g.survivors.get(id)).filter(Boolean);
        return poi && ex.from && {
          id: ex.id, ...(ex.defeated ? { defeated: true } : {}), level: members.length ? Math.round(members.reduce((s, m) => s + m.level, 0) / members.length) : 1,
          from: ex.from, to: { lat: poi.lat, lon: poi.lon }, startAt: ex.startAt, endAt: ex.endAt,
          travelMs: ex.travelMs, searchMs: ex.searchMs, members: ex.memberIds.length, target: poi.name,
          ...(ex.path?.length > 2 ? { path: shortPath(ex.path, TRIP_PATH_MAX) } : {}),
          // 連續探索：回程直接回避難所，和去程不同路線
          ...(ex.backPath?.length >= 2 && !ex.defeated ? { backPath: shortPath(ex.backPath, TRIP_PATH_MAX), backMs: ex.backMs || 0 } : {}),
          ...(TRIP_ACTS.includes(ex.kind) && !ex.defeated ? { act: ex.kind } : {}),
          ...(ex.kind === 'assist' && !ex.defeated ? { kind: 'assist' } : {}),
          ...(ex.kind === 'explore' ? { kind: ex.kind } : {}),
          // 集結：其他玩家依集結的實際交戰時間計算返程（對方離線、還沒結算時也能正確顯示）
          ...(ex.kind === 'rally' && ex.rallyId ? { rally: String(ex.rallyId).slice(0, 60) } : {}),
        };
      }).filter(Boolean),
    };
  }

  /**
   * 其他玩家的集結隊伍：集結還沒交戰時，對方存的結束時間是暫定的（24 小時後）；
   * 依共用的集結資料改用實際交戰時間計算返程，已經回到家的隊伍不再顯示。
   */
  fixRallyTrips(players, now = Date.now()) {
    const g = this.game;
    players.forEach((p) => {
      p.trips = (p.trips || []).filter((t) => {
        if (!t.rally) return true;
        const d = g.rally?.get?.(t.rally);
        // v12.1（有集結點的集結）：保留原始資料，畫面上每一幀用 rallyTripView 決定顯示與否
        // （以前在這裡直接移除，交戰結束後要等下一次同步才會出現返程隊伍）
        if (d?.home && d.status !== 'cancelled') return true;
        if (!d?.fightAt || (d.status !== 'done' && d.status !== 'departed')) return true;
        t.searchMs = Math.max(0, d.fightAt - (t.startAt + (t.travelMs || 0)));
        t.endAt = d.fightAt + (t.travelMs || 0);
        return t.endAt > now;
      });
    });
  }

  /**
   * v17.5：其他玩家：平常只下載有變動的（伺服器回傳範圍內全部玩家的編號＋有變動的資料），每小時完整下載一次；
   * 資料庫還沒有新函式時一律完整下載。
   */
  async nearby(center, id, now = Date.now()) {
    const p = this.provider;
    this.raw = this.raw || new Map();
    if (p.worldNearbySince && !this.nearSinceOff && this.nearFullAt && now - this.nearFullAt < WORLD_FULL_MS) {
      const r = await p.worldNearbySince(center.lat, center.lon, WORLD_RADIUS_KM, id, Math.max(0, (this.nearCursor || 0) - 5000));
      if (r === null) this.nearSinceOff = true;
      else {
        const ids = new Set(r.ids.map(String));
        [...this.raw.keys()].forEach((k) => { if (!ids.has(k)) this.raw.delete(k); });
        r.players.forEach((x) => {
          if (!x?.id) return;
          this.raw.set(String(x.id), x);
          if (Number(x.updatedAt) > (this.nearCursor || 0)) this.nearCursor = Number(x.updatedAt);
        });
        return [...this.raw.values()];
      }
    }
    const list = await p.worldNearby(center.lat, center.lon, WORLD_RADIUS_KM, id);
    this.raw = new Map((list || []).filter((x) => x?.id).map((x) => [String(x.id), x]));
    this.nearCursor = Math.max(0, ...(list || []).map((x) => Number(x?.updatedAt) || 0));
    this.nearFullAt = now;
    return list || [];
  }

  async sync() {
    const g = this.game;
    if (!this.provider || g.locked) return;
    const center = WORLD_CENTER; // v13：固定世界地圖，所有玩家都在範圍內
    const { id, token } = this.identity();
    this.myId = id;
    this.lastTryAt = Date.now();
    try {
      if (this.sharing && g.state.bases.length) {
        // v17.5：內容有變動、或超過 5 分鐘沒上傳才上傳（沒變動時其他玩家不用重新下載）
        const pres = this.presence();
        const sig = JSON.stringify(pres);
        const now0 = Date.now();
        if (sig !== this.lastPresence || now0 - (this.lastPutAt || 0) >= PRESENCE_HEARTBEAT_MS || !this.shared) {
          await this.provider.worldPut(id, token, pres);
          this.lastPresence = sig;
          this.lastPutAt = now0;
        }
        this.shared = true;
      } else if (this.shared !== false) {
        // 沒有據點：從其他玩家的地圖上移除
        await this.provider.worldDelete(id, token).catch(() => {});
        this.shared = false;
      }
      const list = await this.nearby(center, id);
      this.others = list.map(cleanPlayer).filter((p) => p && p.id !== id);
      this.fixRallyTrips(this.others);
      // 對方刪除進度重新開始：解除與舊角色的關係
      g.territory.checkEpochs?.(this.others);
      // v15.10：太久沒上線而從名單消失的玩家：解除好友
      g.territory.pruneGone?.(this.others);
      // 其他玩家送來的事件（攻擊、友好請求…）
      if (this.provider.worldInbox && this.shared) {
        const events = await this.provider.worldInbox(id, token).catch(() => null);
        if (events?.length) g.territory.handleEvents(events);
        if (events) await g.territory.syncFriends?.();
      }
      // 共用世界物件（NPC、殭屍群、黑市、市場、集結…）
      if (this.shared && g.shared) await g.shared.poll();
      this.status = 'online';
      this.lastSyncAt = Date.now();
    } catch (err) {
      this.status = err.kind === 'network' ? 'offline' : 'error';
      this.error = err.message;
    }
    bus.emit(WORLD_EVT, this.others);
  }
}

/**
 * 其他玩家的集結隊伍在畫面上的樣子（v12.2，每一幀計算）：
 * 有集結點的集結在交戰前不顯示（由集結戰旗統一顯示），交戰後從目標返程；回到家後不再顯示。
 * @returns {object|null} 要畫的行程（null＝不顯示）
 */
export function rallyTripView(t, d, now = Date.now()) {
  if (!t?.rally || !d?.home || d.status === 'cancelled') return t;
  if (d.status !== 'done' || !d.fightAt || now < d.fightAt) return null;
  const travel = t.travelMs || 0;
  const view = { ...t, startAt: d.fightAt - travel, searchMs: 0, endAt: d.fightAt + travel };
  return view.endAt > now ? view : null;
}
