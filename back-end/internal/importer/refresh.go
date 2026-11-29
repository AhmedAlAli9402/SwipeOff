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

// RefreshResult reports what RefreshGooglePhotos changed for one restaurant.
type RefreshResult struct {
	Fresh      int    // photos Google returned
	Added      int    // of those, new to the restaurant
	Hidden     int    // old Google photos taken off the card
	NewPrimary string // the primary it switched to; "" when unchanged or cleared
}

// RefreshGooglePhotos replaces a restaurant's Google photos with the ones
// Google lists for the place now, for the cost of one Place Details request.
//
// Google photo names expire, and an expired one cannot be renewed: the place
// has to be asked for its current list. Checking each stored photo first would
// spend a billed request per photo (about 19 per restaurant) to learn what one
// Details call already says, so this does not check them.
func RefreshGooglePhotos(ctx context.Context, pool *pgxpool.Pool, apiKey, restaurantID, googlePlaceID string) (RefreshResult, error) {
	urls, err := FetchPhotosForPlace(ctx, apiKey, googlePlaceID, 20)
	if err != nil {
		return RefreshResult{}, err
	}
	return reconcileGooglePhotos(ctx, pool, restaurantID, urls)
}

// reconcileGooglePhotos makes fresh (Google's current photos, best first) the
// restaurant's Google photos, in one transaction:
//
//   - Google photos not in fresh are hidden, not deleted, so a mistaken run can
//     be undone by selecting them again. Hand-picked ones (is_manually_curated)
//     are left alone; if they have expired, the photo proxy hides them when it
//     sees Google's answer.
//   - Fresh photos are added, or shown again if already present, up to
//     maxAutoSelected on show; the rest are kept hidden as spares.
//   - If the primary was a Google photo that is no longer listed, the first
//     fresh photo on show becomes the primary. Bundled, uploaded and
//     hand-picked primaries are kept.
//
// An empty fresh list changes nothing: no photos from Google is not evidence
// that the ones we have stopped working.
func reconcileGooglePhotos(ctx context.Context, pool *pgxpool.Pool, restaurantID string, fresh []string) (RefreshResult, error) {
	res := RefreshResult{Fresh: len(fresh)}
	if len(fresh) == 0 {
		return res, nil
	}
	isFresh := make(map[string]bool, len(fresh))
	for _, u := range fresh {
		isFresh[u] = true
	}

	// Four round trips: begin, read, one batch of writes, commit. The writes
	// were one statement per photo, about 35 per restaurant, which took eight
	// seconds a restaurant against a database across the world.
	tx, err := pool.Begin(ctx)
	if err != nil {
		return res, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	type imageRow struct {
		selected, curated bool
	}
	rows, err := tx.Query(ctx, `
		select r.primary_image_url, i.url, i.is_selected, i.is_manually_curated, i.sort_order
		from restaurant r
		left join restaurant_image i on i.restaurant_id = r.id
		where r.id = $1
		order by i.sort_order
		for update of r`, restaurantID)
	if err != nil {
		return res, err
	}
	var primary *string
	existing := map[string]imageRow{}
	var order []string
	nextOrder := 0 // one past the highest sort_order
	found := false
	for rows.Next() {
		var u *string
		var sel, cur *bool
		var so *int
		if err := rows.Scan(&primary, &u, &sel, &cur, &so); err != nil {
			rows.Close()
			return res, err
		}
		found = true
		if u != nil {
			existing[*u] = imageRow{selected: *sel, curated: *cur}
			order = append(order, *u)
			if *so >= nextOrder {
				nextOrder = *so + 1
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}
	if !found {
		return res, pgx.ErrNoRows
	}

	// Decide everything first.
	var hide []string
	hidden := map[string]bool{}
	selected := 0
	for _, u := range order {
		r := existing[u]
		if !r.selected || isFresh[u] {
			continue
		}
		if isGooglePhotoURL(u) && !r.curated {
			hide = append(hide, u)
			hidden[u] = true
			continue
		}
		selected++ // kept on show: counts towards the cap before any fresh photo
	}
	var reselect, insURLs []string
	var insShow []bool
	var insOrder []int32
	firstShown := ""
	for _, u := range fresh {
		show := selected < maxAutoSelected
		if r, ok := existing[u]; ok {
			// Already ours and on show stays on show; a hidden one comes back
			// only while there is room.
			show = show || r.selected
			if show && !r.selected {
				reselect = append(reselect, u)
			}
		} else {
			insURLs = append(insURLs, u)
			insShow = append(insShow, show)
			insOrder = append(insOrder, int32(nextOrder))
			nextOrder++
		}
		if show {
			selected++
			if firstShown == "" {
				firstShown = u
			}
		}
	}
	keepPrimary := primary != nil && *primary != "" &&
		(!isGooglePhotoURL(*primary) || isFresh[*primary] || existing[*primary].curated)
	next := ""
	if !keepPrimary {
		next = firstShown
		if next == "" {
			// Every slot on show went to kept photos: promote the first of those.
			for _, u := range order {
				if existing[u].selected && !hidden[u] {
					next = u
					break
				}
			}
		}
	}

	b := &pgx.Batch{}
	if len(hide) > 0 {
		b.Queue(`update restaurant_image set is_selected = false, is_primary = false
			where restaurant_id = $1 and url = any($2)`, restaurantID, hide)
	}
	if len(reselect) > 0 {
		b.Queue(`update restaurant_image set is_selected = true
			where restaurant_id = $1 and url = any($2)`, restaurantID, reselect)
	}
	if len(insURLs) > 0 {
		b.Queue(`insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
			select $1, u, false, s, o from unnest($2::text[], $3::bool[], $4::int[]) as t(u, s, o)`,
			restaurantID, insURLs, insShow, insOrder)
	}
	// Fresh photos came straight from Google, so they are verified as of now.
	b.Queue(`update restaurant_image set last_checked_at = now()
		where restaurant_id = $1 and url = any($2)`, restaurantID, fresh)
	if keepPrimary {
		b.Queue(`update restaurant set photos_refreshed_at = now() where id = $1`, restaurantID)
	} else {
		var primaryURL any // nothing on show: clear it rather than name a hidden image
		if next != "" {
			primaryURL = next
		}
		b.Queue(`update restaurant_image set is_primary = (url = $2) where restaurant_id = $1`, restaurantID, next)
		b.Queue(`update restaurant set primary_image_url = $2, photos_refreshed_at = now() where id = $1`,
			restaurantID, primaryURL)
		res.NewPrimary = next
	}
	if err := tx.SendBatch(ctx, b).Close(); err != nil {
		return res, err
	}
	if err := tx.Commit(ctx); err != nil {
		return res, err
	}
	res.Added = len(insURLs)
	res.Hidden = len(hide)
	return res, nil
}
