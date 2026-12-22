-- Cassey 002: who may see and change what. Run after 001-schema.sql.
--
-- Before running: the Vault secret 'cassey_data_key' must already exist (SETUP.md). This file never creates it.
--
-- After the first person has signed in once, make them the admin with this one line in the SQL editor
-- (put their sign-in email in place of the example):
--   update public.profiles set role = 'admin', active = true where email = 'first.admin@example.com';
--
-- Rules, in short:
--   * Everyone on the staff (active profile with a role) reads and writes actors and the everyday tables.
--     Only the 'delete' permission deletes.
--   * actor_protected: nobody selects it directly. set_protected / reveal_protected only, both audited.
--   * actor_identity: needs see_gender_identity. actor_dnc: read needs read_dnc_reason; written by decide_dnc only.
--   * audit_log: read needs manage_people; add-only for everyone.
--   * Signed-out visitors (anon) get nothing at all.
-- Every function: security definer, search_path '', fully qualified names, not callable by anon.
-- Permission failures raise SQLSTATE 42501; bad input raises 22023.

-- ===================================================================================== helpers
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and p.role is not null
  );
$$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles pr
    join public.role_permissions rp on rp.role = pr.role
    where pr.id = (select auth.uid()) and pr.active and rp.perm = p
  );
$$;

create or replace function public.my_perms() returns setof text
language sql stable security definer set search_path = '' as $$
  select rp.perm from public.profiles pr
  join public.role_permissions rp on rp.role = pr.role
  where pr.id = (select auth.uid()) and pr.active
  order by rp.perm;
$$;

-- Internal: write one audit entry. Not callable by anyone over the API.
create or replace function public._audit_write(p_action text, p_table text, p_id text, p_detail jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_user, action, target_table, target_id, detail)
  values ((select auth.uid()), p_action, p_table, p_id, coalesce(p_detail, '{}'::jsonb));
$$;

-- Internal: the data key from Vault. Not callable by anyone over the API.
create or replace function public._data_key() returns text
language plpgsql stable security definer set search_path = '' as $$
declare k text;
begin
  select ds.decrypted_secret into k from vault.decrypted_secrets ds where ds.name = 'cassey_data_key';
  if k is null or k = '' then
    raise exception 'The data key is missing from Vault (cassey_data_key).' using errcode = '55000';
  end if;
  return k;
end $$;

-- ===================================================================================== triggers
-- New sign-in: a pending profile (no role, not active) for the admin to approve on the Team screen.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name, role, active)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), new.email),
          null, false)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists cassey_on_auth_user_created on auth.users;
create trigger cassey_on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- profiles: without manage_people a person may change only their own name.
-- (auth.uid() is null only for the SQL editor / service role; anon has no access to profiles at all.)
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null and not public.has_perm('manage_people') then
    if new.id is distinct from old.id or new.email is distinct from old.email
       or new.role is distinct from old.role or new.active is distinct from old.active then
      raise exception 'Only someone with manage_people can change role, active or email.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();

create or replace function public.profiles_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role is distinct from old.role or new.active is distinct from old.active then
    perform public._audit_write('people.change', 'profiles', new.id::text,
      jsonb_build_object('role_from', old.role, 'role_to', new.role, 'active_from', old.active, 'active_to', new.active));
  end if;
  return null;
end $$;

create trigger profiles_audit after update on public.profiles
  for each row execute function public.profiles_audit();

-- role_permissions changes are audited
create or replace function public.role_permissions_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform public._audit_write('permission.change', 'role_permissions', old.role,
      jsonb_build_object('op', 'revoke', 'role', old.role, 'perm', old.perm));
    return null;
  end if;
  if tg_op = 'UPDATE' then
    perform public._audit_write('permission.change', 'role_permissions', new.role,
      jsonb_build_object('op', 'change', 'role_from', old.role, 'perm_from', old.perm, 'role', new.role, 'perm', new.perm));
    return null;
  end if;
  perform public._audit_write('permission.change', 'role_permissions', new.role,
    jsonb_build_object('op', 'grant', 'role', new.role, 'perm', new.perm));
  return null;
end $$;

