/**
 * v18.12：徽章圖示（敵人、職業、工作、研究、事件、時段、每週主題、文明度、地下感染區、屍王、委託、特質、每週目標）
 * v18.13：能力數值、寵物技能、限時事件類型、倖存者狀態
 * 圖案來自 Game-icons.net（CC BY 3.0），外框、底色與漸層為本遊戲繪製。
 */
import { GI_PATHS } from './gameIconsData.js';

const Z = '#558b2f', SP = '#6a1b9a', BO = '#b71c1c', RA = '#455a64';
const PB = '#8d4b2e', PE = '#00796b';
const CL = { warrior: '#e57373', medic: '#81c784', engineer: '#ffb74d', farmer: '#aed581', scout: '#64b5f6' };
/** key → [外框（round/hex/square/shield）, 底色, 圖案, 剪影底色（省略則依底色）, 金框]
 *  或 ['glyph', 圖案顏色, 圖案, 'bronze'|'silver']：v18.13 不加外框，只沿著圖案加粗銅色／銀色框線 */
export const BADGES = {
  // v19.2：地圖右側按鈕
  mapShelter: ['glyph', '#ffb300', 'position-marker', 'bronze'], mapAlert: ['glyph', '#ef5350', 'ringing-bell', 'bronze'], mapLog: ['glyph', '#d7a86e', 'scroll-unfurled', 'bronze'],
  mapChat: ['glyph', '#64b5f6', 'talk', 'bronze'], mapHome: ['glyph', '#66bb6a', 'return-arrow', 'bronze'], mapLegend: ['glyph', '#bcaaa4', 'notebook', 'bronze'],
  enWalker: ['glyph', Z, 'shambling-zombie', 'bronze'], enInfected: ['glyph', Z, 'raise-zombie', 'bronze'], enBerserker: ['glyph', SP, 'brute', 'bronze'], enMutant: ['glyph', SP, 'goo-skull', 'bronze'],
  enNightStalker: ['glyph', SP, 'bat', 'bronze'], enTankBoss: ['glyph', BO, 'gorilla', 'silver'], enWitchBoss: ['glyph', BO, 'witch-face', 'silver'], enGeneralBoss: ['glyph', BO, 'crowned-skull', 'silver'],
  enExploder: ['glyph', SP, 'goo-explosion', 'bronze'], enArmored: ['glyph', SP, 'brutal-helm', 'bronze'], enScreamer: ['glyph', SP, 'screaming', 'bronze'], enBreaker: ['glyph', SP, 'hammer-break', 'bronze'],
  enClimber: ['glyph', SP, 'mountain-climbing', 'bronze'], enRaider: ['glyph', RA, 'bandit', 'bronze'], enRaiderChief: ['glyph', RA, 'pirate-captain', 'silver'],
  clsWarrior: ['glyph', CL.warrior, 'checked-shield', 'bronze'], clsMedic: ['glyph', CL.medic, 'heart-plus', 'bronze'], clsEngineer: ['glyph', CL.engineer, 'gear-hammer', 'bronze'], clsFarmer: ['glyph', CL.farmer, 'farmer', 'bronze'], clsScout: ['glyph', CL.scout, 'spyglass', 'bronze'],
  advTank: ['glyph', CL.warrior, 'heavy-helm', 'silver'], advBerserker: ['glyph', CL.warrior, 'crossed-axes', 'silver'], advSurgeon: ['glyph', CL.medic, 'scalpel', 'silver'], advHerbalist: ['glyph', CL.medic, 'herbs-bundle', 'silver'],
  advDemolition: ['glyph', CL.engineer, 'dynamite', 'silver'], advArchitect: ['glyph', CL.engineer, 'crane', 'silver'], advProducer: ['glyph', CL.farmer, 'factory', 'silver'], advScavenger: ['glyph', CL.farmer, 'backpack', 'silver'],
  advSniper: ['glyph', CL.scout, 'crosshair', 'silver'], advPathfinder: ['glyph', CL.scout, 'eagle-head', 'silver'],
  jobIdle: ['square', '#78909c', 'night-sleep'], jobScavenge: ['square', '#8d6e63', 'magnifying-glass'], jobFarm: ['square', '#7cb342', 'wheat'], jobWorkshop: ['square', '#ff8f00', 'anvil'],
  jobClinic: ['square', '#43a047', 'hospital-cross'], jobGuard: ['square', '#e53935', 'watchtower'], jobRepair: ['square', '#6d4c41', 'hammer-nails'],
  // v18.15：設施（沿圖案加粗框線）
  facWall: ['glyph', '#bc6c4a', 'brick-wall', 'bronze'], facWarehouse: ['glyph', '#c8a165', 'cardboard-box', 'bronze'], facItemStore: ['glyph', '#a1887f', 'wooden-crate', 'bronze'],
  facWatchtower: ['glyph', '#ffe082', 'flashlight', 'bronze'], facFarm: ['glyph', '#d4e157', 'wheat', 'bronze'], facGenerator: ['glyph', '#ffca28', 'power-generator', 'bronze'],
  facLumberMill: ['glyph', '#a1887f', 'wood-pile', 'bronze'], facDormitory: ['glyph', '#7986cb', 'bunk-beds', 'bronze'], facExchange: ['glyph', '#4db6ac', 'shop', 'bronze'],
  facBroadcast: ['glyph', '#4fc3f7', 'radio-tower', 'bronze'], facCellar: ['glyph', '#a1887f', 'cellar-barrels', 'bronze'], facPetHouse: ['glyph', '#ffb74d', 'dog-house', 'bronze'], facZombiePen: ['glyph', '#8bc34a', 'shambling-zombie', 'bronze'],
  facClinic: ['glyph', '#ef5350', 'hospital-cross', 'bronze'], facWorkbench: ['glyph', '#90a4ae', 'anvil-impact', 'bronze'], facRebirth: ['glyph', '#ba68c8', 'dna2', 'bronze'],
  facResearchCenter: ['glyph', '#4dd0e1', 'microscope', 'bronze'],
  // v18.15：防禦設施（沿圖案加粗框線）
  dfnBarricade: ['glyph', '#a1887f', 'barrier', 'bronze'], dfnTrap: ['glyph', '#bcaaa4', 'spiky-pit', 'bronze'], dfnElectricFence: ['glyph', '#ffd54f', 'lightning-arc', 'bronze'],
  dfnMachineGun: ['glyph', '#90a4ae', 'turret', 'bronze'], dfnFlameTower: ['glyph', '#ff8a65', 'flamethrower', 'bronze'], dfnEmTower: ['glyph', '#4fc3f7', 'tesla-coil', 'bronze'],
  dfnWatchPost: ['glyph', '#bcaaa4', 'watchtower', 'bronze'],
  rsWeapons: ['glyph', '#e57373', 'ak47', 'bronze'], rsDefense: ['glyph', '#a1887f', 'defensive-wall', 'bronze'], rsMedical: ['glyph', '#81c784', 'syringe', 'bronze'], rsAgriculture: ['glyph', '#aed581', 'farm-tractor', 'bronze'],
  rsIndustry: ['glyph', '#ffb74d', 'gears', 'bronze'], rsSurvival: ['glyph', '#4db6ac', 'compass', 'bronze'], rsVehicles: ['glyph', '#64b5f6', 'jeep', 'bronze'], rsCrafting: ['glyph', '#bcaaa4', 'toolbox', 'bronze'],
  rsRecruitment: ['glyph', '#ba68c8', 'pocket-radio', 'bronze'], rsTrade: ['glyph', '#ffd54f', 'shaking-hands', 'bronze'],
  weCalm: ['round', '#f9a825', 'sun'], weAcidRain: ['round', '#689f38', 'acid'], weFog: ['round', '#78909c', 'fog'], weHeatWave: ['round', '#e64a19', 'thermometer-hot'],
  weBloodMoon: ['round', '#b71c1c', 'evil-moon'], weSupply: ['round', '#1976d2', 'parachute'], weBlackSale: ['round', '#37474f', 'sunglasses'], weHarvest: ['round', '#f9a825', 'grain-bundle'],
  phDay: ['round', '#f9a825', 'sun'], phDusk: ['round', '#ef6c00', 'sunset'], phNight: ['round', '#283593', 'moon'], phMidnight: ['round', '#1a1a3a', 'night-sky'],
  wkSiege: ['shield', '#558b2f', 'raise-zombie', 0, 1], wkScavenge: ['shield', '#8d6e63', 'light-backpack', 0, 1], wkMarket: ['shield', '#37474f', 'price-tag', 0, 1], wkHarvest: ['shield', '#f9a825', 'grain-bundle', 0, 1],
  wkAirdrop: ['shield', '#1976d2', 'parachute', 0, 1], wkRush: ['shield', '#e64a19', 'running-shoe', 0, 1], wkStealth: ['shield', '#546e7a', 'hooded-figure', 0, 1], wkHunt: ['shield', '#b71c1c', 'hunter-eyes', 0, 1],
  civ0: ['round', '#6d4c41', 'damaged-house', 0, 1], civ1: ['round', '#8d6e63', 'camping-tent', 0, 1], civ2: ['round', '#a1887f', 'huts-village', 0, 1], civ3: ['round', '#00897b', 'village', 0, 1], civ4: ['round', '#00838f', 'greek-temple', 0, 1],
  civ5: ['round', '#1565c0', 'modern-city', 0, 1], civ6: ['round', '#283593', 'tower-bridge', 0, 1], civ7: ['round', '#ef6c00', 'sunrise', 0, 1], civ8: ['round', '#2e7d32', 'globe', 0, 1], civ9: ['round', '#f9a825', 'polar-star', 0, 1],
  sizeSmall: ['square', '#8d6e63', 'camping-tent'], sizeMedium: ['square', '#a1887f', 'huts-village'], sizeLarge: ['square', '#00897b', 'medieval-village-01'], sizeHuge: ['square', '#1565c0', 'castle'],
  dgoHorde: ['square', '#4a148c', 'raise-zombie'], dgoGas: ['square', '#4a148c', 'poison-gas'], dgoDoor: ['square', '#4a148c', 'steel-door'], dgoAmbush: ['square', '#4a148c', 'monster-grasp'], dgoRot: ['square', '#4a148c', 'mushrooms-cluster'],
  dgb5: ['hex', '#6a1b9a', 'ogre', 0, 1], dgb10: ['hex', '#6a1b9a', 'gooey-daemon', 0, 1], dgb15: ['hex', '#6a1b9a', 'gas-mask', 0, 1],
  dgfDrain: ['hex', '#880e4f', 'snake', 0, 1], dgfGreenhouse: ['hex', '#880e4f', 'evil-tree', 0, 1], dgfDepot: ['hex', '#880e4f', 'robot-golem', 0, 1], dgfBunker: ['hex', '#880e4f', 'brodie-helmet', 0, 1], dgfLab: ['hex', '#880e4f', 'hanging-spider', 0, 1],
  coreDrain: ['round', '#00838f', 'vortex', '#b2ebf2'], coreGreen: ['round', '#558b2f', 'spotted-mushroom', '#dcedc8'], coreDepot: ['round', '#546e7a', 'big-gear', '#eceff1'], coreBunker: ['round', '#1565c0', 'cross-shield', '#bbdefb'], coreLab: ['round', '#6a1b9a', 'dna2', '#e1bee7'],
  wb0: ['shield', '#7f0000', 'crowned-skull', 0, 1], wb1: ['shield', '#7f0000', 'giant', 0, 1], wb2: ['shield', '#7f0000', 'devil-mask', 0, 1], wb3: ['shield', '#7f0000', 'gorilla', 0, 1],
  wb4: ['shield', '#7f0000', 'octopus', 0, 1], wb5: ['shield', '#7f0000', 'dinosaur-rex', 0, 1], wb6: ['shield', '#7f0000', 'spider-face', 0, 1], wb7: ['shield', '#7f0000', 'eyeball', 0, 1],
  wbpSmash: ['round', '#bf360c', 'hammer-drop'], wbpSummon: ['round', '#bf360c', 'raise-zombie'], wbpRage: ['round', '#bf360c', 'enrage'],
  chestGold: ['round', '#5d4037', 'locked-chest', '#ffca28', 1], chestSilver: ['round', '#455a64', 'locked-chest', '#cfd8dc'], chestBronze: ['round', '#4e342e', 'locked-chest', '#d7a86e'],
  cmfMed: ['shield', '#c62828', 'medical-pack', 0, 1], cmfTrade: ['shield', '#ef6c00', 'caravan', 0, 1], cmfMilitia: ['shield', '#546e7a', 'wolf-head', 0, 1],
  cmtCollect: ['round', '#8d6e63', 'cargo-crate'], cmtDeliver: ['round', '#ef6c00', 'truck'], cmtClear: ['round', '#c62828', 'crossed-swords'], cmtHunt: ['round', '#37474f', 'pirate-flag'], cmtScout: ['round', '#1976d2', 'binoculars'],
  // 個性特質（18）、每週目標（12）
  trSharpshooter: ['glyph', '#43a047', 'high-shot', 'bronze'], trIronwall: ['glyph', '#43a047', 'checked-shield', 'bronze'], trSturdy: ['glyph', '#43a047', 'muscle-up', 'bronze'], trNimble: ['glyph', '#43a047', 'acrobatic', 'bronze'],
  trLucky: ['glyph', '#43a047', 'clover', 'bronze'], trCraftsman: ['glyph', '#43a047', 'spanner', 'bronze'], trIronGut: ['glyph', '#43a047', 'meat', 'bronze'], trSwift: ['glyph', '#43a047', 'running-shoe', 'bronze'],
  trLeader: ['glyph', '#43a047', 'crown', 'bronze'], trHomebody: ['glyph', '#43a047', 'house', 'bronze'], trNightOwl: ['glyph', '#f9a825', 'owl', 'bronze'], trReckless: ['glyph', '#f9a825', 'angry-eyes', 'bronze'],
  trTimid: ['glyph', '#f9a825', 'surprised', 'bronze'], trLoner: ['glyph', '#f9a825', 'wolf-howl', 'bronze'], trGlutton: ['glyph', '#f9a825', 'chicken-leg', 'bronze'], trNightBlind: ['glyph', '#c62828', 'sight-disabled', 'bronze'],
  trFrail: ['glyph', '#c62828', 'grave-flowers', 'bronze'], trClumsy: ['glyph', '#c62828', 'knocked-out-stars', 'bronze'],
  goSiegeKills: ['round', '#37474f', 'evil-moon'], goFieldKills: ['round', '#37474f', 'bloody-sword'], goExplore: ['round', '#37474f', 'magnifying-glass'], goBattles: ['round', '#37474f', 'crossed-swords'],
  goCraft: ['round', '#37474f', 'anvil-impact'], goChest: ['round', '#37474f', 'present'], goAirdrop: ['round', '#37474f', 'parachute'], goBoss: ['round', '#37474f', 'crowned-skull'],
  goBlockade: ['round', '#37474f', 'barricade'], goDungeon: ['round', '#37474f', 'dungeon-gate'], goMapEvents: ['round', '#37474f', 'stopwatch'], goCommissions: ['round', '#37474f', 'pocket-radio'],
  // v18.13：能力數值（6）、寵物技能（12）、限時事件類型（5）、倖存者狀態（4）
  stHp: ['glyph', '#c62828', 'hearts', 'bronze'], stAtk: ['glyph', '#e65100', 'broadsword', 'bronze'], stDef: ['glyph', '#1565c0', 'shield', 'bronze'],
  stCrit: ['glyph', '#f9a825', 'spiky-explosion', 'bronze'], stDodge: ['glyph', '#00838f', 'dodge', 'bronze'], stAtkSpeed: ['glyph', '#ba68c8', 'lightning-helix', 'bronze'],
  psGuard: ['glyph', PB, 'bordered-shield', 'bronze'], psLoyal: ['glyph', PB, 'paw-heart', 'bronze'], psPounce: ['glyph', PB, 'fangs', 'bronze'], psPack: ['glyph', PB, 'wolf-head', 'bronze'],
  psRoar: ['glyph', PB, 'bear-head', 'bronze'], psHide: ['glyph', PB, 'rock', 'bronze'], psTreasure: ['glyph', PE, 'sniffing-dog', 'bronze'], psNight: ['glyph', PE, 'night-vision', 'bronze'],
  psScout: ['glyph', PE, 'eye-target', 'bronze'], psSwift: ['glyph', PE, 'feathered-wing', 'bronze'], psHaul: ['glyph', PE, 'knapsack', 'bronze'], psStamina: ['glyph', PE, 'paw-print', 'bronze'],
  mevSos: ['glyph', '#29b6f6', 'distress-signal', 'bronze'], mevCaravan: ['glyph', '#f9a825', 'old-wagon', 'bronze'], mevNest: ['glyph', '#ba68c8', 'spiky-pit', 'bronze'],
  mevCrash: ['glyph', '#e64a19', 'airplane', 'bronze'], mevMigrate: ['glyph', '#c62828', 'shambling-zombie', 'bronze'],
  stsSevere: ['round', '#b71c1c', 'bleeding-wound'], stsStarving: ['round', '#e65100', 'knife-fork'], stsDeath: ['round', '#37474f', 'coffin'], stsOut: ['round', '#1565c0', 'walking-boot'],
};

