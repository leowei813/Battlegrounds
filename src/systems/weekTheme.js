import { WEEK_THEMES, WEEK_THEME_KEYS } from '../config/weekly.js';

/** v17.6：每週主題（純函式，天候與各系統共用；不依賴其他系統，避免循環引用） */
const TZ = 8 * 3600000;
const DAY = 86400000;
/** 台灣時間的週次（每週一 00:00 開始；1970-01-01 是星期四） */
export const weekIndex = (t) => Math.floor((Math.floor((t + TZ) / DAY) + 3) / 7);
/** 某週的開始時間（台灣時間週一 00:00） */
export const weekStart = (w) => (w * 7 - 3) * DAY - TZ;

export const WeekTheme = {
  /** 測試與開發用：強制指定主題 ID（'none'＝沒有主題效果；null＝依週次） */
  force: null,
  /** 某週的主題 ID：依週次輪替（×3 與 8 互質，8 週內每種各一次，不會連續兩週相同） */
  idOf(w) {
    const n = WEEK_THEME_KEYS.length;
    return WEEK_THEME_KEYS[(((w * 3) % n) + n) % n];
  },
  /** 某時間的主題：{ id, week, start, end, ...設定 }；強制為 'none' 時回傳 null */
  at(now = Date.now()) {
    const week = weekIndex(now);
    const id = WeekTheme.force || WeekTheme.idOf(week);
    if (id === 'none' || !WEEK_THEMES[id]) return null;
    const start = weekStart(week);
    return { id, week, start, end: start + 7 * DAY, ...WEEK_THEMES[id] };
  },
  /** 某項效果（沒有時 undefined） */
  fx(key, now = Date.now()) {
    return WeekTheme.at(now)?.fx?.[key];
  },
};
