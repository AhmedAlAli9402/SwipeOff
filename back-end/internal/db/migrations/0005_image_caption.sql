-- An optional caption for a restaurant image, naming the dish it shows.
--
-- Nullable with no default: most images (every Google Places photo) have no
-- caption, and the API omits the field rather than sending an empty string.
-- Admins set it from the dashboard; local seed images get one derived from
-- their file name by `go run ./seed` and `go run ./repair -apply`, which only
-- ever fill a caption that is null or blank.

alter table restaurant_image add column if not exists caption text;
