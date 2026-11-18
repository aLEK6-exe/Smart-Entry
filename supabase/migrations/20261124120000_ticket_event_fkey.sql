-- The ticket page's event embed (step 2.7's hand test caught this).
--
-- DLV-02's page reads its row through PostgREST with the event embedded
-- (`tickets?select=...,events(...)`), and PostgREST resolves an embed through a foreign key.
-- Schema v0 gave tickets its three composite keys — order (id, event_id), order_item
-- (id, event_id), ticket_type (id, event_id) — and never a direct one to events, so the read
-- answered "Could not find a relationship between 'tickets' and 'events'" and the page showed its
-- read-error sentence for a ticket that existed. Nothing else could catch it: the unit tests feed
-- rows (they do not resolve embeds) and db:test exercises the functions, which read with SQL.
--
-- The missing key is also a missing truth: a ticket whose event_id points at no event is a lie
-- the composite keys ALMOST prevent — they guarantee the order, the line and the type all carry
-- the same event_id — but the event itself was never checked to exist. It always does (orders
-- hold it from creation and nothing moves a ticket between events); this makes the database say
-- so the way it already says it for devices and scans.
--
-- The FK itself: tickets (event_id) -> events (id), on delete restrict — the same refusal the
-- other three keys carry, because an event with tickets is history, not debris. No index:
-- tickets_event_idx on event_id exists since schema v0.

alter table public.tickets
  add constraint tickets_event_id_fkey
  foreign key (event_id) references public.events (id) on delete restrict;
