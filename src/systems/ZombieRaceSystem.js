import { toTokens } from '../config/casino.js';
import { fmtTok } from './CasinoSystem.js';
import { ZRACE, ZTRACKS, ZSTAT_KEYS, ZSPECIES, ZRARITY, zRaceReward, zRarityName } from '../config/zombiePen.js';
import { groupsOf, simulate, oddsOf, trackOf, rngOf, ratingOf } from './zombieRaceSim.js';
import { trimReports } from './reportList.js';
import { uid } from '../utils/math.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const twDay = (now) => Math.floor((now + 8 * HOUR) / DAY);
/** 第 1 屆的前一天（台灣時間 2026-12-11） */
const EPOCH = 20797;

/**
 * v19.4：殭屍競賽（第二版）。
 * 報名寫在共用物件 zrace/d<日>：{ e: { [玩家]: [zid, 名字, 種類, 品級, 等級, 速, 耐, 爆, 兇, 帶傷, 主人, 時間] } }。
 * 17:00 截止後所有玩家用同樣的種子算出分組、NPC、賠率與比賽結果；21:00 開賽，賽跑動畫播完後結算。
 * 存檔 state.zrace = { sig:{day,zid,ok,del}, bets:{day,list}, done:[日], at }
 */
export class ZombieRaceSystem {
  constructor(game) {
    this.game = game;
    this.memo = null;
    game.shared?.watch(ZRACE.kind, 5);
  }

  get st() {
    const s = this.game.state;
    if (!s.zrace || typeof s.zrace !== 'object') s.zrace = {};
    const z = s.zrace;
    if (!Array.isArray(z.done)) z.done = [];
    return z;
  }

  // ---------- 時程 ----------

  static day(now = Date.now()) {
    return twDay(now);
  }

  static times(day) {
    const s = day * DAY - 8 * HOUR;
    return { start: s, lock: s + ZRACE.signupEnd * HOUR, betEnd: s + ZRACE.betEnd * HOUR, race: s + ZRACE.raceAt * HOUR, end: s + ZRACE.raceAt * HOUR + ZRACE.replayMs };
  }

  /** 'signup'（00:00～17:00）、'bet'（17:00～20:50）、'wait'（20:50～21:00）、'race'（賽跑中）、'done'（已結束） */
  phase(now = Date.now()) {
    const t = ZombieRaceSystem.times(twDay(now));
    if (now < t.lock) return 'signup';
    if (now < t.betEnd) return 'bet';
    if (now < t.race) return 'wait';
    if (now < t.end) return 'race';
    return 'done';
  }

  static edition(day) {
    return day - EPOCH;
  }

  me() {
    return this.game.shared?.store().me || 'local';
  }

  // ---------- 報名 ----------

  /** 已報名（還沒結算）的殭屍 id：圈養欄用來鎖定 */
  lockedId() {
    const s = this.st.sig;
    return s && !s.del && !this.st.done.includes(s.day) ? s.zid : null;
  }

  snapshot(z, now = Date.now()) {
    const pen = this.game.zpen;
    const name = String(this.game.state.player?.name || '倖存者').slice(0, 12);
    return [z.id, String(z.name).slice(0, 8), z.sp, z.r, z.lv, ...ZSTAT_KEYS.map((k) => pen.stat(z, k)), pen.injDays(z, now) ? 1 : 0, name, now];
  }

  canSignup(z, now = Date.now()) {
    const pen = this.game.zpen;
    if (!z) return '找不到這隻殭屍';
    if (this.phase(now) !== 'signup') return '今天的報名已經截止（每天 00:00～17:00 報名）';
    const s = this.st.sig;
    if (s && !s.del && s.day === twDay(now) && s.zid === z.id) return '已經報名了';
    if (pen.busy(z, now) || pen.partnerOf(z.id, now)) return '正在訓練中，不能報名';
    if (this.game.zarena?.lockedId() === z.id) return '已報名今晚的大競技場';
    if (pen.restDays(z, now)) return `比賽後休息中（還要 ${pen.restDays(z, now)} 天）`;
    return '';
  }