create trigger role_permissions_audit after insert or update or delete on public.role_permissions
  for each row execute function public.role_permissions_audit();

-- actors.standing: active <-> develop is open to staff. Anything to or from dnc / needs_review
-- only through decide_dnc (which sets a transaction-local flag). Inserting needs_review needs decide_dnc
-- (the workbook import); inserting dnc is never allowed directly.
create or replace function public.actors_standing_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if;                    -- SQL editor / service role
  if current_setting('cassey.standing_fn', true) = 'on' then return new; end if;  -- decide_dnc / set_standing / erase_actor
  if tg_op = 'INSERT' then
    -- an upsert of an existing actor fires this before the conflict is found; the update check covers it
    if exists (select 1 from public.actors a where a.id = new.id) then return new; end if;
    if new.standing = 'dnc' then
      raise exception 'Do not cast is set with decide_dnc.' using errcode = '42501';
    end if;
    if new.standing = 'needs_review' and not public.has_perm('decide_dnc') then
      raise exception 'Needs review is set with decide_dnc.' using errcode = '42501';
    end if;
  elsif new.standing is distinct from old.standing
        and (old.standing in ('dnc','needs_review') or new.standing in ('dnc','needs_review')) then
    raise exception 'Moving to or from Do not cast or Needs review goes through decide_dnc.' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger actors_standing_guard before insert or update of standing on public.actors
  for each row execute function public.actors_standing_guard();

-- audit_log is add-only for everyone, including the table owner (short of dropping this trigger)
create or replace function public.audit_log_no_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'The audit log is add-only.' using errcode = '42501';
end $$;

create trigger audit_log_no_update_delete before update or delete on public.audit_log
  for each row execute function public.audit_log_no_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_log_no_change();

