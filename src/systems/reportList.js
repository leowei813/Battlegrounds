/** v15.15：地下城（副本）報告放在「🕳️ 地下城」分頁 */
export const isDgReport = (r) => r.kind === 'dungeon';
/** v19.29.1：殭屍競賽、大競技場與陣地防線的報告放在「🏆 競賽」分頁，不算探索 */
export const isCompReport = (r) => !isDgReport(r) && /^(🧟 殭屍競賽|🏟️ 屍鬥大競技場|🏰 陣地防線)/.test(String(r.poiName || ''));
/** v18：控制點已移除；舊存檔的控制點報告（遷移時刪除）依名稱判斷 */
export const isOldCpReport = (r) => !!r.cp || /控制點 #\d+/.test(String(r.poiName || ''));

/** 每個分頁（探索、地下城、競賽）各自保留的報告數 */
export const REPORT_KEEP = 20;

/** v16.1：報告依分頁各自保留最新 REPORT_KEEP 筆（避免探索報告把地下城的報告擠掉） */
export function trimReports(list) {
  const n = { e: 0, d: 0, c: 0 };
  return (list || []).filter((r) => {
    const k = isDgReport(r) ? 'd' : isCompReport(r) ? 'c' : 'e';
    n[k] += 1;
    return n[k] <= REPORT_KEEP;
  });
}
