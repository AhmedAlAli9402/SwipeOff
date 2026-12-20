package db

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type AdminRestaurant struct {
	ID              string                 `json:"id"`
	Name            string                 `json:"name"`
	Price           *string                `json:"price"`
	Cuisines        []string               `json:"cuisines"`
	City            *string                `json:"city"`
	PrimaryImageURL *string                `json:"primaryImageUrl"`
	Attributes      map[string]any         `json:"attributes"`
	CreatedAt       time.Time              `json:"createdAt"`
	ImageCount      int                    `json:"imageCount"`
	Images          []AdminRestaurantImage `json:"images,omitempty"`
}

type AdminMovie struct {
	ID         string         `json:"id"`
	Title      string         `json:"title"`
	Year       *int           `json:"year"`
	Genres     []string       `json:"genres"`
	Rating     *float64       `json:"rating"`
	RuntimeMin *int           `json:"runtimeMin"`
	TrailerURL *string        `json:"trailerUrl"`
	PosterURL  *string        `json:"posterUrl"`
	Attributes map[string]any `json:"attributes"`
	CreatedAt  time.Time      `json:"createdAt"`
}

type AdminRestaurantImage struct {
	ID           string `json:"id"`
	RestaurantID string `json:"restaurantId"`
	URL          string `json:"url"`
	IsPrimary    bool   `json:"isPrimary"`
	IsSelected   bool   `json:"isSelected"`
	SortOrder    int    `json:"sortOrder"`
	// Caption names the dish shown, when known. Nil (and so absent from the
	// JSON) for images nobody has captioned, never an empty string.
	Caption *string `json:"caption,omitempty"`
}

type AdminStats struct {
	Restaurants int `json:"restaurants"`
	Movies      int `json:"movies"`
	Images      int `json:"images"`
	// StaleRestaurants have not had their photo set reconciled recently.
	StaleRestaurants int `json:"staleRestaurants"`
	// CuratedImages were chosen by hand and are protected from the sweep.
	CuratedImages int `json:"curatedImages"`
}

// PhotosStaleAfter is how long a restaurant's photo set is trusted before the
// dashboard flags it as needing another look.
const PhotosStaleAfter = 90 * 24 * time.Hour

func (s *Store) AdminGetStats(ctx context.Context) (AdminStats, error) {
	var st AdminStats
	// StaleRestaurants answers "what needs updating?" from photos_refreshed_at
	// instead of leaving it to guesswork.
	err := s.Pool.QueryRow(ctx, `
		select
			(select count(*) from restaurant),
			(select count(*) from movie),
			(select count(*) from restaurant_image),
			(select count(*) from restaurant
			  where photos_refreshed_at is null
			     or photos_refreshed_at < now() - make_interval(secs => $1)),
			(select count(*) from restaurant_image where is_manually_curated)
	`, PhotosStaleAfter.Seconds()).Scan(&st.Restaurants, &st.Movies, &st.Images, &st.StaleRestaurants, &st.CuratedImages)
	return st, err
}

func scanAdminRestaurant(row pgx.Row) (AdminRestaurant, error) {
	var r AdminRestaurant
	var attrsJSON []byte
	err := row.Scan(
		&r.ID, &r.Name, &r.Price, &r.Cuisines, &r.City,
		&r.PrimaryImageURL, &attrsJSON, &r.CreatedAt, &r.ImageCount,
	)
	if err != nil {
		return r, err
	}
	if len(attrsJSON) > 0 {
		_ = json.Unmarshal(attrsJSON, &r.Attributes)
	}
	if r.Attributes == nil {
		r.Attributes = map[string]any{}
	}
	if r.Cuisines == nil {
		r.Cuisines = []string{}
	}
	return r, nil
}

