import { slotLabel, refillPrice } from '@eventmode/engine';
import { escapeText as esc } from './shared.js';
const money = n => '₹' + Math.round(n).toLocaleString('en-IN');
export function report(state, plan, data) {
  const e = state.event;
  const rows = [...new Set([...e.slots, ...Object.keys(data.meals)])].map(slot => {
    const orders = plan.orders.filter(o => o.slot === slot);
    const m = data.meals[slot] || { served: [], extra: 0 };
    const boxes = orders.reduce((n, o) => n + o.qty, 0) + m.extra;
    const served = m.served.length;
    return {
      slot,
      boxes,
      served,
      remaining: Math.max(0, boxes - served),
      cost: orders.reduce((n, o) => n + o.total, 0) + m.extra * refillPrice,
    };
  });
  const sum = key => rows.reduce((n, r) => n + r[key], 0);
  const supplies = data.purchases.reduce((n, p) => n + p.total, 0);
  const cost = plan.totals.total + supplies + Object.values(data.meals).reduce((n, m) => n + m.extra * refillPrice, 0);
  return { rows, boxes: sum('boxes'), served: sum('served'), remaining: sum('remaining'), cost, supplies };
}
export function insights(root, state, plan, data, prefix) {
  const { rows, boxes, served, remaining, cost, supplies } = report(state, plan, data);
  const { budget } = state.event;
  const pct = boxes ? Math.round((served / boxes) * 100) : 0;
  const maximum = Math.max(...rows.map(r => r.boxes), 1);
  const surplus = plan.surplus;
  root.innerHTML = `<div class="deskhead"><div><h2>Event analytics</h2>${prefix}</div><button id="export-report" class="btn ghost">Download CSV</button></div>
<div class="kpis">${[
    [money(cost), 'Planned spend'],
    [money(Math.abs(budget - cost)), cost > budget ? 'Over budget' : 'Budget remaining'],
    [served + ' / ' + boxes, 'Meal collections'],
    [remaining, 'Unclaimed meals'],
  ]
    .map(([v, k]) => `<div class="kpi"><b>${v}</b>${k}</div>`)
    .join('')}</div>
<div class="grid2 insights"><article class="card"><h3>Meal distribution</h3><p class="hint">Collected · planned including top-ups</p>
${rows.map(r => `<div class="series"><div><b>${esc(slotLabel(r.slot))}</b><span>${r.served} / ${r.boxes}</span></div><div class="bar-base" style="width:${(100 * r.boxes) / maximum}%"><div style="width:${Math.min(100, (100 * r.served) / (r.boxes || 1))}%"></div></div></div>`).join('')}
<a class="btn ghost action-link" href="#passes">Open meal counter →</a></article>
<article class="card"><h3>Surplus and rescue</h3><div class="collection"><div style="--portion:${Math.min(pct, 100)}%"><b>${pct}%</b></div><p>Collected so far<br><strong>${remaining} unclaimed</strong></p></div>
<p>${surplus.meals} planned spare meals (about ${surplus.kg} kg). Unclaimed meals include upcoming slots and are not measured waste.</p>
<b>${state.pickup ? 'Pickup requested · simulation' : 'No pickup requested'}</b><p class="hint">${surplus.partner ? 'Suggested partner · ' + esc(surplus.partner.name) : 'No partner matched yet'}</p><a class="btn ghost action-link" href="#event-day">View pickup options →</a></article>
<article class="card"><h3>Where the budget goes</h3>${[...rows.map(r => [slotLabel(r.slot), r.cost]), ['Supplies', supplies]].map(([k, n]) => `<div class="series"><div><b>${esc(k)}</b><span>${money(n)}</span></div><div class="bar-base"><div class="orange" style="width:${(100 * n) / (cost || 1)}%"></div></div></div>`).join('')}<small>Includes emergency orders · ${money(plan.totals.discount + plan.totals.rewards)} in base plan savings</small></article>
<article class="card"><h3>Attendance signals</h3><p>${state.responses.length} RSVPs · ${state.event.headcount} invited</p>
${rows.map(r => `<div class="lineup"><b>${slotLabel(r.slot)}</b><span>${state.responses.filter(x => x.attend?.[r.slot]).length} RSVPs · ${data.meals[r.slot]?.arrivals || '—'} on site</span></div>`).join('')}<p><a class="btn ghost action-link" href="#command">Adjust attendance →</a></p></article></div>`;
  document.getElementById('export-report').onclick = () => {
    const lines = [
      ['Meal', 'Planned incl top-ups', 'Collected', 'Unclaimed', 'Cost INR'],
      ...rows.map(r => [slotLabel(r.slot), r.boxes, r.served, r.remaining, r.cost]),
      ['Supplies', '', '', '', supplies],
      ['Total', boxes, served, remaining, cost],
      ['Budget', '', '', '', budget],
      ['Spare meals', surplus.meals],
      ['Pickup requested', state.pickup ? 'Yes' : 'No'],
    ];
    const url = URL.createObjectURL(new Blob([lines.map(row => row.join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'event-analytics.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}
