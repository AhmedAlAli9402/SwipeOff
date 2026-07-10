package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/importer"
)

func adminAuthMiddleware(token string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			auth := r.Header.Get("Authorization")
			if auth != "Bearer "+token {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func parsePageLimit(r *http.Request) (offset, limit int) {
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	limit, _ = strconv.Atoi(r.URL.Query().Get("limit"))
	if limit < 1 || limit > 100 {
		limit = 20
	}
	offset = (page - 1) * limit
	return offset, limit
}

func (s *Server) adminGetStats(w http.ResponseWriter, r *http.Request) {
	stats, err := s.store.AdminGetStats(r.Context())
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(stats)
}

func (s *Server) adminListRestaurants(w http.ResponseWriter, r *http.Request) {
	offset, limit := parsePageLimit(r)
	search := r.URL.Query().Get("search")
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}

	items, total, err := s.store.AdminListRestaurants(r.Context(), offset, limit, search)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func (s *Server) adminGetRestaurant(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	restaurant, err := s.store.AdminGetRestaurant(r.Context(), id)
	if err != nil {
		http.Error(w, "not found", 404)
		return
	}
	_ = json.NewEncoder(w).Encode(restaurant)
}

type upsertRestaurantReq struct {
	Name       string         `json:"name"`
	Price      *string        `json:"price"`
	Cuisines   []string       `json:"cuisines"`
	City       *string        `json:"city"`
	Attributes map[string]any `json:"attributes"`
}

func (s *Server) adminCreateRestaurant(w http.ResponseWriter, r *http.Request) {
	var req upsertRestaurantReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		http.Error(w, "name required", 400)
		return
	}
	if req.Attributes == nil {
		req.Attributes = map[string]any{}
	}
	restaurant, err := s.store.AdminCreateRestaurant(r.Context(), req.Name, req.Price, req.Cuisines, req.City, req.Attributes)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(restaurant)
}

func (s *Server) adminUpdateRestaurant(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req upsertRestaurantReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if req.Attributes == nil {
		req.Attributes = map[string]any{}
	}
	restaurant, err := s.store.AdminUpdateRestaurant(r.Context(), id, req.Name, req.Price, req.Cuisines, req.City, req.Attributes)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(restaurant)
}

func (s *Server) adminDeleteRestaurant(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.AdminDeleteRestaurant(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) adminListRestaurantImages(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	images, err := s.store.AdminListRestaurantImages(r.Context(), id)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(images)
}

type addImageReq struct {
	URL        string `json:"url"`
	IsPrimary  bool   `json:"isPrimary"`
	IsSelected bool   `json:"isSelected"`
	SortOrder  int    `json:"sortOrder"`
}

func (s *Server) adminAddRestaurantImage(w http.ResponseWriter, r *http.Request) {
	restaurantID := chi.URLParam(r, "id")
	var req addImageReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if strings.TrimSpace(req.URL) == "" {
		http.Error(w, "url required", 400)
		return
	}
	img, err := s.store.AdminAddRestaurantImage(r.Context(), restaurantID, req.URL, req.IsPrimary, req.IsSelected, req.SortOrder)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(img)
}

func (s *Server) adminUpdateRestaurantImage(w http.ResponseWriter, r *http.Request) {
	imageID := chi.URLParam(r, "imageId")
	var req addImageReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if err := s.store.AdminUpdateRestaurantImage(r.Context(), imageID, req.URL, req.IsPrimary, req.IsSelected, req.SortOrder); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) adminFetchRestaurantImages(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if apiKey == "" {
		http.Error(w, "GOOGLE_PLACES_API_KEY not configured", http.StatusInternalServerError)
		return
	}

	restaurant, err := s.store.AdminGetRestaurant(r.Context(), id)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	placeID, _ := restaurant.Attributes["google_place_id"].(string)
	if strings.TrimSpace(placeID) == "" {
		http.Error(w, "restaurant has no google_place_id", http.StatusBadRequest)
		return
	}

	added, err := importer.AppendFreshImages(r.Context(), s.store.Pool, apiKey, id, placeID, 15)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	images, err := s.store.AdminListRestaurantImages(r.Context(), id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"added":  added,
		"images": images,
	})
}

func (s *Server) adminDeleteRestaurantImage(w http.ResponseWriter, r *http.Request) {
	imageID := chi.URLParam(r, "imageId")
	if err := s.store.AdminDeleteRestaurantImage(r.Context(), imageID); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) adminListMovies(w http.ResponseWriter, r *http.Request) {
	offset, limit := parsePageLimit(r)
	search := r.URL.Query().Get("search")
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}

	items, total, err := s.store.AdminListMovies(r.Context(), offset, limit, search)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func (s *Server) adminGetMovie(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	movie, err := s.store.AdminGetMovie(r.Context(), id)
	if err != nil {
		http.Error(w, "not found", 404)
		return
	}
	_ = json.NewEncoder(w).Encode(movie)
}

type upsertMovieReq struct {
	Title      string         `json:"title"`
	Year       *int           `json:"year"`
	Genres     []string       `json:"genres"`
	Rating     *float64       `json:"rating"`
	RuntimeMin *int           `json:"runtimeMin"`
	TrailerURL *string        `json:"trailerUrl"`
	PosterURL  *string        `json:"posterUrl"`
	Attributes map[string]any `json:"attributes"`
}

func (s *Server) adminCreateMovie(w http.ResponseWriter, r *http.Request) {
	var req upsertMovieReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		http.Error(w, "title required", 400)
		return
	}
	if req.Attributes == nil {
		req.Attributes = map[string]any{}
	}
	movie, err := s.store.AdminCreateMovie(r.Context(), req.Title, req.Year, req.Genres, req.Rating, req.RuntimeMin, req.TrailerURL, req.PosterURL, req.Attributes)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(movie)
}

