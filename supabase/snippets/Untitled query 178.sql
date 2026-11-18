select tt.name,
       e.timezone,
       tt.sale_starts_at,
       tt.sale_ends_at,
       tt.sale_starts_at at time zone 'UTC'        as starts_utc,
       tt.sale_starts_at at time zone e.timezone   as starts_event_clock,
       tt.sale_ends_at   at time zone 'UTC'        as ends_utc,
       tt.sale_ends_at   at time zone e.timezone   as ends_event_clock
from public.ticket_types tt
join public.events e on e.id = tt.event_id
where tt.name = 'General';