-- Cassey 006: people and privacy, plus items held over from earlier reviews. Run after 005-backup.sql.
--  1. Keep-a-manager guard (004) takes a transaction lock first, so two admins demoting each other at the
--     same moment can't leave nobody who can manage people.
--  2. audit(): action names with control characters, unusual (non-space) Unicode spaces, the soft hyphen or
--     invisible direction and format marks are refused.
--  3. settings: a backup time sent by the app is replaced with the server's own time (the computer's clock is
--     ignored, so 005's future check can't refuse a real backup), and last_backup_by is stamped only when the
--     backup time changes.
--  4. protected_summary(): the last four digits of the account and whether a NIC and an account are on file.
--     Needs see_bank_id. Not audited: it never returns a full number.
--  5. grades.reviewer and actor_notes.author are stamped from the signed-in person's profile when a row is
--     added (whatever the app sends), and can't be changed afterwards.
--  6. actors.import_ref is unique when it is filled in.
--  7. Headshots: staff may remove a file that is no longer any actor's current headshot, inside that actor's
--     folder (the app does this right after replacing a headshot). Removing current headshots still needs
--     'delete' (003). Erasing an actor: the app removes their files through the Storage API, then calls
--     erase_actor (002/004).
--  8. ping(): returns 1 and reads nothing. Signed-out callers may run it, so the daily keep-alive job
--     (publishable key only) has something harmless to call. Tables stay closed to anon.
--
-- 'actor.export' (the app's Export my data) is written through audit(): its name is not reserved, so no new
-- function is needed for it. Every function here: search_path '', fully qualified names, not callable by anon.

-- ------------------------------------------------------------------------------- 1. keep a manager
create or replace function public.keep_a_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
declare was_manager boolean; still_manager boolean;
begin
  -- one change to managers at a time: a second admin's change waits here until the first commits,
  -- then sees it (each statement reads fresh data under read committed)
  perform pg_catalog.pg_advisory_xact_lock(4021006);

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
revoke execute on function public.keep_a_manager() from public, anon, authenticated;

-- ------------------------------------------------------------------------------- 2. audit()
-- 004's definition, plus the hidden-character check.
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
  -- control characters (tab and new line included), every Unicode space except the plain one, the soft hyphen,
  -- and the invisible direction and format marks
  if $1 ~ '[\x01-\x1f\x7f-\x9f\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2069\u3000\ufeff]' then
    raise exception 'An audit action can''t contain hidden characters.' using errcode = '22023';
  end if;
  -- actions written by the database itself cannot be forged from the app
  if a like 'protected.%' or a like 'backup.%' or a like 'identity.%'
     or a in ('standing.decide','actor.erase','people.change','permission.change') then
    raise exception 'That audit action is reserved.' using errcode = '42501';
  end if;
  perform public._audit_write(btrim($1), $2, $3, $4);
end $$;
revoke execute on function public.audit(text, text, text, jsonb) from public, anon;
grant  execute on function public.audit(text, text, text, jsonb) to authenticated;

-- ------------------------------------------------------------------------------- 3. settings
-- security invoker on purpose (as 004's standing guard): current_user is then the real caller.
-- The trigger is renamed settings_backup_stamp so it runs before settings_no_future (005): triggers of the
-- same kind run in name order.
create or replace function public.settings_stamp() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.last_backup_at is distinct from old.last_backup_at then
    if current_user in ('authenticated', 'anon') then
      new.last_backup_at := now();   -- the server's clock, not the computer's
    end if;
  end if;
  if new.last_backup_at is distinct from old.last_backup_at then
    new.last_backup_by := (select auth.uid());
  else
    new.last_backup_by := old.last_backup_by;   -- only a backup changes who made the last one
  end if;
  return new;
end $$;
revoke execute on function public.settings_stamp() from public, anon, authenticated;
drop trigger if exists settings_stamp on public.settings;
drop trigger if exists settings_backup_stamp on public.settings;
create trigger settings_backup_stamp before update on public.settings
  for each row execute function public.settings_stamp();

-- ------------------------------------------------------------------------------- 4. protected_summary
create or replace function public.protected_summary(p_actor uuid)
returns table(bank_account_last4 text, has_nic boolean, has_account boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm('see_bank_id') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select ap.bank_account_last4, ap.nic_enc is not null, ap.bank_account_enc is not null
    from public.actor_protected ap where ap.actor_id = p_actor;
end $$;
revoke execute on function public.protected_summary(uuid) from public, anon;
grant  execute on function public.protected_summary(uuid) to authenticated;

-- ------------------------------------------------------------------------------- 5. who wrote a grade or note
-- security invoker: the owner (backup_import, the SQL editor) keeps the stored names; signed-in people get
-- their own profile name, and can't change it later.
create or replace function public.stamp_writer() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare who text;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    select coalesce(nullif(btrim(p.name), ''), p.email) into who
    from public.profiles p where p.id = (select auth.uid());
    if tg_table_name = 'grades' then new.reviewer := who; else new.author := who; end if;
    return new;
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
drop trigger if exists grades_stamp_writer on public.grades;
drop trigger if exists actor_notes_stamp_writer on public.actor_notes;
create trigger grades_stamp_writer before insert or update on public.grades
  for each row execute function public.stamp_writer();
create trigger actor_notes_stamp_writer before insert or update on public.actor_notes
  for each row execute function public.stamp_writer();

-- ------------------------------------------------------------------------------- 6. import_ref unique
-- If this fails, two actors share an import reference: find them with
--   select import_ref, count(*) from public.actors where import_ref is not null group by 1 having count(*) > 1;
create unique index if not exists actors_import_ref_key on public.actors(import_ref) where import_ref is not null;

-- ------------------------------------------------------------------------------- 7. replaced headshots
-- A file inside an actor's folder that is not that actor's current headshot. The actors lookups run with the
-- caller's rights (staff read actors).
drop policy if exists cassey_headshots_delete_replaced on storage.objects;
create policy cassey_headshots_delete_replaced on storage.objects for delete to authenticated
  using (bucket_id = 'headshots' and (select public.is_staff())
         and exists (select 1 from public.actors a
                     where a.id::text = (storage.foldername(objects.name))[1]
                       and a.headshot_path is distinct from objects.name));

-- ------------------------------------------------------------------------------- 8. keep-alive ping
create or replace function public.ping() returns int
language sql security invoker stable set search_path = '' as $$ select 1 $$;
revoke execute on function public.ping() from public;
grant  execute on function public.ping() to anon, authenticated;
