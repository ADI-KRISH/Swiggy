import { PRESETS, SLOT_DEFS } from '@eventmode/engine';
// Small on-device nearest-neighbour classifier over labelled campus briefs.
const examples = {
  fest: ['cultural fest festival music concert', 'college carnival campus celebration', 'annual dance show fest'],
  hackathon: ['hackathon coding marathon hack', 'overnight code sprint', '24 hour programming competition'],
  seminar: ['seminar conference workshop', 'guest lecture training talk', 'panel discussion symposium'],
  orientation: ['freshers orientation induction', 'club meetup meet', 'welcome gathering club event'],
};
const words = s => new Set(s.toLowerCase().match(/[a-z0-9]+/g));
const samples = Object.entries(examples).flatMap(([id, lines]) => lines.map(line => [id, words(line)]));
export function interpret(text) {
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
  if (money)
    out.budget = Math.round(Number(money[1]) * (money[2]?.startsWith('l') ? 100000 : money[2] === 'k' ? 1000 : 1));
  const meals = SLOT_DEFS.filter(d =>
    s.replace(/midnight snacks?/g, 'midnight').includes(d.id === 'snacks' ? 'snack' : d.id),
  ).map(d => d.id);
  if (meals.length) out.slots = meals;
  if (/\b(?:all veg|veg only|vegetarian only|pure veg)\b/.test(s))
    out.diet = { veg: 100, nonveg: 0, jain: 0, vegan: 0 };
  if (out.headcount > 20000 || out.headcount === 0 || out.budget > 1e8) return {};
  return out;
}