func (s *Server) adminUpdateMovie(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req upsertMovieReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if req.Attributes == nil {
		req.Attributes = map[string]any{}
	}
	movie, err := s.store.AdminUpdateMovie(r.Context(), id, req.Title, req.Year, req.Genres, req.Rating, req.RuntimeMin, req.TrailerURL, req.PosterURL, req.Attributes)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(movie)
}

func (s *Server) adminDeleteMovie(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.AdminDeleteMovie(r.Context(), id); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type importRestaurantsReq struct {
	Limit        int    `json:"limit"`
	Exhaustive   bool   `json:"exhaustive"`
	SkipExisting bool   `json:"skipExisting"`
	SeenFilePath string `json:"seenFilePath"`
}

func (s *Server) adminImportRestaurants(w http.ResponseWriter, r *http.Request) {
	var req importRestaurantsReq
	_ = json.NewDecoder(r.Body).Decode(&req)

	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if apiKey == "" {
		http.Error(w, "GOOGLE_PLACES_API_KEY not configured", 500)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	flusher, canFlush := w.(http.Flusher)

	sendEvent := func(data string) {
		fmt.Fprintf(w, "data: %s\n\n", data)
		if canFlush {
			flusher.Flush()
		}
	}

	cfg := importer.Config{
		APIKey:       apiKey,
		Pool:         s.store.Pool,
		Limit:        req.Limit,
		Exhaustive:   req.Exhaustive,
		SkipExisting: req.SkipExisting,
		SeenFilePath: req.SeenFilePath,
	}

	result, err := importer.Run(r.Context(), cfg, func(msg string) {
		sendEvent(msg)
	})

	if err != nil {
		sendEvent("ERROR:" + err.Error())
		return
	}

	resultJSON, _ := json.Marshal(result)
	sendEvent("RESULT:" + string(resultJSON))
}

type fixImagesResult struct {
	Checked              int `json:"checked"`
	RemovedImages        int `json:"removedImages"`
	RefreshedRestaurants int `json:"refreshedRestaurants"`
	AddedImages          int `json:"addedImages"`
}

// checkGooglePhoto returns false if the URL is a google-places proxy URL that
// resolves to a non-2xx from Google. Non-proxy URLs are assumed valid.
func checkGooglePhoto(ctx context.Context, client *http.Client, apiKey, proxyURL string) bool {
	if !strings.Contains(proxyURL, "/google-places/photo") {
		return true
	}
	parsed, err := url.Parse(proxyURL)
	if err != nil {
		return true
	}
	photoName := parsed.Query().Get("name")
	if photoName == "" {
		return false
	}
	googleURL := "https://places.googleapis.com/v1/" + photoName + "/media?maxHeightPx=400"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, googleURL, nil)
	if err != nil {
		return false
	}
	req.Header.Set("X-Goog-Api-Key", apiKey)
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}

// findBestLogoURL scans stored photo_classification.candidates for a logo-scored
// URL that still exists in the restaurant_image table.
func findBestLogoURL(ctx context.Context, pool *pgxpool.Pool, restaurantID string, attrs map[string]any) string {
	pc, ok := attrs["photo_classification"].(map[string]any)
	if !ok {
		return ""
	}
	candidates, ok := pc["candidates"].([]any)
	if !ok {
		return ""
	}
	bestScore := 0.5
	bestURL := ""
	for _, c := range candidates {
		cMap, ok := c.(map[string]any)
		if !ok {
			continue
		}
		u, _ := cMap["url"].(string)
		if u == "" {
			continue
		}
		scores, ok := cMap["scores"].(map[string]any)
		if !ok {
			continue
		}
		logoScore, _ := scores["logo_or_signage"].(float64)
		if logoScore <= bestScore {
			continue
		}
		var exists bool
		if err := pool.QueryRow(ctx, `select exists(select 1 from restaurant_image where restaurant_id=$1 and url=$2)`, restaurantID, u).Scan(&exists); err == nil && exists {
			bestScore = logoScore
			bestURL = u
		}
	}
	return bestURL
}

func (s *Server) promoteNewPrimary(ctx context.Context, restaurantID string, preferLogo bool) error {
	var bestURL string
	if preferLogo {
		var attrsJSON []byte
		_ = s.store.Pool.QueryRow(ctx, `select attributes from restaurant where id=$1`, restaurantID).Scan(&attrsJSON)
		if len(attrsJSON) > 0 {
			var attrs map[string]any
			if json.Unmarshal(attrsJSON, &attrs) == nil {
				bestURL = findBestLogoURL(ctx, s.store.Pool, restaurantID, attrs)
			}
		}
	}
	if bestURL == "" {
		_ = s.store.Pool.QueryRow(ctx, `
			select url from restaurant_image where restaurant_id=$1 order by sort_order asc limit 1
		`, restaurantID).Scan(&bestURL)
	}
	if bestURL == "" {
		return nil
	}
	_, _ = s.store.Pool.Exec(ctx, `update restaurant_image set is_primary=false where restaurant_id=$1`, restaurantID)
	_, _ = s.store.Pool.Exec(ctx, `update restaurant_image set is_primary=true where restaurant_id=$1 and url=$2`, restaurantID, bestURL)
	_, err := s.store.Pool.Exec(ctx, `update restaurant set primary_image_url=$2 where id=$1`, restaurantID, bestURL)
	return err
}

func (s *Server) adminFixImages(w http.ResponseWriter, r *http.Request) {
	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if apiKey == "" {
		http.Error(w, "GOOGLE_PLACES_API_KEY not configured", 500)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	flusher, canFlush := w.(http.Flusher)
	sendEvent := func(data string) {
		fmt.Fprintf(w, "data: %s\n\n", data)
		if canFlush {
			flusher.Flush()
		}
	}

	ctx := r.Context()

	rows, err := s.store.Pool.Query(ctx, `select id, name, attributes from restaurant order by name`)
	if err != nil {
		sendEvent("ERROR:" + err.Error())
		return
	}

	type restaurantEntry struct {
		id      string
		name    string
		placeID string
	}
	var restaurants []restaurantEntry
	for rows.Next() {
		var id, name string
		var attrsJSON []byte
		if err := rows.Scan(&id, &name, &attrsJSON); err != nil {
			continue
		}
		var attrs map[string]any
		_ = json.Unmarshal(attrsJSON, &attrs)
		placeID, _ := attrs["google_place_id"].(string)
		restaurants = append(restaurants, restaurantEntry{id, name, placeID})
	}
	rows.Close()

	sendEvent(fmt.Sprintf("Checking %d restaurants...", len(restaurants)))

	client := &http.Client{Timeout: 10 * time.Second}
	result := fixImagesResult{Checked: len(restaurants)}

	for _, rest := range restaurants {
		images, err := s.store.AdminListRestaurantImages(ctx, rest.id)
		if err != nil || len(images) == 0 {
			continue
		}

		type imgCheck struct {
			id        string
			url       string
			isPrimary bool
			bad       bool
		}
		checks := make([]imgCheck, len(images))
		for i, img := range images {
			checks[i] = imgCheck{id: img.ID, url: img.URL, isPrimary: img.IsPrimary}
		}

		sem := make(chan struct{}, 10)
		var wg sync.WaitGroup
		for i := range checks {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				checks[i].bad = !checkGooglePhoto(ctx, client, apiKey, checks[i].url)
			}(i)
		}
		wg.Wait()

		var badIDs []string
		primaryWasBad := false
		for _, c := range checks {
			if c.bad {
				badIDs = append(badIDs, c.id)
				if c.isPrimary {
					primaryWasBad = true
				}
			}
		}

		if len(badIDs) == 0 {
			continue
		}

		sendEvent(fmt.Sprintf("[%s] Removing %d expired images", rest.name, len(badIDs)))
		for _, imgID := range badIDs {
			_ = s.store.AdminDeleteRestaurantImage(ctx, imgID)
			result.RemovedImages++
		}

		remaining := len(images) - len(badIDs)
		if remaining < 5 && rest.placeID != "" {
			sendEvent(fmt.Sprintf("[%s] Fetching fresh images (%d remaining)", rest.name, remaining))
			added, err := importer.AppendFreshImages(ctx, s.store.Pool, apiKey, rest.id, rest.placeID, 5)
			if err != nil {
				sendEvent(fmt.Sprintf("[%s] Refresh failed: %v", rest.name, err))
			} else if added > 0 {
				result.AddedImages += added
				result.RefreshedRestaurants++
				sendEvent(fmt.Sprintf("[%s] Added %d images", rest.name, added))
			}
		}

		if primaryWasBad {
			_ = s.promoteNewPrimary(ctx, rest.id, true)
			sendEvent(fmt.Sprintf("[%s] Primary image updated", rest.name))
		}
	}

	resultJSON, _ := json.Marshal(result)
	sendEvent("RESULT:" + string(resultJSON))
}