  /** 報名（同一天再報名另一隻＝換一隻） */
  signup(id, now = Date.now()) {
    const z = this.game.zpen.get(id);
    const why = this.canSignup(z, now);
    if (why) return { ok: false, reason: why };
    const day = twDay(now);
    this.st.sig = { day, zid: z.id, ok: false, snap: this.snapshot(z, now) };
    this.push(now);
    return { ok: true, msg: `${z.name} 報名了今天的殭屍競賽（17:00 截止、21:00 開賽）${this.game.zpen.injDays(z, now) ? '・⚠️ 帶傷出賽：能力 −20%，有 15% 機率死亡' : ''}` };
  }

  cancel(now = Date.now()) {
    const s = this.st.sig;
    if (!s || s.del || s.day !== twDay(now)) return { ok: false, reason: '今天沒有報名' };
    if (this.phase(now) !== 'signup') return { ok: false, reason: '報名已經截止，不能取消' };
    this.st.sig = { ...s, del: true, ok: false };
    this.push(now);
    return { ok: true, msg: '已取消報名' };
  }

  /** 把報名（或取消）寫進共用物件；失敗時每分鐘重試，直到 17:00 */
  push(now = Date.now()) {
    const s = this.st.sig;
    const sh = this.game.shared;
    if (!s || s.ok || !sh || s.day !== twDay(now) || this.phase(now) !== 'signup' || this.pushing) return;
    this.pushing = true;
    this.pushAt = now;
    const me = this.me();
    const { lock } = ZombieRaceSystem.times(s.day);
    const p = sh.update(ZRACE.kind, `d${s.day}`, (cur) => {
      if (Date.now() >= lock) return { fail: '報名已經截止' };
      const x = cur && typeof cur === 'object' ? cur : { e: {} };
      x.e = x.e || {};
      if (s.del) delete x.e[me];
      else x.e[me] = s.snap;
      if (JSON.stringify(x).length > 15500) return { fail: '今天的報名人數已滿' };
      return { data: x };
    }, { lat: null, lon: null });
    const done = (res) => {
      this.pushing = false;
      const cur = this.st.sig;
      if (cur !== s) return;
      if (res?.ok) {
        s.ok = true;
        if (s.del) this.st.sig = null;
      } else if (!res?.net) {
        if (!s.del) {
          this.st.sig = null;
          this.game.toast?.(`🧟 報名失敗：${res?.reason || '伺服器不接受'}`, 'warn');
        } else s.ok = true;
      }
      this.game.bus?.emit('zrace:changed');
    };
    if (p?.then) p.then(done).catch(() => done({ ok: false, net: true }));
    else done({ ok: true });
  }

  /** 共用物件裡的報名（只算 17:00 前的） */
  players(day) {
    const x = this.game.shared?.get(ZRACE.kind, `d${day}`);
    const { lock } = ZombieRaceSystem.times(day);
    const me = this.me();
    return Object.entries(x?.e || {}).filter(([, a]) => Array.isArray(a) && a.length >= 12 && ZSPECIES[a[2]] && ZRARITY[a[3]] && Number(a[11]) < lock).map(([pid, a]) => ({
      key: `p:${pid}`, pid, zid: a[0], name: String(a[1]), sp: a[2], r: a[3], lv: Number(a[4]) || 1,
      s: Object.fromEntries(ZSTAT_KEYS.map((k, i) => [k, Number(a[5 + i]) || 0])), inj: !!a[9], own: String(a[10]), npc: false, mine: pid === me,
    }));
  }

  /** 報名人數（截止前顯示） */
  count(day = twDay(Date.now())) {
    return this.players(day).length;
  }

  /** 截止後的分組（快取） */
  groups(day) {
    const ps = this.players(day);
    const sig = `${day}|${ps.map((p) => `${p.key}:${p.zid}:${p.lv}`).sort().join(',')}`;
    if (this.memo?.sig !== sig) this.memo = { sig, day, groups: groupsOf(day, ps), odds: {}, res: {} };
    return this.memo.groups;
  }

  track(day) {
    return trackOf(day);
  }

  odds(day, g) {
    const grp = this.groups(day)[g];
    if (!grp) return [];
    if (!this.memo.odds[g]) this.memo.odds[g] = oddsOf(grp.list, this.track(day), `zr:${day}:${g}`, undefined, { chase: day >= ZRACE.chaseFrom });
    return this.memo.odds[g];
  }

  result(day, g) {
    const grp = this.groups(day)[g];
    if (!grp) return null;
    if (!this.memo.res[g]) this.memo.res[g] = simulate(grp.list, this.track(day), `zr:${day}:${g}`, { chase: day >= ZRACE.chaseFrom });
    return this.memo.res[g];
  }

