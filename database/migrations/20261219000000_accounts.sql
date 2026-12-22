-- Accounts (email and password) and the database role that row-level security applies to.
-- The API runs these files itself, in name order, when it starts. Runs on PostgreSQL 15+ with PostGIS.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
-- The API switches to this role for every request, so a farmer's queries only ever see their own rows.
grant authenticated to current_user;
-- PostGIS lives here (see the next file); farmers' queries use its functions and types.
create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated;

create schema if not exists auth;
revoke all on schema auth from public;
grant usage on schema auth to authenticated;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  password_hash text not null,
  -- raised when the password changes: sessions signed in before that stop working
  token_version integer not null default 0,
  raw_user_meta_data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_email_key on auth.users (email);
revoke all on auth.users from public, anon, authenticated;

-- The signed-in farmer, as set by the API for the current transaction.
create function auth.uid() returns uuid language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant execute on function auth.uid() to authenticated;
