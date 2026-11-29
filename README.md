# Left or Right

Decision app where users compare two options at a time until one winner remains.

## Stack

- Frontend: Expo + React Native + Expo Router (`front-end/`)
- Backend: Go + Chi + WebSocket (`back-end/`)
- Database: PostgreSQL (Docker Compose in `back-end/`)

## Prerequisites

- Node.js 18+
- Go 1.26+ (go.mod pins the 1.26.11 toolchain; with GOTOOLCHAIN=auto, the default, Go downloads it)
- Docker

## Project Structure

- `front-end/`: mobile/web client
- `dashboard/`: Next.js admin dashboard for restaurants, movies and images
- `back-end/`: API server and realtime hub
- `back-end/internal/db/migrations/`: schema, applied automatically on startup
- `back-end/seeds/`: optional sample data, loaded explicitly
- `back-end/scripts/`: data import and provider scripts

## Environment Variables

Root `.env`:

```env
EXPO_PUBLIC_API_URL=http://<your-ip>:8081
```

Backend `.env` (`back-end/.env`) should include:

- `DATABASE_URL`
- `SERVER_ADDR` (default `:8081`)
- `WEB_APP_BASE_URL` (public frontend URL used for battle invite links and QR codes)
- `TRUSTED_PROXIES` (IPs/CIDRs allowed to set `X-Forwarded-For`; leave unset unless behind a load balancer)
- `ADMIN_TOKEN` (bearer token gating `/admin/*`; if unset those routes are not mounted)
- `GOOGLE_PLACES_API_KEY` (for Google importer and image proxy)
- `FOURSQUARE_RESTAURANT_API_KEY` (for Foursquare template script)
- `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` (used by Docker Compose)

Optional photo cache settings are documented in `back-end/.env.example`.

Dashboard `.env.local` (`dashboard/`) should include:

- `ADMIN_TOKEN` (same value as the backend's; held server-side and added to admin calls, never sent to the browser)
- `DASHBOARD_USER` / `DASHBOARD_PASSWORD` (login for the dashboard; if unset it refuses every request)
- `API_URL` (where admin calls are forwarded) and `NEXT_PUBLIC_API_URL` (used to load images)

Copy `.env.example` to `.env` in the repo root and `back-end/`, and to
`.env.local` in `dashboard/`, then fill in real values. None of these files are
tracked.

## Quick Start

1. Start database

```bash
cd back-end
docker compose up -d db
```

2. Run backend

```bash
cd back-end
go run ./cmd
```

The API applies any outstanding database migrations on startup and refuses to
start if they fail, so the schema is always current before it serves traffic.
It logs either the migrations it applied or `database schema is up to date`.

3. Load sample data (optional, once)

```bash
cd back-end
go run ./seed                      # restaurants
go run ./seed -file seeds/movies.sql
```

4. Run frontend

```bash
cd front-end
npm install
npx expo start
```

## Database Schema

The schema lives in `back-end/internal/db/migrations` as numbered SQL files,
embedded into the binary and applied on startup. Applied versions are recorded
in the `schema_migrations` table, and each file's checksum is verified on every
run, so editing a migration after it has shipped is reported as an error rather
than silently letting environments drift apart.

To change the schema, add a new file — never edit an applied one:

```
back-end/internal/db/migrations/0004_your_change.sql
```

Migrations are applied in version order, each in its own transaction, and
concurrent instances serialise on a Postgres advisory lock.

## Repairing primary images

A bug in the photo classifier deleted the image row it had just chosen as a
restaurant's primary, leaving `restaurant.primary_image_url` pointing at
something that no longer existed. The classifier is fixed, but rows damaged
before that stay damaged, and `/admin/fix-images` cannot detect it because it
only inspects the rows that still exist.

```bash
cd back-end
go run ./repair            # report what would change
go run ./repair -apply     # write the repairs
```

It restores three invariants: exactly one `restaurant_image` row per restaurant
is `is_primary`, that row's URL matches `restaurant.primary_image_url`, and a
primary row is always `is_selected`. Only selected images are ever promoted: a
hidden image is one Google stopped serving, so it is never un-hidden, and a
restaurant with no visible image gets its primary cleared. The whole run is one transaction, so a
failure writes nothing. It is safe to re-run — a second pass reports zero
repairs. The deleted original cannot be recovered, so the best surviving image
is promoted; re-running the classifier afterwards will choose a better one.

## Running on Web

```bash
cd front-end
npx expo start --web
```

For web and mobile browser testing, `EXPO_PUBLIC_API_URL` must be reachable from the device and match backend port/protocol.

## Data Scripts

### Google Places Importer

Imports restaurants into existing tables (`restaurant`, `restaurant_image`) using scored photo selection.

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go
```

Test with a small batch:

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go -limit 3
```

Run expanded offline coverage:

```bash
cd back-end
go run ./scripts/google_places_restaurant_search.go -exhaustive -skip-existing
```

Optional backend env tuning:

- `GOOGLE_PLACES_MAX_RESULTS` (1..20)
- `GOOGLE_PLACES_RADIUS_METERS` (defaults to 12000; large radii can overlap Saudi results during the Bahrain center sweep)
- `GOOGLE_PLACES_TEXT_QUERIES`
- `GOOGLE_PLACES_CITY`

### Foursquare Template

Template code lives in:

- `back-end/scripts/foursquare_restaurant_search.txt`

Run as Go script:

```bash
cd back-end/scripts
cp foursquare_restaurant_search.txt foursquare_restaurant_search.go
go run ./foursquare_restaurant_search.go
```

## Stop Services

```bash
cd back-end
docker compose down
```
