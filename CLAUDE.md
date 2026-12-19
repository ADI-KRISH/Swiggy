# CLAUDE.md: Event Mode backend

This file tells Claude Code how to build and work on the Event Mode backend. Read it fully before changing anything.

## What this project is

**Event Mode** is a prototype for the Swiggy *Food for Thought 2.0* student challenge: bulk meal planning for college
event organisers (fests, hackathons, seminars, club events). An organiser describes the event, attendees answer a
three-question food RSVP, and Event Mode builds a meal plan split across nearby kitchens, prices it, splits the bill,
schedules deliveries and tracks them on the day.

- **Deadline:** submission closes **22 Dec 2026**. Judges score the business case (70%) and the prototype (30%).
  The prototype needs a **public link that works without setup** and a short video walkthrough.
- **What exists today:** a working, tested front end with all logic in the browser (see `README.md`).
  `js/engine/planner.js` and `js/engine/rsvp.js` are pure, dependency-free functions with 16 passing tests.
- **Your job:** build the complete backend around that engine, then switch the front end to use it, without ever
  breaking the demo.

Everything is **simulated**: restaurants, prices, payments, riders and orders are sample data. Nothing may call a real
Swiggy API, take real money or place a real order. Label sample data as sample data in the UI and API responses.

## Golden rules

1. **The demo must work at every commit.** The static front end (`npm start` at the repo root) keeps working on its
   own. The front end talks to the API when it is reachable and falls back to the in-browser engine when it is not.
2. **One planning engine.** Never re-implement planning logic in the API. Move the engine into `packages/engine`
   and import it from both the API and the web app. If the API needs new logic, add a pure function to the engine
   with tests, then call it.
3. **Engine stays pure:** no I/O, no `Date.now()`, no randomness without a seed, no imports from the API.
   Time is always passed in.
4. **Small vertical slices.** Each milestone below ends with passing tests and a working demo. Commit after each one.
5. **Tests before "done".** Every endpoint gets at least a happy-path test and a validation-failure test.
6. **Ask before** adding a paid service, a new database, a heavy framework, or anything that needs a real account
   or API key. Prefer boring, free, well-known tools.
7. **Never** make the GitHub repo public, commit secrets or `.env`, or add `Co-Authored-By` trailers to commits.
   Commit as the repo owner with plain messages.

## Stack (decided, don't change without asking)

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node.js 20+ (ESM, `"type": "module"`) | Reuses the tested JS engine with zero porting |
| HTTP | Fastify 5 | Fast, schema validation built in, `inject()` makes tests easy |
| Validation | Zod schemas, turned into JSON Schema for Fastify routes | One source of truth for request and response shapes |
| Database | PostgreSQL 16 | Local via Docker; hosted on a free Postgres (Neon or Supabase) |
| DB access | `postgres` (porsager) with plain SQL migrations in `apps/api/migrations/*.sql` | No ORM magic, easy to read |
| Auth | Organiser email + password (bcrypt) and a JWT in an httpOnly cookie (`@fastify/jwt`, `@fastify/cookie`) | Simple and enough for a demo |
| Attendees | No login. RSVP through an unguessable link token | One tap for students |
| Live updates | Server-Sent Events (SSE) | One-way updates, works through proxies, no extra service |
| Background work | In-process scheduler (`setInterval` tick) for the delivery simulator | No Redis needed at this scale |
| Tests | `node:test` + `fastify.inject()`; a real Postgres test database | Same runner as the engine tests |
| Lint/format | ESLint (flat config) + Prettier, 2-space indent, single quotes, semicolons | Matches existing code |
| Deploy | One Docker image (API also serves the static web app) on Render or Railway free tier, Postgres on Neon | One public URL for judges |

Types: plain JavaScript with JSDoc types and `// @ts-check` in API files. Do not convert the project to TypeScript.

## Target layout

Move to an npm workspaces monorepo in Milestone 0. Keep git history (`git mv`).

```
/
├─ CLAUDE.md, README.md, package.json (workspaces), .env.example, docker-compose.yml, Dockerfile
├─ packages/engine/            # moved from js/engine + js/data, unchanged behaviour
│  ├─ src/planner.js, src/rsvp.js, src/index.js
│  ├─ data/restaurants.js, data/presets.js   # sample catalogue, also used by the DB seed
│  └─ test/planner.test.js
├─ apps/web/                   # current front end: index.html, css/, js/app.js, js/api.js (new)
│  └─ test/ui.smoke.mjs
└─ apps/api/
   ├─ src/server.js            # builds the Fastify app (exported for tests), no listen()
   ├─ src/index.js             # starts the server
   ├─ src/config.js            # reads env, validates with Zod, fails fast
   ├─ src/db.js                # postgres client + transaction helper
   ├─ src/plugins/             # auth, errors, sse, static web
   ├─ src/modules/<area>/      # routes.js, service.js, repo.js, schemas.js per area
   ├─ src/sim/                 # delivery and payment simulators
   ├─ migrations/              # 001_init.sql, 002_..., applied in order
   ├─ scripts/migrate.js, scripts/seed.js
   └─ test/                    # one file per module + helpers.js (test app, fresh DB)
```

