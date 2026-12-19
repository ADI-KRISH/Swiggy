CREATE TABLE organisers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organiser_id uuid NOT NULL REFERENCES organisers(id) ON DELETE CASCADE,
  name text NOT NULL,
  type text NOT NULL DEFAULT 'Event',
  event_date date NOT NULL,
  headcount int NOT NULL CHECK (headcount BETWEEN 1 AND 20000),
  turnout_pct int NOT NULL CHECK (turnout_pct BETWEEN 1 AND 100),
  budget int NOT NULL CHECK (budget >= 0),
  slots text[] NOT NULL,
  slot_times jsonb NOT NULL DEFAULT '{}',
  diet jsonb NOT NULL,
  slot_turnout jsonb,
  eco_only boolean NOT NULL DEFAULT false,
  club_fund int NOT NULL DEFAULT 0,
  sponsor_fund int NOT NULL DEFAULT 0,
  rewards_pct int NOT NULL DEFAULT 0,
  excluded_restaurants text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','confirmed','live','done','cancelled')),
  sim_clock timestamptz,
  sim_late boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_organiser_idx ON events(organiser_id);

CREATE TABLE allergy_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  allergen text NOT NULL,
  count int NOT NULL CHECK (count >= 0),
  diet text NOT NULL DEFAULT 'veg'
);
CREATE INDEX allergy_groups_event_idx ON allergy_groups(event_id);

CREATE TABLE restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  area text NOT NULL,
  distance_km numeric(5,2) NOT NULL,
  rating numeric(3,2) NOT NULL,
  on_time_rate numeric(4,3) NOT NULL,
  prep_lead_hours int NOT NULL,
  max_meals_per_slot int NOT NULL,
  eco_packaging boolean NOT NULL,
  cuisines text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE packages (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  slot text NOT NULL,
  diet text NOT NULL,
  name text NOT NULL,
  price int NOT NULL,
  allergens text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX packages_restaurant_idx ON packages(restaurant_id);

CREATE TABLE bulk_discounts (
  restaurant_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  min_qty int NOT NULL,
  pct int NOT NULL,
  PRIMARY KEY (restaurant_id, min_qty)
);

CREATE TABLE rescue_partners (
  id text PRIMARY KEY,
  name text NOT NULL,
  distance_km numeric(5,2) NOT NULL,
  min_meals int NOT NULL
);

CREATE TABLE rsvp_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rsvp_links_event_idx ON rsvp_links(event_id);

CREATE TABLE responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name text NOT NULL,
  diet text NOT NULL,
  allergies text[] NOT NULL DEFAULT '{}',
  attend jsonb NOT NULL DEFAULT '{}',
  simulated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX responses_event_idx ON responses(event_id, created_at, id);

CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version int NOT NULL,
  inputs jsonb NOT NULL,
  result jsonb NOT NULL,
  inputs_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, version)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES plans(id),
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  slot text NOT NULL,
  code text NOT NULL,
  qty int NOT NULL,
  food int NOT NULL,
  discount int NOT NULL,
  rewards int NOT NULL,
  delivery int NOT NULL,
  gst int NOT NULL,
  total int NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','preparing','on_the_way','delivered','late','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_event_idx ON orders(event_id);
CREATE INDEX orders_plan_idx ON orders(plan_id);
CREATE INDEX orders_restaurant_idx ON orders(restaurant_id, slot);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_id text NOT NULL REFERENCES packages(id),
  diet text NOT NULL,
  served_as text,
  allergy_group text,
  qty int NOT NULL,
  unit_price int NOT NULL
);
CREATE INDEX order_items_order_idx ON order_items(order_id);
CREATE INDEX order_items_package_idx ON order_items(package_id);

CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  batch int NOT NULL,
  meals int NOT NULL,
  dispatch_at timestamptz NOT NULL,
  arrive_at timestamptz NOT NULL,
  serve_at timestamptz NOT NULL,
  delay_min int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'confirmed',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deliveries_order_idx ON deliveries(order_id);

CREATE TABLE contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  payer text NOT NULL CHECK (payer IN ('club','sponsor','attendee')),
  payer_name text NOT NULL,
  amount int NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid_simulated')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contributions_event_idx ON contributions(event_id);

CREATE TABLE surplus_pickups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  partner_id text NOT NULL REFERENCES rescue_partners(id),
  meals int NOT NULL,
  kg numeric(8,1) NOT NULL,
  status text NOT NULL DEFAULT 'requested',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX surplus_pickups_event_idx ON surplus_pickups(event_id);
CREATE INDEX surplus_pickups_partner_idx ON surplus_pickups(partner_id);

CREATE TABLE idempotency (
  key text PRIMARY KEY,
  organiser_id uuid NOT NULL REFERENCES organisers(id) ON DELETE CASCADE,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
