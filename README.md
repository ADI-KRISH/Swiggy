<div align="center">

# ![Event Mode](docs/event-mode.svg)

<h3>How many lunches should you order for 800 students?</h3>

Plan meals, check your budget and track collections with QR passes.

[**▶ Watch the demo**](docs/submission/Event-Mode.mp4) · [**View the pitch**](docs/submission/Event-Mode.pdf) · [**Run the app**](#run-the-app)

<sub>90-second demo · 5-slide pitch · Swiggy Food for Thought 2.0 student project</sub>

</div>

## From sign-up to pickup

![Students reply, kitchens prepare meals, deliveries reach campus and volunteers scan meal passes.](docs/meal-journey.svg)

### Try a festival lunch

Choose **College fest day (800)**, paste this into **AI Copilot** and click **Plan**.

> Plan lunch for **800 students** at a college tech fest with a budget of **₹150 per person**. Include **70% vegetarian** and **30% non-vegetarian** meals.

<div align="center">

![At 85% turnout, 680 guests plus 34 spare lunches means 714 meals. The sample quote is ₹99,506 out of ₹1,20,000, leaving ₹20,494.](docs/fest-lunch.svg)

_Sample plan for 85% turnout with 5% extra meals._

</div>

> [!NOTE]
> The demo simulates orders, payments, deliveries and food pickups. No money changes hands.

<details>
<summary><strong>Explore the demo one tab at a time</strong></summary>

| What you want to do              | Where to go                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Find out who’s coming            | In **Responses**, click **Simulate 50 answers**, then **Use these answers in the plan**.                                                     |
| Check what you’ll pay            | Open **Budget** to see food costs, discounts, delivery fees and tax.                                                                         |
| See what happens if food is late | Confirm the simulated orders in **Meal plan**. Open **Event day**, type a time or drag the slider, then turn on **Simulate a late kitchen**. |
| Feed unexpected guests           | Enter the number of people on site in **Command centre**. Review how many extra meals you need.                                              |
| Get more water or plates         | Choose packs in **Instamart** and review the cost before confirming.                                                                         |
| Hand out lunch                   | In **Meal passes**, issue a guest pass. Try using it twice for lunch. The second attempt should be blocked.                                  |
| Check the final numbers          | Open **Analytics** to see spending, collections and meals still unclaimed.                                                                   |

An unclaimed meal may still be picked up later. Count the actual leftovers before arranging a pickup. Check allergy requests directly with the kitchen.

</details>

## Run the app

**You’ll need** Node.js 20 or newer and npm. Run these commands in the project folder.

```bash
npm install
npm start
```

[**Open the local demo →**](http://localhost:5173) · No sign-in needed.

<details>
<summary><strong>Save events and share RSVP or kitchen links</strong></summary>

1. Install dependencies with `npm install` if needed.
2. Copy `.env.example` to `.env` and set `JWT_SECRET` to a unique random value of at least 32 characters.
3. Start PostgreSQL and the app.

```bash
docker compose up -d db
npm run db:migrate -w apps/api
npm run db:seed -w apps/api
npm run dev -w apps/api
```

Without Docker, run `npm run db:local -w apps/api` in a separate terminal instead of the first command.

Open [localhost:8080](http://localhost:8080) and select **Try the demo**. Find the attendee link under **Responses**. Use [offline mode](http://localhost:8080/?offline) to switch back to browser-only planning.

</details>

<details>
<summary><strong>Browse Swiggy menus</strong></summary>

With the server running, open [Swiggy Food](http://localhost:8080/#swiggy) and choose **Try the demo** or sign in.

- **Explore sample menus** lets you try the feature without a Swiggy account.
- **Connect Swiggy** lets you choose a saved address, search nearby restaurants and open a menu.

You can compare a dish’s price with your budget. The comparison leaves your plan and cart unchanged. Ask the restaurant whether it can prepare the full quantity.

</details>

---

## For developers

[**How the app fits together**](docs/submission/Architecture.pdf) · [**API and data model**](CLAUDE.md) · [**Design decisions**](docs/questions.md)

<details>
<summary><strong>How the app chooses meals and kitchens</strong></summary>

The [planning engine](packages/engine/src/planner.js) runs in the browser. Each stage is a separate, tested JavaScript function.

| Stage                          | Decision                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Demand** · `computeDemand`   | Estimate turnout for each meal and add 5% spare capacity. Allocate allergy requests first, then split the remaining servings by diet using the largest-remainder method.                                                              |
| **Allocation** · `allocate`    | Filter packages by meal, diet, listed allergens, lead time, packaging and kitchen exclusions. Rank by price, rating, reliability, distance and packaging. Fill scarce options first, respect capacity and flag dietary substitutions. |
| **Pricing** · `priceOrders`    | Group orders by kitchen and meal. Apply bulk discounts, optional campus rewards, delivery fees and 5% GST.                                                                                                                            |
| **Dispatch** · `buildSchedule` | Schedule the last arrival 20 minutes before serving. Stagger earlier trips by 10 minutes and account for cooking and travel time.                                                                                                     |
| **Contingencies**              | Suggest available backup kitchens, cheaper swaps, funding splits and a possible rescue partner for surplus meals.                                                                                                                     |

</details>

<details>
<summary><strong>Project files and tests</strong></summary>

| Component                               | Location                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| Planning and RSVP logic                 | [Engine](packages/engine/src/) · [Sample data](packages/engine/data/)                |
| Organiser, attendee and kitchen views   | [Web app](apps/web/)                                                                 |
| Fastify API and PostgreSQL              | [API](apps/api/) · [Migrations](apps/api/migrations/)                                |
| Local server and deployment             | [Static server](scripts/serve.js) · [Dockerfile](Dockerfile) · [Render](render.yaml) |
| Endpoint reference and design decisions | [**API and data model**](CLAUDE.md) · [**Open questions**](docs/questions.md)        |

The API serves JSON under `/api`. Errors contain an `error` object with `code`, `message` and `details`.

### Tests

> [!WARNING]
> The API tests reset the public schema in `TEST_DATABASE_URL`. Use a dedicated test database.

```bash
npm install        # once: installs workspaces, jsdom, eslint, prettier
npm test           # engine + API + web (needs Postgres running, see above)
npm run lint       # eslint + prettier check
```

`npm test -w packages/engine` and `npm run test:offline -w apps/web` need no database.

</details>

<details>
<summary><strong>How the Swiggy connection works</strong></summary>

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
uses the same MCP client with an in-memory transport and the sample kitchens. The unit price starts as
Swiggy's listed price, which we treat as rupees, and you can edit it. Dishes with options show a starting
price and leave the box empty, because the option changes the price. The comparison is against the plan's
average cost per serving. Swiggy lists at most 10 dishes per category, and the page says when a category was
cut short. Prices exclude fees, taxes and discounts. Menu data does not establish bulk capacity or allergy
handling. This comparison never changes a cart, order or plan.

**What the integration does and does not do**

- It reads addresses, restaurants and menus for the signed-in organiser, and nothing else. Any other tool name
  is rejected by the server.
- It never touches a cart, places an order or takes payment. Event Mode's own orders, payments and deliveries
  are simulated.
- Swiggy data is not stored in the database. Responses are cut down to the fields shown on screen (names,
  areas, ratings, dish names, prices, availability), so phone numbers and other address details are dropped.
- The access token stays in server memory and is never sent to the browser.

**Live sign-in works on a locally run copy only.** Swiggy allows `http://localhost` for development and keeps an
exact-match allowlist of production redirect addresses. The hosted demo's address has not been approved, so
the hosted site shows the sample menus and explains why. Applying for approval does not change the code: once
Swiggy allowlists the callback, set `SWIGGY_ORIGIN` to the hosted origin.

</details>

<details>
<summary><strong>Set up chat and explore the map and reports</strong></summary>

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

</details>

<details>
<summary><strong>Docker and release checks</strong></summary>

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

</details>

<details>
<summary><strong>Automatic releases (off by default)</strong></summary>

By default `render.yaml` uses Render's own auto-deploy: every push to main redeploys the service, whether or not
the tests passed. The gated workflow below is the stricter alternative.

[The release workflow](.github/workflows/release.yml) checks pull requests, pushes to main and manual runs
after it is pushed to GitHub. It runs lint, application tests, an image build and two release checks
with a container replacement in between. Only a successful push to main can trigger deployment.

When ready to publish, configure the following.

1. Provision a dedicated hosted PostgreSQL database. Create a Render Blueprint from [render.yaml](render.yaml)
   and supply DATABASE_URL. Render generates JWT_SECRET. Creating the service can publish the initial release.
2. Turn Render's own auto-deploy off (`autoDeployTrigger: 'off'` in render.yaml), so only tested commits deploy.
   Set the GitHub production environment secret RENDER_DEPLOY_HOOK
   to the service's [private deploy hook](https://render.com/docs/deploy-hooks). Set the repository variable
   RENDER_SERVICE_URL to the HTTPS origin of that service.
3. Set the repository variable ENABLE_RENDER_DEPLOY to true. After checks pass on the next main push,
   the workflow requests that exact commit and polls /health until the database is healthy and the reported
   revision matches the commit. Set the variable to false to disable later releases.

Hosted chat stays disabled unless a model and reachable Ollama endpoint are configured.
No local .env file or database is included in the release image.

</details>

<details>
<summary><strong>Sample data and future plans</strong></summary>

- The planning catalogue uses fictional restaurants, prices, ratings, capacities, on-time rates and rescue partners.
- The campus rewards discount is an adjustable assumption, set to 0 by default.
- Delivery fees (₹40 per trip plus ₹12 per km), 150 meals per trip and travel time (3 minutes per km plus 8) are rough estimates.

### What we’d like to add

- Check current prices, kitchen availability and delivery options before ordering.
- Support attendee payments and kitchen invoices.
- Add college verification and faculty approvals for organisers.
- Use past attendance and leftovers to decide how many extra meals to prepare.

</details>

<p align="center">
  <img src="docs/license-status.svg" alt="No license specified">
</p>
