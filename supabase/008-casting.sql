-- Cassey 008: productions, casting and messages (part 1b). Run after 007-final-review.sql.
--  1. productions: client, producer, director, casting director, and a fixed list of statuses. Past productions
--     ('past', or no status) become 'wrapped'.
--  2. New tables: production_days, production_roles, role_days, casting_days, casting_checks, casting_events,
--     casting_snoozes, messages, templates, costume_photos.
--  3. castings: a role, a fixed list of stages, who moved the actor and when, why they left, and tape details.
--     Castings with no stage become 'wrapped'.
--  4. Rules kept by triggers. A signed-in person can't change a stage directly, only through move_casting. A new
--     casting starts as 'shortlisted'; past work (no role, in a wrapped production) may start as 'wrapped'. Adding
--     a Do not cast actor, or giving one a role, needs decide_dnc. A role, a day and a casting always
--     belong to the same production.
--     If a day's date, call time or place changes, a role gains or loses a day, or an actor is given another role,
--     the 'location' check is cleared for the actors it affects. production_days.details_changed_at keeps when a day's
--     details last changed, and messages.details_as_of which of its details a message gave. So shoot details for
--     one day don't tick 'location' again while another changed day is still to be sent. The same changes also end a
--     put-off of the shoot details (casting_snoozes, what = 'details'), whether or not there was a tick to clear: it was
--     pressed before the change, and would hide it until the next day. Other put-offs stay.
--  5. move_casting(): the only way to change a stage. It records who, when, and which checks were missing. A Do not
--     cast actor can be moved to 'not_selected' or 'wrapped' by any staff member; any other step needs decide_dnc.
--  6. audit(): 'casting.early_ready' and 'production.delete' are reserved.
--  7. Rights and row-level security. Staff read and write; most deletes need the 'delete' permission, but any staff
--     member may remove a day nobody has answered or been messaged about, or a role with no actors. Templates need
--     edit_templates to change, and the money template needs see_fees to read.
--  8. The private 'costumes' storage bucket.
--  9. The nine message templates.
--  10. actors.known_as: the name an actor goes by, for the greeting in messages. Spaces are tidied, blank becomes null,
--     and it has at most 60 characters. Read and changed under the same rules as the rest of the actor.
-- Trigger functions that test current_user are security invoker on purpose (as in 004): current_user is then the
-- real caller. The security-definer functions, a restore and the SQL editor run as the owner, and what they write
-- is kept as sent.
-- Every function: search_path '', fully qualified names, not callable by anon. Permission failures raise 42501;
-- bad input raises 22023; a move from an out-of-date step raises PT409, which the API returns as HTTP 409. (Not
-- 40001: the API layer may retry that one.)

-- ------------------------------------------------------------------------------- 1. productions
alter table public.productions
  add column client              text,
  add column producer_id         uuid references public.team_contacts(id) on delete set null,
  add column director_id         uuid references public.team_contacts(id) on delete set null,
  add column casting_director_id uuid references public.team_contacts(id) on delete set null;

update public.productions set status = 'wrapped' where status is null or status = 'past';

-- any other old value stops here with an error, and nothing in this file is kept
alter table public.productions
  alter column status set default 'planning',
  alter column status set not null,
  add constraint productions_status_check check (status in ('planning','casting','shooting','wrapped','cancelled'));