Module areas: `auth`, `catalog`, `events`, `rsvp`, `plans`, `orders`, `tracking`, `budget`, `surplus`, `health`.

Layering inside a module: **routes** (HTTP, validation, auth checks) → **service** (business rules, calls the engine,
transactions) → **repo** (SQL only). Routes never run SQL. Repos never call the engine.

## Data model

Money is stored as **integer rupees** (all sample prices are whole rupees). Never use floats for money. Times are
`timestamptz` in UTC; the event's local zone is `Asia/Kolkata` and serving times are stored as `HH:MM` local
strings, as the engine expects. IDs are UUIDs (`gen_random_uuid()`), except catalogue rows, which keep their sample
string IDs (`r1`, `r1-l1`) so the engine data and the DB match.

```
organisers      id, email (unique, lower-case), name, password_hash, created_at
events          id, organiser_id → organisers, name, type, event_date (date), headcount, turnout_pct,
                budget, slots (text[]), slot_times (jsonb), diet (jsonb), slot_turnout (jsonb null),
                eco_only, club_fund, sponsor_fund, rewards_pct, excluded_restaurants (text[]),
                status ('draft'|'planned'|'confirmed'|'live'|'done'|'cancelled'), created_at, updated_at
allergy_groups  id, event_id → events, allergen, count, diet
restaurants     id (text), name, area, distance_km, rating, on_time_rate, prep_lead_hours,
                max_meals_per_slot, eco_packaging, cuisines (text[])
packages        id (text), restaurant_id → restaurants, slot, diet, name, price, allergens (text[])
bulk_discounts  restaurant_id → restaurants, min_qty, pct
rescue_partners id (text), name, distance_km, min_meals
rsvp_links      id, event_id → events, token (unique, 22+ chars random base64url), expires_at, revoked_at
responses       id, event_id → events, name, diet, allergies (text[]), attend (jsonb), simulated (bool), created_at
plans           id, event_id → events, version (int), inputs (jsonb), result (jsonb), inputs_hash, created_at
                unique (event_id, version)
orders          id, event_id → events, plan_id → plans, restaurant_id, slot, code ('EM-XXXX-n'),
                qty, food, discount, rewards, delivery, gst, total,
                status ('confirmed'|'preparing'|'on_the_way'|'delivered'|'late'|'cancelled'), created_at
order_items     id, order_id → orders, package_id, diet, served_as, allergy_group, qty, unit_price
deliveries      id, order_id → orders, batch, meals, dispatch_at, arrive_at, serve_at,
                delay_min (int default 0), status, updated_at
contributions   id, event_id → events, payer ('club'|'sponsor'|'attendee'), payer_name, amount,
                status ('pending'|'paid_simulated'), created_at
surplus_pickups id, event_id → events, partner_id → rescue_partners, meals, kg, status, created_at
idempotency     key (text primary key), organiser_id, response (jsonb), created_at
```

Add indexes on every foreign key and on `rsvp_links.token`. Cascade deletes from `events` to its children.

## API

