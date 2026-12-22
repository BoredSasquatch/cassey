-- Cassey 004: hardening after review. Run after 003-storage.sql.
--  1. audit(): reserved action names are matched case- and space-insensitively.
--  2. Standing guard: no longer trusts a settable flag. It checks every change made by a signed-in person
--     directly (current_user = 'authenticated'); the security-definer functions run as their owner and pass.
--  3. Actors cannot be deleted directly; erasing goes only through erase_actor.
--  4. Gender identity: no direct table access. Read with reveal_identity (audited 'identity.view'),
--     write with set_identity (audited 'identity.edit'). The 'identity' view is removed.
--  5. settings.last_backup_by is stamped by the database.
--  6. There must always be at least one active person who can manage people.

-- ------------------------------------------------------------------------------- 1. audit()
create or replace function public.audit(action text, target_table text, target_id text, detail jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare a text := lower(btrim(coalesce($1, '')));
begin
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if a = '' then
    raise exception 'An audit action is required.' using errcode = '22023';
  end if;
  -- actions written by the database itself cannot be forged from the app
  if a like 'protected.%' or a like 'backup.%' or a like 'identity.%'
     or a in ('standing.decide','actor.erase','people.change','permission.change') then
    raise exception 'That audit action is reserved.' using errcode = '42501';
  end if;
  perform public._audit_write(btrim($1), $2, $3, $4);
end $$;

-- ------------------------------------------------------------------------------- 2. standing guard
-- security invoker on purpose: current_user is then the real caller. A signed-in person ('authenticated')
-- may move active <-> develop only; dnc / needs_review go through decide_dnc, which runs as its owner.
create or replace function public.actors_standing_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;   -- owner: definer functions, SQL editor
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
revoke execute on function public.actors_standing_guard() from public, anon, authenticated;

-- decide_dnc and erase_actor without the old flag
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

  update public.actors a set standing = p_standing where a.id = p_actor;

  perform public._audit_write('standing.decide', 'actors', p_actor::text,
    jsonb_build_object('from', old_standing, 'to', p_standing));
end $$;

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
    update public.actors a set
      screen_name = null, dob = null, phones = '{}', email = null, socials = null, tag_ok = null, instagram = null,
      plays = '{}', height_cm = null, build = null, hair = null, eyes = null, skin_tone = null, tattoos = null,
      piercings = null, languages = '{}', skills = '{}', playing_age_min = null, playing_age_max = null,
      area = null, experience = null, past_work_links = '{}', headshot_path = null, headshot_link = null,
      media_links = '[]'::jsonb, standing = 'active', dietary = null, meal_pref = null,
      source = 'erased', import_ref = null
    where a.id = p_actor;
  else
    delete from public.actors a where a.id = p_actor;
  end if;

  perform public._audit_write('actor.erase', 'actors', p_actor::text, jsonb_build_object('name', nm));
end $$;

-- ------------------------------------------------------------------------------- 3. no direct actor delete
drop policy if exists actors_delete on public.actors;
revoke delete on public.actors from authenticated;

-- ------------------------------------------------------------------------------- 4. gender identity
drop view if exists public.identity;
drop policy if exists actor_identity_read   on public.actor_identity;
drop policy if exists actor_identity_insert on public.actor_identity;
drop policy if exists actor_identity_update on public.actor_identity;
drop policy if exists actor_identity_delete on public.actor_identity;
revoke all on public.actor_identity from anon, authenticated;

create or replace function public.reveal_identity(p_actor uuid) returns table(gender_identity text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm('see_gender_identity') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  perform public._audit_write('identity.view', 'actor_identity', p_actor::text, '{}'::jsonb);
  return query select i.gender_identity from public.actor_identity i where i.actor_id = p_actor;
end $$;

-- Blank clears it.
create or replace function public.set_identity(p_actor uuid, p_gender_identity text) returns void
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_gender_identity, '')), '');
begin
  if not public.has_perm('see_gender_identity') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.actors a where a.id = p_actor) then
    raise exception 'No such actor.' using errcode = '22023';
  end if;
  if v is null then
    delete from public.actor_identity i where i.actor_id = p_actor;
  else
    insert into public.actor_identity as i (actor_id, gender_identity) values (p_actor, v)
    on conflict (actor_id) do update set gender_identity = excluded.gender_identity;
  end if;
  perform public._audit_write('identity.edit', 'actor_identity', p_actor::text, jsonb_build_object('set', v is not null));
end $$;

revoke execute on function public.reveal_identity(uuid)   from public, anon;
revoke execute on function public.set_identity(uuid, text) from public, anon;
grant  execute on function public.reveal_identity(uuid)   to authenticated;
grant  execute on function public.set_identity(uuid, text) to authenticated;

-- ------------------------------------------------------------------------------- 5. settings stamp
create or replace function public.settings_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.last_backup_by := (select auth.uid());
  return new;
end $$;
revoke execute on function public.settings_stamp() from public, anon, authenticated;
create trigger settings_stamp before update on public.settings
  for each row execute function public.settings_stamp();

-- ------------------------------------------------------------------------------- 6. keep one manager
-- Refuses any change that would leave no active person whose role grants manage_people.
-- (Renaming the admin role's key may be refused too; change its label instead.)
create or replace function public._other_manager_exists(p_skip_profile uuid, p_skip_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles pr
    join public.role_permissions rp on rp.role = pr.role and rp.perm = 'manage_people'
    where pr.active
      and (p_skip_profile is null or pr.id <> p_skip_profile)
      and (p_skip_role is null or pr.role <> p_skip_role)
  );
$$;

create or replace function public.keep_a_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
declare was_manager boolean; still_manager boolean;
begin
  if tg_table_name = 'profiles' then
    was_manager := old.active and exists (select 1 from public.role_permissions rp where rp.role = old.role and rp.perm = 'manage_people');
    if not was_manager then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
    if tg_op = 'UPDATE' then
      still_manager := new.active and exists (select 1 from public.role_permissions rp where rp.role = new.role and rp.perm = 'manage_people');
      if still_manager then return new; end if;
    end if;
    if not public._other_manager_exists(old.id, null) then
      raise exception 'This is the last active person who can manage people. Give someone else that permission first.'
        using errcode = '55000';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- role_permissions
  if old.perm = 'manage_people'
     and (tg_op = 'DELETE' or new.perm <> 'manage_people' or new.role <> old.role) then
    if not public._other_manager_exists(null, old.role) then
      raise exception 'Removing manage_people from this role would leave nobody who can manage people.'
        using errcode = '55000';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public._other_manager_exists(uuid, text) from public, anon, authenticated;
revoke execute on function public.keep_a_manager()                  from public, anon, authenticated;

create trigger profiles_keep_a_manager before update or delete on public.profiles
  for each row execute function public.keep_a_manager();
create trigger role_permissions_keep_a_manager before update or delete on public.role_permissions
  for each row execute function public.keep_a_manager();
-- Deleting a role cascades to role_permissions, which the trigger above checks.