-- ------------------------------------------------------------------------------- 2. new tables
create table public.production_days (
  id            uuid primary key default gen_random_uuid(),
  production_id uuid not null references public.productions(id) on delete cascade,
  kind          text not null check (kind in ('shoot','rehearsal')),
  date          date not null,
  call_time     time,
  hours         numeric check (hours is null or (hours > 0 and hours <= 24)),
  location_id   uuid references public.locations(id) on delete set null,
  location_ok   boolean not null default false,   -- the place is available: ticked by hand
  note          text,
  details_changed_at timestamptz,   -- when the date, call time or place last changed since the day was added: the database sets it
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.production_roles (
  id            uuid primary key default gen_random_uuid(),
  production_id uuid not null references public.productions(id) on delete cascade,
  name          text not null,
  description   text,
  tier          text check (tier is null or tier in ('lead','small','veteran')),
  age_min       int check (age_min is null or age_min between 0 and 120),
  age_max       int check (age_max is null or age_max between 0 and 120),
  plays         text[] not null default '{}' check (plays <@ array['male','female','any','other']::text[]),
  languages     text[] not null default '{}',
  look          text,
  costume       text,
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (age_min is null or age_max is null or age_min <= age_max)
);

-- which days a role is needed
create table public.role_days (
  role_id uuid not null references public.production_roles(id) on delete cascade,
  day_id  uuid not null references public.production_days(id) on delete cascade,
  primary key (role_id, day_id)
);

-- ------------------------------------------------------------------------------- 3. castings
-- Deleting a role that still has actors on it is refused (move or remove them first). Deleting the whole
-- production removes both.
alter table public.castings
  add column role_id       uuid references public.production_roles(id),
  add column stage_at      timestamptz,   -- null on past work from before this file: nobody recorded it
  add column stage_by      uuid references public.profiles(id) on delete set null,
  add column leave_reason  text,
  add column tape_due      date,
  add column tape_link     text,
  add column tape_received boolean not null default false;

update public.castings set stage = 'wrapped' where stage is null;

alter table public.castings
  alter column stage set default 'shortlisted',
  alter column stage set not null,
  add constraint castings_stage_check check (stage in ('shortlisted','contacted','auditioning','selected',
    'confirmed','ready','wrapped','not_selected')),
  add constraint castings_leave_reason_check check (leave_reason is null
    or leave_reason in ('not_chosen','declined','unavailable','dropped_out'));

create unique index castings_actor_role_key on public.castings(actor_id, role_id) where role_id is not null;

-- an actor's answer for each day
create table public.casting_days (
  casting_id uuid not null references public.castings(id) on delete cascade,
  day_id     uuid not null references public.production_days(id) on delete cascade,
  answer     text not null check (answer in ('yes','no','unsure')),
  primary key (casting_id, day_id)
);

-- the coordinator's checks: a row means ticked
create table public.casting_checks (
  casting_id uuid not null references public.castings(id) on delete cascade,
  item       text not null check (item in ('meal','payment','costume','location')),
  done_by    uuid references public.profiles(id) on delete set null,
  done_at    timestamptz not null default now(),
  primary key (casting_id, item)
);

-- every move, written only by move_casting
create table public.casting_events (
  id         uuid primary key default gen_random_uuid(),
  casting_id uuid not null references public.castings(id) on delete cascade,
  from_stage text,
  to_stage   text not null,
  missing    text[] not null default '{}',   -- the checks still missing on an early move to ready
  reason     text,
  by_user    uuid references public.profiles(id) on delete set null,
  at         timestamptz not null default now()
);

-- a to-do row put off until a date
create table public.casting_snoozes (
  casting_id uuid not null references public.castings(id) on delete cascade,
  what       text not null,   -- which need, as in C.todo (logic.js); 'details' is the one a change to a day ends
  until      date not null,
  primary key (casting_id, what)
);

create table public.templates (
  key           text primary key,
  label         text not null,
  subject       text not null default '',
  body          text not null default '',
  body_guardian text not null default '',
  money         boolean not null default false,   -- needs see_fees to read
  updated_at    timestamptz not null default now(),
  updated_by    uuid references public.profiles(id) on delete set null
);

-- which message was sent, by whom and when. Never the text. It stays with the actor if the casting or day goes.
create table public.messages (
  id           uuid primary key default gen_random_uuid(),
  actor_id     uuid not null references public.actors(id) on delete cascade,
  casting_id   uuid references public.castings(id) on delete set null,
  day_id       uuid references public.production_days(id) on delete set null,
  template_key text not null references public.templates(key),
  channel      text not null check (channel in ('whatsapp','email')),
  to_guardian  boolean not null default false,
  details_as_of timestamptz,   -- shoot details: the day's details_changed_at when the message was opened, so what it said
  sent_by      uuid references public.profiles(id) on delete set null,
  sent_at      timestamptz not null default now()
);

-- pictures of an actor's own clothes; the files are in the 'costumes' bucket
create table public.costume_photos (
  id         uuid primary key default gen_random_uuid(),
  casting_id uuid not null references public.castings(id) on delete cascade,
  path       text not null unique,
  chosen     boolean not null default false,
  created_at timestamptz not null default now()
);

create trigger production_days_touch before update on public.production_days
  for each row execute function public.touch();
create trigger production_roles_touch before update on public.production_roles
  for each row execute function public.touch();

create index productions_producer_idx         on public.productions(producer_id);
create index productions_director_idx         on public.productions(director_id);
create index productions_casting_director_idx on public.productions(casting_director_id);
create index production_days_production_idx   on public.production_days(production_id);
create index production_days_location_idx     on public.production_days(location_id);
create index production_roles_production_idx  on public.production_roles(production_id);
create index role_days_day_idx                on public.role_days(day_id);
create index castings_role_idx                on public.castings(role_id);
create index castings_stage_by_idx            on public.castings(stage_by);
create index casting_days_day_idx             on public.casting_days(day_id);
create index casting_checks_done_by_idx       on public.casting_checks(done_by);
create index casting_events_casting_idx       on public.casting_events(casting_id);
create index casting_events_by_user_idx       on public.casting_events(by_user);
create index templates_updated_by_idx         on public.templates(updated_by);
create index messages_actor_idx               on public.messages(actor_id);
create index messages_casting_idx             on public.messages(casting_id);
create index messages_day_idx                 on public.messages(day_id);
create index messages_template_idx            on public.messages(template_key);
create index messages_sent_by_idx             on public.messages(sent_by);
create index costume_photos_casting_idx       on public.costume_photos(casting_id);

-- ------------------------------------------------------------------------------- 4. triggers
-- castings: what a signed-in person may add or change, then (for everyone) the role's production.
create or replace function public.castings_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if not public.is_staff() then
      raise exception 'Not allowed.' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      if new.stage is distinct from 'shortlisted' then
        -- past work, as the spreadsheet import records it
        if not (new.stage is not distinct from 'wrapped' and new.role_id is null
                and exists (select 1 from public.productions p where p.id = new.production_id and p.status = 'wrapped')) then
          raise exception 'New actors start as Shortlisted.' using errcode = '42501';
        end if;
      end if;
      if exists (select 1 from public.actors a where a.id = new.actor_id and a.standing = 'dnc')
         and not public.has_perm('decide_dnc') then
        raise exception 'This actor is marked Do not cast. Check with a producer first.' using errcode = '42501';
      end if;
      new.stage_at := now();
      new.stage_by := (select auth.uid());
      new.leave_reason := null;
    else
      if new.stage is distinct from old.stage or new.stage_at is distinct from old.stage_at
         or new.stage_by is distinct from old.stage_by or new.leave_reason is distinct from old.leave_reason then
        raise exception 'An actor''s step is changed with move_casting.' using errcode = '42501';
      end if;
      -- otherwise the rules for adding an actor could be walked around
      if new.actor_id is distinct from old.actor_id or new.production_id is distinct from old.production_id then
        raise exception 'A casting can''t be given to another actor or production. Add a new one.' using errcode = '42501';
      end if;
      -- giving past work a role puts the actor on a board, so it follows the same rule as adding them
      if new.role_id is not null and new.role_id is distinct from old.role_id
         and exists (select 1 from public.actors a where a.id = new.actor_id and a.standing = 'dnc')
         and not public.has_perm('decide_dnc') then
        raise exception 'This actor is marked Do not cast. Check with a producer first.' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.role_id is not null
     and not exists (select 1 from public.production_roles r where r.id = new.role_id and r.production_id = new.production_id) then
    raise exception 'That role is in another production.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger castings_guard before insert or update on public.castings
  for each row execute function public.castings_guard();

-- Another role may be needed on other days, so its actor must be told again. Security invoker: any staff member may
-- remove a check or a put-off. What the owner writes clears nothing.
create or replace function public.castings_role_changed() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    delete from public.casting_checks k where k.casting_id = new.id and k.item = 'location';
    delete from public.casting_snoozes s where s.casting_id = new.id and s.what = 'details';
  end if;
  return null;
end $$;
create trigger castings_role_changed after update on public.castings
  for each row when (old.role_id is distinct from new.role_id)
  execute function public.castings_role_changed();

-- role_days and casting_days: the day must be in the same production
create or replace function public.same_production_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare same boolean;
begin
  if current_user in ('authenticated', 'anon') and not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if tg_table_name = 'role_days' then
    select exists (select 1 from public.production_roles r
                   join public.production_days d on d.production_id = r.production_id
                   where r.id = new.role_id and d.id = new.day_id) into same;
  else
    select exists (select 1 from public.castings c
                   join public.production_days d on d.production_id = c.production_id
                   where c.id = new.casting_id and d.id = new.day_id) into same;
  end if;
  if not same then
    raise exception 'That day is in another production.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger role_days_guard before insert or update on public.role_days
  for each row execute function public.same_production_guard();
create trigger casting_days_guard before insert or update on public.casting_days
  for each row execute function public.same_production_guard();

-- and a day or role stays in its production, so those pairs stay right
create or replace function public.production_fixed() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'A day or role can''t be moved to another production. Add a new one.' using errcode = '22023';
end $$;
create trigger production_days_fixed before update on public.production_days
  for each row when (old.production_id is distinct from new.production_id)
  execute function public.production_fixed();
create trigger production_roles_fixed before update on public.production_roles
  for each row when (old.production_id is distinct from new.production_id)
  execute function public.production_fixed();

-- who ticked a check, and when
create or replace function public.casting_checks_stamp() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.done_by := (select auth.uid());
    new.done_at := now();
  end if;
  return new;
end $$;
create trigger casting_checks_stamp before insert or update on public.casting_checks
  for each row execute function public.casting_checks_stamp();

-- who sent a message, and when. The casting must be this actor's, and the day in its production.
create or replace function public.messages_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if new.day_id is not null and new.casting_id is null then
    raise exception 'A message about a day needs a casting.' using errcode = '22023';
  end if;
  if new.casting_id is not null then
    if not exists (select 1 from public.castings c where c.id = new.casting_id and c.actor_id = new.actor_id) then
      raise exception 'That casting is for another actor.' using errcode = '22023';
    end if;
    if new.day_id is not null
       and not exists (select 1 from public.castings c
                       join public.production_days d on d.production_id = c.production_id
                       where c.id = new.casting_id and d.id = new.day_id) then
      raise exception 'That day is in another production.' using errcode = '22023';
    end if;
  end if;
  new.sent_by := (select auth.uid());
  new.sent_at := now();
  return new;
end $$;
create trigger messages_guard before insert on public.messages
  for each row execute function public.messages_guard();

-- Shoot details sent: the location check is ticked, unless the actor is still waiting for the details of a day to come
-- (today counts, in Sri Lanka). That is a day whose details have changed since the message about it was opened, or, once
-- they had been told about any day before this message, a day they have never been sent. The first message ticks it
-- on its own, and the app names the other days. C.detailsOwed (logic.js) is the same rule. A message about a day that was
-- deleted has no day any more, so it still counts as told, and holds nothing up.
-- Security invoker: any staff member may add a check, and casting_checks_stamp names them. A restore (the owner) adds
-- old messages without ticking anything, because the check may have been cleared since.
create or replace function public.messages_tick_location() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Colombo')::date;
begin
  if current_user not in ('authenticated', 'anon') then return null; end if;
  -- waits for a change to one of these days being saved at this moment, and holds back the next one: otherwise the tick
  -- could be added just after that change had cleared it
  perform 1 from public.production_days d
  where d.date >= v_today
    and d.id in (select rd.day_id from public.role_days rd join public.castings c on c.role_id = rd.role_id where c.id = new.casting_id)
  order by d.id for share;
  if exists (
    select 1 from public.castings c
    join public.role_days rd on rd.role_id = c.role_id
    join public.production_days d on d.id = rd.day_id
    where c.id = new.casting_id and d.date >= v_today
      and not exists (select 1 from public.messages m where m.casting_id = c.id and m.template_key = 'shoot_details'
                      and m.day_id = d.id and m.details_as_of is not distinct from d.details_changed_at)
      and exists (select 1 from public.messages m where m.casting_id = c.id and m.template_key = 'shoot_details'
                  and (m.id <> new.id or m.day_id = d.id))
  ) then return null; end if;
  insert into public.casting_checks (casting_id, item) values (new.casting_id, 'location')
  on conflict (casting_id, item) do nothing;
  return null;
end $$;
create trigger messages_tick_location after insert on public.messages
  for each row when (new.template_key = 'shoot_details' and new.casting_id is not null)
  execute function public.messages_tick_location();

-- When a day's details last changed. Kept by the database: what a signed-in person sends is ignored, and a restore (the
-- owner) puts back what the backup had. Not now(): two changes in one transaction are two changes.
create or replace function public.production_days_details() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if current_user in ('authenticated', 'anon') then new.details_changed_at := null; end if;
  elsif old.date is distinct from new.date or old.call_time is distinct from new.call_time
        or old.location_id is distinct from new.location_id then
    new.details_changed_at := clock_timestamp();
  elsif current_user in ('authenticated', 'anon') then
    new.details_changed_at := old.details_changed_at;
  end if;
  return new;