  myGroup(day) {
    const key = `p:${this.me()}`;
    return this.groups(day).findIndex((grp) => grp.list.some((e) => e.key === key));
  }

  /** 截止後的名單是否已經同步到（線上：17:00 之後完整同步過一次） */
  synced(day) {
    const sh = this.game.shared;
    if (!sh) return true;
    if (sh.backend || !this.game.world?.provider?.objPut) return true;
    return (sh.listedAt?.[ZRACE.kind] || 0) >= ZombieRaceSystem.times(day).lock;
  }

  // ---------- 下注 ----------

  bets(day = twDay(Date.now())) {
    const b = this.st.bets;
    return b && b.day === day ? b.list : [];
  }

  betTotal(day) {
    return this.bets(day).reduce((s, x) => s + x.amt, 0);
  }

  bet(g, key, type, amt, now = Date.now()) {
    const game = this.game;
    const day = twDay(now);
    if (this.phase(now) !== 'bet') return { ok: false, reason: '下注時間是 17:00～20:50' };
    const grp = this.groups(day)[g];
    const i = grp?.list.findIndex((e) => e.key === key) ?? -1;
    if (i < 0) return { ok: false, reason: '找不到這隻參賽殭屍' };
    if (type !== 'win' && type !== 'top3') return { ok: false, reason: '請選擇奪冠或前三名' };
    const n = Math.floor(Number(amt) || 0);
    if (n <= 0) return { ok: false, reason: '請選擇下注金額' };
    if (this.betTotal(day) + n > ZRACE.betMax) return { ok: false, reason: `每場最多押 💰${ZRACE.betMax.toLocaleString()}（已押 💰${this.betTotal(day).toLocaleString()}）` };
    if (game.state.player.coins < n) return { ok: false, reason: '金錢不足' };
    const o = this.odds(day, g)[i];
    game.state.player.coins -= n; // v19.8：殭屍競賽額度另計（每場 betMax），不計入小瑪莉的每日額度
    if (!this.st.bets || this.st.bets.day !== day) this.st.bets = { day, list: [] };
    const odds = type === 'win' ? o.win : o.top3;
    this.st.bets.list.push({ g, key, type, amt: n, odds, name: grp.list[i].name });
    return { ok: true, msg: `押「${grp.list[i].name}」${type === 'win' ? '奪冠' : '前三名'} 💰${n.toLocaleString()}（賠率 ×${odds}）` };
  }

  // ---------- 結算 ----------

  settle(now = Date.now()) {
    const st = this.st;
    const days = [...new Set([st.sig?.day, st.bets?.day].filter((d) => Number.isFinite(d)))];
    days.forEach((day) => {
      if (st.done.includes(day)) return;
      const t = ZombieRaceSystem.times(day);
      if (now < t.end) return;
      // 名單還沒同步：最多等 2 天
      if (!this.synced(day) && now < t.end + 2 * DAY) return;
      // v19.13.1：已成功報名（或有下注）卻在名單裡找不到：多半是剛開遊戲、還沒從伺服器讀到名單，先等同步（最多 2 天）
      if (this.rosterMissing(day) && now < t.end + 2 * DAY) {
        if (this.game.shared && now - (this.refetchAt || 0) > 60000) { this.refetchAt = now; this.game.shared.fullAt = 0; }
        return;
      }
      this.settleDay(day, now);
    });
    this.recover(now);
  }

  /** 報名已送到伺服器（或押了注），但目前讀到的名單裡沒有 */
  rosterMissing(day) {
    const st = this.st;
    const sig = st.sig?.day === day && !st.sig.del ? st.sig : null;
    if (sig?.ok && this.myGroup(day) < 0) return true;
    const groups = this.groups(day);
    return this.bets(day).some((b) => !groups[b.g]?.list.some((e) => e.key === b.key));
  }

