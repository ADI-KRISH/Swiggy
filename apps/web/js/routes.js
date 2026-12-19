import { slotLabel, fmtTime, RESTAURANTS } from '@eventmode/engine';
import { escapeText as esc } from './shared.js';
const stops = [
  [68, 62],
  [295, 45],
  [553, 69],
  [550, 262],
  [270, 291],
  [62, 239],
];
let selected = '',
  trips = [],
  event;
export function routeMap(rows, owner) {
  if (owner !== event) {
    selected = '';
    event = owner;
  }
  trips = rows.map(r => {
    const item = r.x || r.o,
      delivery = r.d || item;
    const index = Math.max(
      0,
      RESTAURANTS.findIndex(x => x.name === item.restaurant),
    );
    const id = [index, item.slot, delivery.batch].join('-');
    return {
      id,
      index,
      name: item.restaurant,
      batch: delivery.batch,
      meals: delivery.meals,
      slot: item.slot,
      eta: fmtTime(r.arrive),
      late: r.late,
      label: r.label,
      pct: r.pct <= 10 ? 0 : (r.pct - 10) / 90,
    };
  });
  return `<section class="card route-card"><div class="route-title"><h3>Delivery map</h3><span>Simulated routes · schematic</span></div><div id="route-map">${paint()}</div></section>`;
}
function paint() {
  const active =
    trips.find(t => t.id === selected) ||
    trips.find(t => t.pct > 0 && t.pct < 1) ||
    trips.find(t => t.pct < 1) ||
    trips[0];
  const kitchens = [...new Map(trips.map(t => [t.index, t])).values()];
  const route = t => {
    const [x, y] = stops[t.index],
      dx = 310 - x,
      dy = 170 - y;
    const mid = y < 170 ? 104 : 216;
    const points = [
      [x, y],
      [x, mid],
      [310, mid],
      [310, 170],
    ];
    let length = t.pct * (Math.abs(dx) + Math.abs(dy)),
      pos = points[0];
    for (const to of points.slice(1)) {
      const [a, b] = pos,
        dist = Math.hypot(to[0] - a, to[1] - b);
      if (length < dist) {
        pos = [a + ((to[0] - a) * length) / dist, b + ((to[1] - b) * length) / dist];
        break;
      }
      length -= dist;
      pos = to;
    }
    return { points: points.join(' '), pos };
  };
  const [rx, ry] = route(active).pos;
  const colour = active.late ? '#ab3527' : '#e64c09';
  return `<svg viewBox="0 0 620 340" aria-label="Simulated kitchen routes to campus" role="group">
<defs><pattern id="blocks" width="84" height="62" patternUnits="userSpaceOnUse"><rect width="84" height="62" fill="#fff"/><rect x="3" y="3" width="78" height="56" rx="8" fill="#e6e9e3"/><path d="M40 3v56" stroke="#f6f7f3" stroke-width="3"/></pattern></defs>
<rect width="620" height="340" fill="url(#blocks)"/><path d="M170 -30Q80 85 182 167T100 380" stroke="#b5dfe9" stroke-width="41" fill="none"/>
<path d="M378 247h101v62H378zM440 12h57v70h-57zM12 129h82v53H12z" fill="#bdddb8"/>
<path d="M0 104H620M0 216H620M310 0V340" stroke="white" stroke-width="16"/>
${kitchens.map(t => `<polyline points="${route(t).points}" stroke="#9cacb8" stroke-width="3" stroke-dasharray="6 5" fill="none"/>`).join('')}
<polyline points="${route(active).points}" stroke="${colour}" stroke-width="7" stroke-linejoin="round" fill="none"/>
<g transform="translate(310 170)"><rect x="-59" y="-20" width="118" height="40" rx="12" fill="#192e37"/><text text-anchor="middle" y="6" fill="white" font-size="18" font-weight="700">Campus</text></g>
${kitchens.map(t => `<g tabindex="0" role="button" aria-label="${esc(t.name)}" data-stop="${t.index}" transform="translate(${stops[t.index].join(' ')})"><title>${esc(t.name)}</title><circle r="21" stroke="white" stroke-width="4" fill="${t.index === active.index ? colour : '#234453'}"/><text text-anchor="middle" y="7" font-size="20" font-weight="700" fill="white">${t.index + 1}</text></g>`).join('')}
${active.pct > 0 && active.pct < 1 ? `<g transform="translate(${rx} ${ry})" pointer-events="none"><circle r="19" fill="${colour}" stroke="white" stroke-width="3"/><path d="M-10 4V-6H3V4ZM3-3H7L11 2V4H3Z" fill="white"/><circle cx="-6" cy="7" r="2.5" fill="white"/><circle cx="7" cy="7" r="2.5" fill="white"/></g>` : ''}</svg>
<div class="route-detail"><label>Follow a trip<select id="trip-choice">${trips.map(t => `<option value="${t.id}" ${t === active ? 'selected' : ''}>${t.index + 1} · ${esc(t.name)} · ${slotLabel(t.slot)} #${t.batch}</option>`).join('')}</select></label>
<strong>${esc(active.name)}</strong><p>${slotLabel(active.slot)} · ${active.meals} meals</p><b style="color:${active.late ? '#ab3527' : '#116043'}">${esc(active.label)}</b><p>Arrival · ${active.eta}</p><progress max="1" value="${active.pct}"></progress>
<button class="btn ghost small" id="follow">Follow active trip</button></div>`;
}
export function bindMap(root) {
  function choose(id) {
    selected = id;
    document.getElementById('route-map').innerHTML = paint();
  }
  root.addEventListener('change', e => {
    if (e.target.id === 'trip-choice') {
      choose(e.target.value);
      document.getElementById('trip-choice').focus();
    }
  });
  const pick = e => {
    if (e.target.id === 'follow') return choose('');
    const stop = e.target.closest('[data-stop]');
    if (stop) {
      const list = trips.filter(t => t.index === Number(stop.dataset.stop));
      choose((list.find(t => t.pct > 0 && t.pct < 1) || list.find(t => t.pct < 1) || list[0]).id);
    }
  };
  root.addEventListener('click', pick);
  root.addEventListener('keydown', e => {
    if (e.target.closest('[data-stop]') && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      pick(e);
    }
  });
}