end $$;
create trigger production_days_details before insert or update on public.production_days
  for each row execute function public.production_days_details();

-- A day's date, call time or place changed: the actors needed that day must be told again. Security definer, so
-- it clears the checks whoever made the change (including a deleted location, which empties location_id).
create or replace function public.production_days_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.casting_checks k
  using public.castings c, public.role_days rd
  where k.item = 'location' and k.casting_id = c.id and rd.role_id = c.role_id and rd.day_id = new.id;
  delete from public.casting_snoozes s
  using public.castings c, public.role_days rd
  where s.what = 'details' and s.casting_id = c.id and rd.role_id = c.role_id and rd.day_id = new.id;
  return null;
end $$;
create trigger production_days_changed after update on public.production_days
  for each row when (old.date is distinct from new.date or old.call_time is distinct from new.call_time
                     or old.location_id is distinct from new.location_id)
  execute function public.production_days_changed();

-- the same when the place itself has a new address or map link: that changes the details of every day there
create or replace function public.locations_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.production_days d set details_changed_at = clock_timestamp() where d.location_id = new.id;
  delete from public.casting_checks k
  using public.castings c, public.role_days rd, public.production_days d
  where k.item = 'location' and k.casting_id = c.id and rd.role_id = c.role_id and rd.day_id = d.id
    and d.location_id = new.id;
  delete from public.casting_snoozes s
  using public.castings c, public.role_days rd, public.production_days d
  where s.what = 'details' and s.casting_id = c.id and rd.role_id = c.role_id and rd.day_id = d.id
    and d.location_id = new.id;
  return null;
