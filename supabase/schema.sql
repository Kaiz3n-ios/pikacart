-- Full schema snapshot (mirrors supabase/migrations/20261128000001_init_pikacart.sql).
-- Can be run directly in Supabase SQL Editor or applied automatically via supabase/migrations/.

create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.users (
  id text primary key,
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'customer',
  created_at timestamptz not null default now()
);

create index if not exists idx_users_email
  on public.users (email);

create table if not exists public.user_saved_plans (
  id text primary key,
  user_id text not null references public.users(id) on delete cascade,
  name text not null,
  config_json jsonb not null default '{}'::jsonb,
  meals_json jsonb not null default '[]'::jsonb,
  savings_summary text not null default '',
  cart_json jsonb not null default '[]'::jsonb,
  manual_qty_ids_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_saved_plans_user_created
  on public.user_saved_plans (user_id, created_at desc);

create table if not exists public.user_pantry (
  user_id text primary key references public.users(id) on delete cascade,
  catalog_ids_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.analytics_events (
  id text primary key,
  event_type text not null,
  session_id text not null default '',
  user_id text not null default '',
  payload_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_analytics_events_type_created
  on public.analytics_events (event_type, created_at desc);

create table if not exists public.referral_clicks (
  id text primary key,
  referral_code text not null unique,
  basket_total_kes integer not null,
  items_count integer not null,
  delivery_zone text not null,
  order_confirmed boolean not null default false,
  order_id text,
  commission_kes integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_referral_clicks_created
  on public.referral_clicks (created_at desc);

create table if not exists public.catalog_overrides (
  catalog_id bigint primary key,
  live_price integer not null,
  in_stock boolean not null default true,
  synced_at timestamptz not null default now()
);

-- Lock down direct anon access; server routes authenticate via SUPABASE_SERVICE_ROLE_KEY
alter table public.app_settings enable row level security;
alter table public.users enable row level security;
alter table public.user_saved_plans enable row level security;
alter table public.user_pantry enable row level security;
alter table public.analytics_events enable row level security;
alter table public.referral_clicks enable row level security;
alter table public.catalog_overrides enable row level security;

-- Default application settings (non-destructive if already customized)
insert into public.app_settings (key, value)
values
  ('catalog_source', 'local_catalog'),
  ('currency', 'KES'),
  ('default_delivery_zone', 'westlands'),
  ('referral_commission_rate', '0.06')
on conflict (key) do nothing;
