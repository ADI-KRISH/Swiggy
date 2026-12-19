// @ts-check
import { PRESETS, SLOT_DEFS, DIETS, ALLERGENS } from '@eventmode/engine';
import { loadCatalog } from './repo.js';
import { catalogQuery } from './schemas.js';

export async function catalogRoutes(app) {
  const { sql } = app.ctx;

  app.get('/catalog/restaurants', { schema: { querystring: catalogQuery } }, async req => {
    const { slot, diet, eco } = req.query;
    let list = await loadCatalog(sql);
    if (eco === 'true') list = list.filter(r => r.ecoPackaging);
    if (slot || diet) {
      list = list
        .map(r => ({
          ...r,
          packages: r.packages.filter(p => (!slot || p.slot === slot) && (!diet || p.diet === diet)),
        }))
        .filter(r => r.packages.length);
    }
    return { sample: true, note: 'Sample kitchens and prices, not real Swiggy partners.', restaurants: list };
  });

  app.get('/presets', async () => ({
    sample: true,
    presets: PRESETS,
    slots: SLOT_DEFS,
    diets: DIETS,
    allergens: ALLERGENS,
  }));
}