end $$;
create trigger locations_changed after update on public.locations
  for each row when (old.address is distinct from new.address or old.map_link is distinct from new.map_link)
  execute function public.locations_changed();

-- A role is needed on another day: its actors must be told about it. Security invoker:
-- any staff member may remove a check or a put-off. A restore (the owner) clears nothing, so those it puts back stay.
create or replace function public.role_days_added() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return null; end if;
  if tg_op = 'UPDATE' then
    if new.role_id = old.role_id and new.day_id = old.day_id then return null; end if;
  end if;
  delete from public.casting_checks k
  using public.castings c
  where k.item = 'location' and k.casting_id = c.id and c.role_id = new.role_id;
  delete from public.casting_snoozes s
  using public.castings c
  where s.what = 'details' and s.casting_id = c.id and c.role_id = new.role_id;
  return null;
end $$;
create trigger role_days_added after insert or update on public.role_days
  for each row execute function public.role_days_added();

-- A role is no longer needed on a day, or the day was deleted: its actors must be told that too. Security definer, and no
-- test of current_user: deleting a day removes its rows here by foreign key, as the owner. Deleting a production does
-- too, and then the checks are going anyway. A role with actors can't be deleted. Erase and restore remove no rows here.
create or replace function public.role_days_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.role_id = old.role_id and new.day_id = old.day_id then return null; end if;
  end if;
  delete from public.casting_checks k
  using public.castings c
  where k.item = 'location' and k.casting_id = c.id and c.role_id = old.role_id;
  delete from public.casting_snoozes s
  using public.castings c
  where s.what = 'details' and s.casting_id = c.id and c.role_id = old.role_id;
  return null;
