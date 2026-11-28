-- =============================================================================
-- Crumb database schema (Supabase / Postgres 15+)
--
-- Conventions (see CLAUDE.md):
--   * Money is CAD, stored as integer cents (*_cents). Never floats.
--   * NULL means unknown. A missing price or count is NULL, never 0.
--   * Timestamps are timestamptz (stored in UTC). Display them, and work out
--     day/week boundaries, in the shop's timezone (America/Toronto).
--   * Demo rows have is_sample = true and must be labelled "Sample" in the UI.
--
-- Access: RLS is enabled on every table with NO policies, so the public
-- anon/authenticated keys can read and write nothing. Only the web backend,
-- using the service role key (which bypasses RLS), touches this data.
--
-- Safe to re-run: every statement is idempotent.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- updated_at helper
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- -----------------------------------------------------------------------------
-- shops: one row per café
-- -----------------------------------------------------------------------------
create table if not exists public.shops (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  city        text,
  currency    text not null default 'CAD' check (currency = 'CAD'),
  timezone    text not null default 'America/Toronto' check (timezone = 'America/Toronto'),
  is_sample   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table  public.shops is 'Cafés using Crumb.';
comment on column public.shops.timezone is 'Used for display and weekly report boundaries. Timestamps themselves are stored in UTC.';
comment on column public.shops.is_sample is 'Demo data. Show a "Sample" label wherever it appears.';


-- -----------------------------------------------------------------------------
-- items: the shop's price list
-- -----------------------------------------------------------------------------
create table if not exists public.items (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  category     text,
  price_cents  integer check (price_cents >= 0),
  -- When price_cents last changed. Set automatically by a trigger (below).
  price_updated_at timestamptz,
  currency     text not null default 'CAD' check (currency = 'CAD'),
  is_active    boolean not null default true,
  is_sample    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- Lets waste_logs reference (item id, shop id) so a log can only point at
  -- an item from the same shop.
  unique (id, shop_id)
);

comment on table  public.items is 'Price list: what each item costs the shop, per unit.';
comment on column public.items.price_cents is 'Price per unit in CAD cents. NULL = price not set yet (show "Price not set", never $0.00).';
comment on column public.items.is_active is 'False hides the item from new logs without breaking old ones.';

-- One item name per shop, case-insensitive.
create unique index if not exists items_shop_name_key
  on public.items (shop_id, lower(name));


-- -----------------------------------------------------------------------------
-- waste_logs: one row per item line binned
--
-- A single photo can produce several rows (for example 3 croissants + 2 muffins
-- = 2 rows). Rows from the same photo share photo_path.
-- -----------------------------------------------------------------------------
create table if not exists public.waste_logs (
  id                   uuid primary key default gen_random_uuid(),
  shop_id              uuid not null references public.shops (id) on delete cascade,

  -- Which price-list item this is. NULL if the AI found something that is not
  -- on the price list, or the item was later deleted.
  item_id              uuid,

  -- Name as confirmed by staff, kept even if the item is renamed or deleted.
  item_name            text not null check (length(trim(item_name)) > 0),

  -- How many were binned. NULL = count unknown.
  quantity             integer check (quantity > 0),

  -- Price per unit when this was logged (prices change over time). NULL = unknown.
  unit_price_cents     integer check (unit_price_cents >= 0),

  -- NULL whenever quantity or unit price is unknown, so unknowns never count as $0.
  total_cost_cents     integer generated always as (quantity * unit_price_cents) stored,

  currency             text not null default 'CAD' check (currency = 'CAD'),

  -- AI's confidence in its identification, 0 to 1. NULL if entered by hand.
  ai_confidence        numeric(4, 3) check (ai_confidence between 0 and 1),

  -- Path inside the private "photos" storage bucket, e.g. '<shop_id>/<uuid>.jpg'.
  photo_path           text,

  -- True once a staff member has reviewed and confirmed the AI's draft.
  -- confirmed_at is set at the same moment. (false, NULL) = draft.
  confirmed_by_person  boolean not null default false,
  confirmed_at         timestamptz,

  -- Set when this row is a repeat of an earlier log (for example the same tray
  -- photographed twice). Duplicates should be left out of totals and reports.
  duplicate_of         uuid,

  -- When the food was binned.
  logged_at            timestamptz not null default now(),

  is_sample            boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  unique (id, shop_id),

  -- Item must belong to the same shop. If the item is deleted, clear only item_id.
  constraint waste_logs_item_fkey
    foreign key (item_id, shop_id) references public.items (id, shop_id)
    on delete set null (item_id),

  -- Duplicate must point at another log from the same shop.
  constraint waste_logs_duplicate_of_fkey
    foreign key (duplicate_of, shop_id) references public.waste_logs (id, shop_id)
    on delete set null (duplicate_of),

  constraint waste_logs_not_own_duplicate check (duplicate_of is null or duplicate_of <> id),

  -- Confirmed by a person if and only if confirmed_at is recorded.
  constraint waste_logs_confirmation_complete
    check (confirmed_by_person = (confirmed_at is not null))
);

comment on table  public.waste_logs is 'Food binned. One row per item line. Weekly report = confirmed, non-duplicate rows.';
comment on column public.waste_logs.total_cost_cents is 'quantity * unit_price_cents. NULL if either is unknown: report the total as incomplete, not as $0.';
comment on column public.waste_logs.confirmed_by_person is 'True once a person confirmed the AI draft (confirmed_at is then set). False = draft.';
comment on column public.waste_logs.duplicate_of is 'Earlier log this row repeats. Exclude rows where this is set from totals.';

-- Weekly report: confirmed logs for a shop over a date range.
create index if not exists waste_logs_shop_logged_at_idx
  on public.waste_logs (shop_id, logged_at desc);

create index if not exists waste_logs_item_id_idx
  on public.waste_logs (item_id);

create index if not exists waste_logs_duplicate_of_idx
  on public.waste_logs (duplicate_of)
  where duplicate_of is not null;

create index if not exists waste_logs_photo_path_idx
  on public.waste_logs (photo_path)
  where photo_path is not null;


-- -----------------------------------------------------------------------------
-- Upgrades for databases created from an earlier version of this file.
-- Each step does nothing if it has already been applied.
-- -----------------------------------------------------------------------------
alter table public.shops add column if not exists city text;

alter table public.items add column if not exists price_updated_at timestamptz;
comment on column public.items.price_updated_at is 'When price_cents last changed. Prices older than 90 days are flagged as stale. NULL = no price set.';
update public.items
  set price_updated_at = updated_at
  where price_cents is not null and price_updated_at is null;

-- confirmed_by_person was text (a name); it is now a boolean.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'waste_logs'
      and column_name = 'confirmed_by_person' and data_type = 'text'
  ) then
    alter table public.waste_logs drop constraint if exists waste_logs_confirmation_complete;
    alter table public.waste_logs drop constraint if exists waste_logs_confirmed_by_person_check;
    alter table public.waste_logs
      alter column confirmed_by_person type boolean using (confirmed_by_person is not null);
    alter table public.waste_logs alter column confirmed_by_person set default false;
    alter table public.waste_logs alter column confirmed_by_person set not null;
    alter table public.waste_logs add constraint waste_logs_confirmation_complete
      check (confirmed_by_person = (confirmed_at is not null));
  end if;
