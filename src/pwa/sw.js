/* global self, caches, fetch, URL, Response */
/**
 * v19.35 Service Worker（建置時由 vite.config.js 填入版本與檔案清單，輸出成 dist/sw.js）。
 *  - 頁面：一律先向伺服器拿最新版，連不上才用上次的頁面 → 不會卡在舊版
 *  - assets/：檔名含內容雜湊，內容不會變 → 用到才存，存過就不再下載
 *  - 其他（version.json、存檔與多人資料等）：完全不處理，直接連線
 */
const VERSION = '__SW_VERSION__';
const FILES = new Set(__SW_FILES__);
const CACHE = 'battlegrounds-files';
const PAGE = new URL('./', self.location).href;
const ASSETS = new URL('./assets/', self.location).href;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // 清掉這一版已經不用的檔案（VERSION 只用來讓每次發版的內容都不同）
    const c = await caches.open(CACHE);
    const old = (await c.keys()).filter((r) => r.url.startsWith(ASSETS) && !FILES.has(r.url.slice(ASSETS.length)));
    await Promise.all(old.map((r) => c.delete(r)));
    await self.clients.claim();
    return VERSION;
  })());
});

const save = async (key, res) => {
  try { await (await caches.open(CACHE)).put(key, res); } catch { /* 空間不足時不存，不影響遊玩 */ }
};
const saved = async (key) => {
  try { return await (await caches.open(CACHE)).match(key); } catch { return undefined; }
};

async function page(e) {
  try {
    const res = await fetch(PAGE, { cache: 'no-cache' });
    if (res.ok) e.waitUntil(save(PAGE, res.clone()));
    return res;
  } catch (err) {
    return (await saved(PAGE)) || Promise.reject(err);
  }
}

async function asset(e) {
  const hit = await saved(e.request.url);
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.status === 200 && res.type === 'basic') e.waitUntil(save(e.request.url, res.clone()));
  return res;
}

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || r.headers.has('range')) return;
  const url = r.url.split(/[?#]/)[0];
  if (r.mode === 'navigate' && (url === PAGE || url === `${PAGE}index.html`)) e.respondWith(page(e));
  else if (url.startsWith(ASSETS) && url === r.url) e.respondWith(asset(e));
});