end $$;
create trigger role_days_removed after update or delete on public.role_days
  for each row execute function public.role_days_removed();

-- templates: who changed the wording, and when. A template's key and money mark are fixed.
create or replace function public.templates_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.key is distinct from old.key or new.money is distinct from old.money then
      raise exception 'Only a template''s wording can be changed.' using errcode = '42501';
    end if;
    new.updated_by := (select auth.uid());
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger templates_guard before update on public.templates
  for each row execute function public.templates_guard();

-- deleting a production is recorded
create or replace function public.productions_delete_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public._audit_write('production.delete', 'productions', old.id::text, jsonb_build_object('title', old.title));
  return null;
end $$;
create trigger productions_delete_audit after delete on public.productions
  for each row execute function public.productions_delete_audit();

revoke execute on function public.castings_guard()           from public, anon, authenticated;
revoke execute on function public.castings_role_changed()    from public, anon, authenticated;
revoke execute on function public.same_production_guard()    from public, anon, authenticated;
revoke execute on function public.production_fixed()         from public, anon, authenticated;
revoke execute on function public.casting_checks_stamp()     from public, anon, authenticated;
revoke execute on function public.messages_guard()           from public, anon, authenticated;
revoke execute on function public.messages_tick_location()   from public, anon, authenticated;
revoke execute on function public.production_days_details()  from public, anon, authenticated;
revoke execute on function public.production_days_changed()  from public, anon, authenticated;
revoke execute on function public.locations_changed()        from public, anon, authenticated;
revoke execute on function public.role_days_added()          from public, anon, authenticated;
revoke execute on function public.role_days_removed()        from public, anon, authenticated;
revoke execute on function public.templates_guard()          from public, anon, authenticated;
revoke execute on function public.productions_delete_audit() from public, anon, authenticated;

