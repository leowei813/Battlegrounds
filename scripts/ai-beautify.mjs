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
 *              concept:walker        不用現有圖片，直接依文字設定重新設計（可用 + 指定多種）
 *   AI_STYLE 也可以填 presets（4 種預設畫風各一張）、A,C（指定預設）或多組自訂風格（用 || 分隔），每種風格各出一張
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

/** 可用模型：klein 可帶參考圖並指定尺寸；schnell 只收文字描述、固定輸出正方形 */
const MODELS = { klein: '@cf/black-forest-labs/flux-2-klein-4b', schnell: '@cf/black-forest-labs/flux-1-schnell' };
const MODEL_KEY = (process.env.AI_MODEL || 'klein').trim();
const MODEL = MODELS[MODEL_KEY];
if (!MODEL) { console.error(`沒有這個模型：${MODEL_KEY}（可用 ${Object.keys(MODELS).join('、')}）`); process.exit(1); }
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
/** 目前遊戲地圖圖示的畫風（G、H 用；H 另外附上地圖圖示當風格參考圖） */
const GAME_STYLE = 'isometric 2.5D casual strategy game icon art, thick rounded dark charcoal outline around the whole silhouette, flat two-tone cel shading with lighter top-facing surfaces and darker side surfaces, clean saturated colors, simple bold readable shapes, soft rounded organic forms (not blocky, not voxel), small soft contact shadow, readable at small icon size';
const REF_STYLES = new Set(['H']);

/** 預設畫風（重新設計用） */
const STYLE_PRESETS = {
  A: ['手繪厚塗', 'stylized hand-painted 3D game character, chunky exaggerated proportions, thick painterly textures, soft rim light, vibrant saturated colors, polished mobile strategy game splash art quality'],
  B: ['美式漫畫', 'bold western comic book illustration, heavy black ink outlines, flat cel shading with halftone accents, punchy limited palette, dynamic graphic poster look'],
  C: ['黑暗寫實', 'dark gritty semi-realistic concept art, detailed anatomy and torn clothing, dramatic low-key lighting, muted desaturated palette with sickly green accents, AAA horror game character sheet quality'],
  D: ['可愛Q版', 'cute chibi vector game character, big head small body, rounded shapes, clean smooth outlines, soft gradient shading, bright friendly colors, sticker style, funny rather than scary'],
  E: ['日式動畫', 'Japanese anime illustration, crisp clean lineart, two-tone cel shading with sharp shadow edges, expressive eyes, vivid colors, polished anime game character key art'],
  G: ['遊戲同款', GAME_STYLE],
  H: ['遊戲同款＋參考圖', GAME_STYLE],
  F: ['日式彩色漫畫', 'full-color Japanese manga illustration, bold expressive ink lineart with subtle screentone texture, vibrant colors with cel shading, dramatic horror manga atmosphere, colored manga cover art quality'],
};
const styleIn = (env.AI_STYLE || '').trim();
const styles = !styleIn ? [['default', DEFAULT_STYLE]]
  : /^presets?$/i.test(styleIn) ? Object.entries(STYLE_PRESETS).filter(([k]) => 'ABCD'.includes(k)).map(([k, [, v]]) => [k, v])
    : /^[A-H](\s*,\s*[A-H])*$/i.test(styleIn) ? styleIn.toUpperCase().split(',').map((k) => [k.trim(), STYLE_PRESETS[k.trim()][1]])
      : styleIn.split('||').map((v, i) => [`S${i + 1}`, v.trim()]).filter(([, v]) => v);
const styleName = (k) => (STYLE_PRESETS[k] ? `${k} ${STYLE_PRESETS[k][0]}` : k);
const style = styles.map(([, v]) => v).join(' / ');

