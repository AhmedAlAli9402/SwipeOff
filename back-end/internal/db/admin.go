package db

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type AdminRestaurant struct {
	ID             string         `json:"id"`
	Name           string         `json:"name"`
	Price          *string        `json:"price"`
	Cuisines       []string       `json:"cuisines"`
	City           *string        `json:"city"`
	PrimaryImageURL *string       `json:"primaryImageUrl"`
	Attributes     map[string]any `json:"attributes"`
	CreatedAt      time.Time      `json:"createdAt"`
	ImageCount     int            `json:"imageCount"`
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
	SortOrder    int    `json:"sortOrder"`
}

type AdminStats struct {
	Restaurants int `json:"restaurants"`
	Movies      int `json:"movies"`
	Images      int `json:"images"`
}

func (s *Store) AdminGetStats(ctx context.Context) (AdminStats, error) {
	var st AdminStats
	err := s.Pool.QueryRow(ctx, `
		select
			(select count(*) from restaurant),
			(select count(*) from movie),
			(select count(*) from restaurant_image)
	`).Scan(&st.Restaurants, &st.Movies, &st.Images)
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
	pattern := "%" + search + "%"
	var total int
	err := s.Pool.QueryRow(ctx, `select count(*) from restaurant where name ilike $1`, pattern).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	rows, err := s.Pool.Query(ctx, `
		select r.id, r.name, r.price, r.cuisines, r.city, r.primary_image_url, r.attributes, r.created_at,
		       (select count(*) from restaurant_image ri where ri.restaurant_id = r.id)::int
		from restaurant r
		where r.name ilike $1
		order by r.created_at desc
		limit $2 offset $3
	`, pattern, limit, offset)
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
	return scanAdminRestaurant(row)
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
	_, err := s.Pool.Exec(ctx, `
		update restaurant
		set name = $2, price = $3, cuisines = $4, city = $5, attributes = $6::jsonb
		where id = $1
	`, id, name, price, cuisines, city, string(attrJSON))
	if err != nil {
		return AdminRestaurant{}, err
	}
	return s.AdminGetRestaurant(ctx, id)
}

func (s *Store) AdminDeleteRestaurant(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `delete from restaurant_image where restaurant_id = $1`, id)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `delete from restaurant where id = $1`, id)
	return err
}

func (s *Store) AdminListRestaurantImages(ctx context.Context, restaurantID string) ([]AdminRestaurantImage, error) {
	rows, err := s.Pool.Query(ctx, `
		select id, restaurant_id, url, is_primary, sort_order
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
		if err := rows.Scan(&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.SortOrder); err != nil {
			return nil, err
		}
		out = append(out, img)
	}
	if out == nil {
		out = []AdminRestaurantImage{}
	}
	return out, nil
}

func (s *Store) AdminAddRestaurantImage(ctx context.Context, restaurantID, url string, isPrimary bool, sortOrder int) (AdminRestaurantImage, error) {
	var img AdminRestaurantImage
	// Return existing row if URL already exists for this restaurant
	existing := s.Pool.QueryRow(ctx, `
		select id, restaurant_id, url, is_primary, sort_order
		from restaurant_image where restaurant_id=$1 and url=$2 limit 1
	`, restaurantID, url)
	if err := existing.Scan(&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.SortOrder); err == nil {
		return img, nil
	}
	err := s.Pool.QueryRow(ctx, `
		insert into restaurant_image (restaurant_id, url, is_primary, sort_order)
		values ($1, $2, $3, $4)
		returning id, restaurant_id, url, is_primary, sort_order
	`, restaurantID, url, isPrimary, sortOrder).Scan(
		&img.ID, &img.RestaurantID, &img.URL, &img.IsPrimary, &img.SortOrder,
	)
	if err != nil {
		return img, err
	}
	if isPrimary {
		_, _ = s.Pool.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, url, restaurantID)
	}
	return img, nil
}

func (s *Store) AdminUpdateRestaurantImage(ctx context.Context, id, url string, isPrimary bool, sortOrder int) error {
	var restaurantID string
	err := s.Pool.QueryRow(ctx, `
		update restaurant_image set url = $2, is_primary = $3, sort_order = $4
		where id = $1
		returning restaurant_id
	`, id, url, isPrimary, sortOrder).Scan(&restaurantID)
	if err != nil {
		return err
	}
	if isPrimary {
		_, _ = s.Pool.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, url, restaurantID)
	}
	return nil
}

func (s *Store) AdminDeleteRestaurantImage(ctx context.Context, id string) error {
	var restaurantID string
	var wasPrimary bool
	err := s.Pool.QueryRow(ctx, `
		delete from restaurant_image where id = $1
		returning restaurant_id, is_primary
	`, id).Scan(&restaurantID, &wasPrimary)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if wasPrimary {
		var nextURL *string
		_ = s.Pool.QueryRow(ctx, `
			select url from restaurant_image
			where restaurant_id = $1
			order by sort_order asc limit 1
		`, restaurantID).Scan(&nextURL)
		_, _ = s.Pool.Exec(ctx, `update restaurant set primary_image_url = $1 where id = $2`, nextURL, restaurantID)
	}
	return nil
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
