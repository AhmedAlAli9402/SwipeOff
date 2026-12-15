package httpapi

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/db"
	"leftOrRight/internal/googlebudget"
	"leftOrRight/internal/importer"
)

// adminAuthMiddleware gates the admin routes on a shared bearer token.
//
// The comparison is constant-time. A plain != returns as soon as two bytes
// differ, so the time it takes leaks how much of the token a caller has right,
// which is enough to recover it a byte at a time given enough attempts.
func adminAuthMiddleware(token string) func(http.Handler) http.Handler {
	expected := []byte("Bearer " + token)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got := []byte(r.Header.Get("Authorization"))
			if subtle.ConstantTimeCompare(got, expected) != 1 {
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
		serverError(w, r, "adminGetStats", err)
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
		serverError(w, r, "adminListRestaurants", err)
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
		serverError(w, r, "adminCreateRestaurant", err)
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
		serverError(w, r, "adminUpdateRestaurant", err)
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
		serverError(w, r, "adminDeleteRestaurant", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) adminListRestaurantImages(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	images, err := s.store.AdminListRestaurantImages(r.Context(), id)
	if err != nil {
		serverError(w, r, "adminListRestaurantImages", err)
		return
	}
	_ = json.NewEncoder(w).Encode(images)
}

type addImageReq struct {
	URL        string `json:"url"`
	IsPrimary  bool   `json:"isPrimary"`
	IsSelected bool   `json:"isSelected"`
	SortOrder  int    `json:"sortOrder"`
	// Caption is optional: omitted (or null) leaves the stored caption as it
	// is, "" clears it. Clients written before captions existed send neither.
	Caption *string `json:"caption"`
}

// validCaption rejects a caption longer than db.MaxCaptionLength characters
// once normalised.
func (req addImageReq) validCaption() bool {
	if req.Caption == nil {
		return true
	}
	c := db.NormalizeCaption(*req.Caption)
	return c == nil || utf8.RuneCountInString(*c) <= db.MaxCaptionLength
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
	if !req.validCaption() {
		http.Error(w, fmt.Sprintf("caption must be at most %d characters", db.MaxCaptionLength), 400)
		return
	}
	img, err := s.store.AdminAddRestaurantImage(r.Context(), restaurantID, req.URL, req.IsPrimary, req.IsSelected, req.SortOrder, req.Caption)
	if err != nil {
		serverError(w, r, "adminAddRestaurantImage", err)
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
	if !req.validCaption() {
		http.Error(w, fmt.Sprintf("caption must be at most %d characters", db.MaxCaptionLength), 400)
		return
	}
	if err := s.store.AdminUpdateRestaurantImage(r.Context(), imageID, req.URL, req.IsPrimary, req.IsSelected, req.SortOrder, req.Caption); err != nil {
		serverError(w, r, "adminUpdateRestaurantImage", err)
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
		upstreamError(w, r, "adminFetchRestaurantImages", err)
		return
	}
	images, err := s.store.AdminListRestaurantImages(r.Context(), id)
	if err != nil {
		serverError(w, r, "adminFetchRestaurantImages", err)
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
		serverError(w, r, "adminDeleteRestaurantImage", err)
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
		serverError(w, r, "adminListMovies", err)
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
		serverError(w, r, "adminCreateMovie", err)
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
		serverError(w, r, "adminUpdateMovie", err)
		return
	}
	_ = json.NewEncoder(w).Encode(movie)
}

func (s *Server) adminDeleteMovie(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.AdminDeleteMovie(r.Context(), id); err != nil {
		serverError(w, r, "adminDeleteMovie", err)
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
	// This response stays open for the length of the run, which is longer than
	// the server's write timeout.
	streamingWriteDeadlineOff(w)
	w.WriteHeader(http.StatusOK)

	flusher, canFlush := w.(http.Flusher)

	sendEvent := func(data string) {
		fmt.Fprintf(w, "data: %s\n\n", data)
		if canFlush {
			flusher.Flush()
		}
	}

	seenPath, err := resolveSeenFilePath(req.SeenFilePath)
	if err != nil {
		sendEvent("ERROR:" + err.Error())
		return
	}

	cfg := importer.Config{
		APIKey:       apiKey,
		Pool:         s.store.Pool,
		Limit:        req.Limit,
		Exhaustive:   req.Exhaustive,
		SkipExisting: req.SkipExisting,
		SeenFilePath: seenPath,
	}

	result, err := importer.Run(r.Context(), cfg, func(msg string) {
		sendEvent(msg)
	})

	// Sent even on failure: restaurants saved before the error are committed,
	// and the dashboard should say which.
	resultJSON, _ := json.Marshal(result)
	sendEvent("RESULT:" + string(resultJSON))
	if err != nil {
		sendEvent("ERROR:" + err.Error())
	}
}

type fixImagesResult struct {
	Checked              int `json:"checked"`
	RemovedImages        int `json:"removedImages"`
	RefreshedRestaurants int `json:"refreshedRestaurants"`
	AddedImages          int `json:"addedImages"`
}

// photoProbeHeightPx is the image height requested when probing whether a photo
// still exists. Places Photo bills per request regardless of size, so this does
// not reduce cost, but it transfers roughly 1% of the bytes a 400px probe does.
// Kept well inside the documented 1-4800 range rather than at the boundary.
const photoProbeHeightPx = 40

// photoProbe is the outcome of checking one image against Google.
type photoProbe struct {
	// exists is false only when Google definitively reported the photo gone.
	exists bool
	// status is the HTTP status Google returned, or 0 for a transport error.
	status int
}

// conclusive reports whether the probe is trustworthy enough to act on. An
// inconclusive probe means "we could not tell", not "the photo is fine".
func (p photoProbe) conclusive() bool {
	if p.status == 0 {
		// Transport error: we learned nothing about the photo.
		return false
	}
	// exists is false only for a definitive "gone" (see checkGooglePhoto).
	return (p.status >= 200 && p.status < 300) || !p.exists
}

// checkGooglePhoto probes whether a google-places proxy URL still resolves.
// Non-proxy URLs are assumed valid.
//
// The caller DELETES every image this reports as missing, so anything short of
// a definitive "gone" from Google must be treated as still valid. Previously any
// non-2xx — and any transport error — counted as missing, which meant a rate
// limit, a Google 5xx or a network blip part-way through a run would delete good
// images wholesale with no way to get them back short of a re-import.
func checkGooglePhoto(ctx context.Context, client *http.Client, apiKey, proxyURL string) photoProbe {
	if !strings.Contains(proxyURL, "/google-places/photo") {
		return photoProbe{exists: true, status: http.StatusOK}
	}
	parsed, err := url.Parse(proxyURL)
	if err != nil {
		return photoProbe{exists: true}
	}
	photoName := parsed.Query().Get("name")
	if photoName == "" {
		// A proxy URL with no photo name can never resolve; this one is on us,
		// not on Google, and is safe to treat as gone.
		return photoProbe{exists: false, status: http.StatusNotFound}
	}
	googleURL := fmt.Sprintf("https://places.googleapis.com/v1/%s/media?maxHeightPx=%d", photoName, photoProbeHeightPx)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, googleURL, nil)
	if err != nil {
		return photoProbe{exists: true}
	}
	req.Header.Set("X-Goog-Api-Key", apiKey)
	resp, err := client.Do(req)
	if err != nil {
		return photoProbe{exists: true}
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_, _ = io.Copy(io.Discard, resp.Body)
		return photoProbe{exists: true, status: resp.StatusCode}
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
	if importer.PhotoGone(resp.StatusCode, body) {
		// 404, 410, or the 400 Google sends for an expired photo name.
		return photoProbe{exists: false, status: resp.StatusCode}
	}
	// 403, 429, 5xx, any other 400: not evidence the photo is gone. Keep it.
	return photoProbe{exists: true, status: resp.StatusCode}
}

// Fallback cut-offs for choosing a brand image, used only when a restaurant's
// stored audit predates the "thresholds" block. These mirror the defaults in
// scripts/classify_restaurant_photos.py; audits written by that script carry
// their own values, so the two cannot silently drift apart.
const (
	defaultLogoThreshold     = 0.20
	defaultSignageThreshold  = 0.18
	defaultExteriorThreshold = 0.16
	// legacyBrandThreshold applies to audits from the older classifier, which
	// emitted one combined "logo_or_signage" score instead of separate logo and
	// signage labels. That score is on a different scale, so it keeps the
	// original cut-off rather than inheriting the newer per-label ones.
	legacyBrandThreshold = 0.5
)

type brandThresholds struct {
	logo     float64
	signage  float64
	exterior float64
}

func thresholdsFromAudit(pc map[string]any) brandThresholds {
	thr := brandThresholds{
		logo:     defaultLogoThreshold,
		signage:  defaultSignageThreshold,
		exterior: defaultExteriorThreshold,
	}
	raw, ok := pc["thresholds"].(map[string]any)
	if !ok {
		return thr
	}
	if v, ok := raw["logo"].(float64); ok {
		thr.logo = v
	}
	if v, ok := raw["signage"].(float64); ok {
		thr.signage = v
	}
	if v, ok := raw["exterior"].(float64); ok {
		thr.exterior = v
	}
	return thr
}

// existingImageURLs returns the set of URLs still on show for a restaurant, so
// candidate filtering costs one query rather than one per candidate. Hidden
// images are left out: a hidden image may be one Google stopped serving.
func existingImageURLs(ctx context.Context, pool *pgxpool.Pool, restaurantID string) (map[string]struct{}, error) {
	rows, err := pool.Query(ctx, `select url from restaurant_image where restaurant_id=$1 and is_selected`, restaurantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	urls := map[string]struct{}{}
	for rows.Next() {
		var u string
		if err := rows.Scan(&u); err != nil {
			return nil, err
		}
		urls[u] = struct{}{}
	}
	return urls, rows.Err()
}

// findBestBrandURL picks a replacement primary from the stored
// photo_classification audit, applying the same rule as choose_primary in
// scripts/classify_restaurant_photos.py: prefer the strongest logo/signage
// image, then fall back to a clear exterior shot.
//
// It handles both audit schemas. The current classifier writes separate "logo"
// and "signage" scores; older runs (including the seeded data) wrote a single
// combined "logo_or_signage". Reading only the latter meant this returned
// nothing at all for any restaurant classified by the current script.
//
// Returns "" when no candidate clears its threshold, leaving the caller's
// sort-order fallback to choose.
func findBestBrandURL(ctx context.Context, pool *pgxpool.Pool, restaurantID string, attrs map[string]any) string {
	pc, ok := attrs["photo_classification"].(map[string]any)
	if !ok {
		return ""
	}
	candidates, ok := pc["candidates"].([]any)
	if !ok {
		return ""
	}
	existing, err := existingImageURLs(ctx, pool, restaurantID)
	if err != nil {
		return ""
	}
	return selectBrandURL(candidates, thresholdsFromAudit(pc), existing)
}

// selectBrandURL is the pure decision behind findBestBrandURL, split out so the
// rule can be tested without a database.
func selectBrandURL(candidates []any, thr brandThresholds, existing map[string]struct{}) string {
	bestBrandURL, bestBrand := "", 0.0
	bestExteriorURL, bestExterior := "", 0.0

	for _, c := range candidates {
		cMap, ok := c.(map[string]any)
		if !ok {
			continue
		}
		u, _ := cMap["url"].(string)
		if u == "" {
			continue
		}
		if _, still := existing[u]; !still {
			continue
		}
		scores, ok := cMap["scores"].(map[string]any)
		if !ok {
			continue
		}

		if combined, isLegacy := scores["logo_or_signage"].(float64); isLegacy {
			if combined >= legacyBrandThreshold && combined > bestBrand {
				bestBrand, bestBrandURL = combined, u
			}
		} else {
			logo, _ := scores["logo"].(float64)
			signage, _ := scores["signage"].(float64)
			if (logo >= thr.logo || signage >= thr.signage) && logo+signage > bestBrand {
				bestBrand, bestBrandURL = logo+signage, u
			}
		}

		if exterior, ok := scores["exterior"].(float64); ok {
			if exterior >= thr.exterior && exterior > bestExterior {
				bestExterior, bestExteriorURL = exterior, u
			}
		}
	}

	if bestBrandURL != "" {
		return bestBrandURL
	}
	return bestExteriorURL
}

// promoteNewPrimary picks a restaurant's primary from its visible images, or
// clears it when there are none.
//
// The fallback used to take the first image by sort_order whether hidden or
// not. When a dead primary had just been hidden, that was usually the dead
// photo itself, and SetPrimaryImage then put it back on show.
func (s *Server) promoteNewPrimary(ctx context.Context, restaurantID string, preferLogo bool) error {
	var bestURL string
	if preferLogo {
		var attrsJSON []byte
		_ = s.store.Pool.QueryRow(ctx, `select attributes from restaurant where id=$1`, restaurantID).Scan(&attrsJSON)
		if len(attrsJSON) > 0 {
			var attrs map[string]any
			if json.Unmarshal(attrsJSON, &attrs) == nil {
				bestURL = findBestBrandURL(ctx, s.store.Pool, restaurantID, attrs)
			}
		}
	}
	if bestURL == "" {
		_ = s.store.Pool.QueryRow(ctx, `
			select url from restaurant_image where restaurant_id=$1 and is_selected order by sort_order asc limit 1
		`, restaurantID).Scan(&bestURL)
	}
	if bestURL == "" {
		return s.store.ClearPrimaryImage(ctx, restaurantID)
	}
	return s.store.SetPrimaryImage(ctx, restaurantID, bestURL)
}

// photoCheckFreshFor is how long a verified photo is trusted before the sweep
// looks at it again. Every image used to be re-probed on every run, and each
// probe is a billed Google Places Photo request; photo names do not rot minute
// to minute, so re-checking one verified yesterday spends quota to learn
// nothing.
const photoCheckFreshFor = 7 * 24 * time.Hour

// seenFileDir is the only directory the importer's seen-list may live in.
const seenFileDir = "seeds"

// resolveSeenFilePath constrains the caller-supplied seen-list path.
//
// It arrives in a request body and reaches os.MkdirAll and os.OpenFile with
// O_CREATE inside the importer, so it turned the admin token into arbitrary
// file creation anywhere the process could write, and arbitrary file reads back
// out through the progress stream. It is now a plain filename inside a fixed
// directory; an empty value keeps the importer's own default.
func resolveSeenFilePath(requested string) (string, error) {
	requested = strings.TrimSpace(requested)
	if requested == "" {
		return "", nil
	}
	name := filepath.Base(filepath.Clean(requested))
	if name != requested || name == "." || name == ".." || strings.ContainsRune(name, filepath.Separator) {
		return "", fmt.Errorf("seenFilePath must be a bare filename inside %s/", seenFileDir)
	}
	if filepath.Ext(name) != ".txt" {
		return "", fmt.Errorf("seenFilePath must end in .txt")
	}
	return filepath.Join(seenFileDir, name), nil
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
	// This response stays open for the length of the run, which is longer than
	// the server's write timeout.
	streamingWriteDeadlineOff(w)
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

	client := googlebudget.Client(10 * time.Second)
	result := fixImagesResult{Checked: len(restaurants)}

	// Statuses that told us nothing definitive. These images are kept; the tally
	// is reported at the end so an outage or a rate limit during a run is visible
	// rather than looking like a clean pass.
	inconclusive := map[int]int{}

	// topUp refills any restaurant short of visible images, not only those a
	// dead photo was just found in: it used to decide from the images checked
	// in this run alone, which missed ones hidden earlier or verified recently.
	// AppendFreshImages counts for itself and only calls Google when short.
	topUp := func(id, name, placeID string, primaryWasBad bool) {
		if placeID != "" {
			added, err := importer.AppendFreshImages(ctx, s.store.Pool, apiKey, id, placeID, importer.MinVisibleImages)
			if err != nil {
				sendEvent(fmt.Sprintf("[%s] Refresh failed: %v", name, err))
			} else if added > 0 {
				result.AddedImages += added
				result.RefreshedRestaurants++
				sendEvent(fmt.Sprintf("[%s] Added %d images", name, added))
			}
		}
		visible, hasPrimary, err := s.store.VisibleImages(ctx, id)
		if primaryWasBad || (err == nil && !hasPrimary && visible > 0) {
			_ = s.promoteNewPrimary(ctx, id, true)
			sendEvent(fmt.Sprintf("[%s] Primary image updated", name))
		}
	}

	skipped := 0
	for _, rest := range restaurants {
		// Only images not verified recently, and never ones a human curated.
		images, err := s.store.ListImagesDueForCheck(ctx, rest.id, photoCheckFreshFor)
		if err != nil {
			sendEvent(fmt.Sprintf("[%s] could not list images: %v", rest.name, err))
			continue
		}
		if len(images) == 0 {
			skipped++
			topUp(rest.id, rest.name, rest.placeID, false)
			continue
		}

		type imgCheck struct {
			id        string
			url       string
			isPrimary bool
			probe     photoProbe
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
				checks[i].probe = checkGooglePhoto(ctx, client, apiKey, checks[i].url)
			}(i)
		}
		wg.Wait()

		var badIDs, verifiedIDs []string
		primaryWasBad := false
		for _, c := range checks {
			if !c.probe.conclusive() {
				inconclusive[c.probe.status]++
			}
			if !c.probe.exists {
				badIDs = append(badIDs, c.id)
				if c.isPrimary {
					primaryWasBad = true
				}
				continue
			}
			// Only a conclusive 2xx counts as verified. Stamping an inconclusive
			// probe would let a rate-limited run skip these images next time.
			if c.probe.conclusive() {
				verifiedIDs = append(verifiedIDs, c.id)
			}
		}

		if err := s.store.MarkImagesChecked(ctx, verifiedIDs); err != nil {
			logf("fix-images: marking %d images checked: %v", len(verifiedIDs), err)
		}
		if err := s.store.MarkPhotosRefreshed(ctx, rest.id); err != nil {
			logf("fix-images: stamping restaurant %s: %v", rest.id, err)
		}

		if len(badIDs) > 0 {
			sendEvent(fmt.Sprintf("[%s] Removing %d expired images", rest.name, len(badIDs)))
			for _, imgID := range badIDs {
				_ = s.store.AdminDeleteRestaurantImage(ctx, imgID)
				result.RemovedImages++
			}
		}
		topUp(rest.id, rest.name, rest.placeID, primaryWasBad)
	}

	if skipped > 0 {
		sendEvent(fmt.Sprintf("Skipped %d restaurants whose images were all checked within the last %s",
			skipped, photoCheckFreshFor))
	}

	if len(inconclusive) > 0 {
		parts := make([]string, 0, len(inconclusive))
		for status, count := range inconclusive {
			label := strconv.Itoa(status)
			if status == 0 {
				label = "network error"
			}
			parts = append(parts, fmt.Sprintf("%s x%d", label, count))
		}
		sort.Strings(parts)
		sendEvent("Kept " + strconv.Itoa(len(parts)) + " status group(s) we could not verify (" + strings.Join(parts, ", ") + ")")
	}

	resultJSON, _ := json.Marshal(result)
	sendEvent("RESULT:" + string(resultJSON))
}
