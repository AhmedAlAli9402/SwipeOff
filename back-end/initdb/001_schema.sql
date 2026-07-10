-- ---------- Extensions
create extension if not exists "uuid-ossp";

-- ---------- Users & Sessions
create table app_user (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

-- Domain is constrained to current supported types; add more later.
create type decision_domain as enum ('restaurants', 'movies');

create table decision_session (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references app_user(id),
  domain decision_domain not null,
  invite_code text not null unique,
  status text not null default 'active',        -- active|completed
  battles_count int not null default 0,
  timer_seconds int not null default 30,
  created_at timestamptz not null default now()
);

-- Per-session preference profile (attribute weights & numeric targets)
create table session_pref (
  session_id uuid primary key references decision_session(id) on delete cascade,
  -- enums & sets: {"price":{"$":-0.3,"$$":0.4,...}, "cuisine":{"Italian":0.8,...}, "genre":{"Action":0.5,...}}
  attr_weights jsonb not null default '{}'::jsonb,
  -- numerics: {"distance_km":4.0, "rating":4.3, "year":2018}
  num_targets  jsonb not null default '{}'::jsonb
);

create table session_member (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references decision_session(id) on delete cascade,
  display_name text not null,
  joined_at timestamptz not null default now()
);

create index on session_member (session_id);

create table battle_member_vote (
  id bigserial primary key,
  session_id uuid not null references decision_session(id) on delete cascade,
  member_id uuid not null references session_member(id) on delete cascade,
  battle_number int not null,
  choice text not null check (choice in ('left','right')),
  voted_at timestamptz not null default now(),
  unique (session_id, battle_number, member_id)
);

create index on battle_member_vote (session_id, battle_number);

-- Track which options have been shown in a session (avoid repeats)
create table session_seen_option (
  session_id uuid not null references decision_session(id) on delete cascade,
  domain decision_domain not null,
  item_id uuid not null,
  primary key (session_id, domain, item_id)
);

-- Battle log (polymorphic by domain + id pair)
create table battle_vote (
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

create index on battle_vote (session_id);

-- ---------- Content: Restaurants
create type price_bucket as enum ('$', '$$', '$$$', '$$$$');

create table restaurant (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price price_bucket,
  cuisines text[] not null default '{}',      -- e.g., {'Italian','Pizza'}
  city text,
  primary_image_url text,                     -- convenience (derived from images)
  attributes jsonb not null default '{}'::jsonb,  -- any extra structured flags
  created_at timestamptz not null default now()
);

create table restaurant_image (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurant(id) on delete cascade,
  url text not null,
  is_primary boolean not null default false,
  is_selected boolean not null default true,
  sort_order int not null default 0
);

create index on restaurant (city);
create index on restaurant (price);
create index on restaurant using gin (cuisines);
create index on restaurant_image (restaurant_id);

-- ---------- Content: Movies
create table movie (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  year int,
  genres text[] not null default '{}',        -- {'Action','Comedy'}
  rating numeric(3,2),                        -- e.g., IMDb-style 0-10 or 0-5; decide and be consistent
  runtime_min int,
  trailer_url text,                           -- you’ll use this instead of images
  poster_url text,                            -- optional
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index on movie (year);
create index on movie using gin (genres);

-- ---------- Convenience views (unified shape for the API layer)
-- A "choice item" view per domain to simplify reads. Use whichever one the session needs.

create view choice_restaurant as
select
  'restaurants'::decision_domain as domain,
  r.id as item_id,
  r.name as title,
  jsonb_build_object(
    'price', r.price,
    'cuisines', r.cuisines
  ) || r.attributes as attributes,
  r.primary_image_url as media_primary,        -- main image
  null::text as media_trailer
from restaurant r;

create view choice_movie as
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
  m.poster_url as media_primary,               -- poster or thumbnail
  m.trailer_url as media_trailer
from movie m;
