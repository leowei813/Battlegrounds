/**
 * 卡片拖曳排序：滑鼠按住直接拖；手機長按（約 0.35 秒）後拖，長按前移動手指視為一般捲動。
 * sel 為卡片選擇器（卡片需有 data-id），move(id, targetId, after) 回傳是否有換位子。
 */
export function bindDragSort(ui, { sel, move }) {
  const root = ui.panelEl;
  const HOLD_MS = 350;
  let hold = null;
  let drag = null;
  let endAt = 0;
  const find = (id) => [...root.querySelectorAll(sel)].find((x) => x.dataset.id === id);
  // 按住期間暫停每秒重畫，否則卡片會被換掉
  const cancel = () => { if (!hold) return; clearTimeout(hold.timer); hold = null; if (!drag) ui.dragging = false; };
  const start = (x, y) => {
    const h = hold;
    const card = h && find(h.id);
    clearTimeout(h?.timer);
    hold = null;
    if (!card) { ui.dragging = false; return; }
    const r = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('drag-ghost');
    Object.assign(ghost.style, { width: `${r.width}px`, height: `${r.height}px`, left: `${r.left}px`, top: `${r.top}px` });
    const box = document.createElement('div');
    box.className = card.parentElement.className;
    box.style.cssText = 'display:contents';
    box.append(ghost);
    document.body.append(box);
    card.classList.add('dragging');
    drag = { id: h.id, card, ghost, box, dx: h.x - r.left, dy: h.y - r.top, target: null, after: false, x, y };
    if (h.touch) navigator.vibrate?.(25);
  };
  const over = (x, y) => {
    drag.x = x; drag.y = y;
    drag.ghost.style.left = `${x - drag.dx}px`;
    drag.ghost.style.top = `${y - drag.dy}px`;
    const el = document.elementFromPoint(x, y)?.closest?.(sel);
    if (!el || el === drag.card || !root.contains(el)) return;
    // 其他卡片即時讓位，原卡片變成虛線框標示落點
    drag.after = !!(drag.card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    drag.target = el.dataset.id;
    if (drag.after) el.after(drag.card); else el.before(drag.card);
  };
  // 拖到畫面上下緣時自動捲動
  const scroll = () => {
    if (!drag) return;
    const r = root.getBoundingClientRect();
    const d = drag.y < r.top + 60 ? -9 : drag.y > r.bottom - 60 ? 9 : 0;
    if (d) { root.scrollTop += d; over(drag.x, drag.y); }
    requestAnimationFrame(scroll);
  };
  const end = (e) => {
    cancel();
    if (!drag) return;
    const d = drag;
    drag = null;
    ui.dragging = false;
    d.box.remove();
    d.card.classList.remove('dragging');
    endAt = Date.now();
    if (e.type === 'pointerup' && d.target && move(d.id, d.target, d.after)) ui.game.requestSave();
    ui.refresh(true);
  };
  root.addEventListener('pointerdown', (e) => {
    const card = e.target.closest?.(sel);
    if (!card || (e.pointerType === 'mouse' && e.button !== 0)) return;
    cancel();
    ui.dragging = true;
    const touch = e.pointerType !== 'mouse';
    hold = { id: card.dataset.id, x: e.clientX, y: e.clientY, touch, timer: touch ? setTimeout(() => { start(hold.x, hold.y); requestAnimationFrame(scroll); }, HOLD_MS) : 0 };
  });
  document.addEventListener('pointermove', (e) => {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > (hold.touch ? 8 : 5)) {
      if (hold.touch) cancel(); else { start(e.clientX, e.clientY); requestAnimationFrame(scroll); }
    }
    if (drag) over(e.clientX, e.clientY);
  });
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  root.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  root.addEventListener('contextmenu', (e) => { if (e.target.closest?.(sel)) e.preventDefault(); });
  // 放開後的那次點擊不算選取
  root.addEventListener('click', (e) => { if (Date.now() - endAt < 350 && e.target.closest?.(sel)) { e.stopPropagation(); e.preventDefault(); } }, true);
}
