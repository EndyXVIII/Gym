-- Scheda: database schema for Supabase (Postgres).
-- Run once: Supabase dashboard > SQL Editor > New query > paste this file > Run.
-- Safe to run again (every statement is idempotent): run it again after every update of this file.
--
-- The app is offline-first: IndexedDB on the phone is the source of truth and this is the
-- permanent copy in the cloud. Every table holds one kind of record, with the same ids and
-- the same keys as the "Esporta JSON" backup:
--   id                 UUID made on the device (seed records: UUID v5 of their key)
--   user_id            the owner (auth.uid()), filled by the database
--   data               the whole record as JSON, exactly as in the backup file (id, deletedAt, updatedAt...)
--   updated_at         when the device changed it: last write wins on this
--   deleted_at         soft delete: nothing is ever removed, a deleted record keeps its row
--   server_updated_at  set by the server; the app pulls the changes after this time
-- The columns after those (day_key, weight_kg, reps...) are READ-ONLY copies of fields of `data`,
-- made by the database so you can read the data in Table Editor. You never write them.
--
-- Security, in three layers:
--   1. Sign-ups are OFF in the dashboard and the app only asks for a code for an existing user
--      (shouldCreateUser: false): there is exactly one user, the one you made.
--   2. Row Level Security on every table: a row is visible and writable only if auth.uid() = user_id.
--   3. A second, RESTRICTIVE policy on every table (and on the photo bucket): the signed-in user's
--      email must be in private.allowed_emails. The list is empty until YOU put your address in it
--      (see the end of this file), so until then nothing can be read or written: fail closed.
--      The address is never in the app, in the repository or in the public site.

-- 0. Who is allowed ----------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table if not exists private.allowed_emails (
  email text primary key,
  constraint allowed_emails_lowercase check (email = lower(email))
);
alter table private.allowed_emails enable row level security;
revoke all on private.allowed_emails from public, anon, authenticated;
-- No policy on purpose: nobody can read or change this list through the API, only you, in the SQL editor.

create or replace function private.scheda_is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join private.allowed_emails a on a.email = lower(u.email)
    where u.id = auth.uid()
  );
$$;
revoke all on function private.scheda_is_allowed() from public, anon;
grant execute on function private.scheda_is_allowed() to authenticated;

-- 1. Last write wins ----------------------------------------------------------
create or replace function public.scheda_last_write_wins()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Last write wins: an older version never overwrites a newer one.
    if new.updated_at < old.updated_at then
      return null;
    end if;
    new.user_id := old.user_id;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

