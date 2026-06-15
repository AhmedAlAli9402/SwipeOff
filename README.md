# Left or Right

Decision app where users compare two options at a time until one winner remains.

## Stack

- Frontend: Expo + React Native + Expo Router (`front-end/`)
- Backend: Go + Chi + WebSocket (`back-end/`)
- Database: PostgreSQL (Docker Compose in `back-end/`)

## Prerequisites

- Node.js 18+
- Go 1.24+
- Docker

## Project Structure

- `front-end/`: mobile/web client
- `back-end/`: API server, realtime hub, DB schema/seeds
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
- `GOOGLE_PLACES_API_KEY` (for Google importer and image proxy)
- `FOURSQUARE_RESTAURANT_API_KEY` (for Foursquare template script)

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

3. Run frontend

```bash
cd front-end
npm install
npx expo start
```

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