-- ------------------------------------------------------------------------------- 5. move_casting
-- Moves an actor from the step the screen showed (p_from) to another. Returns the checks still missing, which are
-- worked out only for 'ready'. If any are missing and p_anyway isn't true, nothing moves.
create or replace function public.move_casting(p_casting uuid, p_from text, p_to text, p_reason text, p_anyway boolean)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  v_stage   text;
  v_missing text[] := '{}';
  v_reason  text;
begin
  if not public.is_staff() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_to is null or p_to not in ('shortlisted','contacted','auditioning','selected','confirmed','ready','wrapped','not_selected') then
    raise exception 'Unknown step.' using errcode = '22023';
  end if;
  if p_to = 'not_selected' then
    if p_reason is null or p_reason not in ('not_chosen','declined','unavailable','dropped_out') then
      raise exception 'Choose why they''re not selected.' using errcode = '22023';
    end if;
    v_reason := p_reason;
  end if;

  -- a second person moving the same actor waits here, then sees the first person's change
  select c.stage into v_stage from public.castings c where c.id = p_casting for update;
  if not found then
    raise exception 'No such casting.' using errcode = '22023';
  end if;
  if v_stage is distinct from p_from then
    raise exception 'Someone else moved this actor. Check the board and try again.' using errcode = 'PT409';
  end if;
  if p_to not in ('not_selected','wrapped')
     and exists (select 1 from public.castings c join public.actors a on a.id = c.actor_id
                 where c.id = p_casting and a.standing = 'dnc')
     and not public.has_perm('decide_dnc') then
    raise exception 'This actor is marked Do not cast. Check with a producer first.' using errcode = '42501';
  end if;
  if p_to = v_stage then
    raise exception 'The actor is already at that step.' using errcode = '22023';
  end if;

  if p_to = 'ready' then
    select coalesce(array_agg(i.item order by i.n), '{}') into v_missing
    from unnest(array['meal','payment','costume','location']) with ordinality as i(item, n)
    where not exists (select 1 from public.casting_checks k where k.casting_id = p_casting and k.item = i.item);
    if cardinality(v_missing) > 0 and not coalesce(p_anyway, false) then
      return v_missing;
    end if;
  end if;

  update public.castings c set stage = p_to, stage_at = now(), stage_by = (select auth.uid()), leave_reason = v_reason
  where c.id = p_casting;
  insert into public.casting_events (casting_id, from_stage, to_stage, missing, reason, by_user)
  values (p_casting, v_stage, p_to, v_missing, v_reason, (select auth.uid()));
  if cardinality(v_missing) > 0 then
    perform public._audit_write('casting.early_ready', 'castings', p_casting::text,
      jsonb_build_object('from', v_stage, 'missing', to_jsonb(v_missing)));
  end if;
  return v_missing;
end $$;
revoke execute on function public.move_casting(uuid, text, text, text, boolean) from public, anon;
grant  execute on function public.move_casting(uuid, text, text, text, boolean) to authenticated;

-- ------------------------------------------------------------------------------- 6. audit()
-- 007's definition, plus the two new reserved names.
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
     or a in ('standing.decide','actor.erase','people.change','people.rename','permission.change',
              'casting.early_ready','production.delete') then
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
revoke execute on function public.audit(text, text, text, jsonb) from public, anon;
grant  execute on function public.audit(text, text, text, jsonb) to authenticated;

-- ------------------------------------------------------------------------------- 7. rights and row-level security
-- Rights are given one by one, so nothing depends on the project's default grants. Row-level security decides the rest.
revoke all on public.production_days, public.production_roles, public.role_days, public.casting_days,
  public.casting_checks, public.casting_events, public.casting_snoozes, public.messages, public.templates,
  public.costume_photos from anon, authenticated;
grant select, insert, update, delete on public.production_days, public.production_roles, public.role_days,
  public.casting_days, public.casting_checks, public.casting_snoozes, public.costume_photos to authenticated;
grant select, insert, delete on public.messages       to authenticated;   -- a sent message never changes
grant select, update         on public.templates      to authenticated;
grant select                 on public.casting_events to authenticated;   -- written by move_casting only

alter table public.production_days  enable row level security;
alter table public.production_roles enable row level security;
alter table public.role_days        enable row level security;
alter table public.casting_days     enable row level security;
alter table public.casting_checks   enable row level security;
alter table public.casting_events   enable row level security;
alter table public.casting_snoozes  enable row level security;
alter table public.messages         enable row level security;
alter table public.templates        enable row level security;
alter table public.costume_photos   enable row level security;

