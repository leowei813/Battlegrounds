import { fieldScene, facIcon, baseIcon, PD_BG } from '../map/defenseArt.js';
import { openPosDef } from './PosDefView.js';
import { openArena, ARENA_BG } from './ZombieArenaView.js';
import { ZORDERS } from '../config/zombieArena.js';
import { HORDE } from '../config/roads.js';
import { poiIconImg } from '../map/poiIcons.js';
import { zombieImg } from './zombieArt.js';

/**
 * v19.18：新玩法介紹。每個新玩法上線後，玩家第一次登入時自動顯示一次（存檔 state.seenIntros 記錄看過的），
 * 設定頁可以再看。新增玩法時在 INTROS 最前面加一筆。
 */
export const INTROS = [
  {
    id: 'horde',
    name: '遊蕩屍群',
    icon: '🧟',
    go: (ui) => ui.switchTab('map'),
    goLabel: '前往地圖',
    pages: () => {
      const z = (w, n, c) => `<div>${poiIconImg('zombie', 'normal', w).html.replace(/^<(\w+) /, `<$1 style="width:${w}px;height:auto;max-width:none" `)}<br><b style="color:${c}">×${n}</b></div>`;
      return [
        ['🧟 屍群開始移動了', `<div class="fi-icons">${z(64, 12, '#fff')}<div><span style="font-size:40px">➜</span></div>${z(64, 18, '#fff')}</div>`, '<p>地圖上的屍群不再停在路口，會<b>沿著道路緩慢移動</b>，白色箭頭是目前的方向。</p><p>隊伍路上遇到就可能交戰，出發時可以勾選「避開屍群」，會依你經過的時間判斷。</p>'],
        ['⚠️ 碰在一起會合併', `<div class="fi-icons">${z(56, 12, '#fff')}${z(76, 34, '#ffca28')}${z(96, 52, '#ff8a80')}</div>`, `<p>兩群靠近會合成一群，最多 <b>${HORDE.mergeMax} 隻</b>。</p><ul><li><b>大型屍群</b>（${HORDE.tiers[1].min} 隻以上）與<b>巨型屍群</b>（${HORDE.tiers[0].min} 隻以上）越來越危險，獎勵也更高</li><li>趁還小的時候清掉，或等牠變大再挑戰</li></ul>`],
        ['⚔️ 派隊攔截', '<div class="fi-icons"><div><span style="font-size:56px">🎯</span></div></div>', '<p>點屍群可以看組成、建議戰力與方向，隊伍會直接前往預計會合的位置。</p><p>途中合併會遇到變大的那群；被別人先擊退就會撲空返回。每 4 小時全圖重新分布。</p>'],
      ];
    },
  },
  {
    id: 'zarena',
    name: '屍鬥大競技場',
    icon: '🏟️',
    go: (ui) => openArena(ui),
    goLabel: '前往大競技場',
    pages: () => [
      ['🏟️ 24 隻殭屍大混戰', `<img src="${ARENA_BG}" alt="">`, '<p>每晚 <b>21:30</b>，每人派 1 隻圈養的殭屍進場混戰。人數不足由 NPC 補滿。</p><ul><li>每天 00:00～17:00 報名，選好殭屍和進場位置</li><li>殭屍不會受傷或死亡，出賽後休息 2 天</li></ul>'],
      ['🎯 每階段下一個指令', `<div class="fi-icons">${Object.values(ZORDERS).map((o) => `<div><span style="font-size:40px">${o.icon}</span><br>${o.name}</div>`).join('')}</div>`, '<p>共 6 階段，每階段可以換一次指令。看血量、敵人和毒氣圈決定要打、要躲還是搶補給。下一階段的補給位置會提前在場上用虛線圈標出。</p><p>沒上線時，會照報名時選的打法自動戰鬥。</p>'],
      ['⚡ 絕招與積分', `<div class="fi-icons">${['berserker', 'tank', 'climber', 'night'].map((s) => `<div>${zombieImg(s, 70)}</div>`).join('')}</div>`, '<p>每個種類都有自己的絕招，能量滿了自動施放，也可以先保留到關鍵時刻。</p><p><b>名次看積分</b>：活得久、咬倒敵人、造成傷害和搶到補給都算分。依名次拿腐肉、變異組織、兌換幣和殭屍經驗。</p><p>沒參賽也能到 <b>🎰 地下賭場 → 大競技場</b> 下注（17:00～21:20）。報名入口在 <b>🧟 殭屍圈養欄</b> 標題右側。</p>'],
    ],
  },
  {
    id: 'pdef',
    name: '陣地防線',
    icon: '🏰',
    go: (ui) => openPosDef(ui),
    goLabel: '前往陣地防線',
    pages: (mobile) => {
      const sc = fieldScene(mobile ? 330 : 560);
      return [
        ['🏰 全服一起守住陣地', `<img src="${PD_BG.src}" alt="">`, '<p>地圖上的<b>舊橋軍事基地</b>是全服共用的陣地。每晚 <b>20:00</b> 屍潮會從右上方湧向防線，所有玩家一起建造防禦設施守住它。</p><ul><li>守住：大家都拿補給箱、抽戰術卡，連勝越多獎勵越好</li><li>失守：連勝歸零，部分設施受損</li></ul>'],
        ['🛠️ 建造、升級與組合技', `<div class="fi-icons">${[['mg', '機槍塔'], ['fire', '火焰'], ['light', '探照燈'], ['mine', '地雷'], ['fence', '電網']].map(([k, n]) => `<div><img src="${facIcon(k, 2).src}" alt="">${n}</div>`).join('')}</div>`, '<p>每人每天可以蓋 <b>1 座</b>設施，大家一起捐材料升級。</p><ul><li>相鄰的設施會觸發<b>組合技</b>（探照燈＋機槍塔＝照明暴擊）</li><li>升到 Lv3 投票選<b>進化方向</b></li><li>插旗<b>求援</b>，請大家幫忙修復或升級</li></ul>'],
        ['📡 雷達情報', `<div class="fi-icons"><div><img src="${baseIcon('radar')}" alt="" class="big">雷達站</div></div>`, '<p>雷達站等級越高，越早知道今晚的屍潮：每波特性、從哪幾列進攻、精確數量，甚至首領要攻擊哪裡。</p><p>依情報把設施蓋在對的位置，才能撐過高連勝。</p>'],
        ['🃏 戰術卡', '<div class="fi-cards"><div class="cd"><div class="a">🚁</div><b>直升機掃射</b>稀有</div><div class="cd r1"><div class="a">🔧</div><b>緊急修補</b>普通</div><div class="cd r3"><div class="a">📢</div><b>誘敵廣播</b>史詩</div></div>', '<p>每天免費領 1 張，守住後依貢獻抽卡。開戰前預約「第幾波、哪個位置」使用。</p><ul><li>手牌最多 10 張、同種 3 張</li><li>每月一個賽季，賽季結束未用的卡換成兌換幣</li></ul>'],
        ['📺 20:00 一起觀戰', `<img src="${PD_BG.src}" alt="" style="filter:saturate(1.2) hue-rotate(-10deg)">`, '<p>開戰時所有人看同一場戰鬥：誰的戰術卡發動、哪座設施擊殺最多、首領衝進來的瞬間都會即時顯示。</p><p>可以隨時從地圖左上角的 <b>🏰 陣地防線</b> 進入，設定頁也能再看一次這份介紹。</p>'],
      ];
    },
  },
];

