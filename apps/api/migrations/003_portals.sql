ALTER TABLE events ADD COLUMN pickup_point text NOT NULL DEFAULT '';
CREATE TABLE guest_tickets (
 response_id uuid PRIMARY KEY REFERENCES responses(id) ON DELETE CASCADE,
 ticket uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 guest_no int NOT NULL
);
CREATE TABLE partner_links (
 event_id uuid REFERENCES events(id) ON DELETE CASCADE,
 restaurant_id text REFERENCES restaurants(id),
 token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 capacity int NOT NULL CHECK (capacity>0),
 PRIMARY KEY(event_id,restaurant_id)
);
ALTER TABLE orders ADD COLUMN kitchen_stage text NOT NULL DEFAULT 'requested';