/** 重新設計用的殭屍設定（只描述角色，不參考現有圖片） */
const CONCEPTS = {
  // 小瑪莉（末日血腥風）：ui-＝介面底圖、sym-＝圖案
  'ui-slot-room': 'interior of an abandoned underground casino after the zombie apocalypse, collapsed ceiling, cracked concrete walls covered with dried dark blood splatters and bloody hand prints, broken slot machines and overturned card tables in the shadows on both sides, a single dim red emergency light glowing from above, hanging cables, fog, rubble on the floor, the center is dark and empty',
  'ui-slot-metal': 'flat front view of a heavily rusted and scratched dark steel panel filling the whole image edge to edge, peeling paint, dents, bullet holes, rivets along the edges, dried dark red blood splatters and drips concentrated near the top edge and the corners, a smeared bloody hand print in the lower right corner, the center is plain and dark',
  'ui-slot-sign': 'flat front view of a broken casino marquee sign made of torn rusty metal, wide horizontal empty plate in the middle, barbed wire wrapped around it, several smashed light bulbs along the border and only a few still glowing dim orange, blood dripping from the bottom edge, a cracked zombie skull mounted at the left end and another at the right end',
  'sym-gold': 'a stack of three scratched gold bars smeared with dark blood',
  'sym-gren': 'a battered military hand grenade with rust, scratches and dark blood stains',
  'sym-radio': 'a broken old military field radio with a bent antenna, cracked dial glowing faint amber, blood splatter',
  'sym-med': 'a dented white metal first aid box with a red cross, dirty, bloody hand print on it',
  'sym-ammo': 'four worn brass rifle bullets standing together tied with a dirty bandage strip, blood drops',
  'sym-fuel': 'a single upright rectangular military metal jerry can for gasoline, faded red paint, flat wide sides with an embossed X, three parallel carry handles on top and a short pouring spout with cap at the corner, dents, rust, dark oil drips and dried blood splatters',
  'sym-band': 'a roll of dirty torn bandage soaked with blood',
  'sym-can': 'a dented rusty opened tin food can with a jagged lid and peeling label',
  'sym-zombie': 'a snarling rotten zombie head facing front, grey green torn skin, exposed skull and teeth, glowing red eyes, blood around the mouth',
  'sym-lucky': 'a severed grey zombie hand holding a glowing green four leaf clover',
  'sym-card': 'a worn torn playing card with a purple glowing skull emblem, burnt edges and blood stains',
  wb0: 'a cartoon undead skeleton king boss, big cracked bone skull with glowing red eye sockets and a jagged rusty gold crown, tattered dark red royal cape, bony body in broken black iron armor, holding a huge long rusty broadsword in both hands raised in front, menacing commanding pose',
  wb1: 'a cartoon colossus zombie boss, towering giant zombie with grey-green rotting skin partly covered by cracked mossy stone armor slabs on shoulders, chest and arms like a living statue, glowing red eyes, big jaw with broken teeth, huge stone fists, heavy stomping pose',
  wb2: 'a cartoon demon zombie boss, dark red rotting skin, two curved black horns, glowing orange eyes, wide fanged grin, torn black loincloth, long clawed hands, hunched aggressive pose',
  wb3: 'a giant zombie gorilla boss, rotting grey fur with patches of exposed green skin, glowing red eyes, huge fists knuckles on the ground, open roaring mouth with fangs, scars across chest, powerful hunched ape pose',
  wb4: 'a cartoon zombie octopus mother boss, a big round rotting purple-grey head with glowing green spots and two angry glowing yellow eyes, a wide mouth with sharp teeth, six long curling octopus arms with suckers spread around it, slimy green drips',
  wb5: 'a giant cartoon zombie dinosaur boss, rotting grey-green scaly skin, exposed rib bones on its side, glowing red eyes, big jaws full of teeth, small arms, stomping forward',
  wb6: 'a cartoon zombie spider queen boss, large dark purple spider body with eight long legs, a rotting grey-green zombie woman upper body with long black hair and a tiny crown, glowing red eyes, fanged mouth',
  wb7: 'a cartoon zombie eyeball boss, a big floating rotting grey-green fleshy eyeball with red veins and stitched patches, one giant glowing red eye with a slit pupil, heavy droopy eyelid, small bone spikes on top, several long dangling octopus-like arms below',
  'scene-arena1': 'an ancient crumbling stone colosseum fighting pit at night, cracked blood stained flagstones, a round rusty iron skull emblem in the exact center of the floor, tall weathered stone wall with iron portcullis gates, torn red skull banners, burning torches, packed dark stands full of shadowy cheering crowd silhouettes',
  'scene-arena2': 'a post-apocalyptic scrap metal thunderdome fighting pit at night, floor of riveted rusty steel plates and dirt with blood stains, a round steel hatch with a skull in the exact center of the floor, surrounding wall welded from car wrecks, corrugated sheets, chain-link fence and barbed wire, burning oil drums, harsh spotlights, packed dark stands full of shadowy crowd silhouettes',
  'scene-arena3': 'an underground abandoned sewer reservoir turned into a fighting pit, cracked wet concrete floor with blood pools and puddles, a round iron drain grate with a skull in the exact center of the floor, circular concrete wall with large rusty pipes, hanging chains, bloody hand prints and barred tunnels, dim red emergency lights and green toxic glow, dark balconies full of shadowy crowd silhouettes',
  scene1: 'a zombie defense battlefield in daylight: lower-left corner is a fortified military base with a long concrete and sandbag defense wall running diagonally, green army tents, a helipad and a radar dish; the middle is a wide open flat dirt and grass field with a faint square tile grid for building turrets; upper-right is a cracked asphalt road leading out of a ruined overgrown city with broken buildings and abandoned cars where the horde will come from',
  scene2: 'a zombie defense battlefield at sunset with warm orange sky light: lower-left corner is a fortified military base behind a long diagonal concrete wall with barbed wire, sandbags, watchtowers, tents and a helipad; the middle is a wide empty muddy field with a faint square tile grid; upper-right is a burning ruined city street with wrecked cars, smoke and red glow where the horde will come from',
  scene3: 'a zombie defense battlefield at night lit by moonlight and searchlights: lower-left corner is a fortified military base behind a long diagonal concrete wall with floodlights, sandbags, watchtowers, tents and a helipad; the middle is a wide empty dark grass field with a faint glowing square tile grid; upper-right is a foggy ruined city with dark broken buildings, toxic green mist and abandoned cars where the horde will come from',
  'scene-zr-straight': 'top-down view, flat orthographic top-down view from directly above with no perspective and no isometric angle, the race track runs perfectly horizontally from the left edge to the right edge of the image and fills the middle, a straight cracked asphalt highway with faded white dashed lane lines, a checkered finish line across the track near the right edge, rusty guard rails, dry grass and traffic cones along the top and bottom edges',
  'scene-zr-long': 'top-down view of a zombie race track: a long dusty dirt country road running left to right across a dry wasteland, tire tracks, distance marker posts and dead shrubs along the top and bottom edges, a checkered finish line near the right edge',
  'scene-zr-obstacle': 'top-down view of a zombie race track: a junkyard obstacle course running left to right, gravel ground with scattered small tires, wooden planks and puddles, stacked crates, barricades and scrap metal piles along the top and bottom edges, a checkered finish line near the right edge',
  'scene-zr-chaos': 'top-down view, flat orthographic top-down view from directly above with no perspective and no isometric angle, the race track runs perfectly horizontally from the left edge to the right edge of the image and fills the middle, a ruined city plaza with broken grey paving stones, cracks and small rubble, a checkered finish line across the track near the right edge, burning barrels, broken fences and graffiti walls along the top and bottom edges',
  'scene-zr-night': 'top-down view, flat orthographic top-down view from directly above with no perspective and no isometric angle, the race track runs perfectly horizontally from the left edge to the right edge of the image and fills the middle, a dark city street at night with wet asphalt and white dashed lane lines, a checkered finish line across the track near the right edge, street lamps casting round pools of warm light, sidewalks and dark rooftops along the top and bottom edges, dark blue moody lighting',
  'fac-mg-1': 'a simple lv1 machine gun turret: a big black heavy machine gun with a long barrel and a curved ammo belt, mounted on a small wooden swivel stand, a few sandbags around the base, the gun is the main large clearly visible part',
  'fac-mg-2': 'a machine gun turret emplacement with a mounted heavy machine gun and ammo belt, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-mg-3': 'a machine gun turret emplacement with a mounted heavy machine gun and ammo belt, an elite lv3 military version with polished dark steel armor, warning stripes, glowing indicator lights and a concrete base',
  'fac-fire-1': 'a flamethrower turret with fuel tanks and a nozzle with a small pilot flame, a makeshift lv1 version built from scrap wood, sandbags and rusty parts',
  'fac-fire-2': 'a flamethrower turret with fuel tanks and a nozzle with a small pilot flame, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-fire-3': 'an elite lv3 military flamethrower turret: armored dark steel turret with a wide nozzle shooting a big bright orange and yellow flame jet forward, red fuel tanks with warning stripes on the back, concrete base',
  'fac-light-1': 'a tall searchlight tower with a big round spotlight casting a light beam, a makeshift lv1 version built from scrap wood, sandbags and rusty parts',
  'fac-light-2': 'a tall searchlight tower with a big round spotlight casting a light beam, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-light-3': 'a tall searchlight tower with a big round spotlight casting a light beam, an elite lv3 military version with polished dark steel armor, warning stripes, glowing indicator lights and a concrete base',
  'fac-spike-1': 'a spike trap patch of ground with rows of sharp metal spikes and barbed wire, a makeshift lv1 version built from scrap wood, sandbags and rusty parts',
  'fac-spike-2': 'a spike trap patch of ground with rows of sharp metal spikes and barbed wire, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-spike-3': 'a spike trap patch of ground with rows of sharp metal spikes and barbed wire, an elite lv3 military version with polished dark steel armor, warning stripes, glowing indicator lights and a concrete base',
  'fac-mine-1': 'a minefield patch of dirt with several buried landmines and small warning flags, a makeshift lv1 version built from scrap wood, sandbags and rusty parts',
  'fac-mine-2': 'a minefield patch of dirt with several buried landmines and small warning flags, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-mine-3': 'a minefield patch of dirt with several buried landmines and small warning flags, an elite lv3 military version with polished dark steel armor, warning stripes, glowing indicator lights and a concrete base',
  'fac-fence-1': 'an electric fence section with metal posts, wires and crackling blue sparks, a makeshift lv1 version built from scrap wood, sandbags and rusty parts',
  'fac-fence-2': 'an electric fence section with metal posts, wires and crackling blue sparks, an upgraded lv2 version reinforced with riveted steel plates, sandbags and a sturdier base',
  'fac-fence-3': 'an electric fence section with metal posts, wires and crackling blue sparks, an elite lv3 military version with polished dark steel armor, warning stripes, glowing indicator lights and a concrete base',
  'base-radar': 'a military radar station: a small concrete bunker with a huge white rotating radar dish antenna on a tall metal lattice mast on top, cables and a satellite dish, army green colors',
  'base-heli': 'a military helipad: a square concrete landing pad with a big bold white letter H painted in a circle, a small green military helicopter with rotor blades parked on it, landing lights on the corners',
  'base-ammo': 'a military ammunition depot bunker with stacked ammo crates outside',
  'base-eng': 'a military engineering workshop: an open-sided green army canvas shelter over a workbench with a vise, saws and welding sparks, a stack of wooden planks and steel beams, a yellow tool cart and a small yellow crane arm beside it',
  walker: 'a classic shambling zombie in a torn dirty office shirt and tie, greenish rotting skin, arms reaching forward, slow limping walk',
  infected: 'a zombie wearing a torn grey hoodie with the hood down and ripped jeans, rotting grey-green face and hands with dark veins, glowing red eyes, snarling open mouth showing teeth, dirty bandage wrapped around one forearm, staggering forward with both arms reaching out',
  tank: 'a huge hulking undead zombie brute, massive swollen grey-green rotting muscles with dark veins and stitched scars, small head sunk between shoulders, glowing red eyes, slack jaw with broken teeth, torn construction worker overalls with one strap snapped, heavy stomping stance with giant fists',
  berserker: 'a furious zombie wearing a torn dark red tank top and ripped black shorts, grey-green rotting skin with dark veins, spiky wild black hair, glowing yellow eyes, snarling mouth showing sharp teeth, long claw-like fingernails, muscular arms, charging forward in an angry sprint',
  climber: 'a lanky long-limbed undead zombie crawling on all fours, thin stretched grey-green rotting body with visible ribs, long bony clawed fingers and toes, sunken glowing yellow eyes, wide grinning mouth with sharp teeth, torn teal shirt, crouched ready to leap',
  night: 'a night stalker undead zombie, gaunt grey-green rotting body, bat-like torn ears, glowing cyan eyes, long fangs in a decayed mouth, ragged tattered purple cloak hanging like broken wings, long bony clawed fingers, crouched creeping pose',
  mutant: 'a cartoon mutant zombie, purple-grey rotting skin with glowing green spots, a lumpy oversized head bump, one huge oversized mutated arm much bigger than the other, empty glowing green eyes, crooked open mouth, torn rags, shambling pose',
  armored: 'an armored zombie wearing a dented riot helmet and police body armor plates, grey-green skin, red glowing eyes',
  exploder: 'a bloated undead zombie with rotting grey-green skin, glowing yellow sunken eyes, drooling mouth with broken teeth, a huge swollen belly glowing orange from inside with cracked skin and bubbling pustules, ragged torn shirt barely covering it, shambling forward with arms out',
  screamer: 'an undead zombie woman screaming, rotting grey-green skin, long tangled black hair, sunken glowing white eyes, jaw stretched unnaturally wide open showing rotten teeth, torn faded pink dress with dirt stains, bony arms, sound wave rings around her head',
  breaker: 'a hulking undead zombie dragging a heavy rusty sledgehammer, rotting grey-green skin with exposed wounds, blank glowing white eyes, slack jaw with exposed teeth, shredded bloody work clothes, hunched lumbering zombie walk',
};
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

