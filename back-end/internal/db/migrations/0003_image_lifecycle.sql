-- Columns for managing the lifecycle of Google Places photos.
--
-- Google rotates a place's photo inventory, so stored photo names go stale. The
-- three columns here support checking for that cheaply instead of re-probing
-- every image on every run:
--
--   restaurant_image.last_checked_at      when this photo was last verified, so
--                                         a sweep can skip recently-checked rows
--                                         rather than re-spending Places quota
--   restaurant.photos_refreshed_at        when this restaurant's photo list was
--                                         last reconciled against Place Details,
--                                         which answers "what needs updating?"
--   restaurant_image.is_manually_curated  set for images a human chose, so that
--                                         a reconcile or a classifier re-run
--                                         does not discard hand-picked images
--
-- is_selected is repeated from the baseline because it also shipped as a
-- separate init script (002_restaurant_image_selection.sql); adding it here
-- if-not-exists converges databases that received only one of the two.

alter table restaurant_image add column if not exists is_selected boolean not null default true;
alter table restaurant_image add column if not exists last_checked_at timestamptz;
alter table restaurant_image add column if not exists is_manually_curated boolean not null default false;

alter table restaurant add column if not exists photos_refreshed_at timestamptz;

-- Both sweeps look for the least recently checked rows, and treat "never
-- checked" as the most urgent, so nulls sort first.
create index if not exists restaurant_image_last_checked_at_idx
  on restaurant_image (last_checked_at nulls first);

create index if not exists restaurant_photos_refreshed_at_idx
  on restaurant (photos_refreshed_at nulls first);
