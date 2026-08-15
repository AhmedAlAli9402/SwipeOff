// Command repair restores the primary-image invariants on an existing
// database.
//
// The photo classifier used to delete every restaurant_image row and reinsert
// only the food images, which dropped the row for a logo or signage primary it
// had just chosen. restaurant.primary_image_url was left naming an image that
// no longer existed. The classifier is fixed, but rows damaged before that stay
// damaged, and /admin/fix-images cannot see the fault because it only inspects
// the rows that still exist.
//
// Reports what it would change and exits, unless -apply is passed:
//
//	cd back-end
//	go run ./repair            # dry run
//	go run ./repair -apply
package main

import (
	"context"
	"flag"
	"log"
	"os"
	"time"

	"github.com/joho/godotenv"

	"leftOrRight/internal/db"
)

func main() {
	apply := flag.Bool("apply", false, "write the repairs; without this the run only reports")
	flag.Parse()

	if _, err := os.Stat(".env"); err == nil {
		if err := godotenv.Load(); err != nil {
			log.Println("warning: .env not loaded:", err)
		}
	}
	pgURL := os.Getenv("DATABASE_URL")
	if pgURL == "" {
		log.Fatal("DATABASE_URL is required")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	store, err := db.New(ctx, pgURL)
	if err != nil {
		log.Fatal(err)
	}
	defer store.Close()

	report, err := store.RepairPrimaryImages(ctx, *apply)
	if err != nil {
		log.Fatalf("repair failed (nothing was written): %v", err)
	}

	log.Printf("\n%s", report)
	if !*apply && report.Repaired > 0 {
		log.Printf("\nthis was a dry run; re-run with -apply to write these %d repairs", report.Repaired)
	}
}
