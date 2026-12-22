-- Cassey 007: fixes from the final review. Run after 006-people-and-privacy.sql.
--  1. Microsoft accounts only: a new sign-in gets a (pending) profile only when it came through Microsoft
--     (provider 'azure'). An email-and-password sign-up made with the public key gets no profile, so it can
--     never appear under Waiting for approval. SETUP.md also turns the Email provider off.
--  2. Who wrote a note or grade, by id: actor_notes.author_id and grades.author_id are stamped from the
--     signed-in person (whatever the app sends) and can't be changed. Only the person who wrote a note or grade
--     may edit it. Rows with no author_id (from before this file, or restored from another Cassey) can't be
--     edited by anyone over the API. Deleting still needs the 'delete' permission, as before.
--     A change of a person's name is audited as 'people.rename' (old and new name).
--  3. A backup holds every bank and ID number (with the key that opens them), every gender identity and every
--     Do not cast reason. So backup_key, backup_export, restore_key and backup_import, and recording a backup
--     time, also need see_bank_id, see_gender_identity and read_dnc_reason. backup_import keeps a note's or
--     grade's author_id only when that person has a profile here (like actor_dnc.decided_by).
--  4. audit(): 'people.rename' is reserved. The detail sent by the app must be a JSON object of at most 4 KB,
--     and its 'restored' and 'orig_id' keys are removed (only a restore may tag history as restored).
-- Every function: security definer (or invoker where said), search_path '', fully qualified names, not callable
-- by anon. Permission failures raise 42501; bad input raises 22023.

-- ------------------------------------------------------------------------------- 1. Microsoft sign-ins only
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- raw_app_meta_data is written by Supabase Auth, never by the person signing up
  if coalesce(new.raw_app_meta_data->>'provider', '') <> 'azure' then
    return new;
  end if;
  insert into public.profiles (id, email, name, role, active)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), new.email),
          null, false)
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ------------------------------------------------------------------------------- 2. authorship by id
alter table public.actor_notes add column if not exists author_id uuid references public.profiles(id) on delete set null;
alter table public.grades      add column if not exists author_id uuid references public.profiles(id) on delete set null;
create index if not exists actor_notes_author_id_idx on public.actor_notes(author_id);
create index if not exists grades_author_id_idx      on public.grades(author_id);

-- the app reads notes through this view: re-made so it shows the new column (same rules as 002)
create or replace view public.notes with (security_invoker = true) as select * from public.actor_notes;
revoke all on public.notes from anon;
revoke truncate, references, trigger on public.notes from authenticated;

-- 006's stamp, plus author_id. security invoker: the owner (backup_import, the SQL editor) keeps what it sends.
create or replace function public.stamp_writer() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare who text;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    select coalesce(nullif(btrim(p.name), ''), p.email) into who
    from public.profiles p where p.id = (select auth.uid());
    if tg_table_name = 'grades' then new.reviewer := who; else new.author := who; end if;
    new.author_id := (select auth.uid());
    return new;
  end if;
  if new.author_id is distinct from old.author_id then
    raise exception 'Who wrote a note or grade can''t be changed.' using errcode = '42501';
  end if;
  if tg_table_name = 'grades' then
    if new.reviewer is distinct from old.reviewer then
      raise exception 'Who wrote a note or grade can''t be changed.' using errcode = '42501';
    end if;
  elsif new.author is distinct from old.author then
    raise exception 'Who wrote a note or grade can''t be changed.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.stamp_writer() from public, anon, authenticated;
-- the triggers from 006 already call stamp_writer(); nothing to re-create

