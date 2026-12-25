import { btn, helpQ } from './components.js';
import { VEHICLES, VEHICLE_CATS } from '../config/vehicles.js';
import { vehicleIcon } from './itemIcons.js';

/** v19.23：車庫「保留種類」：點選要保留的載具，其他的探索找到時自動拆解 */
export function openVehicleKeep(ui) {
  const vs = ui.game.vehicles;
  const all = Object.keys(VEHICLES);
  const has = (t) => vs.list.filter((v) => v.type === t).length;
  const html = () => {
    const on = all.filter((t) => vs.keeps(t));
    const n = vs.unkept().length;
    const row = ([cat, c]) => {
      const ts = all.filter((t) => VEHICLES[t].cat === cat);
      const full = ts.every((t) => on.includes(t));
      return `<div class="vk-row"><button class="vk-cat ${full ? 'on' : ''}" data-action="vkCat" data-c="${cat}" aria-pressed="${full}">${c.name}<small>${ts.filter((t) => on.includes(t)).length}/${ts.length}</small></button><div class="vk-list">${ts.map((t) => `<button class="vk-c ${on.includes(t) ? 'on' : ''}" data-action="vkType" data-t="${t}" aria-pressed="${on.includes(t)}" title="${VEHICLES[t].name}">${vehicleIcon({ type: t, color: 0 }, 34, VEHICLES[t].icon)}<span>${VEHICLES[t].name}</span>${has(t) ? `<b>${has(t)}</b>` : ''}</button>`).join('')}</div></div>`;
    };
    return `<div class="vk"><div class="vk-head"><span>保留 <b>${on.length}</b>/${all.length} 種</span>${helpQ('<div>亮起的種類會保留；變暗的種類，探索找到時自動拆成廢鐵、螺栓、橡膠，不佔車位。</div><div>自己製作的載具不會自動拆解。</div><div>右上角數字是車庫裡目前有幾台。已經在車庫裡的不會自動消失，要按下方按鈕才會拆；上鎖、升過星、出勤中或已指定給小隊的不會拆。</div>', 'veh-keep')}<span class="vk-r">${btn('全選', 'vkAll', {}, { cls: 'btn-sm' })}${btn('全不選', 'vkNone', {}, { cls: 'btn-sm' })}</span></div>
      ${Object.entries(VEHICLE_CATS).map(row).join('')}
      <div class="vk-foot">${btn(n ? `🔨 拆解車庫裡未保留的 ${n} 台` : '車庫裡沒有要拆解的載具', 'vkScrap', {}, { cls: n ? 'btn-danger' : '', disabled: !n })}</div></div>`;
  };
  ui.modal.open({
    title: '🚗 保留的載具種類',
    body: html(),
    onAction: (action, data, m) => {
      const on = all.filter((t) => vs.keeps(t));
      if (action === 'vkType') vs.setKeep(on.includes(data.t) ? on.filter((t) => t !== data.t) : [...on, data.t]);
      else if (action === 'vkCat') {
        const ts = all.filter((t) => VEHICLES[t].cat === data.c);
        vs.setKeep(ts.every((t) => on.includes(t)) ? on.filter((t) => !ts.includes(t)) : [...on, ...ts]);
      } else if (action === 'vkAll') vs.setKeep(all);
      else if (action === 'vkNone') vs.setKeep([]);
      else if (action === 'vkScrap') {
        const list = vs.unkept();
        if (!list.length || !window.confirm(`拆解 ${list.length} 台載具？\n${list.map((v) => VEHICLES[v.type].name).join('、')}\n會回收部分零件，不能復原。`)) return;
        ui.result(vs.scrapUnkept());
      } else return;
      ui.game.requestSave?.();
      m.update(html());
      ui.refresh(true);
    },
  });
}
