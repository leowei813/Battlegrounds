/** 改版贈送的一次免費搬家：一律 3 天內有效，過期自動失效 */
export const FREE_MOVE_MS = 3 * 24 * 3600 * 1000;

/** 給一次免費搬家（存檔遷移時使用；沒有避難所的玩家不需要） */
export function grantFreeMove(state, now = Date.now()) {
  if (!(state.bases || []).length) return;
  state.freeRelocate = true;
  state.freeRelocateUntil = now + FREE_MOVE_MS;
}

/** 剩餘時間（毫秒）；沒有或已過期為 0 */
export function freeMoveLeft(state, now = Date.now()) {
  return state.freeRelocate ? Math.max(0, (Number(state.freeRelocateUntil) || 0) - now) : 0;
}

export function clearFreeMove(state) {
  delete state.freeRelocate;
  delete state.freeRelocateUntil;
}
