-- Cassey 009: backup, restore and erase cover the casting data. Run straight after 008-casting.sql.
--  1. backup_export(): 007's definition, plus the ten tables of 008. The new columns of productions, castings
--     and actors (known_as) come along by themselves (to_jsonb takes every column).
--  2. backup_import(): 007's definition, plus the same tables and columns. A backup made before 008 still restores:
--     a production with status 'past' or none, and a casting with no stage, become 'wrapped', and the templates 008
--     added stay. Templates in the backup replace them by key. Who moved, ticked, sent or changed something is kept
--     only when that person has a profile here (like author_id). Costume photo files are not in these tables.
--  3. erase_actor(): 004's definition. An actor's messages and unfinished castings now go too. The name is kept only
--     when a casting is wrapped, and that casting loses its availability, checks, snoozes, tape
--     details and reasons. The app removes the costume files through the Storage API first, as it does headshots, and
--     each file's costume_photos row with it. While any of those rows are left nothing is erased, because afterwards
--     nothing would say where the files are: an old tab may not know about them.
-- Permissions and audit entries are as before: _backup_allowed() (007) for 1 and 2, 'delete' for 3.
-- Every function: security definer, search_path '', fully qualified names, not callable by anon. Permission failures
-- raise 42501.

-- ------------------------------------------------------------------------------- 1. export
create or replace function public.backup_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  counts jsonb;
begin
  if not public._backup_allowed() then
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
    'production_days',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.production_days t),
    'production_roles', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.production_roles t),
    'role_days',        (select coalesce(jsonb_agg(to_jsonb(t) order by t.role_id, t.day_id), '[]'::jsonb) from public.role_days t),
    'casting_days',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.casting_id, t.day_id), '[]'::jsonb) from public.casting_days t),
    'casting_checks',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.casting_id, t.item), '[]'::jsonb) from public.casting_checks t),
    'casting_events',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.casting_events t),
    'casting_snoozes',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.casting_id, t.what), '[]'::jsonb) from public.casting_snoozes t),
    'messages',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.messages t),
    'templates',        (select coalesce(jsonb_agg(to_jsonb(t) order by t.key), '[]'::jsonb) from public.templates t),
    'costume_photos',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.costume_photos t),
    'audit_log',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.audit_log t),
    'settings',        (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'last_backup_at', t.last_backup_at,
                          'last_backup_by', t.last_backup_by) order by t.id), '[]'::jsonb) from public.settings t)
  );

  select jsonb_object_agg(e.k, jsonb_array_length(e.v)) into counts from jsonb_each(result) as e(k, v);
  perform public._audit_write('backup.export', 'backup', 'all', counts);
  return result;
end $$;

