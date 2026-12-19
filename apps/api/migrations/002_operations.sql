CREATE TABLE event_operations (
 event_id uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
 data jsonb NOT NULL
);
