export const supplies = [
  ['Water • 12 bottles', 120],
  ['Paper plates • 50', 95],
  ['Tissues • 100', 55],
  ['Wooden spoons • 50', 80],
  ['Paper cups • 50', 75],
  ['Bin liners • 10', 100],
];
export const refillPrice = 95;
export function emptyOps() {
  return { passes: {}, meals: {}, purchases: [], revision: 0 };
}
export function operate(data, event, a) {
  const valid = n => Number.isInteger(n) && n > 0 && n <= 20000;
  if (a.slot && !event.slots.includes(a.slot)) throw Error('Select a scheduled meal');
  if (a.type === 'issue') {
    if (!valid(a.number) || a.number > event.headcount) throw Error('Choose a guest number on the invite list');
    data.passes[a.number] ??= crypto.randomUUID();
  } else if (a.type === 'supply') {
    if (
      !Array.isArray(a.cart) ||
      a.cart.length !== supplies.length ||
      !a.cart.some(Boolean) ||
      !a.cart.every(n => Number.isInteger(n) && n >= 0 && n <= 99)
    )
      throw Error('Choose 1–99 packs of at least one item');
    data.purchases.unshift({
      items: a.cart,
      total: a.cart.reduce((sum, n, i) => sum + n * supplies[i][1], 0),
      at: Date.now(),
    });
  } else {
    if (!event.slots.includes(a.slot)) throw Error('Choose a meal');
    const meal = (data.meals[a.slot] ??= { served: [], extra: 0, arrivals: 0 });
    if (a.type === 'collect') {
      const id = Object.keys(data.passes).find(key => data.passes[key] === a.code);
      if (!id || Number(id) > event.headcount) throw Error('Unknown pass for this event');
      if (data.guestMeals?.[id] && !data.guestMeals[id][a.slot]) throw Error('This guest did not reserve this meal');
      if (meal.served.includes(id)) throw Error('Already collected for this meal');
      meal.served.push(id);
    } else if (a.type === 'arrivals' && valid(a.qty)) meal.arrivals = a.qty;
    else if (a.type === 'refill' && valid(a.qty) && meal.extra + a.qty <= 20000) meal.extra += a.qty;
    else throw Error('Check quantity (maximum 20,000)');
  }
  data.revision++;
  return data;
}
export function forecast(event, slot, responses, meal, planned) {
  const yes = responses.filter(r => r.attend?.[slot]).length;
  const rate = (yes + (20 * event.turnoutPct) / 100) / (responses.length + 20);
  const expected = Math.max(yes, Math.round(rate * event.headcount), meal.arrivals, meal.served.length);
  return { expected, short: Math.max(0, expected - planned - meal.extra) };
}