func (s *Store) AdminListRestaurants(ctx context.Context, offset, limit int, search string) ([]AdminRestaurant, int, error) {
	search = strings.TrimSpace(search)
	pattern := "%" + search + "%"
	var total int
	err := s.Pool.QueryRow(ctx, `
		select count(*)
		from restaurant r
		where $1 = ''
		   or r.name ilike $2
		   or coalesce(r.city, '') ilike $2
		   or coalesce(r.attributes->>'google_place_id', '') ilike $2
		   or coalesce(r.attributes->>'restaurant_name_key', '') ilike $2
		   or exists (
			select 1
			from unnest(r.cuisines) cuisine
			where cuisine ilike $2
		   )
	`, search, pattern).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	rows, err := s.Pool.Query(ctx, `
		with image_counts as (
			select restaurant_id, count(*)::int as image_count
			from restaurant_image
			group by restaurant_id
		)
		select r.id, r.name, r.price, r.cuisines, r.city, r.primary_image_url, r.attributes, r.created_at,
		       coalesce(ic.image_count, 0)
		from restaurant r
		left join image_counts ic on ic.restaurant_id = r.id
		where $1 = ''
		   or r.name ilike $2
		   or coalesce(r.city, '') ilike $2
		   or coalesce(r.attributes->>'google_place_id', '') ilike $2
		   or coalesce(r.attributes->>'restaurant_name_key', '') ilike $2
		   or exists (
			select 1
			from unnest(r.cuisines) cuisine
			where cuisine ilike $2
		   )
		order by r.created_at desc
		limit $3 offset $4
	`, search, pattern, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var out []AdminRestaurant
	for rows.Next() {
		r, err := scanAdminRestaurant(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	if out == nil {
		out = []AdminRestaurant{}
	}
	return out, total, nil
}

func (s *Store) AdminGetRestaurant(ctx context.Context, id string) (AdminRestaurant, error) {
	row := s.Pool.QueryRow(ctx, `
		select r.id, r.name, r.price, r.cuisines, r.city, r.primary_image_url, r.attributes, r.created_at,
		       (select count(*) from restaurant_image ri where ri.restaurant_id = r.id)::int
		from restaurant r
		where r.id = $1
	`, id)
	restaurant, err := scanAdminRestaurant(row)
	if err != nil {
		return restaurant, err
	}
	images, err := s.AdminListRestaurantImages(ctx, id)
	if err != nil {
		return restaurant, err
	}
	restaurant.Images = images
	return restaurant, nil
}

func (s *Store) AdminCreateRestaurant(ctx context.Context, name string, price *string, cuisines []string, city *string, attributes map[string]any) (AdminRestaurant, error) {
	attrJSON, _ := json.Marshal(attributes)
	if cuisines == nil {
		cuisines = []string{}
	}
	row := s.Pool.QueryRow(ctx, `
		insert into restaurant (name, price, cuisines, city, attributes)
		values ($1, $2, $3, $4, $5::jsonb)
		returning id, name, price, cuisines, city, primary_image_url, attributes, created_at, 0::int
	`, name, price, cuisines, city, string(attrJSON))
	return scanAdminRestaurant(row)
}

func (s *Store) AdminUpdateRestaurant(ctx context.Context, id, name string, price *string, cuisines []string, city *string, attributes map[string]any) (AdminRestaurant, error) {
	attrJSON, _ := json.Marshal(attributes)
	if cuisines == nil {
		cuisines = []string{}
	}
	tag, err := s.Pool.Exec(ctx, `
		update restaurant
		set name = $2, price = $3, cuisines = $4, city = $5, attributes = $6::jsonb
		where id = $1
	`, id, name, price, cuisines, city, string(attrJSON))
	if err != nil {
		return AdminRestaurant{}, err
	}
	if tag.RowsAffected() == 0 {
		return AdminRestaurant{}, pgx.ErrNoRows
	}
	return s.AdminGetRestaurant(ctx, id)
}

func (s *Store) AdminDeleteRestaurant(ctx context.Context, id string) error {
	tag, err := s.Pool.Exec(ctx, `delete from restaurant where id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return nil
}

func (s *Store) AdminListRestaurantImages(ctx context.Context, restaurantID string) ([]AdminRestaurantImage, error) {
	rows, err := s.Pool.Query(ctx, `
		select id, restaurant_id, url, is_primary, is_selected, sort_order, nullif(btrim(caption), '')
		from restaurant_image
		where restaurant_id = $1
		order by is_primary desc, sort_order asc
	`, restaurantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []AdminRestaurantImage
	for rows.Next() {
		var img AdminRestaurantImage
		if err := rows.Scan(&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.IsSelected, &img.SortOrder, &img.Caption); err != nil {
			return nil, err
		}
		out = append(out, img)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []AdminRestaurantImage{}
	}
	return out, nil
}

func (s *Store) ListSelectedRestaurantImages(ctx context.Context, restaurantID string, limit int) ([]AdminRestaurantImage, error) {
	if limit < 1 || limit > 7 {
		limit = 7
	}
	rows, err := s.Pool.Query(ctx, `
		select id, restaurant_id, url, is_primary, is_selected, sort_order, nullif(btrim(caption), '')
		from restaurant_image
		where restaurant_id = $1 and is_selected = true
		order by is_primary desc, sort_order asc
		limit $2
	`, restaurantID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []AdminRestaurantImage
	for rows.Next() {
		var img AdminRestaurantImage
		if err := rows.Scan(&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.IsSelected, &img.SortOrder, &img.Caption); err != nil {
			return nil, err
		}
		out = append(out, img)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []AdminRestaurantImage{}
	}
	return out, nil
}

// AdminAddRestaurantImage adds an image, or updates the flags of the one already
// stored at that URL. caption follows the AdminUpdateRestaurantImage rules: nil
// leaves an existing caption alone, a pointer to "" clears it.
func (s *Store) AdminAddRestaurantImage(ctx context.Context, restaurantID, url string, isPrimary bool, isSelected bool, sortOrder int, caption *string) (AdminRestaurantImage, error) {
	var img AdminRestaurantImage
	setCaption, newCaption := captionUpdate(caption)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return img, err
	}
	defer tx.Rollback(ctx)

	existing := tx.QueryRow(ctx, `
		select id, restaurant_id, url, is_primary, is_selected, sort_order, nullif(btrim(caption), '')
		from restaurant_image where restaurant_id=$1 and url=$2 limit 1
	`, restaurantID, url)
	if err := existing.Scan(&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.IsSelected, &img.SortOrder, &img.Caption); err == nil {
		if isPrimary {
			isSelected = true
		}
		if isSelected && !img.IsSelected {
			var selectedCount int
			if err := tx.QueryRow(ctx, `select count(*) from restaurant_image where restaurant_id = $1 and is_selected = true`, restaurantID).Scan(&selectedCount); err != nil {
				return img, err
			}
			if selectedCount >= 7 {
				return img, errors.New("selected image limit reached")
			}
		}
		if isPrimary {
			if _, err := tx.Exec(ctx, `update restaurant_image set is_primary = false where restaurant_id = $1`, restaurantID); err != nil {
				return img, err
			}
			if _, err := tx.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, url, restaurantID); err != nil {
				return img, err
			}
		}
		if _, err := tx.Exec(ctx, `
			update restaurant_image set is_primary = $2, is_selected = $3, sort_order = $4,
			       caption = case when $5::boolean then $6::text else caption end
			where id = $1
		`, img.ID, isPrimary, isSelected, sortOrder, setCaption, newCaption); err != nil {
			return img, err
		}
		img.IsPrimary = isPrimary
		img.IsSelected = isSelected
		img.SortOrder = sortOrder
		if setCaption {
			img.Caption = newCaption
		}
		return img, tx.Commit(ctx)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return img, err
	}

	if isPrimary {
		isSelected = true
		if _, err := tx.Exec(ctx, `update restaurant_image set is_primary = false where restaurant_id = $1`, restaurantID); err != nil {
			return img, err
		}
	}
	if isSelected {
		var selectedCount int
		if err := tx.QueryRow(ctx, `select count(*) from restaurant_image where restaurant_id = $1 and is_selected = true`, restaurantID).Scan(&selectedCount); err != nil {
			return img, err
		}
		if selectedCount >= 7 {
			return img, errors.New("selected image limit reached")
		}
	}

	err = tx.QueryRow(ctx, `
		insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order, caption)
		values ($1, $2, $3, $4, $5, $6)
		returning id, restaurant_id, url, is_primary, is_selected, sort_order, caption
	`, restaurantID, url, isPrimary, isSelected, sortOrder, newCaption).Scan(
		&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.IsSelected, &img.SortOrder, &img.Caption,
	)
	if err != nil {
		return img, err
	}
	if isPrimary {
		if _, err := tx.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, url, restaurantID); err != nil {
			return img, err
		}
	}
	return img, tx.Commit(ctx)
}

// AdminUpdateRestaurantImage rewrites an image's URL and flags. caption is
// optional so that callers which predate captions keep working: nil leaves the
// stored caption untouched, a pointer to a blank string clears it, anything
// else replaces it (trimmed, inner whitespace collapsed).
func (s *Store) AdminUpdateRestaurantImage(ctx context.Context, id, url string, isPrimary bool, isSelected bool, sortOrder int, caption *string) error {
	setCaption, newCaption := captionUpdate(caption)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var restaurantID, oldURL string
	var wasPrimary bool
	var wasSelected bool
	err = tx.QueryRow(ctx, `
		select restaurant_id, url, is_primary, is_selected
		from restaurant_image
		where id = $1
		for update
	`, id).Scan(&restaurantID, &oldURL, &wasPrimary, &wasSelected)
	if err != nil {
		return err
	}

	if isPrimary {
		isSelected = true
		if _, err := tx.Exec(ctx, `update restaurant_image set is_primary = false where restaurant_id = $1`, restaurantID); err != nil {
			return err
		}
	}
	if isSelected && !wasSelected {
		var selectedCount int
		if err := tx.QueryRow(ctx, `select count(*) from restaurant_image where restaurant_id = $1 and is_selected = true`, restaurantID).Scan(&selectedCount); err != nil {
			return err
		}
		if selectedCount >= 7 {
			return errors.New("selected image limit reached")
		}
	}

	tag, err := tx.Exec(ctx, `
		update restaurant_image set url = $2, is_primary = $3, is_selected = $4, sort_order = $5,
		       caption = case when $6::boolean then $7::text else caption end
		where id = $1
	`, id, url, isPrimary, isSelected, sortOrder, setCaption, newCaption)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}

	if isPrimary {
		if _, err := tx.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, url, restaurantID); err != nil {
			return err
		}
	} else if wasPrimary {
		var nextID string
		var nextURL *string
		err := tx.QueryRow(ctx, `
			select id, url from restaurant_image
			where restaurant_id = $1 and id <> $2
			order by is_primary desc, sort_order asc
			limit 1
		`, restaurantID, id).Scan(&nextID, &nextURL)
		if errors.Is(err, pgx.ErrNoRows) {
			nextURL = nil
		} else if err != nil {
			return err
		}
		if nextURL != nil {
			if _, err := tx.Exec(ctx, `update restaurant_image set is_primary = true, is_selected = true where id = $1`, nextID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, nextURL, restaurantID); err != nil {
			return err
		}
	} else {
		tag, err := tx.Exec(ctx, `
			update restaurant
			set primary_image_url = $1
			where id = $2 and primary_image_url = $3
		`, url, restaurantID, oldURL)
		if err != nil {
			return err
		}
		_ = tag
	}

	return tx.Commit(ctx)
}

func (s *Store) AdminDeleteRestaurantImage(ctx context.Context, id string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var restaurantID string
	var deletedURL string
	var wasPrimary bool
	err = tx.QueryRow(ctx, `
		delete from restaurant_image where id = $1
		returning restaurant_id, url, is_primary
	`, id).Scan(&restaurantID, &deletedURL, &wasPrimary)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var primaryURL *string
	err = tx.QueryRow(ctx, `select primary_image_url from restaurant where id = $1`, restaurantID).Scan(&primaryURL)
	if err != nil {
		return err
	}

	if wasPrimary || (primaryURL != nil && *primaryURL == deletedURL) {
		var nextID string
		var nextURL *string
		err := tx.QueryRow(ctx, `
			select id, url from restaurant_image
			where restaurant_id = $1
			order by sort_order asc limit 1
		`, restaurantID).Scan(&nextID, &nextURL)
		if errors.Is(err, pgx.ErrNoRows) {
			nextURL = nil
		} else if err != nil {
			return err
		}
		if nextURL != nil {
			if _, err := tx.Exec(ctx, `update restaurant_image set is_primary = true, is_selected = true where id = $1`, nextID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, nextURL, restaurantID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func scanAdminMovie(row pgx.Row) (AdminMovie, error) {
	var m AdminMovie
	var attrsJSON []byte
	err := row.Scan(
		&m.ID, &m.Title, &m.Year, &m.Genres, &m.Rating,
		&m.RuntimeMin, &m.TrailerURL, &m.PosterURL, &attrsJSON, &m.CreatedAt,
	)
	if err != nil {
		return m, err
	}
	if len(attrsJSON) > 0 {
		_ = json.Unmarshal(attrsJSON, &m.Attributes)
	}
	if m.Attributes == nil {
		m.Attributes = map[string]any{}
	}
	if m.Genres == nil {
		m.Genres = []string{}
	}
	return m, nil
}

func (s *Store) AdminListMovies(ctx context.Context, offset, limit int, search string) ([]AdminMovie, int, error) {
	pattern := "%" + search + "%"
	var total int
	err := s.Pool.QueryRow(ctx, `select count(*) from movie where title ilike $1`, pattern).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	rows, err := s.Pool.Query(ctx, `
		select id, title, year, genres, rating, runtime_min, trailer_url, poster_url, attributes, created_at
		from movie
		where title ilike $1
		order by created_at desc
		limit $2 offset $3
	`, pattern, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var out []AdminMovie
	for rows.Next() {
		m, err := scanAdminMovie(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, m)
	}
	if out == nil {
		out = []AdminMovie{}
	}
	return out, total, nil
}

func (s *Store) AdminGetMovie(ctx context.Context, id string) (AdminMovie, error) {
	row := s.Pool.QueryRow(ctx, `
		select id, title, year, genres, rating, runtime_min, trailer_url, poster_url, attributes, created_at
		from movie where id = $1
	`, id)
	return scanAdminMovie(row)
}

func (s *Store) AdminCreateMovie(ctx context.Context, title string, year *int, genres []string, rating *float64, runtimeMin *int, trailerURL *string, posterURL *string, attributes map[string]any) (AdminMovie, error) {
	attrJSON, _ := json.Marshal(attributes)
	if genres == nil {
		genres = []string{}
	}
	row := s.Pool.QueryRow(ctx, `
		insert into movie (title, year, genres, rating, runtime_min, trailer_url, poster_url, attributes)
		values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
		returning id, title, year, genres, rating, runtime_min, trailer_url, poster_url, attributes, created_at
	`, title, year, genres, rating, runtimeMin, trailerURL, posterURL, string(attrJSON))
	return scanAdminMovie(row)
}

func (s *Store) AdminUpdateMovie(ctx context.Context, id, title string, year *int, genres []string, rating *float64, runtimeMin *int, trailerURL *string, posterURL *string, attributes map[string]any) (AdminMovie, error) {
	attrJSON, _ := json.Marshal(attributes)
	if genres == nil {
		genres = []string{}
	}
	_, err := s.Pool.Exec(ctx, `
		update movie
		set title = $2, year = $3, genres = $4, rating = $5,
		    runtime_min = $6, trailer_url = $7, poster_url = $8, attributes = $9::jsonb
		where id = $1
	`, id, title, year, genres, rating, runtimeMin, trailerURL, posterURL, string(attrJSON))
	if err != nil {
		return AdminMovie{}, err
	}
	return s.AdminGetMovie(ctx, id)
}

func (s *Store) AdminDeleteMovie(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `delete from movie where id = $1`, id)
	return err
}

// MarkPhotoUnavailable hides every stored image whose proxy URL carries the
// given Google photo name, returning the restaurant it belonged to and whether
// one of the hidden rows was the primary.
//
// The rows are hidden (is_selected = false) rather than deleted so that the
// dashboard can still see them and a later reconcile can replace them. Returns
// an empty restaurant ID when the photo is not one of ours.
//
// The photo name reaches us from an unauthenticated request, so it must only
// ever hide the one photo it names exactly. This used to be a LIKE substring
// match, where `_` is a wildcard and a truncated name matches as a prefix:
// `places/<id>/photos/_` hid every photo of a place. Now strpos (which has no
// wildcards) narrows the candidates and each URL's own `name` parameter is
// compared for equality before anything is written. That is a sequential scan
// of restaurant_image; it is acceptable because the caller runs this at most
// once per photo name per hour, off the request path.
func (s *Store) MarkPhotoUnavailable(ctx context.Context, photoName string) (restaurantID string, wasPrimary bool, err error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `
		select id::text, url from restaurant_image
		where strpos(url, $1) > 0 and is_selected = true
		for update
	`, url.QueryEscape(photoName))
	if err != nil {
		return "", false, err
	}
	var ids []string
	for rows.Next() {
		var id, imageURL string
		if err := rows.Scan(&id, &imageURL); err != nil {
			rows.Close()
			return "", false, err
		}
		if photoNameFromProxyURL(imageURL) == photoName {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return "", false, err
	}
	if len(ids) == 0 {
		return "", false, nil
	}

	rows, err = tx.Query(ctx, `
		update restaurant_image
		set is_selected = false
		where id = any($1::uuid[])
		returning restaurant_id::text, is_primary
	`, ids)
	if err != nil {
		return "", false, err
	}
	for rows.Next() {
		var id string
		var primary bool
		if err := rows.Scan(&id, &primary); err != nil {
			rows.Close()
			return "", false, err
		}
		restaurantID = id
		wasPrimary = wasPrimary || primary
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return "", false, err
	}
	return restaurantID, wasPrimary, tx.Commit(ctx)
}

// IsKnownPhoto reports whether photoName is a photo of one of our restaurants.
//
// The photo proxy is unauthenticated and every cache miss is a billed Google
// request, so it must only ever spend quota on photos we actually show. The
// place ID embedded in the name finds the candidate restaurants through
// restaurant_google_place_id_idx; their image URLs are then matched exactly.
// Hidden rows count: the dashboard still displays them.
func (s *Store) IsKnownPhoto(ctx context.Context, photoName string) (bool, error) {
	parts := strings.Split(photoName, "/")
	if len(parts) != 4 || parts[0] != "places" || parts[2] != "photos" {
		return false, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select i.url from restaurant r
		join restaurant_image i on i.restaurant_id = r.id
		where r.attributes->>'google_place_id' = $1
		union all
		select r.primary_image_url from restaurant r
		where r.attributes->>'google_place_id' = $1 and r.primary_image_url is not null
	`, parts[1])
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var u string
		if err := rows.Scan(&u); err != nil {
			return false, err
		}
		if photoNameFromProxyURL(u) == photoName {
			return true, nil
		}
	}
	return false, rows.Err()
}

// photoNameFromProxyURL returns the Google photo name a stored proxy URL
// carries, or "" when the URL is not one of ours.
func photoNameFromProxyURL(imageURL string) string {
	parsed, err := url.Parse(imageURL)
	if err != nil || !strings.HasSuffix(parsed.Path, "/google-places/photo") {
		return ""
	}
	return parsed.Query().Get("name")
}

// VisibleImages reports how many of a restaurant's images are on show and
// whether it currently has a primary.
func (s *Store) VisibleImages(ctx context.Context, restaurantID string) (visible int, hasPrimary bool, err error) {
	err = s.Pool.QueryRow(ctx, `
		select
			(select count(*) from restaurant_image where restaurant_id = $1 and is_selected),
			coalesce((select primary_image_url is not null from restaurant where id = $1), false)
	`, restaurantID).Scan(&visible, &hasPrimary)
	return visible, hasPrimary, err
}

// ClearPrimaryImage leaves a restaurant with no primary, for when it has no
// visible image left to promote. Pointing at a hidden one would bring back a
// photo Google stopped serving.
func (s *Store) ClearPrimaryImage(ctx context.Context, restaurantID string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx,
		`update restaurant_image set is_primary = false where restaurant_id = $1 and is_primary`,
		restaurantID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`update restaurant set primary_image_url = null where id = $1`, restaurantID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SetPrimaryImage points a restaurant at one of its images, atomically.
//
// This was three separate statements with the first two errors discarded, so an
// interruption could leave a restaurant with no primary at all, or with
// primary_image_url naming one image while a different row carried the
// is_primary flag — the same inconsistency the repair tool exists to clean up.
// Now one transaction, and is_selected comes along because a primary that is
// hidden from the app is not a primary.
func (s *Store) SetPrimaryImage(ctx context.Context, restaurantID, url string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx,
		`update restaurant_image set is_primary = false where restaurant_id = $1 and url <> $2`,
		restaurantID, url); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`update restaurant_image set is_primary = true, is_selected = true where restaurant_id = $1 and url = $2`,
		restaurantID, url); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`update restaurant set primary_image_url = $2 where id = $1`,
		restaurantID, url); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ImageToCheck is one image the fix-images sweep may need to verify.
