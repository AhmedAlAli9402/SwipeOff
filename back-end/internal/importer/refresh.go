package importer

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// FetchPhotosForPlace returns fresh photo proxy URLs for a Google Place ID.
// No classification is performed — photos are returned in Google's default order.
func FetchPhotosForPlace(ctx context.Context, apiKey, googlePlaceID string, limit int) ([]string, error) {
	if limit <= 0 {
		limit = 5
	}
	client := &http.Client{Timeout: 15 * time.Second}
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

// AppendFreshImages adds new photos to a restaurant until it has at least targetCount
// images total. Skips URLs already present. Returns the number of images added.
func AppendFreshImages(ctx context.Context, pool *pgxpool.Pool, apiKey, restaurantID, googlePlaceID string, targetCount int) (int, error) {
	var currentCount int
	if err := pool.QueryRow(ctx, `select count(*) from restaurant_image where restaurant_id=$1`, restaurantID).Scan(&currentCount); err != nil {
		return 0, err
	}
	var selectedCount int
	if err := pool.QueryRow(ctx, `select count(*) from restaurant_image where restaurant_id=$1 and is_selected=true`, restaurantID).Scan(&selectedCount); err != nil {
		return 0, err
	}
	needed := targetCount - currentCount
	if needed <= 0 {
		return 0, nil
	}

	fetchLimit := needed + 5
	if fetchLimit < 10 {
		fetchLimit = 10
	}
	urls, err := FetchPhotosForPlace(ctx, apiKey, googlePlaceID, fetchLimit)
	if err != nil {
		return 0, err
	}

	var maxOrder int
	_ = pool.QueryRow(ctx, `select coalesce(max(sort_order), -1) from restaurant_image where restaurant_id=$1`, restaurantID).Scan(&maxOrder)

	added := 0
	for _, u := range urls {
		if added >= needed {
			break
		}
		var exists bool
		_ = pool.QueryRow(ctx, `select exists(select 1 from restaurant_image where restaurant_id=$1 and url=$2)`, restaurantID, u).Scan(&exists)
		if exists {
			continue
		}
		maxOrder++
		isSelected := selectedCount < 7
		if _, err = pool.Exec(ctx, `
			insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
			values ($1, $2, false, $3, $4)
		`, restaurantID, u, isSelected, maxOrder); err != nil {
			return added, err
		}
		if isSelected {
			selectedCount++
		}
		added++
	}
	return added, nil
}
