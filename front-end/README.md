# Left or Right App

Mobile app (Expo/React Native) + Go backend API for head-to-head decisions.

## Prerequisites
- Node.js >= 18
- Go (1.24+)
- Docker (for local Postgres)

## Run Backend
From repo root:

```bash
cd back-end

# 1) Start postgres (uses back-end/.env + initdb SQL files)
docker compose up -d db

# 2) Run API server
go run ./cmd
```

By default, backend listens on `:8081` (see `back-end/.env`).

Optional: run backend on `8080` instead:

```bash
SERVER_ADDR=:8080 go run ./cmd
```

## Run Frontend
From repo root:

```bash
cd front-end
npm install
npx expo start
```

## Frontend API URL
Frontend reads API URL from root `.env`:

```env
EXPO_PUBLIC_API_URL=...
```

Make sure it matches your backend port:
- If backend is on `8081`, use `http://<your-ip>:8081`
- If backend is on `8080`, use `http://<your-ip>:8080`

## Stop Backend Services
From `back-end/`:

```bash
docker compose down
```
