-- Coordinates of mandi towns and districts, looked up once in the Open-Meteo place search and kept,
-- so the "best mandi" page does not ask again. Public place names only, no personal data.
create table if not exists private.place_coords (
  query       text primary key,
  found       boolean not null,
  lat         double precision,
  lon         double precision,
  in_district boolean not null default false,  -- the place found lies in the district the mandi reports
  checked_at  timestamptz not null default now()
);