type ImageToCheck struct {
	ID        string
	URL       string
	IsPrimary bool
}

// ListImagesDueForCheck returns a restaurant's images that have not been
// verified against Google within freshFor.
//
// Every image was re-probed on every run, and each probe is a billed Places
// Photo request. Photo names do not rot minute to minute, so re-checking one
// verified yesterday spends quota to learn nothing. Rows never checked come
// first, since they are the ones we know least about.
//
// Manually curated images are excluded outright: a human chose them, and the
// sweep deletes what it cannot verify.
func (s *Store) ListImagesDueForCheck(ctx context.Context, restaurantID string, freshFor time.Duration) ([]ImageToCheck, error) {
	rows, err := s.Pool.Query(ctx, `
		select id::text, url, is_primary
		from restaurant_image
		where restaurant_id = $1
		  and not is_manually_curated
		  and (last_checked_at is null or last_checked_at < now() - make_interval(secs => $2))
		order by last_checked_at asc nulls first, is_primary desc, sort_order asc
	`, restaurantID, freshFor.Seconds())
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ImageToCheck{}
	for rows.Next() {
		var img ImageToCheck
		if err := rows.Scan(&img.ID, &img.URL, &img.IsPrimary); err != nil {
			return nil, err
		}
		out = append(out, img)
	}
	return out, rows.Err()
}

