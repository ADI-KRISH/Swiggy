import { emptyOps, operate, forecast, refillPrice, supplies, slotLabel } from '@eventmode/engine';
import { insights } from './insights.js';
import { api } from './api.js';
const $ = id => document.getElementById(id);
const money = n => '₹' + n.toLocaleString('en-IN');
export function desk({ dialog, toast, save, esc, loadResponses }) {
  const root = $('operations');
  let current,
    data,
    tab,
    meal,
    guest = 1,
    stream,
    timer,
    cart = [],
    loading = false,
    problem = '',
    busy = false;
  const endpoint = () => `/api/events/${current.event.id}/operations`;
  function stop() {
    stream?.getTracks().forEach(t => t.stop());
    stream = null;
    clearTimeout(timer);
  }
  async function sync() {
    if (!current?.event.id || loading || !tab) return;
    const owner = current;
    loading = true;
    try {
      const previous = owner.responses.length;
      const [latest] = await Promise.all([
        api.get(endpoint()),
        ['command', 'analytics'].includes(tab) ? loadResponses() : null,
      ]);
      if (owner === current && latest.revision >= (data?.revision ?? 0)) {
        const changed = previous !== owner.responses.length || latest.revision !== data?.revision || problem;
        data = latest;
        problem = '';
        if (changed) draw();
      }
    } catch {
      if (owner === current) {
        problem = 'Unable to refresh. Retrying…';
        draw();
      }
    } finally {
      loading = false;
    }
  }
  async function submit(action) {
    if (busy || !data) return;
    const owner = current;
    busy = true;
    try {
      const result = owner.event.id
        ? await api.post(endpoint(), { ...action, revision: data.revision })
        : operate(data, owner.event, action);
      if (owner !== current) return;
      data = result;
      if (action.type === 'supply') cart = supplies.map(() => 0);
      if (action.type === 'issue') guest = action.number;
      save();
      draw();
      toast(
        {
          collect: 'Meal collected',
          issue: 'Meal pass ready',
          arrivals: 'Attendance updated',
          refill: 'Extra meals added · simulation',
          supply: 'Supply order placed · simulation',
        }[action.type],
      );
    } catch (e) {
      toast(e.message);
      sync();
    } finally {
      busy = false;
    }
  }
  let plan, tracking;
  function draw() {
    stop();
    if (!tab) return;
    if (!data) {
      root.textContent = problem || 'Loading event…';
      return;
    }
    const e = current.event;
    const prefix = `<p class="hint">${problem || (e.id ? 'Synced with your event' : 'Offline · saved on this device')} · Simulated orders</p>`;
    if (tab === 'analytics') {
      insights(root, current, plan, data, prefix);
      return;
    }
    const options = `<label>Meal<select id="meal">${e.slots.map(s => `<option value="${s}" ${s === meal ? 'selected' : ''}>${slotLabel(s)}</option>`).join('')}</select></label>`;
    if (!['supplies', 'budget'].includes(tab) && !meal) {
      root.innerHTML = '<a class="btn ghost action-link" href="#plan">Select a meal in the planner first</a>';
      return;
    }
    const m = data.meals[meal] ?? { served: [], extra: 0, arrivals: 0 };
    const planned = plan.orders.filter(o => o.slot === meal).reduce((n, o) => n + o.qty, 0);
    const spend =
      data.purchases.reduce((sum, p) => sum + p.total, 0) +
      Object.values(data.meals).reduce((sum, x) => sum + x.extra * refillPrice, 0);
    const cost = plan.totals.total + spend;
    if (tab === 'budget') {
      root.innerHTML = spend
        ? `<div class="card" style="margin-top:18px"><h3>Event total · ${money(cost)}</h3><p>${money(plan.totals.total)} meal plan + ${money(spend)} emergency orders · ${money(Math.abs(e.budget - cost))} ${cost > e.budget ? 'over' : 'under'} budget</p><small>Funding and exports below cover the base meal plan only.</small></div>`
        : '';
      return;
    }
    if (tab === 'command') {
      const { expected, short } = forecast(e, meal, current.responses, m, planned);
      const trips = tracking?.orders.flatMap(o => o.deliveries) ?? [];
      const delivered = trips.filter(d => d.status === 'delivered').length;
      root.innerHTML = `<div class="deskhead"><div><h2>Command centre</h2>${prefix}</div>${options}</div>
<div class="kpis">${[
        [expected, 'Forecast guests'],
        [planned + m.extra, 'Meals incl. top-ups'],
        [m.served.length, 'Collected'],
        [short, 'Extra meals needed'],
      ]
        .map(([v, k]) => `<div class="kpi"><b>${v}</b>${k}</div>`)
        .join('')}</div>
<div class="grid2"><section class="card"><h3>Turnout forecast</h3><p>${current.responses.length} RSVPs blended with your ${e.turnoutPct}% estimate (20 prior responses). Actual arrivals and scans set the minimum.</p>
${[
  ['Expected', expected],
  ['Planned', planned],
  ['Collected', m.served.length],
]
  .map(
    ([k, v]) =>
      `<div class="meter">${k}<progress value="${v}" max="${Math.max(expected, planned, 1)}"></progress>${v}</div>`,
  )
  .join('')}
<label>People on site <input id="arrived" type="number" min="1" value="${m.arrivals || ''}" placeholder="Enter a count"></label><button class="btn ghost" id="count">Update attendance</button></section>
<section class="card"><h3>Emergency top-up</h3><p>${short ? `Short by ${short} meals` : 'Forecast covered'} · ${m.extra} extra meals ordered</p><label>Extra veg boxes · ₹95 each<input id="qty" type="number" min="1" value="${short || 1}"></label><button class="btn" id="refill">Review top-up</button><p class="hint">Simulated reserve kitchen. Check dietary needs before distributing.</p><hr><b>${money(cost)} of ${money(e.budget)}</b><p>Includes ${money(spend)} in top-ups and supplies.</p></section>
<section class="card"><h3>Delivery progress</h3><p>${trips.length ? `${delivered} of ${trips.length} trips delivered · ${trips.filter(d => d.status === 'late').length} late` : current.confirmed ? 'Orders confirmed' : 'Awaiting order confirmation'}</p><a class="btn ghost action-link" href="#event-day">View live tracker →</a></section>
<section class="card"><h3>Distribution</h3><p>${Object.keys(data.passes).length} passes issued · ${Math.max(0, planned + m.extra - m.served.length)} meals unclaimed</p><a class="btn ghost action-link" href="#passes">Open meal counter →</a></section></div>`;
      $('count').onclick = () => submit({ type: 'arrivals', slot: meal, qty: +$('arrived').value });
      $('refill').onclick = () => {
        const qty = +$('qty').value;
        if (!Number.isInteger(qty) || qty < 1) return toast('Enter a positive meal count');
        review({ type: 'refill', qty, slot: meal }, qty * refillPrice, qty + ' extra boxes for ' + slotLabel(meal));
      };
    } else if (tab === 'passes') {
      const code = data.passes[guest];
      root.innerHTML = `<div class="deskhead"><div><h2>Meal passes</h2>${prefix}</div>${options}</div><div class="grid2 pass-tools"><section class="card"><h3>Guest pass</h3><p>Use the guest’s number on your invite list. One pass covers every meal.</p><label>Guest number · 1–${e.headcount}<input id="guest" type="number" min="1" max="${e.headcount}" value="${guest}"></label><button class="btn" id="issue">Issue or retrieve</button><div id="ticket"></div></section>
<section class="card counter">
  <div class="counter-heading">
    <h3>Collect ${slotLabel(meal).toLowerCase()}</h3>
    <span>${m.served.length} collected</span>
  </div>
  <p>One collection per guest per meal.</p>
  <video hidden playsinline muted id="camera"></video>
  <button type="button" class="btn ghost" id="scan">
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
      <path d="M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z"/>
      <circle cx="12" cy="13" r="4"/>
    </svg>
    <span id="scan-label">Scan with camera</span>
  </button>
  <div class="pass-divider">or</div>
  <form id="collect-pass">
    <label for="token">Pass code</label>
    <input id="token" placeholder="Paste or type the pass code" autocomplete="off" autocapitalize="off" spellcheck="false" required>
    <button class="btn" type="submit" id="redeem">Record collection</button>
  </form>
</section></div>`;
      $('issue').onclick = () => submit({ type: 'issue', number: +$('guest').value });
      if (code) {
        const qr = window.qrcode(0, 'M');
        qr.addData(code);
        qr.make();
        const src = qr.createDataURL(6, 24);
        $('ticket').innerHTML =
          `<h3>${esc(e.name)} · #${guest}</h3><img alt="Meal pass QR" src="${src}"><code>${code}</code><a class="btn ghost action-link" href="${src}" download="guest-${guest}.gif">Download QR</a> · ${m.served.includes(String(guest)) ? 'Collected' : 'Ready'}`;
      }
      $('collect-pass').onsubmit = event => {
        event.preventDefault();
        const token = $('token');
        const pass = token.value.trim();
        if (!pass) {
          token.focus();
          return toast('Enter a pass code');
        }
        submit({ type: 'collect', slot: meal, code: pass });
      };
      $('scan').onclick = scan;
    } else {
      root.innerHTML = `<div class="deskhead"><div><h2>Instamart supplies</h2>${prefix}</div></div><div class="grid2"><section class="card"><h3>Emergency supplies</h3>${supplies.map(([label, price], i) => `<label class="pack">${label}<b>₹${price}</b><input aria-label="${label}" type="number" min="0" max="99" value="${cart[i]}"></label>`).join('')}<button class="btn" id="checkout"></button></section><section class="card"><h3>Order history</h3>${
        data.purchases
          .map(
            p =>
              `<p><b>${money(p.total)}</b> · ${new Date(p.at).toLocaleString('en-IN')}<br>${p.items
                .map((n, i) => (n ? n + ' × ' + supplies[i][0] : ''))
                .filter(Boolean)
                .join(', ')}</p>`,
          )
          .join('') || '<p>No supplies ordered yet.</p>'
      }</section></div>`;
      const total = () => cart.reduce((sum, n, i) => sum + n * supplies[i][1], 0);
      function update() {
        $('checkout').textContent = 'Review cart · ' + money(total());
        $('checkout').disabled = !total();
      }
      root.querySelectorAll('.pack input').forEach(
        (field, i) =>
          (field.oninput = () => {
            cart[i] = +field.value;
            update();
          }),
      );
      update();
      $('checkout').onclick = () => review({ type: 'supply', cart: [...cart] }, total(), 'Instamart supplies');
    }
    if ($('meal'))
      $('meal').onchange = () => {
        meal = $('meal').value;
        draw();
      };
    function review(action, amount, title) {
      const revision = data.revision;
      dialog(
        title,
        `<p>${money(amount)} · New event total ${money(cost + amount)}</p><p>${cost + amount > e.budget ? 'Over budget by ' + money(cost + amount - e.budget) + '. ' : ''}Simulation only. No payment or delivery.</p>`,
        'Confirm simulation',
        () =>
          current.event === e && revision === data.revision ? submit(action) : toast('Event changed. Review again.'),
      );
    }
  }
  async function scan() {
    const video = $('camera');
    if (stream) {
      stop();
      video.hidden = true;
      $('scan-label').textContent = 'Scan with camera';
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      if (!video.isConnected) {
        media.getTracks().forEach(t => t.stop());
        return;
      }
      stream = media;
      video.srcObject = media;
      video.hidden = false;
      await video.play();
      $('scan-label').textContent = 'Stop camera';
      const canvas = document.createElement('canvas'),
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      function frame() {
        if (!stream || !video.isConnected) return;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const result = window.jsQR(
          ctx.getImageData(0, 0, canvas.width, canvas.height).data,
          canvas.width,
          canvas.height,
        );
        if (result) {
          stop();
          video.hidden = true;
          $('scan-label').textContent = 'Scan with camera';
          $('token').value = result.data;
          $('redeem').click();
        } else timer = setTimeout(frame, 250);
      }
      frame();
    } catch {
      stop();
      toast('Camera unavailable. Paste the pass code instead.');
    }
  }
  return (state, nextPlan, nextTracking, nextTab) => {
    const different = state !== current;
    if (different) {
      current = state;
      data = state.event.id ? null : (state.operations ??= emptyOps());
      cart = supplies.map(() => 0);
      guest = 1;
      meal = null;
      problem = '';
    }
    plan = nextPlan;
    tracking = nextTracking;
    if (!state.event.slots.includes(meal)) meal = state.event.slots[0];
    const switched = tab !== nextTab || different;
    tab = nextTab;
    root.hidden = !tab;
    if (switched) {
      stop();
      root.innerHTML = '';
      draw();
      sync();
    } else if (tab === 'command' && !root.contains(document.activeElement)) draw();
    return sync;
  };
}