-- ===================================================================================== API functions
create or replace function public.audit(action text, target_table text, target_id text, detail jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if $1 is null or btrim($1) = '' then
    raise exception 'An audit action is required.' using errcode = '22023';
  end if;
  -- actions written by the database itself cannot be forged from the app
  if $1 like 'protected.%' or $1 like 'backup.%' or $1 in ('standing.decide','actor.erase','people.change','permission.change') then
    raise exception 'That audit action is reserved.' using errcode = '42501';
  end if;
  perform public._audit_write($1, $2, $3, $4);
end $$;

create or replace function public.set_protected(p_actor uuid, p_nic text, p_account text, p_account_name text,
                                                p_bank text, p_branch text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  k text;
  digits text;
  nic text := nullif(btrim(coalesce(p_nic, '')), '');
  acct text := nullif(btrim(coalesce(p_account, '')), '');
begin
  if not public.has_perm('edit_bank_id') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.actors a where a.id = p_actor) then
    raise exception 'No such actor.' using errcode = '22023';
  end if;
  k := public._data_key();
  digits := regexp_replace(coalesce(acct, ''), '[^0-9]', '', 'g');
  insert into public.actor_protected as ap (actor_id, nic_enc, bank_account_enc, bank_account_last4, account_name, bank, branch)
  values (p_actor,
          case when nic  is null then null else extensions.pgp_sym_encrypt(nic,  k) end,
          case when acct is null then null else extensions.pgp_sym_encrypt(acct, k) end,
          case when length(digits) >= 4 then right(digits, 4) else null end,
          nullif(btrim(coalesce(p_account_name, '')), ''),
          nullif(btrim(coalesce(p_bank, '')), ''),
          nullif(btrim(coalesce(p_branch, '')), ''))
  on conflict (actor_id) do update set
    nic_enc = excluded.nic_enc, bank_account_enc = excluded.bank_account_enc,
    bank_account_last4 = excluded.bank_account_last4, account_name = excluded.account_name,
    bank = excluded.bank, branch = excluded.branch;
  -- which fields are filled, never their values
  perform public._audit_write('protected.edit', 'actor_protected', p_actor::text,
    jsonb_build_object('nic', nic is not null, 'bank_account', acct is not null));
end $$;

create or replace function public.reveal_protected(p_actor uuid)
returns table(nic text, bank_account text, account_name text, bank text, branch text)
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public.has_perm('see_bank_id') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  k := public._data_key();
  perform public._audit_write('protected.view', 'actor_protected', p_actor::text, '{}'::jsonb);
  return query
    select case when ap.nic_enc is null then null else extensions.pgp_sym_decrypt(ap.nic_enc, k) end,
           case when ap.bank_account_enc is null then null else extensions.pgp_sym_decrypt(ap.bank_account_enc, k) end,
           ap.account_name, ap.bank, ap.branch
    from public.actor_protected ap where ap.actor_id = p_actor;
end $$;

-- Any standing change, with a reason. actor_dnc keeps the reason while the actor is dnc or needs_review,
-- and is cleared when they return to active or develop (the decision stays in the audit log).
create or replace function public.decide_dnc(p_actor uuid, p_standing text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  old_standing text;
  why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.has_perm('decide_dnc') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_standing is null or p_standing not in ('active','develop','dnc','needs_review') then
    raise exception 'Unknown standing.' using errcode = '22023';
  end if;
  if p_standing = 'dnc' and why is null then
    raise exception 'Do not cast needs a written reason.' using errcode = '22023';
  end if;
  select a.standing into old_standing from public.actors a where a.id = p_actor for update;
  if not found then
    raise exception 'No such actor.' using errcode = '22023';
  end if;

  if p_standing in ('dnc','needs_review') then
    insert into public.actor_dnc as d (actor_id, reason, decided_by, decided_at)
    values (p_actor, why, (select auth.uid()), now())
    on conflict (actor_id) do update set reason = coalesce(excluded.reason, d.reason),
      decided_by = excluded.decided_by, decided_at = excluded.decided_at;
  else
    delete from public.actor_dnc d where d.actor_id = p_actor;
  end if;

  perform set_config('cassey.standing_fn', 'on', true);
  update public.actors a set standing = p_standing where a.id = p_actor;
  perform set_config('cassey.standing_fn', '', true);

  perform public._audit_write('standing.decide', 'actors', p_actor::text,
    jsonb_build_object('from', old_standing, 'to', p_standing));
end $$;

create or replace function public.set_standing(p_actor uuid, p_standing text) returns void
language plpgsql security definer set search_path = '' as $$
declare old_standing text;
begin
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_standing is null or p_standing not in ('active','develop') then
    raise exception 'Do not cast and Needs review are set with decide_dnc.' using errcode = '42501';
  end if;
  select a.standing into old_standing from public.actors a where a.id = p_actor for update;
  if not found then
    raise exception 'No such actor.' using errcode = '22023';
  end if;
  if old_standing not in ('active','develop') then
    raise exception 'Moving out of Do not cast or Needs review goes through decide_dnc.' using errcode = '42501';
  end if;
  update public.actors a set standing = p_standing where a.id = p_actor;
end $$;

create or replace function public.backup_key() returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public.has_perm('backup') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  k := public._data_key();
  perform public._audit_write('backup.key', 'vault', 'cassey_data_key', '{}'::jsonb);
  return k;
end $$;

-- Restore the data key from a backup into an empty database.
create or replace function public.restore_key(k text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not public.has_perm('backup') then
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

-- Erase an actor (privacy request). Their headshot file is removed by the app through the Storage API
-- before this is called. Part 1c extends this to keep signed documents.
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

  delete from public.actor_guardians t where t.actor_id = p_actor;
  delete from public.actor_identity  t where t.actor_id = p_actor;
  delete from public.actor_protected t where t.actor_id = p_actor;
  delete from public.actor_dnc       t where t.actor_id = p_actor;
  delete from public.actor_notes     t where t.actor_id = p_actor;
  delete from public.grades          t where t.actor_id = p_actor;

  if exists (select 1 from public.castings c where c.actor_id = p_actor) then
    perform set_config('cassey.standing_fn', 'on', true);
    update public.actors a set
      screen_name = null, dob = null, phones = '{}', email = null, socials = null, tag_ok = null, instagram = null,
      plays = '{}', height_cm = null, build = null, hair = null, eyes = null, skin_tone = null, tattoos = null,
      piercings = null, languages = '{}', skills = '{}', playing_age_min = null, playing_age_max = null,
      area = null, experience = null, past_work_links = '{}', headshot_path = null, headshot_link = null,
      media_links = '[]'::jsonb, standing = 'active', dietary = null, meal_pref = null,
      source = 'erased', import_ref = null
    where a.id = p_actor;
    perform set_config('cassey.standing_fn', '', true);
  else
    delete from public.actors a where a.id = p_actor;
  end if;

  perform public._audit_write('actor.erase', 'actors', p_actor::text, jsonb_build_object('name', nm));
end $$;

-- ===================================================================================== execute rights
-- Internal helpers and trigger functions: nobody over the API.
revoke execute on function public._audit_write(text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public._data_key()                           from public, anon, authenticated;
revoke execute on function public.touch()                               from public, anon, authenticated;
revoke execute on function public.handle_new_user()                     from public, anon, authenticated;
revoke execute on function public.profiles_guard()                      from public, anon, authenticated;
revoke execute on function public.profiles_audit()                      from public, anon, authenticated;
revoke execute on function public.role_permissions_audit()              from public, anon, authenticated;
revoke execute on function public.actors_standing_guard()               from public, anon, authenticated;
revoke execute on function public.audit_log_no_change()                 from public, anon, authenticated;

-- App functions: signed-in people only (each checks the permission itself).
revoke execute on function public.is_staff()                                        from public, anon;
revoke execute on function public.has_perm(text)                                    from public, anon;
revoke execute on function public.my_perms()                                        from public, anon;
revoke execute on function public.audit(text, text, text, jsonb)                    from public, anon;
revoke execute on function public.set_protected(uuid, text, text, text, text, text) from public, anon;
revoke execute on function public.reveal_protected(uuid)                            from public, anon;
revoke execute on function public.decide_dnc(uuid, text, text)                      from public, anon;
revoke execute on function public.set_standing(uuid, text)                          from public, anon;
revoke execute on function public.backup_key()                                      from public, anon;
revoke execute on function public.restore_key(text)                                 from public, anon;
revoke execute on function public.erase_actor(uuid)                                 from public, anon;
grant execute on function public.is_staff()                                        to authenticated;
grant execute on function public.has_perm(text)                                    to authenticated;
grant execute on function public.my_perms()                                        to authenticated;
grant execute on function public.audit(text, text, text, jsonb)                    to authenticated;
grant execute on function public.set_protected(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.reveal_protected(uuid)                            to authenticated;
grant execute on function public.decide_dnc(uuid, text, text)                      to authenticated;
grant execute on function public.set_standing(uuid, text)                          to authenticated;
grant execute on function public.backup_key()                                      to authenticated;
grant execute on function public.restore_key(text)                                 to authenticated;
grant execute on function public.erase_actor(uuid)                                 to authenticated;

-- ===================================================================================== table rights
-- anon: nothing. authenticated: no truncate/trigger/references anywhere; RLS decides the rest.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
-- tables written only by functions
revoke all on public.actor_protected from authenticated;
revoke insert, update, delete on public.actor_dnc from authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke all on sequence public.audit_log_id_seq from authenticated;
revoke insert, delete on public.settings from authenticated;
revoke insert on public.profiles from authenticated;

-- ===================================================================================== row-level security
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.profiles         enable row level security;
alter table public.actors           enable row level security;
alter table public.actor_guardians  enable row level security;
alter table public.actor_identity   enable row level security;
alter table public.actor_protected  enable row level security;
alter table public.actor_dnc        enable row level security;
alter table public.actor_notes      enable row level security;
alter table public.productions      enable row level security;
alter table public.grades           enable row level security;
alter table public.castings         enable row level security;
alter table public.locations        enable row level security;
alter table public.team_contacts    enable row level security;
alter table public.audit_log        enable row level security;
alter table public.settings         enable row level security;

-- Everyday tables: staff read/insert/update, delete needs 'delete'
do $$
declare t text;
begin
  foreach t in array array['actors','actor_guardians','actor_notes','grades','productions','castings','locations','team_contacts']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_staff()))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_staff()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.has_perm(''delete'')))', t || '_delete', t);
  end loop;
end $$;

-- Private gender identity
create policy actor_identity_read on public.actor_identity for select to authenticated
  using ((select public.has_perm('see_gender_identity')));
create policy actor_identity_insert on public.actor_identity for insert to authenticated
  with check ((select public.has_perm('see_gender_identity')));
create policy actor_identity_update on public.actor_identity for update to authenticated
  using ((select public.has_perm('see_gender_identity'))) with check ((select public.has_perm('see_gender_identity')));
create policy actor_identity_delete on public.actor_identity for delete to authenticated
  using ((select public.has_perm('see_gender_identity')) and (select public.has_perm('delete')));

-- actor_protected: RLS on and no policies at all (and no table rights). Functions only.

-- Do not cast reasons: read only
create policy actor_dnc_read on public.actor_dnc for select to authenticated
  using ((select public.has_perm('read_dnc_reason')));

-- Audit log: read only, manage_people
create policy audit_log_read on public.audit_log for select to authenticated
  using ((select public.has_perm('manage_people')));

-- Roles and the permission matrix
create policy roles_read on public.roles for select to authenticated using ((select public.is_staff()));
create policy roles_insert on public.roles for insert to authenticated with check ((select public.has_perm('manage_people')));
create policy roles_update on public.roles for update to authenticated
  using ((select public.has_perm('manage_people'))) with check ((select public.has_perm('manage_people')));
create policy roles_delete on public.roles for delete to authenticated using ((select public.has_perm('manage_people')));
create policy role_permissions_read on public.role_permissions for select to authenticated using ((select public.is_staff()));
create policy role_permissions_insert on public.role_permissions for insert to authenticated with check ((select public.has_perm('manage_people')));
create policy role_permissions_update on public.role_permissions for update to authenticated
  using ((select public.has_perm('manage_people'))) with check ((select public.has_perm('manage_people')));
create policy role_permissions_delete on public.role_permissions for delete to authenticated using ((select public.has_perm('manage_people')));

-- Profiles: staff read all; a pending person reads their own row. Own name, or anything with manage_people
-- (the profiles_guard trigger stops a non-manager changing role, active or email).
create policy profiles_read on public.profiles for select to authenticated
  using ((select public.is_staff()) or id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()) or (select public.has_perm('manage_people')))
  with check (id = (select auth.uid()) or (select public.has_perm('manage_people')));

