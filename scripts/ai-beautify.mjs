#!/usr/bin/env node
/**
 * 用 Cloudflare Workers AI（FLUX.2 [klein] 4B）美化專案內的圖片。
 * 由 GitHub Actions（.github/workflows/ai-beautify.yml）手動執行；不會覆蓋原圖，結果寫到 ai-art/<資料夾>/。
 *
 * 環境變數：
 *   CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN（必填，只從 GitHub Secrets 讀取，不會輸出）
 *   AI_SOURCE  要處理的圖片，逗號分隔（預設 zombies）：
 *              zombies               遊戲內所有殭屍（程式繪製，先輸出成 PNG 再送去美化）
 *              zombies:walker+tank   指定殭屍種類（用 + 分隔）
 *              src/assets/buildings  專案內的圖片檔或資料夾
 *   AI_COUNT   處理張數（預設 1）
 *   AI_STYLE   風格描述（英文效果最好）
 *   AI_SIZE    輸出長邊像素（256～1920，預設 768）
 *   AI_SEED    固定種子（選填）
 *   AI_OUT     輸出資料夾（預設 ai-art/<日期時間>）
 *
 * API 格式（官方文件）：multipart/form-data，欄位 prompt、input_image_0～3（二進位）、width、height（256～1920）、
 * guidance、seed；輸入圖必須小於 512x512；回傳 JSON { success, result: { image: <base64> } }。
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const EXT = /\.(png|jpe?g|webp)$/i;
const MAX_IN = 511; // 文件：輸入圖必須小於 512x512
const DEFAULT_STYLE = 'polished hand-painted 2.5D isometric mobile game art, clean dark outlines, rich soft shading, warm post-apocalyptic palette';

const env = process.env;
const account = env.CLOUDFLARE_ACCOUNT_ID;
const token = env.CLOUDFLARE_API_TOKEN;
if (!account || !token) {
  console.error('缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN（請到 GitHub Secrets 設定）');
  process.exit(1);
}
const count = Math.max(1, Math.min(50, Number.parseInt(env.AI_COUNT || '1', 10) || 1));
const size = Math.max(256, Math.min(1920, Number.parseInt(env.AI_SIZE || '768', 10) || 768));
const style = (env.AI_STYLE || '').trim() || DEFAULT_STYLE;
const seed = env.AI_SEED && /^\d+$/.test(env.AI_SEED) ? env.AI_SEED : '';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const out = env.AI_OUT || path.join('ai-art', stamp);
const root = process.cwd();

/** 程式繪製的殭屍：輸出成 PNG（不含腳下光圈） */
async function zombieSources(spec) {
  const { zombieSvg, ENEMY_ART } = await import('../src/ui/zombieArt.js');
  const { ZSPECIES_KEYS } = await import('../src/config/zombiePen.js');
  const all = [...new Set([...ZSPECIES_KEYS, ...Object.values(ENEMY_ART)])];
  const want = spec ? spec.split('+').map((x) => x.trim()).filter(Boolean) : all;
  const bad = want.filter((k) => !all.includes(k));
  if (bad.length) throw new Error(`沒有這種殭屍：${bad.join('、')}（可用：${all.join('、')}）`);
  return want.map((k) => ({
    rel: `殭屍 ${k}（src/ui/zombieArt.js）`,
    name: `zombie-${k}`,
    load: async () => sharp(Buffer.from(zombieSvg(k, 480, 'none').replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')), { density: 144 }).png().toBuffer(),
  }));
}

/** 列出要處理的圖片（殭屍或專案內的圖片檔） */
async function listSources() {
  const items = (env.AI_SOURCE || 'zombies').split(',').map((s) => s.trim()).filter(Boolean);
  const files = [];
  for (const it of items) {
    const z = /^zombies?(?::(.*))?$/i.exec(it);
    if (z) { files.push(...(await zombieSources(z[1]))); continue; }
    const abs = path.resolve(root, it);
    if (!abs.startsWith(root + path.sep)) throw new Error(`路徑必須在專案內：${it}`);
    if (!fs.existsSync(abs)) throw new Error(`找不到：${it}`);
    if (fs.statSync(abs).isDirectory()) {
      fs.readdirSync(abs).filter((f) => EXT.test(f)).sort().forEach((f) => files.push(fileSource(path.join(abs, f))));
    } else if (EXT.test(abs)) files.push(fileSource(abs));
  }
  return files.filter((f, i) => files.findIndex((x) => x.name === f.name) === i);
}

function fileSource(abs) {
  return { rel: `\`${path.relative(root, abs)}\``, name: path.basename(abs).replace(EXT, ''), load: async () => fs.readFileSync(abs) };
}

const round16 = (n) => Math.max(256, Math.min(1920, Math.round(n / 16) * 16));

/** 輸入圖：透明底鋪上淺灰底、縮到小於 512x512，轉成 PNG */
async function prepInput(file) {
  const meta = await sharp(file).metadata();
  const buf = await sharp(file)
    .flatten({ background: '#e6e6e6' })
    .resize({ width: MAX_IN, height: MAX_IN, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
  return { buf, w: meta.width, h: meta.height };
}

/** 呼叫 Workers AI；錯誤訊息只輸出 API 回傳的錯誤內容，不含網址與金鑰 */
async function run(input, w, h) {
  const form = new FormData();
  form.append('prompt', `Redraw image 0 as the same subject with the same composition, camera angle, silhouette and colors, but in this style: ${style}. Keep it a single game asset centered on a plain solid light gray background, no text, no frame.`);
  form.append('input_image_0', new Blob([input], { type: 'image/png' }), 'input.png');
  form.append('width', String(w));
  form.append('height', String(h));
  if (seed) form.append('seed', seed);
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${MODEL}`;
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 不是 JSON */ }
    if (res.ok && json?.success !== false && json?.result?.image) return Buffer.from(json.result.image, 'base64');
    const msg = json?.errors?.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('；') || `HTTP ${res.status}`;
    if (res.status === 429 || res.status >= 500) {
      console.warn(`  第 ${i + 1} 次失敗（${msg}），稍後重試`);
      await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
      continue;
    }
    throw new Error(msg);
  }
  throw new Error('重試 3 次仍失敗');
}

let files = [];
try { files = (await listSources()).slice(0, count); } catch (e) { console.error(e.message); process.exit(1); }
if (!files.length) { console.error('沒有可處理的圖片'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
console.log(`模型 ${MODEL}｜${files.length} 張｜輸出 ${out}`);
const rows = [];
let ok = 0;
for (const src of files) {
  const { rel, name } = src;
  try {
    const file = await src.load();
    const { buf, w, h } = await prepInput(file);
    const k = size / Math.max(w, h);
    const ow = round16(w * k);
    const oh = round16(h * k);
    console.log(`- ${rel}（${w}x${h} → ${ow}x${oh}）`);
    const img = await run(buf, ow, oh);
    const ext = img[0] === 0x89 ? 'png' : img[0] === 0xff ? 'jpg' : 'webp';
    fs.writeFileSync(path.join(out, `${name}.ai.${ext}`), img);
    await sharp(file).png().toFile(path.join(out, `${name}.orig.png`));
    rows.push(`| ${rel} | <img src="${name}.orig.png" width="200"> | <img src="${name}.ai.${ext}" width="200"> |`);
    ok += 1;
  } catch (e) {
    console.error(`  ✗ ${rel}：${e.message}`);
    rows.push(`| ${rel} | 失敗 | ${String(e.message).replace(/\|/g, '/')} |`);
  }
}
fs.writeFileSync(path.join(out, 'README.md'), `# AI 美化結果（${stamp}）

- 模型：\`${MODEL}\`
- 風格：${style}
- 輸出長邊：${size}px${seed ? `｜種子：${seed}` : ''}
- 成功 ${ok} / ${files.length} 張；原圖未修改

| 原檔 | 原圖 | 美化後 |
|---|---|---|
${rows.join('\n')}
`);
console.log(`完成：成功 ${ok} / ${files.length}`);
if (!ok) process.exit(1);
