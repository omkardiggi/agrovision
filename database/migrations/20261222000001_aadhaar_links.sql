-- Demo Aadhaar check (backend/demo_data): which account a checked Aadhaar number belongs to. One number, one account.
-- The full number is never stored: only a keyed hash, to find it again, and the last 4 digits to show the farmer.
create table if not exists auth.aadhaar_links (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  number_hmac   text not null unique,
  last4         text not null check (last4 ~ '^[0-9]{4}$'),
  name          text not null,
  gender        text,
  date_of_birth date,
  district      text,
  state         text,
  verified_at   timestamptz not null default now()
);
revoke all on auth.aadhaar_links from public, anon, authenticated;
