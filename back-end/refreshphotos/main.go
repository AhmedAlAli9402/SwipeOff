// Command refreshphotos replaces restaurants' Google photos with the ones
// Google lists for each place now: one Place Details request per restaurant.
//
// Google photo names expire, and the app cannot show an expired one. See
// importer.RefreshGooglePhotos for what changes; old photos are hidden, not
// deleted. Restaurants refreshed longest ago (or never) go first.
//
// Reports what it would do and exits, unless -apply is passed:
//
//	cd back-end
//	go run ./refreshphotos -limit 30            # dry run, no Google requests
//	go run ./refreshphotos -limit 30 -apply
//
// Each restaurant is its own transaction, so a run stopped part-way (Ctrl-C)
// leaves finished restaurants refreshed and the rest untouched; running again
// picks up the ones not yet done.
//
// Requests count against GOOGLE_DAILY_REQUEST_LIMIT like the server's.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/joho/godotenv"

	"leftOrRight/internal/db"
	"leftOrRight/internal/googlebudget"
	"leftOrRight/internal/importer"
)

type target struct {
	id, name, placeID string
	googlePhotos      int
}

func main() {
	limit := flag.Int("limit", 0, "how many restaurants to refresh (required)")
	apply := flag.Bool("apply", false, "call Google and write the changes; without this the run only lists")
	workers := flag.Int("workers", 6, "restaurants refreshed at once")
	flag.Parse()
	if *limit <= 0 {
		log.Fatal("-limit is required: how many restaurants to refresh")
	}

	if _, err := os.Stat(".env"); err == nil {
		if err := godotenv.Load(); err != nil {
			log.Println("warning: .env not loaded:", err)
		}
	}
	pgURL := os.Getenv("DATABASE_URL")
	if pgURL == "" {
		log.Fatal("DATABASE_URL is required")
	}
	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if *apply && apiKey == "" {
		log.Fatal("GOOGLE_PLACES_API_KEY is required with -apply")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	store, err := db.New(ctx, pgURL)
	if err != nil {
		log.Fatal(err)
	}
	defer store.Close()

	rows, err := store.Pool.Query(ctx, `
		select r.id::text, r.name, r.attributes->>'google_place_id',
		       count(*) filter (where i.is_selected and strpos(i.url, '/google-places/photo') > 0)
		from restaurant r
		join restaurant_image i on i.restaurant_id = r.id
		where coalesce(r.attributes->>'google_place_id', '') <> ''
		group by r.id
		having count(*) filter (where i.is_selected and strpos(i.url, '/google-places/photo') > 0) > 0
		order by r.photos_refreshed_at nulls first, r.id
		limit $1`, *limit)
	if err != nil {
		log.Fatal(err)
	}
	var targets []target
	for rows.Next() {
		var t target
		if err := rows.Scan(&t.id, &t.name, &t.placeID, &t.googlePhotos); err != nil {
			log.Fatal(err)
		}
		targets = append(targets, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		log.Fatal(err)
	}

	if !*apply {
		for _, t := range targets {
			fmt.Printf("%s  %-40s %2d Google photos on show\n", t.id, t.name, t.googlePhotos)
		}
		fmt.Printf("\ndry run: %d restaurants, one Place Details request each; re-run with -apply\n", len(targets))
		return
	}

	var (
		mu                          sync.Mutex
		done, failed, added, hidden int
		budgetSpent                 atomic.Bool
		wg                          sync.WaitGroup
	)
	queue := make(chan target)
	for w := 0; w < max(*workers, 1); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range queue {
				res, err := importer.RefreshGooglePhotos(ctx, store.Pool, apiKey, t.id, t.placeID)
				mu.Lock()
				switch {
				case errors.Is(err, googlebudget.ErrExhausted):
					budgetSpent.Store(true)
				case err != nil:
					failed++
					fmt.Printf("FAIL %s  %-40s %v\n", t.id, t.name, err)
				default:
					done++
					added += res.Added
					hidden += res.Hidden
					primary := "kept"
					if res.NewPrimary != "" {
						primary = "replaced"
					}
					fmt.Printf("ok   %s  %-40s fresh %2d, added %2d, hidden %2d, primary %s\n",
						t.id, t.name, res.Fresh, res.Added, res.Hidden, primary)
				}
				mu.Unlock()
			}
		}()
	}
	for _, t := range targets {
		if ctx.Err() != nil || budgetSpent.Load() {
			break
		}
		queue <- t
	}
	close(queue)
	wg.Wait()
	if budgetSpent.Load() {
		fmt.Println("daily Google request budget spent; stopped early")
	}
	fmt.Printf("\nrefreshed %d, failed %d; %d photos added, %d hidden; %d Google requests used today\n",
		done, failed, added, hidden, googlebudget.Shared().Used())
}