-- only the author edits a note or grade (002's staff update policy replaced)
drop policy if exists actor_notes_update on public.actor_notes;
create policy actor_notes_update on public.actor_notes for update to authenticated
  using ((select public.is_staff()) and author_id = (select auth.uid()))
  with check ((select public.is_staff()) and author_id = (select auth.uid()));
drop policy if exists grades_update on public.grades;
create policy grades_update on public.grades for update to authenticated
  using ((select public.is_staff()) and author_id = (select auth.uid()))
  with check ((select public.is_staff()) and author_id = (select auth.uid()));

-- 002's profile audit, plus name changes
create or replace function public.profiles_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role is distinct from old.role or new.active is distinct from old.active then
    perform public._audit_write('people.change', 'profiles', new.id::text,
      jsonb_build_object('role_from', old.role, 'role_to', new.role, 'active_from', old.active, 'active_to', new.active));
  end if;
  if new.name is distinct from old.name then
    perform public._audit_write('people.rename', 'profiles', new.id::text,
      jsonb_build_object('name_from', old.name, 'name_to', new.name));
  end if;
  return null;
end $$;
revoke execute on function public.profiles_audit() from public, anon, authenticated;

-- ------------------------------------------------------------------------------- 3. backups need the private permissions
-- Internal: may the signed-in person make or restore a backup?
create or replace function public._backup_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_perm('backup') and public.has_perm('see_bank_id')
     and public.has_perm('see_gender_identity') and public.has_perm('read_dnc_reason');
$$;
revoke execute on function public._backup_allowed() from public, anon, authenticated;

-- 002's backup_key, with the wider check
create or replace function public.backup_key() returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public._backup_allowed() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  k := public._data_key();
  perform public._audit_write('backup.key', 'vault', 'cassey_data_key', '{}'::jsonb);
  return k;
end $$;

-- 002's restore_key, with the wider check
create or replace function public.restore_key(k text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not public._backup_allowed() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if exists (select 1 from public.actors) or exists (select 1 from public.actor_protected) then
    raise exception 'The key can be restored only into an empty database.' using errcode = '55000';
  end if;
  if k is null or length(btrim(k)) < 32 then
    raise exception 'That does not look like a Cassey data key.' using errcode = '22023';
  end if;
  select s.id into sid from vault.secrets s where s.name = 'cassey_data_key';
  if sid is null then
    perform vault.create_secret(btrim(k), 'cassey_data_key');
  else
    perform vault.update_secret(sid, btrim(k));
  end if;
  perform public._audit_write('backup.restore_key', 'vault', 'cassey_data_key', '{}'::jsonb);
end $$;

-- 005's backup_export, with the wider check. Notes and grades now carry author_id (to_jsonb takes every column).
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
    'audit_log',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.audit_log t),
    'settings',        (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'last_backup_at', t.last_backup_at,
                          'last_backup_by', t.last_backup_by) order by t.id), '[]'::jsonb) from public.settings t)
  );

  select jsonb_object_agg(e.k, jsonb_array_length(e.v)) into counts from jsonb_each(result) as e(k, v);
  perform public._audit_write('backup.export', 'backup', 'all', counts);
  return result;
end $$;

-- 005's backup_import, with the wider check, and author_id on notes and grades: kept when that person already
-- has a profile here, null otherwise (a null author_id can't be edited by anyone over the API).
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

-- recording a backup time (which silences the Home reminder) needs the same permissions
drop policy if exists settings_update on public.settings;
create policy settings_update on public.settings for update to authenticated
  using ((select public.has_perm('backup')) and (select public.has_perm('see_bank_id'))
         and (select public.has_perm('see_gender_identity')) and (select public.has_perm('read_dnc_reason')))
  with check ((select public.has_perm('backup')) and (select public.has_perm('see_bank_id'))
         and (select public.has_perm('see_gender_identity')) and (select public.has_perm('read_dnc_reason')));

-- ------------------------------------------------------------------------------- 4. audit()
-- 006's definition, plus 'people.rename' reserved and the detail checks.
create or replace function public.audit(action text, target_table text, target_id text, detail jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a text := lower(btrim(coalesce($1, '')));
  d jsonb := coalesce($4, '{}'::jsonb);
begin
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if a = '' then
    raise exception 'An audit action is required.' using errcode = '22023';
  end if;
  -- control characters (tab and new line included), every Unicode space except the plain one, the soft hyphen,
  -- and the invisible direction and format marks
  if $1 ~ '[\x01-\x1f\x7f-\x9f\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2069\u3000\ufeff]' then
    raise exception 'An audit action can''t contain hidden characters.' using errcode = '22023';
  end if;
  -- actions written by the database itself cannot be forged from the app
  if a like 'protected.%' or a like 'backup.%' or a like 'identity.%'
     or a in ('standing.decide','actor.erase','people.change','people.rename','permission.change') then
    raise exception 'That audit action is reserved.' using errcode = '42501';
  end if;
  if jsonb_typeof(d) <> 'object' then
    raise exception 'Audit details must be a JSON object.' using errcode = '22023';
  end if;
  if octet_length(d::text) > 4096 then
    raise exception 'Audit details are too long.' using errcode = '22023';
  end if;
  -- only a restore (backup_import) marks history as restored
  d := d - 'restored' - 'orig_id';
  perform public._audit_write(btrim($1), $2, $3, d);
end $$;

-- ------------------------------------------------------------------------------- execute rights
revoke execute on function public.audit(text, text, text, jsonb) from public, anon;
revoke execute on function public.backup_key()                   from public, anon;
revoke execute on function public.restore_key(text)              from public, anon;
revoke execute on function public.backup_export()                from public, anon;
revoke execute on function public.backup_import(jsonb)           from public, anon;
grant  execute on function public.audit(text, text, text, jsonb) to authenticated;
grant  execute on function public.backup_key()                   to authenticated;
grant  execute on function public.restore_key(text)              to authenticated;
grant  execute on function public.backup_export()                to authenticated;
grant  execute on function public.backup_import(jsonb)           to authenticated;
