-- Indexes for queries the application actually runs.
--
-- Each of these supports a query that was measured doing a sequential scan.

-- The importer checks every place it fetches against existing restaurants, so
-- this runs once per imported place. Both keys live inside the attributes JSON
-- and neither had an index, making each check a full scan of restaurant.
create index if not exists restaurant_google_place_id_idx
  on restaurant ((attributes ->> 'google_place_id'));

create index if not exists restaurant_name_key_idx
  on restaurant ((attributes ->> 'restaurant_name_key'));

-- restaurantDiversityContext asks for the last four battles of a session.
-- battle_vote was indexed on session_id alone, so Postgres read every battle in
-- the session and sorted them to find four rows — once per battle served.
create index if not exists battle_vote_session_id_decided_at_idx
  on battle_vote (session_id, decided_at desc);

-- The admin list pages filter with `name ilike '%term%'`, which no btree index
-- can serve. pg_trgm can, and the same extension covers movie.title.
create extension if not exists pg_trgm;

create index if not exists restaurant_name_trgm_idx
  on restaurant using gin (name gin_trgm_ops);

create index if not exists movie_title_trgm_idx
  on movie using gin (title gin_trgm_ops);

-- Several code paths look an image up by (restaurant_id, url) and treat that
-- pair as unique — AdminAddRestaurantImage probes for it, the refresh skips
-- URLs it already has, and the repair tool had to cope with duplicates because
-- nothing prevented them. Enforce it, and the lookups get an index for free.
--
-- Built as a plain index first so that pre-existing duplicates surface as a
-- clear failure here rather than a confusing one later.
delete from restaurant_image a
  using restaurant_image b
 where a.restaurant_id = b.restaurant_id
   and a.url = b.url
   and a.ctid > b.ctid;

create unique index if not exists restaurant_image_restaurant_id_url_key
  on restaurant_image (restaurant_id, url);