// MarkImagesChecked records that these images were verified as present just now,
// so the next sweep can skip them.
func (s *Store) MarkImagesChecked(ctx context.Context, imageIDs []string) error {
	if len(imageIDs) == 0 {
		return nil
	}
	_, err := s.Pool.Exec(ctx,
		`update restaurant_image set last_checked_at = now() where id = any($1::uuid[])`, imageIDs)
	return err
}

// MarkPhotosRefreshed stamps when a restaurant's photo set was last reconciled,
// which is what answers "which restaurants need attention?" without guessing.
func (s *Store) MarkPhotosRefreshed(ctx context.Context, restaurantID string) error {
	_, err := s.Pool.Exec(ctx,
		`update restaurant set photos_refreshed_at = now() where id = $1`, restaurantID)
	return err
}

// CountRestaurantsNeedingRefresh reports how many restaurants have not had their
// photos reconciled within staleAfter.
func (s *Store) CountRestaurantsNeedingRefresh(ctx context.Context, staleAfter time.Duration) (int, error) {
	var n int
	err := s.Pool.QueryRow(ctx, `
		select count(*) from restaurant
		where photos_refreshed_at is null or photos_refreshed_at < now() - make_interval(secs => $1)
	`, staleAfter.Seconds()).Scan(&n)
	return n, err
}
