-- AgroVision AI core schema. Runs on PostgreSQL 15+ with PostGIS, after 20261219000000_accounts.sql.
create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public;
set search_path = public, extensions;

-- ------------------------------------------------------------------ users
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (char_length(full_name) <= 120),
  phone text check (phone is null or phone ~ '^\+?[0-9 ()-]{6,20}$'),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'kn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ farms
create table public.farms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  village text, district text, state text,
  notes text check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index farms_owner_idx on public.farms (owner_id);

-- Boundary edits add a row, so satellite results stay linked to the exact polygon they were computed for.
create table public.farm_boundaries (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  geom extensions.geometry(Polygon, 4326) not null check (extensions.st_isvalid(geom)),
  area_m2 double precision not null default 0 check (area_m2 between 100 and 50000000),
  is_current boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index farm_boundaries_one_current on public.farm_boundaries (farm_id) where is_current;
create index farm_boundaries_geom_idx on public.farm_boundaries using gist (geom);

create table public.crop_cycles (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  crop text not null check (char_length(crop) between 1 and 60),
  variety text check (char_length(variety) <= 120),
  planting_date date not null,
  expected_harvest_date date check (expected_harvest_date is null or expected_harvest_date > planting_date),
  growth_stage text check (growth_stage in ('seedling', 'vegetative', 'flowering', 'fruiting', 'maturity')),
  plant_spacing_cm numeric(6, 1) check (plant_spacing_cm > 0),
  row_spacing_cm numeric(6, 1) check (row_spacing_cm > 0),
  status text not null default 'active' check (status in ('active', 'harvested', 'abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crop_cycles_farm_idx on public.crop_cycles (farm_id, status);

-- ------------------------------------------------------------------ satellite
create table public.satellite_observations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  boundary_id uuid not null references public.farm_boundaries (id) on delete cascade,
  provider text not null check (provider in ('cdse', 'earth_search')),
  scene_id text not null,
  acquired_at timestamptz not null,
  scene_cloud_cover real,
  valid_fraction real check (valid_fraction between 0 and 1),
  status text not null check (status in ('ok', 'partly_cloudy', 'cloud_covered', 'no_data')),
  asset_prefix text,
  corners jsonb, -- four [lon, lat] image corners, clockwise from top-left
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (boundary_id, scene_id)
);
create index satellite_observations_farm_idx on public.satellite_observations (farm_id, acquired_at desc);

create table public.vegetation_index_stats (
  observation_id uuid not null references public.satellite_observations (id) on delete cascade,
  index_name text not null check (index_name in ('ndvi', 'ndre', 'ndmi', 'savi', 'evi')),
  mean real not null, median real not null, p10 real not null, p90 real not null, std real not null,
  valid_pixels integer not null check (valid_pixels > 0),
  primary key (observation_id, index_name)
);

-- ------------------------------------------------------------------ sampling
create table public.sampling_locations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  plan_id uuid not null,
  observation_id uuid references public.satellite_observations (id) on delete set null,
  visit_order integer not null check (visit_order > 0),
  kind text not null check (kind in ('priority', 'comparison', 'representative')),
  geom extensions.geometry(Point, 4326) not null,
  reasons jsonb not null default '[]',
  completed_at timestamptz,
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  unique (plan_id, visit_order)
);
create index sampling_locations_farm_idx on public.sampling_locations (farm_id, created_at desc);

-- ------------------------------------------------------------------ scans
create table public.crop_scans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  farm_id uuid references public.farms (id) on delete set null,
  crop_cycle_id uuid references public.crop_cycles (id) on delete set null,
  sampling_location_id uuid references public.sampling_locations (id) on delete set null,
  location extensions.geometry(Point, 4326),
  stated_crop text,
  media_kind text not null default 'image' check (media_kind in ('image', 'video')),
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  error text,
  options jsonb not null default '{}',
  model_versions jsonb not null default '{}',
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index crop_scans_owner_idx on public.crop_scans (owner_id, created_at desc);
create index crop_scans_farm_idx on public.crop_scans (farm_id, captured_at desc);
create index crop_scans_location_idx on public.crop_scans using gist (location);

create table public.scan_images (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.crop_scans (id) on delete cascade,
  position integer not null default 0,
  original_path text not null,
  annotated_path text,
  mask_path text,
  width integer, height integer,
  sha256 text not null,
  frame_time_s real,
  status text not null default 'queued' check (status in ('queued', 'completed', 'rejected', 'failed')),
  report jsonb,
  error text,
  created_at timestamptz not null default now(),
  unique (scan_id, position)
);

create table public.disease_detections (
  id uuid primary key default gen_random_uuid(),
  image_id uuid not null references public.scan_images (id) on delete cascade,
  region_number integer,
  label text not null,
  crop text not null,
  healthy boolean not null default false,
  status text not null check (status in ('agreed', 'resolved', 'single_model', 'uncertain')),
  box real[] check (box is null or array_length(box, 1) = 4),
  detector_confidence real check (detector_confidence between 0 and 1),
  classifier_confidence real check (classifier_confidence between 0 and 1),
  reliability real check (reliability between 0 and 1),
  candidates text[] not null default '{}'
);
create index disease_detections_image_idx on public.disease_detections (image_id);
create index disease_detections_label_idx on public.disease_detections (label);

create table public.segmentation_results (
  image_id uuid primary key references public.scan_images (id) on delete cascade,
  severity_percent real check (severity_percent between 0 and 100),
  lesion_pixels bigint not null,
  plant_pixels bigint not null,
  tissue_method text not null,
  per_disease jsonb not null default '[]'
);

-- ------------------------------------------------------------------ weather and risk
create table public.weather_observations (
  farm_id uuid not null references public.farms (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('historical', 'forecast')),
  provider text not null,
  temp_min real, temp_max real, temp_mean real, humidity_mean real, humid_hours real,
  rainfall_mm real, wind_speed_max real, wind_direction real,
  fetched_at timestamptz not null default now(),
  primary key (farm_id, day)
);

create table public.disease_risk_assessments (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  label text not null,
  horizon_days integer not null check (horizon_days in (3, 7, 14)),
  suitability text not null check (suitability in ('low', 'moderate', 'high', 'unavailable')),
  details jsonb not null,
  assessed_on date not null default current_date,
  unique (farm_id, label, horizon_days, assessed_on)
);

-- ------------------------------------------------------------------ treatments and finance
create table public.treatments (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  crop_cycle_id uuid references public.crop_cycles (id) on delete set null,
  label text,
  description text not null check (char_length(description) between 1 and 500),
  applied_on date not null,
  cost numeric(14, 2) not null default 0 check (cost >= 0),
  created_at timestamptz not null default now()
);
create index treatments_farm_idx on public.treatments (farm_id, applied_on desc);

create table public.farm_expenses (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  crop_cycle_id uuid references public.crop_cycles (id) on delete set null,
  category text not null check (category in ('seed', 'fertilizer', 'labour', 'irrigation', 'treatment', 'other')),
  amount numeric(14, 2) not null check (amount > 0),
  spent_on date not null,
  notes text check (char_length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index farm_expenses_farm_idx on public.farm_expenses (farm_id, spent_on desc);

create table public.yield_records (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  crop_cycle_id uuid references public.crop_cycles (id) on delete set null,
  crop text not null,
  harvested_on date not null,
  quantity_kg numeric(14, 2) not null check (quantity_kg > 0),
  price_per_kg numeric(12, 2) check (price_per_kg >= 0),
  created_at timestamptz not null default now()
);
create index yield_records_farm_idx on public.yield_records (farm_id, harvested_on desc);

create table public.financial_plans (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  crop_cycle_id uuid references public.crop_cycles (id) on delete set null,
  inputs jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index financial_plans_farm_idx on public.financial_plans (farm_id, created_at desc);

-- ------------------------------------------------------------------ notifications and jobs
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  params jsonb not null default '{}',
  link text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, dedupe_key)
);
create index notifications_owner_idx on public.notifications (owner_id, created_at desc);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('scan', 'satellite_sync')),
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  attempts integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index jobs_queue_idx on public.jobs (created_at) where status in ('queued', 'running');
create index jobs_owner_idx on public.jobs (owner_id, created_at desc);

-- ------------------------------------------------------------------ shared reference data (read-only for users)
create table public.disease_knowledge (
  id text primary key,
  crop text not null,
  disease_name text not null,
  scientific_name text,
  pathogen_type text,
  content jsonb not null,
  sources jsonb not null check (jsonb_array_length(sources) > 0),
  region text not null,
  reviewed_on date not null
);

create table public.market_prices (
  id bigint generated always as identity primary key,
  commodity text not null, variety text not null default '', state text not null, district text not null, market text not null,
  arrival_date date not null,
  min_price numeric(12, 2), max_price numeric(12, 2), modal_price numeric(12, 2) not null,
  unit text not null default 'INR/quintal',
  source text not null,
  fetched_at timestamptz not null default now(),
  unique (commodity, variety, state, district, market, arrival_date)
);
create index market_prices_lookup_idx on public.market_prices (commodity, state, arrival_date desc);

create table public.model_versions (
  id bigint generated always as identity primary key,
  task text not null, version text not null, architecture text not null,
  metadata jsonb not null, evaluation jsonb,
  first_seen_at timestamptz not null default now(),
  unique (task, version)
);
