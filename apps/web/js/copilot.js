import { PRESETS, SLOT_DEFS } from '@eventmode/engine';

export function animateExamples(field) {
  if (!window.matchMedia) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const examples = [
    field.placeholder,
    'Fest for 800, ₹150 per person, lunch',
    'Seminar for 60, breakfast and snacks',
    'Club meetup for 120, veg only, dinner',
  ];
  let index = 0;
  let length = 0;
  let deleting = false;
  let timer;

  function update() {
    window.clearTimeout(timer);
    if (motion.matches || document.hidden || field.value || document.activeElement === field) {
      field.placeholder = document.activeElement === field ? 'Describe your event…' : examples[index];
      length = 0;
      deleting = false;
      return;
    }
    const prompt = examples[index];
    length += deleting ? -1 : 1;
    field.placeholder = prompt.slice(0, length) + (length === prompt.length ? '' : '▏');
    if (length === prompt.length) deleting = true;
    if (!length) {
      index = (index + 1) % examples.length;
      deleting = false;
    }
    const delay = length === prompt.length ? 2800 : !length ? 350 : deleting ? 25 : 75;
    timer = window.setTimeout(update, delay);
  }
  for (const event of ['focus', 'blur', 'input']) field.addEventListener(event, update);
  motion.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  update();
}

// Small on-device nearest-neighbour classifier over labelled campus briefs.
const examples = {
  fest: ['cultural fest festival music concert', 'college carnival campus celebration', 'annual dance show fest'],
  hackathon: ['hackathon coding marathon hack', 'overnight code sprint', '24 hour programming competition'],
  seminar: ['seminar conference workshop', 'guest lecture training talk', 'panel discussion symposium'],
  orientation: ['freshers orientation induction', 'club meetup meet', 'welcome gathering club event'],
};
const words = s => new Set(s.toLowerCase().match(/[a-z0-9]+/g));
const samples = Object.entries(examples).flatMap(([id, lines]) => lines.map(line => [id, words(line)]));
export function interpret(text, currentHeadcount) {
  const s = text.toLowerCase().replace(/(\d),(?=\d)/g, '$1');
  const tokens = words(s);
  const [key, score] = samples
    .map(([id, set]) => [
      id,
      [...set].filter(w => tokens.has(w)).length / Math.sqrt(set.size * Math.max(1, tokens.size)),
    ])
    .sort((a, b) => b[1] - a[1])[0];
  const out = {};
  if (score) {
    out.type = PRESETS[key].type;
    out.name = out.type;
    out.slots = [...PRESETS[key].slots];
  }
  const guests =
    s.match(/(\d+)\s*(?:people|guests?|attendees|students?|participants?|pax|invites?)/) ||
    s.match(/\bfor\s+(\d+)\b(?!\s*(?:k|lakh|rupees|rs|inr))/);
  if (guests) out.headcount = Number(guests[1]);
  const money =
    s.match(/(?:₹|rs\.?|inr|budget(?: of)?[: ]*)\s*(\d+(?:\.\d+)?)\s*(lakh|lac|k|l\b)?/) ||
    s.match(/(\d+(?:\.\d+)?)\s*(lakh|lac|k\b|rupees|inr|rs|budget)/);
  if (money) {
    const scale = money[2]?.startsWith('l') ? 100000 : money[2] === 'k' ? 1000 : 1;
    const suffix = s.slice(money.index + money[0].length);
    const perPerson = /^\s*(?:per\s+|\/\s*|a\s+)(?:person|head|student|guest|attendee|pax)\b/.test(suffix);
    const count = perPerson ? (out.headcount ?? currentHeadcount) : 1;
    if (!count) return {};
    out.budget = Math.round(Number(money[1]) * scale * count);
  }
  const split = [...s.matchAll(/\b(\d+)%\s*(non[- ]?veg(?:etarian)?|veg(?:etarian)?|jain|vegan)\b/g)];
  if (split.length) {
    const diet = { veg: 0, nonveg: 0, jain: 0, vegan: 0 };
    for (const [, percent, label] of split) {
      const category = label.startsWith('non') ? 'nonveg' : label === 'vegetarian' ? 'veg' : label;
      diet[category] = Number(percent);
    }
    if (Object.values(diet).reduce((a, b) => a + b, 0) === 100) out.diet = diet;
  }
  const meals = SLOT_DEFS.filter(d =>
    s.replace(/midnight snacks?/g, 'midnight').includes(d.id === 'snacks' ? 'snack' : d.id),
  ).map(d => d.id);
  if (meals.length) out.slots = meals;
  if (/\b(?:all veg|veg only|vegetarian only|pure veg)\b/.test(s))
    out.diet = { veg: 100, nonveg: 0, jain: 0, vegan: 0 };
  if (out.headcount > 20000 || out.headcount === 0 || out.budget > 1e8) return {};
  return out;
}
