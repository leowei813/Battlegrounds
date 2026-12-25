/**
 * v19.24：屍鬥大競技場（圈養欄或地下賭場進入）。17:00 截止報名並開放下注，每晚 21:30 開打，每人派 1 隻圈養殭屍，一場 24 隻混戰（不足由 NPC 補滿，超過自動分場）。
 * 共 6 階段，毒氣圈逐階段縮小；每階段可以下 1 個指令，名次看積分。
 */
export const ZARENA = {
  kind: 'zarena',
  /** 規則版本：戰鬥參數改變時 +1，舊戰報的重播不再提供 */
  ver: 2,
  size: 24,
  lockAt: 17, // 時（台灣時間）：截止報名、公布名單、開放下注
  betEnd: 21 + 20 / 60,
  startAt: 21.5,
  phases: 6,
  ticks: 30,
  phaseMs: 45000,
  /** 下一階段的指令在換階段前多久鎖定（等所有人的指令同步） */
  orderLockMs: 15000,
  spots: 24,
  /** 出賽後休息幾天（休息中不能報名大競技場或殭屍競賽） */
  restDays: 2,
  /** 下注：每天上限、籌碼、返還率、賠率範圍、模擬場數。可以押自己的殭屍（賠率以「會操作」的勝率計算） */
  betMax: 10000,
  chips: [100, 500, 1000, 5000],
  rtp: 0.95,
  betTypes: {
    win: { name: '冠軍', icon: '🥇', top: 1, odds: [1.05, 50] },
    top3: { name: '前三', icon: '🥉', top: 3, odds: [1.05, 20] },
    top8: { name: '前八', icon: '🎯', top: 8, odds: [1.05, 8] },
  },
  oddsSims: 1200,
  /** 名次獎勵（每場） */
  rewards: [
    { to: 1, meat: 30, tissue: 2, tokens: 4, xp: 400 },
    { to: 3, meat: 20, tissue: 1, tokens: 2.5, xp: 250 },
    { to: 8, meat: 12, tissue: 0, tokens: 1, xp: 150 },
    { to: 16, meat: 8, tissue: 0, tokens: 0.5, xp: 100 },
    { to: 24, meat: 5, tissue: 0, tokens: 0, xp: 50 },
  ],
};
export const zArenaReward = (rank) => ZARENA.rewards.find((x) => rank <= x.to) || ZARENA.rewards[ZARENA.rewards.length - 1];

/** 指令（順序不可更動：共用資料存的是索引） */
export const ZORDERS = {
  hunt: { name: '獵殺', icon: '🦷', color: '#ef5350', desc: '追打最近的敵人', help: '主動追擊附近的敵人，造成的傷害大幅提高。' },
  roam: { name: '游走', icon: '🏃', color: '#26c6da', desc: '跟著安全圈移動', help: '避開敵人、受傷較少、能量累積較快，但出手較少，咬倒的分數不多。' },
  hold: { name: '死守', icon: '🛡️', color: '#42a5f5', desc: '減傷並反擊', help: '留在原地（毒氣來了會走進圈內），受傷較少，被攻擊時反擊。' },
  supply: { name: '搶補給', icon: '📦', color: '#ffa726', desc: '衝向最近的補給', help: '第 2～5 階段各有 2 箱補給，位置隨機，並提前一個階段在場上預告。搶到的殭屍回血並補充能量，途中受傷較少。沒有補給時改為追打附近的敵人。' },
};
export const ZORDER_KEYS = Object.keys(ZORDERS);

/** 各種類的絕招（能量滿了自動施放，可以設定先保留） */
export const ZULTS = {
  walker: { name: '啃食回復', icon: '🍖', desc: '血量低於七成時回復大量血量' },
  infected: { name: '疾咬連擊', icon: '💨', desc: '對身邊最虛弱的敵人連咬 4 下' },
  tank: { name: '震地重擊', icon: '💥', desc: '震飛身邊所有敵人' },
  berserker: { name: '瘋狂撕咬', icon: '🩸', desc: '一段時間傷害大增並吸血' },
  climber: { name: '飛身撲擊', icon: '🧗', desc: '跳到遠處最虛弱的敵人身上重擊' },
  night: { name: '暗影突襲', icon: '🌙', desc: '隱身一段時間，下一擊傷害大增' },
  mutant: { name: '失控突變', icon: '🧬', desc: '隨機：回血、狂暴或震傷周圍' },
  armored: { name: '鋼鐵之軀', icon: '🛡️', desc: '一段時間大幅減傷' },
};

/** 戰鬥參數（模擬校準：四種指令、八個種類平均名次相近；power 越小，強弱差距越小） */
export const ZFIGHT = {
  safe: [1, 0.84, 0.66, 0.49, 0.33, 0.16],
  gas: [0, 0.014, 0.026, 0.042, 0.065, 0.095],
  hp0: 300, hpSta: 7, atk0: 10, atkFer: 0.25, spd0: 0.02, spdK: 0.0004, reach: 0.09, cd: 2,
  huntOut: 1.78, huntIn: 1.02, roamIn: 0.78, roamCh: 2.3, roamMiss: 0.09, holdIn: 0.74, holdCounter: 0.2,
  /** 補給：有補給的階段（0 起算）、箱數、離圈中心的距離（安全圈半徑的比例） */
  supPh: [1, 2, 3, 4], supN: 2, supR: [0.5, 0.85],
  koHeal: 0.12, supHeal: 0.25, supCh: 25, supIn: 0.72, chTick: 0.55, chHit: 3, chBur: 0.012,
  power: 0.35,
  form: { walker: 0.967, infected: 0.996, tank: 1.097, berserker: 0.932, climber: 1.019, night: 1.007, mutant: 0.938, armored: 1.054 },
  /** 積分：存活名次（最後 0、第一 23）、咬倒 1 隻、造成傷害（每打掉平均一管血，最多 3 管）、搶到補給 */
  ptKO: 6, ptDmg: 5, ptDmgMax: 3, ptSup: 1,
};
