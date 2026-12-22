-- Cassey 005: backup and restore. Run after 004-hardening.sql.
--
-- The app cannot read actor_protected or actor_identity, sees actor_dnc only with read_dnc_reason, and its
-- writes pass the guard triggers. So backup and restore go through two functions that run as their owner:
--   * backup_export(): every table needed to rebuild Cassey, as one JSON object. Needs 'backup'.
--     Encrypted bank and ID columns leave as hex text, still encrypted. Audited 'backup.export' (counts only).
--   * backup_import(p): puts those tables back into an empty Cassey, in dependency order. Needs 'backup'.
--     Audited 'backup.restore' (counts only).
-- settings travel in the backup for the record only; a restore leaves them alone.
-- Not in a backup: profiles, roles and role_permissions. After a restore people sign in again, the admin
-- approves them on the Team screen, and the roles stay as 002 seeded them.
-- The data key travels separately: the app calls backup_key() / restore_key() (002) and keeps it inside the
-- encrypted backup file.
--
-- audit(): its reserved list already covers 'backup.%' (004), so 'backup.export', 'backup.restore',
-- 'backup.restore_files' and 'backup.run' cannot be forged from the app. audit() is unchanged here.
-- settings.last_backup_at may not be more than 5 minutes in the future (settings_no_future).

-- ------------------------------------------------------------------------------- export
create or replace function public.backup_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  counts jsonb;
begin
  if not public.has_perm('backup') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  result := jsonb_build_object(
    'actors',          (select coalesce(jsonb_agg(to_jsonb(t) - 'dnc_flag' order by t.id), '[]'::jsonb) from public.actors t),
    'actor_guardians', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.actor_guardians t),
    'actor_identity',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.actor_id), '[]'::jsonb) from public.actor_identity t),
    -- encrypted columns as hex text: they stay encrypted inside the backup
    'actor_protected', (select coalesce(jsonb_agg(jsonb_build_object(
                          'actor_id', t.actor_id,
                          'nic_enc', encode(t.nic_enc, 'hex'),
                          'bank_account_enc', encode(t.bank_account_enc, 'hex'),
                          'bank_account_last4', t.bank_account_last4,
                          'account_name', t.account_name, 'bank', t.bank, 'branch', t.branch,
                          'created_at', t.created_at, 'updated_at', t.updated_at) order by t.actor_id), '[]'::jsonb)
                        from public.actor_protected t),
    'actor_dnc',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.actor_id), '[]'::jsonb) from public.actor_dnc t),
    'actor_notes',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.actor_notes t),
    'productions',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.productions t),
    'grades',          (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.grades t),
    'castings',        (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.castings t),
    'locations',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.locations t),
    'team_contacts',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.team_contacts t),
    'audit_log',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.audit_log t),
    'settings',        (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'last_backup_at', t.last_backup_at,
                          'last_backup_by', t.last_backup_by) order by t.id), '[]'::jsonb) from public.settings t)
  );

  select jsonb_object_agg(e.k, jsonb_array_length(e.v)) into counts from jsonb_each(result) as e(k, v);
  perform public._audit_write('backup.export', 'backup', 'all', counts);
  return result;
end $$;

