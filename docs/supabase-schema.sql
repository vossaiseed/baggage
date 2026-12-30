-- Check In: one table per kind of record (see shared/sync/). Generated from shared/sync/tables.js.
-- Run the whole file in the Supabase SQL Editor. It is safe to run again.
--
-- DEMO SECURITY ONLY. The website's public key cannot touch the tables directly, but it can call
-- app_pull and app_push, and those let anyone who has the website read and change everything
-- (staff PINs included). Use test data. Real pilgrim data needs real logins and per-role rules.

-- the earlier single-cell copy (it held the old demo data)
drop table if exists public.app_state;

create sequence if not exists public.app_version;

-- what was deleted, so other devices can remove it too
create table if not exists public.app_gone (
  tbl text not null,
  id text not null,
  version bigint not null default nextval('public.app_version')
);
create index if not exists app_gone_version on public.app_gone (version);
alter table public.app_gone enable row level security;
revoke all on public.app_gone from anon, authenticated;
revoke all on sequence public.app_version from anon, authenticated;

create or replace function public.app_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.version := nextval('public.app_version');
  new.updated_at := now();
  return new;
end $$;

create or replace function public.app_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.app_gone (tbl, id) values (tg_table_name, old.id);
  return null;
end $$;

-- "Truncate table" in the dashboard: every row of that table is gone
create or replace function public.app_emptied() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.app_gone (tbl, id) values (tg_table_name, '*');
  return null;
end $$;

