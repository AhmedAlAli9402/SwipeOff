# --- build stage
FROM golang:1.26.11-alpine AS build
WORKDIR /app
RUN apk add --no-cache git ca-certificates curl
ENV GOPROXY=https://proxy.golang.org,direct \
    GOSUMDB=sum.golang.org \
    GOTOOLCHAIN=auto

# cache deps
COPY go.mod go.sum ./
RUN go mod download

# build
COPY . .
# NOTE: your entry is cmd/main.go, so build ./cmd and name the binary explicitly
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /out/server ./cmd
# The runtime image has no shell to create directories with.
RUN mkdir -p /out/cache/photos /out/cache/autocert

# --- runtime stage
FROM gcr.io/distroless/static:nonroot
WORKDIR /app
COPY --from=build /out/server /app/server
COPY --from=build /app/assets /app/assets

# Fetched Google photos (each miss is a billed request) and Let's Encrypt
# certificates (which are rate-limited) live here. Mount a volume on it, e.g.
#   docker run -v lor-cache:/var/cache/leftorright ...
# or every redeploy starts both caches empty.
COPY --from=build --chown=65532:65532 /out/cache /var/cache/leftorright
ENV PHOTO_CACHE_DIR=/var/cache/leftorright/photos \
    AUTOCERT_CACHE_DIR=/var/cache/leftorright/autocert
VOLUME /var/cache/leftorright
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/app/server"]