/** 重新設計：不用現有圖片 */
function conceptSources(spec) {
  const all = Object.keys(CONCEPTS);
  const want = spec ? spec.split('+').map((x) => x.trim()).filter(Boolean) : all;
  const bad = want.filter((k) => !CONCEPTS[k]);
  if (bad.length) throw new Error(`沒有這種殭屍設定：${bad.join('、')}（可用：${all.join('、')}）`);
  return want.map((k) => ({ rel: `重新設計 ${k}`, name: `concept-${k}`, concept: CONCEPTS[k] }));
}

/** 殭屍動作姿勢：pose:walker+tank 或 pose:walker.bite，以現有殭屍圖為參考，保持同一個角色 */
const POSES = {
  stepA: 'mid-stride walking to the right, the near leg stretched far forward with heel touching the ground, the far leg stretched far back pushing off with the toes, wide open legs, body leaning forward, near arm swung back and far arm reaching forward',
  stepB: 'mid-stride walking to the right, the far leg stretched far forward, the near leg stretched far back pushing off with the toes, wide open legs, body leaning forward, near arm reaching forward and far arm swung back',
  bite: 'lunging attack to the right, upper body thrown forward, both arms stretched out forward with clawed hands grabbing, head pushed forward with the mouth wide open biting',
  rig: 'side view walking to the right in a wide open stride like a cutout puppet: near arm hanging diagonally backwards to the lower left away from the torso, far arm reaching diagonally forward to the lower right away from the torso, front leg stretched forward, rear leg stretched backward, clear empty background gaps between both arms and the torso and between both legs, both hands and both feet fully visible, nothing held in the hands, no limb overlapping another limb',
  dead: 'dead and defeated, collapsed lying flat on its back on the ground, full body horizontal, limbs limp and spread, eyes closed, head on the left and feet on the right',
};
/** 固定配色（避免換姿勢時膚色跑掉） */
const POSE_LOOK = {
  walker: 'green skin, cream shirt, red tie, dark grey pants', infected: 'grey-green skin, grey hoodie with the hood up, blue jeans, red eyes', tank: 'dull stone grey skin, never green, dark navy overalls, red eyes',
  berserker: 'grey-green skin, spiky black hair, dark red tank top, black shorts, yellow eyes', climber: 'pale bone colored skin, teal shirt, dark pants, yellow eyes', night: 'grey-green skin, pointed ears, ragged purple cloak, cyan eyes',
  mutant: 'lavender purple skin with glowing green spots, big green eyes, ragged green shorts', armored: 'grey-green skin, light grey steel helmet and chest armor, grey pants, red eyes', exploder: 'grey-green skin, dark grey torn shirt, huge round glowing orange cracked belly, yellow eyes',
  screamer: 'grey-green skin, long black hair, faded pink dress, white eyes, no sound rings', breaker: 'grey-green skin, rust orange torn shirt, grey pants, white eyes',
};
/** 爬行的殭屍用自己的姿勢 */
const POSE_OWN = {
  climber: {
    rig: 'strict side view prowling to the right on hands and feet like a stalking big cat: body horizontal, BOTH KNEES LIFTED HIGH OFF THE GROUND, only palms and feet touch the ground, all four limbs clearly separated and fully visible: near front arm reaching forward to the right, far front arm angled backward under the chest, near rear leg stretched backward to the left with thigh, knee, shin and foot all visible, far rear leg stepping forward under the belly, head raised looking right, clear empty background gaps between all limbs',
    stepA: 'crawling fast on all fours to the right, near arm reaching far forward, near leg pulled up under the belly, far arm pushed back, far leg stretched back',
    stepB: 'crawling fast on all fours to the right, near arm pushed back under the chest, near leg stretched far back, far arm reaching far forward, far leg pulled up',
    bite: 'pouncing leap attack to the right, body stretched in the air, both clawed arms stretched forward, mouth wide open',
  },
  night: { pass: 'walking hunched to the right at the passing moment, both legs close together under the body, one knee slightly lifted, arms hanging down in front' },
  breaker: { rig: 'side view walking to the right in a wide open stride like a cutout puppet, carrying NO weapon and NO hammer, both hands empty: near arm hanging diagonally backwards to the lower left with an empty closed fist, far arm (exactly one arm, one hand) reaching diagonally forward to the lower right with an open hand, front leg stretched forward, rear leg stretched backward, clear empty background gaps between arms, torso and legs', bite: 'swinging the big sledgehammer down in front to the right with both hands, hammer head at the lower right, mouth wide open, all arms fully colored grey-green' },
  berserker: { pass: 'running to the right, both legs together under the body at the passing moment, one knee lifted, the other foot flat on the ground, arms bent close to the body' },
};
function poseSources(spec) {
  const out2 = [];
  (spec || '').split('+').map((x) => x.trim()).filter(Boolean).forEach((w) => {
    const [k, one] = w.split('.');
    const f = path.join(root, 'src', 'assets', 'zombies', `${k}.webp`);
    if (!/^\w+$/.test(k) || !fs.existsSync(f)) throw new Error(`沒有這個殭屍或姿勢：${w}（姿勢：${Object.keys(POSES).join('、')}）`);
    const set = { ...POSES, ...POSE_OWN[k] };
    if (one && !set[one]) throw new Error(`沒有這個姿勢：${w}`);
    (one ? [one] : Object.keys(set)).forEach((q) => out2.push({ rel: `殭屍 ${k} ${q}`, name: `concept-pose-${k}-${q}`, concept: { pose: set[q], file: f, look: (POSE_LOOK[k] || 'same colors') + (k === 'breaker' && q !== 'rig' ? ', holding a big sledgehammer in both hands' : '') } }));
  });
  return out2;
}

