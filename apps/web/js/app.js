import { noAllergiesOption, bindAllergyChoice } from './allergy-choice.js';
// Event Mode UI. All planning logic lives in @eventmode/engine; this file only reads the
// form, keeps state and draws the four views.

import {
  RESTAURANTS,
  RESCUE_PARTNERS,
  PRESETS,
  SLOT_DEFS,
  DIETS,
  ALLERGENS,
  planEvent,
  fmtTime,
  toCSV,
  slotMinutes,
  mergeAllergies,
  simulateResponses,
  aggregate,
  slotLabel,
} from '@eventmode/engine';
import { swiggyFood } from './swiggy.js';
import { advisor } from './advisor.js';
import { routeMap, bindMap } from './routes.js';
import { hub } from './hub.js';
import { desk } from './desk.js';
import { animateExamples, interpret } from './copilot.js';
import { api, apiBase, ApiError, detect } from './api.js';

{
  const $ = id => document.getElementById(id);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
  const dietLabel = id => DIETS.find(d => d.id === id)?.label || id;
  const STORE = 'event-mode-v2'; // bumped when the sample event was renamed, so older saved copies are not shown
  const tools = ['command', 'passes', 'supplies', 'analytics'];
  const food = swiggyFood();
  const syncChat = advisor(() => ({ state, plan }));
  const TABS = ['plan', 'responses', 'budget', 'event-day', 'events', 'portals', 'swiggy', ...tools];
  const displayDesk = desk({ dialog, toast, save, esc, loadResponses });
  let refreshDesk;
  const displayHub = hub({
    flushSync,
    copyText,
    fail,
    runDemo,
    open: async id => {
      try {
        await flushSync();
        const event = await api.get('/api/events/' + id);
        location.hash = 'plan';
        await loadEvent(event);
      } catch (err) {
        fail(err);
      }
    },
  });

  const localDate = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysFromNow = n => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return localDate(d);
  };

  function fromPreset(key) {
    const p = PRESETS[key];
    return {
      preset: key,
      name: p.name,
      type: p.type,
      date: daysFromNow(5),
      headcount: p.headcount,
      turnoutPct: p.turnoutPct,
      budget: p.budget,
      slots: [...p.slots],
      slotTimes: Object.fromEntries(SLOT_DEFS.map(s => [s.id, s.time])),
      diet: { ...p.diet },
      allergies: p.allergies.map(a => ({ ...a })),
      club: p.club,
      sponsor: p.sponsor,
      rewardsPct: 0,
      ecoOnly: p.ecoOnly,
      excluded: [],
      slotTurnout: null,
    };
  }
  const fresh = () => ({
    event: fromPreset('fest'),
    responses: [],
    confirmed: null,
    clock: null,
    lateSim: false,
    pickup: false,
    seed: 11,
  });

  let state;
  let plan;
  let accounts = '';

  // ---------- API mode ----------
  // 'offline': everything runs in the browser with the shared engine (the original demo).
  // 'api': the signed-in organiser's event, plan, answers, orders and tracker live on the server.
  let mode = 'offline';
  let apiUp = false;
  let user = null;
  let serverPlan = null; // latest plan from the server: { version, stale, plan }
  let dirty = false; // edits not saved and re-planned by the server yet
  let tracking = null;
  let rsvpLink = null;
  let contribs = {};
  let closeStream = () => {};
  let syncTimer = null;
  let syncChain = Promise.resolve();
  let editSeq = 0;

  function save() {
    if (mode === 'api') return; // the server is the source of truth
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch {
      /* storage may be blocked */
    }
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE));
      return s && s.event ? s : null;
    } catch {
      return null;
    }
  }

  // ---------- toast and dialog ----------
  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.hidden = true;
    }, 2600);
  }
  let dlgOk = null;
  function dialog(title, bodyHtml, okLabel, onOk) {
    $('dlg-title').textContent = title;
    $('dlg-body').innerHTML = bodyHtml;
    $('dlg-ok').textContent = okLabel || 'Confirm';
    $('dlg-ok').hidden = !onOk;
    $('dlg-cancel').textContent = onOk ? 'Cancel' : 'Close';
    dlgOk = onOk;
    $('dialog').hidden = false;
    $(onOk ? 'dlg-ok' : 'dlg-cancel').focus();
  }
  const closeDialog = () => {
    $('dialog').hidden = true;
    if ($('auth-form')) {
      $('dlg-body').replaceChildren();
      $('signin-btn').focus();
    }
    dlgOk = null;
  };

  async function copyText(text, what) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied`);
    } catch {
      dialog(
        `Copy ${what.toLowerCase()}`,
        `<p class="hint">Select all and copy.</p><textarea readonly style="width:100%;height:220px;font:13px monospace">${esc(text)}</textarea>`,
      );
    }
  }
  function download(name, text) {
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
    } catch {
      copyText(text, 'Plan');
    }
  }

  // ---------- form ----------
  function fillForm() {
    const e = state.event;
    $('preset').innerHTML =
      (e.preset ? '' : '<option value="" selected disabled>Choose a template…</option>') +
      Object.entries(PRESETS)
        .map(([k, p]) => `<option value="${k}"${k === e.preset ? ' selected' : ''}>${esc(p.label)}</option>`)
        .join('');
    $('f-name').value = e.name;
    $('f-date').value = e.date;
    $('f-type').value = e.type;
    $('f-headcount').value = e.headcount;
    $('f-turnout').value = e.turnoutPct;
    $('f-budget').value = e.budget;
    $('f-club').value = e.club;
    $('f-sponsor').value = e.sponsor;
    $('f-rewards').value = e.rewardsPct;
    $('f-eco').checked = e.ecoOnly;
    $('f-slots').innerHTML = SLOT_DEFS.map(
      s =>
        `<label class="slot"><input type="checkbox" data-slot="${s.id}"${e.slots.includes(s.id) ? ' checked' : ''}><span>${esc(s.label)}</span><input type="time" data-time="${s.id}" value="${esc(e.slotTimes[s.id])}" aria-label="${esc(s.label)} time"></label>`,
    ).join('');
    $('f-diet').innerHTML = DIETS.map(
      d =>
        `<label>${esc(d.label)}<input type="number" min="0" max="100" data-diet="${d.id}" value="${e.diet[d.id] || 0}"></label>`,
    ).join('');
    $('al-name').innerHTML = ALLERGENS.map(a => `<option>${a}</option>`).join('');
    drawAllergies();
    dietHint();
  }
  function drawAllergies() {
    const list = state.event.allergies;
    $('f-allergies').innerHTML = list.length
      ? list
          .map(
            (a, i) =>
              `<span class="chip">${esc(a.allergen)}-free · ${a.count} ${a.count === 1 ? 'person' : 'people'}<button type="button" data-rm="${i}" aria-label="Remove ${esc(a.allergen)}">×</button></span>`,
          )
          .join('')
      : '<p class="hint">No allergies added.</p>';
  }
  function dietHint() {
    const sum = Object.values(state.event.diet).reduce((a, b) => a + Number(b || 0), 0);
    $('diet-sum').textContent = sum === 100 ? 'Adds up to 100%.' : `Adds up to ${sum}%. The planner scales it to 100%.`;
  }
  const num = (id, min = 0) => Math.max(min, Number($(id).value) || 0);

  function readForm(ev) {
    const e = state.event;
    const t = ev?.target;
    e.name = $('f-name').value;
    e.date = $('f-date').value;
    e.type = $('f-type').value;
    e.headcount = num('f-headcount', 1);
    e.budget = num('f-budget');
    e.club = num('f-club');
    e.sponsor = num('f-sponsor');
    e.rewardsPct = Math.min(30, num('f-rewards'));
    e.ecoOnly = $('f-eco').checked;
    const turnout = Math.min(100, num('f-turnout', 10));
    if (t?.id === 'f-turnout') e.slotTurnout = null; // a manual turnout replaces RSVP figures
    e.turnoutPct = turnout;
    e.slots = SLOT_DEFS.filter(s => document.querySelector(`[data-slot="${s.id}"]`).checked).map(s => s.id);
    for (const s of SLOT_DEFS) e.slotTimes[s.id] = document.querySelector(`[data-time="${s.id}"]`).value || s.time;
    for (const d of DIETS)
      e.diet[d.id] = Math.max(0, Number(document.querySelector(`[data-diet="${d.id}"]`).value) || 0);
    dietHint();
    changed();
  }

  function changed() {
    if (mode === 'api') {
      if (state.confirmed) toast('Plan changed, so the confirmed orders will be cancelled');
      scheduleSync();
      render();
      return;
    }
    if (state.confirmed) {
      state.confirmed = null;
      toast('Plan changed, so the confirmed orders were cleared');
    }
    render();
  }

  // ---------- views ----------
  const kitchens = () => new Set(plan.orders.map(o => o.restaurantId)).size;
  const attendees = () => Math.round((state.event.headcount * state.event.turnoutPct) / 100);

  function viewPlan() {
    const e = state.event,
      t = plan.totals,
      b = plan.budget;
    if (!e.slots.length) return `<div class="card"><p class="lead">Pick at least one meal to plan.</p></div>`;
    // The server refuses to confirm a plan with meals that have no kitchen, so say so before the click.
    const blocked = mode === 'api' && plan.warnings.some(w => w.type === 'unmet');
    const warn = plan.warnings.length
      ? `<div class="alert warn"><h3>Needs a look</h3><ul>${plan.warnings.map(w => `<li>${esc(w.text)}</li>`).join('')}</ul></div>`
      : '';
    const risk = plan.risks.length
      ? `<div class="alert"><h3>Kitchens that are sometimes late</h3><ul>${plan.risks.map(r => `<li>${esc(r.restaurant)} (${esc(slotLabel(r.slot))}) delivers on time ${Math.round(r.onTimeRate * 100)}% of the time. ${r.backup ? `Backup ready: ${esc(r.backup)}.` : 'No backup with spare capacity.'}</li>`).join('')}</ul></div>`
      : '';
    const excluded = e.excluded.length
      ? `<div class="alert"><h3>Left out by you</h3>${e.excluded.map(id => `<span class="chip">${esc(RESTAURANTS.find(r => r.id === id)?.name)}<button type="button" data-include="${id}" aria-label="Bring back">↺</button></span>`).join('')}</div>`
      : '';
    const cards = plan.demand
      .map(d => {
        const orders = plan.orders.filter(o => o.slot === d.slot);
        return `<article class="card slotcard"><h3>${esc(slotLabel(d.slot))} <small>${fmtTime(slotMinutes(d.slot, e.slotTimes))} · ${d.expected} expected + ${d.buffer} spare</small></h3>
        ${
          orders.length
            ? orders
                .map(o => {
                  const r = RESTAURANTS.find(x => x.id === o.restaurantId);
                  return `<div class="order"><div class="order-head"><strong>${esc(r.name)}</strong><span class="num">${inr(o.total)}</span></div>
            <div class="meta">${esc(r.area)} · ${r.distanceKm} km · ★ ${r.rating} · on time ${Math.round(r.onTimeRate * 100)}%${r.ecoPackaging ? ' · eco packaging' : ''}</div>
            <ul class="items">${o.items.map(i => `<li><span>${esc(i.package)}<span class="badge ${i.diet}">${esc(dietLabel(i.diet))}</span>${i.allergyGroup ? `<span class="badge">${esc(i.allergyGroup)}-free</span>` : ''}${i.servedAs ? `<span class="badge alt">served ${esc(dietLabel(i.servedAs).toLowerCase())}</span>` : ''}</span><span class="num">${i.qty} × ${inr(i.unitPrice)}</span></li>`).join('')}</ul>
            <div class="order-head meta" style="margin-top:8px"><span>${o.discountPct ? `Bulk discount ${o.discountPct}% −${inr(o.discount)} · ` : ''}${o.rewards ? `Rewards −${inr(o.rewards)} · ` : ''}Delivery ${inr(o.delivery)} (${o.batches} ${o.batches > 1 ? 'trips' : 'trip'}) · GST ${inr(o.gst)}</span>
            <button type="button" class="btn ghost small" data-exclude="${r.id}">Leave out this kitchen</button></div></div>`;
                })
                .join('')
            : '<p class="empty">No kitchen could take this meal.</p>'
        }</article>`;
      })
      .join('');
    const status = state.confirmed
      ? `<div class="alert okay"><h3>Orders confirmed (simulated)</h3><p>${state.confirmed.ids.length} orders, ${esc(state.confirmed.ids.join(', '))}. Track them on the Event day tab.</p></div>`
      : '';
    return `<div><p class="lead"><em>${t.meals.toLocaleString('en-IN')}</em> meals from ${kitchens()} kitchens for ${esc(e.name || 'your event')}</p>
        <p class="hint" style="font-size:16px">${inr(t.total)} all in, or ${inr(b.perHead)} a head. ${b.overBy ? `That is ${inr(b.overBy)} over your budget.` : `That is ${inr(b.underBy)} under your budget.`}</p>
        ${mode === 'api' ? `<p class="hint">Saved to your account · plan version ${serverPlan?.version ?? '…'}${dirty ? ' · saving…' : ''}</p>` : ''}</div>
      <div class="kpis">
        <div class="kpi"><b>${t.meals.toLocaleString('en-IN')}</b><span>meals planned</span></div>
        <div class="kpi"><b>${kitchens()}</b><span>kitchens</span></div>
        <div class="kpi"><b>${inr(t.total)}</b><span>total with GST</span></div>
        <div class="kpi"><b>${inr(t.discount + t.rewards)}</b><span>saved by ordering in bulk</span></div>
      </div>
      ${status}${warn}${excluded}${cards}${risk}
      <div class="actions">
        <button type="button" class="btn" id="confirm"${state.confirmed || !plan.orders.length || blocked ? ' disabled' : ''}>Confirm all orders (simulated)</button>
        ${blocked ? '<span class="hint">Some meals have no kitchen yet. Bring a kitchen back or change the event to confirm.</span>' : ''}
        ${mode === 'api' && state.confirmed ? '<button type="button" class="btn ghost" id="cancel-orders">Cancel orders</button>' : ''}
        <button type="button" class="btn ghost" id="copy-csv">Copy plan as CSV</button>
        <button type="button" class="btn ghost" id="dl-csv">Download CSV</button>
      </div>`;
  }

  function bars(rows, max) {
    return `<div class="bars">${rows.map(r => `<div class="bar"><span>${esc(r.label)}</span><div class="track"><div class="fill ${r.cls || ''}" style="width:${max ? Math.min(100, (r.value / max) * 100).toFixed(1) : 0}%"></div></div><span class="num">${r.text ?? r.value}</span></div>`).join('')}</div>`;
  }

  function viewResponses() {
    const e = state.event;
    const agg = aggregate(state.responses, e.slots);
    const phone = `<form class="phone" id="rsvp-form"><h4>${esc(e.name || 'Event')}: food RSVP</h4><p class="hint">What attendees see when they open the RSVP link. Three questions, under a minute.</p>
      <label>Your name <input type="text" id="r-name" placeholder="Name"></label>
      <div><b style="font-size:14px">What do you eat?</b><div class="radios">${DIETS.map((d, i) => `<label><input type="radio" name="r-diet" value="${d.id}"${i === 0 ? ' checked' : ''}>${esc(d.label)}</label>`).join('')}</div></div>
      <div><b style="font-size:14px">Any allergies?</b><div class="radios">${noAllergiesOption}${['peanut', 'gluten', 'dairy', 'egg'].map(a => `<label><input type="checkbox" name="r-al" value="${a}">${a}</label>`).join('')}</div><label style="display:block;margin-top:10px">Other allergies (optional)<input type="text" name="otherAllergies" maxlength="120" placeholder="e.g. corn, mustard"></label><p class="hint">Separate with commas. The organiser must confirm these with the kitchen.</p></div>
      <div><b style="font-size:14px">Which meals will you be at?</b><div class="radios">${e.slots.map(s => `<label><input type="checkbox" name="r-slot" value="${s}" checked>${esc(slotLabel(s))}</label>`).join('')}</div></div>
      <button class="btn" type="submit" style="width:100%">Send my answers</button></form>`;
    const stats = agg
      ? `<div class="card"><h3 style="margin-bottom:10px">${agg.responses} answers so far</h3>
        <p class="hint">Food preferences</p>${bars(
          DIETS.map(d => ({ label: d.label, value: agg.diet[d.id], text: agg.diet[d.id] + '%' })),
          100,
        )}
        <p class="hint" style="margin-top:12px">Will attend</p>${bars(
          e.slots.map(s => ({
            label: slotLabel(s),
            value: agg.slotTurnout[s],
            text: agg.slotTurnout[s] + '%',
            cls: 'dark',
          })),
          100,
        )}
        <p class="hint" style="margin-top:12px">Allergies: ${agg.allergies.length ? agg.allergies.map(a => `${esc(a.allergen)} ${a.count}${ALLERGENS.includes(a.allergen) ? '' : ' (confirm with kitchen)'}`).join(', ') : 'none reported'}</p>
        <div class="actions" style="margin-top:12px"><button type="button" class="btn" id="apply-rsvp">Use these answers in the plan</button></div>
        <p class="hint">Turnout per meal and the diet mix come straight from the answers. Allergy counts are scaled up from ${agg.responses} answers to ${e.headcount} invited.</p></div>`
      : `<div class="card"><h3>No answers yet</h3><p class="hint">Send the RSVP link to attendees, or simulate answers to see how the plan reacts.</p></div>`;
    const recent = state.responses.slice(-10).reverse();
    const table = recent.length
      ? `<div class="card"><h3 style="margin-bottom:8px">Latest answers</h3><table class="stack"><thead><tr><th>Name</th><th>Food</th><th>Allergies</th><th>Meals</th></tr></thead><tbody>${recent
          .map(
            r =>
              `<tr><td>${esc(r.name)}${r.simulated ? ' <span class="badge">sample</span>' : ''}</td><td>${esc(dietLabel(r.diet))}</td><td>${esc(r.noAllergies ? 'No allergies' : r.allergies.join(', ') || 'Not answered')}</td><td>${esc(
                e.slots
                  .filter(s => r.attend?.[s])
                  .map(slotLabel)
                  .join(', ') || '–',
              )}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : '';
    return `<p class="lead">Ask attendees, don't guess</p>
      ${mode === 'api' && user?.email?.endsWith('@demo.eventmode.test') ? '<div class="card actions"><span>Keep access after your demo login expires.</span><button type="button" class="btn small" id="keep-demo">Keep this event</button></div>' : ''}
      <div class="card actions"><span>RSVP link to share:</span><code>${esc(linkText(e))}</code>${mode === 'api' ? '<button type="button" class="btn ghost small" id="copy-link">Copy link</button>' : ''}
        ${mode === 'api' ? '<button type="button" class="btn ghost small" id="backup-rsvp">Download private RSVP backup</button>' : ''}
        <button type="button" class="btn dark small" id="sim">Simulate 50 answers</button>
        <button type="button" class="btn ghost small" id="clear-rsvp"${state.responses.length ? '' : ' disabled'}>Clear answers</button></div>
      <div class="grid2">${phone}<div class="view">${stats}</div></div>${table}`;
  }

  function viewBudget() {
    const t = plan.totals,
      b = plan.budget,
      e = state.event;
    const max = Math.max(b.budget, b.total, 1);
    const fromAttendees = b.perAttendee * attendees();
    const perSlot = plan.demand.map(d => {
      const cost = plan.orders.filter(o => o.slot === d.slot).reduce((s, o) => s + o.total, 0);
      return {
        label: slotLabel(d.slot),
        value: d.planned ? cost / d.planned : 0,
        text: inr(d.planned ? cost / d.planned : 0),
      };
    });
    accounts = [
      `Food order summary: ${e.name} (${e.date})`,
      ...plan.orders.map(
        o =>
          `${slotLabel(o.slot)} · ${o.restaurant}: ${o.qty} meals, food ${inr(o.food)}, discount ${inr(o.discount + o.rewards)}, delivery ${inr(o.delivery)}, GST ${inr(o.gst)}, total ${inr(o.total)}`,
      ),
      `Grand total ${inr(t.total)} (GST ${inr(t.gst)})`,
      `Paid by: club ${inr(b.club)}, sponsor ${inr(b.sponsor)}, attendees ${inr(fromAttendees)}`,
    ].join('\n');
    return `<p class="lead">${b.overBy ? `<em>${inr(b.overBy)}</em> over budget` : `<em>${inr(b.underBy)}</em> under budget`}</p>
      <div class="card">${bars(
        [
          { label: 'Your budget', value: b.budget, text: inr(b.budget), cls: 'dark' },
          { label: 'This plan', value: b.total, text: inr(b.total) },
        ],
        max,
      )}</div>
      <div class="grid2">
        <div class="card"><h3 style="margin-bottom:8px">Where the money goes</h3><table><tbody>
          <tr><td>Food</td><td class="num">${inr(t.food)}</td></tr>
          <tr><td>Bulk discounts</td><td class="num">−${inr(t.discount)}</td></tr>
          ${t.rewards ? `<tr><td>Campus rewards (assumed)</td><td class="num">−${inr(t.rewards)}</td></tr>` : ''}
          <tr><td>Delivery</td><td class="num">${inr(t.delivery)}</td></tr>
          <tr><td>GST (5%)</td><td class="num">${inr(t.gst)}</td></tr>
          <tr><th>Total</th><th class="num">${inr(t.total)}</th></tr></tbody></table></div>
        <div class="card"><h3 style="margin-bottom:8px">Who pays</h3>${bars(
          [
            { label: 'Club fund', value: Math.min(b.club, b.total), text: inr(b.club), cls: 'dark' },
            { label: 'Sponsor', value: Math.min(b.sponsor, b.total), text: inr(b.sponsor), cls: 'dark' },
            { label: 'Attendees', value: fromAttendees, text: inr(fromAttendees) },
          ],
          Math.max(b.total, 1),
        )}
          <p style="margin:12px 0 0">${b.perAttendee ? `Each attendee chips in <b>${inr(b.perAttendee)}</b> to cover the rest.` : `Club and sponsor money covers it, with <b>${inr(b.fundsLeft)}</b> left over.`}</p></div>
      </div>
      <div class="card"><h3 style="margin-bottom:8px">Cost per meal, by slot</h3>${bars(perSlot, Math.max(...perSlot.map(p => p.value), 1))}</div>
      <div class="card"><h3 style="margin-bottom:8px">Ways to spend less</h3>${plan.savings.length ? `<ul>${plan.savings.map(s => `<li>${esc(slotLabel(s.slot))}: swap ${s.qty} × ${esc(s.from)} for ${esc(s.to)} (${inr(s.price)} each) and save <b>${inr(s.save)}</b>.</li>`).join('')}</ul>` : '<p class="empty">This plan already uses the cheapest packages that fit.</p>'}</div>
      ${mode === 'api' ? paymentsCard() : ''}
      <div class="card actions"><span>Summary for the college accounts office, ready for reimbursement.</span><button type="button" class="btn ghost" id="copy-acc">Copy summary</button>${mode === 'api' ? '<button type="button" class="btn ghost" id="dl-acc">Download CSV</button>' : ''}</div>`;
  }

  const timeValue = minutes => new Date(minutes * 60000).toISOString().slice(11, 16);

  function clockCard(lo, hi, now, late) {
    return `<form class="card clock" id="clock-form">
      <div class="clock-row">
        <div><label for="clock-time">Event time</label>
          <span id="clock-window">${fmtTime(lo)} – ${fmtTime(hi)}</span></div>
        <div class="clock-entry">
          <input id="clock-time" type="time" required value="${timeValue(now)}" aria-describedby="clock-window">
          <button class="btn" type="submit">Set time</button>
        </div>
      </div>
      <input type="range" aria-label="Event time slider" aria-valuetext="${fmtTime(now)}" id="clock" min="${lo}" max="${hi}" step="1" value="${now}">
      <label class="check" style="margin:0"><input type="checkbox" id="late-sim"${late ? ' checked' : ''}> Simulate a late kitchen</label></form>`;
  }

  function viewDay() {
    if (mode === 'api' && state.confirmed && tracking) return viewDayApi();
    const s = plan.schedule;
    if (!s.length) return `<div class="card"><p class="lead">Nothing to deliver yet.</p></div>`;
    const lo = Math.floor((Math.min(...s.map(x => x.dispatch)) - 30) / 5) * 5;
    const hi = Math.ceil((Math.max(...s.map(x => x.serve)) + 30) / 5) * 5;
    if (state.clock == null || state.clock < lo || state.clock > hi) state.clock = lo;
    const now = state.clock;
    const rows = s.map(x => {
      const delay = state.lateSim && x.atRisk ? 18 : 0;
      const arrive = x.arrive + delay,
        dispatch = x.dispatch + delay;
      let label,
        cls = '',
        pct = 0;
      if (now < dispatch - 40) label = 'Not started';
      else if (now < dispatch) {
        label = 'Being cooked';
        pct = 10;
      } else if (now < arrive) {
        label = 'On the way';
        cls = 'road';
        pct = 10 + (90 * (now - dispatch)) / Math.max(1, arrive - dispatch);
      } else {
        label = arrive > x.serve - 5 ? 'Arrived late' : 'Delivered';
        cls = arrive > x.serve - 5 ? 'late' : 'done';
        pct = 100;
      }
      return { x, label, cls, pct, arrive, late: arrive > x.serve - 5 };
    });
    const late = rows.filter(r => r.late);
    const lateAlert = late.length
      ? `<div class="alert warn"><h3>${late.length} ${late.length > 1 ? 'deliveries are' : 'delivery is'} running late</h3><ul>${[
          ...new Set(late.map(r => `${r.x.restaurant}|${r.x.slot}`)),
        ]
          .map(k => {
            const [name, slot] = k.split('|');
            const rk = plan.risks.find(r => r.restaurant === name && r.slot === slot);
            return `<li>${esc(name)} for ${esc(slotLabel(slot))}. ${rk?.backup ? `Backup: ${esc(rk.backup)}.` : 'Event Mode support would step in.'}</li>`;
          })
          .join('')}</ul></div>`
      : '';
    const sp = plan.surplus;
    return `<p class="lead">${state.confirmed ? 'Live delivery tracker' : 'Delivery plan'} <span class="hint" style="font-size:15px;font-weight:500">${state.confirmed ? '(simulated)' : '· confirm orders on the Meal plan tab to go live'}</span></p>
      ${clockCard(lo, hi, now, state.lateSim)}
      ${routeMap(rows, state)}${lateAlert}
      <div class="card">${rows
        .map(
          r => `<div class="trip"><div><strong>${esc(r.x.restaurant)}</strong> <span class="meta">· ${esc(slotLabel(r.x.slot))} · trip ${r.x.batch} of ${r.x.batches} · ${r.x.meals} meals</span>
        <div class="meta">Leaves ${fmtTime(r.x.dispatch)} · arrives ${fmtTime(r.arrive)} · serving ${fmtTime(r.x.serve)}</div>
        <div class="track"><div class="fill" style="width:${r.pct.toFixed(0)}%"></div></div></div><div class="status ${r.cls}">${r.label}</div></div>`,
        )
        .join('')}</div>
      ${surplusCard(sp)}`;
  }

  const surplusCard = sp =>
    `<div class="card"><h3 style="margin-bottom:6px">Leftover food</h3><p>The plan keeps <b>${sp.meals}</b> spare meals (about ${sp.kg} kg) so nobody goes hungry. ${sp.partner ? `If they are not eaten, ${esc(sp.partner.name)} can collect them.` : 'No food rescue partner takes this few meals.'}</p>
        ${sp.partner ? `<button type="button" class="btn ghost" id="pickup"${state.pickup ? ' disabled' : ''}>${state.pickup ? 'Pickup requested (simulated)' : 'Request a pickup after the event'}</button>` : ''}</div>`;

  const linkText = e =>
    mode === 'api' && rsvpLink
      ? `${location.origin}/rsvp.html?t=${rsvpLink.token}`
      : `eventmode.example/r/${(e.name || 'event')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30)}`;

  function paymentsCard() {
    const items = contribs.items || [];
    return `<div class="card"><h3 style="margin-bottom:8px">Payments (simulated)</h3>
      <p class="hint">${inr(contribs.paid?.total ?? 0)} recorded of ${inr(plan.totals.total)}. No real money moves.</p>
      ${items.length ? `<table><tbody>${items.map(c => `<tr><td>${esc(c.payerName)} <span class="badge">${esc(c.payer)}</span></td><td class="num">${inr(c.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
      <form id="pay-form" class="row-add" style="margin-top:10px">
        <select id="pay-payer" aria-label="Who paid"><option value="club">Club</option><option value="sponsor">Sponsor</option><option value="attendee">Attendee</option></select>
        <input id="pay-name" type="text" placeholder="Name" maxlength="60" aria-label="Name" required>
        <input id="pay-amount" type="number" min="1" step="1" placeholder="₹" aria-label="Amount" required>
        <button class="btn ghost" type="submit">Record</button></form></div>`;
  }

  // Event day with real delivery state from the server.
  const dayBase = () => Date.parse(`${state.event.date}T00:00:00+05:30`);
  const minOf = iso => Math.round((Date.parse(iso) - dayBase()) / 60000);
  const isoOf = min => new Date(dayBase() + min * 60000).toISOString();
  const STATUS_LABEL = {
    confirmed: 'Not started',
    preparing: 'Being cooked',
    on_the_way: 'On the way',
    late: 'Running late',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
  };

  function viewDayApi() {
    const items = tracking.orders.flatMap(o => o.deliveries.map(d => ({ o, d })));
    if (!items.length) return `<div class="card"><p class="lead">Nothing to deliver yet.</p></div>`;
    const lo = Math.floor((Math.min(...items.map(x => minOf(x.d.dispatchAt))) - 30) / 5) * 5;
    const hi = Math.ceil((Math.max(...items.map(x => minOf(x.d.serveAt))) + 30) / 5) * 5;
    const now = Math.min(hi, Math.max(lo, minOf(tracking.clock)));
    const rows = items.map(({ o, d }) => {
      const dispatch = minOf(d.dispatchAt) + d.delayMin;
      const arrive = minOf(d.arriveAt) + d.delayMin;
      const serve = minOf(d.serveAt);
      const lateArrival = arrive > serve - 5;
      const pct =
        d.status === 'confirmed'
          ? 0
          : d.status === 'preparing'
            ? 10
            : d.status === 'delivered'
              ? 100
              : Math.min(99, Math.max(10, 10 + (90 * (now - dispatch)) / Math.max(1, arrive - dispatch)));
      const cls =
        d.status === 'delivered'
          ? lateArrival
            ? 'late'
            : 'done'
          : d.status === 'on_the_way'
            ? 'road'
            : d.status === 'late'
              ? 'late'
              : '';
      const label = d.status === 'delivered' && lateArrival ? 'Arrived late' : STATUS_LABEL[d.status] || d.status;
      return {
        o,
        d,
        dispatch,
        arrive,
        serve,
        pct,
        cls,
        label,
        late: d.status === 'late' || (d.status === 'delivered' && lateArrival),
      };
    });
    const late = rows.filter(r => r.late);
    const lateAlert = late.length
      ? `<div class="alert warn"><h3>${late.length} ${late.length > 1 ? 'deliveries are' : 'delivery is'} running late</h3><ul>${[
          ...new Set(late.map(r => `${r.o.restaurant}|${r.o.slot}`)),
        ]
          .map(k => {
            const [name, slot] = k.split('|');
            const rk = plan.risks.find(r => r.restaurant === name && r.slot === slot);
            return `<li>${esc(name)} for ${esc(slotLabel(slot))}. ${rk?.backup ? `Backup: ${esc(rk.backup)}.` : 'Event Mode support would step in.'}</li>`;
          })
          .join('')}</ul></div>`
      : '';
    return `<p class="lead">Live delivery tracker <span class="hint" style="font-size:15px;font-weight:500">(simulated, updates live)</span></p>
      ${clockCard(lo, hi, now, tracking.lateSim)}
      ${routeMap(rows, state)}${lateAlert}
      <div class="card">${rows
        .map(
          r => `<div class="trip"><div><strong>${esc(r.o.restaurant)}</strong> <span class="meta">· ${esc(slotLabel(r.o.slot))} · ${esc(r.o.code)} · trip ${r.d.batch} of ${r.o.deliveries.length} · ${r.d.meals} meals</span>
        <div class="meta">Leaves ${fmtTime(r.dispatch)} · arrives ${fmtTime(r.arrive)} · serving ${fmtTime(r.serve)}</div>
        <div class="track"><div class="fill" style="width:${r.pct.toFixed(0)}%"></div></div></div><div class="status ${r.cls}">${r.label}</div></div>`,
        )
        .join('')}</div>
      ${surplusCard(plan.surplus)}`;
  }

  // ---------- talking to the server ----------
  const EVENT_FIELDS = [
    'name',
    'type',
    'date',
    'headcount',
    'turnoutPct',
    'budget',
    'slots',
    'slotTimes',
    'diet',
    'allergies',
    'club',
    'sponsor',
    'rewardsPct',
    'ecoOnly',
    'excluded',
    'slotTurnout',
  ];
  const eventPatch = e => Object.fromEntries(EVENT_FIELDS.map(k => [k, e[k]]));
  const activeTab = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'plan');
  // Do not redraw the page under someone who is typing their RSVP answer.
  const renderUnlessTyping = () => {
    if (document.activeElement?.closest?.('#rsvp-form, #pay-form')) return;
    render();
  };

  function setBadge() {
    const badge = $('mode-badge');
    badge.textContent = mode === 'api' ? `Live · ${user?.name || 'signed in'}` : 'Offline demo';
    badge.className = `mode ${mode === 'api' ? 'live' : 'off'}`;
    badge.title =
      mode === 'api'
        ? 'Your event is saved on the server'
        : 'Everything runs in your browser. Nothing is saved to a server.';
    $('demo-btn').hidden = !(apiUp && mode !== 'api');
    $('signin-btn').hidden = !(apiUp && mode !== 'api');
    $('signout-btn').hidden = mode !== 'api';
  }

  function fail(err) {
    if (err instanceof ApiError && err.status === 401) {
      toast('Your session ended. Sign in again.');
      leaveApi();
      return;
    }
    toast(err instanceof ApiError ? err.message : 'Could not reach the server. Showing the plan from your browser.');
  }

  function scheduleSync() {
    dirty = true;
    editSeq++;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(enqueueSync, 350);
  }
  function enqueueSync() {
    syncTimer = null;
    syncChain = syncChain.then(runSync, runSync);
    return syncChain;
  }
  async function flushSync() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      enqueueSync();
    }
    await syncChain;
  }

  async function runSync() {
    if (mode !== 'api') return;
    const e = state.event;
    const seq = editSeq;
    try {
      if (state.confirmed) {
        await api.post(`/api/events/${e.id}/orders/cancel`);
        state.confirmed = null;
        tracking = null;
        closeStream();
      }
      const saved = await api.patch(`/api/events/${e.id}`, eventPatch(e));
      e.status = saved.status;
      serverPlan = await api.post(`/api/events/${e.id}/plan`);
      if (seq === editSeq) dirty = false;
      renderUnlessTyping();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast(err.message);
        await loadEvent(await api.get(`/api/events/${e.id}`)); // go back to what the server has
      } else fail(err);
    }
  }

  async function loadResponses() {
    const owner = state;
    const all = await fetchResponses(owner.event.id);
    if (owner === state) owner.responses = all;
  }
  async function fetchResponses(eventId) {
    const all = [];
    let cursor;
    for (let i = 0; i < 101; i++) {
      const page = await api.get(`/api/events/${eventId}/responses?limit=200${cursor ? `&cursor=${cursor}` : ''}`);
      all.push(...page.responses);
      cursor = page.nextCursor;
      if (!cursor) return all;
    }
    throw Error('Unable to load all responses. Please retry.');
  }
  async function loadLink() {
    const id = state.event.id;
    const { links } = await api.get(`/api/events/${id}/rsvp-links`);
    rsvpLink = links.find(l => !l.revokedAt) || (await api.post(`/api/events/${id}/rsvp-links`));
  }
  async function loadTracking() {
    tracking = await api.get(`/api/events/${state.event.id}/tracking`);
    state.lateSim = tracking.lateSim;
  }
  async function loadBudget() {
    contribs = (await api.get(`/api/events/${state.event.id}/budget`)).contributions;
  }

  function openStream() {
    closeStream();
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          await loadTracking();
          if (activeTab() !== 'responses') render();
        } catch {
          /* the next event will try again */
        }
      }, 150);
    };
    const stop = api.stream(`/api/events/${state.event.id}/tracking/stream`, {
      'delivery.updated': refresh,
      'delivery.late': refresh,
      'order.updated': refresh,
    });
    closeStream = () => {
      clearTimeout(timer);
      stop();
      closeStream = () => {};
    };
  }

  async function loadEvent(ev) {
    closeStream();
    clearTimeout(syncTimer);
    syncTimer = null;
    state = { event: ev, responses: [], confirmed: null, clock: null, lateSim: false, pickup: false, seed: 11 };
    dirty = false;
    tracking = null;
    rsvpLink = null;
    contribs = {};
    serverPlan = null;
    try {
      serverPlan = await api.get(`/api/events/${ev.id}/plan`);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
    }
    if (
      !serverPlan ||
      serverPlan.stale ||
      (ev.status === 'planned' && serverPlan.plan.totals.meals === 0 && ev.slots.length)
    )
      serverPlan = await api.post(`/api/events/${ev.id}/plan`);
    const [orders, surplus] = await Promise.all([
      api.get(`/api/events/${ev.id}/orders`),
      api.get(`/api/events/${ev.id}/surplus`),
      loadResponses(),
      loadLink(),
    ]).then(r => [r[0], r[1]]);
    state.pickup = Boolean(surplus.pickup);
    const live = orders.orders.filter(o => o.status !== 'cancelled');
    if (live.length) {
      state.confirmed = { ids: live.map(o => o.code) };
      await loadTracking();
      openStream();
    }
    fillForm();
    setBadge();
    render();
  }

  async function enterApi(organiser) {
    user = organiser;
    mode = 'api';
    const { events } = await api.get('/api/events');
    const resume = location.hash === '#swiggy' && window.sessionStorage.getItem('swiggy-return-event');
    if (resume) window.sessionStorage.removeItem('swiggy-return-event');
    const open =
      events.find(e => e.id === resume && e.status !== 'cancelled') || events.find(e => e.status !== 'cancelled');
    await loadEvent(open || (await api.post('/api/events', { preset: 'fest' })));
    toast(`Signed in as ${organiser.name}`);
  }

  function leaveApi() {
    closeStream();
    clearTimeout(syncTimer);
    syncTimer = null;
    mode = 'offline';
    user = null;
    serverPlan = null;
    tracking = null;
    dirty = false;
    state = load() || fresh();
    fillForm();
    setBadge();
    render();
  }

  async function boot() {
    apiUp = await detect();
    setBadge();
    if (!apiUp) return;
    try {
      const { organiser } = await api.get('/api/auth/me');
      await enterApi(organiser);
    } catch {
      /* not signed in: stay in the offline demo, with the buttons to sign in */
    }
  }

  function signInDialog(keep = false) {
    keep = keep === true;
    dialog(
      'Welcome back',
      `<form id="auth-form">
        <p>Save your events and access them on any device.</p>
        <div class="auth-modes">
          <button type="button" id="au-login" aria-pressed="true">Sign in</button>
          <button type="button" id="au-new" aria-pressed="false">Create account</button>
        </div>
        <label id="au-name-row" hidden>Name (optional)<input id="au-name" autocomplete="name" maxlength="60"></label>
        <label>Email address<input id="au-email" type="email" autocomplete="username" placeholder="you@example.com" required></label>
        <label for="au-pass">Password</label>
        <div class="auth-password">
          <input id="au-pass" type="password" autocomplete="current-password" required>
          <button type="button" id="au-show" aria-controls="au-pass">Show</button>
        </div>
        <div id="au-error" role="alert"></div>
        <button type="submit" hidden></button>
      </form>`,
      'Sign in',
      async () => {
        const form = $('auth-form');
        if (form.inert || !form.reportValidity()) return;
        form.inert = true;
        $('au-error').textContent = '';
        const email = $('au-email').value.trim();
        const password = $('au-pass').value;
        const creating = !$('au-name-row').hidden;
        $('dlg-ok').textContent = creating ? 'Creating account...' : 'Signing in...';
        try {
          const body = creating
            ? { email, password, name: $('au-name').value.trim() || email.split('@')[0] }
            : { email, password };
          const { organiser } = await api.post(
            keep ? '/api/auth/keep-demo' : creating ? '/api/auth/signup' : '/api/auth/login',
            body,
          );
          if (form.isConnected) closeDialog();
          if (keep) {
            user = organiser;
            render();
            toast('Account saved. Your RSVP link and responses are unchanged.');
          } else await enterApi(organiser);
        } catch (err) {
          if (!form.isConnected) return fail(err);
          form.inert = false;
          $('dlg-ok').textContent = creating ? 'Create account' : 'Sign in';
          $('au-error').textContent = err.message || 'Please try again.';
        }
      },
    );
    const mark = document.querySelector('.brand svg').cloneNode(true);
    const heading = document.createElement('span');
    heading.textContent = $('dlg-title').textContent;
    $('dlg-title').replaceChildren(mark, heading);
    const pass = $('au-pass');
    function setMode(signup) {
      $('au-login').setAttribute('aria-pressed', String(!signup));
      $('au-new').setAttribute('aria-pressed', String(signup));
      $('au-name-row').hidden = !signup;
      pass.autocomplete = signup ? 'new-password' : 'current-password';
      pass.minLength = signup ? 8 : 1;
      pass.placeholder = signup ? 'At least 8 characters' : '';
      $('au-error').textContent = '';
      heading.textContent = signup ? 'Join Event Mode' : 'Welcome back';
      $('dlg-ok').textContent = signup ? 'Create account' : 'Sign in';
    }
    $('au-login').onclick = () => setMode(false);
    $('au-new').onclick = () => setMode(true);
    $('au-show').onclick = ev => {
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      ev.currentTarget.textContent = show ? 'Hide' : 'Show';
    };
    $('auth-form').onsubmit = ev => {
      ev.preventDefault();
      $('dlg-ok').click();
    };
    if (keep) {
      setMode(true);
      $('au-login').parentElement.style.display = 'none';
      heading.textContent = 'Keep this event';
      $('auth-form').querySelector('p').textContent =
        'Create a login with an unused email. All your events, answers and RSVP links stay in place.';
    }
    $('au-email').focus();
  }

  async function runDemo() {
    try {
      const { organiser } = await api.post('/api/auth/demo');
      await enterApi(organiser);
    } catch (err) {
      fail(err);
    }
  }

  async function confirmOrders() {
    try {
      await flushSync();
      const e = state.event;
      const done = await api.post(
        `/api/events/${e.id}/orders/confirm`,
        { planVersion: serverPlan.version },
        { 'Idempotency-Key': crypto.randomUUID() },
      );
      state.confirmed = { ids: done.orders.map(o => o.code) };
      await loadTracking();
      openStream();
      location.hash = 'event-day';
      render();
      toast('Orders confirmed (simulated)');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_OUT_OF_DATE') {
        if (err.details?.plan) serverPlan = err.details.plan;
        else serverPlan = await api.post(`/api/events/${state.event.id}/plan`);
        dirty = false;
        render();
        dialog(
          'The plan changed',
          `<p>${esc(err.message)}</p><p class="hint">The page now shows the updated plan. Check it, then confirm again.</p>`,
        );
      } else fail(err);
    }
  }

  function render() {
    // While edits are still being saved, show the same engine's answer locally so the page never lags.
    plan =
      mode === 'api' && serverPlan && !dirty
        ? serverPlan.plan
        : planEvent(state.event, RESTAURANTS, RESCUE_PARTNERS, new Date());
    const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'plan';
    document.querySelectorAll('.tabs a').forEach(a => a.setAttribute('aria-selected', String(a.dataset.tab === tab)));
    $('event-name').textContent = state.event.name || 'Your event';
    $('event-info').textContent = [
      state.event.type,
      state.event.date &&
        new Date(state.event.date + 'T12:00:00').toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
      state.event.headcount + ' invited',
    ]
      .filter(Boolean)
      .join('   /   ');
    syncChat(state);
    const workspace = displayHub(tab, state, rsvpLink);
    $('banner').hidden = tab === 'events';
    document.querySelector('.tabs').hidden = tab === 'events';
    document.querySelector('.my-events').setAttribute('aria-current', tab === 'events' ? 'page' : 'false');
    food(tab, state, plan, runDemo);
    const tool = tools.includes(tab) || workspace || tab === 'swiggy';
    document.querySelector('main').hidden = tool;
    $('event-form').hidden = $('edit-event').hidden = tab !== 'plan';
    document.querySelector('main').classList.toggle('wide', tab !== 'plan');
    refreshDesk = displayDesk(state, plan, tracking, tools.includes(tab) || tab === 'budget' ? tab : null);
    $('view').innerHTML = tool
      ? ''
      : { plan: viewPlan, responses: viewResponses, budget: viewBudget, 'event-day': viewDay }[tab]();
    save();
    window.claude?.hot?.snapshot?.(() => state);
  }

  // ---------- events ----------
  function bind() {
    bindAllergyChoice(document);
    animateExamples($('brief'));
    bindMap($('view'));
    if (window.qrcode)
      window.setInterval(() => {
        if (!document.hidden && tools.includes(activeTab())) refreshDesk?.();
      }, 5000);
    $('edit-event').onclick = () => {
      $('event-form').scrollIntoView();
      $('f-name').focus({ preventScroll: true });
    };
    $('copilot').onsubmit = ev => {
      ev.preventDefault();
      const patch = interpret($('brief').value, state.event.headcount);
      if (!Object.keys(patch).length) return toast('Try “Hackathon for 500, ₹1.5 lakh, lunch and dinner”');
      const e = state.event;
      const draft = { ...e, ...patch, slotTurnout: null };
      const preview = planEvent(draft, RESTAURANTS, RESCUE_PARTNERS, new Date());
      dialog(
        'Review your meal plan',
        `<p>${esc(draft.name)} · ${draft.headcount} invited · ${draft.turnoutPct}% turnout · ${inr(draft.budget)} budget</p><p>${draft.slots.map(slotLabel).join(' · ')}${Object.entries(
          draft.diet,
        )
          .filter(([, pct]) => pct)
          .map(([diet, pct]) => ` · ${pct}% ${diet === 'nonveg' ? 'non-veg' : diet}`)
          .join(
            '',
          )}</p><b>${preview.totals.meals} meals · ${inr(preview.totals.total)}</b><p>Local classifier and planner. Check the date, diet and allergy settings retained from your current event. This updates the current event and resets per-meal turnout.${state.confirmed ? ' Confirmed orders will be cancelled.' : ''}</p>`,
        'Apply plan',
        () => {
          if (state.event !== e) return;
          Object.assign(e, patch, { slotTurnout: null });
          fillForm();
          location.hash = 'plan';
          changed();
          $('brief').value = '';
          $('brief').dispatchEvent(new window.Event('input'));
        },
      );
    };
    $('event-form').addEventListener('input', readForm);
    $('event-form').addEventListener('submit', ev => ev.preventDefault());
    $('preset').addEventListener('change', async ev => {
      const key = ev.target.value;
      if (mode === 'api') {
        try {
          await flushSync();
          await loadEvent(await api.post('/api/events', { preset: key }));
          toast(`Started a new event from ${PRESETS[key].label}`);
        } catch (err) {
          fail(err);
        }
        return;
      }
      state = { ...fresh(), event: fromPreset(key) };
      fillForm();
      render();
      toast(`Loaded ${PRESETS[key].label}`);
    });
    $('demo-btn').addEventListener('click', runDemo);
    $('signin-btn').addEventListener('click', signInDialog);
    $('signout-btn').addEventListener('click', async () => {
      try {
        await flushSync();
        await api.post('/api/auth/logout');
      } catch {
        /* leave anyway */
      }
      leaveApi();
      toast('Signed out. Back to the offline demo.');
    });
    $('al-add').addEventListener('click', () => {
      const allergen = $('al-name').value,
        count = Math.max(1, Number($('al-count').value) || 1);
      const found = state.event.allergies.find(a => a.allergen === allergen);
      if (found) found.count = count;
      else state.event.allergies.push({ allergen, count });
      drawAllergies();
      changed();
    });
    $('f-allergies').addEventListener('click', ev => {
      const i = ev.target.closest('[data-rm]')?.dataset.rm;
      if (i == null) return;
      state.event.allergies.splice(Number(i), 1);
      drawAllergies();
      changed();
    });
    addEventListener('hashchange', async () => {
      const panel = document.querySelector('main');
      panel.classList.remove('arrive');
      window.requestAnimationFrame(() => panel.classList.add('arrive'));
      render();
      if (mode === 'api' && activeTab() === 'budget') {
        try {
          await flushSync();
          await loadBudget();
          render();
        } catch (err) {
          fail(err);
        }
      }
    });
    $('dlg-cancel').addEventListener('click', closeDialog);
    $('dlg-ok').addEventListener('click', () => {
      if ($('auth-form')) return dlgOk?.();
      const f = dlgOk;
      closeDialog();
      f?.();
    });
    addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && !$('dialog').hidden) closeDialog();
    });

    $('view').addEventListener('click', ev => {
      const el = ev.target.closest('button,[data-exclude],[data-include]');
      if (!el) return;
      const e = state.event;
      if (el.dataset.exclude) {
        e.excluded.push(el.dataset.exclude);
        changed();
        toast('Kitchen left out. The plan moved its meals elsewhere.');
        return;
      }
      if (el.dataset.include) {
        e.excluded = e.excluded.filter(x => x !== el.dataset.include);
        changed();
        return;
      }
      switch (el.id) {
        case 'confirm': {
          const t = plan.totals;
          if (mode === 'api') {
            dialog(
              'Confirm all orders?',
              `<p>${plan.orders.length} orders to ${kitchens()} kitchens, ${t.meals.toLocaleString('en-IN')} meals, ${inr(t.total)} in total.</p><p class="hint">This is a prototype: nothing is ordered and no money moves.</p>`,
              'Confirm orders',
              confirmOrders,
            );
            break;
          }
          dialog(
            'Confirm all orders?',
            `<p>${plan.orders.length} orders to ${kitchens()} kitchens, ${t.meals.toLocaleString('en-IN')} meals, ${inr(t.total)} in total.</p><p class="hint">This is a prototype: nothing is ordered and no money moves.</p>`,
            'Confirm orders',
            () => {
              const code = Math.abs([...e.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))
                .toString(36)
                .slice(0, 4)
                .toUpperCase();
              state.confirmed = { at: Date.now(), ids: plan.orders.map((_, i) => `EM-${code}-${i + 1}`) };
              location.hash = 'event-day';
              render();
              toast('Orders confirmed (simulated)');
            },
          );
          break;
        }
        case 'cancel-orders':
          api
            .post(`/api/events/${e.id}/orders/cancel`)
            .then(() => {
              state.confirmed = null;
              tracking = null;
              closeStream();
              render();
              toast('Orders cancelled');
            })
            .catch(fail);
          break;
        case 'copy-link':
          copyText(linkText(e), 'Link');
          break;
        case 'dl-acc':
          fetch(`${apiBase()}/api/events/${e.id}/accounts-summary?format=csv`, { credentials: 'include' })
            .then(r =>
              r.ok ? r.text() : Promise.reject(new ApiError(r.status, 'INTERNAL', 'Could not get the summary')),
            )
            .then(text => download(`${(e.name || 'event').replace(/[^\w]+/g, '-')}-accounts.csv`, text))
            .catch(fail);
          break;
        case 'copy-csv':
          copyText(toCSV(plan), 'Plan');
          break;
        case 'dl-csv':
          download(`${(e.name || 'event').replace(/[^\w]+/g, '-')}-meal-plan.csv`, toCSV(plan));
          break;
        case 'keep-demo':
          signInDialog(true);
          break;
        case 'backup-rsvp':
          fetchResponses(e.id)
            .then(responses => {
              const savedAt = new Date().toISOString();
              const data = JSON.stringify({ eventId: e.id, event: e.name, savedAt, responses }, null, 2);
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
              a.download = 'private-rsvps-' + savedAt.replace(/[:.]/g, '-') + '.json';
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 60000);
              toast(`Exported ${responses.length} responses. Keep this file private.`);
            })
            .catch(fail);
          break;
        case 'sim':
          if (mode === 'api') {
            api
              .post(`/api/events/${e.id}/responses/simulate`, { count: 50, seed: state.seed++ })
              .then(loadResponses)
              .then(() => {
                render();
                toast('50 sample answers added');
              })
              .catch(fail);
            break;
          }
          state.responses.push(...simulateResponses(50, e.slots, state.seed++));
          render();
          toast('50 sample answers added');
          break;
        case 'clear-rsvp':
          if (mode === 'api') {
            dialog(
              'Clear answers?',
              '<p>This removes RSVPs and their personal passes and collection records.</p>',
              'Clear answers',
              () =>
                api
                  .del(`/api/events/${e.id}/responses`)
                  .then(() => {
                    state.responses = [];
                    render();
                  })
                  .catch(fail),
            );
            break;
          }
          state.responses = [];
          render();
          break;
        case 'apply-rsvp': {
          if (mode === 'api') {
            flushSync()
              .then(() => api.post(`/api/events/${e.id}/responses/apply`))
              .then(updated => {
                state.event = updated;
                fillForm();
                changed();
                toast('Plan updated from attendee answers');
              })
              .catch(fail);
            break;
          }
          const agg = aggregate(state.responses, e.slots);
          const scale = Math.max(1, e.headcount / agg.responses);
          e.diet = agg.diet;
          e.slotTurnout = agg.slotTurnout;
          e.turnoutPct = Math.round(
            Object.values(agg.slotTurnout).reduce((a, b) => a + b, 0) / Math.max(1, e.slots.length),
          );
          e.allergies = agg.allergies
            .filter(a => ALLERGENS.includes(a.allergen))
            .map(a => ({ ...a, count: Math.round(a.count * scale) }));
          fillForm();
          changed();
          toast('Plan updated from attendee answers');
          break;
        }
        case 'copy-acc':
          copyText(accounts, 'Summary');
          break;
        case 'pickup':
          if (mode === 'api') {
            api
              .post(`/api/events/${e.id}/surplus/pickup`)
              .then(() => {
                state.pickup = true;
                render();
                toast('Pickup requested (simulated)');
              })
              .catch(fail);
            break;
          }
          state.pickup = true;
          render();
          toast('Pickup requested (simulated)');
          break;
      }
    });
    $('view').addEventListener('input', ev => {
      if (ev.target.id === 'clock-time') ev.target.setCustomValidity('');
      if (ev.target.id === 'clock') {
        const minutes = Number(ev.target.value);
        $('clock-time').setCustomValidity('');
        $('clock-time').value = timeValue(minutes);
        ev.target.setAttribute('aria-valuetext', fmtTime(minutes));
      }
      if (ev.target.id === 'late-sim') {
        if (mode === 'api' && tracking) {
          api
            .post(`/api/events/${state.event.id}/sim/late`, { on: ev.target.checked })
            .then(t => {
              tracking = t;
              state.lateSim = t.lateSim;
              render();
            })
            .catch(fail);
          return;
        }
        state.lateSim = ev.target.checked;
        render();
      }
    });
    $('view').addEventListener('change', ev => {
      if (ev.target.id !== 'clock') return;
      if (mode !== 'api' || !tracking) {
        state.clock = Number(ev.target.value);
        render();
        return;
      }
      api
        .post(`/api/events/${state.event.id}/sim/clock`, { at: isoOf(Number(ev.target.value)) })
        .then(t => {
          tracking = t;
          render();
        })
        .catch(fail);
    });
    $('view').addEventListener('submit', ev => {
      if (ev.target.id === 'clock-form') {
        ev.preventDefault();
        const field = $('clock-time');
        const slider = $('clock');
        const lo = Number(slider.min);
        const hi = Number(slider.max);
        // Resolve a wall-clock time against the event window, including midnight snacks.
        const minute = field.valueAsNumber / 60000;
        const at = minute + 1440 * Math.ceil((lo - minute) / 1440);
        if (!Number.isInteger(at) || at > hi) {
          field.setCustomValidity(`Choose a time between ${fmtTime(lo)} and ${fmtTime(hi)}.`);
          field.reportValidity();
          return;
        }
        slider.value = String(at);
        slider.dispatchEvent(new window.Event('change', { bubbles: true }));
        return;
      }
      if (ev.target.id === 'pay-form') {
        ev.preventDefault();
        api
          .post(`/api/events/${state.event.id}/contributions`, {
            payer: $('pay-payer').value,
            payerName: $('pay-name').value.trim(),
            amount: Number($('pay-amount').value),
          })
          .then(loadBudget)
          .then(() => {
            render();
            toast('Payment recorded (simulated)');
          })
          .catch(fail);
        return;
      }
      if (ev.target.id !== 'rsvp-form') return;
      ev.preventDefault();
      const f = ev.target;
      const pick = name => [...f.querySelectorAll(`[name="${name}"]:checked`)].map(i => i.value);
      if (mode === 'api' && rsvpLink) {
        api
          .post(`/api/rsvp/${rsvpLink.token}`, {
            name: f.querySelector('#r-name').value.trim() || 'Guest',
            diet: pick('r-diet')[0] || 'veg',
            allergies: pick('r-al'),
            noAllergies: f.elements.noAllergies.checked,
            otherAllergies: f.elements.otherAllergies.value,
            attend: Object.fromEntries(state.event.slots.map(s => [s, pick('r-slot').includes(s)])),
          })
          .then(loadResponses)
          .then(() => {
            render();
            toast('Answer recorded');
          })
          .catch(fail);
        return;
      }
      state.responses.push({
        id: `me-${Date.now()}`,
        name: f.querySelector('#r-name').value.trim() || 'Guest',
        diet: pick('r-diet')[0] || 'veg',
        noAllergies: f.elements.noAllergies.checked,
        allergies: mergeAllergies(pick('r-al'), f.elements.otherAllergies.value),
        attend: Object.fromEntries(state.event.slots.map(s => [s, pick('r-slot').includes(s)])),
      });
      render();
      toast('Answer recorded');
    });
  }

  function start(saved) {
    state = saved && saved.event ? saved : load() || fresh();
    fillForm();
    bind();
    render();
    boot();
  }
  const hot = window.claude?.hot;
  if (hot?.ready) hot.ready(d => start(d && d.event ? d : null));
  else start(null);
}