Base path `/api`. JSON in and out. Errors always use one shape:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "headcount must be at least 1", "details": [] } }
```

Codes: `VALIDATION_FAILED` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409,
`PLAN_OUT_OF_DATE` 409, `RATE_LIMITED` 429, `INTERNAL` 500 (no stack traces in responses).

Organisers only see and change their own events; check ownership in the service and return 404 (not 403) for
someone else's event.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | public | `{ ok, db, version }` |
| POST | `/api/auth/signup` | public | email, name, password (8+ chars) → sets cookie |
| POST | `/api/auth/login` | public | → sets cookie |
| POST | `/api/auth/logout` | organiser | clears cookie |
| GET | `/api/auth/me` | organiser | current organiser |
| POST | `/api/auth/demo` | public | logs into a seeded demo organiser with a sample event (for judges) |
| GET | `/api/catalog/restaurants` | public | filters: `slot`, `diet`, `eco` |
| GET | `/api/presets` | public | event templates from the engine |
| POST | `/api/events` | organiser | create from form fields or `{ preset }` |
| GET | `/api/events` | organiser | list own events |
| GET/PATCH/DELETE | `/api/events/:id` | organiser | read, update, delete. PATCH marks the latest plan stale |
| POST/DELETE | `/api/events/:id/exclusions/:restaurantId` | organiser | leave out or bring back a kitchen |
| POST | `/api/events/:id/plan` | organiser | runs `planEvent` with `now` from the server clock, stores a new plan version |
| GET | `/api/events/:id/plan` | organiser | latest plan + `stale: true/false` |
| GET | `/api/events/:id/plan.csv` | organiser | `toCSV(plan)` as a download |
| POST | `/api/events/:id/rsvp-links` | organiser | create a share link (token) |
| DELETE | `/api/events/:id/rsvp-links/:linkId` | organiser | revoke |
| GET | `/api/rsvp/:token` | public | event name, date, slots, diet options (no budget or headcount) |
| POST | `/api/rsvp/:token` | public | submit one answer; rate-limited per IP and token |
| GET | `/api/events/:id/responses` | organiser | paginated (`limit`, `cursor`) |
| GET | `/api/events/:id/responses/summary` | organiser | `aggregate()` output |
| POST | `/api/events/:id/responses/simulate` | organiser | `{ count ≤ 500, seed }` sample answers |
| POST | `/api/events/:id/responses/apply` | organiser | copy diet mix, slot turnout and scaled allergy counts into the event |
| POST | `/api/events/:id/orders/confirm` | organiser | needs header `Idempotency-Key`. Re-plans, checks the plan version the client saw (`planVersion` in body, else `PLAN_OUT_OF_DATE`), writes orders, items and deliveries in **one transaction**, sets status `confirmed` |
| GET | `/api/events/:id/orders` | organiser | orders with items and delivery status |
| POST | `/api/events/:id/orders/cancel` | organiser | cancel all, only before the first dispatch time |
| GET | `/api/events/:id/tracking` | organiser | current delivery state |
| GET | `/api/events/:id/tracking/stream` | organiser | SSE: `delivery.updated`, `delivery.late`, `order.updated`, heartbeat every 15 s |
| POST | `/api/events/:id/sim/clock` | organiser, sim only | `{ at }` sets the simulated event clock |
| POST | `/api/events/:id/sim/late` | organiser, sim only | `{ on }` delays kitchens with on-time rate under 90% by 18 min |
| GET | `/api/events/:id/budget` | organiser | `budgetSummary` + breakdown + savings ideas |
| POST | `/api/events/:id/contributions` | organiser | record club, sponsor or attendee shares (simulated payment) |
| GET | `/api/events/:id/accounts-summary` | organiser | JSON or `?format=csv`, for college reimbursement |
| POST | `/api/events/:id/surplus/pickup` | organiser | request a pickup from the nearest suitable rescue partner (simulated) |

## Business rules the backend owns

- **Plan versions:** every `POST /plan` stores a new version with the exact inputs and a hash of them. Any event
  change (PATCH, exclusions, applied RSVPs) makes the latest plan stale. Confirming requires a fresh plan.
- **Confirming is all or nothing** inside one transaction, and safe to retry with the same `Idempotency-Key`
  (return the stored response).
- **Lead time:** re-run the plan at confirm time with the server clock, because kitchens with long lead times may
  have dropped out since the organiser last looked. If the meal count changes, return `PLAN_OUT_OF_DATE` with the
  new plan so the UI can show it.
- **Capacity:** the engine already respects per-kitchen, per-slot capacity for one event. Across events on the same
  date, subtract meals already confirmed for that kitchen and slot before planning (pass reduced capacities into the
  engine as a copy of the catalogue; never mutate the shared data).
- **Allergy-safe meals** must never contain the allergen. Add a test at the API level too, not only in the engine.
- **RSVP privacy:** attendees' names and answers are visible only to the event's organiser. The public RSVP
  endpoint never returns other people's answers, budget or headcount.
- **Delivery simulator** (`src/sim/deliveries.js`): a tick every 5 s (configurable) advances each live event's
  simulated clock, moves deliveries through `preparing → on_the_way → delivered` (or `late` when arrival passes
  serving time minus 5 minutes), saves changes and publishes SSE events. Must be deterministic given clock and
  `late` flag, so tests can drive it by calling `tick(eventId, at)` directly.
- **Payments are simulated:** contributions move to `paid_simulated` immediately. No payment SDKs.

## Front end wiring (Milestone 5)

- Add `apps/web/js/api.js`: a tiny `fetch` wrapper (`credentials: 'include'`, JSON, error shape above).
- `app.js` keeps its current behaviour. On load it calls `/health`; if the API is up it uses API mode (events saved
  server-side, plan from `/plan`, tracker from SSE), otherwise it stays in offline mode with the in-browser engine.
  Show a small "Live" or "Offline demo" label.
- Add a "Try the demo" button that calls `/api/auth/demo`, so judges never need to sign up.
- The public RSVP page is `apps/web/rsvp.html?t=<token>`, using the same styles.
- Keep `tests/ui.smoke.mjs` passing in offline mode, and add an API-mode smoke test against a test server.

## Security and robustness checklist

- `@fastify/helmet`, `@fastify/cors` (allow only the web origin from env), `@fastify/rate-limit` on auth and RSVP.
- Cookies: `httpOnly`, `sameSite: 'lax'`, `secure` in production. JWT secret from env, 32+ chars, never logged.
- Validate every body, query and param with Zod. Reject unknown fields. Cap list sizes (headcount ≤ 20,000,
  allergy groups ≤ 20, simulate count ≤ 500, response name ≤ 60 chars).
- Parameterised SQL only (the `postgres` tagged template does this). No string-built SQL.
- Structured logs with Fastify's pino logger; redact `authorization`, `cookie`, `password`.
- Graceful shutdown: stop the simulator tick, close the DB pool.

## Environment

`.env.example` (copy to `.env`, never commit `.env`):

```
DATABASE_URL=postgres://eventmode:eventmode@localhost:5432/eventmode
TEST_DATABASE_URL=postgres://eventmode:eventmode@localhost:5432/eventmode_test
JWT_SECRET=change-me-to-32-plus-random-characters
WEB_ORIGIN=http://localhost:5173
PORT=8080
SIM_ENABLED=true
SIM_TICK_MS=5000
```

`docker-compose.yml` runs Postgres 16 with both databases created.

## Commands

```bash
npm install                          # workspaces
docker compose up -d db              # local Postgres
npm run db:migrate -w apps/api       # apply migrations
npm run db:seed -w apps/api          # sample catalogue + demo organiser + demo event
npm run dev -w apps/api              # API with --watch on :8080, also serves apps/web
npm start                            # static web only (offline demo), unchanged
npm test                             # engine + API + web tests
npm run lint
```

Run `npm test` and `npm run lint` before every commit. A milestone is not done until both pass and the demo path in
`README.md` works by hand.

## Milestones (in order; stop and report after each)

0. **Restructure:** workspaces, move engine to `packages/engine` (tests still pass), web to `apps/web`, root
   `npm start` still serves the offline demo. ESLint + Prettier.
1. **API skeleton:** config, db, migrations `001_init.sql`, error plugin, `/health`, seed script, test helpers
   (fresh schema per test file), Docker Compose.
2. **Auth + events + catalog:** signup, login, logout, me, demo login; events CRUD with ownership; exclusions;
   presets; catalog.
3. **Plans + RSVP:** plan versions and staleness, CSV, RSVP links, public RSVP, responses, summary, simulate, apply.
4. **Orders + tracking:** confirm (transaction, idempotency, re-plan check), cancel, deliveries, simulator,
   SSE stream, sim clock and late toggle.
5. **Budget, contributions, accounts summary, surplus pickup.**
6. **Front end wiring:** API mode with offline fallback, demo button, RSVP page, API smoke test.
7. **Deploy:** Dockerfile (multi-stage, non-root user), Render or Railway service, Neon Postgres, run migrations
   and seed on deploy, check the public URL on a phone. Update README with the live link and the demo path.

**Stretch, only if 0–7 are done:** "Describe your event in one sentence" → filled event form, using an LLM behind a
provider-agnostic `ai/` module, model and key from env, off by default, with the form as the fallback. Learn the
turnout buffer per event type from past events.

## Definition of done for any change

- Behaviour covered by tests; `npm test` and `npm run lint` pass.
- No change to engine behaviour unless its tests were updated on purpose and the reason is in the commit message.
- README updated if commands, endpoints or the demo path changed.
- The offline demo still works with the API stopped.

## Style

- Small functions, clear names, early returns. Comments explain *why*, not *what*.
- Prefer the platform: `node:test`, `node:crypto` (`randomBytes`, `randomUUID`), `fetch`.
- User-facing text in plain English, sentence case, rupee amounts as `₹1,23,456` (`toLocaleString('en-IN')`).
- When unsure about a product decision, write the question in `docs/questions.md` and choose the simplest option
  that keeps the demo working.
