package main

import (
	"context"
	"crypto/tls"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"leftOrRight/internal/cachedir"
	"leftOrRight/internal/db"
	httpapi "leftOrRight/internal/http"

	"github.com/joho/godotenv"
	"golang.org/x/crypto/acme/autocert"
)

// Server timeouts. Without these a single slow client could hold a connection
// open indefinitely (slowloris), and idle keep-alives accumulated forever.
//
// WriteTimeout covers the whole response, which would cut off the server-sent
// event endpoints mid-import; those clear their own deadline via
// streamingWriteDeadlineOff. Websockets are unaffected because the connection
// is hijacked out from under the server.
const (
	// shutdownGrace is how long in-flight work gets to finish after a signal.
	// Longer than a battle round, shorter than a full image import.
	shutdownGrace = 20 * time.Second

	readHeaderTimeout = 10 * time.Second
	readTimeout       = 30 * time.Second
	writeTimeout      = 60 * time.Second
	idleTimeout       = 120 * time.Second
)

func loadEnv() error {
	// Try to load .env file if present
	if _, err := os.Stat(".env"); err == nil {
		// Use github.com/joho/godotenv to load .env file
		// If not installed, run: go get github.com/joho/godotenv
		return godotenv.Load()
	}
	return nil
}

func main() {
	ctx := context.Background()
	// Load environment variables from .env file if present
	if err := loadEnv(); err != nil {
		log.Println("Warning: .env file not loaded:", err)
	}
	pgURL := os.Getenv("DATABASE_URL")
	if pgURL == "" {
		log.Fatal("DATABASE_URL is required (e.g., postgres://user:pass@localhost:5432/leftorright?sslmode=disable)")
	}
	store, err := db.New(ctx, pgURL)
	if err != nil {
		log.Fatal(err)
	}

	// Migrate before serving. The schema used to be created by
	// docker-entrypoint-initdb.d and then patched at runtime by ALTER TABLE
	// issued from inside whichever request first failed, which left a freshly
	// initialised database broken until that happened. Failing to start is the
	// right outcome if the schema cannot be brought up to date.
	applied, err := store.Migrate(ctx)
	if err != nil {
		log.Fatalf("database migration failed: %v", err)
	}
	if len(applied) > 0 {
		log.Printf("applied %d migration(s): %s", len(applied), strings.Join(applied, ", "))
	} else {
		log.Println("database schema is up to date")
	}

	addr := os.Getenv("SERVER_ADDR")
	certFile := os.Getenv("TLS_CERT_FILE")
	keyFile := os.Getenv("TLS_KEY_FILE")
	autocertDomains := strings.TrimSpace(os.Getenv("AUTOCERT_DOMAINS"))
	if addr == "" {
		if autocertDomains != "" || (certFile != "" && keyFile != "") {
			addr = ":8443"
		} else {
			addr = ":8080"
		}
	}

	api := httpapi.New(store)

	if autocertDomains != "" {
		domains := strings.FieldsFunc(autocertDomains, func(r rune) bool {
			return r == ',' || r == ' ' || r == ';'
		})
		if len(domains) == 0 {
			log.Fatal("AUTOCERT_DOMAINS provided but no domains could be parsed")
		}

		cacheDir := strings.TrimSpace(os.Getenv("AUTOCERT_CACHE_DIR"))
		if cacheDir == "" {
			cacheDir = cachedir.Default("autocert")
		}
		log.Printf("autocert: certificates cached in %s", cacheDir)

		manager := &autocert.Manager{
			Prompt:     autocert.AcceptTOS,
			HostPolicy: autocert.HostWhitelist(domains...),
			Cache:      autocert.DirCache(cacheDir),
		}

		if email := strings.TrimSpace(os.Getenv("AUTOCERT_EMAIL")); email != "" {
			manager.Email = email
		}

		httpAddr := os.Getenv("AUTOCERT_HTTP_ADDR")
		if httpAddr == "" {
			httpAddr = ":80"
		}

		go func() {
			challengeSrv := &http.Server{
				Addr:              httpAddr,
				Handler:           manager.HTTPHandler(nil),
				ReadHeaderTimeout: 5 * time.Second,
			}
			if err := challengeSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Fatalf("autocert http server failed: %v", err)
			}
		}()

		server := &http.Server{
			ReadHeaderTimeout: readHeaderTimeout,
			ReadTimeout:       readTimeout,
			WriteTimeout:      writeTimeout,
			IdleTimeout:       idleTimeout,
			Addr:              addr,
			Handler:           api.Router(),
			TLSConfig:         manager.TLSConfig(),
		}

		log.Printf("listening with HTTPS (autocert) on %s", addr)
		serve(server, func() error { return server.ListenAndServeTLS("", "") }, api, store)
		return
	}

	if certFile == "" || keyFile == "" {
		server := &http.Server{
			ReadHeaderTimeout: readHeaderTimeout,
			ReadTimeout:       readTimeout,
			WriteTimeout:      writeTimeout,
			IdleTimeout:       idleTimeout,
			Addr:              addr,
			Handler:           api.Router(),
		}
		log.Printf("listening with HTTP on %s", addr)
		serve(server, server.ListenAndServe, api, store)
		return
	}

	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		log.Fatalf("failed to load TLS certificate: %v", err)
	}

	tlsConfig := &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{cert},
	}

	server := &http.Server{
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
		Addr:              addr,
		Handler:           api.Router(),
		TLSConfig:         tlsConfig,
	}

	log.Printf("listening with HTTPS on %s", addr)
	serve(server, func() error { return server.ListenAndServeTLS("", "") }, api, store)
}

// serve runs the server until a signal arrives, then drains in-flight requests
// before returning.
//
// Every start path used to be log.Fatal(ListenAndServe...), which meant the
// process died the instant it returned: deferred cleanup never ran, so the
// database pool was never closed, an import could be cut mid-transaction, and
// every websocket room vanished without telling its clients.
func serve(server *http.Server, start func() error, api *httpapi.Server, store *db.Store) {
	drained := make(chan struct{})

	go func() {
		defer close(drained)

		sig := make(chan os.Signal, 1)
		signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
		<-sig
		log.Println("shutdown signal received, draining connections")

		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		defer cancel()

		if err := server.Shutdown(ctx); err != nil {
			// Shutdown waits for in-flight requests; a long-running import or an
			// open websocket can outlast the grace period, in which case dropping
			// them is the intended outcome.
			log.Printf("graceful shutdown timed out (%v); closing anyway", err)
			_ = server.Close()
		}
	}()

	if err := start(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("server failed: %v", err)
	}

	<-drained
	// Websockets are hijacked, so Shutdown left them open: close the rooms
	// (and their round timers) before the database they resolve against.
	api.Close()
	store.Close()
	log.Println("stopped")
}
