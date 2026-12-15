-- ============================================================
-- Chai Tracker: Supabase PostgreSQL Schema & Row-Level Security
-- Run this entire script in Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. App Settings Table (replaces Firestore: chai_tracker/app_settings)
create table if not exists public.app_settings (
  id text primary key default 'app_settings',
  rate_per_cup numeric not null default 10,
  office_name text not null default 'Office Tea Log',
  vendor_name text not null default 'Tea Vendor (Chai Stall)',
  vendor_phone text not null default '',
  delivery_contacts jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Safely add contact columns if table already exists
alter table public.app_settings add column if not exists vendor_phone text not null default '';
alter table public.app_settings add column if not exists delivery_contacts jsonb not null default '[]'::jsonb;

-- Insert default row if not exists
insert into public.app_settings (id, rate_per_cup, office_name, vendor_name)
values ('app_settings', 10, 'Office Tea Log', 'Tea Vendor (Chai Stall)')
on conflict (id) do nothing;

-- 2. Monthly Chai Records Table (replaces Firestore: chai_records/{month_id})
create table if not exists public.chai_records (
  month_id text primary key, -- e.g. '2026_12'
  days jsonb not null default '{}'::jsonb, -- e.g. {"1": {"morning": 2, "afternoon": 2}}
  updated_at timestamptz not null default now()
);

-- 3. Grant table permissions to anon (view-only) & authenticated (full edit)
grant usage on schema public to anon, authenticated;
grant select on public.app_settings, public.chai_records to anon;
grant select, insert, update, delete on public.app_settings, public.chai_records to authenticated;

-- 4. Enable Row Level Security (RLS)
alter table public.app_settings enable row level security;
alter table public.chai_records enable row level security;

-- 4. RLS Policies: Everyone can VIEW (SELECT)
drop policy if exists "Public can view app_settings" on public.app_settings;
create policy "Public can view app_settings"
  on public.app_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Public can view chai_records" on public.chai_records;
create policy "Public can view chai_records"
  on public.chai_records for select
  to anon, authenticated
  using (true);

-- 5. RLS Policies: ONLY Logged-in (authenticated) users can INSERT / UPDATE / DELETE
drop policy if exists "Authenticated users can insert app_settings" on public.app_settings;
create policy "Authenticated users can insert app_settings"
  on public.app_settings for insert
  to authenticated
  with check (true);

drop policy if exists "Authenticated users can update app_settings" on public.app_settings;
create policy "Authenticated users can update app_settings"
  on public.app_settings for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Authenticated users can insert chai_records" on public.chai_records;
create policy "Authenticated users can insert chai_records"
  on public.chai_records for insert
  to authenticated
  with check (true);

drop policy if exists "Authenticated users can update chai_records" on public.chai_records;
create policy "Authenticated users can update chai_records"
  on public.chai_records for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Authenticated users can delete chai_records" on public.chai_records;
create policy "Authenticated users can delete chai_records"
  on public.chai_records for delete
  to authenticated
  using (true);

-- 6. Enable Real-time updates for both tables (safe to re-run)
do $$
begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.chai_records;
exception when duplicate_object then null;
end $$;