-- ------------------------------------------------------------------------------- import
-- Runs as the owner, so the standing guard (004: it checks only 'authenticated' callers) lets imported
-- Do not cast and Needs review rows in. audit_log stays add-only: old entries are added again with new ids
-- (their original time, person, action and detail kept, plus restored = true and orig_id), after any entries
-- the new Cassey already has. A payload with no actors is refused, so this cannot be used to add history alone.
-- actor_dnc.decided_by is the only imported column that references profiles: it is kept when that person
-- already has a profile here, and set to null otherwise. Everything else that names a person is text
-- (actor_notes.author, grades.reviewer) or has no foreign key (audit_log.actor_user).
create or replace function public.backup_import(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  counts jsonb := '{}'::jsonb;
  n int;
  k text;
  probe bytea;
begin
  if not public.has_perm('backup') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'actors') is distinct from 'array' then
    raise exception 'That is not a Cassey backup.' using errcode = '22023';
  end if;
  if exists (select 1 from public.actors) or exists (select 1 from public.actor_protected)
     or exists (select 1 from public.productions) or exists (select 1 from public.locations)
     or exists (select 1 from public.team_contacts) then
    raise exception 'Restore only works on an empty Cassey.' using errcode = '55000';
  end if;
  -- without actors this would only add audit history to an empty Cassey
  if jsonb_array_length(p->'actors') = 0 then
    raise exception 'This backup has no actors in it.' using errcode = '55000';
  end if;

  -- parents first
  insert into public.productions (id, title, type, status, notes, created_at, updated_at)
  select x.id, x.title, x.type, x.status, x.notes, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.productions, coalesce(p->'productions', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('productions', n);

  insert into public.locations (id, name, address, map_link, created_at, updated_at)
  select x.id, x.name, x.address, x.map_link, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.locations, coalesce(p->'locations', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('locations', n);

  insert into public.team_contacts (id, name, role_title, phone, email, created_at, updated_at)
  select x.id, x.name, x.role_title, x.phone, x.email, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.team_contacts, coalesce(p->'team_contacts', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('team_contacts', n);

  insert into public.actors (id, full_name, screen_name, dob, phones, email, socials, tag_ok, instagram, plays,
    height_cm, build, hair, eyes, skin_tone, tattoos, piercings, languages, skills, playing_age_min, playing_age_max,
    area, experience, past_work_links, headshot_path, headshot_link, media_links, standing, dietary, meal_pref,
    source, import_ref, created_at, updated_at)
  select x.id, x.full_name, x.screen_name, x.dob, coalesce(x.phones, '{}'), x.email, x.socials, x.tag_ok, x.instagram,
    coalesce(x.plays, '{}'), x.height_cm, x.build, x.hair, x.eyes, x.skin_tone, x.tattoos, x.piercings,
    coalesce(x.languages, '{}'), coalesce(x.skills, '{}'), x.playing_age_min, x.playing_age_max, x.area, x.experience,
    coalesce(x.past_work_links, '{}'), x.headshot_path, x.headshot_link, coalesce(x.media_links, '[]'::jsonb),
    coalesce(x.standing, 'active'), x.dietary, x.meal_pref, x.source, x.import_ref,
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actors, coalesce(p->'actors', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actors', n);

  -- children of actors
  insert into public.actor_guardians (id, actor_id, name, relationship, phone, email, created_at, updated_at)
  select x.id, x.actor_id, x.name, x.relationship, x.phone, x.email, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actor_guardians, coalesce(p->'actor_guardians', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_guardians', n);

  insert into public.actor_identity (actor_id, gender_identity, created_at, updated_at)
  select x.actor_id, x.gender_identity, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actor_identity, coalesce(p->'actor_identity', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_identity', n);

  insert into public.actor_protected (actor_id, nic_enc, bank_account_enc, bank_account_last4, account_name, bank, branch,
    created_at, updated_at)
  select x.actor_id, decode(x.nic_enc, 'hex'), decode(x.bank_account_enc, 'hex'), x.bank_account_last4,
    x.account_name, x.bank, x.branch, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_to_recordset(coalesce(p->'actor_protected', '[]'::jsonb))
    as x(actor_id uuid, nic_enc text, bank_account_enc text, bank_account_last4 text, account_name text, bank text,
         branch text, created_at timestamptz, updated_at timestamptz);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_protected', n);

  insert into public.actor_dnc (actor_id, reason, decided_by, decided_at, created_at, updated_at)
  select x.actor_id, x.reason,
    case when exists (select 1 from public.profiles pr where pr.id = x.decided_by) then x.decided_by end,
    coalesce(x.decided_at, now()), coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actor_dnc, coalesce(p->'actor_dnc', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_dnc', n);

  insert into public.actor_notes (id, actor_id, body, author, label, created_at, updated_at)
  select x.id, x.actor_id, coalesce(x.body, ''), x.author, x.label, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actor_notes, coalesce(p->'actor_notes', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_notes', n);

  insert into public.grades (id, actor_id, production_id, reviewer, acting, presence, naturalness, "range", comment,
    created_at, updated_at)
  select x.id, x.actor_id, x.production_id, x.reviewer, x.acting, x.presence, x.naturalness, x."range", x.comment,
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.grades, coalesce(p->'grades', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('grades', n);

  insert into public.castings (id, actor_id, production_id, role_name, tier, stage, created_at, updated_at)
  select x.id, x.actor_id, x.production_id, x.role_name, x.tier, x.stage, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.castings, coalesce(p->'castings', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('castings', n);

  -- history: added again, oldest first, with new ids. Every row is marked restored, with its original id,
  -- so restored history can always be told apart from entries written in this Cassey.
  insert into public.audit_log (at, actor_user, action, target_table, target_id, detail)
  select coalesce(x.at, now()), x.actor_user, x.action, x.target_table, x.target_id,
    (case when jsonb_typeof(x.detail) = 'object' then x.detail else '{}'::jsonb end)
      || jsonb_build_object('restored', true, 'orig_id', x.id)
  from jsonb_populate_recordset(null::public.audit_log, coalesce(p->'audit_log', '[]'::jsonb)) x
  where x.action is not null
  order by x.id;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('audit_log', n);

  -- settings are in the backup for the record but are not put back: the restored Cassey has no backup of its
  -- own yet, so the Home reminder asks for one.

  -- the data key in Vault must open the restored numbers (restore_key runs first); otherwise undo everything
  select coalesce(ap.nic_enc, ap.bank_account_enc) into probe from public.actor_protected ap
  where ap.nic_enc is not null or ap.bank_account_enc is not null limit 1;
  if probe is not null then
    k := public._data_key();
    begin
      perform extensions.pgp_sym_decrypt(probe, k);
    exception when others then
      raise exception 'The data key in Vault does not open this backup''s bank and ID numbers. Restore its key first.'
        using errcode = '55000';
    end;
  end if;

  perform public._audit_write('backup.restore', 'backup', 'all', counts);
  return counts;
end $$;

-- ------------------------------------------------------------------------------- 'backup.run'
-- The app records a finished backup by setting settings.last_backup_at (only the 'backup' permission may:
-- settings_update policy in 002). This writes the audit entry, so the reserved name never comes from the app.
create or replace function public.settings_backup_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.last_backup_at is distinct from old.last_backup_at then
    perform public._audit_write('backup.run', 'settings', new.id::text, '{}'::jsonb);
  end if;
  return null;
end $$;
revoke execute on function public.settings_backup_audit() from public, anon, authenticated;
drop trigger if exists settings_backup_audit on public.settings;
create trigger settings_backup_audit after update on public.settings
  for each row execute function public.settings_backup_audit();

-- ------------------------------------------------------------------------------- no future backup times
-- A last_backup_at far ahead would silence the Home reminder. Allow 5 minutes for clock differences.
create or replace function public.settings_no_future() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.last_backup_at is not null and new.last_backup_at > now() + interval '5 minutes' then
    raise exception 'The last backup time can''t be in the future.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.settings_no_future() from public, anon, authenticated;
drop trigger if exists settings_no_future on public.settings;
create trigger settings_no_future before insert or update on public.settings
  for each row execute function public.settings_no_future();

-- ------------------------------------------------------------------------------- headshots put back
-- After backup_import the app uploads the headshot files through Storage, then records how many went back.
-- Counts only, under the reserved 'backup.' prefix so it cannot be written through audit().
create or replace function public.backup_restore_files(p_files int, p_failed int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm('backup') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  perform public._audit_write('backup.restore_files', 'storage', 'headshots',
    jsonb_build_object('files', greatest(coalesce(p_files, 0), 0), 'failed', greatest(coalesce(p_failed, 0), 0)));
end $$;

-- ------------------------------------------------------------------------------- execute rights
revoke execute on function public.backup_restore_files(int, int) from public, anon;
grant  execute on function public.backup_restore_files(int, int) to authenticated;
revoke execute on function public.backup_export()      from public, anon;
revoke execute on function public.backup_import(jsonb) from public, anon;
grant  execute on function public.backup_export()      to authenticated;
grant  execute on function public.backup_import(jsonb) to authenticated;
