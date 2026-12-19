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

No install, no build step, no dependencies to run it.

```bash
npm start          # serves the app at http://localhost:5173
# or: python3 -m http.server 5173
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

## Run the tests

```bash
npm test           # planner engine unit tests (node:test, no dependencies)
npm install        # once, for the UI test only (installs jsdom)
npm run test:ui    # clicks through every view in a simulated browser
```

## How it works

```
index.html, css/styles.css     the page and its styles
js/app.js                      UI: reads the form, keeps state, draws the four views
js/engine/planner.js           planning engine (pure functions, no DOM, no clock)
js/engine/rsvp.js              RSVP simulation and aggregation
js/data/restaurants.js         sample kitchens, packages, prices, capacity, lead times
js/data/presets.js             meal slots, diets, allergens and event templates
scripts/serve.js               zero-dependency static server for `npm start`
tests/                         engine tests and the UI smoke test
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