-- Settings (last backup): staff read; the backup permission records a backup
create policy settings_read on public.settings for select to authenticated using ((select public.is_staff()));
create policy settings_update on public.settings for update to authenticated
  using ((select public.has_perm('backup'))) with check ((select public.has_perm('backup')));

-- ===================================================================================== app table names
-- store.js loads 'guardians' and 'notes' (and keeps 'team' and 'identity'). These views run with the
-- caller's rights (security_invoker), so the table rules above apply unchanged.
create view public.guardians with (security_invoker = true) as select * from public.actor_guardians;
create view public.notes     with (security_invoker = true) as select * from public.actor_notes;
create view public.team      with (security_invoker = true) as select * from public.team_contacts;
create view public.identity  with (security_invoker = true) as select * from public.actor_identity;
revoke all on public.guardians, public.notes, public.team, public.identity from anon;
revoke truncate, references, trigger on public.guardians, public.notes, public.team, public.identity from authenticated;

-- ===================================================================================== starting roles
insert into public.roles (key, label) values
  ('admin', 'Admin'), ('producer', 'Producer'), ('casting_director', 'Casting Director'),
  ('casting', 'Casting'), ('accounts', 'Accounts');

insert into public.role_permissions (role, perm)
select 'admin', p from unnest(array['see_fees','edit_fees','send_money_docs','see_bank_id','edit_bank_id',
  'approve_vouchers','mark_paid','see_gender_identity','read_dnc_reason','decide_dnc',
  'edit_templates','export','delete','manage_people','backup']) p
union all
select 'producer', p from unnest(array['see_fees','edit_fees','send_money_docs','see_bank_id','edit_bank_id',
  'approve_vouchers','read_dnc_reason','decide_dnc','export']) p
union all
select 'casting_director', p from unnest(array['see_fees','edit_fees','send_money_docs']) p
union all
select 'accounts', p from unnest(array['see_fees','send_money_docs','see_bank_id','edit_bank_id','mark_paid']) p;
-- casting: no permissions
