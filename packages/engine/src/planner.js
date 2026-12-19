// Event Mode planning engine. Pure functions only: no DOM, no network, no clock
// (the current time is passed in), so everything here is easy to unit-test.

import { SLOT_DEFS } from '../data/presets.js';

export const DEFAULTS = {
  bufferPct: 5, // extra meals on top of expected turnout
  gstPct: 5, // GST on restaurant food in India
  deliveryBase: 40, // ₹ per drop
  deliveryPerKm: 12, // ₹ per km per drop
  batchSize: 150, // meals one delivery batch (vehicle) carries
  setupMinutes: 20, // food must arrive this long before serving
  kgPerMeal: 0.4, // rough weight, for the food-waste estimate
};

const slotDef = id => SLOT_DEFS.find(s => s.id === id);

// Meals a kitchen can cook for one slot. A caller can pass `slotCapacity` on a kitchen
// (a copy of the catalogue) to take away meals already promised to other events.
export const capacityOf = (rest, slot) => rest.slotCapacity?.[slot] ?? rest.maxMealsPerSlot;

// Split an integer total by percentages so the parts always add back to the total
// (largest remainder method).
export function splitByPercent(total, pctMap) {
  const keys = Object.keys(pctMap).filter(k => pctMap[k] > 0);
  const sum = keys.reduce((a, k) => a + pctMap[k], 0);
  if (!sum || total <= 0) return Object.fromEntries(Object.keys(pctMap).map(k => [k, 0]));
  const raw = keys.map(k => ({ k, v: (total * pctMap[k]) / sum }));
  const out = Object.fromEntries(Object.keys(pctMap).map(k => [k, 0]));
  let used = 0;
  for (const r of raw) {
    out[r.k] = Math.floor(r.v);
    used += out[r.k];
  }
  raw.sort((a, b) => (b.v % 1) - (a.v % 1));
  for (let i = 0; used < total; i++, used++) out[raw[i % raw.length].k] += 1;
  return out;
}

// Minutes after midnight on the event day. The midnight slot rolls into the next day.
export function slotMinutes(slotId, times = {}) {
  const t = times[slotId] || slotDef(slotId)?.time || '12:00';
  const [h, m] = t.split(':').map(Number);
  let mins = h * 60 + m;
  if (slotId === 'midnight' && mins < 6 * 60) mins += 24 * 60;
  return mins;
}