end;
$$;


-- -----------------------------------------------------------------------------
-- price_updated_at: stamped whenever price_cents changes, unless the caller
-- sets price_updated_at itself (the seed script does, to create a stale price).
-- -----------------------------------------------------------------------------
create or replace function public.set_price_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.price_cents is not null and new.price_updated_at is null then
      new.price_updated_at = now();
    end if;
  elsif new.price_cents is distinct from old.price_cents
        and new.price_updated_at is not distinct from old.price_updated_at then
    new.price_updated_at = case when new.price_cents is null then null else now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists items_set_price_updated_at on public.items;
create trigger items_set_price_updated_at
  before insert or update on public.items
  for each row execute function public.set_price_updated_at();


-- -----------------------------------------------------------------------------
-- updated_at triggers
-- -----------------------------------------------------------------------------
drop trigger if exists shops_set_updated_at on public.shops;
create trigger shops_set_updated_at
  before update on public.shops
  for each row execute function public.set_updated_at();

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

drop trigger if exists waste_logs_set_updated_at on public.waste_logs;
create trigger waste_logs_set_updated_at
  before update on public.waste_logs
  for each row execute function public.set_updated_at();


-- -----------------------------------------------------------------------------
-- Row Level Security: on for every table, no policies.
-- anon and authenticated roles get no access; the service role bypasses RLS.
-- -----------------------------------------------------------------------------
alter table public.shops      enable row level security;
alter table public.items      enable row level security;
alter table public.waste_logs enable row level security;


-- -----------------------------------------------------------------------------
-- Storage: private "photos" bucket
-- Not public, and storage.objects has no policies for it, so only the service
-- role can upload or read. Serve photos to the app with short-lived signed URLs
-- created by the web backend.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'photos',
  'photos',
  false,
  10485760, -- 10 MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;


-- Make the API (PostgREST) pick up column changes immediately.
notify pgrst, 'reload schema';
