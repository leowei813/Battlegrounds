/**
 * v19.35 網頁版 App：安裝說明、立即安裝、註冊快取程式（sw.js）。
 */
let prompt = null; // Android／電腦的 Chrome、Edge 允許安裝時才會有

/** 是否已經從 App（主畫面圖示）開啟 */
export const isApp = () => !!(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone);

/** 目前的裝置：iPad 會自稱 Mac，用觸控判斷 */
export function deviceOs(nav = navigator) {
  const ua = nav.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'pc';
}

/** 開機時呼叫一次 */
export function setupApp() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; });
  window.addEventListener('appinstalled', () => { prompt = null; });
  // 註冊失敗（無痕模式等）不影響遊玩
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  // 第一次開啟：快取程式接手前已載入的檔案再要一次（瀏覽器已有，不會重新下載），讓第二次開啟就變快
  if (!sw.controller) {
    sw.addEventListener('controllerchange', () => {
      const base = new URL('./assets/', window.location.href).href;
      const list = [...new Set(performance.getEntriesByType('resource').map((x) => x.name))].filter((u) => u.startsWith(base));
      list.forEach((u) => fetch(u).catch(() => {}));
    }, { once: true });
  }
  sw.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}

const NAMES = { ios: 'iPhone／iPad', android: 'Android', pc: '電腦' };
const key = (t) => `<span class="ap-key">${t}</span>`;
const STEPS = {
  ios: () => ['用 <b>Safari</b> 開啟遊戲', `點 ${key('⬆️ 分享')}（沒看到時先點 ${key('⋯')}）`, `選 ${key('➕ 加入主畫面')}，再點「加入」`, '從主畫面開啟，<b>重新登入一次</b>就能接續進度'],
  android: (can) => (can ? ['點下面的「立即安裝」', `在跳出的視窗點 ${key('安裝')}`] : ['用 <b>Chrome</b> 開啟遊戲', `點右上角 ${key('⋮')}，選 ${key('加到主畫面')} 或 ${key('安裝應用程式')}`]).concat('從主畫面開啟，進度直接接續'),
  pc: (can) => (can ? ['點下面的「立即安裝」', `在跳出的視窗點 ${key('安裝')}`] : ['用 <b>Chrome</b> 或 <b>Edge</b> 開啟遊戲', `點網址列右側的 ${key('安裝')} 圖示`]).concat('之後從桌面或開始功能表開啟'),
};

function body(os) {
  const mine = deviceOs();
  const can = !!prompt && os === mine;
  return `<div class="ap-head"><img src="./icons/icon-192.png" alt=""><div><b>絕地求生</b><small class="muted block">全螢幕遊玩・開啟更快・自動更新</small></div></div>
    <div class="chips">${Object.entries(NAMES).map(([k, n]) => `<button class="chip ${k === os ? 'active' : ''}" data-action="os" data-os="${k}">${n}</button>`).join('')}</div>
    <ol class="ap-steps">${STEPS[os](can).map((t, i) => `<li><i>${i + 1}</i><span>${t}</span></li>`).join('')}</ol>
    ${can ? '<div class="btn-row"><button class="btn btn-primary" data-action="install">📲 立即安裝</button></div>' : ''}`;
}

/** 安裝說明彈窗：預設切到玩家使用的裝置 */
export function openInstall(ui, os = deviceOs()) {
  const m = ui.modal.open({
    title: '📲 安裝 App',
    body: body(os),
    onAction: async (action, d) => {
      if (action === 'os') { m.close(); openInstall(ui, d.os); return; }
      if (action !== 'install' || !prompt) return;
      const e = prompt;
      prompt = null; // 瀏覽器規定每次只能用一次
      m.close();
      await e.prompt();
      const r = await e.userChoice;
      if (r?.outcome === 'accepted') ui.toastEl.show('📲 已安裝，之後可以從主畫面開啟', 'success');
    },
  });
}