/** v18.17：寵物圖示＝描邊徽章，顏色依稀有度（罕見、傳奇改銀框）；鍵名 pet + 物種 + 稀有度 */
export const PET_GLYPHS = { dog: 'sitting-dog', wolf: 'wolf-head', bear: 'bear-head', cat: 'cat', eagle: 'eagle-head', horse: 'horse-head' };
export const PET_RARITY_TINT = {
  poor: ['#9e9e9e', 'bronze'], common: ['#f5f5f5', 'bronze'], uncommon: ['#66bb6a', 'bronze'], rare: ['#42a5f5', 'bronze'], epic: ['#ba68c8', 'silver'], legendary: ['#ffa726', 'silver'],
};
const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
Object.entries(PET_GLYPHS).forEach(([sp, gl]) => Object.entries(PET_RARITY_TINT).forEach(([r, [col, metal]]) => {
  BADGES[`pet${cap(sp)}${cap(r)}`] = ['glyph', col, gl, metal];
}));

const mix = (c, t, a) => { const n = parseInt(c.slice(1), 16); const f = (v) => Math.round(v + (t - v) * a).toString(16).padStart(2, '0'); return `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`; };
const lt = (c, a) => mix(c, 255, a);
const dk = (c, a) => mix(c, 0, a);
const hexa = (r) => [0, 1, 2, 3, 4, 5].map((i) => { const a = (Math.PI / 3) * i + Math.PI / 6; return `${(24 + Math.cos(a) * r).toFixed(2)},${(24 + Math.sin(a) * r).toFixed(2)}`; }).join(' ');
const shape = (kind, m) => {
  if (kind === 'hex') return `<polygon points="${hexa(23 - m)}"`;
  if (kind === 'square') return `<rect x="${m + 1}" y="${m + 1}" width="${46 - 2 * m}" height="${46 - 2 * m}" rx="${10.5 - m / 2}"`;
  if (kind === 'shield') return `<path d="M24 ${1.5 + m} L${44.5 - m} ${7 + m * 0.6} Q${44 - m} ${33 - m * 0.3} 24 ${46.5 - m} Q${4 + m} ${33 - m * 0.3} ${3.5 + m} ${7 + m * 0.6} Z"`;
  return `<circle cx="24" cy="24" r="${23 - m}"`;
};

