package importer

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/googlebudget"
)

// FetchPhotosForPlace returns fresh photo proxy URLs for a Google Place ID.
// No classification is performed — photos are returned in Google's default order.
func FetchPhotosForPlace(ctx context.Context, apiKey, googlePlaceID string, limit int) ([]string, error) {
	if limit <= 0 {
		limit = 5
	}
	client := googlebudget.Client(15 * time.Second)
	detail, err := fetchPlaceDetails(ctx, client, apiKey, googlePlaceID)
	if err != nil {
		return nil, fmt.Errorf("fetchPlaceDetails %s: %w", googlePlaceID, err)
	}
	candidates := pickPhotoCandidates(detail.Photos)
	if len(candidates) > limit {
		candidates = candidates[:limit]
	}
	urls := make([]string, 0, len(candidates))
	for _, c := range candidates {
		urls = append(urls, buildGooglePhotoProxyURL(c.Name, 800))
	}
	return urls, nil
}

// MinVisibleImages is the fewest images a restaurant should have on show. It
// matches the fix-images threshold for fetching more.
const MinVisibleImages = 5

// maxAutoSelected caps how many images a refresh turns on; further additions
// are kept hidden as spares for curation.
const maxAutoSelected = 7

// AppendFreshImages adds new photos to a restaurant until it has at least
// targetCount images in total and at least MinVisibleImages on show. URLs
// already present are skipped. Returns the number of images added.
//
// The target used to count only total rows. Photos Google has stopped serving
// stay as hidden rows, so a restaurant whose photos had all died still looked
// full and was never refilled. Hidden rows cannot simply be left out, because
// spares beyond maxAutoSelected are hidden too, hence the visible floor.
//
// Place Details is called before the transaction, so no lock is held across a
// network request. The writes then happen in one transaction that locks the
// restaurant row and recounts, so two concurrent refreshes cannot both decide
// the same images are missing or collide on sort_order.
func AppendFreshImages(ctx context.Context, pool *pgxpool.Pool, apiKey, restaurantID, googlePlaceID string, targetCount int) (int, error) {
	return appendImages(ctx, pool, restaurantID, targetCount, func(limit int) ([]string, error) {
		return FetchPhotosForPlace(ctx, apiKey, googlePlaceID, limit)
	})
}

// appendImages is AppendFreshImages with the Google fetch passed in, so the
// database side can be tested without spending quota.
func appendImages(ctx context.Context, pool *pgxpool.Pool, restaurantID string, targetCount int, fetch func(limit int) ([]string, error)) (int, error) {
	needed := func(q interface {
		QueryRow(context.Context, string, ...any) pgx.Row
	}) (n, selected int, err error) {
		var total int
		if err := q.QueryRow(ctx, `
			select count(*), count(*) filter (where is_selected)
			from restaurant_image where restaurant_id = $1`, restaurantID).Scan(&total, &selected); err != nil {
			return 0, 0, err
		}
		return max(targetCount-total, MinVisibleImages-selected), selected, nil
	}

	want, _, err := needed(pool)
	if err != nil {
		return 0, err
	}
	if want <= 0 {
		return 0, nil
	}

	urls, err := fetch(max(want+5, 10))
	if err != nil {
		return 0, err
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `select 1 from restaurant where id = $1 for update`, restaurantID); err != nil {
		return 0, err
	}
	want, selected, err := needed(tx)
	if err != nil {
		return 0, err
	}
	var nextOrder int
	if err := tx.QueryRow(ctx,
		`select coalesce(max(sort_order) + 1, 0) from restaurant_image where restaurant_id = $1`,
		restaurantID).Scan(&nextOrder); err != nil {
		return 0, err
	}

	added := 0
	for _, u := range urls {
		if added >= want {
			break
		}
		isSelected := selected < maxAutoSelected
		tag, err := tx.Exec(ctx, `
			insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
			values ($1, $2, false, $3, $4)
			on conflict (restaurant_id, url) do nothing
		`, restaurantID, u, isSelected, nextOrder)
		if err != nil {
			return 0, err
		}
		if tag.RowsAffected() == 0 {
			continue // already have it
		}
		nextOrder++
		added++
		if isSelected {
			selected++
		}
	}

	if _, err := tx.Exec(ctx,
		`update restaurant set photos_refreshed_at = now() where id = $1`, restaurantID); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return added, nil
}
