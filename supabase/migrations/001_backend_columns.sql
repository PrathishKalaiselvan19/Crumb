-- =============================================================================
-- Crumb migration 001 (2026-11-28): backend columns
--
-- Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run.
-- Safe to re-run. Only needed for a database created before this date;
-- a fresh install just runs schema.sql, which already includes it.
--
--   shops.city                       new text column
--   items.price_updated_at           new column + trigger (for "stale" prices)
--   waste_logs.confirmed_by_person   text (a name) -> boolean (true/false)
-- =============================================================================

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



notify pgrst, 'reload schema';

-- You should see one row saying "applied" in the results below.
select
  case when
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'shops' and column_name = 'city')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'items' and column_name = 'price_updated_at')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'waste_logs' and column_name = 'confirmed_by_person' and data_type = 'boolean')
  then 'Crumb migration 001: applied' else 'Crumb migration 001: NOT applied' end as status;
