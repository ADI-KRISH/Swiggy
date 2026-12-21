import { api } from './api.js';
import { escapeText as esc } from './shared.js';
import { PRESETS, slotLabel } from '@eventmode/engine';
const $ = id => document.getElementById(id);
const amount = n => '₹' + n.toLocaleString('en-IN');
const format = s =>
  new Date(s + 'T12:00:00').toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' });
function bucket(e) {
  if (['done', 'cancelled'].includes(e.status)) return 'Past';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
  return e.status === 'live' || e.date === today ? 'Today' : e.date < today ? 'Past' : 'Upcoming';
}
export function hub({ open, flushSync, fail, copyText, runDemo }) {
  const root = $('hub');
  let current,
    active,
    owner,
    filter = 'All',
    seq = 0,
    last = '';
  async function refresh(quiet = false) {
    if (!active) return;
    const generation = ++seq;
    const e = current.event;
    if (!e.id) {
      root.innerHTML = `<section class="public-banner"><small>ORGANISER WORKSPACE</small><h2>${active === 'events' ? 'My events' : 'Event portals'}</h2><p>Use a live demo account to manage events and share links.</p><button id="start-live" class="btn dark">Try the demo →</button></section>`;
      $('start-live').onclick = runDemo;
      return;
    }
    try {
      if (!quiet) await flushSync();
      if (seq !== generation) return;
      const path = `/api/events/${e.id}/portals`;
      const data = await api.get(active === 'events' ? '/api/events' : path);
      if (seq !== generation) return;
      const json = JSON.stringify(data);
      if (quiet && last === json) return;
      last = json;
      if (active === 'events') {
        const events = data.events;
        const visible = events.filter(x => filter === 'All' || bucket(x) === filter);
        root.innerHTML = `<section class="public-banner"><small>ORGANISER WORKSPACE</small><h2>My events</h2><p>${events.length} ${events.length === 1 ? 'event' : 'events'} · ${events.reduce((a, x) => a + x.headcount, 0).toLocaleString('en-IN')} invitations</p></section>
<div class="hub-tools"><div class="filters">${['All', 'Upcoming', 'Today', 'Past'].map(k => `<button data-filter="${k}" aria-pressed="${k === filter}">${k}</button>`).join('')}</div>
<form id="new-event"><select aria-label="Event template" id="template">${Object.entries(PRESETS)
          .map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`)
          .join('')}</select><button class="btn">+ New event</button></form></div>
<div class="event-list">${visible.map(x => `<article class="card eventrow"><div class="cal"><b>${x.date.slice(-2)}</b>${format(x.date).split(' ')[1]}</div><div><small>${esc(x.type)} · ${format(x.date)}</small><h3>${esc(x.name)}</h3></div><div>${x.headcount} invited<br><b>${amount(x.budget)}</b></div><strong class="status">${esc(x.status)}</strong><button class="btn ghost" data-event="${x.id}" ${x.status === 'cancelled' ? 'disabled' : ''}>${e.id === x.id ? 'Current' : 'Open'} →</button></article>`).join('') || '<p>No events in this view.</p>'}</div>`;
        root.querySelectorAll('[data-filter]').forEach(
          b =>
            (b.onclick = () => {
              filter = b.dataset.filter;
              refresh();
            }),
        );
        root.querySelectorAll('[data-event]').forEach(b => (b.onclick = () => open(b.dataset.event)));
        $('new-event').onsubmit = async ev => {
          ev.preventDefault();
          const b = ev.target.querySelector('button');
          b.disabled = true;
          try {
            const made = await api.post('/api/events', { preset: $('template').value });
            await open(made.id);
          } catch (err) {
            fail(err);
          } finally {
            b.disabled = false;
          }
        };
      } else {
        const link = owner ? location.origin + '/rsvp.html?t=' + owner.token : '';
        const kitchens = [...new Set(data.orders.map(o => o.kitchen))];
        const share = (url, label) =>
          `<div class="share"><a class="btn ghost action-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a><button class="btn ghost small" data-copy="${esc(url)}">Copy link</button></div>`;
        root.innerHTML = `<div class="deskhead"><h2>Event portals</h2><button id="reload-portals" class="btn ghost small">Refresh</button></div>
<div class="kitchen-grid"><section class="card"><h3>Attendees</h3><p>${current.confirmed ? 'RSVPs closed. Existing passes remain available.' : 'Share the RSVP link. Guests get their own meal pass after responding.'}</p>
${link && !current.confirmed ? share(link, 'Open RSVP') : ''}
<form id="point"><label>Pickup point<input id="where" maxlength="120" placeholder="Main hall · Gate 2" value="${esc(data.pickup)}"></label><button class="btn">Update passes</button></form><p class="hint">Changes appear on existing passes.</p></section>
<section><h3>Restaurant partners</h3><p>Share each private link only with its kitchen. Preparation updates are separate from simulated delivery trips.</p>
${
  kitchens
    .map(k => {
      const orders = data.orders.filter(o => o.kitchen === k),
        first = orders[0],
        token = data.links.find(l => l.kitchen === k)?.token;
      return `<article class="card job"><h3>${esc(first.name)}</h3><small>Capacity · ${first.capacity} per meal</small>
${orders.map(o => `<div class="lineup"><b>${slotLabel(o.slot)} · ${o.qty} boxes</b><strong class="status">${esc(o.stage)}</strong></div>`).join('')}
${token ? share(location.origin + '/portal.html#partner/' + token, 'Open kitchen') : ''}
<button class="btn ${token ? 'ghost small' : ''}" data-kitchen="${esc(k)}" data-revoke="${!!token}">${token ? 'Revoke link' : 'Create kitchen link'}</button></article>`;
    })
    .join('') || '<div class="card">Confirm orders in <a href="#plan">Meal plan</a> to invite kitchens.</div>'
}</section></div>`;
        $('reload-portals').onclick = () => refresh();
        async function update(body) {
          try {
            await api.post(path, body);
            await refresh();
          } catch (err) {
            fail(err);
          }
        }
        $('point').onsubmit = ev => {
          ev.preventDefault();
          update({ pickup: $('where').value });
        };
        root.querySelectorAll('[data-copy]').forEach(b => (b.onclick = () => copyText(b.dataset.copy, 'Link')));
        root
          .querySelectorAll('[data-kitchen]')
          .forEach(
            b => (b.onclick = () => update({ kitchen: b.dataset.kitchen, revoke: b.dataset.revoke === 'true' })),
          );
      }
    } catch (err) {
      if (seq === generation) {
        root.textContent = 'Could not load this workspace. Reopen the tab to retry.';
        fail(err);
      }
    }
  }
  if (window.qrcode)
    window.setInterval(() => {
      if (active === 'portals' && !document.hidden && document.activeElement?.id !== 'where') refresh(true);
    }, 10000);
  return (tab, state, link) => {
    const next = ['events', 'portals'].includes(tab) ? tab : null;
    root.hidden = !next;
    if (next !== active || state !== current || owner !== link) {
      seq++;
      active = next;
      current = state;
      owner = link;
      last = '';
      root.innerHTML = '';
      if (next) {
        root.textContent = 'Loading workspace…';
        refresh();
      }
    }
    return !!next;
  };
}
