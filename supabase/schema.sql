-- Daily Ground orders (Supabase / Postgres)
-- Run once in Supabase > SQL Editor > New query. Safe to run again.
--
-- Who can do what:
--   Website visitors : nothing directly. Orders are saved by the site's server (api/checkout.js) with the secret key.
--   Staff            : sign in on /orders.html. The server checks they are listed in public.admins before showing
--                      or changing any order.

create extension if not exists pgcrypto;

create sequence if not exists public.order_no_seq start 1001;

create table if not exists public.orders (
  id                  uuid primary key default gen_random_uuid(),
  order_no            integer not null unique default nextval('public.order_no_seq'),   -- shown as DG-1001
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  status              text not null default 'unpaid'
                      check (status in ('unpaid', 'new', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')),
  name                text not null check (char_length(name) between 1 and 120),
  phone               text not null check (char_length(phone) between 6 and 40),
  email               text not null check (char_length(email) between 3 and 200),
  address             text not null check (char_length(address) between 3 and 300),
  unit                text check (unit is null or char_length(unit) <= 40),
  postal              text not null check (postal ~ '^[0-9]{6}$'),
  delivery_date       date not null,
  notes               text check (notes is null or char_length(notes) <= 1000),
  items               jsonb not null,                          -- [{ id, name, price (cents), qty }]
  subtotal            integer not null check (subtotal >= 0),  -- cents
  discount            integer not null default 0,              -- cents, from a Stripe promo code
  total               integer not null check (total >= 0),     -- cents actually paid
  stripe_session      text unique,
  payment_intent      text,
  paid_at             timestamptz,
  preparing_at        timestamptz,
  out_for_delivery_at timestamptz,
  delivered_at        timestamptz,
  staff_notes         text check (staff_notes is null or char_length(staff_notes) <= 2000),
  emails              jsonb not null default '[]'::jsonb       -- which emails went out, and whether they were accepted
);
create index if not exists orders_status_idx   on public.orders (status);
create index if not exists orders_delivery_idx on public.orders (delivery_date);

-- the staff accounts allowed to see and move orders
create table if not exists public.admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- row-level security with no rules: nobody can reach these tables through the public API.
-- Only the site's server (secret key) reads and writes them.
alter table public.orders enable row level security;
alter table public.admins enable row level security;
revoke all on public.orders from anon, authenticated;
revoke all on public.admins from anon, authenticated;
revoke all on sequence public.order_no_seq from anon, authenticated;

create or replace function public.orders_touch()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders
  for each row execute function public.orders_touch();

-- a flood guard: at most 60 new orders an hour
create or replace function public.orders_flood_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.orders o where o.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Too many orders just now. Please try again later.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_flood_guard on public.orders;
create trigger orders_flood_guard before insert on public.orders
  for each row execute function public.orders_flood_guard();