-- Staff read, insert and update, as 002. Any staff member may also remove the rows the board switches on and off.
do $$
declare t text;
begin
  foreach t in array array['production_days','production_roles','role_days','casting_days','casting_checks',
    'casting_snoozes','costume_photos']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_staff()))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_staff()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', t || '_update', t);
    if t not in ('production_days','production_roles') then
      execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_staff()))', t || '_delete', t);
    end if;
  end loop;
end $$;

-- A day or role added by mistake can be removed by any staff member while nothing hangs on it. Otherwise it needs
-- 'delete', and a role with actors on it is refused by its foreign key even then. The look-ups run with the caller's
-- rights: staff read every row of these tables, and none of their policies looks back at days or roles.
create policy production_days_delete on public.production_days for delete to authenticated
  using ((select public.has_perm('delete'))
         or ((select public.is_staff())
             and not exists (select 1 from public.casting_days cd where cd.day_id = production_days.id)
             and not exists (select 1 from public.messages m where m.day_id = production_days.id)));
create policy production_roles_delete on public.production_roles for delete to authenticated
  using ((select public.has_perm('delete'))
         or ((select public.is_staff())
             and not exists (select 1 from public.castings c where c.role_id = production_roles.id)));

create policy casting_events_read on public.casting_events for select to authenticated
  using ((select public.is_staff()));

create policy messages_read on public.messages for select to authenticated
  using ((select public.is_staff()));
create policy messages_insert on public.messages for insert to authenticated
  with check ((select public.is_staff()));
create policy messages_delete on public.messages for delete to authenticated
  using ((select public.has_perm('delete')));

create policy templates_read on public.templates for select to authenticated
  using ((select public.is_staff()) and (not money or (select public.has_perm('see_fees'))));
create policy templates_update on public.templates for update to authenticated
  using ((select public.has_perm('edit_templates')) and (not money or (select public.has_perm('see_fees'))))
  with check ((select public.has_perm('edit_templates')) and (not money or (select public.has_perm('see_fees'))));

-- ------------------------------------------------------------------------------- 8. costume photos
-- Private, like headshots: shown through short-lived signed links only. Staff add, read and remove.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('costumes', 'costumes', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists cassey_costumes_read   on storage.objects;
drop policy if exists cassey_costumes_insert on storage.objects;
drop policy if exists cassey_costumes_delete on storage.objects;

create policy cassey_costumes_read on storage.objects for select to authenticated
  using (bucket_id = 'costumes' and (select public.is_staff()));
create policy cassey_costumes_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'costumes' and (select public.is_staff()));
create policy cassey_costumes_delete on storage.objects for delete to authenticated
  using (bucket_id = 'costumes' and (select public.is_staff()));