/** 徽章 SVG 字串 */
const METAL = { bronze: ['#c98e5a', '#8c5523', '#4a2a0e'], silver: ['#ffffff', '#cfd8dc', '#6b7b85'] };
/** v18.13：無外框圖示，沿著圖案加深色細邊＋金屬粗框線，圖案本身用指定顏色 */
function glyphSvg(c, d, metal, px, id) {
  const m = METAL[metal] || METAL.bronze;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${px}" height="${px}"><defs>`
    + `<linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m[0]}"/><stop offset=".5" stop-color="${m[1]}"/><stop offset="1" stop-color="${m[2]}"/></linearGradient>`
    + `<linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${lt(c, 0.35)}"/><stop offset="1" stop-color="${dk(c, 0.25)}"/></linearGradient></defs>`
    + `<g transform="translate(4.5 4.5) scale(0.076171875)"><path d="${d}" fill="#1E1E24" stroke="#1E1E24" stroke-width="64" stroke-linejoin="round"/>`
    + `<path d="${d}" fill="url(#${id}m)" stroke="url(#${id}m)" stroke-width="38" stroke-linejoin="round"/><path d="${d}" fill="url(#${id}f)"/></g></svg>`;
}

/** v19.3：直接用圖案名稱與顏色畫無外框圖示（蒐集品） */
export function glyphIcon(color, name, px = 48, id = `g${name}`, metal = 'bronze') {
  const d = GI_PATHS[name];
  return d ? glyphSvg(color, d, metal, px, id) : '';
}

