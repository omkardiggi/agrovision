-- Triggers, grants and row-level security. Every farmer sees only their own rows.
set search_path = public, extensions;

create function private.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger profiles_touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger farms_touch before update on public.farms for each row execute function private.touch_updated_at();
create trigger crop_cycles_touch before update on public.crop_cycles for each row execute function private.touch_updated_at();

-- The area always comes from the geometry on the WGS84 ellipsoid, never from the client.
create function private.set_boundary_area() returns trigger language plpgsql set search_path = '' as $$
begin
  new.area_m2 := extensions.st_area(new.geom::extensions.geography);
  return new;
end $$;
create trigger farm_boundaries_area before insert or update of geom, area_m2 on public.farm_boundaries for each row execute function private.set_boundary_area();

create function private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, preferred_language)
  values (new.id, left(new.raw_user_meta_data ->> 'full_name', 120),
          case when new.raw_user_meta_data ->> 'language' in ('en', 'hi', 'kn') then new.raw_user_meta_data ->> 'language' else 'en' end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

create function private.owns_farm(fid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.farms f where f.id = fid and f.owner_id = auth.uid())
$$;
create function private.owns_scan(sid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crop_scans s where s.id = sid and s.owner_id = auth.uid())
$$;
create function private.owns_image(iid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.scan_images i join public.crop_scans s on s.id = i.scan_id where i.id = iid and s.owner_id = auth.uid())
$$;
create function private.owns_observation(oid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.satellite_observations o join public.farms f on f.id = o.farm_id where o.id = oid and f.owner_id = auth.uid())
$$;
revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.owns_farm(uuid), private.owns_scan(uuid), private.owns_image(uuid), private.owns_observation(uuid) to authenticated;

-- A linked crop cycle or sampling point must belong to the same farm as the row that refers to it.
create function private.check_farm_links() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.crop_cycle_id is not null and not exists (select 1 from public.crop_cycles c where c.id = new.crop_cycle_id and c.farm_id = new.farm_id) then
    raise exception 'crop cycle does not belong to this farm' using errcode = '23514';
  end if;
  if tg_table_name = 'crop_scans' then
    if new.sampling_location_id is not null and not exists (select 1 from public.sampling_locations l where l.id = new.sampling_location_id and l.farm_id = new.farm_id) then
      raise exception 'sampling location does not belong to this farm' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['crop_scans', 'treatments', 'farm_expenses', 'yield_records', 'financial_plans'] loop
    execute format('create trigger %1$s_links before insert or update on public.%1$s for each row execute function private.check_farm_links()', t);
  end loop;
end $$;

-- The limit also holds for clients which write to the queue without going through the API.
create function private.limit_jobs() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.jobs j where j.owner_id = new.owner_id and j.status in ('queued', 'running')) >= 20 then
    raise exception 'too many tasks are waiting' using errcode = '53400';
  end if;
  return new;
end $$;
create trigger jobs_limit before insert on public.jobs for each row execute function private.limit_jobs();

-- Accounts created before this migration need a profile too.
insert into public.profiles (id) select id from auth.users on conflict do nothing;

-- ------------------------------------------------------------------ row-level security
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'spatial_ref_sys' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;

  -- rows reached through a farm
  foreach t in array array['farm_boundaries', 'crop_cycles', 'sampling_locations', 'weather_observations', 'disease_risk_assessments',
                           'treatments', 'farm_expenses', 'yield_records', 'financial_plans'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "owner access" on public.%I for all to authenticated using (private.owns_farm(farm_id)) with check (private.owns_farm(farm_id))', t);
  end loop;

  -- rows owned directly
  execute 'grant select, insert, update, delete on public.farms to authenticated';
  execute 'create policy "owner access" on public.farms for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))';
  execute 'grant select, update on public.profiles to authenticated';
  execute 'create policy "own profile" on public.profiles for all to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()))';
  execute 'grant select, insert, delete on public.crop_scans to authenticated';
  execute 'create policy "owner access" on public.crop_scans for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and (farm_id is null or private.owns_farm(farm_id)))';
  execute 'grant select, insert on public.jobs to authenticated';
  execute 'create policy "owner access" on public.jobs for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and status = ''queued'')';
  execute 'grant select, delete on public.notifications to authenticated';
  execute 'grant update (read_at) on public.notifications to authenticated';
  execute 'create policy "owner access" on public.notifications for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))';

  -- inference results: written only by the backend worker, readable by their owner
  execute 'grant select, insert on public.scan_images to authenticated';
  -- The API signs links to the stored paths. A row may therefore only point into the folder of its own scan.
  execute 'create policy "owner access" on public.scan_images for all to authenticated using (private.owns_scan(scan_id)) with check (
             private.owns_scan(scan_id) and starts_with(original_path, ''scans/'' || (select auth.uid()) || ''/'' || scan_id || ''/'') and original_path !~ ''\.\.'' and annotated_path is null and mask_path is null and report is null)';
  execute 'grant select on public.disease_detections, public.segmentation_results to authenticated';
  execute 'create policy "owner read" on public.disease_detections for select to authenticated using (private.owns_image(image_id))';
  execute 'create policy "owner read" on public.segmentation_results for select to authenticated using (private.owns_image(image_id))';
  execute 'grant select on public.satellite_observations, public.vegetation_index_stats to authenticated';
  execute 'create policy "owner read" on public.satellite_observations for select to authenticated using (private.owns_farm(farm_id))';
  execute 'create policy "owner read" on public.vegetation_index_stats for select to authenticated using (private.owns_observation(observation_id))';

  -- shared reference data
  foreach t in array array['disease_knowledge', 'market_prices', 'model_versions'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "signed-in read" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;