/** 裝備、武器、道具、車具：items:rifle+smg（群組）或 items:ak47+deagle（單件），描述在 scripts/ai-items.txt */
function itemSources(spec) {
  const list = [];
  let g = '';
  fs.readFileSync(path.join(root, 'scripts', 'ai-items.txt'), 'utf8').split('\n').forEach((l) => {
    const h = /^\[(\w+)\]/.exec(l);
    const m = /^(\w+): (.+)$/.exec(l);
    if (h) [, g] = h;
    else if (m) list.push({ g, k: m[1], d: m[2] });
  });
  const want = (spec || '').split('+').map((x) => x.trim()).filter(Boolean);
  const bad = want.filter((w) => !list.some((x) => x.g === w || `${x.g}.${x.k}` === w || x.k === w));
  if (!want.length || bad.length) throw new Error(`沒有這個道具或群組：${bad.join('、') || '（未填）'}（群組：${[...new Set(list.map((x) => x.g))].join('、')}）`);
  return list.filter((x) => want.some((w) => x.g === w || `${x.g}.${x.k}` === w || x.k === w))
    .map((x) => ({ rel: `${x.g} ${x.k}`, name: `concept-item-${x.g}-${x.k}`, concept: { d: x.d, group: x.g } }));
}

/** 列出要處理的圖片（殭屍或專案內的圖片檔） */
async function listSources() {
  const items = (env.AI_SOURCE || 'zombies').split(',').map((s) => s.trim()).filter(Boolean);
  const files = [];
  for (const it of items) {
    const c = /^concepts?(?::(.*))?$/i.exec(it);
    if (c) { files.push(...conceptSources(c[1])); continue; }
    const po = /^pose:(.*)$/i.exec(it);
    if (po) { files.push(...poseSources(po[1])); continue; }
    const im = /^items:(.*)$/i.exec(it);
    if (im) { files.push(...itemSources(im[1])); continue; }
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
/** 風格參考圖：用遊戲程式畫出幾個地圖地點圖示拼成一張（小於 512x512） */
let refCache = null;
async function styleRef() {
  if (refCache) return refCache;
  const { poiIconSvg } = await import('../src/map/poiIcons.js');
  const use = ['hospital', 'military', 'supermarket', 'school', 'police', 'residential'];
  const tiles = await Promise.all(use.map((t) => sharp(Buffer.from(poiIconSvg(t, 'large', { px: 160 })))
    .resize(160, 160, { fit: 'contain', background: '#e6e6e6' }).flatten({ background: '#e6e6e6' }).png().toBuffer()));
  refCache = await sharp({ create: { width: 500, height: 340, channels: 3, background: '#e6e6e6' } })
    .composite(tiles.map((b, i) => ({ input: b, left: (i % 3) * 165 + 5, top: Math.floor(i / 3) * 165 + 5 }))).png().toBuffer();
  fs.writeFileSync(path.join(out, 'style-ref.png'), refCache);
  return refCache;
}

async function run(input, w, h, st, concept, ref = null, scene = false, prop = false, look = '', arena = false) {
  const form = new FormData();
  if (concept && prop) {
    form.append('prompt', `Original isometric game building asset: ${concept}. ${ref ? 'Draw it in the exact same art style as image 0 (same outline thickness, same flat two-tone shading, same color saturation and isometric 2.5D look). ' : ''}Art style: ${st}. A single object only, seen from the same isometric angle as image 0, centered, sitting on a small patch of ground, plain solid light gray background, no characters, no text, no frame.`);
    if (ref) form.append('input_image_0', new Blob([ref], { type: 'image/png' }), 'style.png');
  } else
  if (arena) {
    form.append('prompt', `Image 0 is the layout guide. Repaint it as a completely new, highly detailed background: ${concept}. Keep exactly the same camera angle, the same large oval floor with the same position, size and flat perspective, the wall ring around it and the stands behind it. The floor stays wide open and mostly empty, only a few small props near the wall. Art style: ${st}, thick black ink outlines, rich texture, dramatic lighting on the floor. No fighters, no zombies on the floor, no text, no letters, no UI, no frame.`);
    form.append('input_image_0', new Blob([ref], { type: 'image/png' }), 'layout.png');
  } else if (concept && scene && /top-down/.test(concept)) {
    // 正俯視場景：不帶斜角參考圖，畫風去掉 2.5D 斜角描述
    const flat = st.replace(/isometric 2\.5D /g, '').replace(/lighter top-facing surfaces and darker side surfaces/g, 'subtle soft shading');
    form.append('prompt', `Original 2D game background, ${concept}. Art style: ${flat}, thick dark outlines, flat colors. Seen straight down from directly above like a map, orthographic, no perspective, no 3D side walls visible, no isometric angle. The track is a wide horizontal band crossing the entire image from the left edge to the right edge. No characters, no zombies, no people, no text, no UI, no frame.`);
  } else if (concept && look === 'ui') {
    form.append('prompt', `Original 2D game user interface background art: ${concept}. Art style: ${st}, thick dark ink outlines, gritty grunge, desaturated grey and brown palette with deep blood red accents, very dark and oppressive horror mood. No characters, no text, no letters, no numbers.`);
  } else if (concept && look === 'pose') {
    form.append('prompt', `Image 0 is the character. Draw exactly the same character again (same face, same head shape, same skin color, same clothes and colors, same body proportions: ${concept.look}; same thick outline and flat two-tone cel shading), only the pose changes: ${concept.pose}. Single character, full body completely visible, same scale, three-quarter view facing right, plain solid light gray background, no shadow, no text, no frame.`);
    form.append('input_image_0', new Blob([await sharp(concept.file).flatten({ background: '#dcdcdc' }).resize({ height: 500 }).png().toBuffer()], { type: 'image/png' }), 'character.png');
  } else if (concept && look === 'item') {
    const g = concept.group;
    // 弓弩與機槍另外說明外形，避免被畫成步槍
    const view = g === 'pet' ? 'a single animal, three-quarter front view, friendly game mascot proportions with a slightly large head' : g === 'facility' || g === 'defense' ? 'single small building or structure, isometric three-quarter view from above, compact and chunky with large simple shapes, only a tiny base under it' : g === 'crossbow' ? (/crossbow/.test(concept.d) ? 'medieval style crossbow seen from a high three-quarter angle, the wide horizontal bow limbs and the taut string at the front are the biggest and most visible part, a pointed arrow bolt lies on top, no gun barrel, no magazine, not a rifle' : 'archery bow standing upright, tall curved limbs with a visible string, an arrow across it, no gun parts at all') : g === 'lmg' ? 'side view with the muzzle pointing right, big heavy machine gun, long thick barrel, open bipod legs under the barrel, the ammo feed described above is large and clearly visible, not an assault rifle, no curved AK magazine' : /^(pistol|smg|shotgun|rifle|sniper)$/.test(g) ? 'exact flat side profile view with the muzzle pointing right, the whole weapon visible from stock to muzzle' : g === 'vehicle' ? 'three-quarter side view facing right, whole vehicle visible' : g === 'melee' ? 'shown diagonally from lower left to upper right' : 'front three-quarter view';
    form.append('prompt', `Original game inventory icon: ${concept.d}. ${view}. Art style: ${st}, thick black ink outline around the whole silhouette, worn and scratched post-apocalyptic survivor gear, clearly distinct main colors, bright enough to read on a dark background, readable at very small size. A single item only with nobody wearing or holding it, centered, fills most of the frame, plain solid light gray background, no shadow on the ground, no text, no letters, no numbers, no logo, no frame.`);
  } else if (concept && look === 'sym') {
    form.append('prompt', `Original game icon: ${concept}. Art style: ${st}, thick black ink outline around the whole silhouette, gritty worn post-apocalyptic horror look, dirty desaturated colors with deep blood red accents, strong contrast, readable at small size. A single object only, front three-quarter view, centered, fills most of the frame, plain solid light gray background, no shadow on the ground, no text, no letters, no frame.`);
  } else if (concept && scene) {
    form.append('prompt', `Original game battlefield background scene: ${concept}. ${ref ? 'Draw it in the exact same art style as image 0 (same outline thickness, same flat two-tone shading, same color saturation and isometric 2.5D look). ' : ''}Art style: ${st}. ${/top-down/.test(concept) ? 'Wide landscape top-down view, the middle area left clear and evenly textured for racing lanes' : 'Wide landscape isometric diorama seen from above at 45 degrees'}, no characters, no zombies, no people, no text, no UI, no frame.`);
    if (ref) form.append('input_image_0', new Blob([ref], { type: 'image/png' }), 'style.png');
  } else if (concept && ref) {
    form.append('prompt', `Original game character design: ${concept}. Draw it in the exact same art style as image 0 (same outline thickness, same flat two-tone shading, same color saturation and isometric 2.5D look), but as a smooth rounded organic character, not made of blocks. Art style: ${st}. Single character only, full body, three-quarter view facing right, centered, plain solid light gray background, no buildings, no text, no frame.`);
    form.append('input_image_0', new Blob([ref], { type: 'image/png' }), 'style.png');
  } else if (concept) {
    form.append('prompt', `Original game character design: ${concept}. Art style: ${st}. Single character, full body, three-quarter view facing right, centered, plain solid light gray background, no text, no logo, no frame.`);
  } else {
    form.append('prompt', `Redraw image 0 as the same subject with the same composition, camera angle, silhouette and colors, but in this style: ${st}. Keep it a single game asset centered on a plain solid light gray background, no text, no frame.`);
    form.append('input_image_0', new Blob([input], { type: 'image/png' }), 'input.png');
  }
  form.append('width', String(w));
  form.append('height', String(h));
  if (seed) form.append('seed', seed);
  if (MODEL_KEY === 'schnell' && (input || ref)) throw new Error('schnell 模型不支援參考圖，請用 concept 來源');
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${MODEL}`;
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(url, MODEL_KEY === 'schnell'
      ? { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: String(form.get('prompt')).slice(0, 2048), steps: 6, ...(seed ? { seed: Number(seed) } : {}) }) }
      : { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 不是 JSON */ }
    if (res.ok && json?.success !== false && json?.result?.image) return Buffer.from(json.result.image, 'base64');
    const msg = json?.errors?.map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('；') || `HTTP ${res.status}`;
    // 每日額度用完：重試也沒用
    if (/daily free allocation/.test(msg)) throw new Error(msg);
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
console.log(`模型 ${MODEL}｜${files.length} 個來源 × ${styles.length} 種風格｜輸出 ${out}`);
const rows = [];
let ok = 0;
let total = 0;
const multi = styles.length > 1;
for (const src of files) {
  const { rel, name } = src;
  let file = null;
  let buf = null;
  const scene = name.startsWith('concept-scene');
  const arena = name.startsWith('concept-scene-arena'); // 用現有場地圖當構圖參考，場地位置才對得上座標
  const prop = /^concept-(fac|base)-/.test(name);
  const look = /^concept-(ui|sym|item|pose)-/.exec(name)?.[1] || '';
  let ow = round16(/slot-sign/.test(name) ? size * 2.4 : look ? size : scene ? size * 1.6 : prop ? size : size * 0.8);
  let oh = round16(size);
  try {
    if (!src.concept) {
      file = await src.load();
      const p = await prepInput(file);
      buf = p.buf;
      const k = size / Math.max(p.w, p.h);
      ow = round16(p.w * k);
      oh = round16(p.h * k);
      await sharp(file).png().toFile(path.join(out, `${name}.orig.png`));
    }
  } catch (e) {
    console.error(`  ✗ ${rel}：${e.message}`);
    rows.push(`| ${rel} | | 失敗 | ${String(e.message).replace(/\|/g, '/')} |`);
    total += styles.length;
    continue;
  }
  for (const [sk, st] of styles) {
    total += 1;
    const tag = multi ? `.${sk}` : '';
    try {
      console.log(`- ${rel}${multi ? `｜${styleName(sk)}` : ''}（→ ${ow}x${oh}）`);
      const img = await run(buf, ow, oh, st, src.concept, arena ? await sharp(path.join('src', 'assets', 'scenes', 'zarena.webp')).resize(510).png().toBuffer() : src.concept && REF_STYLES.has(sk) ? await styleRef() : null, scene, prop, look, arena);
      const ext = img[0] === 0x89 ? 'png' : img[0] === 0xff ? 'jpg' : 'webp';
      fs.writeFileSync(path.join(out, `${name}${tag}.ai.${ext}`), img);
      rows.push(`| ${rel} | ${styleName(sk)} | ${src.concept ? '（不參考現有圖片）' : `<img src="${name}.orig.png" width="200">`} | <img src="${name}${tag}.ai.${ext}" width="200"> |`);
      ok += 1;
    } catch (e) {
      console.error(`  ✗ ${rel}${multi ? `｜${styleName(sk)}` : ''}：${e.message}`);
      rows.push(`| ${rel} | ${styleName(sk)} | 失敗 | ${String(e.message).replace(/\|/g, '/')} |`);
    }
  }
}
fs.writeFileSync(path.join(out, 'README.md'), `# AI 美化結果（${stamp}）

- 模型：\`${MODEL}\`
- 風格：${styles.map(([k, v]) => `${styleName(k)}：${v}`).join('<br>')}
- 輸出長邊：${size}px${seed ? `｜種子：${seed}` : ''}
- 成功 ${ok} / ${total} 張；原圖未修改

| 來源 | 風格 | 原圖 | 結果 |
|---|---|---|---|
${rows.join('\n')}
`);
console.log(`完成：成功 ${ok} / ${total}`);
if (!ok) process.exit(1);