export function badgeSvg(key, { px = 48, id = `b${key}` } = {}) {
  const b = BADGES[key];
  if (!b) return '';
  const [kind, c, name, tint, gold] = b;
  const d = GI_PATHS[name];
  if (kind === 'glyph') return glyphSvg(c, d, tint, px, id);
  const rim = gold ? ['#fff3b0', '#ffca28', '#b8860b'] : ['#ffffff', '#cfd8dc', '#78909c'];
  const off = 10 + (kind === 'shield' ? 0.5 : 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${px}" height="${px}"><defs>`
    + `<linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rim[0]}"/><stop offset=".5" stop-color="${rim[1]}"/><stop offset="1" stop-color="${rim[2]}"/></linearGradient>`
    + `<radialGradient id="${id}b" cx=".5" cy=".35" r=".75"><stop offset="0" stop-color="${lt(c, 0.12)}"/><stop offset="1" stop-color="${dk(c, 0.45)}"/></radialGradient>`
    + `<linearGradient id="${id}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${tint || lt(c, 0.78)}"/></linearGradient></defs>`
    + `${shape(kind, 0)} fill="#1E1E24"/>${shape(kind, 1.2)} fill="url(#${id}r)"/>${shape(kind, 3.4)} fill="url(#${id}b)"/>`
    + `${shape(kind, 3.4)} fill="none" stroke="#000" stroke-opacity=".35" stroke-width=".8"/>`
    + '<ellipse cx="24" cy="13" rx="13" ry="6" fill="#fff" opacity=".1"/>'
    + `<g transform="translate(${off} ${off}) scale(0.0546875)"><path d="${d}" fill="#1E1E24" stroke="#1E1E24" stroke-width="44" stroke-linejoin="round"/><path d="${d}" fill="url(#${id}w)"/></g></svg>`;
}

/** 給 UI 組 key 用 */
export const capKey = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
