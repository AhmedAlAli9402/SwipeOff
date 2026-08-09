-- Baseline schema.
--
-- This reproduces what initdb/001_schema.sql created, and is written to be safe
-- against three starting points: an empty database, a database created by that
-- old init script, and a database that has already had this migration applied.
--
-- Index names are spelled out to match the names Postgres generated for the
-- unnamed `create index on ...` statements in the original script, so that
-- running this against an existing database does not build a second copy of
-- every index under a different name.

create extension if not exists "uuid-ossp";

-- ---------- Users & sessions

create table if not exists app_user (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

do $do$
begin
  if not exists (select 1 from pg_type where typname = 'decision_domain') then
    create type decision_domain as enum ('restaurants', 'movies');
  end if;
end
$do$;

-- max_battles is deliberately absent here: it was never in the original script
-- and is added by 0002, which mirrors how existing databases actually evolved.
create table if not exists decision_session (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references app_user(id),
  domain decision_domain not null,
  invite_code text not null unique,
  status text not null default 'active',        -- active|completed
  battles_count int not null default 0,
  timer_seconds int not null default 30,
  created_at timestamptz not null default now()
);

create table if not exists session_pref (
  session_id uuid primary key references decision_session(id) on delete cascade,
  attr_weights jsonb not null default '{}'::jsonb,
  num_targets  jsonb not null default '{}'::jsonb
);

create table if not exists session_member (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references decision_session(id) on delete cascade,
  display_name text not null,
  joined_at timestamptz not null default now()
);

create index if not exists session_member_session_id_idx on session_member (session_id);

create table if not exists battle_member_vote (
  id bigserial primary key,
  session_id uuid not null references decision_session(id) on delete cascade,
  member_id uuid not null references session_member(id) on delete cascade,
  battle_number int not null,
  choice text not null check (choice in ('left','right')),
  voted_at timestamptz not null default now(),
  unique (session_id, battle_number, member_id)
);

create index if not exists battle_member_vote_session_id_battle_number_idx
  on battle_member_vote (session_id, battle_number);

create table if not exists session_seen_option (
  session_id uuid not null references decision_session(id) on delete cascade,
  domain decision_domain not null,
  item_id uuid not null,
  primary key (session_id, domain, item_id)
);

create table if not exists battle_vote (
  id bigserial primary key,
  session_id uuid not null references decision_session(id) on delete cascade,
  domain decision_domain not null,
  left_item_id uuid not null,
  right_item_id uuid not null,
  winner_item_id uuid not null,
  time_ms int,
  auto_timeout boolean not null default false,
  decided_at timestamptz not null default now()
);

create index if not exists battle_vote_session_id_idx on battle_vote (session_id);

-- ---------- Content: restaurants

-- Tagged $do$ rather than $$: the enum values themselves contain $$, and the
-- server's lexer does not treat single quotes as protecting a dollar-quote
-- delimiter, so a plain $$ body would end early inside '$$'.
do $do$
begin
  if not exists (select 1 from pg_type where typname = 'price_bucket') then
    create type price_bucket as enum ('$', '$$', '$$$', '$$$$');
  end if;
end
$do$;

create table if not exists restaurant (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price price_bucket,
  cuisines text[] not null default '{}',
  city text,
  primary_image_url text,
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists restaurant_image (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurant(id) on delete cascade,
  url text not null,
  is_primary boolean not null default false,
  is_selected boolean not null default true,
  sort_order int not null default 0
);

create index if not exists restaurant_city_idx on restaurant (city);
create index if not exists restaurant_price_idx on restaurant (price);
create index if not exists restaurant_cuisines_idx on restaurant using gin (cuisines);
create index if not exists restaurant_image_restaurant_id_idx on restaurant_image (restaurant_id);

-- ---------- Content: movies

create table if not exists movie (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  year int,
  genres text[] not null default '{}',
  rating numeric(3,2),
  runtime_min int,
  trailer_url text,
  poster_url text,
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists movie_year_idx on movie (year);
create index if not exists movie_genres_idx on movie using gin (genres);

-- ---------- Convenience views (unified shape for the API layer)

create or replace view choice_restaurant as
select
  'restaurants'::decision_domain as domain,
  r.id as item_id,
  r.name as title,
  jsonb_build_object(
    'price', r.price,
    'cuisines', r.cuisines
  ) || r.attributes as attributes,
  r.primary_image_url as media_primary,
  null::text as media_trailer
from restaurant r;

create or replace view choice_movie as
select
  'movies'::decision_domain as domain,
  m.id as item_id,
  m.title as title,
  jsonb_build_object(
    'year', m.year,
    'genres', m.genres,
    'rating', m.rating,
    'runtime_min', m.runtime_min
  ) || m.attributes as attributes,
  m.poster_url as media_primary,
  m.trailer_url as media_trailer
from movie m;
