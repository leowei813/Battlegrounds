/**
 * 遠程武器的專長：讓每一類武器各有擅長的場合（後期不會只剩狙擊槍與輕機槍）。
 *  - tune   武器本身數值的係數（不含詞條）。存檔裡的裝備保留原始數值，讀取時才套用，所以舊裝備直接適用
 *  - fx     戰鬥效果（併入隊員的技能效果，集結、協防、副本一起帶過去）：
 *           dodgeAdd 閃避；wSup 每次命中降低目標攻擊（最多 wSupMax）；wSplash 波及另外 SPLASH_TARGETS 個敵人的傷害比例；
 *           wPierce 無視防禦的比例；wBleed 之後 BLEED_SECS 秒內再造成的傷害比例（以防禦減傷前計算）；wHunt 對精英與首領的傷害；
 *           wRamp 起始傷害比例，每次攻擊 +RAMP.step，最高 RAMP.max
 *  - score  裝備分數的係數，只乘武器本身的數值、不含詞條（各類武器的分數以實際強度為準，可以互相比較）
 * 專長換算成戰力的係數在 utils/math.js 的 weaponDpsMul／weaponEhpMul。
 */
export const WEAPON_TRAITS = {
  pistol: { name: '靈活', icon: '💨', desc: '閃避 +8%', tune: { atk: 1.35 }, fx: { dodgeAdd: 0.08 }, score: 1.26 },
  smg: { name: '壓制', icon: '🌀', desc: '每次命中使敵人攻擊 −2%，最多 −20%', tune: { atk: 1.5, atkSpeed: 0.8 }, fx: { wSup: 0.02 }, score: 1.1 },
  shotgun: { name: '散射', icon: '💥', desc: '波及另外 2 個敵人，各造成 40% 傷害', tune: { atk: 1.5 }, fx: { wSplash: 0.4 }, score: 0.64 },
  rifle: { name: '穿甲', icon: '🔩', desc: '無視敵人 50% 防禦', tune: { atk: 1.15 }, fx: { wPierce: 0.5 }, score: 1 },
  crossbow: { name: '撕裂', icon: '🩸', desc: '命中後 4 秒內再造成 40% 傷害（無視防禦）', tune: { atk: 1.32 }, fx: { wBleed: 0.4 }, score: 0.78 },
  sniper: { name: '獵殺', icon: '🎯', desc: '對精英與首領傷害 +35%', tune: { atk: 0.88, critDmg: 0.6 }, fx: { wHunt: 0.35 }, score: 0.62 },
  lmg: { name: '火力全開', icon: '🔥', desc: '傷害從 80% 起，每次攻擊 +1%，最高 125%', tune: { atk: 0.8 }, fx: { wRamp: 0.8 }, score: 1.14 },
};
export const SPLASH_TARGETS = 2;
export const BLEED_SECS = 4;
export const SUPPRESS_MAX = 0.2;
export const RAMP = { step: 0.01, max: 1.25 };
/** 專長效果的欄位與上限（其他玩家的隊員資料使用時限制範圍） */
export const WEAPON_FX_CAP = { wSup: 0.05, wSplash: 0.6, wPierce: 0.8, wBleed: 0.8, wHunt: 0.6, wRamp: 1 };

/** 守城時遠程射擊換算成「每秒一發」的係數：傷害 = 攻擊 × 攻速 × 專長 × 這個係數（各類武器平均與過去相同） */
export const GUARD_SHOT = 0.6;

const INT = new Set(['atk', 'def', 'hp']);
/** 套用武器係數後的裝備基礎數值（不含詞條、星級）；不是遠程武器時原樣回傳 */
export function tunedStats(type, stats = {}) {
  const tune = WEAPON_TRAITS[type]?.tune;
  if (!tune) return stats;
  const out = { ...stats };
  Object.entries(tune).forEach(([k, m]) => { if (typeof out[k] === 'number') out[k] = INT.has(k) ? Math.round(out[k] * m) : +(out[k] * m).toFixed(4); });
  return out;
}