export function fmtTime(mins) {
  const day = mins >= 24 * 60 ? ' (+1 day)' : '';
  const m = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60),
    mm = String(m % 60).padStart(2, '0');
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}${day}`;
}

export function hoursUntil(event, now) {
  if (!event.date) return Infinity;
  const [y, mo, d] = event.date.split('-').map(Number);
  const first = Math.min(...event.slots.map(s => slotMinutes(s, event.slotTimes)));
  const start = new Date(y, mo - 1, d, 0, first);
  return (start - now) / 36e5;
}

// 1. How many meals of each kind are needed, per slot.
export function computeDemand(event, opts = DEFAULTS) {
  const buffer = event.bufferPct ?? opts.bufferPct;
  const allergyTotal = (event.allergies || []).reduce((a, x) => a + (x.count || 0), 0);
  return event.slots.map(slot => {
    const turnout = event.slotTurnout?.[slot] ?? event.turnoutPct;
    const expected = Math.round((event.headcount * turnout) / 100);
    const planned = Math.ceil(expected * (1 + buffer / 100));
    const safe = Math.min(allergyTotal, planned);
    const byDiet = splitByPercent(planned - safe, event.diet);
    const lines = Object.entries(byDiet)
      .filter(([, q]) => q > 0)
      .map(([diet, qty]) => ({ slot, diet, avoid: [], qty }));
    let left = safe;
    for (const a of event.allergies || []) {
      const qty = Math.min(a.count, left);
      left -= qty;
      if (qty > 0) lines.push({ slot, diet: a.diet || 'veg', avoid: [a.allergen], qty, allergyGroup: a.allergen });
    }
    return { slot, expected, planned, buffer: planned - expected, lines };
  });
}

// Budget per head for one slot, from the total budget and each slot's usual share.
export function slotCaps(event) {
  const shares = event.slots.map(s => slotDef(s)?.share || 0.2);
  const total = shares.reduce((a, b) => a + b, 0);
  const perHead =
    event.budget / Math.max(1, event.headcount * (event.turnoutPct / 100) * (1 + DEFAULTS.bufferPct / 100));
  return Object.fromEntries(event.slots.map((s, i) => [s, (perHead * shares[i]) / total]));
}

// A meal of one diet that people of another diet can also eat.
// Veg eaters can eat vegan food; non-veg eaters can eat veg or vegan food.
export const COMPATIBLE = { veg: ['vegan'], nonveg: ['veg', 'vegan'], vegan: [], jain: [] };

export function isEligible(pkg, rest, line, ctx) {
  if (pkg.slot !== line.slot || pkg.diet !== (line.serveDiet || line.diet)) return false;
  if (line.avoid.some(a => pkg.allergens.includes(a))) return false;
  if (ctx.ecoOnly && !rest.ecoPackaging) return false;
  if ((ctx.excluded || []).includes(rest.id)) return false;
  if (ctx.hoursLeft < rest.prepLeadHours) return false;
  return true;
}

export function scorePackage(pkg, rest, cap, ctx = {}) {
  const r = cap > 0 ? pkg.price / cap : 1;
  const priceFit = r <= 1 ? 1 - 0.3 * r : Math.max(0, 0.7 - (r - 1) * 2);
  const rating = Math.max(0, (rest.rating - 3.5) / 1.5);
  const distance = Math.max(0, 1 - rest.distanceKm / 15);
  const eco = rest.ecoPackaging ? 1 : 0;
  const w = { price: 0.4, rating: 0.2, onTime: 0.2, distance: 0.12, eco: 0.08, ...(ctx.weights || {}) };
  return w.price * priceFit + w.rating * rating + w.onTime * rest.onTimeRate + w.distance * distance + w.eco * eco;
}

// 2. Pick restaurants and packages for every demand line, within kitchen capacity.
export function allocate(demand, restaurants, event, now) {
  const caps = slotCaps(event);
  const ctx = {
    ecoOnly: event.ecoOnly,
    excluded: event.excluded,
    hoursLeft: hoursUntil(event, now),
    weights: event.weights,
  };
  const remaining = {};
  const left = (rid, slot) =>
    remaining[`${rid}:${slot}`] ??
    capacityOf(
      restaurants.find(r => r.id === rid),
      slot,
    );
  const assignments = [];
  const warnings = [];
  const used = new Set();

  const lines = demand.flatMap(d => d.lines);
  // Same-diet packages first; compatible diets only as a fallback.
  const options = line =>
    [line.diet, ...COMPATIBLE[line.diet]].flatMap((serveDiet, i) =>
      restaurants.flatMap(rest =>
        rest.packages
          .filter(p => isEligible(p, rest, { ...line, serveDiet }, ctx))
          .map(p => ({ rest, pkg: p, fallback: i > 0 })),
      ),
    );
  // Scarce lines first: allergy groups, then lines with fewest options.
  const ordered = lines
    .map(l => ({ l, n: options(l).length }))
    .sort((a, b) => b.l.avoid.length - a.l.avoid.length || a.n - b.n)
    .map(x => x.l);

  for (const line of ordered) {
    let need = line.qty;
    const cands = options(line)
      .map(o => ({
        ...o,
        score:
          scorePackage(o.pkg, o.rest, caps[line.slot], ctx) +
          (used.has(`${o.rest.id}:${line.slot}`) ? 0.05 : 0) -
          (o.fallback ? 1 : 0),
      }))
      .sort((a, b) => b.score - a.score);
    for (const c of cands) {
      if (need <= 0) break;
      const take = Math.min(need, left(c.rest.id, line.slot));
      if (take <= 0) continue;
      remaining[`${c.rest.id}:${line.slot}`] = left(c.rest.id, line.slot) - take;
      used.add(`${c.rest.id}:${line.slot}`);
      assignments.push({
        slot: line.slot,
        diet: line.diet,
        avoid: line.avoid,
        allergyGroup: line.allergyGroup,
        restaurantId: c.rest.id,
        restaurant: c.rest.name,
        packageId: c.pkg.id,
        package: c.pkg.name,
        servedAs: c.fallback ? c.pkg.diet : null,
        qty: take,
        unitPrice: c.pkg.price,
        score: +c.score.toFixed(3),
      });
      need -= take;
    }
    if (need > 0) {
      const what = line.allergyGroup ? `${line.allergyGroup}-free ${line.diet}` : line.diet;
      warnings.push({
        type: 'unmet',
        slot: line.slot,
        diet: line.diet,
        qty: need,
        text: `${need} ${what} meals for ${slotDef(line.slot)?.label || line.slot} have no restaurant that fits (capacity, lead time or filters).`,
      });
    }
  }
  if (ctx.hoursLeft < 24 && ctx.hoursLeft !== Infinity) {
    warnings.push({
      type: 'lead',
      text: `The event starts in about ${Math.max(0, Math.round(ctx.hoursLeft))} hours, so kitchens that need a day's notice are left out.`,
    });
  }
  return { assignments, warnings, remaining };
}

