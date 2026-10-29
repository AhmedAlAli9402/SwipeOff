# --- build stage
FROM golang:1.26.10-alpine AS build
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

# --- runtime stage
FROM gcr.io/distroless/static:nonroot
WORKDIR /app
COPY --from=build /out/server /app/server
COPY --from=build /app/assets /app/assets
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/app/server"]
