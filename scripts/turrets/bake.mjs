/**
 * 產生陣地防線可轉向砲塔的圖檔：tur-<種類><等級>-b.webp（底座）、-h.webp（砲身 8×6＝48 個角度）、fac-<種類>-<等級>.webp（圖示）。
 * 使用方式（three、esbuild 不是遊戲的依賴，請裝在專案外的資料夾）：
 *   npx esbuild scripts/turrets/model.js --bundle --format=iife --outfile=<暫存>/model.js（NODE_PATH 指向裝有 three 的 node_modules）
 *   node scripts/turrets/bake.mjs <暫存>/model.js <輸出資料夾> mg1 mg2 mg3 fire1 fire2 fire3 light1 light2 light3
 */
import { createRequire } from 'module';
import fs from 'fs';

const { chromium } = createRequire('/')('playwright');
const [, , bundle, out, ...keys] = process.argv;
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage();
await p.setContent('<body></body>');
await p.addScriptTag({ path: bundle });
for (const k of keys) {
  const r = await p.evaluate((key) => {
    const Z = 208;
    const f = window.F || (window.F = window.T.setup(Z, 3));
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; return [c, x]; };
    const [a, x] = mk(Z * 2, Z * 2);
    x.drawImage(f(key, 'base', 0), 0, 0, Z * 2, Z * 2);
    const [c, y] = mk(Z * 8, Z * 6);
    for (let i = 0; i < 48; i += 1) y.drawImage(f(key, 'head', (i / 48) * Math.PI * 2), (i % 8) * Z, (i >> 3) * Z, Z, Z);
    // 圖示：朝右上，裁掉透明邊
    const Q = Z * 2.5;
    const [d, w] = mk(Q, Q);
    w.drawImage(f(key, 'base', 0), 0, 0, Q, Q);
    w.drawImage(f(key, 'head', -0.45), 0, 0, Q, Q);
    const px = w.getImageData(0, 0, Q, Q).data;
    let [x0, y0, x1, y1] = [Q, Q, 0, 0];
    for (let i = 3; i < px.length; i += 4) if (px[i] > 8) { const n = (i - 3) / 4; const u = n % Q; const v = Math.floor(n / Q); x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const [e, z] = mk(x1 - x0 + 1, y1 - y0 + 1);
    z.drawImage(d, -x0, -y0);
    return { b: a.toDataURL('image/webp', 0.9), h: c.toDataURL('image/webp', 0.86), i: e.toDataURL('image/webp', 0.9), ar: Math.round((e.height / e.width) * 1000) / 1000 };
  }, k);
  const put = (name, url) => fs.writeFileSync(`${out}/${name}.webp`, Buffer.from(url.split(',')[1], 'base64'));
  put(`tur-${k}-b`, r.b); put(`tur-${k}-h`, r.h); put(`fac-${k.slice(0, -1)}-${k.slice(-1)}`, r.i);
  console.log(`"fac-${k.slice(0, -1)}-${k.slice(-1)}": ${r.ar}`);
}
await b.close();
