-- Cassey 001: tables.
-- Run once on the Cassey Supabase project (never the Gear Cage one), then 002-security.sql, then 003-storage.sql.
-- This file only creates tables. Row-level security is switched on in 002, and nothing here is readable
-- by the app until 002 has run.

create extension if not exists pgcrypto with schema extensions;

-- updated_at stamp, shared by every table that has one
create or replace function public.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Roles and the permission matrix ------------------------------------------------------------
create table public.roles (
  key        text primary key,
  label      text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.role_permissions (
  role       text not null references public.roles(key) on update cascade on delete cascade,
  perm       text not null check (perm in ('see_fees','edit_fees','send_money_docs','see_bank_id','edit_bank_id',
               'approve_vouchers','mark_paid','see_gender_identity','read_dnc_reason','decide_dnc',
               'edit_templates','export','delete','manage_people','backup')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (role, perm)
);

create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  name       text,
  email      text,
  role       text references public.roles(key) on update cascade on delete set null,  -- null until approved
  active     boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Actors -------------------------------------------------------------------------------------
create table public.actors (
  id               uuid primary key default gen_random_uuid(),
  full_name        text not null,
  screen_name      text,
  dob              date,
  phones           text[] not null default '{}',
  email            text,
  socials          text,
  tag_ok           boolean,
  instagram        text,
  plays            text[] not null default '{}' check (plays <@ array['male','female','any','other']::text[]),
  height_cm        int check (height_cm is null or height_cm between 30 and 260),
  build            text,
  hair             text,
  eyes             text,
  skin_tone        text,
  tattoos          text,
  piercings        text,
  languages        text[] not null default '{}',
  skills           text[] not null default '{}',
  playing_age_min  int check (playing_age_min is null or playing_age_min between 0 and 120),
  playing_age_max  int check (playing_age_max is null or playing_age_max between 0 and 120),
  area             text,
  experience       text,
  past_work_links  text[] not null default '{}',
  headshot_path    text,
  headshot_link    text,
  media_links      jsonb not null default '[]'::jsonb,   -- [{url, label, checked_on}]
  standing         text not null default 'active' check (standing in ('active','develop','dnc','needs_review')),
  dnc_flag         boolean generated always as (standing = 'dnc') stored,
  dietary          text,
  meal_pref        text,
  source           text,
  import_ref       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (playing_age_min is null or playing_age_max is null or playing_age_min <= playing_age_max),
  check (jsonb_typeof(media_links) = 'array')
);

create table public.actor_guardians (
  id           uuid primary key default gen_random_uuid(),
  actor_id     uuid not null references public.actors(id) on delete cascade,
  name         text,
  relationship text,
  phone        text,
  email        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Private gender identity (readable only with see_gender_identity)
create table public.actor_identity (
  actor_id        uuid primary key references public.actors(id) on delete cascade,
  gender_identity text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Bank and ID details. Numbers are encrypted; only set_protected / reveal_protected touch this table.
create table public.actor_protected (
  actor_id           uuid primary key references public.actors(id) on delete cascade,
  nic_enc            bytea,
  bank_account_enc   bytea,
  bank_account_last4 text check (bank_account_last4 is null or bank_account_last4 ~ '^[0-9]{4}$'),
  account_name       text,
  bank               text,
  branch             text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Do not cast / needs review reason. Written only by decide_dnc.
create table public.actor_dnc (
  actor_id   uuid primary key references public.actors(id) on delete cascade,
  reason     text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.actor_notes (
  id         uuid primary key default gen_random_uuid(),
  actor_id   uuid not null references public.actors(id) on delete cascade,
  body       text not null default '',
  author     text,
  label      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Productions and castings ------------------------------------------------------------------
create table public.productions (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  type       text check (type is null or type in ('standard','sponsored')),
  status     text,
  notes      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.grades (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid not null references public.actors(id) on delete cascade,
  production_id uuid references public.productions(id) on delete set null,
  reviewer      text,
  acting        int check (acting between 1 and 5),
  presence      int check (presence between 1 and 5),
  naturalness   int check (naturalness between 1 and 5),
  "range"       int check ("range" between 1 and 5),
  comment       text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.castings (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid not null references public.actors(id) on delete cascade,
  production_id uuid not null references public.productions(id) on delete cascade,
  role_name     text,
  tier          text,
  stage         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.locations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  address    text,
  map_link   text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.team_contacts (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  role_title text,
  phone      text,
  email      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Audit log: add-only (enforced in 002). No updated_at: entries never change.
create table public.audit_log (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  actor_user   uuid,           -- the signed-in person; no foreign key so entries outlive profiles
  action       text not null,
  target_table text,
  target_id    text,
  detail       jsonb not null default '{}'::jsonb
);

-- Settings: exactly one row
create table public.settings (
  id             int primary key default 1 check (id = 1),
  last_backup_at timestamptz,
  last_backup_by uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
insert into public.settings (id) values (1);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['roles','role_permissions','profiles','actors','actor_guardians','actor_identity',
    'actor_protected','actor_dnc','actor_notes','productions','grades','castings','locations','team_contacts','settings']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.touch()',
                   t || '_touch', t);
  end loop;
end $$;

-- Indexes on links between tables, and for common look-ups
create index profiles_role_idx          on public.profiles(role);
create index actor_guardians_actor_idx  on public.actor_guardians(actor_id);
create index actor_dnc_decided_by_idx   on public.actor_dnc(decided_by);
create index actor_notes_actor_idx      on public.actor_notes(actor_id);
create index grades_actor_idx           on public.grades(actor_id);
create index grades_production_idx      on public.grades(production_id);
create index castings_actor_idx         on public.castings(actor_id);
create index castings_production_idx    on public.castings(production_id);
create index actors_standing_idx        on public.actors(standing);
create index audit_log_at_idx           on public.audit_log(at);