  /**
   * v19.13.1：補發之前誤判「報名沒有成功送到伺服器」的比賽（最近 10 天、伺服器上還找得到自己的報名）。
   * 只補參賽名次獎勵；當時的下注已全額退回，不再重算。
   */
  recover(now = Date.now()) {
    const g = this.game;
    const st = this.st;
    const reps = g.state.reports || [];
    if (!reps.some((r) => r?.poiName?.startsWith?.('🧟 殭屍競賽') && (r.events || []).some((x) => String(x).includes('報名沒有成功送到伺服器')))) return;
    st.fixed = Array.isArray(st.fixed) ? st.fixed : [];
    const today = twDay(now);
    for (let day = today - 10; day <= today; day += 1) {
      if (st.fixed.includes(day) || !st.done.includes(day) || now < ZombieRaceSystem.times(day).end) continue;
      const title = `🧟 殭屍競賽・第 ${ZombieRaceSystem.edition(day)} 屆`;
      const bad = reps.find((r) => r?.poiName === title && (r.events || []).some((x) => String(x).includes('報名沒有成功送到伺服器')));
      if (!bad || reps.some((r) => r?.poiName === `${title}（補發）`)) continue;
      const mg = this.myGroup(day);
      if (mg < 0) continue; // 伺服器名單還沒讀到：下次再試
      st.fixed = [...st.fixed, day].slice(-20);
      const events = ['🔧 之前誤判報名沒有送到伺服器，補發這屆的參賽結果'];
      const out = this.mineResult(day, mg, events, true);
      const got = g.grant(out.gained, true);
      const report = {
        id: uid('rp'), poiName: `${title}（補發）`, poiType: 'residential', at: now,
        events, resources: got, items: [], blueprints: [], kills: 0, xp: 0, success: true, members: [], zr: out.zr,
      };
      g.state.reports = trimReports([report, ...(g.state.reports || [])]);
      g.bus.emit('expedition:done', [report]);
      g.log(`🧟 殭屍競賽第 ${ZombieRaceSystem.edition(day)} 屆補發${out.gained.coins ? `：💰${out.gained.coins.toLocaleString()}` : ''}`, 'success');
    }
  }

  settleDay(day, now = Date.now()) {
    const g = this.game;
    const st = this.st;
    st.done = [...st.done, day].slice(-10);
    const sig = st.sig?.day === day && !st.sig.del ? st.sig : null;
    const bets = this.bets(day);
    if (st.sig?.day === day) st.sig = null;
    if (st.bets?.day === day) st.bets = null;
    const groups = this.groups(day);
    const events = [];
    let gained = {};
    let coins = 0;
    let tokens = 0;
    let zr = null;
    const ed = ZombieRaceSystem.edition(day);
    const trk = ZTRACKS[this.track(day)];
    const pen = g.zpen;
    const mg = this.myGroup(day);
    if (sig) {
      if (mg < 0) events.push('⚠️ 報名沒有成功送到伺服器，這屆沒有參賽');
      else {
        const out = this.mineResult(day, mg, events);
        gained = out.gained;
        zr = out.zr;
      }
    }
    // 下注
    bets.forEach((b) => {
      const grp = groups[b.g];
      const res = grp ? this.result(day, b.g) : null;
      const i = grp ? grp.list.findIndex((e) => e.key === b.key) : -1;
      if (!res || i < 0) {
        coins += b.amt;
        events.push(`↩️ 「${b.name}」沒有比賽，退回下注 💰${b.amt.toLocaleString()}`);
        return;
      }
      const rank = res.order.indexOf(i) + 1;
      const hit = b.type === 'win' ? rank === 1 : rank <= 3;
      // v19.16：下注中獎改拿兌換幣（每 💰1,000 = 🎟️1）
      const pay = hit ? toTokens(Math.floor(b.amt * b.odds)) : 0;
      tokens += pay;
      events.push(`🎫 押「${b.name}」${b.type === 'win' ? '奪冠' : '前三名'} 💰${b.amt.toLocaleString()}（×${b.odds}）→ 第 ${rank} 名，${hit ? `贏得 🎟️${fmtTok(pay)}` : '沒押中'}`);
      if (!zr && b.g >= 0) zr = this.replayData(day, b.g);
    });
    if (coins) gained.coins = (gained.coins || 0) + coins;
    if (tokens) g.casino.addTokens(tokens);
    if (!events.length) return null;
    const got = g.grant(gained, true);
    const report = {
      id: uid('rp'), poiName: `🧟 殭屍競賽・第 ${ed} 屆`, poiType: 'residential', at: now,
      events, resources: got, items: [], blueprints: [], kills: 0, xp: 0, success: true, members: [], zr,
    };
    g.state.reports = trimReports([report, ...(g.state.reports || [])]);
    g.bus.emit('expedition:done', [report]);
    g.log(`🧟 殭屍競賽第 ${ed} 屆結算${gained.coins ? `：💰${gained.coins.toLocaleString()}` : ''}`, 'success');
    g.toast?.(`🧟 殭屍競賽第 ${ed} 屆結算${gained.coins ? `：獲得 💰${gained.coins.toLocaleString()}` : ''}`, 'success');
    return report;
  }

