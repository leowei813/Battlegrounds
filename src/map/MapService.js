import { ZOMBIE_ART } from '../ui/zombieArt.js';
import { formatDuration } from '../utils/math.js';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ALL_ENEMIES } from '../config/enemies.js';
import { WORLD_BOUNDS, inWorld } from '../config/world.js';
import { BASE_SIZES } from '../config/civilization.js';
import { bus, EVT } from '../core/EventBus.js';
import { escapeHtml } from '../utils/dom.js';
import { SiegeMapLayer } from './SiegeMapLayer.js';
import { WALL_BAR, wallBar } from './wallBar.js';
import { PoiCanvasLayer } from './PoiCanvasLayer.js';
import { poiIcon, poiIconImg } from './poiIcons.js';
import { zombieDataUrl } from '../ui/zombieArt.js';
import { BaseMapLayer } from './BaseMapLayer.js';
import { lineRises, nodeLatLon } from './roads.js';
import { ZombieSpawnSystem } from '../systems/ZombieSpawnSystem.js';
import { NPC_BASE } from '../config/npcs.js';

/**
 * 遊戲地圖（Leaflet + v19 繪本插畫風底圖）。
 * 只負責呈現與互動；點擊事件透過 EventBus 交給 UI 層處理。
 */

/** v18.7 據點圖示：各規模的寬度、各關係的旗幟（圍牆）顏色 */
const SHELTER_W = { small: 52, medium: 60, large: 68, huge: 76 };
const SHELTER_FLAG = { self: '#ffb300', friend: '#66bb6a', neutral: '#4dd0e1', hostile: '#e53935' };
const shelterIconCache = new Map();
/** v18.8 地圖事件圖示的寬度 */
/** 大型、巨型屍群的圖示放大倍率 */
const ZOMBIE_SCALE = { big: 1.35, huge: 1.7 };
const ZOMBIE_W = { normal: 40, elite: 48, boss: 58 };
const MEV_W = { sos: 52, caravan: 54, nest: 54, crash: 56, migrate: 56 };

/** v19.21：事件圖示腳下的光圈（顏色跟著事件種類）；放在圖示外層，動畫不會讓圖示陰影重畫 */
const halo = (color, im, w = 84) => `<span class="ev-halo" style="--c:${color};top:${im.ay}px;width:${w}px;height:${Math.round(w / 2)}px"></span>`;

