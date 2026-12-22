import { api, detect } from './api.js';
import { escapeText as esc, stages } from './shared.js';
const [role, key] = location.hash.slice(1).split('/');
const headers = { 'X-Portal-Key': key };
const $ = id => document.getElementById(id);
const board = $('board');
const guest = role === 'guest';
$('role').textContent = guest ? 'My meal pass' : 'Kitchen partner';
document.body.classList.add(guest ? 'guest' : 'partner');
const date = s =>
  new Date(s + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
let previous = '',
  busy = false;
function pass(d) {
  const qr = window.qrcode(0, 'M');
  qr.addData(d.code);
  qr.make();
  const src = qr.createDataURL(7, 28);
  board.innerHTML = `<div class="public-banner"><small>${date(d.date)}</small><h2>${esc(d.event)}</h2><p>${esc(d.name)} · Guest #${d.number}</p></div>
<div class="card stub"><div class="pass-body"><h3>${esc(d.pickup || 'Collection point pending')}</h3><p class="hint">${esc(d.diet)} · ${d.allergies.length ? 'Allergies: ' + esc(d.allergies.join(', ')) : d.noAllergies ? 'No allergies' : 'Allergies not answered'}</p>
${d.slots.map(s => `<div class="lineup"><b>${esc(s.label)}</b><span>${esc(s.time)}</span><strong class="status">${s.collected ? 'Collected' : d.status === 'draft' || d.status === 'planned' ? 'Reserved' : 'Scheduled'}</strong></div>`).join('') || '<p>No meals selected. Contact your organiser.</p>'}</div>
<div class="tear"><img src="${src}" alt="Your collection QR"><h3>Show this code at pickup</h3><p class="hint">One scan per meal. Bookmark this page to see updates.</p><a class="btn" download="meal-pass-${d.number}.gif" href="${src}">Save QR</a><button class="btn ghost" id="print">Print pass</button></div></div>`;
  $('print').onclick = () => window.print();
}
function kitchen(d) {
  const groups = [...new Set(d.orders.map(o => o.slot))];
  board.innerHTML = `<section class="public-banner"><small>${date(d.date)} · ${esc(d.event)}</small><h2>${esc(d.name)}</h2><p>${d.orders.length} orders · ${d.orders.reduce((n, o) => n + o.qty, 0)} meals</p></section>
<div class="kitchen-grid"><aside class="card"><h3>Kitchen capacity</h3><p class="hint">Reserved for this event, per meal. Maximum ${d.maximum}.</p>
<form id="capacity"><label>Boxes per meal<input id="limit" type="number" min="1" max="${d.maximum}" value="${d.capacity}" required></label><button class="btn ghost">Save capacity</button></form>
${groups
  .map(s => {
    const n = d.orders.filter(o => o.slot === s && o.stage !== 'requested').reduce((a, o) => a + o.qty, 0);
    return `<p>${esc(s)} · ${n} / ${d.capacity} accepted</p><progress value="${n}" max="${d.capacity}"></progress>`;
  })
  .join('')}</aside>
<section><div class="deskhead"><h2>Prep queue</h2><button class="btn ghost" id="refresh">Refresh</button></div>
${
  d.orders
    .map(o => {
      const next = stages[o.stage];
      return `<article class="card job"><div class="lineup"><b>${esc(o.code)} · ${esc(o.slot)} · ${esc(d.times[o.slot])}</b><strong class="status">${esc(o.stage)}</strong></div>
<h3>${o.qty} boxes</h3>${(o.items || []).map(i => `<div class="lineup"><span>${esc(i.name)} ${i.allergy ? '<b> · ' + esc(i.allergy) + '-free</b>' : ''}</span><b>× ${i.qty}</b></div>`).join('')}
${next ? `<button class="btn" data-order="${o.id}" data-stage="${next[0]}">${next[1]}</button>` : '<p>Ready for handoff</p>'}</article>`;
    })
    .join('') || '<p>No active orders.</p>'
}</section></div>`;
  $('capacity').onsubmit = e => {
    e.preventDefault();
    refresh({ capacity: +$('limit').value });
  };
  $('refresh').onclick = () => refresh();
  board.querySelectorAll('[data-order]').forEach(b => (b.onclick = () => refresh({ ...b.dataset })));
}
async function refresh(action) {
  if (busy) return;
  busy = true;
  try {
    if (action) await api.post('/api/partner', action, headers);
    const d = await api.get(guest ? '/api/guest' : '/api/partner', headers);
    const json = JSON.stringify(d);
    if (previous !== json || action) {
      if (guest) pass(d);
      else kitchen(d);
      previous = json;
    }
    $('notice').textContent = action ? 'Changes saved' : '';
  } catch (e) {
    $('notice').textContent = e.message;
    if (!previous || e.status === 404) {
      board.innerHTML = '';
      previous = '';
    }
  } finally {
    busy = false;
  }
}
window.addEventListener('hashchange', () => location.reload());
if (await detect()) {
  await refresh();
  setInterval(() => {
    if (!document.hidden && document.activeElement?.id !== 'limit') refresh();
  }, 12000);
} else board.textContent = 'Unable to reach Event Mode. Please reload.';