create table if not exists public.staff_users (
  id text primary key,
  employee_id text generated always as (data->>'employee_id') stored,
  name text generated always as (data->>'name') stored,
  role text generated always as (data->>'role') stored,
  status text generated always as (data->>'status') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists staff_users_version on public.staff_users (version);
alter table public.staff_users enable row level security;
revoke all on public.staff_users from anon, authenticated;
drop trigger if exists app_touch on public.staff_users;
create trigger app_touch before insert or update on public.staff_users for each row execute function public.app_touch();
drop trigger if exists app_forget on public.staff_users;
create trigger app_forget after delete on public.staff_users for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.staff_users;
create trigger app_emptied after truncate on public.staff_users for each statement execute function public.app_emptied();

create table if not exists public.airlines (
  id text primary key,
  code text generated always as (data->>'code') stored,
  name text generated always as (data->>'name') stored,
  btic_codes text generated always as (data->>'btic_codes') stored,
  max_bag_weight_kg text generated always as (data->>'max_bag_weight_kg') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists airlines_version on public.airlines (version);
alter table public.airlines enable row level security;
revoke all on public.airlines from anon, authenticated;
drop trigger if exists app_touch on public.airlines;
create trigger app_touch before insert or update on public.airlines for each row execute function public.app_touch();
drop trigger if exists app_forget on public.airlines;
create trigger app_forget after delete on public.airlines for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.airlines;
create trigger app_emptied after truncate on public.airlines for each statement execute function public.app_emptied();

create table if not exists public.flights (
  id text primary key,
  code text generated always as (data->>'code') stored,
  airline_code text generated always as (data->>'airline_code') stored,
  route text generated always as (data->>'route') stored,
  status text generated always as (data->>'status') stored,
  cut_off_at text generated always as (data->>'cut_off_at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists flights_version on public.flights (version);
alter table public.flights enable row level security;
revoke all on public.flights from anon, authenticated;
drop trigger if exists app_touch on public.flights;
create trigger app_touch before insert or update on public.flights for each row execute function public.app_touch();
drop trigger if exists app_forget on public.flights;
create trigger app_forget after delete on public.flights for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.flights;
create trigger app_emptied after truncate on public.flights for each statement execute function public.app_emptied();

create table if not exists public.travelers (
  id text primary key,
  name text generated always as (data->>'name') stored,
  passport text generated always as (data->>'passport') stored,
  nusuk_id text generated always as (data->>'nusuk_id') stored,
  booking_ref text generated always as (data->>'booking_ref') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  data_verified text generated always as (data->>'data_verified') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists travelers_version on public.travelers (version);
alter table public.travelers enable row level security;
revoke all on public.travelers from anon, authenticated;
drop trigger if exists app_touch on public.travelers;
create trigger app_touch before insert or update on public.travelers for each row execute function public.app_touch();
drop trigger if exists app_forget on public.travelers;
create trigger app_forget after delete on public.travelers for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.travelers;
create trigger app_emptied after truncate on public.travelers for each statement execute function public.app_emptied();

create table if not exists public.residences (
  id text primary key,
  building text generated always as (data->>'building') stored,
  flat_no text generated always as (data->>'flat_no') stored,
  street text generated always as (data->>'street') stored,
  district text generated always as (data->>'district') stored,
  contact_phone text generated always as (data->>'contact_phone') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists residences_version on public.residences (version);
alter table public.residences enable row level security;
revoke all on public.residences from anon, authenticated;
drop trigger if exists app_touch on public.residences;
create trigger app_touch before insert or update on public.residences for each row execute function public.app_touch();
drop trigger if exists app_forget on public.residences;
create trigger app_forget after delete on public.residences for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.residences;
create trigger app_emptied after truncate on public.residences for each statement execute function public.app_emptied();

create table if not exists public.collection_areas (
  id text primary key,
  name text generated always as (data->>'name') stored,
  district text generated always as (data->>'district') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists collection_areas_version on public.collection_areas (version);
alter table public.collection_areas enable row level security;
revoke all on public.collection_areas from anon, authenticated;
drop trigger if exists app_touch on public.collection_areas;
create trigger app_touch before insert or update on public.collection_areas for each row execute function public.app_touch();
drop trigger if exists app_forget on public.collection_areas;
create trigger app_forget after delete on public.collection_areas for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.collection_areas;
create trigger app_emptied after truncate on public.collection_areas for each statement execute function public.app_emptied();

-- the field was removed from the app (address stops); "create table if not exists" never drops a column
alter table public.collection_areas drop column if exists pending_pickups;

create table if not exists public.collection_slots (
  id text primary key,
  collection_area_id text generated always as (data->>'collection_area_id') stored,
  slot_date text generated always as (data->>'date') stored,
  starts text generated always as (data->>'start') stored,
  ends text generated always as (data->>'end') stored,
  booked_count text generated always as (data->>'booked_count') stored,
  capacity_travelers text generated always as (data->>'capacity_travelers') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists collection_slots_version on public.collection_slots (version);
alter table public.collection_slots enable row level security;
revoke all on public.collection_slots from anon, authenticated;
drop trigger if exists app_touch on public.collection_slots;
create trigger app_touch before insert or update on public.collection_slots for each row execute function public.app_touch();
drop trigger if exists app_forget on public.collection_slots;
create trigger app_forget after delete on public.collection_slots for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.collection_slots;
create trigger app_emptied after truncate on public.collection_slots for each statement execute function public.app_emptied();

create table if not exists public.collection_assignments (
  id text primary key,
  traveler_id text generated always as (data->>'traveler_id') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  status text generated always as (data->>'status') stored,
  bags_declared text generated always as (data->>'bags_declared') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists collection_assignments_version on public.collection_assignments (version);
alter table public.collection_assignments enable row level security;
revoke all on public.collection_assignments from anon, authenticated;
drop trigger if exists app_touch on public.collection_assignments;
create trigger app_touch before insert or update on public.collection_assignments for each row execute function public.app_touch();
drop trigger if exists app_forget on public.collection_assignments;
create trigger app_forget after delete on public.collection_assignments for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.collection_assignments;
create trigger app_emptied after truncate on public.collection_assignments for each statement execute function public.app_emptied();

create table if not exists public.bags (
  id text primary key,
  tag_no text generated always as (data->>'tag_no') stored,
  airline_tag_no text generated always as (data->>'airline_tag_no') stored,
  status text generated always as (data->>'status') stored,
  traveler_id text generated always as (data->>'traveler_id') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  weight_kg text generated always as (data->>'weight_kg') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists bags_version on public.bags (version);
alter table public.bags enable row level security;
revoke all on public.bags from anon, authenticated;
drop trigger if exists app_touch on public.bags;
create trigger app_touch before insert or update on public.bags for each row execute function public.app_touch();
drop trigger if exists app_forget on public.bags;
create trigger app_forget after delete on public.bags for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.bags;
create trigger app_emptied after truncate on public.bags for each statement execute function public.app_emptied();

create table if not exists public.bag_tags (
  id text primary key,
  lpn text generated always as (data->>'lpn') stored,
  tag_no text generated always as (data->>'tag_no') stored,
  status text generated always as (data->>'status') stored,
  bag_id text generated always as (data->>'bag_id') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists bag_tags_version on public.bag_tags (version);
alter table public.bag_tags enable row level security;
revoke all on public.bag_tags from anon, authenticated;
drop trigger if exists app_touch on public.bag_tags;
create trigger app_touch before insert or update on public.bag_tags for each row execute function public.app_touch();
drop trigger if exists app_forget on public.bag_tags;
create trigger app_forget after delete on public.bag_tags for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.bag_tags;
create trigger app_emptied after truncate on public.bag_tags for each statement execute function public.app_emptied();

create table if not exists public.tag_import_batches (
  id text primary key,
  airline_code text generated always as (data->>'airline_code') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists tag_import_batches_version on public.tag_import_batches (version);
alter table public.tag_import_batches enable row level security;
revoke all on public.tag_import_batches from anon, authenticated;
drop trigger if exists app_touch on public.tag_import_batches;
create trigger app_touch before insert or update on public.tag_import_batches for each row execute function public.app_touch();
drop trigger if exists app_forget on public.tag_import_batches;
create trigger app_forget after delete on public.tag_import_batches for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.tag_import_batches;
create trigger app_emptied after truncate on public.tag_import_batches for each statement execute function public.app_emptied();

create table if not exists public.scan_events (
  id text primary key,
  step text generated always as (data->>'step') stored,
  result text generated always as (data->>'result') stored,
  raw_value text generated always as (data->>'raw_value') stored,
  method text generated always as (data->>'method') stored,
  bag_id text generated always as (data->>'bag_id') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists scan_events_version on public.scan_events (version);
alter table public.scan_events enable row level security;
revoke all on public.scan_events from anon, authenticated;
drop trigger if exists app_touch on public.scan_events;
create trigger app_touch before insert or update on public.scan_events for each row execute function public.app_touch();
drop trigger if exists app_forget on public.scan_events;
create trigger app_forget after delete on public.scan_events for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.scan_events;
create trigger app_emptied after truncate on public.scan_events for each statement execute function public.app_emptied();

create table if not exists public.drivers (
  id text primary key,
  name text generated always as (data->>'name') stored,
  phone text generated always as (data->>'phone') stored,
  status text generated always as (data->>'status') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists drivers_version on public.drivers (version);
alter table public.drivers enable row level security;
revoke all on public.drivers from anon, authenticated;
drop trigger if exists app_touch on public.drivers;
create trigger app_touch before insert or update on public.drivers for each row execute function public.app_touch();
drop trigger if exists app_forget on public.drivers;
create trigger app_forget after delete on public.drivers for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.drivers;
create trigger app_emptied after truncate on public.drivers for each statement execute function public.app_emptied();

create table if not exists public.trucks (
  id text primary key,
  plate_no text generated always as (data->>'plate_no') stored,
  status text generated always as (data->>'status') stored,
  capacity_bags text generated always as (data->>'capacity_bags') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists trucks_version on public.trucks (version);
alter table public.trucks enable row level security;
revoke all on public.trucks from anon, authenticated;
drop trigger if exists app_touch on public.trucks;
create trigger app_touch before insert or update on public.trucks for each row execute function public.app_touch();
drop trigger if exists app_forget on public.trucks;
create trigger app_forget after delete on public.trucks for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.trucks;
create trigger app_emptied after truncate on public.trucks for each statement execute function public.app_emptied();

create table if not exists public.trips (
  id text primary key,
  type text generated always as (data->>'type') stored,
  status text generated always as (data->>'status') stored,
  truck_id text generated always as (data->>'truck_id') stored,
  driver_id text generated always as (data->>'driver_id') stored,
  area_from text generated always as (data->>'area_from') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists trips_version on public.trips (version);
alter table public.trips enable row level security;
revoke all on public.trips from anon, authenticated;
drop trigger if exists app_touch on public.trips;
create trigger app_touch before insert or update on public.trips for each row execute function public.app_touch();
drop trigger if exists app_forget on public.trips;
create trigger app_forget after delete on public.trips for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.trips;
create trigger app_emptied after truncate on public.trips for each statement execute function public.app_emptied();

create table if not exists public.sgs_vouchers (
  id text primary key,
  voucher_no text generated always as (data->>'voucher_no') stored,
  status text generated always as (data->>'status') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists sgs_vouchers_version on public.sgs_vouchers (version);
alter table public.sgs_vouchers enable row level security;
revoke all on public.sgs_vouchers from anon, authenticated;
drop trigger if exists app_touch on public.sgs_vouchers;
create trigger app_touch before insert or update on public.sgs_vouchers for each row execute function public.app_touch();
drop trigger if exists app_forget on public.sgs_vouchers;
create trigger app_forget after delete on public.sgs_vouchers for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.sgs_vouchers;
create trigger app_emptied after truncate on public.sgs_vouchers for each statement execute function public.app_emptied();

create table if not exists public.reroute_logs (
  id text primary key,
  trip_id text generated always as (data->>'trip_id') stored,
  reason text generated always as (data->>'reason') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists reroute_logs_version on public.reroute_logs (version);
alter table public.reroute_logs enable row level security;
revoke all on public.reroute_logs from anon, authenticated;
drop trigger if exists app_touch on public.reroute_logs;
create trigger app_touch before insert or update on public.reroute_logs for each row execute function public.app_touch();
drop trigger if exists app_forget on public.reroute_logs;
create trigger app_forget after delete on public.reroute_logs for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.reroute_logs;
create trigger app_emptied after truncate on public.reroute_logs for each statement execute function public.app_emptied();

create table if not exists public.exceptions (
  id text primary key,
  type text generated always as (data->>'type') stored,
  severity text generated always as (data->>'severity') stored,
  status text generated always as (data->>'status') stored,
  bag_id text generated always as (data->>'bag_id') stored,
  notes text generated always as (data->>'notes') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists exceptions_version on public.exceptions (version);
alter table public.exceptions enable row level security;
revoke all on public.exceptions from anon, authenticated;
drop trigger if exists app_touch on public.exceptions;
create trigger app_touch before insert or update on public.exceptions for each row execute function public.app_touch();
drop trigger if exists app_forget on public.exceptions;
create trigger app_forget after delete on public.exceptions for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.exceptions;
create trigger app_emptied after truncate on public.exceptions for each statement execute function public.app_emptied();

create table if not exists public.notifications (
  id text primary key,
  title text generated always as (data->>'title') stored,
  body text generated always as (data->>'body') stored,
  unread text generated always as (data->>'unread') stored,
  at text generated always as (data->>'at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists notifications_version on public.notifications (version);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
drop trigger if exists app_touch on public.notifications;
create trigger app_touch before insert or update on public.notifications for each row execute function public.app_touch();
drop trigger if exists app_forget on public.notifications;
create trigger app_forget after delete on public.notifications for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.notifications;
create trigger app_emptied after truncate on public.notifications for each statement execute function public.app_emptied();

create table if not exists public.audit_log (
  id text primary key,
  action text generated always as (data->>'action') stored,
  entity text generated always as (data->>'entity') stored,
  entity_id text generated always as (data->>'entity_id') stored,
  user_id text generated always as (data->>'user_id') stored,
  at text generated always as (data->>'at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists audit_log_version on public.audit_log (version);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
drop trigger if exists app_touch on public.audit_log;
create trigger app_touch before insert or update on public.audit_log for each row execute function public.app_touch();
drop trigger if exists app_forget on public.audit_log;
create trigger app_forget after delete on public.audit_log for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.audit_log;
create trigger app_emptied after truncate on public.audit_log for each statement execute function public.app_emptied();

create table if not exists public.warehouses (
  id text primary key,
  name text generated always as (data->>'name') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists warehouses_version on public.warehouses (version);
alter table public.warehouses enable row level security;
revoke all on public.warehouses from anon, authenticated;
drop trigger if exists app_touch on public.warehouses;
create trigger app_touch before insert or update on public.warehouses for each row execute function public.app_touch();
drop trigger if exists app_forget on public.warehouses;
create trigger app_forget after delete on public.warehouses for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.warehouses;
create trigger app_emptied after truncate on public.warehouses for each statement execute function public.app_emptied();

create table if not exists public.airports (
  id text primary key,
  code text generated always as (data->>'code') stored,
  name text generated always as (data->>'name') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists airports_version on public.airports (version);
alter table public.airports enable row level security;
revoke all on public.airports from anon, authenticated;
drop trigger if exists app_touch on public.airports;
create trigger app_touch before insert or update on public.airports for each row execute function public.app_touch();
drop trigger if exists app_forget on public.airports;
create trigger app_forget after delete on public.airports for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.airports;
create trigger app_emptied after truncate on public.airports for each statement execute function public.app_emptied();

create table if not exists public.integrations (
  id text primary key,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists integrations_version on public.integrations (version);
alter table public.integrations enable row level security;
revoke all on public.integrations from anon, authenticated;
drop trigger if exists app_touch on public.integrations;
create trigger app_touch before insert or update on public.integrations for each row execute function public.app_touch();
drop trigger if exists app_forget on public.integrations;
create trigger app_forget after delete on public.integrations for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.integrations;
create trigger app_emptied after truncate on public.integrations for each statement execute function public.app_emptied();

create table if not exists public.handovers (
  id text primary key,
  flight_id text generated always as (data->>'flight_id') stored,
  status text generated always as (data->>'status') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists handovers_version on public.handovers (version);
alter table public.handovers enable row level security;
revoke all on public.handovers from anon, authenticated;
drop trigger if exists app_touch on public.handovers;
create trigger app_touch before insert or update on public.handovers for each row execute function public.app_touch();
drop trigger if exists app_forget on public.handovers;
create trigger app_forget after delete on public.handovers for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.handovers;
create trigger app_emptied after truncate on public.handovers for each statement execute function public.app_emptied();

create table if not exists public.prohibited_items (
  id text primary key,
  airline_tag_no text generated always as (data->>'airline_tag_no') stored,
  type text generated always as (data->>'type') stored,
  quantity text generated always as (data->>'quantity') stored,
  status text generated always as (data->>'status') stored,
  outcome text generated always as (data->>'outcome') stored,
  bag_id text generated always as (data->>'bag_id') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  found_at text generated always as (data->>'found_at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists prohibited_items_version on public.prohibited_items (version);
alter table public.prohibited_items enable row level security;
revoke all on public.prohibited_items from anon, authenticated;
drop trigger if exists app_touch on public.prohibited_items;
create trigger app_touch before insert or update on public.prohibited_items for each row execute function public.app_touch();
drop trigger if exists app_forget on public.prohibited_items;
create trigger app_forget after delete on public.prohibited_items for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.prohibited_items;
create trigger app_emptied after truncate on public.prohibited_items for each statement execute function public.app_emptied();

create table if not exists public.airline_submissions (
  id text primary key,
  airline_code text generated always as (data->>'airline_code') stored,
  kind text generated always as (data->>'kind') stored,
  status text generated always as (data->>'status') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  submitted_by text generated always as (data->>'submitted_by') stored,
  submitted_at text generated always as (data->>'submitted_at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists airline_submissions_version on public.airline_submissions (version);
alter table public.airline_submissions enable row level security;
revoke all on public.airline_submissions from anon, authenticated;
drop trigger if exists app_touch on public.airline_submissions;
create trigger app_touch before insert or update on public.airline_submissions for each row execute function public.app_touch();
drop trigger if exists app_forget on public.airline_submissions;
create trigger app_forget after delete on public.airline_submissions for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.airline_submissions;
create trigger app_emptied after truncate on public.airline_submissions for each statement execute function public.app_emptied();

create table if not exists public.airline_messages (
  id text primary key,
  airline_code text generated always as (data->>'airline_code') stored,
  flight_id text generated always as (data->>'flight_id') stored,
  sender text generated always as (data->>'from') stored,
  author_name text generated always as (data->>'author_name') stored,
  message text generated always as (data->>'text') stored,
  at text generated always as (data->>'at') stored,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists airline_messages_version on public.airline_messages (version);
alter table public.airline_messages enable row level security;
revoke all on public.airline_messages from anon, authenticated;
drop trigger if exists app_touch on public.airline_messages;
create trigger app_touch before insert or update on public.airline_messages for each row execute function public.app_touch();
drop trigger if exists app_forget on public.airline_messages;
create trigger app_forget after delete on public.airline_messages for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.airline_messages;
create trigger app_emptied after truncate on public.airline_messages for each statement execute function public.app_emptied();

create table if not exists public.app_meta (
  id text primary key,
  data jsonb not null,                                        -- the whole record
  seq bigint not null default nextval('public.app_version'),   -- order of creation
  version bigint not null default 0,                           -- number of the last change
  updated_at timestamptz not null default now()
);
create index if not exists app_meta_version on public.app_meta (version);
alter table public.app_meta enable row level security;
revoke all on public.app_meta from anon, authenticated;
drop trigger if exists app_touch on public.app_meta;
create trigger app_touch before insert or update on public.app_meta for each row execute function public.app_touch();
drop trigger if exists app_forget on public.app_meta;
create trigger app_forget after delete on public.app_meta for each row execute function public.app_forget();
drop trigger if exists app_emptied on public.app_meta;
create trigger app_emptied after truncate on public.app_meta for each statement execute function public.app_emptied();

-- everything that changed or was deleted after version "since"
create or replace function public.app_pull(since bigint default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t text;
  part jsonb;
  found_rows jsonb := '[]'::jsonb;
begin
  -- wait for a save in progress, so no change number is skipped
  perform pg_advisory_xact_lock_shared(7301);
  foreach t in array array['staff_users', 'airlines', 'flights', 'travelers', 'residences', 'collection_areas', 'collection_slots', 'collection_assignments', 'bags', 'bag_tags', 'tag_import_batches', 'scan_events', 'drivers', 'trucks', 'trips', 'sgs_vouchers', 'reroute_logs', 'exceptions', 'notifications', 'audit_log', 'warehouses', 'airports', 'integrations', 'handovers', 'prohibited_items', 'airline_submissions', 'airline_messages', 'app_meta'] loop
    execute format(
      'select coalesce(jsonb_agg(jsonb_build_object(''t'', %L, ''id'', id, ''v'', version, ''s'', seq, ''data'', data)), ''[]''::jsonb) from public.%I where version > $1',
      t, t) into part using since;
    found_rows := found_rows || part;
  end loop;
  return jsonb_build_object(
    'rows', found_rows,
    'gone', (select coalesce(jsonb_agg(jsonb_build_object('t', g.tbl, 'id', g.id, 'v', g.version)), '[]'::jsonb)
             from public.app_gone g where g.version > since)
  );
end $$;

-- save a set of changes: all of them, or none if any was made from an out-of-date copy
-- changes: [{ "t": table, "id": id, "data": record or null to delete, "base": version seen or null if new }]
create or replace function public.app_push(changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb;
  t text;
  current_version bigint;
  new_version bigint;
  stale jsonb := '[]'::jsonb;
  done jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(7301);  -- one save at a time

  for c in select value from jsonb_array_elements(changes) with ordinality order by ordinality loop
    t := c->>'t';
    if not (t = any (array['staff_users', 'airlines', 'flights', 'travelers', 'residences', 'collection_areas', 'collection_slots', 'collection_assignments', 'bags', 'bag_tags', 'tag_import_batches', 'scan_events', 'drivers', 'trucks', 'trips', 'sgs_vouchers', 'reroute_logs', 'exceptions', 'notifications', 'audit_log', 'warehouses', 'airports', 'integrations', 'handovers', 'prohibited_items', 'airline_submissions', 'airline_messages', 'app_meta'])) then
      raise exception 'unknown table %', t;
    end if;
    current_version := null;
    execute format('select version from public.%I where id = $1', t) into current_version using c->>'id';
    if current_version is distinct from (c->>'base')::bigint then
      stale := stale || jsonb_build_object('t', t, 'id', c->>'id');
    end if;
  end loop;
  if jsonb_array_length(stale) > 0 then
    return jsonb_build_object('ok', false, 'stale', stale);
  end if;

  for c in select value from jsonb_array_elements(changes) with ordinality order by ordinality loop
    t := c->>'t';
    new_version := null;
    if c->'data' is null or jsonb_typeof(c->'data') = 'null' then
      execute format('delete from public.%I where id = $1', t) using c->>'id';
    else
      execute format('insert into public.%I (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data returning version', t)
        into new_version using c->>'id', c->'data';
    end if;
    done := done || jsonb_build_object('t', t, 'id', c->>'id', 'v', new_version);
  end loop;
  return jsonb_build_object('ok', true, 'done', done);
end $$;

-- the number of the last change, so the airline portal's server reads everything only when something is new
create or replace function public.app_latest() returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock_shared(7301);
  return (select last_value from public.app_version);
end $$;

revoke all on function public.app_latest() from public, anon, authenticated;
grant execute on function public.app_latest() to service_role;
grant execute on function public.app_pull(bigint) to service_role;
grant execute on function public.app_push(jsonb) to service_role;
revoke all on function public.app_pull(bigint) from public;
revoke all on function public.app_push(jsonb) from public;
grant execute on function public.app_pull(bigint) to anon;
grant execute on function public.app_push(jsonb) to anon;

-- tell the API about the new functions straight away
notify pgrst, 'reload schema';
