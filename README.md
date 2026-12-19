# Event Mode

**Plan food for a whole college event in minutes.** A prototype for the Swiggy _Food for Thought 2.0_ student challenge.

> Concept prototype. Restaurants, prices, ratings and people in it are sample data, and nothing is really ordered.

## The problem

Student organisers feed hundreds of people at fests, hackathons, seminars and club events. Today that means phoning
caterers, guessing how many people will turn up and what they eat, chasing allergy needs on WhatsApp, splitting one huge
order across kitchens by hand, and then begging the accounts office to reimburse a pile of bills. Food runs out or gets
thrown away, and the organiser spends the event on the phone with delivery riders.

## The idea

**Event Mode** is a bulk-ordering mode inside the Swiggy app for event organisers. The organiser describes the event once,
attendees answer a three-question food RSVP, and Event Mode builds the whole meal plan:

| Step                  | What Event Mode does                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Describe the event | Headcount, expected turnout, budget, which meals (breakfast to a midnight snack), diet mix, allergies, eco-packaging rule                                 |
| 2. Ask attendees      | A shareable RSVP link (diet, allergies, which meals they'll attend). Answers update turnout per meal, the diet mix and allergy-safe counts                |
| 3. Get the plan       | Picks packages from nearby kitchens, splits the order when one kitchen can't cook it all, keeps allergy-safe meals separate, adds a small spare buffer    |
| 4. Check the money    | Bulk discounts, delivery and GST worked out; who pays (club fund, sponsor, a per-attendee share); cheaper swaps; a summary the accounts office can use    |
| 5. Run the day        | A dispatch schedule so food lands 20 minutes before serving, staggered trips for big orders, a live tracker, backup kitchens for ones that are often late |
| 6. Waste less         | Spare meals are estimated up front and can be sent to a food rescue partner after the event                                                               |

Why Swiggy: it already has the restaurant network, rider fleet and student user base (Swiggy Student Rewards). Event
orders are large, planned days ahead and repeat every semester, which makes them attractive, predictable demand for
partner kitchens during off-peak hours.

## Try it

No install and no build step needed to run it.

```bash
npm start          # serves the app at http://localhost:5173
```

Then pick a preset (college fest, 24-hour hackathon, seminar, club orientation) from **Start from**, change anything in
the form on the left, and move through the tabs: **Meal plan → Responses → Budget → Event day**.

A demo path that shows every feature in about two minutes:

1. Load _College fest day (800)_ and read the plan: 2,000+ meals split over several kitchens, allergy-safe lines marked.
2. Click **Leave out this kitchen** on any order: the plan moves those meals elsewhere instantly.
3. **Responses** tab: **Simulate 50 answers**, fill in the phone form yourself, then **Use these answers in the plan**.
4. **Budget** tab: budget vs plan, who pays, cheaper swaps, the accounts summary.
5. Back on **Meal plan**: **Confirm all orders (simulated)**, then drag the clock on **Event day** and tick
   **Simulate a late kitchen** to see the backup suggestion.

## Run with the backend

The page works on its own (above). With the API running it switches to **Live** mode: events, plans, attendee answers,
orders, the delivery tracker and payments are saved on a server, and the public RSVP page works.

```bash
npm install
docker compose up -d db              # Postgres 16 on :5432 (both databases are created)
#   no Docker daemon? `npm run db:local -w apps/api` starts a real Postgres from an npm package instead
cp .env.example .env                 # then set JWT_SECRET to 32+ random characters
npm run db:migrate -w apps/api
npm run db:seed -w apps/api          # sample kitchens + a demo organiser
npm run dev -w apps/api              # API and web app at http://localhost:8080
```

Open http://localhost:8080 and press **Try the demo** (no sign-up). The badge in the header says **Live** or **Offline demo**.
Add `?offline` to the address to force the offline demo. Attendees answer at `/rsvp.html?t=<token>`; the link is on the
Responses tab.

## Run the tests

```bash
npm install        # once: installs workspaces, jsdom, eslint, prettier
npm test           # engine + API + web (needs Postgres running, see above)
npm run lint       # eslint + prettier check
```

`npm test -w packages/engine` and `npm run test:offline -w apps/web` need no database.

## Docker and release checks

Compose starts PostgreSQL and the web/API container on loopback. Put a unique random JWT_SECRET
(at least 32 characters) in the ignored .env before starting. The app uses local HTTP in Compose.
The image defaults to production mode for HTTPS hosting. Database migration and sample seeding run on startup.

To run a second copy alongside the native server on Windows, use PowerShell from the repository root.

```powershell
$env:COMPOSE_PROJECT_NAME='swiggy-phase4'
$env:APP_HOST_PORT='8081'
$env:DB_HOST_PORT='55484'
$env:SMOKE_URL='http://127.0.0.1:8081'
docker compose up --build --wait
node scripts/check-release.js
```

The release check signs into a new demo account, verifies a populated plan and signs out.
Use `docker compose down` with the same project name to stop this copy and keep its database.
Compose defaults to ports 8080 and 5432 and the postgres:16 image. POSTGRES_IMAGE overrides that image.
When testing this copy set TEST_DATABASE_URL to postgres://eventmode:eventmode@127.0.0.1:55484/eventmode_test.
The test suite resets that database's public schema. Always use a dedicated test database.

## Continuous delivery (disabled by default)

[The release workflow](.github/workflows/release.yml) checks pull requests, pushes to main and manual runs
after it is pushed to GitHub. It runs lint, application tests, an image build and two release checks
with a container replacement in between. Only a successful push to main can trigger deployment.

When ready to publish, configure the following.

1. Provision a dedicated hosted PostgreSQL database. Create a Render Blueprint from [render.yaml](render.yaml)
   and supply DATABASE_URL. Render generates JWT_SECRET. Creating the service can publish the initial release.
2. Keep Render auto-deploys off. Set the GitHub production environment secret RENDER_DEPLOY_HOOK
   to the service's [private deploy hook](https://render.com/docs/deploy-hooks). Set the repository variable
   RENDER_SERVICE_URL to the HTTPS origin of that service.
3. Set the repository variable ENABLE_RENDER_DEPLOY to true. After checks pass on the next main push,
   the workflow requests that exact commit and polls /health until the database is healthy and the reported
   revision matches the commit. Set the variable to false to disable later releases.

Hosted chat stays disabled unless a model and reachable Ollama endpoint are configured.
No local .env file or database is included in the release image.

## API

JSON under `/api`; errors always look like `{ "error": { "code", "message", "details" } }`. Everything is sample data and
labelled so. The full endpoint list, data model and business rules are in [CLAUDE.md](CLAUDE.md); decisions made where the
spec was open are in [docs/questions.md](docs/questions.md).

## How it works

```
packages/engine/src/planner.js   planning engine (pure functions, no DOM, no clock)
packages/engine/src/rsvp.js      RSVP simulation and aggregation
packages/engine/data/            sample kitchens, packages, prices, meal slots, event templates
apps/api/                        Fastify API: auth, events, plans, RSVP, orders, tracking, budget, surplus
apps/api/migrations/             plain SQL, applied in order
apps/web/                        the page (index.html, js/app.js), the public RSVP page, js/api.js client
scripts/serve.js                 zero-dependency static server for `npm start` (the offline demo)
Dockerfile, render.yaml          one-image deploy
```

The engine runs in this order, each step a separate, tested function:

1. **`computeDemand`**: meals per slot = invited × turnout for that slot, plus a 5% buffer. Allergy-safe meals are carved
   out first; the rest is split by diet with the largest-remainder method so the numbers always add up.
2. **`allocate`**: for each demand line, finds eligible packages (right slot and diet, no listed allergen, eco rule,
   kitchen can meet the lead time, not left out by the organiser). Each option gets a score from price fit against
   that slot's share of the budget, rating, on-time rate, distance and eco packaging. Scarce lines (allergy groups,
   lines with few options) are filled first, greedily, within each kitchen's per-slot capacity. Using a kitchen already
   in the slot gets a small bonus, so orders consolidate. If no same-diet meal fits, a compatible diet is used
   (for example a vegan meal for a veg eater), and the plan says so.