export function discountPct(rest, qty) {
  return (rest.bulkDiscounts || []).filter(t => qty >= t.min).reduce((a, t) => Math.max(a, t.pct), 0);
}

// 3. Turn assignments into one order per restaurant per slot, with prices.
export function priceOrders(assignments, restaurants, event, opts = DEFAULTS) {
  const groups = new Map();
  for (const a of assignments) {
    const k = `${a.slot}:${a.restaurantId}`;
    if (!groups.has(k))
      groups.set(k, { slot: a.slot, restaurantId: a.restaurantId, restaurant: a.restaurant, items: [] });
    groups.get(k).items.push(a);
  }
  const rewardsPct = event.rewardsPct || 0;
  const orders = [...groups.values()].map(g => {
    const rest = restaurants.find(r => r.id === g.restaurantId);
    const qty = g.items.reduce((s, i) => s + i.qty, 0);
    const food = g.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
    const pct = discountPct(rest, qty);
    const discount = Math.round((food * pct) / 100);
    const rewards = Math.round(((food - discount) * rewardsPct) / 100);
    const batches = Math.ceil(qty / opts.batchSize);
    const delivery = Math.round(batches * (opts.deliveryBase + opts.deliveryPerKm * rest.distanceKm));
    const gst = Math.round(((food - discount - rewards) * opts.gstPct) / 100);
    return {
      ...g,
      qty,
      food,
      discountPct: pct,
      discount,
      rewards,
      delivery,
      gst,
      batches,
      total: food - discount - rewards + delivery + gst,
    };
  });
  orders.sort(
    (a, b) =>
      slotMinutes(a.slot, event.slotTimes) - slotMinutes(b.slot, event.slotTimes) ||
      a.restaurant.localeCompare(b.restaurant),
  );
  const sum = f => orders.reduce((s, o) => s + o[f], 0);
  const totals = {
    meals: sum('qty'),
    food: sum('food'),
    discount: sum('discount'),
    rewards: sum('rewards'),
    delivery: sum('delivery'),
    gst: sum('gst'),
    total: sum('total'),
  };
  return { orders, totals };
}

// 4. When each kitchen should dispatch so food lands before serving time.
export function buildSchedule(orders, restaurants, event, opts = DEFAULTS) {
  const rows = [];
  for (const o of orders) {
    const rest = restaurants.find(r => r.id === o.restaurantId);
    const serve = slotMinutes(o.slot, event.slotTimes);
    const travel = Math.round(rest.distanceKm * 3 + 8);
    for (let b = 0; b < o.batches; b++) {
      const arrive = serve - opts.setupMinutes - 10 * (o.batches - 1 - b);
      const meals = b < o.batches - 1 ? opts.batchSize : o.qty - opts.batchSize * (o.batches - 1);
      rows.push({
        slot: o.slot,
        restaurantId: rest.id,
        restaurant: rest.name,
        batch: b + 1,
        batches: o.batches,
        meals,
        dispatch: arrive - travel,
        arrive,
        serve,
        travel,
        onTimeRate: rest.onTimeRate,
        atRisk: rest.onTimeRate < 0.9,
      });
    }
  }
  return rows.sort((a, b) => a.arrive - b.arrive);
}

// Where a risky kitchen is used, find another eligible one with spare capacity.
export function backups(assignments, remaining, restaurants, event, now) {
  const ctx = { ecoOnly: event.ecoOnly, excluded: event.excluded, hoursLeft: hoursUntil(event, now) };
  const out = [];
  const seen = new Set();
  for (const a of assignments) {
    const rest = restaurants.find(r => r.id === a.restaurantId);
    if (rest.onTimeRate >= 0.9 || seen.has(`${a.slot}:${rest.id}`)) continue;
    seen.add(`${a.slot}:${rest.id}`);
    const line = { slot: a.slot, diet: a.diet, serveDiet: a.servedAs || a.diet, avoid: a.avoid };
    const alt = restaurants
      .filter(r => r.id !== rest.id && r.onTimeRate >= 0.9)
      .map(r => ({ r, p: r.packages.find(p => isEligible(p, r, line, ctx)) }))
      .filter(x => x.p && (remaining[`${x.r.id}:${a.slot}`] ?? capacityOf(x.r, a.slot)) > 0)
      .sort((x, y) => y.r.onTimeRate - x.r.onTimeRate)[0];
    out.push({
      slot: a.slot,
      restaurant: rest.name,
      onTimeRate: rest.onTimeRate,
      backup: alt ? `${alt.r.name} (${alt.p.name}, on time ${Math.round(alt.r.onTimeRate * 100)}%)` : null,
    });
  }
  return out;
}

