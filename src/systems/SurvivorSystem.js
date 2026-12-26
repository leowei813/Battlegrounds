import { WEAPON_TRAITS } from '../config/weaponTraits.js';
import {
  dormCap, clinicRegen, dormRegenBonus, dormBoardAdd,
} from '../config/facilities.js';
import {
  CLASSES, CLASS_KEYS, QUALITY_KEYS, qualityMul, JOBS, SURVIVOR_NAMES, MAX_SURVIVOR_LEVEL, xpToNext, recruitCost,
  SURVIVOR_RARITY, survivorRarityTable, hireFee, RECRUIT_BOARD_SIZE, RECRUIT_BOARD_MS, RECRUIT_STAY_MS, MAX_SURVIVORS, BASE_SURVIVOR_CAP, LEADER_LEVELS_PER_SLOT, RECRUIT_CHOICES, VITALS,
} from '../config/survivors.js';
import { DAY_REAL_MS, RESOURCES, RESOURCE_KEYS } from '../config/constants.js';
import { SLOT_KEYS, RARITIES, STACK_MAX } from '../config/equipment.js';
import {
  SUPPLIES, isSupply, unitWeight, suppliesOf, AMMO_FOR,
} from '../config/supplies.js';

/** 彈藥欄、藥品欄的數量上限 */
export const LOADOUT_MAX = { ammo: 300, med: 10 };
/** 彈藥欄可自選的攜帶數量（每位倖存者各自設定，預設最高） */
export const AMMO_CAP_OPTIONS = [100, 150, 200, 250, 300];
import { createSurvivor } from '../core/GameState.js';
import { GENE, geneHours } from '../config/gene.js';
import {
  TRAITS, CLASS_QUESTS, LEADER_DG_STEP, ADVANCED, QUEST_LEVEL, rollTraits, traitRandom,
} from '../config/traits.js';
import {
  withSeed,
  clamp, pick, randInt, weightedPick, chance, unitPower,
} from '../utils/math.js';
import { canAfford, payCost, scaleCost } from './costUtils.js';

/**
 * 倖存者系統：屬性計算、經驗/升級、工作指派、招募（三選一）、
 * 生命值 / 重傷 / 飢餓 / 永久死亡、驅逐。
 */
/** 戰鬥結束後生命低於這個比例時，自動用藥品欄的藥補血（補到不溢出） */
export const POST_BATTLE_HEAL_BELOW = 0.7;

/** 藥品欄設定為「不攜帶」 */
export const MED_NONE = 'none';

/** 探索遇到的倖存者可設定的留下品級（由低到高） */
export const KEEP_ORDER = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'];
/** v19.10：連續招募可選的目標品級與次數上限 */
export const AUTO_RECRUIT_ORDER = ['uncommon', 'rare', 'epic', 'legendary'];
export const AUTO_RECRUIT_MAX = 50;

export class SurvivorSystem {
  constructor(game) {
    this.game = game;
  }

  get list() {
    return this.game.state.survivors;
  }

  get(id) {
    return this.list.find((s) => s.id === id) || null;
  }

  leader() {
    return this.list.find((s) => s.isLeader);
  }

  /**
   * 調整倖存者順序（拖移排序）：把 id 移到 targetId 的前面或後面。順序存在存檔的倖存者陣列。
   */
  move(id, targetId, after = false) {
    const list = this.list;
    const from = list.findIndex((s) => s.id === id);
    if (from < 0 || id === targetId || !list.some((s) => s.id === targetId)) return { ok: false, reason: '無法移動' };
    const [sv] = list.splice(from, 1);
    const to = list.findIndex((s) => s.id === targetId) + (after ? 1 : 0);
    list.splice(to, 0, sv);
    return { ok: true };
  }

  /** 人員上限：3 + 領袖等級 ÷ 5 + 各據點等級總和，最多 10 人（含領袖），且不超過宿舍可住人數 */
  housing() {
    return Math.min(this.rankCap(), this.dormCap());
  }

  /** 領袖等級決定的上限（不再依據點數量） */
  rankCap() {
    const leaderLv = this.leader()?.level || 1;
    return Math.min(MAX_SURVIVORS, BASE_SURVIVOR_CAP + Math.floor(leaderLv / LEADER_LEVELS_PER_SLOT));
  }

  /** 宿舍可住人數（避難所的宿舍） */
  dormCap() {
    return dormCap(this.game.shelter.maxLevel('dormitory'));
  }

  /** 人數已滿時的原因說明 */
  fullReason() {
    const dorm = this.game.shelter.maxLevel('dormitory');
    if (this.housing() >= MAX_SURVIVORS) return `已達最高人數 ${MAX_SURVIVORS} 人`;
    if (this.dormCap() <= this.rankCap()) {
      return dorm ? `宿舍只能住 ${this.dormCap()} 人，請升級宿舍` : `沒有宿舍最多只能有 ${this.dormCap()} 人，請在避難所建造宿舍`;
    }
    return `人數已達上限（${this.housing()} 人），提升領袖等級可增加上限`;
  }

  /** 上限明細（UI 說明用） */
  housingBreakdown() {
    const leaderLv = this.leader()?.level || 1;
    return {
      base: BASE_SURVIVOR_CAP,
      leader: Math.floor(leaderLv / LEADER_LEVELS_PER_SLOT),
      max: MAX_SURVIVORS,
      rank: this.rankCap(),
      dorm: this.dormCap(),
      dormLv: this.game.shelter.maxLevel('dormitory'),
    };
  }

  growthMul(sv) {
    // 主角沒有品級，成長比照最高品級「傳奇」
    if (sv.isLeader) return SURVIVOR_RARITY.legendary.growth;
    return SURVIVOR_RARITY[sv.rarity]?.growth ?? 1;
  }

  /** 品級資料（主角沒有品級，比照最高品級） */
  rarityDef(sv) {
    return sv.isLeader ? SURVIVOR_RARITY.legendary : SURVIVOR_RARITY[sv.rarity] || SURVIVOR_RARITY.common;
  }

  /** 可解放的技能數：依品級（劣質 1 → 傳奇 6） */
  skillSlots(sv) {
    return this.rarityDef(sv).skills;
  }

  /** 已解放的技能：品級允許的前幾個技能中，等級已達到的 */
  activeSkills(sv) {
    return CLASSES[sv.classId].skills.slice(0, this.skillSlots(sv)).filter((sk) => this.skillLevel(sv) >= sk.unlock);
  }

  /** 合併所有已解鎖技能效果（v16：再加上特質與轉職） */
  skillEffects(sv) {
    const fx = {};
    const add = (effect) => Object.entries(effect || {}).forEach(([k, v]) => {
      fx[k] = typeof v === 'number' ? (fx[k] || 0) + v : v;
    });
    this.activeSkills(sv).forEach((sk) => add(sk.effect));
    this.traitsOf(sv).forEach((k) => add(TRAITS[k].fx));
    add(this.advOf(sv)?.fx);
    // v18.6：寵物技能
    const pet = this.game.pets?.of(sv);
    if (pet) add(this.game.pets.skillFx(pet));
    return fx;
  }

  // ---------------- v16：特質、個人任務與轉職 ----------------

  /** 倖存者的特質（舊存檔沒有時依編號固定抽出） */
  traitsOf(sv) {
    if (!sv || SurvivorSystem.disableTraits) return [];
    if (!Array.isArray(sv.traits)) sv.traits = rollTraits(sv.isLeader ? null : sv.rarity, traitRandom(sv.isLeader ? `t:leader:${sv.name}` : `t:${sv.id}`), !!sv.isLeader);
    return sv.traits.filter((k) => TRAITS[k]);
  }

  /** 已轉職的職業（沒有則 null） */
  advOf(sv) {
    const a = sv && ADVANCED[sv.adv];
    return a && a.cls === sv.classId ? a : null;
  }

  /** 顯示用的職業圖示與名稱（轉職後換成新職業） */
  /** v18.12：職業徽章圖示的 key（轉職後用轉職職業） */
  classBadgeKey(sv) {
    const a = this.advOf(sv);
    const cap = (x) => String(x).charAt(0).toUpperCase() + String(x).slice(1);
    return a ? `adv${cap(a.id)}` : `cls${cap(sv.classId)}`;
  }

  classIcon(sv) {
    return this.advOf(sv)?.icon || CLASSES[sv.classId]?.icon || '❔';
  }

  className(sv) {
    return this.advOf(sv)?.name || CLASSES[sv.classId]?.name || '';
  }

  /** 個人任務解鎖等級：精良以上（含指揮官）Lv30，其他 Lv40 */
  questLevel(sv) {
    return sv.isLeader || ['rare', 'epic', 'legendary'].includes(sv.rarity) ? QUEST_LEVEL.high : QUEST_LEVEL.low;
  }

  questUnlocked(sv) {
    return !!sv && sv.level >= this.questLevel(sv);
  }

  /** 任務步驟與進度 */
  /** 這位倖存者的任務步驟（v16.1：指揮官不能進地下城，「完成一次地下城」換成「打贏一次夜間 Boss 殭屍群」） */
  stepsOf(sv) {
    const q = CLASS_QUESTS[sv?.classId];
    if (!q) return [];
    return sv.isLeader ? q.steps.map((st) => (st.key === 'dungeons' ? LEADER_DG_STEP : st)) : q.steps;
  }

  questSteps(sv) {
    const q = CLASS_QUESTS[sv.classId];
    if (!q) return [];
    const pq = sv.pq || {};
    return this.stepsOf(sv).map((st) => {
      const have = Math.min(st.need, Math.floor(pq[st.key] || 0));
      return { ...st, have, done: have >= st.need };
    });
  }

  questDone(sv) {
    const steps = this.questSteps(sv);
    return steps.length > 0 && steps.every((st) => st.done);
  }