-- ------------------------------------------------------------------------------- 9. message templates
-- Filled in by the app: [Name] is whoever receives the message, [Actor] is the actor. The others are [Your name]
-- [Character] [Production] [Date] [Day] [Call time] [Location] [Location link] [Duration] [Costume] [Tape due].
-- body is for the actor, body_guardian for a parent or guardian.
insert into public.templates (key, label, subject, body, body_guardian, money) values
('availability', 'Availability check', 'Availability for [Production]',
$t$Hi [Name],

This is [Your name] from Kehelmala Productions. We're casting [Production] and would love to consider you for the role of [Character].

The dates are: [Date]

Could you let us know if you're free? If you are, we may ask you for a short self-tape next.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

This is [Your name] from Kehelmala Productions. We're casting [Production] and would love to consider [Actor] for the role of [Character].

The dates are: [Date]

Could you let us know if [Actor] is free, and if you're happy for them to take part? If so, we may ask for a short self-tape next.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('self_tape', 'Self-tape instructions', 'Self-tape for [Production]',
$t$Hi [Name],

Thank you for your interest in [Production]. We'd love to see a self-tape from you for the role of [Character].

A few tips:
- Film somewhere quiet
- Wear a plain outfit in a neutral colour
- No make-up or jewellery, please
- Ask someone off camera to read the other lines
- Keep your acting natural and subtle

Please send it to us by [Tape due]. If you have any questions, just ask.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

Thank you for your interest in [Production]. We'd love to see a self-tape from [Actor] for the role of [Character].

A few tips for filming it together:
- Film somewhere quiet
- Dress [Actor] in a plain outfit in a neutral colour
- No make-up or jewellery, please
- Ask someone off camera to read the other lines
- Encourage [Actor] to keep it natural and subtle

Please send it to us by [Tape due]. If you have any questions, just ask.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('tape_followup', 'Self-tape follow-up', 'The self-tape for [Production]',
$t$Hi [Name],

We're still finalising the cast for [Production] and would love to see your self-tape for [Character]. We need it by [Tape due].

Are you still able to send it? If anything is making it difficult, let us know.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

We're still finalising the cast for [Production] and would love to see [Actor]'s self-tape for [Character]. We need it by [Tape due].

Are you still able to send it? If anything is making it difficult, let us know.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('regret', 'Not selected this time', 'Thank you from [Production]',
$t$Hi [Name],

Thank you for your time and the effort you put in for [Production]. We've chosen another actor for the role of [Character] this time.

We really enjoyed getting to know your work, and we hope to work together in the future.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

Thank you for your time, and please thank [Actor] for the effort they put in for [Production]. We've chosen another actor for the role of [Character] this time.

We really enjoyed getting to know [Actor]'s work, and we hope to work together in the future.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('shoot_details', 'Shoot details', 'Shoot details for [Production]',
$t$Hi [Name],

We're looking forward to having you with us as [Character] in [Production]. Here are the details:

Date: [Day], [Date]
Call time: [Call time]
Location: [Location]
Map: [Location link]
Duration: [Duration]
Costume: [Costume]

For your clothes, please avoid visible logos, black or white, and stripes or patterns.

Please know your script well before the day. Also, are you happy for us to tag you when we post about the production?

Please reply to confirm you've got this.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

We're looking forward to having [Actor] with us as [Character] in [Production]. Here are the details:

Date: [Day], [Date]
Call time: [Call time]
Location: [Location]
Map: [Location link]
Duration: [Duration]
Costume: [Costume]

For [Actor]'s clothes, please avoid visible logos, black or white, and stripes or patterns.

Please help [Actor] get to know the script well before the day. Also, are you happy for us to tag [Actor] when we post about the production?

Please reply to confirm you've got this.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('payment', 'Payment details for a new actor', 'Payment for [Production]',
$t$Hi [Name],

A quick note about payment for your role as [Character] in [Production].

Our team will confirm your fee and how it will be paid with you directly. If you have any questions about it, just reply here.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

A quick note about payment for [Actor]'s role as [Character] in [Production].

Our team will confirm [Actor]'s fee and how it will be paid with you directly. If you have any questions about it, just reply here.

Warm wishes,
[Your name]
Kehelmala Productions$t$, true),
('reminder_24h', '24-hour reminder', 'See you tomorrow for [Production]',
$t$Hi [Name],

A quick reminder that we'll see you tomorrow for [Production].

Call time: [Call time]
Location: [Location]
Map: [Location link]
Costume: [Costume]

If anything has changed, please let us know straight away. See you there!

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

A quick reminder that we'll see you and [Actor] tomorrow for [Production].

Call time: [Call time]
Location: [Location]
Map: [Location link]
Costume: [Costume]

If anything has changed, please let us know straight away. See you there!

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('morning_checkin', 'Morning check-in', 'See you today for [Production]',
$t$Good morning [Name],

We're looking forward to seeing you today for [Production]. Are you on your way?

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Good morning [Name],

We're looking forward to seeing you and [Actor] today for [Production]. Are you both on your way?

Warm wishes,
[Your name]
Kehelmala Productions$t$, false),
('thank_you', 'Thank you', 'Thank you from [Production]',
$t$Hi [Name],

Thank you for today. It was lovely having you on set for [Production], and we really appreciate the work you put into [Character].

We hope to work with you again soon.

Warm wishes,
[Your name]
Kehelmala Productions$t$,
$t$Hi [Name],

Thank you for today. It was lovely having [Actor] on set for [Production], and we really appreciate the work they put into [Character]. Thank you for your support too.

We hope to work with you both again soon.

Warm wishes,
[Your name]
Kehelmala Productions$t$, false);

-- ------------------------------------------------------------------------------- 10. the name an actor goes by
alter table public.actors
  add column known_as text,
  add constraint actors_known_as_check check (known_as is null or char_length(known_as) between 1 and 60);

create or replace function public.actors_known_as() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.known_as := nullif(btrim(regexp_replace(new.known_as, '\s+', ' ', 'g')), '');
  return new;
end $$;
create trigger actors_known_as before insert or update of known_as on public.actors
  for each row execute function public.actors_known_as();
revoke execute on function public.actors_known_as() from public, anon, authenticated;