function seen(g) {
  if (!Array.isArray(g.state.seenIntros)) g.state.seenIntros = [];
  return g.state.seenIntros;
}

/** 打開某個玩法的介紹 */
export function openFeatureIntro(ui, id, { onClose } = {}) {
  const it = INTROS.find((x) => x.id === id) || INTROS[0];
  if (!it) return null;
  const pages = it.pages(window.innerWidth < 700);
  let p = 0;
  const body = () => {
    const [t, hero, txt] = pages[p];
    const last = p === pages.length - 1;
    return `<div class="fi"><div class="fi-hero"><span class="fi-tag">${p + 1} / ${pages.length}</span>${hero}</div><div class="fi-ct"><h3>${t}</h3>${txt}</div>
    <div class="fi-ft"><div class="fi-dots">${pages.map((_, i) => `<i class="${i === p ? 'on' : ''}" data-action="fiPage" data-p="${i}"></i>`).join('')}</div>${p ? '<button class="btn" data-action="fiPrev">上一頁</button>' : '<button class="btn" data-action="close">之後再看</button>'}${last ? `<button class="btn btn-primary" data-action="fiGo">${it.goLabel}</button>` : '<button class="btn btn-primary" data-action="fiNext">下一頁</button>'}</div></div>`;
  };
  const m = ui.modal.open({
    title: `🆕 新玩法：${it.icon} ${it.name}`,
    body: body(),
    onClose,
    onAction: (a, d, h) => {
      if (a === 'fiNext') p = Math.min(pages.length - 1, p + 1);
      if (a === 'fiPrev') p = Math.max(0, p - 1);
      if (a === 'fiPage') p = Number(d.p) || 0;
      if (a === 'fiGo') { h.onClose = null; h.close(); it.go(ui); return; }
      h.update(body());
    },
  });
  m.el.querySelector('.modal')?.classList.add('fi-modal');
  return m;
}

/** 有還沒看過的新玩法介紹就顯示（一次一個）；有顯示回傳 true */
export function showFeatureIntro(ui, { onClose } = {}) {
  const g = ui.game;
  const s = seen(g);
  const it = INTROS.find((x) => !s.includes(x.id));
  if (!it) return false;
  s.push(it.id);
  g.requestSave?.();
  openFeatureIntro(ui, it.id, { onClose });
  return true;
}