  /** 自己的殭屍這屆的名次獎勵（經驗、休息、受傷、死亡）；回傳 { gained, zr } */
  mineResult(day, mg, events, recover = false) {
    const g = this.game;
    const pen = g.zpen;
    const trk = ZTRACKS[this.track(day)];
    const groups = this.groups(day);
    const grp = groups[mg];
    const res = this.result(day, mg);
    const i = grp.list.findIndex((e) => e.key === `p:${this.me()}`);
    const e = grp.list[i];
    const rank = res.order.indexOf(i) + 1;
    const rw = zRaceReward(rank);
    events.push(`🏁 ${trk.icon}${trk.name}賽道・第 ${mg + 1} 組：${e.name} 跑出第 ${rank} 名`);
    const gained = { coins: rw.coins, ...(rw.parts ? { parts: rw.parts } : {}) };
    const tis = rw.tissue ? pen?.tissue(rw.tissue) || 0 : 0;
    if (tis) events.push(`🧠 變異組織 ×${tis}`);
    const z = pen?.get(e.zid);
    if (z) {
      z.races = (z.races || 0) + 1;
      if (rank === 1) z.wins = (z.wins || 0) + 1;
      if (rank <= 3) z.podium = (z.podium || 0) + 1;
      if (res.dead.includes(i) && !recover) {
        pen.remove(z.id);
        pen.st.cores[z.r] = (pen.st.cores[z.r] || 0) + 1;
        events.push(`💀 ${e.name} 帶傷出賽，在比賽中倒下死亡，留下${zRarityName(z.r)}殭屍核心`);
        g.log(`💀 ${pen.name(z)} 帶傷出賽死亡，留下殭屍核心`, 'warn');
      } else {
        pen.gainXp(z, rw.xp);
        events.push(`⭐ ${e.name} 經驗 +${rw.xp}`);
        if (recover) return { gained, zr: this.replayData(day, mg) }; // 補發：不再補休息與受傷（已經過了）
        const restD = z.sp === 'armored' ? ZRACE.armoredRestDays : ZRACE.restDays;
        z.rest = ZombieRaceSystem.times(day + restD).start;
        events.push(`💤 休息 ${restD} 天後才能再報名`);
        if (res.hurt.includes(i)) {
          const [a, b] = ZRACE.injureDays;
          const d = a + Math.floor(rngOf(`zrinj:${day}:${z.id}`)() * (b - a + 1));
          z.inj = Math.max(z.inj || 0, t0(day) + d * DAY);
          events.push(`🩸 比賽中被咬傷，需要休息 ${d} 天（可用止痛藥 ×3 治療）`);
        }
      }
    }
    return { gained, zr: this.replayData(day, mg) };
  }

  /** 重播資料（放進報告，不依賴共用物件） */
  replayData(day, gi) {
    const grp = this.groups(day)[gi];
    const res = this.result(day, gi);
    if (!grp || !res) return null;
    return {
      day, g: gi, track: this.track(day),
      list: grp.list.map((e) => [e.name, e.sp, e.r, e.own, e.npc ? 1 : 0, e.mine ? 1 : 0]),
      dist: res.dist, ev: res.ev.slice(0, 80), order: res.order, dead: res.dead,
    };
  }

  rating(e) {
    return ratingOf(e);
  }

  update(now = Date.now()) {
    const s = this.st.sig;
    if (s && !s.ok && now - (this.pushAt || 0) >= 60000) this.push(now);
    // 截止後第一次：改為完整同步，確保拿到所有人的報名
    const day = twDay(now);
    const { lock } = ZombieRaceSystem.times(day);
    if (now >= lock && this.fullDay !== day && this.game.shared) {
      this.fullDay = day;
      this.game.shared.fullAt = 0;
    }
    if (now - (this.settleAt || 0) > 5000) {
      this.settleAt = now;
      this.settle(now);
    }
  }
}

const t0 = (day) => ZombieRaceSystem.times(day).race;
