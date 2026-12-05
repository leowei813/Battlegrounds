/**
 * v17.4：本次連線的網路用量（下載＝伺服器回傳的資料，未壓縮的位元組數；上傳＝送出的資料）。
 * 所有雲端與多人連線都經過 fetchJson，在那裡累計。
 */
export const NET = {
  down: 0, up: 0, since: Date.now(), calls: 0,
  /** v17.5：依類別的下載量 */
  cat: { player: 0, shared: 0, save: 0, chat: 0, other: 0 },
};

/** 依網址判斷類別：玩家資料、共用資料、存檔、聊天、其他 */
export function netCat(url) {
  const u = String(url || '');
  if (/jdqs_obj_|\/world\/objects/.test(u)) return 'shared';
  if (/jdqs_chat_|\/chat/.test(u)) return 'chat';
  if (/jdqs_world_|\/world\//.test(u)) return 'player';
  if (/jdqs_save_|\/save|\/saves|\/cloud/.test(u)) return 'save';
  return 'other';
}

const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
export const byteLen = (s) => (s ? (enc ? enc.encode(s).length : String(s).length) : 0);

export function countNet(down, up = 0, cat = 'other') {
  NET.down += down || 0;
  NET.cat[cat] = (NET.cat[cat] || 0) + (down || 0);
  NET.up += up || 0;
  NET.calls += 1;
}