const SWORD = '<path d="M9 6l5 1 20 21-5 5L8 12z" fill="#eceff1"/><path d="M9 6l24 25-3 2L8 12z" fill="#90a4ae" stroke="none"/><path d="M26 35l9-10 4 4-9 9z" fill="#ffb74d"/><path d="M35 34l7 7-3 3-7-7z" fill="#8d5a3a"/>';
const SWORDS = `<svg viewBox="0 0 48 48" width="20" height="20"><g stroke="#1b1412" stroke-width="2.4" stroke-linejoin="round"><g>${SWORD}</g><g transform="matrix(-1 0 0 1 48 0)">${SWORD}</g></g></svg>`;
/** v19.27：據點上方的警示（siege 屍潮、raid 被攻打），小箭頭指著據點；up 為據點中心到圖示頂端的距離 */
function baseAlertIcon(kind, text, up) {
  const ic = kind === 'siege' ? `<img src="${ZOMBIE_ART.walker}" alt="">` : SWORDS;
  return L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="base-alert" style="bottom:${Math.round(up) + 6}px"><span>${ic}</span>${escapeHtml(text)}</div>` });
}

export class MapService {
  /**
   * @param {HTMLElement} container
   * @param {import('../core/Game.js').Game} game 用於即時屍潮圖層
   */
  constructor(container, game) {
    this.container = container;
    this.game = game;
    this.map = null;
    this.layers = {};
    this.poiKey = '';
    this.zombieKey = '';
  }

  init(lat, lon) {
    if (this.map) {
      this.map.setView([lat, lon], 16);
      return;
    }
    // v13：固定世界地圖，只能在範圍附近移動
    const b = WORLD_BOUNDS;
    const pad = 0.0025;
    this.map = L.map(this.container, {
      zoomControl: false, attributionControl: false, minZoom: 14,
      maxBounds: [[b.s - pad, b.w - pad], [b.n + pad, b.e + pad]], maxBoundsViscosity: 1,
    }).setView([lat, lon], 16);
    // v19.23：拉遠時道路事件只顯示小圖示
    const farClass = () => this.container.classList.toggle('map-far', this.map.getZoom() < 17);
    this.map.on('zoomend', farClass);
    // 拖動中：標記動畫暫停、疊層資訊先不更新，放開後恢復
    const pan = (on) => { this.panAt = on ? Date.now() : 0; this.container.classList.toggle('map-pan', on); };
    this.map.on('dragstart', () => pan(true));
    this.map.on('moveend', () => pan(false));
    farClass();
    // v19：繪本插畫風底圖（路網、河流、危險度地面），取代 OpenStreetMap 與區域底色
    this.baseLayer = new BaseMapLayer({ bounds: [[b.s, b.w], [b.n, b.e]], maxZoom: 19 }).addTo(this.map);
    // 範圍外完全遮住（不顯示、不載入），範圍邊框
    const far = [[b.s - 1, b.w - 1], [b.s - 1, b.e + 1], [b.n + 1, b.e + 1], [b.n + 1, b.w - 1]];
    const box = [[b.s, b.w], [b.s, b.e], [b.n, b.e], [b.n, b.w]];
    L.polygon([far, box], {
      stroke: false, fillColor: '#0b1418', fillOpacity: 1, interactive: false, className: 'world-mask',
    }).addTo(this.map);
    L.rectangle([[b.s, b.w], [b.n, b.e]], {
      color: '#ff5252', weight: 3, fill: false, interactive: false, className: 'world-edge',
    }).addTo(this.map);
    this.layers.range = L.layerGroup().addTo(this.map);
    this.poiLayer = new PoiCanvasLayer((poiId) => bus.emit(EVT.OPEN_POI, { poiId })).addTo(this.map);
    this.layers.routes = L.layerGroup().addTo(this.map);
    // 路線畫在建築圖層（440）之上：原本在預設圖層（400）會被建築畫布蓋住而看不到
    if (!this.map.getPane('routePane')) {
      const pane = this.map.createPane('routePane');
      pane.style.zIndex = 445;
      pane.style.pointerEvents = 'none';
    }
    this.routeRenderer = L.svg({ pane: 'routePane' });
    this.layers.zombies = L.layerGroup().addTo(this.map);
    this.layers.shelter = L.layerGroup().addTo(this.map);
    this.layers.wallBars = L.layerGroup().addTo(this.map);
    this.layers.others = L.layerGroup().addTo(this.map);
    this.layers.npcs = L.layerGroup().addTo(this.map);
    this.layers.infected = L.layerGroup().addTo(this.map);
    this.layers.drops = L.layerGroup().addTo(this.map);
    this.layers.events = L.layerGroup().addTo(this.map);
    this.layers.dungeons = L.layerGroup().addTo(this.map);
    this.siegeLayer = new SiegeMapLayer(this.game).addTo(this.map);
    this.poiLayer.teamHit = (pt) => {
      const team = this.siegeLayer.teamAt(pt);
      if (team) bus.emit('ui:openTeam', team);
      return !!team;
    };
    this.watchDpr();
  }

  /**
   * v19.14.1：Chrome 縮放比例或螢幕解析度改變時重畫底圖與建築
   * （原本已畫好的圖磚只被拉伸：圖案變模糊、拼接處露出白線）。只在比例真的改變時觸發一次。
   */
  watchDpr() {
    if (typeof window === 'undefined') return;
    this.dpr = window.devicePixelRatio || 1;
    const check = () => {
      const now = window.devicePixelRatio || 1;
      if (now === this.dpr || !this.map) return;
      this.dpr = now;
      this.map.invalidateSize();
      this.baseLayer?.redraw();
      this.poiLayer?.redraw();
      this.siegeLayer?.reset();
      listen();
    };
    // Chrome 縮放一定會觸發視窗大小改變；換到解析度不同的螢幕則靠解析度媒體查詢
    let mq = null;
    const listen = () => {
      mq?.removeEventListener?.('change', check);
      mq = window.matchMedia?.(`(resolution: ${this.dpr}dppx)`) || null;
      mq?.addEventListener?.('change', check);
    };
    window.addEventListener('resize', check);
    listen();
  }


  /** 正在拖動地圖（最多算 3 秒，避免一直不更新） */
  panning() {
    return !!this.panAt && Date.now() - this.panAt < 3000;
  }

  /** 地圖可見時才逐幀繪製屍潮 */
  setLive(on) {
    if (!this.siegeLayer) return;
    if (on) this.siegeLayer.start();
    else this.siegeLayer.stop();
  }

  invalidate() {
    if (this.map) setTimeout(() => this.map.invalidateSize(), 50);
  }

  focus(lat, lon, zoom = 17) {
    this.map?.setView([lat, lon], zoom);
  }

  icon(html, cls, size = 34) {
    return L.divIcon({ html, className: cls, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }

  /**
   * 依目前狀態重繪所有圖層。
   * @param {object} state 遊戲狀態
   */
  render(state) {
    if (!this.map) return;
    const { pois, zombieGroups } = state.map;
    const basePoiIds = new Set(state.bases.map((b) => b.poiId));
    const sh = state.bases.find((b) => b.id === state.primaryBaseId && b.kind !== 'outpost') || null;

    // 建築與殭屍群數量多，只有內容變動時才重建標記
    const marked = new Set((state.map.markers || []).map((m) => m.id));
    // v10：地點狀態（有人探索中、搜過一部分、已搜空）由共用紀錄決定
    const ps = this.game?.poiShare;
    const npcTrips = (this.game?.npcs?.list || []).filter((n) => n.trip?.kind === 'explore').map((n) => n.trip.poiId).join(',');
    const poiKey = `${state.map.fetchedAt}|${pois.length}|${[...basePoiIds].join(',')}|${[...marked].join(',')}|${ps?.signature() || ''}|${npcTrips}`;
    if (poiKey !== this.poiKey) {
      this.poiKey = poiKey;
      this.poiLayer.setData(pois.filter((p) => !basePoiIds.has(p.id)), { marked, statusOf: ps ? (p) => ps.view(p) : null });
    }

    this.renderZombies(zombieGroups);
    return this.renderBases(state, sh);
  }

  /** 屍群標記：只更新有變動的（v19.28：屍群會移動、合併，不整批重建） */
  renderZombies(groups) {
    this.zombieMarks = this.zombieMarks || new Map();
    const seen = new Set();
    let added = false;
    groups.forEach((g) => {
      seen.add(g.id);
      const size = ZombieSpawnSystem.tierOf(g)?.id || '';
      const key = `${g.count}|${g.boss ? 1 : 0}|${g.elite ? 1 : 0}|${g.enemyId}|${size}`;
      const old = this.zombieMarks.get(g.id);
      if (old?.key === key) return;
      if (old) this.layers.zombies.removeLayer(old.m);
      // v18.8：等距圖示（普通紅光圈、菁英紫光圈、首領戴皇冠），右下角是數量；大型、巨型屍群放大
      const tier = g.boss ? 'boss' : g.elite ? 'elite' : 'normal';
      const im = poiIconImg('zombie', tier, Math.round(ZOMBIE_W[tier] * (ZOMBIE_SCALE[size] || 1)));
      const m = L.marker([g.lat, g.lon], {
        icon: L.divIcon({
          html: `<div class="zombie-pin ${tier} ${size}" title="${escapeHtml(ALL_ENEMIES[g.enemyId]?.name || '')}">${im.html}<span>${g.count}</span><i class="zdir"></i></div>`, className: 'zombie-icon', iconSize: [im.w, im.h], iconAnchor: [im.w / 2, im.ay],
        }),
        zIndexOffset: size ? 520 : 500,
      });
      m.on('click', () => bus.emit('ui:openZombie', { groupId: g.id }));
      m.addTo(this.layers.zombies);
      added = true;
      this.zombieMarks.set(g.id, { m, key, r: im.w * 0.62, dir: null });
    });
    [...this.zombieMarks].forEach(([id, x]) => { if (!seen.has(id)) { this.layers.zombies.removeLayer(x.m); this.zombieMarks.delete(id); } });
    this.moveZombies(added);
  }

  /** 屍群沿道路移動：只移動畫面附近的標記，不重畫地圖 */
  moveZombies(all = false, now = Date.now()) {
    const z = this.game?.zombies;
    if (!this.map || !z?.posAt || !this.zombieMarks) return;
    const box = this.map.getBounds().pad(0.2);
    this.zombieMarks.forEach((x, id) => {
      const p = z.posAt(id, now);
      if (!p || (!all && !box.contains([p.lat, p.lon]) && !box.contains(x.m.getLatLng()))) return;
      x.m.setLatLng([p.lat, p.lon]);
      if (!p.leg || x.dir === p.leg.e + p.leg.a) return;
      const el = x.m.getElement()?.querySelector('.zdir');
      if (!el) return;
      const [a, b] = [nodeLatLon(p.leg.a), nodeLatLon(p.leg.b)];
      const ang = Math.atan2(a.lat - b.lat, (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180));
      el.style.transform = `translate(${(Math.cos(ang) * x.r).toFixed(1)}px,${(Math.sin(ang) * x.r).toFixed(1)}px) rotate(${ang.toFixed(3)}rad)`;
      el.classList.add('on');
      x.dir = p.leg.e + p.leg.a;
    });
  }

  /**
   * 據點圖示（v18.7 等距 SVG）：依規模換造型（帳篷→木屋→圍牆→要塞），圍牆與旗幟顏色代表關係；主要據點旗子上有白星。
   * @param {string} cls shelter-pin（自己）或 other-pin rel-xxx（其他玩家）
   */
  baseIcon(size, primary, cls) {
    const rel = cls.includes('hostile') ? 'hostile' : cls.includes('friend') ? 'friend' : cls.includes('other') ? 'neutral' : 'self';
    const sz = SHELTER_W[size] ? size : 'medium';
    const key = `${sz}|${rel}|${primary ? 1 : 0}`;
    let it = shelterIconCache.get(key);
    if (!it) {
      const r = poiIcon('shelter', sz, { px: 200, flag: SHELTER_FLAG[rel], primary, id: `sh${sz}${rel}${primary ? 1 : 0}` });
      it = { ...r, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}` };
      shelterIconCache.set(key, it);
    }
    const w = SHELTER_W[sz];
    const h = Math.round((w * it.h) / it.w);
    const ay = Math.round(h * it.ay);
    const icon = L.divIcon({
      html: `<img class="shelter-svg" src="${it.src}" width="${w}" height="${h}" alt="">`, className: 'shelter-icon', iconSize: [w, h], iconAnchor: [w / 2, ay],
    });
    // d：提示框往上移 d/2，剛好在圖示頂端
    return { icon, d: ay * 2 };
  }

  /** NPC 據點（紅色骷髏旗，標示等級）：v18 紅色封鎖範圍（裡面的建築不能採集）、名稱與累積天數 */
  renderNpcs(list = []) {
    if (!this.map) return;
    const iv = (n) => this.game.npcs.intelView(n);
    const accum = (v) => (v.accum == null ? '?' : (Math.floor(v.accum * 10) / 10).toFixed(1));
    const key = list.map((n) => { const v = iv(n); return `${n.id}:${v.levelShort}:${accum(v)}`; }).join('|');
    if (key === this.npcKey) return;
    this.npcKey = key;
    this.layers.npcs.clearLayers();
    list.forEach((n) => {
      const v = iv(n);
      L.circle([n.lat, n.lon], {
        radius: NPC_BASE.blockM, color: '#b71c1c', weight: 1.2, opacity: 0.4, fillColor: '#b71c1c', fillOpacity: 0.06, interactive: false,
      }).addTo(this.layers.npcs);
      // v18.8：深棕色要塞、黑旗
      const im = poiIconImg('npc', 'base', 64);
      L.marker([n.lat, n.lon], {
        icon: L.divIcon({ html: `<div class="npc-pin">${im.html}<i class="npc-lv">${v.levelShort}</i></div>`, className: 'shelter-icon', iconSize: [im.w, im.h], iconAnchor: [im.w / 2, im.ay] }),
        zIndexOffset: 850,
      }).on('click', () => bus.emit('ui:openNpc', { npcId: n.id }))
        .bindTooltip(`🏴‍☠️ ${escapeHtml(n.name)}（${v.levelShort}）`, { direction: 'top', offset: [0, -im.ay] })
        .addTo(this.layers.npcs);
      L.marker([n.lat, n.lon], {
        icon: L.divIcon({ className: '', html: `<div class="npc-tag">${escapeHtml(n.name)}・📦 累積 ${accum(v)} 天</div>`, iconSize: [0, 0] }),
        interactive: false,
      }).addTo(this.layers.npcs);
    });
  }


  /**
   * v15.19：全服空投。list：[{ id, lat, lon, state, label }]；state：falling、landed、taken、npc
   */
  renderDrops(list = []) {
    if (!this.map || !this.layers.drops) return;
    const sig = list.map((d) => `${d.id}:${d.state}:${d.label}`).join('|');
    if (sig === this.dropSig) return;
    this.dropSig = sig;
    this.layers.drops.clearLayers();
    list.forEach((d) => {
      const cls = d.state === 'falling' ? 'fall' : d.state === 'landed' ? '' : 'gone';
      // v18.8：降落中（降落傘）、已落地（物資箱與信號煙）、已被拿走（灰色空箱）
      const im = poiIconImg('drop', d.state === 'falling' ? 'falling' : d.state === 'landed' ? 'landed' : 'taken', d.state === 'landed' ? 42 : 40);
      L.marker([d.lat, d.lon], {
        icon: L.divIcon({ className: '', iconSize: [120, im.h + 20], iconAnchor: [60, im.ay], html: `${cls === 'gone' ? '' : halo('#ffd54f', im)}<div class="drop-pin ${cls}"><span class="ic">${im.html}</span><i>${escapeHtml(d.label)}</i></div>` }),
        zIndexOffset: 880,
      }).on('click', () => bus.emit('ui:openDrop', { id: d.id })).addTo(this.layers.drops);
    });
  }

  /** v17.3：屍王與封鎖區 */
  renderEvents(list = []) {
    if (!this.map || !this.layers.events) return;
    const sig = list.map((d) => `${d.kind}:${d.id}:${d.label}:${d.team || ''}:${d.dim ? 1 : 0}`).join('|');
    if (sig === this.eventSig) return;
    this.eventSig = sig;
    this.layers.events.clearLayers();
    list.forEach((d) => {
      if (d.kind === 'mev' && d.path) {
        L.polyline(d.path.map((q) => [q.lat, q.lon]), {
          color: d.color, weight: 3, dashArray: '8 6', opacity: d.dim ? 0.3 : 0.85, interactive: false,
        }).addTo(this.layers.events);
      }
      if (d.kind === 'rev') {
        if (d.line) {
          L.polyline(d.line.map((q) => [q.lat, q.lon]), {
            color: d.road, weight: 9, opacity: 0.8, dashArray: d.type === 'damage' ? '10 12' : null, interactive: false,
          }).addTo(this.layers.events);
        }
        const im = poiIconImg('rev', d.type, 50);
        L.marker([d.lat, d.lon], {
          icon: L.divIcon({ className: '', iconSize: [150, im.h + 20], iconAnchor: [75, im.ay], html: `<div class="mev-pin rev-pin${lineRises(d.line) ? ' flip' : ''}" style="--c:${d.color}"><span class="ic">${im.html}</span><i>${escapeHtml(d.label)}</i></div>` }),
          zIndexOffset: 884,
        }).on('click', () => bus.emit('ui:openRev', { id: d.id })).addTo(this.layers.events);
        return;
      }
      if (d.kind === 'mev' || d.kind === 'cm') {
        const [t, sz] = d.kind === 'cm' ? ['cm', 'target'] : ['mev', MEV_W[d.type] ? d.type : 'sos'];
        const im = poiIconImg(t, sz, d.kind === 'cm' ? 38 : MEV_W[sz], { dir: d.dir || 0 });
        L.marker([d.lat, d.lon], {
          icon: L.divIcon({ className: d.dim ? 'ev-dim' : '', iconSize: [150, im.h + 20], iconAnchor: [75, im.ay], html: `${halo(d.color, im)}<div class="mev-pin ${d.kind === 'cm' ? 'cm-pin' : ''}" style="--c:${d.color}"><span class="ic">${im.html}</span><i>${escapeHtml(d.label)}</i></div>` }),
          zIndexOffset: 885,
        }).on('click', () => bus.emit(d.kind === 'cm' ? 'ui:openCm' : 'ui:openMev', { id: d.id })).addTo(this.layers.events);
        return;
      }
      if (d.kind === 'bz') {
        L.circle([d.lat, d.lon], {
          radius: d.r, color: '#ff9100', weight: 2, opacity: d.dim ? 0.3 : 0.7, dashArray: '8 6', fillColor: '#ff9100', fillOpacity: d.dim ? 0.03 : 0.07, interactive: false,
        }).addTo(this.layers.events);
      }
      // v19.10：屍王改用各自的方塊造型
      const im = d.kind === 'boss'
        ? { html: `<img class="map-svg wb-vox" src="${zombieDataUrl(d.art || 'wb0', 96, '#b71c1c')}" alt="" style="height:84px;width:auto" draggable="false">`, h: 84, ay: 78 }
        : poiIconImg('blockade', 'zone', 56);
      const html = d.kind === 'boss'
        ? `${halo('#ff5252', im, 120)}<div class="wb-pin"><span class="ic">${im.html}</span><span class="hp"><b style="width:${Math.round(d.pct * 100)}%"></b></span><i>${escapeHtml(d.label)}</i></div>`
        : `${halo('#ff9100', im)}<div class="bz-pin"><span class="ic">${im.html}</span><i>${escapeHtml(d.label)}</i>${d.team ? `<em>${escapeHtml(d.team)}</em>` : ''}</div>`;
      L.marker([d.lat, d.lon], {
        icon: L.divIcon({ className: d.dim ? 'ev-dim' : '', iconSize: [150, im.h + 40], iconAnchor: [75, im.ay], html }),
        zIndexOffset: 890,
      }).on('click', () => bus.emit(d.kind === 'boss' ? 'ui:openBoss' : 'ui:openBz', { id: d.id })).addTo(this.layers.events);
    });
  }

  renderInfected(list = [], pin = 48) {
    if (!this.map) return;
    // 位置也列入比對：附近玩家據點載入或新建時，據點會換到不重疊的位置，要跟著重畫
    const key = list.map((s) => `${s.id}:${Math.floor(s.purity)}:${s.lat.toFixed(6)},${s.lon.toFixed(6)}`).join('|');
    if (key === this.infKey) return;
    this.infKey = key;
    this.layers.infected.clearLayers();
    list.forEach((s) => {
      // v18.8：冒綠光的感染大樓（pin 為圖示寬度）
      const im = poiIconImg('infected', 'base', pin);
      L.marker([s.lat, s.lon], {
        icon: L.divIcon({ html: `<div class="inf-pin">${im.html}<i class="inf-pur">${Math.floor(s.purity)}%</i></div>`, className: 'shelter-icon', iconSize: [im.w, im.h], iconAnchor: [im.w / 2, im.ay] }),
        zIndexOffset: 860,
      }).on('click', () => bus.emit('ui:openInfected', { id: s.id }))
        .bindTooltip(`☣️ 重度感染據點「${escapeHtml(s.name)}」・淨化 ${Math.floor(s.purity)}%`, { direction: 'top', offset: [0, -im.ay] })
        .addTo(this.layers.infected);
    });
  }

  /**
   * 地下感染區（副本）入口：地裂獸口圖示＋今天的狀態。
   * @param {{id:string, name:string, lat:number, lon:number, label:string}[]} list
   */
  renderDungeons(list = [], svg = '') {
    if (!this.map) return;
    const key = list.map((d) => `${d.id}:${d.label}`).join('|');
    if (key === this.dgKey) return;
    this.dgKey = key;
    this.layers.dungeons.clearLayers();
    list.forEach((d) => {
      L.marker([d.lat, d.lon], {
        // v15.7 省電：入口圖示不發呼吸光
        icon: L.divIcon({ html: `<div class="dg-pin"><span class="dg-pin-ic">${svg}</span><i class="dg-pin-lb">${escapeHtml(d.label)}</i></div>`, className: 'dg-pin-wrap', iconSize: [58, 48], iconAnchor: [29, 24] }),
        zIndexOffset: 870,
      }).on('click', () => bus.emit('ui:openDungeon', { id: d.id }))
        .bindTooltip(`🕳️ 地下感染區「${escapeHtml(d.name)}」・${escapeHtml(d.label)}`, { direction: 'top', offset: [0, -24] })
        .addTo(this.layers.dungeons);
    });
  }

  /** 其他玩家公開的據點（多人互動） */
  renderOthers(players = [], relationOf = () => 'neutral') {
    if (!this.map) return;
    this.layers.others.clearLayers();
    const COLORS = { hostile: '#e53935', friend: '#43a047', neutral: '#26c6da' };
    // v12：前哨站已移除；還沒更新的玩家的舊前哨站不顯示
    // v13：只顯示固定地圖範圍內的據點（範圍外的玩家上線後會搬進範圍）
    players.forEach((p) => p.bases.filter((b) => b.primary && inWorld(b.lat, b.lon)).forEach((b) => {
      const rel = relationOf(p.id);
      // 警戒範圍：敵對紅、友好綠、中立青
      L.circle([b.lat, b.lon], {
        radius: b.alert || BASE_SIZES[b.size]?.alert || 80, color: COLORS[rel], weight: 1, dashArray: '3 5', fillColor: COLORS[rel], fillOpacity: 0.05, interactive: false,
      }).addTo(this.layers.others);
      const { icon, d } = this.baseIcon(b.size, b.primary, `other-pin rel-${rel}`);
      L.marker([b.lat, b.lon], { icon, zIndexOffset: 800 })
        .on('click', () => bus.emit('ui:openPlayer', { playerId: p.id }))
        .bindTooltip(`${{ hostile: '⚔️ 敵對', friend: '🤝 友好', neutral: '👤 中立' }[rel]}・${escapeHtml(p.name)}・${escapeHtml(b.name)}`, { direction: 'top', offset: [0, -d / 2] })
        .addTo(this.layers.others);
      // 友好玩家正遭到屍潮攻擊：據點上方顯示屍潮波次，點擊可協防
      if (rel === 'friend' && b.siege) {
        const s = b.siege;
        L.marker([b.lat, b.lon], {
          icon: baseAlertIcon('siege', `屍潮 ${s.wave}/${s.maxWaves}`, d / 2),
          zIndexOffset: 950,
        }).on('click', () => bus.emit('ui:openPlayer', { playerId: p.id }))
          .bindTooltip(`🧟 ${escapeHtml(p.name)} 正遭到屍潮攻擊：第 ${s.wave}/${s.maxWaves} 波・剩 ${s.left} 隻・圍牆 ${s.wallPct}%${s.helpers ? `・🛡️ ${s.helpers} 位協防中` : ''}（點擊查看）`, { direction: 'top' })
          .addTo(this.layers.others);
      }
      // 友好玩家正被 NPC 或玩家攻打：據點上方顯示提示
      const raids = rel === 'friend' ? (b.raids || []).filter((r) => r.at > Date.now()) : [];
      if (raids.length) {
        L.marker([b.lat, b.lon], {
          icon: baseAlertIcon('raid', '被攻打', d / 2 + (b.siege ? 32 : 0)), // 同時有屍潮時往上排，不重疊
          zIndexOffset: 950,
        }).on('click', () => bus.emit('ui:openPlayer', { playerId: p.id }))
          .bindTooltip(`⚔️ ${escapeHtml(p.name)} 的據點正被攻打：${raids.map((r) => `${escapeHtml(r.by)}（約 ${Math.max(1, Math.round((r.at - Date.now()) / 60000))} 分鐘後抵達）`).join('、')}`, { direction: 'top' })
          .addTo(this.layers.others);
      }
    }));
  }

  /** 預覽路線（探索佇列）：與實際出發時相同的繞路規則；依地點與警戒範圍快取，避免每秒重算 */
  plannedRoute(a, b) {
    // 只用 NPC 與其他玩家據點的識別判斷是否需要重算（不每秒建立完整的警戒範圍資料）
    const zonesKey = `${this.game.npcs.list.map((n) => `${n.id}:${n.level}`).join(',')}|${(this.game.world?.others || []).map((o) => `${o.id}:${o.bases.length}`).join(',')}`;
    if (zonesKey !== this.routeZonesKey) {
      this.routeZonesKey = zonesKey;
      this.routeCache = new Map();
    }
    const key = `${a.id || `${a.lat},${a.lon}`}>${b.id || `${b.lat},${b.lon}`}`;
    if (!this.routeCache.has(key)) {
      const ignore = b.id ? this.game.exploration.targetZone(b) : [];
      this.routeCache.set(key, this.game.territory.route(a, b, { ignore }));
    }
    return this.routeCache.get(key);
  }

  /** 圍牆耐久：受損或屍潮來襲時在避難所頭上顯示長條（每秒更新，內容沒變就不重畫） */
  renderWallBars(bases = []) {
    if (!this.map) return;
    const g = this.game;
    const list = bases.map((b) => ({ b, bar: wallBar(g.shelter.wallHp(b) / g.shelter.wallMax(b), g.siege.of(b.id).zombies.length > 0) })).filter((x) => x.bar);
    const key = list.map(({ b, bar }) => `${b.id}:${b.size}:${b.lat},${b.lon}:${bar.pct}`).join('|');
    if (key === this.wallBarKey) return;
    this.wallBarKey = key;
    this.layers.wallBars.clearLayers();
    list.forEach(({ b, bar }) => {
      const { d } = this.baseIcon(b.size, true, 'shelter-pin');
      L.marker([b.lat, b.lon], {
        interactive: false,
        zIndexOffset: 1100,
        icon: L.divIcon({
          className: 'wall-bar', iconSize: [WALL_BAR.w, WALL_BAR.h], iconAnchor: [WALL_BAR.w / 2, d / 2 + WALL_BAR.gap], html: `<i class="${bar.tone}" style="width:${bar.pct}%"></i>`,
        }),
      }).addTo(this.layers.wallBars);
    });
  }

  /** 據點、探索範圍、補給線與探索路線（數量少，每次重建） */
  renderBases(state, sh) {
    this.renderWallBars(state.bases);
    this.layers.shelter.clearLayers();
    this.layers.range.clearLayers();
    state.bases.forEach((b) => {
      const primary = b === sh;
      // 自己據點的警戒範圍
      L.circle([b.lat, b.lon], {
        radius: this.game.territory.alertRadius(b), color: '#ffd54f', weight: 1, dashArray: '2 4', fillOpacity: 0, interactive: false,
      }).addTo(this.layers.range);
      const { icon, d } = this.baseIcon(b.size, primary, 'shelter-pin');
      (this.siegeLayer.headY ||= {})[b.id] = d / 2; // 屍潮標籤的高度
      L.marker([b.lat, b.lon], { icon, zIndexOffset: primary ? 1000 : 900, title: b.name })
        .on('click', () => bus.emit(EVT.OPEN_POI, { poiId: b.poiId }))
        .bindTooltip(`${primary ? '⭐ 避難所' : '🏴 前哨站'}・${escapeHtml(b.name)}`, { direction: 'top', offset: [0, -d / 2] })
        .addTo(this.layers.shelter);
      // 前哨與主要據點之間的補給線
      if (!primary && sh) {
        L.polyline([[sh.lat, sh.lon], [b.lat, b.lon]], { color: '#ffb300', weight: 2, opacity: 0.5 }).addTo(this.layers.range);
      }
    });

    this.layers.routes.clearLayers();
    if (sh) {
      const now = Date.now();
      state.expeditions.forEach((ex) => {
        const p = this.game.exploration.targetOf(ex);
        if (!p) return;
        const from = ex.from || sh;
        const phase = this.game.exploration.progress(ex, now)?.phase;
        const ll = (pts) => pts.map((q) => [q.lat, q.lon]);
        const route = (latlngs, style) => L.polyline(latlngs, { pane: 'routePane', renderer: this.routeRenderer, ...style }).addTo(this.layers.routes);
        const YELLOW = { color: '#ffd54f', weight: 3, opacity: 0.3, dashArray: '4 8', className: 'route-line' };
        const HOME = { color: '#ffab40', weight: 2.5, opacity: 0.3, dashArray: '8 6', interactive: false };
        // 連續探索：已經走過的路線（避難所 → 搜索過的地點）以灰線保留
        if (Array.isArray(ex.trail) && ex.trail.length >= 2) {
          route(ll(ex.trail), { color: '#90a4ae', weight: 2, opacity: 0.2, interactive: false });
        }
        const outPath = ex.path ? ll(ex.path) : [[from.lat, from.lon], [p.lat, p.lon]];
        // 連續探索的回程是另一條路線（從這個地點直接回避難所）
        const backPath = Array.isArray(ex.backPath) && ex.backPath.length >= 2 ? ll(ex.backPath) : null;
        if (!backPath || phase !== 'returning') route(outPath, YELLOW);
        else route(backPath, YELLOW);
        // 已搜索過的地點標上 ✓
        (ex.stops || []).forEach((id) => {
          const s = this.game.exploration.poi(id);
          if (!s || id === ex.poiId) return;
          L.marker([s.lat, s.lon], { icon: this.icon('<div class="queue-pin done">✓</div>', 'queue-icon', 22), interactive: false, zIndexOffset: 690 }).addTo(this.layers.routes);
        });
        // 探索佇列：從目前的目的地依序連到佇列中的每個地點（同樣繞開 NPC 等警戒範圍），並標上順序
        const queued = (ex.queue || []).map((id) => this.game.exploration.poi(id)).filter(Boolean);
        const chainOn = ex.kind === 'explore' && ex.chain !== false;
        if (!queued.length) {
          // 最後一站：預計回家路線（回程中已經畫成黃線）
          if (backPath && phase !== 'returning') route(backPath, HOME);
          return;
        }
        const pts = [p, ...queued];
        const line = [];
        for (let i = 0; i < pts.length - 1; i += 1) {
          const seg = this.plannedRoute(pts[i], pts[i + 1]);
          (i ? seg.slice(1) : seg).forEach((q) => line.push([q.lat, q.lon]));
        }
        route(line, { color: '#8fc3ff', weight: 3, opacity: 0.5, dashArray: '2 7', interactive: false });
        // 連續探索：預計回家路線從佇列最後一個地點畫回避難所
        if (chainOn) route(ll(this.plannedRoute(queued[queued.length - 1], sh)), HOME);
        queued.forEach((q, i) => {
          L.marker([q.lat, q.lon], {
            icon: this.icon(`<div class="queue-pin">${i + 1}</div>`, 'queue-icon', 22),
            interactive: false,
            zIndexOffset: 700,
          }).addTo(this.layers.routes);
        });
      });
    }
  }
}