-- ------------------------------------------------------------------------------- 2. import
create or replace function public.backup_import(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  counts jsonb := '{}'::jsonb;
  n int;
  k text;
  probe bytea;
begin
  if not public._backup_allowed() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'actors') is distinct from 'array' then
    raise exception 'That is not a Cassey backup.' using errcode = '22023';
  end if;
  if exists (select 1 from public.actors) or exists (select 1 from public.actor_protected)
     or exists (select 1 from public.productions) or exists (select 1 from public.locations)
     or exists (select 1 from public.team_contacts)
     or exists (select 1 from public.production_days) or exists (select 1 from public.production_roles)
     or exists (select 1 from public.castings) or exists (select 1 from public.messages) then
    raise exception 'Restore only works on an empty Cassey.' using errcode = '55000';
  end if;
  -- without actors this would only add audit history to an empty Cassey
  if jsonb_array_length(p->'actors') = 0 then
    raise exception 'This backup has no actors in it.' using errcode = '55000';
  end if;

  -- parents first
  -- (team and locations before productions and days, which point at them)
  insert into public.team_contacts (id, name, role_title, phone, email, created_at, updated_at)
  select x.id, x.name, x.role_title, x.phone, x.email, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.team_contacts, coalesce(p->'team_contacts', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('team_contacts', n);

  insert into public.locations (id, name, address, map_link, created_at, updated_at)
  select x.id, x.name, x.address, x.map_link, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.locations, coalesce(p->'locations', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('locations', n);

  -- a backup made before 008 has 'past' or no status: that is now 'wrapped'
  insert into public.productions (id, title, type, status, notes, client, producer_id, director_id,
    casting_director_id, created_at, updated_at)
  select x.id, x.title, x.type, case when x.status is null or x.status = 'past' then 'wrapped' else x.status end,
    x.notes, x.client, x.producer_id, x.director_id, x.casting_director_id,
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.productions, coalesce(p->'productions', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('productions', n);

  insert into public.production_days (id, production_id, kind, date, call_time, hours, location_id, location_ok, note,
    details_changed_at, created_at, updated_at)
  select x.id, x.production_id, x.kind, x.date, x.call_time, x.hours, x.location_id, coalesce(x.location_ok, false), x.note,
    x.details_changed_at,
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.production_days, coalesce(p->'production_days', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('production_days', n);

  insert into public.production_roles (id, production_id, name, description, tier, age_min, age_max, plays, languages,
    look, costume, sort, created_at, updated_at)
  select x.id, x.production_id, x.name, x.description, x.tier, x.age_min, x.age_max, coalesce(x.plays, '{}'),
    coalesce(x.languages, '{}'), x.look, x.costume, coalesce(x.sort, 0), coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.production_roles, coalesce(p->'production_roles', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('production_roles', n);

  insert into public.role_days (role_id, day_id)
  select x.role_id, x.day_id
  from jsonb_populate_recordset(null::public.role_days, coalesce(p->'role_days', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('role_days', n);

  insert into public.actors (id, full_name, screen_name, dob, phones, email, socials, tag_ok, instagram, plays,
    height_cm, build, hair, eyes, skin_tone, tattoos, piercings, languages, skills, playing_age_min, playing_age_max,
    area, experience, past_work_links, headshot_path, headshot_link, media_links, standing, dietary, meal_pref,
    source, import_ref, known_as, created_at, updated_at)
  select x.id, x.full_name, x.screen_name, x.dob, coalesce(x.phones, '{}'), x.email, x.socials, x.tag_ok, x.instagram,
    coalesce(x.plays, '{}'), x.height_cm, x.build, x.hair, x.eyes, x.skin_tone, x.tattoos, x.piercings,
    coalesce(x.languages, '{}'), coalesce(x.skills, '{}'), x.playing_age_min, x.playing_age_max, x.area, x.experience,
    coalesce(x.past_work_links, '{}'), x.headshot_path, x.headshot_link, coalesce(x.media_links, '[]'::jsonb),
    coalesce(x.standing, 'active'), x.dietary, x.meal_pref, x.source, x.import_ref, x.known_as,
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

  insert into public.actor_notes (id, actor_id, body, author, author_id, label, created_at, updated_at)
  select x.id, x.actor_id, coalesce(x.body, ''), x.author,
    case when exists (select 1 from public.profiles pr where pr.id = x.author_id) then x.author_id end,
    x.label, coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.actor_notes, coalesce(p->'actor_notes', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('actor_notes', n);

  insert into public.grades (id, actor_id, production_id, reviewer, author_id, acting, presence, naturalness, "range",
    comment, created_at, updated_at)
  select x.id, x.actor_id, x.production_id, x.reviewer,
    case when exists (select 1 from public.profiles pr where pr.id = x.author_id) then x.author_id end,
    x.acting, x.presence, x.naturalness, x."range", x.comment,
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.grades, coalesce(p->'grades', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('grades', n);

  -- castings from before 008 have no stage: past work, now 'wrapped'
  insert into public.castings (id, actor_id, production_id, role_id, role_name, tier, stage, stage_at, stage_by, leave_reason,
    tape_due, tape_link, tape_received, created_at, updated_at)
  select x.id, x.actor_id, x.production_id, x.role_id, x.role_name, x.tier, coalesce(x.stage, 'wrapped'), x.stage_at,
    case when exists (select 1 from public.profiles pr where pr.id = x.stage_by) then x.stage_by end,
    x.leave_reason, x.tape_due, x.tape_link, coalesce(x.tape_received, false),
    coalesce(x.created_at, now()), coalesce(x.updated_at, now())
  from jsonb_populate_recordset(null::public.castings, coalesce(p->'castings', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('castings', n);

  -- children of castings. The rows are added as the owner, so the triggers of 008 change and tick nothing.
  insert into public.casting_days (casting_id, day_id, answer)
  select x.casting_id, x.day_id, x.answer
  from jsonb_populate_recordset(null::public.casting_days, coalesce(p->'casting_days', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('casting_days', n);

  insert into public.casting_checks (casting_id, item, done_by, done_at)
  select x.casting_id, x.item,
    case when exists (select 1 from public.profiles pr where pr.id = x.done_by) then x.done_by end,
    coalesce(x.done_at, now())
  from jsonb_populate_recordset(null::public.casting_checks, coalesce(p->'casting_checks', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('casting_checks', n);

  insert into public.casting_events (id, casting_id, from_stage, to_stage, missing, reason, by_user, at)
  select x.id, x.casting_id, x.from_stage, x.to_stage, coalesce(x.missing, '{}'), x.reason,
    case when exists (select 1 from public.profiles pr where pr.id = x.by_user) then x.by_user end,
    coalesce(x.at, now())
  from jsonb_populate_recordset(null::public.casting_events, coalesce(p->'casting_events', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('casting_events', n);

  insert into public.casting_snoozes (casting_id, what, until)
  select x.casting_id, x.what, x.until
  from jsonb_populate_recordset(null::public.casting_snoozes, coalesce(p->'casting_snoozes', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('casting_snoozes', n);

  -- the backup's templates replace the ones 008 added, by key; any others stay. Messages point at them.
  insert into public.templates (key, label, subject, body, body_guardian, money, updated_at, updated_by)
  select x.key, x.label, coalesce(x.subject, ''), coalesce(x.body, ''), coalesce(x.body_guardian, ''), coalesce(x.money, false),
    coalesce(x.updated_at, now()),
    case when exists (select 1 from public.profiles pr where pr.id = x.updated_by) then x.updated_by end
  from jsonb_populate_recordset(null::public.templates, coalesce(p->'templates', '[]'::jsonb)) x
  on conflict (key) do update set label = excluded.label, subject = excluded.subject, body = excluded.body,
    body_guardian = excluded.body_guardian, money = excluded.money, updated_at = excluded.updated_at,
    updated_by = excluded.updated_by;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('templates', n);

  insert into public.messages (id, actor_id, casting_id, day_id, template_key, channel, to_guardian, sent_by, sent_at, details_as_of)
  select x.id, x.actor_id, x.casting_id, x.day_id, x.template_key, x.channel, coalesce(x.to_guardian, false),
    case when exists (select 1 from public.profiles pr where pr.id = x.sent_by) then x.sent_by end,
    coalesce(x.sent_at, now()), x.details_as_of
  from jsonb_populate_recordset(null::public.messages, coalesce(p->'messages', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('messages', n);

  insert into public.costume_photos (id, casting_id, path, chosen, created_at)
  select x.id, x.casting_id, x.path, coalesce(x.chosen, false), coalesce(x.created_at, now())
  from jsonb_populate_recordset(null::public.costume_photos, coalesce(p->'costume_photos', '[]'::jsonb)) x;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('costume_photos', n);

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

-- ------------------------------------------------------------------------------- 3. erase
create or replace function public.erase_actor(p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  if not public.has_perm('delete') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select a.full_name into nm from public.actors a where a.id = p_actor for update;
  if not found then
    raise exception 'No such actor.' using errcode = '22023';
  end if;

  -- Locked before anything goes, so a move or a costume photo added at the same moment can't slip past what follows.
  perform 1 from public.castings c where c.actor_id = p_actor for update;
  if exists (select 1 from public.costume_photos t join public.castings c on c.id = t.casting_id where c.actor_id = p_actor) then
    raise exception 'This actor still has costume photos, so they haven''t been erased. Reload Cassey and try again.' using errcode = '42501';
  end if;

  delete from public.actor_guardians t where t.actor_id = p_actor;
  delete from public.actor_identity  t where t.actor_id = p_actor;
  delete from public.actor_protected t where t.actor_id = p_actor;
  delete from public.actor_dnc       t where t.actor_id = p_actor;
  delete from public.actor_notes     t where t.actor_id = p_actor;
  delete from public.grades          t where t.actor_id = p_actor;
  delete from public.messages        t where t.actor_id = p_actor;

  -- unfinished castings go, with everything attached to them
  delete from public.castings c where c.actor_id = p_actor and c.stage <> 'wrapped';

  -- wrapped ones stay as the record of who was in what, with only the production, role, step and dates
  delete from public.casting_days    t using public.castings c where c.id = t.casting_id and c.actor_id = p_actor;
  delete from public.casting_checks  t using public.castings c where c.id = t.casting_id and c.actor_id = p_actor;
  delete from public.casting_snoozes t using public.castings c where c.id = t.casting_id and c.actor_id = p_actor;
  update public.casting_events t set reason = null
  from public.castings c where c.id = t.casting_id and c.actor_id = p_actor and t.reason is not null;
  update public.castings c set leave_reason = null, tape_due = null, tape_link = null, tape_received = false
  where c.actor_id = p_actor;

  if exists (select 1 from public.castings c where c.actor_id = p_actor) then
    update public.actors a set
      screen_name = null, dob = null, phones = '{}', email = null, socials = null, tag_ok = null, instagram = null,
      plays = '{}', height_cm = null, build = null, hair = null, eyes = null, skin_tone = null, tattoos = null,
      piercings = null, languages = '{}', skills = '{}', playing_age_min = null, playing_age_max = null,
      area = null, experience = null, past_work_links = '{}', headshot_path = null, headshot_link = null,
      media_links = '[]'::jsonb, standing = 'active', dietary = null, meal_pref = null,
      source = 'erased', import_ref = null, known_as = null
    where a.id = p_actor;
  else
    delete from public.actors a where a.id = p_actor;
  end if;

  perform public._audit_write('actor.erase', 'actors', p_actor::text, jsonb_build_object('name', nm));
end $$;

-- ------------------------------------------------------------------------------- execute rights
revoke execute on function public.backup_export()      from public, anon;
revoke execute on function public.backup_import(jsonb) from public, anon;
revoke execute on function public.erase_actor(uuid)    from public, anon;
grant  execute on function public.backup_export()      to authenticated;
grant  execute on function public.backup_import(jsonb) to authenticated;
grant  execute on function public.erase_actor(uuid)    to authenticated;