// 5. Cheaper swaps that keep the same slot, diet and allergy rules.
export function savingsIdeas(assignments, remaining, restaurants, event, now, limit = 3) {
  const ctx = { ecoOnly: event.ecoOnly, excluded: event.excluded, hoursLeft: hoursUntil(event, now) };
  const ideas = [];
  for (const a of assignments) {
    const line = { slot: a.slot, diet: a.diet, serveDiet: a.servedAs || a.diet, avoid: a.avoid };
    let best = null;
    for (const r of restaurants)
      for (const p of r.packages) {
        if (p.id === a.packageId || !isEligible(p, r, line, ctx) || p.price >= a.unitPrice) continue;
        const spare = r.id === a.restaurantId ? Infinity : (remaining[`${r.id}:${a.slot}`] ?? capacityOf(r, a.slot));
        if (spare < a.qty) continue;
        const save = (a.unitPrice - p.price) * a.qty;
        if (!best || save > best.save) best = { save, to: `${p.name} from ${r.name}`, price: p.price };
      }
    if (best) ideas.push({ slot: a.slot, from: `${a.package} from ${a.restaurant}`, qty: a.qty, ...best });
  }
  return ideas.sort((x, y) => y.save - x.save).slice(0, limit);
}

// 6. Who pays what.
export function budgetSummary(totals, event) {
  const club = event.club || 0,
    sponsor = event.sponsor || 0;
  const gap = totals.total - club - sponsor;
  const attendees = Math.max(1, Math.round((event.headcount * event.turnoutPct) / 100));
  return {
    budget: event.budget,
    total: totals.total,
    overBy: Math.max(0, totals.total - event.budget),
    underBy: Math.max(0, event.budget - totals.total),
    perHead: Math.round(totals.total / attendees),
    club,
    sponsor,
    perAttendee: gap > 0 ? Math.ceil(gap / attendees) : 0,
    fundsLeft: gap < 0 ? -gap : 0,
  };
}

// 7. Extra meals we expect, and whether a food rescue partner can take them.
export function surplusPlan(demand, partners, opts = DEFAULTS) {
  const meals = demand.reduce((s, d) => s + d.buffer, 0);
  const partner = partners.filter(p => p.minMeals <= meals).sort((a, b) => a.distanceKm - b.distanceKm)[0] || null;
  return {
    meals,
    kg: +(meals * opts.kgPerMeal).toFixed(1),
    partner,
    perSlot: demand.map(d => ({ slot: d.slot, meals: d.buffer })),
  };
}

// Everything at once.
export function planEvent(event, restaurants, partners = [], now = new Date()) {
  const demand = computeDemand(event);
  const { assignments, warnings, remaining } = allocate(demand, restaurants, event, now);
  const { orders, totals } = priceOrders(assignments, restaurants, event);
  const schedule = buildSchedule(orders, restaurants, event);
  const budget = budgetSummary(totals, event);
  if (budget.overBy > 0)
    warnings.push({
      type: 'budget',
      text: `The plan is ₹${budget.overBy.toLocaleString('en-IN')} over budget. See the savings ideas.`,
    });
  return {
    demand,
    assignments,
    orders,
    totals,
    schedule,
    budget,
    warnings,
    risks: backups(assignments, remaining, restaurants, event, now),
    savings: savingsIdeas(assignments, remaining, restaurants, event, now),
    surplus: surplusPlan(demand, partners),
  };
}

// Plain-text and CSV exports for the organiser or the college accounts office.
export function toCSV(plan) {
  const head = [
    'Slot',
    'Restaurant',
    'Package',
    'Diet',
    'Served as',
    'Allergy-safe for',
    'Meals',
    'Unit price (₹)',
    'Line total (₹)',
  ];
  const rows = plan.assignments.map(a => [
    a.slot,
    a.restaurant,
    a.package,
    a.diet,
    a.servedAs || a.diet,
    a.allergyGroup || '',
    a.qty,
    a.unitPrice,
    a.qty * a.unitPrice,
  ]);
  const esc = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\n');
}