-- settings ------------------------------------------------------------------
create table if not exists public.settings (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
create index if not exists settings_user_cursor on public.settings (user_id, server_updated_at);
alter table public.settings enable row level security;
drop policy if exists "settings: only my rows" on public.settings;
create policy "settings: only my rows" on public.settings
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "settings: only the allowed email" on public.settings;
create policy "settings: only the allowed email" on public.settings
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.settings from anon;
grant select, insert, update, delete on public.settings to authenticated;
drop trigger if exists settings_last_write_wins on public.settings;
create trigger settings_last_write_wins
  before insert or update on public.settings
  for each row execute function public.scheda_last_write_wins();

-- exercises -----------------------------------------------------------------
create table if not exists public.exercises (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.exercises add column if not exists key text generated always as (data->>'key') stored;
alter table public.exercises add column if not exists name text generated always as (data->>'name') stored;
create index if not exists exercises_user_cursor on public.exercises (user_id, server_updated_at);
alter table public.exercises enable row level security;
drop policy if exists "exercises: only my rows" on public.exercises;
create policy "exercises: only my rows" on public.exercises
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "exercises: only the allowed email" on public.exercises;
create policy "exercises: only the allowed email" on public.exercises
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.exercises from anon;
grant select, insert, update, delete on public.exercises to authenticated;
drop trigger if exists exercises_last_write_wins on public.exercises;
create trigger exercises_last_write_wins
  before insert or update on public.exercises
  for each row execute function public.scheda_last_write_wins();

-- days ----------------------------------------------------------------------
create table if not exists public.days (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.days add column if not exists key text generated always as (data->>'key') stored;
alter table public.days add column if not exists title text generated always as (data->>'title') stored;
alter table public.days add column if not exists weekday integer generated always as (case when jsonb_typeof(data->'weekday') = 'number' then (data->>'weekday')::numeric::integer end) stored;
create index if not exists days_user_cursor on public.days (user_id, server_updated_at);
alter table public.days enable row level security;
drop policy if exists "days: only my rows" on public.days;
create policy "days: only my rows" on public.days
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "days: only the allowed email" on public.days;
create policy "days: only the allowed email" on public.days
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.days from anon;
grant select, insert, update, delete on public.days to authenticated;
drop trigger if exists days_last_write_wins on public.days;
create trigger days_last_write_wins
  before insert or update on public.days
  for each row execute function public.scheda_last_write_wins();

-- slots ---------------------------------------------------------------------
create table if not exists public.slots (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.slots add column if not exists day_key text generated always as (data->>'dayKey') stored;
alter table public.slots add column if not exists exercise_key text generated always as (data->>'exerciseKey') stored;
alter table public.slots add column if not exists sets integer generated always as (case when jsonb_typeof(data->'sets') = 'number' then (data->>'sets')::numeric::integer end) stored;
create index if not exists slots_user_cursor on public.slots (user_id, server_updated_at);
alter table public.slots enable row level security;
drop policy if exists "slots: only my rows" on public.slots;
create policy "slots: only my rows" on public.slots
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "slots: only the allowed email" on public.slots;
create policy "slots: only the allowed email" on public.slots
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.slots from anon;
grant select, insert, update, delete on public.slots to authenticated;
drop trigger if exists slots_last_write_wins on public.slots;
create trigger slots_last_write_wins
  before insert or update on public.slots
  for each row execute function public.scheda_last_write_wins();

-- sessions ------------------------------------------------------------------
create table if not exists public.sessions (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.sessions add column if not exists day_key text generated always as (data->>'dayKey') stored;
alter table public.sessions add column if not exists session_date text generated always as (data->>'date') stored;
create index if not exists sessions_user_cursor on public.sessions (user_id, server_updated_at);
alter table public.sessions enable row level security;
drop policy if exists "sessions: only my rows" on public.sessions;
create policy "sessions: only my rows" on public.sessions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "sessions: only the allowed email" on public.sessions;
create policy "sessions: only the allowed email" on public.sessions
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.sessions from anon;
grant select, insert, update, delete on public.sessions to authenticated;
drop trigger if exists sessions_last_write_wins on public.sessions;
create trigger sessions_last_write_wins
  before insert or update on public.sessions
  for each row execute function public.scheda_last_write_wins();

-- set_logs ------------------------------------------------------------------
create table if not exists public.set_logs (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.set_logs add column if not exists session_id text generated always as (data->>'sessionId') stored;
alter table public.set_logs add column if not exists exercise_key text generated always as (data->>'exerciseKey') stored;
alter table public.set_logs add column if not exists weight_kg numeric generated always as (case when jsonb_typeof(data->'weightKg') = 'number' then (data->>'weightKg')::numeric end) stored;
alter table public.set_logs add column if not exists reps integer generated always as (case when jsonb_typeof(data->'reps') = 'number' then (data->>'reps')::numeric::integer end) stored;
alter table public.set_logs add column if not exists is_warmup boolean generated always as (case when jsonb_typeof(data->'isWarmup') = 'boolean' then (data->>'isWarmup')::boolean end) stored;
alter table public.set_logs add column if not exists done_at text generated always as (data->>'doneAt') stored;
create index if not exists set_logs_user_cursor on public.set_logs (user_id, server_updated_at);
alter table public.set_logs enable row level security;
drop policy if exists "set_logs: only my rows" on public.set_logs;
create policy "set_logs: only my rows" on public.set_logs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "set_logs: only the allowed email" on public.set_logs;
create policy "set_logs: only the allowed email" on public.set_logs
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.set_logs from anon;
grant select, insert, update, delete on public.set_logs to authenticated;
drop trigger if exists set_logs_last_write_wins on public.set_logs;
create trigger set_logs_last_write_wins
  before insert or update on public.set_logs
  for each row execute function public.scheda_last_write_wins();

-- media ---------------------------------------------------------------------
create table if not exists public.media (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);
alter table public.media add column if not exists exercise_key text generated always as (data->>'exerciseKey') stored;
create index if not exists media_user_cursor on public.media (user_id, server_updated_at);
alter table public.media enable row level security;
drop policy if exists "media: only my rows" on public.media;
create policy "media: only my rows" on public.media
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "media: only the allowed email" on public.media;
create policy "media: only the allowed email" on public.media
  as restrictive
  for all to authenticated
  using ((select private.scheda_is_allowed()))
  with check ((select private.scheda_is_allowed()));
revoke all on public.media from anon;
grant select, insert, update, delete on public.media to authenticated;
drop trigger if exists media_last_write_wins on public.media;
create trigger media_last_write_wins
  before insert or update on public.media
  for each row execute function public.scheda_last_write_wins();

-- Photos and videos of exercises: private bucket, one folder per user ------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 62914560)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "media: read my files" on storage.objects;
create policy "media: read my files" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "media: add my files" on storage.objects;
create policy "media: add my files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "media: replace my files" on storage.objects;
create policy "media: replace my files" on storage.objects
  for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "media: delete my files" on storage.objects;
create policy "media: delete my files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- The same second lock as the tables: only the allowed email, on the photo bucket too.
drop policy if exists "media: only the allowed email" on storage.objects;
create policy "media: only the allowed email" on storage.objects
  as restrictive
  for all to authenticated
  using (bucket_id <> 'media' or (select private.scheda_is_allowed()))
  with check (bucket_id <> 'media' or (select private.scheda_is_allowed()));

-- 2. Your email: the last step, by hand -------------------------------------------
-- Put YOUR address in the allowed list (the same one you used to create your user in
-- Authentication > Users). Do it here, in the SQL editor, never in the app or in the repository.
-- Replace the text between the quotes, then run just this line:
--
--   insert into private.allowed_emails (email) values (lower('YOUR-EMAIL-HERE')) on conflict do nothing;
--
-- To check that it worked (you should see your address and "true" next to it):
--
--   select email from private.allowed_emails;
--
-- To see that the data is in the database (after you log a set on the phone and the dot is green):
--
--   select day_key, session_date from public.sessions order by session_date desc limit 5;
--   select exercise_key, weight_kg, reps, done_at from public.set_logs order by done_at desc nulls last limit 10;
