// @ts-check
import postgres from 'postgres';

/** One pool per process. Use `sql.begin(tx => ...)` for transactions. */
export function createDb(url, opts = {}) {
  return postgres(url, { max: 10, onnotice: () => {}, ...opts });
}
