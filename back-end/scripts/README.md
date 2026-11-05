# Scripts

Standalone data scripts for restaurant providers. These scripts do not change app flow; they only fetch/import data.

## Prerequisites

From repo root:

```bash
cd back-end
docker compose up -d db
```

Make sure `back-end/.env` contains:
- `DATABASE_URL`
- `GOOGLE_PLACES_API_KEY`
- `FOURSQUARE_RESTAURANT_API_KEY` (for Foursquare template)

## Google Places Importer

File: `google_places_restaurant_search.go`

A command-line front end for `internal/importer`, the same import the dashboard's Import button runs.

Brief description:
- Calls Google Places Text Search first when `-limit` or `-exhaustive` is set
- Calls Google Places Nearby Search as a fallback/coverage sweep
- Calls Place Details for each accepted restaurant to merge extra photo refs and store `website_uri`
- Keeps only Bahrain results using country address components, with a coordinate fallback
- Stores up to 20 Google photo candidates per place for OpenCLIP classification
- Skips bars, nightlife places, business centers, shopping malls, hotels, and lodging candidates
- Skips names listed in `scripts/google_places_seen_restaurants.txt`
- Upserts restaurants into `restaurant`, merging into existing `attributes`
- Adds new rows to `restaurant_image`; existing images keep their selection and hidden state
- Stores proxy image URLs (`/google-places/photo?...`) so API keys are not exposed to clients

Run:

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go
```

Run with import limit (for testing small batches):

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go -limit 3
```

When `-limit` is set, the importer treats it as a target number of imported restaurants. It sweeps multiple Bahrain search centers and keeps fetching candidates until it reaches the limit or exhausts the configured centers. Skipped candidates do not count toward the limit, but the importer cannot guarantee the limit if Google only returns places that are outside Bahrain, excluded by type, already seen, already in the database, or duplicate branches.

Run expanded offline coverage without a limit:

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go -exhaustive -skip-existing
```

`-exhaustive` runs a wider Bahrain Text Search query set, pages through available Text Search results, then runs the Nearby Search center sweep. It is intended for offline imports and can use many Google Places requests.

Run with import limit while skipping restaurants already in the database:

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go -limit 3 -skip-existing
```

Run import and then classify photos with OpenCLIP:

```bash
cd back-end
pip install -r scripts/requirements-photo-classifier.txt
go run ./scripts/google_places_restaurant_search.go -limit 3 -classify-photos
```

Optional env tuning (in `back-end/.env`):
- `GOOGLE_PLACES_MAX_RESULTS` (1..20)
- `GOOGLE_PLACES_RADIUS_METERS` (defaults to 12000; large radii can overlap Saudi results during the Bahrain center sweep)
- `GOOGLE_PLACES_TEXT_QUERIES` as `restaurants in Bahrain;burger restaurant in Bahrain;...` to override the default Text Search query set
- `GOOGLE_PLACES_SEARCH_CENTERS` as `lat,lng,name;lat,lng,name` to override the default Bahrain search sweep
- `GOOGLE_PLACES_CITY`
- `GOOGLE_PLACES_SEEN_RESTAURANTS_FILE` to override the seen-restaurant text file path

Seen restaurants file:
- File: `scripts/google_places_seen_restaurants.txt`
- The importer appends successful imports and `-skip-existing` matches to this file.
- If you delete a restaurant from the database but keep its normalized name in this file, the importer will not fetch it again.
- The file is tab-separated: `name_key<TAB>display_name<TAB>google_place_id<TAB>seen_at`.

## Restaurant Photo Classifier

File: `classify_restaurant_photos.py`

Brief description:
- Uses OpenCLIP to classify imported restaurant photo candidates
- Sets `restaurant.primary_image_url` using this priority: best logo+signage score, exterior, then food/exterior fallback
- Replaces `restaurant_image` rows with the highest scoring food images
- Adds broad visual cuisine tags such as Burgers, Grill, Pizza, Sushi, Seafood, Cafe, Dessert, and Fast Food
- Removes near-duplicate photos using perceptual hashing before OpenCLIP classification
- Stores an audit summary in `restaurant.attributes.photo_classification`

Run directly:

```bash
cd back-end
python3 scripts/classify_restaurant_photos.py --limit 3
```

Useful options:
- `--restaurant-id <uuid>` processes one restaurant; pass more than once for a specific batch
- `--dry-run` prints selections without updating the database
- `--max-food-images 8` controls how many food photos are stored
- `--food-threshold 0.32` controls how strict food selection is
- `--duplicate-hash-distance 6` controls near-duplicate photo filtering; use `-1` to disable it
- `--visual-cuisine-threshold 0.16` controls how strict visual cuisine tag merging is
- `--visual-cuisine-fallback-threshold 0.10` controls the best-tag fallback used when cuisines would otherwise stay as only `Restaurant`
- `--max-visual-cuisine-tags 4` controls how many visual cuisine tags can be added
- `--logo-threshold 0.20` controls how strict clean logo primary selection is
- `--signage-threshold 0.18` controls how strict signage primary selection is
- `--exterior-threshold 0.16` controls how strict exterior fallback selection is

## Foursquare Request Template

File: `foursquare_restaurant_search.txt`

Brief description:
- Contains the sample Foursquare request code (Bearer auth + API version header)
- Currently stored as template text, not an active `.go` script

If you want to run it as Go:

```bash
cd back-end/scripts
cp foursquare_restaurant_search.txt foursquare_restaurant_search.go
go run ./foursquare_restaurant_search.go
```
