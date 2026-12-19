// Ready-made event templates, so a demo starts mid-use.
export const SLOT_DEFS = [
  { id: 'breakfast', label: 'Breakfast', time: '08:30', share: 0.15 },
  { id: 'lunch', label: 'Lunch', time: '13:00', share: 0.33 },
  { id: 'snacks', label: 'Evening snacks', time: '16:30', share: 0.12 },
  { id: 'dinner', label: 'Dinner', time: '20:00', share: 0.3 },
  { id: 'midnight', label: 'Midnight snack', time: '00:30', share: 0.1 },
];

export const DIETS = [
  { id: 'veg', label: 'Veg' },
  { id: 'nonveg', label: 'Non-veg' },
  { id: 'jain', label: 'Jain' },
  { id: 'vegan', label: 'Vegan' },
];

export const ALLERGENS = ['peanut', 'dairy', 'gluten', 'egg', 'fish', 'soy', 'sesame', 'cashew', 'coconut'];

export const PRESETS = {
  fest: {
    label: 'College fest day (800)',
    name: 'Vidyut tech fest, day 1',
    type: 'Fest',
    headcount: 800,
    turnoutPct: 85,
    budget: 220000,
    slots: ['lunch', 'snacks', 'dinner'],
    diet: { veg: 55, nonveg: 35, jain: 5, vegan: 5 },
    allergies: [
      { allergen: 'peanut', count: 12 },
      { allergen: 'gluten', count: 8 },
    ],
    club: 150000,
    sponsor: 120000,
    ecoOnly: false,
  },
  hackathon: {
    label: '24-hour hackathon (150)',
    name: 'CodeSprint 24h hackathon',
    type: 'Hackathon',
    headcount: 150,
    turnoutPct: 95,
    budget: 72000,
    slots: ['lunch', 'snacks', 'dinner', 'midnight', 'breakfast'],
    diet: { veg: 50, nonveg: 40, jain: 5, vegan: 5 },
    allergies: [{ allergen: 'dairy', count: 4 }],
    club: 30000,
    sponsor: 50000,
    ecoOnly: false,
  },
  seminar: {
    label: 'Department seminar (60)',
    name: 'AI department guest lecture',
    type: 'Seminar',
    headcount: 60,
    turnoutPct: 90,
    budget: 12000,
    slots: ['lunch', 'snacks'],
    diet: { veg: 70, nonveg: 25, jain: 5, vegan: 0 },
    allergies: [],
    club: 12000,
    sponsor: 0,
    ecoOnly: true,
  },
  orientation: {
    label: 'Club orientation (120)',
    name: 'Robotics club orientation',
    type: 'Club event',
    headcount: 120,
    turnoutPct: 75,
    budget: 5000,
    slots: ['snacks'],
    diet: { veg: 60, nonveg: 35, jain: 0, vegan: 5 },
    allergies: [{ allergen: 'egg', count: 3 }],
    club: 4000,
    sponsor: 0,
    ecoOnly: false,
  },
};

// A fresh event from a template. `date` is passed in (YYYY-MM-DD) so this stays pure.
export function eventFromPreset(key, date) {
  const p = PRESETS[key];
  if (!p) return null;
  return {
    preset: key,
    name: p.name,
    type: p.type,
    date,
    headcount: p.headcount,
    turnoutPct: p.turnoutPct,
    budget: p.budget,
    slots: [...p.slots],
    slotTimes: Object.fromEntries(SLOT_DEFS.map(s => [s.id, s.time])),
    diet: { ...p.diet },
    allergies: p.allergies.map(a => ({ diet: 'veg', ...a })),
    club: p.club,
    sponsor: p.sponsor,
    rewardsPct: 0,
    ecoOnly: p.ecoOnly,
    excluded: [],
    slotTurnout: null,
  };
}