3. **`priceOrders`**: groups lines into one order per kitchen per slot, applies the kitchen's bulk discount tier,
   an optional campus rewards discount, delivery per trip (150 meals per trip) and 5% GST.
4. **`buildSchedule`**: works back from serving time: arrive 20 minutes early, stagger trips 10 minutes apart, leave
   after cooking with travel time from distance.
5. **`backups`, `savingsIdeas`, `budgetSummary`, `surplusPlan`**: backup kitchens for often-late ones, cheaper swaps
   with the same rules, the funding split, and spare meals for a food rescue partner.

Everything is plain JavaScript modules in the browser. The engine has no dependencies and could move unchanged into
a Node service behind Swiggy's real restaurant and logistics APIs.

## What a real version would add

- Live menus, prices and kitchen capacity from Swiggy's partner data, and real rider allocation.
- Payment collection from attendees through the app, and GST invoices from each kitchen.
- Organiser verification through the college (club or department), and approval flows for faculty advisors.
- Learning from past events: real turnout and leftovers per event type to tune the buffer.

## Assumptions in the prototype

- All restaurants, prices, ratings, capacities, on-time rates and rescue partners are invented.
- The campus rewards discount is an adjustable assumption, set to 0 by default.
- Delivery fees (₹40 per trip plus ₹12 per km), 150 meals per trip and travel time (3 minutes per km plus 8) are rough estimates.

