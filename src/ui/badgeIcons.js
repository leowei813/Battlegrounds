/**
 * v18.12：徽章圖示（敵人、職業、工作、研究、事件、時段、每週主題、文明度、地下感染區、屍王、委託、特質、每週目標）
 * v18.13：能力數值、寵物技能、限時事件類型、倖存者狀態
 * 圖案來自 Game-icons.net（CC BY 3.0），外框、底色與漸層為本遊戲繪製。
 */
import { GI_PATHS } from './gameIconsData.js';

const Z = '#558b2f', SP = '#6a1b9a', BO = '#b71c1c', RA = '#455a64';
const PB = '#8d4b2e', PE = '#00796b';
const CL = { warrior: '#e57373', medic: '#81c784', engineer: '#ffb74d', farmer: '#aed581', scout: '#64b5f6' };
/** key → [外框（round/hex/square/shield）, 底色, 圖案, 剪影底色（省略則依底色）, 金框] */
export const BADGES = {
  enWalker: ['round', Z, 'shambling-zombie'], enInfected: ['round', Z, 'raise-zombie'], enBerserker: ['round', SP, 'brute'], enMutant: ['round', SP, 'goo-skull'],
  enNightStalker: ['round', SP, 'bat'], enTankBoss: ['round', BO, 'gorilla', 0, 1], enWitchBoss: ['round', BO, 'witch-face', 0, 1], enGeneralBoss: ['round', BO, 'crowned-skull', 0, 1],
  enExploder: ['round', SP, 'goo-explosion'], enArmored: ['round', SP, 'brutal-helm'], enScreamer: ['round', SP, 'screaming'], enBreaker: ['round', SP, 'hammer-break'],
  enClimber: ['round', SP, 'mountain-climbing'], enRaider: ['round', RA, 'bandit'], enRaiderChief: ['round', RA, 'pirate-captain', 0, 1],
  clsWarrior: ['round', CL.warrior, 'checked-shield'], clsMedic: ['round', CL.medic, 'heart-plus'], clsEngineer: ['round', CL.engineer, 'gear-hammer'], clsFarmer: ['round', CL.farmer, 'sprout'], clsScout: ['round', CL.scout, 'spyglass'],
  advTank: ['hex', CL.warrior, 'heavy-helm', 0, 1], advBerserker: ['hex', CL.warrior, 'crossed-axes', 0, 1], advSurgeon: ['hex', CL.medic, 'scalpel', 0, 1], advHerbalist: ['hex', CL.medic, 'herbs-bundle', 0, 1],
  advDemolition: ['hex', CL.engineer, 'dynamite', 0, 1], advArchitect: ['hex', CL.engineer, 'crane', 0, 1], advProducer: ['hex', CL.farmer, 'factory', 0, 1], advScavenger: ['hex', CL.farmer, 'backpack', 0, 1],
  advSniper: ['hex', CL.scout, 'crosshair', 0, 1], advPathfinder: ['hex', CL.scout, 'eagle-head', 0, 1],
  jobIdle: ['square', '#78909c', 'night-sleep'], jobScavenge: ['square', '#8d6e63', 'magnifying-glass'], jobFarm: ['square', '#7cb342', 'wheat'], jobWorkshop: ['square', '#ff8f00', 'anvil'],
  jobClinic: ['square', '#43a047', 'hospital-cross'], jobGuard: ['square', '#e53935', 'watchtower'], jobRepair: ['square', '#6d4c41', 'hammer-nails'],
  rsWeapons: ['square', '#c62828', 'rifle'], rsDefense: ['square', '#5d4037', 'defensive-wall'], rsMedical: ['square', '#2e7d32', 'syringe'], rsAgriculture: ['square', '#7cb342', 'farm-tractor'],
  rsIndustry: ['square', '#ef6c00', 'gears'], rsSurvival: ['square', '#00897b', 'compass'], rsVehicles: ['square', '#1565c0', 'jeep'], rsCrafting: ['square', '#6d4c41', 'toolbox'],
  rsRecruitment: ['square', '#7b1fa2', 'pocket-radio'], rsTrade: ['square', '#f9a825', 'shaking-hands'],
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
  trSharpshooter: ['round', '#43a047', 'high-shot'], trIronwall: ['round', '#43a047', 'checked-shield'], trSturdy: ['round', '#43a047', 'muscle-up'], trNimble: ['round', '#43a047', 'acrobatic'],
  trLucky: ['round', '#43a047', 'clover'], trCraftsman: ['round', '#43a047', 'spanner'], trIronGut: ['round', '#43a047', 'meat'], trSwift: ['round', '#43a047', 'running-shoe'],
  trLeader: ['round', '#43a047', 'crown'], trHomebody: ['round', '#43a047', 'house'], trNightOwl: ['round', '#f9a825', 'owl'], trReckless: ['round', '#f9a825', 'angry-eyes'],
  trTimid: ['round', '#f9a825', 'surprised'], trLoner: ['round', '#f9a825', 'wolf-howl'], trGlutton: ['round', '#f9a825', 'chicken-leg'], trNightBlind: ['round', '#c62828', 'sight-disabled'],
  trFrail: ['round', '#c62828', 'grave-flowers'], trClumsy: ['round', '#c62828', 'knocked-out-stars'],
  goSiegeKills: ['round', '#37474f', 'evil-moon'], goFieldKills: ['round', '#37474f', 'bloody-sword'], goExplore: ['round', '#37474f', 'magnifying-glass'], goBattles: ['round', '#37474f', 'crossed-swords'],
  goCraft: ['round', '#37474f', 'anvil-impact'], goChest: ['round', '#37474f', 'present'], goAirdrop: ['round', '#37474f', 'parachute'], goBoss: ['round', '#37474f', 'crowned-skull'],
  goBlockade: ['round', '#37474f', 'barricade'], goDungeon: ['round', '#37474f', 'dungeon-gate'], goMapEvents: ['round', '#37474f', 'stopwatch'], goCommissions: ['round', '#37474f', 'pocket-radio'],
  // v18.13：能力數值（6）、寵物技能（12）、限時事件類型（5）、倖存者狀態（4）
  stHp: ['round', '#c62828', 'hearts'], stAtk: ['round', '#e65100', 'broadsword'], stDef: ['round', '#1565c0', 'shield'],
  stCrit: ['round', '#f9a825', 'spiky-explosion'], stDodge: ['round', '#00838f', 'dodge'], stAtkSpeed: ['round', '#6a1b9a', 'lightning-helix'],
  psGuard: ['round', PB, 'bordered-shield'], psLoyal: ['round', PB, 'paw-heart'], psPounce: ['round', PB, 'fangs'], psPack: ['round', PB, 'wolf-head'],
  psRoar: ['round', PB, 'bear-head'], psHide: ['round', PB, 'rock'], psTreasure: ['round', PE, 'sniffing-dog'], psNight: ['round', PE, 'night-vision'],
  psScout: ['round', PE, 'eye-target'], psSwift: ['round', PE, 'feathered-wing'], psHaul: ['round', PE, 'knapsack'], psStamina: ['round', PE, 'paw-print'],
  mevSos: ['square', '#0277bd', 'distress-signal'], mevCaravan: ['square', '#f9a825', 'old-wagon'], mevNest: ['square', '#7b1fa2', 'spiky-pit'],
  mevCrash: ['square', '#e64a19', 'airplane'], mevMigrate: ['square', '#c62828', 'shambling-zombie'],
  stsSevere: ['round', '#b71c1c', 'bleeding-wound'], stsStarving: ['round', '#e65100', 'knife-fork'], stsDeath: ['round', '#37474f', 'coffin'], stsOut: ['round', '#1565c0', 'walking-boot'],
};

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
export function badgeSvg(key, { px = 48, id = `b${key}` } = {}) {
  const b = BADGES[key];
  if (!b) return '';
  const [kind, c, name, tint, gold] = b;
  const d = GI_PATHS[name];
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
