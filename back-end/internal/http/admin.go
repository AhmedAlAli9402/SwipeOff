package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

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
		http.Error(w, err.Error(), 500)
		return
	}
	_ = json.NewEncoder(w).Encode(restaurant)
}

func (s *Server) adminDeleteRestaurant(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.AdminDeleteRestaurant(r.Context(), id); err != nil {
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
	URL       string `json:"url"`
	IsPrimary bool   `json:"isPrimary"`
	SortOrder int    `json:"sortOrder"`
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
	img, err := s.store.AdminAddRestaurantImage(r.Context(), restaurantID, req.URL, req.IsPrimary, req.SortOrder)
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
	if err := s.store.AdminUpdateRestaurantImage(r.Context(), imageID, req.URL, req.IsPrimary, req.SortOrder); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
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
