package main

import (
	"context"
	"flag"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"log"
	"os"
	"path/filepath"

	"leftOrRight/internal/db"
)

func loadEnv() error {
	// Try to load .env file if present
	if _, err := os.Stat(".env"); err == nil {
		return godotenv.Load()
	}
	return nil
}
func main() {
	var sqlFile string
	flag.StringVar(&sqlFile, "file", "", "Path to the seed SQL file (defaults to seeds/restaurants.sql)")
	flag.Parse()

	if sqlFile == "" {
		cwd, err := os.Getwd()
		if err != nil {
			log.Fatalf("resolve working directory: %v", err)
		}
		candidates := []string{
			filepath.Join(cwd, "seeds", "restaurants.sql"),
			filepath.Join(cwd, "../seeds", "restaurants.sql"),
		}
		for _, cand := range candidates {
			if info, err := os.Stat(cand); err == nil && !info.IsDir() {
				sqlFile = cand
				break
			}
		}
		if sqlFile == "" {
			log.Fatal("could not locate seeds/restaurants.sql automatically; pass -file to specify the path")
		}
	}
	sqlFile = filepath.Clean(sqlFile)

	if _, err := os.Stat(sqlFile); err != nil {
		log.Fatalf("seed file %q not accessible: %v", sqlFile, err)
	}
	if err := loadEnv(); err != nil {
		log.Println("Warning: .env file not loaded:", err)
	}
	// Read after loadEnv, or a value that only lives in .env prints as empty.
	fmt.Printf("Using DB User: %s\n", os.Getenv("POSTGRES_USER"))
	pgURL := os.Getenv("DATABASE_URL")
	if pgURL == "" {
		log.Fatal("DATABASE_URL is required (e.g., postgres://user:pass@localhost:5432/leftorright?sslmode=disable)")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, pgURL)
	if err != nil {
		log.Fatalf("connect database: %v", err)
	}
	defer pool.Close()

	script, err := os.ReadFile(sqlFile)
	if err != nil {
		log.Fatalf("read %s: %v", sqlFile, err)
	}

	// The whole file goes to Postgres as one simple-protocol query inside one
	// transaction. It used to be split client-side on lines ending in ";",
	// which broke on any string or function body containing one, hit
	// bufio.Scanner's 64 KB line limit (restaurants.sql has 26 KB lines), and
	// ran each statement on its own, so a failure part-way left a half-seeded
	// database behind the file's own TRUNCATE.
	tx, err := pool.Begin(ctx)
	if err != nil {
		log.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, string(script)); err != nil {
		log.Fatalf("seed %s: %v (nothing was written)", sqlFile, err)
	}

	// Name the bundled dish photos after their files (KFC/Chicken--Fillet.jpg
	// -> "Chicken Fillet"). Only fills captions that are empty. The column comes
	// from migration 0005, which the API applies on startup; on a database that
	// has not had it yet, seed without captions rather than fail.
	var hasCaption bool
	if err := tx.QueryRow(ctx, `
		select exists (
			select 1 from information_schema.columns
			where table_schema = current_schema()
			  and table_name = 'restaurant_image' and column_name = 'caption'
		)`).Scan(&hasCaption); err != nil {
		log.Fatalf("check for restaurant_image.caption: %v (nothing was written)", err)
	}
	if hasCaption {
		n, err := db.BackfillSeedCaptions(ctx, tx, true)
		if err != nil {
			log.Fatalf("caption seed images: %v (nothing was written)", err)
		}
		fmt.Printf("Captioned %d seed dish images.\n", n)
	} else {
		log.Println("Warning: restaurant_image.caption does not exist yet (start the API once to migrate); seed images left uncaptioned. Run `go run ./repair -apply` afterwards to caption them.")
	}
	if err := tx.Commit(ctx); err != nil {
		log.Fatalf("commit: %v", err)
	}

	fmt.Printf("Seeded %s.\n", sqlFile)
}
