import { api } from './api.js';
import { escapeText as esc } from './shared.js';
import { slotLabel } from '@eventmode/engine';
const $ = id => document.getElementById(id);
const money = n => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
export function swiggyFood() {
  const root = $('swiggy-food');
  let owner,
    seq = 0;
  return async (tab, state, plan, demo) => {
    if (tab !== 'swiggy') {
      if (owner) {
        root.replaceChildren();
        owner = null;
        seq++;
      }
      root.hidden = true;
      return;
    }
    if (owner === state) return;
    owner = state;
    const run = ++seq;
    root.hidden = false;
    root.innerHTML = `<div class="deskhead"><div><h2>Swiggy Food</h2><p class="hint">Find restaurants and check a dish against your meal budget.</p></div><span class="status" id="food-source">Read only</span></div><div class="card" id="food-panel"></div><p role="status" id="food-status"></p><div id="food-content"></div>`;
    const panel = $('food-panel'),
      content = $('food-content'),
      message = $('food-status');
    if (!state.event.id) {
      panel.innerHTML =
        '<h3>Start with an organiser session</h3><p>Sign in or use a demo event to explore the sample catalogue. Live search requires a separate Swiggy sign-in.</p><button class="btn" id="food-demo">Try the demo</button>';
      $('food-demo').onclick = demo;
      return;
    }
    let sample = false,
      connected = false,
      addressId = '',
      origin,
      query = '',
      menu,
      trimmed = false,
      restaurant,
      slot = state.event.slots[0];
    async function task(fn) {
      if (run !== seq || root.inert) return;
      root.inert = true;
      message.textContent = 'Loading…';
      try {
        await fn();
        if (run === seq && message.textContent === 'Loading…') message.textContent = '';
      } catch (e) {
        if (run === seq) message.textContent = e.message || 'Could not load restaurants.';
      } finally {
        root.inert = false;
      }
    }
    function controls() {
      $('food-source').textContent = sample
        ? 'Sample MCP • offline catalogue'
        : connected
          ? 'Swiggy MCP • connected'
          : 'Account not connected';
      panel.innerHTML = `<div class="food-actions">${connected ? '<button id="food-live" class="btn">Load saved addresses</button><button class="btn ghost" id="unlink">Disconnect</button>' : '<button id="food-connect" class="btn">Connect Swiggy</button>'}<button id="food-sample" class="btn ghost">Explore sample menus</button></div>
<p class="hint">Live search sends your chosen address ID and search to Swiggy. This tool can only browse addresses, restaurants and menus. It cannot change your cart or place orders.</p>`;
      if (connected) {
        $('food-live').onclick = () => task(() => addresses(false));
        $('unlink').onclick = () =>
          task(async () => {
            await api.post('/api/swiggy/disconnect');
            if (run !== seq) return;
            connected = false;
            sample = false;
            content.replaceChildren();
            controls();
          });
      } else
        $('food-connect').onclick = () =>
          task(async () => {
            if (location.origin !== origin) {
              // On a hosted copy the server only knows its internal localhost address, so don't send people there.
              message.textContent = ['localhost', '127.0.0.1'].includes(new URL(origin).hostname)
                ? 'Swiggy sign-in works only when the app runs on your own computer. Use Explore sample menus here.'
                : 'To sign in, open ' + origin + '/#swiggy';
              return;
            }
            const { url } = await api.post('/api/swiggy/connect');
            if (run === seq && new URL(url).origin === 'https://mcp.swiggy.com') {
              window.sessionStorage.setItem('swiggy-return-event', state.event.id);
              location.assign(url);
            }
          });
      $('food-sample').onclick = () => task(() => addresses(true));
    }
    async function read(action) {
      const result = await api.post('/api/swiggy/read', { sample, action });
      if (run !== seq) throw Error('View changed');
      message.textContent = `${sample ? 'Sample server' : 'Swiggy Food MCP'} · ${result.tool} · ${result.rows.length} results`;
      return result;
    }
    async function addresses(useSample, page = 1) {
      sample = useSample;
      addressId = '';
      query = '';
      content.replaceChildren();
      controls();
      const { rows, more } = await read({ tool: 'get_addresses', page });
      content.innerHTML = `<form id="food-search" class="card"><label>Delivery address<select id="food-address" required><option value="">Choose an address</option>${rows.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>
<label>Restaurant or cuisine<input type="search" id="food-query" maxlength="100" required placeholder="Try biryani"></label><button class="btn" ${rows.length ? '' : 'disabled'}>Search</button></form>
${!rows.length ? '<p>Add a delivery address in Swiggy and try again.</p>' : ''}
${page > 1 ? '<button id="prev-address" class="btn ghost">Previous addresses</button>' : ''}${more ? '<button id="more-address" class="btn ghost">More addresses</button>' : ''}
<div id="food-results"></div>`;
      if (sample) {
        $('food-address').selectedIndex = 1;
        $('food-query').value = 'biryani';
      }
      if (more) $('more-address').onclick = () => task(() => addresses(sample, page + 1));
      if (page > 1) $('prev-address').onclick = () => task(() => addresses(sample, page - 1));
      $('food-address').onchange = () => {
        $('food-results').replaceChildren();
      };
      $('food-search').onsubmit = ev => {
        ev.preventDefault();
        task(search);
      };
    }
    async function search() {
      addressId = $('food-address').value;
      query = $('food-query').value.trim();
      const results = $('food-results');
      results.replaceChildren();
      const { rows } = await read({ tool: 'search_restaurants', addressId, query });
      results.innerHTML = `<div class="grid2">${rows.map((r, i) => `<article class="card"><h3>${esc(r.name)}</h3><p>${esc([r.area, r.cuisines].filter(Boolean).join(' · '))}</p><p class="hint">${esc([r.rating && '★ ' + r.rating, r.eta && r.eta + ' min', r.status].filter(Boolean).join(' · '))}</p><button class="btn ghost" data-food="${i}" ${r.id ? '' : 'disabled'}>View menu</button></article>`).join('') || '<p>No matches. Try a different cuisine.</p>'}</div>`;
      results
        .querySelectorAll('[data-food]')
        .forEach(b => (b.onclick = () => task(() => openMenu(rows[b.dataset.food], 1))));
    }
    async function openMenu(r, page) {
      const result = await read({ tool: 'get_restaurant_menu', addressId, restaurantId: r.id, page });
      restaurant = r;
      menu = result.rows;
      trimmed = !!result.trimmed;
      $('food-results').innerHTML =
        `<div class="card"><button id="back-food" class="btn ghost small">← Restaurants</button><h3>${esc(restaurant.name)}</h3><p>${sample ? 'Sample menu' : 'Swiggy menu'} · Page ${page}</p>
<label>Compare for<select id="food-slot">${state.event.slots.map(s => `<option value="${s}" ${slot === s ? 'selected' : ''}>${slotLabel(s)}</option>`).join('')}</select></label>
<div id="dishes"></div><div class="food-actions">${page > 1 ? '<button class="btn ghost" id="prev-menu">Previous page</button>' : ''}${result.more ? '<button class="btn ghost" id="next-menu">More categories</button>' : ''}</div></div>`;
      $('back-food').onclick = () => task(search);
      $('food-slot').onchange = () => {
        slot = $('food-slot').value;
        compare();
      };
      if (page > 1) $('prev-menu').onclick = () => task(() => openMenu(r, page - 1));
      if (result.more) $('next-menu').onclick = () => task(() => openMenu(r, page + 1));
      compare();
    }
    function compare() {
      const n = plan.demand.find(d => d.slot === slot)?.planned || 0;
      const base = plan.orders.filter(o => o.slot === slot).reduce((sum, o) => sum + o.food, 0);
      const avg = n ? base / n : 0;
      const priceNote = item =>
        !item.available
          ? 'Out of stock'
          : item.price === null
            ? 'Price unavailable'
            : (item.variants ? 'From ' : 'Listed price ') +
              money(item.price) +
              (item.variants ? ' · options change the price' : '');
      $('dishes').innerHTML =
        `<p><b>${n} planned servings · ${money(base)} food subtotal${n ? ' · about ' + money(avg) + ' per serving' : ''}</b></p>
<p class="hint">Estimate for one item per serving, before discounts, tax and delivery. The unit price is filled in from Swiggy's listing and can be edited. Verify it, bulk availability and dietary needs with the kitchen. Your plan stays unchanged.</p>
${trimmed ? '<p class="hint">Swiggy shows only the first 10 dishes in each category, so some dishes are not listed here.</p>' : ''}
${
  menu
    .map(
      (
        item,
        i,
      ) => `<div class="lineup"><div><b>${esc(item.name)}</b><div class="hint">${esc(priceNote(item))}</div></div>
${item.available && n ? `<label>Unit price (₹)<input data-cost="${i}" type="number" min="0.01" step="0.01" max="100000" value="${item.price !== null && !item.variants ? item.price : ''}" placeholder="${item.variants ? 'Enter chosen option ₹' : 'Confirm ₹'}"></label><output id="cost-${i}"></output>` : ''}</div>`,
    )
    .join('') || '<p>No menu items returned.</p>'
}`;
      $('dishes')
        .querySelectorAll('[data-cost]')
        .forEach(input => {
          input.oninput = () => {
            const unit = Number(input.value),
              sum = unit * n;
            $('cost-' + input.dataset.cost).textContent =
              input.value && input.validity.valid
                ? `${money(sum)} for ${n} · ${money(Math.abs(unit - avg))} ${unit > avg ? 'above' : 'below'} the plan's per-serving average`
                : '';
          };
          input.oninput();
        });
    }
    await task(async () => {
      const status = await api.get('/api/swiggy/status');
      if (run !== seq) return;
      connected = status.connected;
      origin = status.origin;
      controls();
      if (location.search.includes('swiggy=failed'))
        message.textContent = 'Connection cancelled or expired. Try connecting again.';
    });
  };
}
