# Open questions and the choices made

Each item is a product decision the spec left open. The simplest option that keeps the demo working was chosen.

1. **Demo login: one shared demo organiser or one per visitor?** Each call to `POST /api/auth/demo` makes a fresh
   throwaway organiser with a ready fest event and plan, so judges cannot change each other's data. Demo accounts older
   than 24 hours are deleted on the next demo login. A permanent `demo@demo.eventmode.test` organiser is created by
   `npm run db:seed` for local use, but it has no password.
2. **What does "cancelled" mean for an event?** Cancelling orders sets the orders to `cancelled` and moves the event back
   to `planned`, so the organiser can change the plan and confirm again. The event status `cancelled` is not used yet.
3. **Does the simulated clock tick by itself?** No. An event without a pinned clock follows real time. Setting a clock with
   `POST /sim/clock` pins it (send `{ "at": null }` to unpin). The scheduler tick re-applies the current clock, which keeps
   state right after a server restart, and moves unpinned events as real time passes.
4. **Can meals with no kitchen be confirmed?** No. Confirm returns `CONFLICT` and the page disables the button with an
   explanation. Offline mode (no server) still allows it, as before.
5. **RSVP answers after orders are confirmed.** The public form says answers are closed (`open: false`) and the endpoint
   answers `CONFLICT`.
6. **Password hashing library.** `bcryptjs` (pure JavaScript) instead of native `bcrypt`, so the Docker image needs no
   build tools. Same algorithm and cost.
7. **Local Postgres without Docker.** `npm run db:local -w apps/api` starts a real PostgreSQL from the `embedded-postgres`
   dev dependency, for machines where the Docker daemon is not running. Production uses Neon.
8. **Validation.** Zod schemas validate every body, query and param inside Fastify's validator hook. They are not converted
   to JSON Schema, so there is no generated OpenAPI document.
9. **Time zone.** The server sets `TZ=Asia/Kolkata` at start, because the engine reads event dates and serving times as
   wall-clock time. Stored delivery times are exact timestamps (+05:30, no daylight saving).

## Do demo accounts share kitchen capacity?

Real organisers share each kitchen's daily capacity, so two events on one date cannot both book the same meals.
Throwaway demo accounts only share it with themselves. Every demo login gets the same sample date, so without this
one judge confirming orders would leave every later judge with meals no kitchen can take. Chosen as the simplest rule
that keeps the public demo working (see `committedMeals` in `apps/api/src/modules/plans/repo.js`).