## Local copilot, delivery map and analytics

Run Ollama locally, download the model with `ollama pull qwen2.5:0.5b` and set
`OLLAMA_MODEL=qwen2.5:0.5b` in the API's environment before startup. Leave it empty to disable chat.
The API connects to Ollama on 127.0.0.1:11434 and requests CPU inference. Compose uses host.docker.internal to reach a local Ollama service. A container has its own loopback
interface, so the default configuration assumes the API runs directly on the host.

- Use **Try the demo** or sign in, then open **Chat**. The model receives a base-plan summary and up to
  three previous questions and answers. Chat is advisory. **Plan** still uses the local parser and
  deterministic planner. Review suggestions before changing an event.
- On **Event day**, move the simulation clock and select a numbered kitchen or specific delivery batch.
  Positions are interpolated on a schematic campus map. The tracker does not collect rider GPS data.
- **Analytics** combines planned meals, scans, extra boxes and supplies. Download the CSV for a per-meal
  breakdown. Unclaimed meals include future servings. A pickup request does not verify a donation.

## Swiggy Food MCP

Open [Swiggy Food](http://localhost:8080/#swiggy) in the API-served app. Sign in as an organiser or choose
**Try the demo**. Use **Explore sample menus** for the local MCP server or **Connect Swiggy** for the official
[Food MCP service](https://mcp.swiggy.com/builders/docs/reference/protocol/).

The backend uses the MCP SDK, dynamic registration and OAuth with PKCE. The default callback is
`http://localhost:8080/api/swiggy/callback`. Set SWIGGY_ORIGIN to the exact externally visible origin
without a trailing slash when the port changes. The callback must be accepted by Swiggy. Authorise only
on Swiggy's own page. Tokens are kept in server memory for the organiser session, expire locally after
one hour and are discarded on disconnect, logout or restart. Disconnect clears local access only.

Select **Load saved addresses**, choose a delivery address, search a restaurant or cuisine, then open a menu.
The only supported tools are get_addresses, search_restaurants and get_restaurant_menu. The sample server
uses the same MCP client with an in-memory transport and the sample kitchens. Confirm the rupee unit price
for live dishes before comparing with planned servings. Prices exclude fees, taxes and discounts. Menu data
does not establish bulk capacity or allergy handling. This comparison never changes a cart, order or plan.