  /** 任務計數（解鎖後、轉職前才算）；三個步驟同時計算 */
  pqAdd(sv, key, n = 1) {
    if (!sv || !(n > 0) || sv.adv || !this.questUnlocked(sv)) return;
    if (!this.stepsOf(sv).some((st) => st.key === key)) return;
    sv.pq = sv.pq || {};
    sv.pq[key] = (sv.pq[key] || 0) + n;
    if (!sv.pqDone && this.questDone(sv)) {
      sv.pqDone = true;
      this.game.log(`🎖️ ${sv.name} 完成個人任務「${CLASS_QUESTS[sv.classId].name}」，可以轉職了！`, 'success');
      this.game.toast(`🎖️ ${sv.name} 完成個人任務，可以轉職了！`, 'success');
    }
  }

  /** 轉職（二選一，永久） */
  chooseAdv(id, advId) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (sv.adv) return { ok: false, reason: '已經轉職了' };
    if (!this.questDone(sv)) return { ok: false, reason: '還沒完成個人任務' };
    const a = CLASS_QUESTS[sv.classId].adv.find((x) => x.id === advId);
    if (!a) return { ok: false, reason: '沒有這個轉職' };
    sv.adv = a.id;
    this.game.log(`🎖️ ${sv.name} 轉職為「${a.icon} ${a.name}」`, 'success');
    this.game.bus?.emit?.('survivors:changed');
    return { ok: true, msg: `${sv.name} 轉職為「${a.name}」` };
  }

  /**
   * 計算最終戰鬥屬性：職業基礎 + 等級成長 + 裝備 + 技能 + 研究。
   */
  /**
   * 目前會使用的武器：遠程武器有彈藥時用遠程，否則改用近戰武器。
   * @returns {'ranged'|'melee'}
   */
  weaponMode(sv) {
    return sv.equipment?.weapon && this.canUseRanged(sv) ? 'ranged' : 'melee';
  }

  /**
   * 能力值。
   * @param {'auto'|'ranged'|'melee'} [mode] 使用哪一把武器（另一把不計入）；auto 依彈藥自動判斷
   */
  /** 能力素質 0～100（首領與沒有素質資料的一律 100） */
  qualityOf(sv, key) {
    if (sv.isLeader) return 100;
    const q = sv.quality?.[key];
    return Number.isFinite(q) ? Math.max(0, Math.min(100, q)) : 100;
  }

  /** 平均素質（六項） */
  avgQuality(sv) {
    return Math.round(QUALITY_KEYS.reduce((t, k) => t + this.qualityOf(sv, k), 0) / QUALITY_KEYS.length);
  }

  /** 每升一級的成長（含品級與素質） */
  growthPerLevel(sv, key) {
    const cls = CLASSES[sv.classId];
    return (cls.growth[key] || 0) * this.growthMul(sv) * qualityMul(key, this.qualityOf(sv, key));
  }

  stats(sv, mode = 'auto') {
    const use = mode === 'auto' ? this.weaponMode(sv) : mode;
    const cls = CLASSES[sv.classId];
    // 品級越高，每級提升的能力越多
    const lv = (sv.level - 1) * this.growthMul(sv);
    const bm = this.rarityDef(sv).base; // 品級越高，基礎能力越好
    // 能力素質：基礎與每級成長都依素質放大或縮小（首領一律 100%）
    const qm = (k) => qualityMul(k, this.qualityOf(sv, k));
    const s = {
      hp: (cls.base.hp * bm + cls.growth.hp * lv) * qm('hp'),
      atk: (cls.base.atk * bm + cls.growth.atk * lv) * qm('atk'),
      def: (cls.base.def * bm + cls.growth.def * lv) * qm('def'),
      crit: cls.base.crit * qm('crit'),
      critDmg: cls.base.critDmg,
      dodge: cls.base.dodge * qm('dodge'),
      atkSpeed: cls.base.atkSpeed * qm('atkSpeed'),
      lootBonus: 0,
      lifeSteal: 0,
      exploreSpeed: 0,
    };
    let atkPct = 0;
    let hpPct = 0;
    let defPct = 0;
    SLOT_KEYS.forEach((slot) => {
      // 一次只用一把武器：遠程（有彈藥）或近戰
      if ((slot === 'weapon' && use !== 'ranged') || (slot === 'melee' && use !== 'melee')) return;
      const item = this.game.equipment.getItem(sv.equipment[slot]);
      if (!item) return;
      const st = this.game.equipment.itemStats(item);
      Object.entries(st).forEach(([k, v]) => {
        if (k === 'atkPct') atkPct += v;
        else if (k === 'hpPct') hpPct += v;
        else if (k === 'defPct') defPct += v;
        else s[k] = (s[k] || 0) + v;
      });
    });
    // v18.6：寵物能力
    const pet = this.game.pets?.of(sv);
    if (pet) {
      Object.entries(this.game.pets.stats(pet)).forEach(([k, v]) => {
        if (k === 'atkPct') atkPct += v;
        else if (k === 'hpPct') hpPct += v;
        else if (k === 'defPct') defPct += v;
        else s[k] = (s[k] || 0) + v;
      });
    }
    const fx = this.skillEffects(sv);
    defPct += fx.defPct || 0;
    atkPct += fx.atkPct || 0;
    hpPct += fx.hpPct || 0;
    s.crit += fx.critAdd || 0;
    s.dodge += fx.dodgeAdd || 0;
    s.lifeSteal += fx.lifeStealAdd || 0;
    const rb = this.game.research.bonuses();
    const weapon = this.game.equipment.getItem(sv.equipment[use === 'ranged' ? 'weapon' : 'melee']);
    // 遠程武器的專長（併入技能效果，戰鬥、戰力、集結與協防共用）
    Object.entries((use === 'ranged' && WEAPON_TRAITS[weapon?.type]?.fx) || {}).forEach(([k, v]) => {
      if (k === 'dodgeAdd') s.dodge += v;
      else fx[k] = v;
    });
    atkPct += (rb.atkPct || 0) + (weapon ? rb[`catAtk_${weapon.cat}`] || 0 : 0);
    hpPct += rb.hpPct || 0;
    defPct += rb.defPct || 0;
    s.crit += rb.critAdd || 0;
    s.critDmg += rb.critDmgAdd || 0;
    s.dodge += rb.dodgeAdd || 0;
    s.atkSpeed += rb.atkSpeedAdd || 0;
    s.lifeSteal += rb.lifeStealAdd || 0;

    // 副本裝備套裝：該職業主要能力（3／6／9 件）
    const set = this.game.dungeon?.setBonus(sv);
    if (set?.pct) {
      if (set.stat === 'atk') atkPct += set.pct;
      else if (set.stat === 'hp') hpPct += set.pct;
      else defPct += set.pct;
    }
    // v19.7：基因改造：生命、攻擊、防禦、暴擊、閃避、攻速每星 +2%
    const gm = this.geneMul(sv);
    s.atk = Math.round(s.atk * (1 + atkPct) * gm);
    s.hp = Math.round(s.hp * (1 + hpPct) * gm);
    s.def = Math.round(s.def * (1 + defPct) * gm);
    s.crit *= gm;
    s.dodge *= gm;
    s.atkSpeed *= gm;
    s.crit = clamp(s.crit, 0, 0.75);
    s.dodge = clamp(s.dodge, 0, 0.6);
    s.atkSpeed = clamp(+s.atkSpeed.toFixed(2), 0.3, 3);
    s.critDmg = +s.critDmg.toFixed(2);
    s.skills = fx;
    // v15.13 戰力：√（輸出 × 耐打），含職業戰鬥技能（橫掃、怒火、急救）
    s.power = unitPower({ ...s, maxHp: s.hp });
    s.weaponMode = use;
    return s;
  }

  // ---------------- v19.7：基因改造 ----------------

  /** 解鎖技能用的等級（基因改造後保留已學會的技能） */
  skillLevel(sv) {
    return Math.max(sv.level || 1, sv.geneSkillLv || 0);
  }

  /** 改造次數 */
  geneStars(sv) {
    return Math.max(0, Math.min(GENE.maxStars, Math.floor(sv?.gene || 0)));
  }

  /** 能力倍率 */
  geneMul(sv) {
    return 1 + GENE.statPct * this.geneStars(sv);
  }

  /** 改造中 */
  geneBusy(sv) {
    return !!sv?.geneJob;
  }

  canGene(sv, now = Date.now()) {
    const g = this.game;
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    const n = this.geneStars(sv);
    if (n >= GENE.maxStars) return { ok: false, reason: `已改造 ${GENE.maxStars}/${GENE.maxStars} 次` };
    if (sv.geneJob) return { ok: false, reason: '基因改造中' };
    if (sv.level < MAX_SURVIVOR_LEVEL) return { ok: false, reason: `要到 Lv${MAX_SURVIVOR_LEVEL} 才能改造` };
    if (sv.status !== 'idle' || !this.atShelter(sv)) return { ok: false, reason: '要在避難所待命才能改造' };
    if (sv.severe) return { ok: false, reason: '重傷中不能改造' };
    if (g.dungeon?.isLocked(sv, now)) return { ok: false, reason: '地下感染區進行中，結算後才能改造' };
    const c = GENE.cost;
    if ((g.state.player.coins || 0) < c.coins) return { ok: false, reason: `金錢不足（需要 💰${c.coins.toLocaleString()}）` };
    if ((g.zpen?.item('tissue') || 0) < c.tissue) return { ok: false, reason: `變異組織不足（需要 🧠${c.tissue}）` };
    if ((g.zpen?.item('serum') || 0) < c.serum) return { ok: false, reason: `突變血清不足（需要 💉${c.serum}）` };
    return { ok: true, to: n + 1, hours: geneHours(n + 1) };
  }

  /** 開始改造（今天報名了地下感染區且還能取消時，自動取消報名） */
  async startGene(id, now = Date.now()) {
    const g = this.game;
    const sv = this.get(id);
    const ck = this.canGene(sv, now);
    if (!ck.ok) return ck;
    const dg = g.dungeon?.pendingDungeon(sv.id, now);
    if (dg) {
      const r = await g.dungeon.cancel(dg, now);
      if (!r.ok) return { ok: false, reason: `無法取消地下感染區報名：${r.reason}` };
    }
    const ck2 = this.canGene(sv, now);
    if (!ck2.ok) return ck2;
    const c = GENE.cost;
    g.state.player.coins -= c.coins;
    g.zpen.st.items.tissue -= c.tissue;
    g.zpen.st.items.serum -= c.serum;
    sv.job = 'idle';
    sv.geneJob = { to: ck.to, at: now, endAt: now + ck.hours * 3600000 };
    g.log(`🧬 ${sv.name} 開始基因改造（${ck.to - 1}/${GENE.maxStars} → ${ck.to}/${GENE.maxStars}，${ck.hours} 小時）${dg ? '，已取消地下感染區報名' : ''}`, 'info');
    g.changed?.();
    return { ok: true, msg: `${sv.name} 開始基因改造（${ck.hours} 小時）` };
  }

  /** 改造完成：回到 Lv1、經驗歸零，技能保留 */
  updateGene(now = Date.now(), silent = false) {
    this.list.forEach((sv) => {
      const j = sv.geneJob;
      if (!j || now < j.endAt) return;
      const hpPct = this.hpOf(sv) / Math.max(1, this.maxHp(sv));
      sv.geneSkillLv = Math.max(sv.geneSkillLv || 0, sv.level);
      sv.gene = Math.min(GENE.maxStars, j.to);
      sv.level = 1;
      sv.xp = 0;
      delete sv.geneJob;
      this.setHp(sv, this.maxHp(sv) * Math.min(1, hpPct));
      this.game.log(`🧬 ${sv.name} 基因改造完成（${sv.gene}/${GENE.maxStars}）：回到 Lv1，全能力 +${Math.round(GENE.statPct * sv.gene * 100)}%`, 'success');
      if (!silent) this.game.toast?.(`🧬 ${sv.name} 基因改造完成（${sv.gene}/${GENE.maxStars}）`, 'success');
    });
  }

  isAvailable(sv) {
    if (sv.geneJob) return false; // v19.7：基因改造中
    const at = this.game.shelter.garrisonOf(sv.id);
    // 駐守前哨站的人不能派出；主要避難所的瞭望塔人員出門時就離開瞭望塔
    // 副本：17:50 鎖定後到結算前不能外出
    if (this.game.dungeon?.isLocked(sv)) return false;
    return sv.status === 'idle' && !sv.severe && !(at && !this.game.shelter.isPrimary(at.base));
  }

  // ---------------- 生命值 / 重傷 / 飢餓 ----------------

  maxHp(sv) {
    return this.stats(sv).hp;
  }

  /** 目前生命（null 代表滿血） */
  hpOf(sv) {
    const max = this.maxHp(sv);
    return sv.hp == null ? max : clamp(sv.hp, 0, max);
  }

  setHp(sv, value) {
    const max = this.maxHp(sv);
    // 保留到小數 4 位：每秒的自然回復量很小（例如 0.007），四捨五入到 0.1 會讓生命永遠不增加
    sv.hp = value >= max ? null : Math.max(0, Math.round(value * 10000) / 10000);
  }

  isStarving() {
    return !!this.game.state.starving;
  }

  /**
   * 重傷（生命歸零）：無法行動，並扣除經驗（可能降級）。
   * @param {string} reason 顯示原因
   */
  /**
   * v15.11：戰鬥中倒下：研究「重傷護理」有機率只受輕傷（以 30% 生命撐住），否則重傷。
   * @returns {boolean} 是否重傷
   */
  battleDown(sv, reason = '', at = Date.now(), xpPct = VITALS.xpPenaltyPct) {
    if (!sv.severe && chance(Math.min(0.9, this.game.research.bonus('severeAvoid')))) {
      this.setHp(sv, Math.max(1, this.maxHp(sv) * 0.3));
      this.game.log(`🩹 ${sv.name} ${reason}倒下，經過搶救只受輕傷`, 'info');
      return false;
    }
    this.becomeSevere(sv, reason, at, xpPct);
    return true;
  }

  becomeSevere(sv, reason = '', at = Date.now(), xpPct = VITALS.xpPenaltyPct) {
    sv.hp = 0;
    if (sv.severe) return;
    sv.severe = true;
    const lost = this.penalizeXp(sv, xpPct);
    this.game.log(`🩸 ${sv.name} ${reason}重傷倒地，經驗 -${lost.xp}${lost.levelDown ? `，降為 Lv${sv.level}` : ''}`, 'danger');
    if (this.isStarving()) sv.zeroSince = sv.zeroSince || at;
  }

  /**
   * 重傷懲罰：扣除「目前等級升級所需經驗」的 10%；經驗不足時降一級並從上一級扣除。
   * @returns {{xp:number, levelDown:boolean}}
   */
  penalizeXp(sv, pct = VITALS.xpPenaltyPct) {
    // v15.11：研究「重傷護理」：重傷扣的經驗減少
    const loss = Math.max(1, Math.round(xpToNext(sv.level) * pct * (1 - Math.min(0.9, this.game.research.bonus('downXpReduce')))));
    if (sv.xp >= loss) {
      sv.xp -= loss;
      return { xp: loss, levelDown: false };
    }
    if (sv.level <= 1) {
      const xp = sv.xp;
      sv.xp = 0;
      return { xp, levelDown: false };
    }
    sv.level -= 1;
    sv.xp = Math.max(0, xpToNext(sv.level) + sv.xp - loss);
    return { xp: loss, levelDown: true };
  }

  /** 醫生的照護速度（每分鐘最大生命比例）：比醫療站慢，醫生等級越高越快 */
  medicRate(medic) {
    return medic ? VITALS.medicCarePctPerMin * (1 + (medic.level - 1) * 0.03) : 0;
  }

  /** 身邊能照顧這位倖存者的醫生（不含自己、不能是重傷者）：在據點時找據點內的醫生，外出時找同一支隊伍的醫生 */
  caringMedic(sv) {
    const out = sv.status === 'exploring';
    const team = out ? this.game.state.expeditions.find((e) => e.memberIds.includes(sv.id))?.memberIds || [] : null;
    return this.list.filter((m) => m.id !== sv.id && m.classId === 'medic' && !m.severe
      && (out ? team.includes(m.id) : m.status !== 'exploring'))
      .sort((a, b) => b.level - a.level)[0] || null;
  }

  /** 這位倖存者目前的回復速度：據點內＝醫療站＋醫生照護；外出＝隊伍中醫生的照護 */
  healRate(sv) {
    const medic = this.medicRate(this.caringMedic(sv));
    if (sv.status === 'exploring') return medic;
    return this.clinicRate() + medic;
  }

  /** v19.16.1：補算一段在避難所休息的回復（離線回來才結算地下城時，補上結束後到現在的時間） */
  restHeal(sv, ms) {
    if (!sv || !(ms > 0) || this.isStarving()) return;
    const max = this.maxHp(sv);
    const base = this.healRate(sv);
    const rate = sv.severe ? base * VITALS.severeClinicMul * (1 + this.game.research.bonus('severeRegenPct')) : base;
    const hp = Math.min(max, this.hpOf(sv) + max * rate * this.regenMul() * (ms / 60000));
    if (sv.severe && hp >= max * VITALS.severeRecoverRatio) {
      sv.severe = false;
      this.game.log(`💚 ${sv.name} 已脫離重傷`, 'info');
    }
    this.setHp(sv, hp);
  }

  /** 醫療站的休息回復速度（每分鐘最大生命比例） */
  clinicRate() {
    return clinicRegen(this.game.shelter.maxLevel('clinic'));
  }

  /** 醫療站工作的醫生提高全員回復速度 */
  regenMul() {
    const medics = this.list.filter((s) => s.classId === 'medic' && s.job === 'clinic' && s.status === 'idle' && !s.severe).length;
    // 宿舍住滿後的居住品質也讓休息回復加快
    return 1 + Math.min(1, medics * VITALS.medicRegenBonus) + this.game.research.bonus('regenPct')
      + dormRegenBonus(this.game.shelter.maxLevel('dormitory'));
  }

  /**
   * 推進生命狀態。
   * @param {number} dtMs 經過時間
   * @param {number} starvingMs 其中處於飢餓狀態的時間（資源系統計算，飢餓發生在區間末段）
   */
  updateVitals(now, dtMs, starvingMs = 0) {
    const fedMin = Math.max(0, dtMs - starvingMs) / 60000;
    const starveMin = Math.min(dtMs, starvingMs) / 60000;
    const regenMul = this.regenMul();
    [...this.list].forEach((sv) => {
      const max = this.maxHp(sv);
      let hp = this.hpOf(sv);
      // 有食物的時段：在據點有醫療站、或身邊有醫生（據點內或同一支隊伍）時才會回復
      if (fedMin > 0) {
        const base = this.healRate(sv);
        const rate = sv.severe ? base * VITALS.severeClinicMul * (1 + this.game.research.bonus('severeRegenPct')) : base;
        hp = Math.min(max, hp + max * rate * regenMul * fedMin);
        sv.zeroSince = 0;
        if (sv.severe && hp >= max * VITALS.severeRecoverRatio) {
          sv.severe = false;
          this.game.log(`💚 ${sv.name} 已脫離重傷`, 'info');
        }
      }
      // 飢餓的時段：持續扣血，直到重傷
      if (starveMin > 0) {
        const drain = max * VITALS.starveDrainPctPerMin * Math.max(0.3, 1 - this.game.research.bonus('starveResist'));
        const minToZero = hp / drain;
        hp = Math.max(0, hp - drain * starveMin);
        if (hp <= 0) {
          const zeroAt = now - (starveMin - minToZero) * 60000;
          if (!sv.severe) this.becomeSevere(sv, '因飢餓', zeroAt);
          sv.zeroSince = sv.zeroSince || zeroAt;
        }
      }
      this.setHp(sv, hp);
      // 飢餓且生命為 0 持續遊戲內 3 天 → 永久死亡（領袖不會死亡）
      if (!sv.isLeader && sv.severe && hp <= 0 && sv.zeroSince && this.isStarving()
        && now - sv.zeroSince >= VITALS.deathGameDays * DAY_REAL_MS) {
        this.kill(sv, '因長期飢餓');
      }
    });
  }

  /** 距離永久死亡的剩餘時間（毫秒）；不在死亡倒數中則為 null */
  deathCountdown(sv, now = Date.now()) {
    if (sv.isLeader || !sv.severe || !sv.zeroSince || !this.isStarving()) return null;
    return Math.max(0, sv.zeroSince + VITALS.deathGameDays * DAY_REAL_MS - now);
  }

  kill(sv, reason = '') {
    this.removeSurvivor(sv.id);
    this.game.state.stats.deaths = (this.game.state.stats.deaths || 0) + 1;
    this.game.log(`⚰️ ${sv.name} ${reason}永久死亡`, 'danger');
    this.game.toast(`⚰️ ${sv.name} ${reason}永久死亡…`, 'danger');
  }

  /** 移出名單（驅逐或死亡）：卸下裝備（留在背包）、撤回駐守 */
  removeSurvivor(id) {
    const sv = this.get(id);
    if (!sv) return;
    SLOT_KEYS.forEach((slot) => { sv.equipment[slot] = null; });
    this.game.pets?.ownerGone(id);
    // v10.14.1：彈藥欄、藥品欄的彈藥與藥品歸還倉庫；倉庫放不下時放進在避難所的其他倖存者背包（還放不下才超出倉庫上限存入）
    const lo = this.loadout(sv);
    ['ammo', 'med'].forEach((kind) => {
      const slot = lo[kind];
      if (!slot?.qty) return;
      let left = slot.qty;
      const sup = this.game.state.supplies = this.game.state.supplies || {};
      const n = Math.min(left, Math.max(0, Math.floor(this.storeRoom(slot.key))));
      sup[slot.key] = (sup[slot.key] || 0) + n;
      left -= n;
      this.list.filter((o) => o.id !== id && this.atShelter(o)).forEach((o) => {
        if (left <= 0) return;
        const room = Math.floor(Math.max(0, this.bagCap(o) - this.bagLoad(o)) / unitWeight(slot.key));
        const m = Math.min(left, room);
        if (m <= 0) return;
        o.bag = o.bag || {};
        o.bag[slot.key] = (o.bag[slot.key] || 0) + m;
        left -= m;
      });
      if (left > 0) sup[slot.key] = (sup[slot.key] || 0) + left;
      lo[kind] = null;
    });
    // 攜帶的物資與物品留在倉庫
    Object.entries(sv.bag || {}).forEach(([k, v]) => {
      const pool = isSupply(k) ? this.game.state.supplies : this.game.state.resources;
      pool[k] = (pool[k] || 0) + v;
    });
    this.game.equipment.items.forEach((it) => { if (it.loc === id) it.loc = 'store'; });
    this.game.state.bases.forEach((b) => b.defenses.forEach((d) => {
      if (d.garrisonId === id) d.garrisonId = null;
    }));
    this.game.state.survivors = this.list.filter((s) => s.id !== id);
  }

  /** 目前在瞭望塔上（主要避難所依警戒／防禦工作判斷；前哨站設定了就算） */
  isGarrisoned(id) {
    return this.game.shelter.onTower(id);
  }

  /** 累計經驗（含已升級的部分）：用來計算一趟外出前後實際拿到（或因重傷扣掉）的經驗 */
  totalXp(sv) {
    let t = Math.max(0, sv?.xp || 0);
    for (let l = 1; l < (sv?.level || 1); l += 1) t += xpToNext(l);
    return t;
  }

  gainXp(sv, amount) {
    if (sv.level >= MAX_SURVIVOR_LEVEL) return;
    sv.xp += Math.round(amount * (1 + this.game.research.bonus('xpPct')));
    this.game.pets?.gainXp(sv, amount * (1 + this.game.research.bonus('xpPct')));
    while (sv.level < MAX_SURVIVOR_LEVEL && sv.xp >= xpToNext(sv.level)) {
      sv.xp -= xpToNext(sv.level);
      sv.level += 1;
      this.game.log(`⬆️ ${sv.name} 升到 Lv${sv.level}`, 'success');
      const newSkill = sv.level > (sv.geneSkillLv || 0) && CLASSES[sv.classId].skills.find((sk) => sk.unlock === sv.level);
      if (newSkill) this.game.toast(`${sv.name} 習得技能「${newSkill.name}」`, 'success');
    }
  }

  /** 受到傷害（探索陷阱等）；歸零則重傷 */
  damage(sv, amount, reason = '', at = Date.now()) {
    const hp = this.hpOf(sv) - amount;
    if (hp <= 0) this.becomeSevere(sv, reason, at);
    else this.setHp(sv, hp);
  }

  /** 可用的藥品（倉庫 + 該隊員背包），依回復量由低到高 */
  medicines(sv = null) {
    const st = this.game.state;
    return suppliesOf('med').map((k) => ({
      key: k, ...SUPPLIES[k], store: st.supplies?.[k] || 0, bag: sv?.bag?.[k] || 0,
    })).filter((m) => m.store + m.bag > 0);
  }

  /** 藥品回復量（研究「醫療」加成） */
  healAmount(sv, key) {
    return this.maxHp(sv) * Math.min(1, (SUPPLIES[key]?.heal || 0) * (1 + this.game.research.bonus('healPct')));
  }

  /**
   * 使用藥品治療：依藥品回復不同比例的生命（大型醫藥箱 100%）；飢餓時也可以治療（生命會持續流失）。
   * 先用隊員自己背包裡的，再用倉庫的（倉庫需在避難所）。研究「藥品節約」有機率不消耗。
   * @param {string} [key] 藥品；未指定時用最小但足以補滿（或回復量最高）的藥品
   */
  heal(id, key = null) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    // 飢餓時一樣可以治療（生命會持續流失，扣到 0 一樣會重傷）
    const max = this.maxHp(sv);
    const lost = max - this.hpOf(sv);
    if (lost <= 0) return { ok: false, reason: '生命已滿' };
    const meds = this.medicines(sv).filter((m) => m.bag > 0 || this.atShelter(sv));
    if (!meds.length) return { ok: false, reason: '沒有藥品（探索可找到紗布、繃帶、醫藥箱等）' };
    const med = key ? meds.find((m) => m.key === key) : (meds.find((m) => this.healAmount(sv, m.key) >= lost) || meds[meds.length - 1]);
    if (!med) return { ok: false, reason: '沒有這種藥品' };
    const saved = chance(Math.min(0.5, this.game.research.bonus('healCostReduce')));
    if (!saved) {
      const pool = med.bag > 0 ? sv.bag : this.game.state.supplies;
      pool[med.key] -= 1;
      if (pool[med.key] <= 0) delete pool[med.key];
    }
    const hp = Math.min(max, this.hpOf(sv) + this.healAmount(sv, med.key));
    this.setHp(sv, hp);
    if (sv.severe && hp >= max * VITALS.severeRecoverRatio) sv.severe = false;
    sv.zeroSince = 0;
    this.game.state.stats.healed = (this.game.state.stats.healed || 0) + 1;
    return { ok: true, msg: `${sv.name} 使用${med.name}恢復了生命${saved ? '（藥品節約：沒有消耗）' : ''}${sv.severe ? '' : '，已可行動'}` };
  }

  /** 在家、生命沒滿，而且倉庫有不會溢出的藥品可用的倖存者（全員治療用） */
  healableAtHome() {
    const st = this.game.state;
    const keys = suppliesOf('med').filter((k) => SUPPLIES[k]?.heal > 0 && (st.supplies?.[k] || 0) > 0);
    return this.list.filter((sv) => {
      if (!this.atShelter(sv) || sv.status === 'exploring') return false;
      const lost = this.maxHp(sv) - this.hpOf(sv);
      return lost > 0.5 && keys.some((k) => this.healAmount(sv, k) <= lost + 0.5);
    });
  }

  /**
   * 全員治療：在家、生命沒滿的倖存者（重傷優先，其次生命比例低的），用倉庫的藥品從低階開始治療，
   * 只用補上去不會超過生命上限的藥品（不溢出）；缺口比最小的藥品還少時就停止。
   * @returns {{ok:boolean, msg?:string, reason?:string, healed?:number, used?:Record<string,number>}}
   */
  healAll() {
    const st = this.game.state;
    const list = this.healableAtHome()
      .sort((a, b) => (b.severe ? 1 : 0) - (a.severe ? 1 : 0) || this.hpOf(a) / this.maxHp(a) - this.hpOf(b) / this.maxHp(b));
    if (!list.length) return { ok: false, reason: '沒有需要治療的人，或倉庫沒有不會溢出的藥品' };
    // 低階到高階：依回復比例由小到大
    const keys = suppliesOf('med').filter((k) => SUPPLIES[k]?.heal > 0).sort((a, b) => SUPPLIES[a].heal - SUPPLIES[b].heal);
    if (!keys.some((k) => (st.supplies?.[k] || 0) > 0)) return { ok: false, reason: '倉庫沒有藥品' };
    const save = Math.min(0.5, this.game.research.bonus('healCostReduce'));
    const used = {};
    const recovered = [];
    let healed = 0;
    list.forEach((sv) => {
      const max = this.maxHp(sv);
      let touched = false;
      for (let guard = 0; guard < 200; guard += 1) {
        const lost = max - this.hpOf(sv);
        const key = keys.find((k) => (st.supplies?.[k] || 0) > 0 && this.healAmount(sv, k) <= lost + 0.5);
        if (!key) break;
        if (!chance(save)) {
          st.supplies[key] -= 1;
          if (st.supplies[key] <= 0) delete st.supplies[key];
          used[key] = (used[key] || 0) + 1;
        }
        this.setHp(sv, Math.min(max, this.hpOf(sv) + this.healAmount(sv, key)));
        touched = true;
      }
      if (!touched) return;
      healed += 1;
      sv.zeroSince = 0;
      if (sv.severe && this.hpOf(sv) >= max * VITALS.severeRecoverRatio) {
        sv.severe = false;
        recovered.push(sv.name);
      }
      this.game.state.stats.healed = (this.game.state.stats.healed || 0) + 1;
    });
    if (!healed) return { ok: false, reason: '沒有不會溢出的藥品可用（缺的生命比最小的藥品還少，或藥品不夠）' };
    const usedText = Object.entries(used).map(([k, n]) => `${SUPPLIES[k].icon}${SUPPLIES[k].name} ×${n}`).join('、') || '（藥品節約：沒有消耗）';
    return {
      ok: true, healed, used,
      msg: `💊 全員治療：${healed} 位倖存者恢復生命，用掉 ${usedText}${recovered.length ? `（${recovered.join('、')} 已可行動）` : ''}`,
    };
  }

  setJob(id, job) {
    // 警戒中指派工作：記住新的工作，解除警戒時恢復成這個工作
    if (this.game.shelter.alert && this.game.state.alert?.prev) {
      this.game.state.alert.prev[id] = job;
      if (job !== 'guard') return { ok: false, reason: '警戒中全員防禦駐守；這個工作會在解除警戒後生效' };
    }
    const sv = this.get(id);
    if (!sv || !JOBS[job]) return { ok: false, reason: '無效指令' };
    if (sv.status === 'exploring') return { ok: false, reason: '探索中' };
    if (sv.geneJob) return { ok: false, reason: '基因改造中' };
    sv.job = job;
    return { ok: true };
  }

  /** 目前已使用的名字：自己的倖存者、招募板、廣播招募、探索遇到的候選人（避免同名） */
  usedNames(extra = []) {
    const st = this.game.state;
    return new Set([
      ...this.list.map((s) => s.name), ...(st.recruitBoard?.list || []).map((c) => c.name),
      ...(st.recruitOffer || []).map((c) => c.name), ...(st.recruitPool || []).map((c) => c.name), ...extra,
    ]);
  }

  /** 隨機取一個沒人用過的名字；名單都用完時加上「二世、三世…」 */
  randomName(extra = []) {
    const used = this.usedNames(extra);
    const free = SURVIVOR_NAMES.filter((n) => !used.has(n));
    if (free.length) return pick(free);
    const base = pick(SURVIVOR_NAMES);
    for (let i = 2; ; i += 1) {
      const n = `${base}${'二三四五六七八九'[i - 2] || i}世`;
      if (!used.has(n)) return n;
    }
  }

  /** 同一批產生的候選人彼此也不同名 */
  makeCandidates(count, level) {
    const out = [];
    for (let i = 0; i < count; i += 1) out.push(this.makeCandidate(level, out.map((c) => c.name)));
    return out;
  }

  /** 讀檔時：自己的倖存者若有同名（舊版名單較少），後加入的改名（領袖不改名） */
  /** 探索遇到的倖存者：留下的最低品級（預設全部留下） */
  keepMin() {
    const k = this.game.state.recruitKeepMin;
    return KEEP_ORDER.includes(k) ? k : 'poor';
  }

  setKeepMin(k) {
    if (!KEEP_ORDER.includes(k)) return { ok: false, reason: '沒有這個品級' };
    this.game.state.recruitKeepMin = k;
    return { ok: true };
  }

  /** 這位候選人會不會留下（品級達到設定，含以上） */
  keeps(cand) {
    const r = KEEP_ORDER.indexOf(cand?.rarity);
    return r < 0 || r >= KEEP_ORDER.indexOf(this.keepMin());
  }

  /** 名字是否屬於新名單（v12 起；含名單用完時加上「二世」等的名字） */
  static isNewName(name) {
    const n = String(name || '');
    if (SURVIVOR_NAMES.includes(n)) return true;
    const m = /^(.+?)(?:[二三四五六七八九]|\d+)世$/.exec(n);
    return !!(m && SURVIVOR_NAMES.includes(m[1]));
  }

  /**
   * v13.1：舊名單（v12 以前）招募的倖存者換成新名單的名字（領袖保留玩家自己取的名字）。
   * 只改名字，能力不變；在事件紀錄留下對照。
   */
  renameLegacy() {
    const renamed = [];
    this.list.forEach((sv) => {
      if (sv.isLeader || sv.id === 'leader' || SurvivorSystem.isNewName(sv.name)) return;
      const old = sv.name;
      sv.name = this.randomName();
      renamed.push(`${old} → ${sv.name}`);
    });
    if (renamed.length) this.game.log(`📛 倖存者換成新名單的名字：${renamed.join('、')}`, 'info');
    return renamed;
  }

  dedupeNames() {
    const seen = new Set();
    const renamed = [];
    [...this.list].sort((a, b) => (b.isLeader ? 1 : 0) - (a.isLeader ? 1 : 0)).forEach((sv) => {
      if (!seen.has(sv.name)) { seen.add(sv.name); return; }
      const old = sv.name;
      sv.name = this.randomName([...seen]);
      seen.add(sv.name);
      renamed.push(`${old} → ${sv.name}`);
    });
    if (renamed.length) this.game.log(`📛 倖存者不再同名，以下倖存者改名：${renamed.join('、')}`, 'info');
    return renamed;
  }

  /** 各品級出現機率（%）：研究「招募技術」提升高品級機率 */
  rarityOdds() {
    return survivorRarityTable(this.game.research.level('r_tech'));
  }

  rollRarity() {
    return weightedPick(this.rarityOdds());
  }

  /** 生成候選倖存者（探索遭遇或招募所用），品級隨機；研究「老手」提高等級 */
  makeCandidate(level = 1, extra = []) {
    // v19.10.1：研究「老手」加的等級不超過滿級
    const lv = Math.min(MAX_SURVIVOR_LEVEL, Math.max(1, level + Math.floor(this.game.research.bonus('recruitLevelAdd'))));
    return createSurvivor(this.randomName(extra), pick(CLASS_KEYS), lv, this.rollRarity());
  }

  currentRecruitCost() {
    return scaleCost(recruitCost(this.list.length), Math.max(0.3, 1 - this.game.research.bonus('recruitCostReduce')));
  }

  /** 招募候選人的等級：目前隊伍平均等級附近 */
  /** v19.2：等待招募的傳說候選人（招募、附近的倖存者、廣播回應） */
  legendCandidates() {
    const st = this.game.state;
    return [...(st.recruitOffer || []), ...(st.recruitPool || []), ...(st.recruitBoard?.list || [])].filter((c) => c.rarity === 'legendary');
  }

  /** v19.2：有還沒看過的傳說候選人（進入招募頁看過後就不再發光） */
  legendUnseen() {
    const seen = this.game.state.settings?.legendSeen || [];
    return this.legendCandidates().some((c) => !seen.includes(c.id));
  }

  markLegendSeen() {
    const st = this.game.state;
    st.settings = st.settings || {};
    const ids = this.legendCandidates().map((c) => c.id);
    if (!ids.some((id) => !(st.settings.legendSeen || []).includes(id))) return;
    st.settings.legendSeen = [...new Set([...(st.settings.legendSeen || []), ...ids])].slice(-40);
  }

  /** v19.11：有了基因改造，所有待招募倖存者都從 Lv1 起步（研究「老手」在 makeCandidate 另外加等級） */
  candidateLevel() {
    return 1;
  }

  // ---------- 每小時固定出現的倖存者 ----------

  /** 招募任何倖存者都要支付的雇用費（研究「招募宣傳」可降低） */
  hireCost(sv) {
    return { coins: Math.max(1, Math.round(hireFee(sv) * Math.max(0.3, 1 - this.game.research.bonus('recruitCostReduce')))) };
  }

  boardSize() {
    return RECRUIT_BOARD_SIZE + Math.floor(this.game.research.bonus('boardSlots')) + dormBoardAdd(this.game.shelter.maxLevel('dormitory'));
  }

  /** 到整點更新名單 */
  /** 附近的倖存者（使用存檔種子） */
  updateBoard(now = Date.now()) {
    this.expireCandidates(now);
    return withSeed(this.game.state.rng, 'recruit', () => this.updateBoardNow(now));
  }

  updateBoardNow(now = Date.now()) {
    const st = this.game.state;
    const board = st.recruitBoard;
    if (now < (board.refreshAt || 0) && board.list.length) return;
    board.list = [];
    board.list = this.makeCandidates(this.boardSize(), this.candidateLevel());
    board.refreshAt = (Math.floor(now / RECRUIT_BOARD_MS) + 1) * RECRUIT_BOARD_MS;
    this.game.bus.emit('recruit:board');
  }

  hireFromBoard(id) {
    const board = this.game.state.recruitBoard;
    const sv = board.list.find((c) => c.id === id);
    if (!sv) return { ok: false, reason: '對方已離開' };
    if (this.isFull()) return { ok: false, reason: this.fullReason() };
    if (!payCost(this.game.state, this.hireCost(sv))) return { ok: false, reason: '金錢不足' };
    board.list = board.list.filter((c) => c.id !== id);
    this.addSurvivor(sv);
    return { ok: true, msg: `${sv.name}（${RARITIES[sv.rarity].name}・${CLASSES[sv.classId].name}）加入了避難所` };
  }

  isFull() {
    return this.list.length >= this.housing();
  }

  /**
   * 廣播招募：支付費用後出現 3 位候選人，可選擇其中一位或放棄（放棄不退費）。
   * @returns {{ok:boolean, offer?:object[], reason?:string}}
   */
  /** 廣播招募（使用存檔種子） */
  recruitRoll() {
    return withSeed(this.game.state.rng, 'recruit', () => this.recruitRollNow());
  }

  recruitRollNow(now = Date.now()) {
    this.expireCandidates(now);
    if (this.game.state.recruitOffer?.length) return { ok: true, offer: this.game.state.recruitOffer };
    // 人數已滿也可以廣播：候選人會停留 1 小時，期間擴充宿舍或空出位置後再雇用
    if (!canAfford(this.game.state, this.currentRecruitCost())) return { ok: false, reason: '資源不足' };
    payCost(this.game.state, this.currentRecruitCost());
    this.game.state.recruitOffer = this.makeCandidates(RECRUIT_CHOICES, this.candidateLevel());
    this.game.state.recruitOfferUntil = now + RECRUIT_STAY_MS;
    return { ok: true, offer: this.game.state.recruitOffer };
  }

  /** 候選人停留時間到期就離開（廣播招募的三人、探索遇到的倖存者） */
  expireCandidates(now = Date.now()) {
    const st = this.game.state;
    if (st.recruitOffer?.length) {
      st.recruitOfferUntil = st.recruitOfferUntil || now + RECRUIT_STAY_MS;
      if (now >= st.recruitOfferUntil) {
        st.recruitOffer = null;
        st.recruitOfferUntil = 0;
        this.game.log('📻 廣播招募的候選人等不到回覆，已經離開了', 'info');
      }
    }
    const pool = st.recruitPool || [];
    pool.forEach((c) => { c.leaveAt = c.leaveAt || now + RECRUIT_STAY_MS; });
    const left = pool.filter((c) => now >= c.leaveAt);
    if (left.length) {
      st.recruitPool = pool.filter((c) => now < c.leaveAt);
      this.game.log(`🚶 ${left.map((c) => c.name).join('、')} 等不到回覆，已經離開了`, 'info');
    }
  }

  pickRecruit(id) {
    const offer = this.game.state.recruitOffer || [];
    const sv = offer.find((c) => c.id === id);
    if (!sv) return { ok: false, reason: '候選人已離開' };
    if (this.isFull()) return { ok: false, reason: `${this.fullReason()}（候選人會停留到時間結束）` };
    if (!payCost(this.game.state, this.hireCost(sv))) return { ok: false, reason: '金錢不足，無法支付雇用費' };
    this.game.state.recruitOffer = null;
    this.game.state.recruitOfferUntil = 0;
    this.addSurvivor(sv);
    return { ok: true, msg: `${sv.name}（${RARITIES[sv.rarity].name}・${CLASSES[sv.classId].name}）加入了避難所` };
  }

  /** 放棄此次招募（費用不退還） */
  abandonRecruit() {
    this.game.state.recruitOffer = null;
    this.game.state.recruitOfferUntil = 0;
    return { ok: true, msg: '已放棄此次招募' };
  }

  // ---------- v19.10：連續招募 ----------

  /** 連續招募設定 { min: 目標品級（含以上）, n: 最多次數 } */
  autoRecruitPref() {
    const p = this.game.state.recruitAuto || {};
    const min = AUTO_RECRUIT_ORDER.includes(p.min) ? p.min : 'epic';
    const n = Math.max(1, Math.min(AUTO_RECRUIT_MAX, Math.floor(Number(p.n)) || 10));
    return { min, n };
  }

  setAutoRecruitPref({ min, n } = {}) {
    const cur = this.autoRecruitPref();
    this.game.state.recruitAuto = {
      min: AUTO_RECRUIT_ORDER.includes(min) ? min : cur.min,
      n: n == null ? cur.n : Math.max(1, Math.min(AUTO_RECRUIT_MAX, Math.floor(Number(n)) || 1)),
    };
    return { ok: true };
  }

  /** 連續招募最多花費（所選次數 × 每次招募費） */
  autoRecruitCost(n = this.autoRecruitPref().n) {
    const c = this.currentRecruitCost();
    return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v * n]));
  }

  /** 連續廣播招募：直到候選人出現目標品級（含以上）或到達次數；沒出現的直接放棄（不退費），材料不足時停止 */
  recruitAuto() {
    const st = this.game.state;
    const { min, n } = this.autoRecruitPref();
    this.expireCandidates();
    if (st.recruitOffer?.length) return { ok: false, reason: '目前已有候選人，先雇用或放棄後再連續招募' };
    const rank = (r) => KEEP_ORDER.indexOf(r);
    const spent = {};
    let tries = 0;
    let best = null;
    let hit = false;
    while (tries < n) {
      const cost = this.currentRecruitCost();
      if (!canAfford(st, cost)) break;
      const r = this.recruitRoll();
      if (!r.ok) break;
      tries += 1;
      Object.entries(cost).forEach(([k, v]) => { spent[k] = (spent[k] || 0) + v; });
      const top = r.offer.reduce((a, c) => (rank(c.rarity) > rank(a) ? c.rarity : a), 'poor');
      if (rank(top) >= rank(min)) { hit = true; best = top; break; }
      if (!best || rank(top) > rank(best)) best = top;
      if (tries < n) this.abandonRecruit();
    }
    if (!tries) return { ok: false, reason: '資源不足' };
    const name = (r) => RARITIES[r]?.name || r;
    const msg = hit
      ? `📻 連續招募 ${tries} 次，第 ${tries} 次出現${name(best)}`
      : `📻 連續招募 ${tries} 次，沒有出現${name(min)}以上${tries < n ? '（資源不足，提前停止）' : ''}；最後一次的候選人保留`;
    return { ok: true, msg, tries, hit, best, spent, min };
  }

  addSurvivor(sv) {
    // v11.2：新加入的倖存者預設不攜帶藥品（需要時在裝備的藥品欄選擇）
    if (!sv.supply || !('med' in sv.supply)) sv.supply = { ammo: null, med: MED_NONE };
    // 不同名：已經有同名的倖存者時改一個名字
    if (this.list.some((s) => s.name === sv.name)) sv.name = this.randomName([sv.name]);
    this.list.push(sv);
    this.game.state.stats.recruits += 1;
    this.game.log(`🤝 ${sv.name}（${RARITIES[sv.rarity]?.name || ''}${CLASSES[sv.classId].name} Lv${sv.level}）加入`, 'success');
  }

  /** 接受探索中遇到的倖存者 */
  acceptCandidate(id) {
    const pool = this.game.state.recruitPool;
    const cand = pool.find((c) => c.id === id);
    if (!cand) return { ok: false, reason: '對方已離開' };
    if (this.isFull()) return { ok: false, reason: `${this.fullReason()}（對方會停留到時間結束）` };
    this.game.state.recruitPool = pool.filter((c) => c.id !== id);
    this.addSurvivor(cand);
    return { ok: true, msg: `${cand.name} 加入了你的隊伍` };
  }

  rejectCandidate(id) {
    this.game.state.recruitPool = this.game.state.recruitPool.filter((c) => c.id !== id);
    return { ok: true };
  }

  // ---------------- 個人背包（攜帶的資源） ----------------

  /** 背包內容（資源） */
  bagOf(sv) {
    if (!sv.bag) sv.bag = {};
    // 不足 1 個的零頭（例如資源的小數）視為沒有：不佔格子、不顯示 ×0
    Object.keys(sv.bag).forEach((k) => { if (!(sv.bag[k] >= 1)) delete sv.bag[k]; });
    return sv.bag;
  }

  /** 目前負重（攜帶資源總量） */
  bagLoad(sv) {
    return Object.entries(this.bagOf(sv)).reduce((s, [k, v]) => s + v * unitWeight(k), 0) + this.game.equipment.bagItemWeight(sv) + this.loadoutWeight(sv);
  }

  /** 倉庫：基本資源在消耗品倉庫，材料物品在物品倉庫 */
  storePool(key) {
    const st = this.game.state;
    if (isSupply(key)) {
      st.supplies = st.supplies || {};
      return st.supplies;
    }
    return st.resources;
  }

  /** 倉庫還能放多少 */
  storeRoom(key) {
    if (isSupply(key)) return this.game.equipment.supplyRoom(key);
    return Math.max(0, this.game.resources.storageCap() - this.game.state.resources[key]);
  }

  /** 負重上限：徒步運載量 + 背包容量 */
  bagCap(sv) {
    return this.game.vehicles.memberCarry(sv);
  }

  /** 在避難所裡才能存取倉庫 */
  atShelter(sv) {
    return !!sv && sv.status === 'idle' && this.game.shelter.hasShelter();
  }

  /** 所有隊員攜帶的某種資源總量 */
  carried(key) {
    return this.list.reduce((s, sv) => s + (sv.bag?.[key] || 0), 0);
  }

  /** 從背包存入倉庫（受倉庫上限限制） */
  deposit(id, key, amount) {
    const sv = this.get(id);
    if (!this.atShelter(sv)) return { ok: false, reason: '不在避難所，無法存取倉庫' };
    const bag = this.bagOf(sv);
    const res = this.storePool(key);
    const room = this.storeRoom(key);
    const n = Math.floor(Math.min(amount, bag[key] || 0, room));
    if (n <= 0) return { ok: false, reason: room <= 0 ? '倉庫已滿' : '背包裡沒有這項物資' };
    bag[key] -= n;
    if (bag[key] <= 0) delete bag[key];
    res[key] = (res[key] || 0) + n;
    return { ok: true, n };
  }

  /** 這種消耗品還能放多少（只看格子：每格堆疊 9999） */
  stackRoom(sv, key) {
    const eq = this.game.equipment;
    const cur = this.bagOf(sv)[key] || 0;
    const otherSlots = eq.bagSlotsUsed(sv) - Math.ceil(cur / STACK_MAX);
    return Math.max(0, (eq.bagSlotCap(sv) - otherSlots) * STACK_MAX - cur);
  }

  /** 從倉庫取出放進背包（受負重上限限制） */
  withdraw(id, key, amount) {
    const sv = this.get(id);
    if (!this.atShelter(sv)) return { ok: false, reason: '不在避難所，無法存取倉庫' };
    const bag = this.bagOf(sv);
    const res = this.storePool(key);
    // 同種類消耗品堆疊（每格最多 9999），需要新格子時要有空格
    const slotRoom = this.stackRoom(sv, key);
    if (slotRoom <= 0) return { ok: false, reason: '背包格子已滿' };
    const room = Math.floor(Math.max(0, this.bagCap(sv) - this.bagLoad(sv)) / unitWeight(key));
    const n = Math.floor(Math.min(amount, res[key] || 0, room, slotRoom));
    if (n <= 0) return { ok: false, reason: room <= 0 ? '負重已滿' : '倉庫沒有這項物資' };
    res[key] -= n;
    if (isSupply(key) && res[key] <= 0) delete res[key];
    bag[key] = (bag[key] || 0) + n;
    return { ok: true, n };
  }

  /** 丟棄背包裡的消耗品（指定數量，Infinity 為全部）；在外面也可以丟 */
  discardBag(id, key, amount) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    const bag = this.bagOf(sv);
    const have = Math.floor(bag[key] || 0);
    const n = Math.min(have, Math.max(0, Math.floor(amount === Infinity ? have : Number(amount) || 0)));
    if (n <= 0) return { ok: false, reason: have ? '請輸入要丟棄的數量' : '背包裡沒有這項物品' };
    bag[key] -= n;
    if (bag[key] <= 0) delete bag[key];
    const name = SUPPLIES[key]?.name || RESOURCES[key]?.name || key;
    this.game.log(`🗑️ ${sv.name} 丟棄了 ${name}×${n}`, 'info');
    return { ok: true, msg: `丟棄 ${name}×${n}` };
  }

  // ---------------- 自動補給 ----------------

  /** 自動補給設定：每次回到避難所時，把背包裡的這些物品補到指定數量 */
  supplyRules(sv) {
    sv.supply = sv.supply || {};
    return sv.supply;
  }

  // ================= 彈藥欄與藥品欄 =================

  /** 彈藥欄（自選 100~300）與藥品欄（最多 10）：{ ammo: {key, qty} | null, med: {key, qty} | null } */
  loadout(sv) {
    sv.loadout = sv.loadout || { ammo: null, med: null };
    return sv.loadout;
  }

  /** 欄位允許的物品種類 */
  static slotAccepts(kind, key) {
    return kind === 'ammo' ? SUPPLIES[key]?.cat === 'ammo' : SUPPLIES[key]?.cat === 'med' && (SUPPLIES[key].heal || 0) > 0;
  }

  /** 遠程武器需要的彈藥種類 */
  ammoNeed(sv) {
    const w = this.game.equipment.getItem(sv?.equipment?.weapon);
    return w ? AMMO_FOR[w.type] || null : null;
  }

  /** 可用彈藥數量：彈藥欄（同種類）＋背包＋在避難所時的倉庫 */
  ammoAvailable(sv, key) {
    const lo = this.loadout(sv);
    return (lo.ammo?.key === key ? lo.ammo.qty : 0) + Math.floor(sv.bag?.[key] || 0) + (this.atShelter(sv) ? Math.floor(this.game.state.supplies?.[key] || 0) : 0);
  }

  /** 是否能使用遠程武器（有足夠一場戰鬥的彈藥） */
  canUseRanged(sv) {
    const need = this.ammoNeed(sv);
    return !!need && this.ammoAvailable(sv, need.ammo) >= need.perFight;
  }

  /** 消耗彈藥：先用彈藥欄，再用背包，最後用倉庫（在避難所時）；回傳實際扣除數 */
  useAmmo(sv, key, n) {
    let left = n;
    const lo = this.loadout(sv);
    if (lo.ammo?.key === key) {
      const a = Math.min(left, lo.ammo.qty);
      lo.ammo.qty -= a;
      left -= a;
      if (lo.ammo.qty <= 0) lo.ammo = null;
    }
    const bag = sv.bag || {};
    if (left > 0 && bag[key]) {
      const a = Math.min(left, bag[key]);
      bag[key] -= a;
      left -= a;
      if (bag[key] <= 0) delete bag[key];
    }
    const store = this.game.state.supplies || {};
    if (left > 0 && this.atShelter(sv) && store[key]) {
      const a = Math.min(left, store[key]);
      store[key] -= a;
      left -= a;
      if (store[key] <= 0) delete store[key];
    }
    return n - left;
  }

  /** 欄位物品的重量（計入負重） */
  loadoutWeight(sv) {
    const lo = this.loadout(sv);
    return ['ammo', 'med'].reduce((s, k) => s + (lo[k] ? lo[k].qty * unitWeight(lo[k].key) : 0), 0);
  }

  /** 裝填：從倉庫（在避難所時）或背包放進彈藥欄／藥品欄；欄位原本是別的種類時先卸下 */
  loadSlot(id, kind, key, qty = Infinity) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (!SurvivorSystem.slotAccepts(kind, key)) return { ok: false, reason: kind === 'ammo' ? '這個欄位只能放彈藥或箭矢' : '這個欄位只能放藥品' };
    const lo = this.loadout(sv);
    if (lo[kind] && lo[kind].key !== key) {
      const u = this.unloadSlot(id, kind);
      if (!u.ok) return u;
    }
    const max = this.slotMax(sv, kind);
    const cur = lo[kind]?.qty || 0;
    let want = Math.min(Math.max(0, Math.floor(qty === Infinity ? max : qty)), max - cur);
    if (want <= 0) return { ok: false, reason: `欄位已滿（最多 ${max}）` };
    // 負重
    const room = Math.floor(Math.max(0, this.bagCap(sv) - this.bagLoad(sv)) / unitWeight(key) + (sv.bag?.[key] || 0) * 0);
    let got = 0;
    const bag = sv.bag || {};
    const fromBag = Math.min(want, Math.floor(bag[key] || 0));
    if (fromBag) {
      bag[key] -= fromBag;
      if (bag[key] <= 0) delete bag[key];
      got += fromBag;
      want -= fromBag;
    }
    if (want > 0 && this.atShelter(sv)) {
      const store = this.game.state.supplies || {};
      const n = Math.min(want, Math.floor(store[key] || 0), room);
      if (n > 0) {
        store[key] -= n;
        if (store[key] <= 0) delete store[key];
        got += n;
      }
    }
    if (!got) return { ok: false, reason: this.atShelter(sv) ? '倉庫與背包都沒有（或負重已滿）' : '背包裡沒有' };
    lo[kind] = { key, qty: cur + got };
    return { ok: true, n: got, msg: `裝填 ${SUPPLIES[key].name}×${got}` };
  }

  /** 欄位上限：彈藥欄依倖存者自選的攜帶數量，藥品欄固定 */
  slotMax(sv, kind) {
    if (kind !== 'ammo') return LOADOUT_MAX[kind];
    const n = Number(sv?.ammoCap);
    return AMMO_CAP_OPTIONS.includes(n) ? n : LOADOUT_MAX.ammo;
  }

  /** 設定彈藥攜帶數量：調低時多出的子彈放回倉庫（在外面放進背包），調高時在避難所立即補滿 */
  setAmmoCap(id, n) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    n = Number(n);
    if (!AMMO_CAP_OPTIONS.includes(n)) return { ok: false, reason: '攜帶數量只能選 100~300' };
    sv.ammoCap = n;
    const lo = this.loadout(sv);
    const notes = [];
    if (lo.ammo && lo.ammo.qty > n) {
      const { key, qty } = lo.ammo;
      let extra = qty - n;
      if (this.atShelter(sv)) {
        const put = Math.min(extra, this.storeRoom(key));
        if (put > 0) this.game.state.supplies[key] = (this.game.state.supplies[key] || 0) + put;
        extra -= put;
      }
      if (extra > 0) { sv.bag = sv.bag || {}; sv.bag[key] = (sv.bag[key] || 0) + extra; }
      lo.ammo = { key, qty: n };
      notes.push(`多出的 ${SUPPLIES[key].name}×${qty - n} 已放回${this.atShelter(sv) && !extra ? '倉庫' : '背包'}`);
    } else if (this.atShelter(sv)) {
      const r = this.autoResupply(sv);
      if (r) notes.push(`已補給 ${r}`);
    }
    return { ok: true, msg: `彈藥攜帶數量設為 ${n}${notes.length ? `，${notes.join('、')}` : ''}` };
  }

  /** 卸下彈藥欄／藥品欄：在避難所放回倉庫，在外面放進背包 */
  unloadSlot(id, kind) {
    const sv = this.get(id);
    const lo = sv && this.loadout(sv);
    if (!lo?.[kind]) return { ok: false, reason: '欄位是空的' };
    const { key, qty } = lo[kind];
    if (this.atShelter(sv)) {
      const room = this.storeRoom(key);
      const n = Math.min(qty, room);
      this.game.state.supplies[key] = (this.game.state.supplies[key] || 0) + n;
      lo[kind] = qty - n > 0 ? { key, qty: qty - n } : null;
      if (qty - n > 0) return { ok: false, reason: '倉庫空間不足' };
    } else {
      sv.bag = sv.bag || {};
      sv.bag[key] = (sv.bag[key] || 0) + qty;
      lo[kind] = null;
    }
    return { ok: true, msg: `已卸下 ${SUPPLIES[key].name}×${qty}` };
  }

  /**
   * 戰鬥結束後補血：生命低於 70% 時，從藥品欄吃藥補到不會溢出為止（倒下的人不用）。
   * @returns {string|null} 報告說明
   */
  postBattleHeal(sv) {
    const lo = this.loadout(sv);
    if (!lo.med?.qty || sv.severe) return null;
    const max = this.maxHp(sv);
    if (this.hpOf(sv) >= max * POST_BATTLE_HEAL_BELOW) return null;
    const key = lo.med.key;
    let used = 0;
    while (lo.med?.qty && this.hpOf(sv) + this.healAmount(sv, key) <= max + 1e-6) {
      this.setHp(sv, this.hpOf(sv) + this.useLoadoutMed(sv));
      used += 1;
    }
    return used ? `${sv.name} 戰後使用 ${SUPPLIES[key]?.name || '藥品'}×${used}（生命 ${Math.round(this.hpOf(sv))}/${Math.round(max)}）` : null;
  }

  /** 戰鬥中使用一個藥品欄的藥（回傳回復量；沒有則 0） */
  useLoadoutMed(sv) {
    const lo = this.loadout(sv);
    if (!lo.med?.qty) return 0;
    const heal = this.healAmount(sv, lo.med.key);
    lo.med.qty -= 1;
    if (lo.med.qty <= 0) lo.med = null;
    return heal;
  }

  // ================= 自動補給 =================

  /** 自動補給設定：{ ammo: 彈藥種類 | null, med: 藥品種類 | null }（各只能設一種） */
  supplyRules(sv) {
    if (!sv.supply || typeof sv.supply !== 'object' || !('ammo' in sv.supply || 'med' in sv.supply)) {
      // 舊版設定（{種類: 數量}）：各取第一個彈藥與藥品
      const old = sv.supply || {};
      const keys = Object.keys(old);
      sv.supply = { ammo: keys.find((k) => SUPPLIES[k]?.cat === 'ammo') || null, med: keys.find((k) => SurvivorSystem.slotAccepts('med', k)) || null };
    }
    // v10.14.1：彈藥一律自動補給遠程武器使用的子彈；藥品一律自動補給（預設繃帶）
    sv.supply.ammo = this.ammoNeed(sv)?.ammo || null;
    if (sv.supply.med !== MED_NONE && (!sv.supply.med || !SurvivorSystem.slotAccepts('med', sv.supply.med))) sv.supply.med = 'bandage';
    return sv.supply;
  }

  /** 設定自動補給（kind：ammo 或 med；key 為空時取消） */
  setSupply(id, kind, key) {
    const sv = this.get(id);
    if (!sv) return { ok: false, reason: '找不到倖存者' };
    if (kind !== 'ammo' && kind !== 'med') return { ok: false, reason: '只能設定彈藥或藥品' };
    const rules = this.supplyRules(sv);
    if (kind === 'ammo') return { ok: false, reason: '彈藥會自動補給遠程武器使用的子彈' };
    if (!key) return { ok: false, reason: '請選擇要自動補給的藥品' };
    if (key === MED_NONE) {
      rules.med = MED_NONE;
      const had = this.loadout(sv).med;
      const u = had ? this.unloadSlot(sv.id, 'med') : null;
      return { ok: true, msg: `${sv.name} 不攜帶藥品${had && u?.ok ? `（${SUPPLIES[had.key].name}×${had.qty} ${this.atShelter(sv) ? '放回倉庫' : '收進背包'}）` : ''}` };
    }
    if (!SurvivorSystem.slotAccepts(kind, key)) return { ok: false, reason: kind === 'ammo' ? '請選擇彈藥' : '請選擇藥品' };
    rules[kind] = key;
    const r = this.autoResupply(sv);
    return { ok: true, msg: `已設定自動補給 ${SUPPLIES[key].name}（最多 ${this.slotMax(sv, kind)}）${r ? `，已補給 ${r}` : ''}` };
  }

  /** 依設定把彈藥欄、藥品欄補滿（在避難所從倉庫補；在外面從背包補）；回傳補給說明 */
  autoResupply(sv) {
    if (!sv || sv.severe && sv.status !== 'idle') return '';
    const rules = this.supplyRules(sv);
    const got = [];
    if (this.atShelter(sv) && this.game.zpen?.refillCage?.(sv)) got.push('捕捉籠×1'); // v19.5
    ['ammo', 'med'].forEach((kind) => {
      const key = rules[kind];
      if (!key || key === MED_NONE) return;
      const lo = this.loadout(sv);
      if (lo[kind] && lo[kind].key !== key && !this.atShelter(sv)) return; // 在外面不換種類
      if ((lo[kind]?.key === key ? lo[kind].qty : 0) >= this.slotMax(sv, kind)) return;
      if (!this.atShelter(sv) && !(sv.bag?.[key] > 0)) return;
      const r = this.loadSlot(sv.id, kind, key);
      if (r.ok && r.n > 0) got.push(`${SUPPLIES[key].name}×${r.n}`);
    });
    return got.join('、');
  }

  /**
   * 戰鬥結算後：設定了自動補給藥品的隊員，藥品欄用掉的部分從隊伍成員背包裡相同的藥品補滿；
   * 從缺最多的隊員開始補（先用自己背包，再用隊友背包）。
   * @returns {string[]} 補充紀錄
   */
  refillMeds(members) {
    const list = members.filter((sv) => sv && !sv.severe);
    const notes = [];
    const want = list.map((sv) => {
      const key = this.supplyRules(sv).med;
      const lo = this.loadout(sv);
      if (!key || key === MED_NONE || (lo.med && lo.med.key !== key)) return null;
      const need = LOADOUT_MAX.med - (lo.med?.qty || 0);
      return need > 0 ? { sv, key, need } : null;
    }).filter(Boolean).sort((a, b) => b.need - a.need);
    want.forEach(({ sv, key, need }) => {
      let rest = need;
      const lo = this.loadout(sv);
      // 自己的背包優先，再從隊友背包拿（隊友給出的藥品要放得進自己的負重）
      [sv, ...list.filter((x) => x !== sv)].forEach((from) => {
        if (rest <= 0) return;
        const have = Math.floor(from.bag?.[key] || 0);
        if (have <= 0) return;
        let n = Math.min(rest, have);
        if (from !== sv) n = Math.min(n, Math.floor(Math.max(0, this.bagCap(sv) - this.bagLoad(sv)) / Math.max(1e-9, unitWeight(key))));
        if (n <= 0) return;
        from.bag[key] -= n;
        if (from.bag[key] <= 0) delete from.bag[key];
        lo.med = { key, qty: (lo.med?.qty || 0) + n };
        rest -= n;
        notes.push(`${sv.name}的藥品欄補充${SUPPLIES[key].name}×${n}${from !== sv ? `（來自${from.name}的背包）` : ''}`);
      });
    });
    return notes;
  }

  /** 全部存入倉庫 */
  depositAll(id) {
    const sv = this.get(id);
    if (!this.atShelter(sv)) return { ok: false, reason: '不在避難所，無法存取倉庫' };
    let total = 0;
    Object.keys(this.bagOf(sv)).forEach((k) => { total += this.deposit(id, k, Infinity).n || 0; });
    return total ? { ok: true, msg: `存入 ${total} 單位物資` } : { ok: false, reason: '沒有可存入的物資（或倉庫已滿）' };
  }

  /**
   * 探索帶回的物資：倉庫放不下的部分由隊員裝進自己的背包，背包也滿了才會遺棄。
   * @returns {number} 遺棄的數量
   */
  stash(members, leftovers) {
    let lost = 0;
    Object.entries(leftovers).forEach(([k, v]) => {
      let rest = Math.floor(v);
      members.forEach((sv) => {
        if (rest <= 0) return;
        const n = Math.min(rest, Math.floor(Math.max(0, this.bagCap(sv) - this.bagLoad(sv)) / unitWeight(k)), this.stackRoom(sv, k));
        if (n <= 0) return;
        this.bagOf(sv)[k] = (this.bagOf(sv)[k] || 0) + n;
        rest -= n;
      });
      lost += rest;
    });
    return lost;
  }

  /**
   * v19.30：回到避難所後，把背包裡的基本物資、材料與裝備放回倉庫；放不下的留在背包。
   * 彈藥欄、藥品欄與穿在身上的裝備不動。
   * @returns {string} 說明（沒有東西放回時為空字串）
   */
  unpack(members) {
    const got = {};
    const eq = this.game.equipment;
    let items = 0;
    let left = false;
    const home = members.filter((sv) => this.atShelter(sv));
    home.forEach((sv) => {
      const bag = this.bagOf(sv);
      Object.keys(bag).forEach((k) => {
        const n = Math.min(Math.floor(bag[k]), Math.floor(this.storeRoom(k)));
        if (n > 0) {
          const pool = this.storePool(k);
          pool[k] = (pool[k] || 0) + n;
          bag[k] -= n;
          got[k] = (got[k] || 0) + n;
        }
        if (bag[k] >= 1) left = true;
        else delete bag[k];
      });
    });
    home.forEach((sv) => eq.bagItems(sv).forEach((it) => {
      if (eq.moveToStore(it.id).ok) items += 1;
      else left = true;
    }));
    const list = Object.entries(got).map(([k, n]) => `${RESOURCES[k]?.name || SUPPLIES[k]?.name || k}×${n.toLocaleString()}`);
    if (items) list.push(`裝備 ${items} 件`);
    return list.length ? `🎒 背包放回倉庫：${list.join('、')}${left ? '（倉庫空間不足，其餘留在背包）' : ''}` : '';
  }

  /** 驅逐隊員（裝備留在背包） */
  dismiss(id) {
    const sv = this.get(id);
    if (!sv || sv.isLeader) return { ok: false, reason: '無法驅逐領袖' };
    if (sv.status === 'exploring') return { ok: false, reason: '探索中無法驅逐' };
    if (sv.cage > 0) { this.game.zpen?.addItem?.('cage', sv.cage); sv.cage = 0; } // v19.5：身上的捕捉籠放回倉庫
    this.removeSurvivor(id);
    this.game.log(`🚪 ${sv.name} 被驅逐出避難所`, 'info');
    return { ok: true, msg: `${sv.name} 已被驅逐` };
  }
}
