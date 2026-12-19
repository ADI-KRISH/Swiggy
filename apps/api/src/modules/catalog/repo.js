// @ts-check
/** Loads the kitchen catalogue in the shape the engine expects. */
export async function loadCatalog(sql) {
  const [rests, pkgs, discs] = await Promise.all([
    sql`SELECT * FROM restaurants ORDER BY id`,
    sql`SELECT * FROM packages ORDER BY id`,
    sql`SELECT * FROM bulk_discounts ORDER BY restaurant_id, min_qty`,
  ]);
  return rests.map(r => ({
    id: r.id,
    name: r.name,
    area: r.area,
    distanceKm: Number(r.distance_km),
    rating: Number(r.rating),
    onTimeRate: Number(r.on_time_rate),
    prepLeadHours: r.prep_lead_hours,
    maxMealsPerSlot: r.max_meals_per_slot,
    ecoPackaging: r.eco_packaging,
    cuisines: r.cuisines,
    bulkDiscounts: discs.filter(d => d.restaurant_id === r.id).map(d => ({ min: d.min_qty, pct: d.pct })),
    packages: pkgs
      .filter(p => p.restaurant_id === r.id)
      .map(p => ({ id: p.id, slot: p.slot, diet: p.diet, name: p.name, price: p.price, allergens: p.allergens })),
  }));
}

export async function loadPartners(sql) {
  const rows = await sql`SELECT * FROM rescue_partners ORDER BY id`;
  return rows.map(p => ({ id: p.id, name: p.name, distanceKm: Number(p.distance_km), minMeals: p.min_meals }));
}

/** Idempotent: safe to run on every deploy. */
export async function upsertCatalog(sql, restaurants, partners) {
  await sql.begin(async tx => {
    for (const r of restaurants) {
      await tx`INSERT INTO restaurants (id, name, area, distance_km, rating, on_time_rate, prep_lead_hours, max_meals_per_slot, eco_packaging, cuisines)
        VALUES (${r.id}, ${r.name}, ${r.area}, ${r.distanceKm}, ${r.rating}, ${r.onTimeRate}, ${r.prepLeadHours}, ${r.maxMealsPerSlot}, ${r.ecoPackaging}, ${r.cuisines})
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, area = EXCLUDED.area, distance_km = EXCLUDED.distance_km, rating = EXCLUDED.rating,
          on_time_rate = EXCLUDED.on_time_rate, prep_lead_hours = EXCLUDED.prep_lead_hours, max_meals_per_slot = EXCLUDED.max_meals_per_slot,
          eco_packaging = EXCLUDED.eco_packaging, cuisines = EXCLUDED.cuisines`;
      for (const p of r.packages) {
        await tx`INSERT INTO packages (id, restaurant_id, slot, diet, name, price, allergens)
          VALUES (${p.id}, ${r.id}, ${p.slot}, ${p.diet}, ${p.name}, ${p.price}, ${p.allergens})
          ON CONFLICT (id) DO UPDATE SET slot = EXCLUDED.slot, diet = EXCLUDED.diet, name = EXCLUDED.name, price = EXCLUDED.price, allergens = EXCLUDED.allergens`;
      }
      await tx`DELETE FROM bulk_discounts WHERE restaurant_id = ${r.id}`;
      for (const d of r.bulkDiscounts) {
        await tx`INSERT INTO bulk_discounts (restaurant_id, min_qty, pct) VALUES (${r.id}, ${d.min}, ${d.pct})`;
      }
    }
    for (const p of partners) {
      await tx`INSERT INTO rescue_partners (id, name, distance_km, min_meals) VALUES (${p.id}, ${p.name}, ${p.distanceKm}, ${p.minMeals})
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, distance_km = EXCLUDED.distance_km, min_meals = EXCLUDED.min_meals`;
    }
  });
}
