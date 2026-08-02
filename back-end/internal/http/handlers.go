package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/cors"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"

	"leftOrRight/internal/db"
	"leftOrRight/internal/logic"
	"leftOrRight/internal/photocache"
	"leftOrRight/internal/realtime"
	"leftOrRight/internal/types"
)

// maxRequestBody caps decoded JSON bodies so a single request cannot make the
// server allocate without bound.
const maxRequestBody = 1 << 20 // 1 MiB

type Server struct {
	store  *db.Store
	hub    *realtime.Hub
	photos *photocache.Cache
	// deadPhotos remembers photo names we have already reported as gone, so a
	// broken image that is still being requested does not repeat its repair
	// work on every view.
	deadPhotos *recentSet
}

var wsUpgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

// Photo cache defaults. Any of these can be overridden by environment; setting
// PHOTO_CACHE_DIR to "off" (or a zero size/TTL) disables caching entirely.
const (
	defaultPhotoCacheTTL      = 14 * 24 * time.Hour
	defaultPhotoCacheMaxBytes = int64(2) << 30 // 2 GiB
	photoCacheSweepInterval   = 30 * time.Minute
	// deadPhotoMemory bounds how long a reported-dead photo name is suppressed
	// before we would act on it again.
	deadPhotoMemory = time.Hour
)

func New(store *db.Store) *Server {
	srv := &Server{store: store, deadPhotos: newRecentSet(deadPhotoMemory)}
	srv.hub = realtime.NewHub(store, srv.resolveBattle)

	cache, err := photocache.New(photoCacheDir(), photoCacheTTL(), photoCacheMaxBytes())
	if err != nil {
		// A cache we cannot create is not fatal: the proxy still works, it just
		// pays Google for every view.
		log.Printf("photo cache disabled: %v", err)
	} else if cache != nil {
		cache.StartSweeper(photoCacheSweepInterval, nil)
		srv.photos = cache
	}
	return srv
}

func photoCacheDir() string {
	dir := strings.TrimSpace(os.Getenv("PHOTO_CACHE_DIR"))
	if strings.EqualFold(dir, "off") {
		return ""
	}
	if dir != "" {
		return dir
	}
	return filepath.Join(os.TempDir(), "leftorright-photos")
}

func photoCacheTTL() time.Duration {
	if raw := strings.TrimSpace(os.Getenv("PHOTO_CACHE_TTL")); raw != "" {
		if d, err := time.ParseDuration(raw); err == nil {
			return d
		}
		log.Printf("invalid PHOTO_CACHE_TTL %q; using default", raw)
	}
	return defaultPhotoCacheTTL
}

func photoCacheMaxBytes() int64 {
	if raw := strings.TrimSpace(os.Getenv("PHOTO_CACHE_MAX_MB")); raw != "" {
		if mb, err := strconv.ParseInt(raw, 10, 64); err == nil {
			return mb << 20
		}
		log.Printf("invalid PHOTO_CACHE_MAX_MB %q; using default", raw)
	}
	return defaultPhotoCacheMaxBytes
}

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{"*"},
		AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-CSRF-Token"},
		ExposedHeaders:   []string{"Link"},
		AllowCredentials: false,
		MaxAge:           300,
	}))

	assetsDir := os.Getenv("ASSETS_DIR")
	if assetsDir == "" {
		assetsDir = "assets"
	}
	if info, err := os.Stat(assetsDir); err == nil && info.IsDir() {
		fs := http.FileServer(http.Dir(assetsDir))
		r.Handle("/assets/*", http.StripPrefix("/assets/", fs))
	} else if err != nil {
		log.Printf("static assets disabled, assets dir lookup failed: %v", err)
	}
	r.Post("/sessions", s.postSessions)
	r.Post("/sessions/join", s.postSessionJoin)
	r.Post("/battles/finish", s.postBattleFinish)
	r.Get("/sessions/{id}", s.getSession)
	r.Get("/sessions/{id}/members", s.getSessionMembers)
	r.Get("/sessions/{id}/preview-next", s.getSessionPreviewNext)
	r.Get("/restaurants", s.listRestaurants)
	r.Get("/restaurants/{id}/images", s.getRestaurantImages)
	r.Get("/google-places/photo", s.getGooglePlacesPhoto)
	r.Get("/ws", s.handleWS)

	adminToken := strings.TrimSpace(os.Getenv("ADMIN_TOKEN"))
	if adminToken != "" {
		r.Route("/admin", func(r chi.Router) {
			r.Use(adminAuthMiddleware(adminToken))
			r.Get("/stats", s.adminGetStats)
			r.Get("/restaurants", s.adminListRestaurants)
			r.Post("/restaurants", s.adminCreateRestaurant)
			r.Get("/restaurants/{id}", s.adminGetRestaurant)
			r.Put("/restaurants/{id}", s.adminUpdateRestaurant)
			r.Delete("/restaurants/{id}", s.adminDeleteRestaurant)
			r.Post("/restaurants/{id}/fetch-images", s.adminFetchRestaurantImages)
			r.Get("/restaurants/{id}/images", s.adminListRestaurantImages)
			r.Post("/restaurants/{id}/images", s.adminAddRestaurantImage)
			r.Put("/restaurants/images/{imageId}", s.adminUpdateRestaurantImage)
			r.Delete("/restaurants/images/{imageId}", s.adminDeleteRestaurantImage)
			r.Get("/movies", s.adminListMovies)
			r.Post("/movies", s.adminCreateMovie)
			r.Get("/movies/{id}", s.adminGetMovie)
			r.Put("/movies/{id}", s.adminUpdateMovie)
			r.Delete("/movies/{id}", s.adminDeleteMovie)
			r.Post("/import/restaurants", s.adminImportRestaurants)
			r.Post("/fix-images", s.adminFixImages)
		})
	} else {
		log.Println("ADMIN_TOKEN not set; admin routes disabled")
	}

	r.Options("/*", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	return r
}

type createSessionReq struct {
	UserID              string       `json:"userId"`
	Domain              types.Domain `json:"domain"` // "restaurants" | "movies"
	TimerSeconds        int          `json:"timerSeconds"`
	GroupMode           bool         `json:"groupMode"`
	QuestionCount       int          `json:"questionCount"`
	RestaurantCategory  string       `json:"restaurantCategory"`  // "all" | "dessert"
	StarterRestaurantID string       `json:"starterRestaurantId"` // optional restaurant id
}

type joinSessionReq struct {
	InviteCode  string `json:"inviteCode"`
	DisplayName string `json:"displayName"`
}

func (s *Server) postSessions(w http.ResponseWriter, r *http.Request) {
	var req createSessionReq
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.Domain == "" {
		http.Error(w, "domain required", 400)
		return
	}
	ctx := r.Context()

	timer := req.TimerSeconds
	if timer < 3 {
		timer = 3
	} else if timer > 120 {
		timer = 120
	}

	maxBattles := req.QuestionCount
	if maxBattles < 0 {
		maxBattles = 0
	} else if maxBattles > 250 {
		maxBattles = 250
	}

	ses, err := s.store.CreateSession(ctx, req.UserID, req.Domain, timer, maxBattles)
	if err != nil {
		fmt.Printf("postSessions CreateSession: %v\n", err)
		http.Error(w, err.Error(), 500)
		return
	}

	a, b, err := s.pickTwoStarters(ctx, req)
	if err != nil {
		fmt.Printf("postSessions PickTwoStarters: %v\n", err)
		http.Error(w, err.Error(), 500)
		return
	}
	if _, err := s.hub.InitSession(ctx, ses, types.BattleCandidates{Left: a, Right: b}, !req.GroupMode); err != nil {
		fmt.Printf("postSessions InitSession hub: %v\n", err)
	}

	_ = s.store.MarkSeen(ctx, ses.ID, req.Domain, a.ItemID)
	_ = s.store.MarkSeen(ctx, ses.ID, req.Domain, b.ItemID)

	inviteBase := os.Getenv("WEB_APP_BASE_URL")
	if inviteBase == "" {
		inviteBase = os.Getenv("FRONTEND_BASE_URL")
	}
	if inviteBase == "" {
		inviteBase = os.Getenv("APP_BASE_URL")
	}
	if inviteBase == "" {
		inviteBase = "http://localhost:8081"
	}
	inviteURL := fmt.Sprintf("%s/s/%s", strings.TrimRight(inviteBase, "/"), ses.InviteCode)

	_ = json.NewEncoder(w).Encode(map[string]any{
		"sessionId":    ses.ID,
		"inviteCode":   ses.InviteCode,
		"inviteUrl":    inviteURL,
		"nextBattle":   types.BattleCandidates{Left: a, Right: b},
		"timerSeconds": ses.TimerSeconds,
		"maxBattles":   ses.MaxBattles,
	})
}

func (s *Server) postSessionJoin(w http.ResponseWriter, r *http.Request) {
	var req joinSessionReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid body", 400)
		return
	}
	if strings.TrimSpace(req.InviteCode) == "" || strings.TrimSpace(req.DisplayName) == "" {
		http.Error(w, "inviteCode and displayName required", 400)
		return
	}
	ctx := r.Context()
	ses, err := s.store.GetSessionByInviteCode(ctx, strings.TrimSpace(req.InviteCode))
	if err != nil {
		fmt.Printf("postSessionJoin GetSessionByInviteCode: %v\n", err)
		http.Error(w, "session not found", 404)
		return
	}
	member, err := s.store.CreateMember(ctx, ses.ID, strings.TrimSpace(req.DisplayName))
	if err != nil {
		fmt.Printf("postSessionJoin CreateMember: %v\n", err)
		http.Error(w, err.Error(), 500)
		return
	}
	s.hub.NotifyMemberJoined(ses.ID, member)
	members, err := s.store.ListMembers(ctx, ses.ID)
	if err != nil {
		fmt.Printf("postSessionJoin ListMembers: %v\n", err)
		members = nil
	}
	isHost := len(members) <= 1

	var currentBattle *types.BattleCandidates
	phase := "idle"
	timeLeft := 0
	if room, ok := s.hub.SessionRoom(ses.ID); ok {
		battle, roomPhase, left := room.CurrentState()
		phase = roomPhase
		timeLeft = left
		if roomPhase == "voting" && battle.Left.ItemID != "" && battle.Right.ItemID != "" {
			cb := battle
			currentBattle = &cb
		}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"sessionId":     ses.ID,
		"memberId":      member.ID,
		"domain":        ses.Domain,
		"members":       members,
		"currentBattle": currentBattle,
		"phase":         phase,
		"timeLeft":      timeLeft,
		"timerSeconds":  ses.TimerSeconds,
		"maxBattles":    ses.MaxBattles,
		"isHost":        isHost,
	})
}

func (s *Server) postBattleFinish(w http.ResponseWriter, r *http.Request) {
	var req types.BattleFinishInput
	if err := json.NewDecoder(io.LimitReader(r.Body, maxRequestBody)).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	ctx := r.Context()

	resp, _, _, err := s.resolveBattle(ctx, req)
	if err != nil {
		if errors.Is(err, ErrInvalidBattleInput) {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		log.Printf("postBattleFinish resolveBattle: %v", err)
		http.Error(w, "could not record battle", http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(resp)
}

func (s *Server) getSession(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	ses, err := s.store.GetSession(r.Context(), id)
	if err != nil {
		fmt.Printf("getSession QueryRow: %v\n", err)
		http.Error(w, "not found", 404)
		return
	}
	pref, _ := s.store.GetPref(r.Context(), id)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"session": ses,
		"pref":    pref,
	})
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	sessionID := r.URL.Query().Get("sessionId")
	memberID := r.URL.Query().Get("memberId")
	if strings.TrimSpace(sessionID) == "" || strings.TrimSpace(memberID) == "" {
		http.Error(w, "sessionId and memberId required", http.StatusBadRequest)
		return
	}
	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade error: %v", err)
		return
	}
	if err := s.hub.AttachClient(r.Context(), sessionID, memberID, conn); err != nil {
		log.Printf("ws attach error: %v", err)
		_ = conn.Close()
	}
}

func (s *Server) getSessionMembers(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	members, err := s.store.ListMembers(r.Context(), id)
	if err != nil {
		members = nil
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"members": members})
}

func (s *Server) getSessionPreviewNext(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	sessionID := chi.URLParam(r, "id")
	leftID := strings.TrimSpace(r.URL.Query().Get("leftId"))
	rightID := strings.TrimSpace(r.URL.Query().Get("rightId"))
	if leftID == "" || rightID == "" {
		http.Error(w, "leftId and rightId required", http.StatusBadRequest)
		return
	}

	ses, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		http.Error(w, "session not found", http.StatusNotFound)
		return
	}
	if ses.Domain != types.DomainRestaurants {
		http.Error(w, "preview-next is only supported for restaurants", http.StatusBadRequest)
		return
	}

	_ = s.store.InsertPrefIfMissing(ctx, sessionID)
	pref, _ := s.store.GetPref(ctx, sessionID)
	if pref == nil {
		pref = &types.SessionPref{SessionID: sessionID}
	}

	left, err := s.store.GetChoice(ctx, ses.Domain, leftID)
	if err != nil {
		http.Error(w, "left choice not found", http.StatusNotFound)
		return
	}
	right, err := s.store.GetChoice(ctx, ses.Domain, rightID)
	if err != nil {
		http.Error(w, "right choice not found", http.StatusNotFound)
		return
	}

	out := map[string]any{}
	if challenger, ok := s.selectNextChallenger(ctx, ses, *left, pref, false); ok {
		out["ifLeftWins"] = types.BattleCandidates{Left: *left, Right: challenger}
	}
	if challenger, ok := s.selectNextChallenger(ctx, ses, *right, pref, false); ok {
		out["ifRightWins"] = types.BattleCandidates{Left: *right, Right: challenger}
	}
	_ = json.NewEncoder(w).Encode(out)
}

func (s *Server) listRestaurants(w http.ResponseWriter, r *http.Request) {
	category := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("category")))
	where := ""
	if category == "dessert" {
		where = `
			where exists (
				select 1
				from unnest(r.cuisines) cuisine
				where lower(cuisine) in ('dessert', 'cafe', 'bakery', 'breakfast', 'brunch')
				   or lower(cuisine) like '%dessert%'
				   or lower(cuisine) like '%cafe%'
				   or lower(cuisine) like '%bakery%'
			)
		`
	}
	rows, err := s.store.Pool.Query(r.Context(), fmt.Sprintf(`
		select id, name, cuisines, primary_image_url
		from restaurant r
		%s
		order by lower(name) asc
	`, where))
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	out := []map[string]any{}
	for rows.Next() {
		var id, name string
		var cuisines []string
		var primaryImageURL *string
		if err := rows.Scan(&id, &name, &cuisines, &primaryImageURL); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		out = append(out, map[string]any{
			"id":              id,
			"name":            name,
			"cuisines":        cuisines,
			"primaryImageUrl": primaryImageURL,
		})
	}
	if err := rows.Err(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(out)
}

func (s *Server) getRestaurantImages(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	images, err := s.store.ListSelectedRestaurantImages(r.Context(), id, 7)
	if err != nil {
		fmt.Printf("getRestaurantImages List: %v\n", err)
		http.Error(w, err.Error(), 500)
		return
	}

	var out []map[string]any
	for _, img := range images {
		out = append(out, map[string]any{
			"id":           img.ID,
			"url":          img.URL,
			"isPrimary":    img.IsPrimary,
			"isSelected":   img.IsSelected,
			"order":        img.SortOrder,
			"sortOrder":    img.SortOrder,
			"restaurantId": img.RestaurantID,
		})
	}
	if out == nil {
		out = []map[string]any{}
	}
	_ = json.NewEncoder(w).Encode(out)
}

func validGooglePhotoName(name string) bool {
	name = strings.TrimSpace(name)
	if name == "" || strings.Contains(name, "..") {
		return false
	}
	parts := strings.Split(name, "/")
	return len(parts) == 4 &&
		parts[0] == "places" &&
		parts[1] != "" &&
		parts[2] == "photos" &&
		parts[3] != ""
}

func normalizePhotoDimension(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", true
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < 1 || v > 4800 {
		return "", false
	}
	return strconv.Itoa(v), true
}

func (s *Server) getGooglePlacesPhoto(w http.ResponseWriter, r *http.Request) {
	photoName := r.URL.Query().Get("name")
	if !validGooglePhotoName(photoName) {
		http.Error(w, "invalid photo name", http.StatusBadRequest)
		return
	}

	maxHeight, ok := normalizePhotoDimension(r.URL.Query().Get("maxHeightPx"))
	if !ok {
		http.Error(w, "invalid maxHeightPx (must be 1..4800)", http.StatusBadRequest)
		return
	}
	maxWidth, ok := normalizePhotoDimension(r.URL.Query().Get("maxWidthPx"))
	if !ok {
		http.Error(w, "invalid maxWidthPx (must be 1..4800)", http.StatusBadRequest)
		return
	}

	if maxHeight == "" && maxWidth == "" {
		maxHeight = "800"
	}

	// Serve from cache when we can: every miss is a billed Google request, and
	// a cached rendition keeps working even after Google rotates the photo name
	// out of that place's inventory.
	cacheKey := photocache.Key(photoName, maxHeight, maxWidth)
	if data, ok := s.photos.Get(cacheKey); ok {
		writeCachedPhoto(w, data)
		return
	}

	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if apiKey == "" {
		http.Error(w, "google places api key is not configured", http.StatusInternalServerError)
		return
	}

	// Collapse a stampede of simultaneous viewers of the same card into one
	// upstream fetch. The winner populates the cache; everyone else re-checks.
	release := s.photos.Lock(cacheKey)
	defer release()
	if data, ok := s.photos.Get(cacheKey); ok {
		writeCachedPhoto(w, data)
		return
	}

	u := url.URL{
		Scheme: "https",
		Host:   "places.googleapis.com",
		Path:   "/v1/" + photoName + "/media",
	}
	query := url.Values{}
	if maxHeight != "" {
		query.Set("maxHeightPx", maxHeight)
	}
	if maxWidth != "" {
		query.Set("maxWidthPx", maxWidth)
	}
	u.RawQuery = query.Encode()

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, u.String(), nil)
	if err != nil {
		http.Error(w, "failed to build request", http.StatusInternalServerError)
		return
	}
	req.Header.Set("X-Goog-Api-Key", apiKey)

	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		http.Error(w, "failed to fetch image", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// Google told us this photo is gone. That is the cheapest, most current
		// signal we get — it arrives on real traffic, for the images users
		// actually look at — so use it to repair instead of discarding it.
		if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
			s.reportDeadPhoto(photoName)
		}
		// Do not relay Google's error body; it leaks upstream API detail to an
		// unauthenticated caller.
		http.Error(w, "image unavailable", resp.StatusCode)
		return
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPhotoBytes))
	if err != nil {
		http.Error(w, "failed to read image", http.StatusBadGateway)
		return
	}
	s.photos.Put(cacheKey, body)
	// Free the stampede lock before writing to the client: the response can take
	// arbitrarily long on a slow connection, and other viewers of this image only
	// needed us to finish fetching, not finish sending.
	release()

	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	} else {
		w.Header().Set("Content-Type", http.DetectContentType(body))
	}
	w.Header().Set("Cache-Control", photoCacheControl)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// maxPhotoBytes bounds how much of an upstream response we will buffer.
const maxPhotoBytes = 8 << 20 // 8 MiB

// photoCacheControl lets browsers and any CDN in front of us hold the image
// too. Photo bytes for a given name and size never change; only the name's
// validity does, and that is handled by re-fetching, not by re-validating.
const photoCacheControl = "public, max-age=604800, stale-while-revalidate=86400"

func writeCachedPhoto(w http.ResponseWriter, data []byte) {
	w.Header().Set("Content-Type", http.DetectContentType(data))
	w.Header().Set("Cache-Control", photoCacheControl)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("X-Photo-Cache", "hit")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

// reportDeadPhoto takes a photo Google no longer serves out of circulation.
//
// It stops the image being served to the app (is_selected = false) rather than
// deleting it, so the row survives for the dashboard and for a later reconcile
// to replace. If the dead photo was the restaurant's primary, a replacement is
// promoted immediately so the card is not left blank.
//
// Runs asynchronously and at most once per photo name per window: this is a
// hot, unauthenticated read path, and it must not slow down or be weaponised
// into repeated writes.
func (s *Server) reportDeadPhoto(photoName string) {
	if s.store == nil || !s.deadPhotos.Add(photoName) {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()

		restaurantID, wasPrimary, err := s.store.MarkPhotoUnavailable(ctx, photoName)
		if err != nil {
			log.Printf("reportDeadPhoto %s: %v", photoName, err)
			return
		}
		if restaurantID == "" {
			return // not one of ours; nothing to repair
		}
		log.Printf("photo gone, hid it: restaurant=%s primary=%t", restaurantID, wasPrimary)
		if wasPrimary {
			if err := s.promoteNewPrimary(ctx, restaurantID, true); err != nil {
				log.Printf("reportDeadPhoto promote %s: %v", restaurantID, err)
			}
		}
	}()
}

// -------------------- helpers --------------------

func (s *Server) fetchCandidates(ctx context.Context, sessionID string, domain types.Domain, excludeID string, capN int) []types.ChoiceItem {
	var rows pgx.Rows
	var err error
	switch domain {
	case types.DomainRestaurants:
		rows, err = s.store.Pool.Query(ctx, `
		  select cr.*
		  from choice_restaurant cr
		  where cr.item_id <> $1
		    and not exists (
		      select 1 from session_seen_option sso
		      where sso.session_id=$2 and sso.domain='restaurants' and sso.item_id=cr.item_id
		    )
		  order by random() limit $3
		`, excludeID, sessionID, capN)
	case types.DomainMovies:
		rows, err = s.store.Pool.Query(ctx, `
		  select cm.*
		  from choice_movie cm
		  where cm.item_id <> $1
		    and not exists (
		      select 1 from session_seen_option sso
		      where sso.session_id=$2 and sso.domain='movies' and sso.item_id=cm.item_id
		    )
		  order by random() limit $3
		`, excludeID, sessionID, capN)
	default:
		return nil
	}
	if err != nil {
		fmt.Printf("fetchCandidates query: %v\n", err)
		return nil
	}
	defer rows.Close()

	cands := make([]types.ChoiceItem, 0, 64)
	for rows.Next() {
		it, err := scanChoiceFromRows(rows)
		if err == nil {
			cands = append(cands, *it)
		}
	}
	return cands
}

func scanChoiceFromRows(rows pgx.Rows) (*types.ChoiceItem, error) {
	var c types.ChoiceItem
	var attrs []byte
	var mp, mt *string
	if err := rows.Scan(&c.Domain, &c.ItemID, &c.Title, &attrs, &mp, &mt); err != nil {
		return nil, err
	}
	_ = json.Unmarshal(attrs, &c.Attributes)
	c.MediaPrimary = mp
	c.MediaTrailer = mt
	return &c, nil
}

func scanChoiceFromRow(row pgx.Row) (*types.ChoiceItem, error) {
	var c types.ChoiceItem
	var attrs []byte
	var mp, mt *string
	if err := row.Scan(&c.Domain, &c.ItemID, &c.Title, &attrs, &mp, &mt); err != nil {
		return nil, err
	}
	_ = json.Unmarshal(attrs, &c.Attributes)
	c.MediaPrimary = mp
	c.MediaTrailer = mt
	return &c, nil
}

func (s *Server) pickTwoStarters(ctx context.Context, req createSessionReq) (types.ChoiceItem, types.ChoiceItem, error) {
	if req.Domain != types.DomainRestaurants {
		return s.store.PickTwoStarters(ctx, req.Domain)
	}

	category := strings.ToLower(strings.TrimSpace(req.RestaurantCategory))
	starterID := strings.TrimSpace(req.StarterRestaurantID)

	var first *types.ChoiceItem
	var err error
	preferSimilar := starterID != ""
	if starterID != "" {
		first, err = s.store.GetChoice(ctx, types.DomainRestaurants, starterID)
	} else {
		first, err = scanChoiceFromRow(s.store.Pool.QueryRow(ctx, `
			select cr.*
			from choice_restaurant cr
			join restaurant r on r.id = cr.item_id
			where (
				$1 <> 'dessert'
				or exists (
					select 1
					from unnest(r.cuisines) cuisine
					where lower(cuisine) in ('dessert', 'cafe', 'bakery', 'breakfast', 'brunch')
					   or lower(cuisine) like '%dessert%'
					   or lower(cuisine) like '%cafe%'
					   or lower(cuisine) like '%bakery%'
				)
			)
			order by random()
			limit 1
		`, category))
	}
	if err != nil {
		return types.ChoiceItem{}, types.ChoiceItem{}, err
	}

	second, err := scanChoiceFromRow(s.store.Pool.QueryRow(ctx, `
		with inc as (select * from restaurant where id = $1)
		select cr.*
		from choice_restaurant cr
		join restaurant r on r.id = cr.item_id
		where r.id <> $1
		  and (
		    $2 <> 'dessert'
		    or exists (
				select 1
				from unnest(r.cuisines) cuisine
				where lower(cuisine) in ('dessert', 'cafe', 'bakery', 'breakfast', 'brunch')
				   or lower(cuisine) like '%dessert%'
				   or lower(cuisine) like '%cafe%'
				   or lower(cuisine) like '%bakery%'
		    )
		  )
		order by
		  case
		    when $3 then
		      case when r.cuisines && (select cuisines from inc) then 0 else 1 end
		    else
		      case when r.cuisines && (select cuisines from inc) then 1 else 0 end
		  end asc,
		  abs(
		     (case (select price from inc)
		        when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		     -
		     (case r.price when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		  ) asc nulls last,
		  random()
		limit 1
		`, first.ItemID, category, preferSimilar))
	if err != nil {
		return *first, types.ChoiceItem{}, err
	}
	return *first, *second, nil
}

func filterByBand(cands []types.ChoiceItem, incumbent types.ChoiceItem, domain types.Domain, low, high float64) []types.ChoiceItem {
	out := []types.ChoiceItem{}
	for _, it := range cands {
		d := logic.AttrDistance(incumbent, it, domain)
		if d >= low && d <= high {
			out = append(out, it)
		}
	}
	return out
}

type restaurantDiversity struct {
	recentBuckets map[string]int
	battles       int
}

func cuisineBucket(item types.ChoiceItem) string {
	cuisines, ok := item.Attributes["cuisines"].([]any)
	if !ok || len(cuisines) == 0 {
		return "other"
	}
	for _, raw := range cuisines {
		cuisine, ok := raw.(string)
		if !ok {
			continue
		}
		switch normalizeCuisine(cuisine) {
		case "bahraini", "middleeastern", "arab", "arabic", "lebanese", "turkish", "persian", "shawarma", "falafel", "grill", "kebab":
			return "middle_eastern"
		case "indian", "pakistani", "asian", "chinese", "japanese", "korean", "thai", "vietnamese", "filipino", "malaysian", "sushi", "ramen", "noodles":
			return "asian"
		case "burger", "burgers", "american", "fastfood", "friedchicken", "chicken", "pizza", "sandwich", "hotdogs":
			return "western_casual"
		case "italian", "french", "greek", "spanish", "european", "mediterranean":
			return "european"
		case "seafood", "fish", "fishandchips":
			return "seafood"
		case "healthy", "vegetarian", "vegan", "salad":
			return "healthy"
		case "cafe", "coffee", "breakfast", "brunch", "dessert", "bakery":
			return "cafe_dessert"
		case "mexican", "latinamerican", "brazilian", "peruvian", "argentinian":
			return "latin"
		}
	}
	if first, ok := cuisines[0].(string); ok && strings.TrimSpace(first) != "" {
		return normalizeCuisine(first)
	}
	return "other"
}

func normalizeCuisine(cuisine string) string {
	cuisine = strings.ToLower(strings.TrimSpace(cuisine))
	replacer := strings.NewReplacer(" ", "", "_", "", "-", "", "&", "and", "'", "")
	cuisine = replacer.Replace(cuisine)
	cuisine = strings.TrimSuffix(cuisine, "restaurant")
	return cuisine
}

func (s *Server) restaurantDiversityContext(ctx context.Context, sessionID string, battles int) restaurantDiversity {
	div := restaurantDiversity{recentBuckets: map[string]int{}, battles: battles}
	rows, err := s.store.Pool.Query(ctx, `
		with recent as (
			select left_item_id, right_item_id
			from battle_vote
			where session_id = $1 and domain = 'restaurants'
			order by decided_at desc
			limit 4
		),
		shown as (
			select left_item_id as item_id from recent
			union all
			select right_item_id as item_id from recent
		)
		select cuisines
		from shown
		join restaurant r on r.id = shown.item_id
	`, sessionID)
	if err != nil {
		return div
	}
	defer rows.Close()

	for rows.Next() {
		var cuisines []string
		if err := rows.Scan(&cuisines); err != nil {
			continue
		}
		attrs := map[string]any{"cuisines": make([]any, 0, len(cuisines))}
		for _, cuisine := range cuisines {
			attrs["cuisines"] = append(attrs["cuisines"].([]any), cuisine)
		}
		div.recentBuckets[cuisineBucket(types.ChoiceItem{Attributes: attrs})]++
	}
	return div
}

func (s *Server) restaurantBucketCounts(ctx context.Context, sessionID string) map[string]int {
	counts := map[string]int{}
	rows, err := s.store.Pool.Query(ctx, `
		select r.cuisines
		from session_seen_option sso
		join restaurant r on r.id = sso.item_id
		where sso.session_id = $1 and sso.domain = 'restaurants'
	`, sessionID)
	if err != nil {
		return counts
	}
	defer rows.Close()

	for rows.Next() {
		var cuisines []string
		if err := rows.Scan(&cuisines); err != nil {
			continue
		}
		attrs := map[string]any{"cuisines": make([]any, 0, len(cuisines))}
		for _, cuisine := range cuisines {
			attrs["cuisines"] = append(attrs["cuisines"].([]any), cuisine)
		}
		counts[cuisineBucket(types.ChoiceItem{Attributes: attrs})]++
	}
	return counts
}

func diversityValue(item types.ChoiceItem, incumbent types.ChoiceItem, div *restaurantDiversity, domain types.Domain) float64 {
	if div == nil || domain != types.DomainRestaurants {
		return 0
	}
	bucket := cuisineBucket(item)
	incumbentBucket := cuisineBucket(incumbent)
	recentCount := div.recentBuckets[bucket]

	value := -0.45 * float64(recentCount)
	if bucket == incumbentBucket {
		value -= 0.55
	}
	if div.battles < 6 && recentCount == 0 && bucket != incumbentBucket {
		value += 0.85
	}
	return value
}

func diversifyRestaurantCandidates(cands []types.ChoiceItem, incumbent types.ChoiceItem, div restaurantDiversity, domain types.Domain) []types.ChoiceItem {
	if domain != types.DomainRestaurants || len(cands) <= 1 {
		return cands
	}
	incumbentBucket := cuisineBucket(incumbent)
	unseenBuckets := []types.ChoiceItem{}
	differentBucket := []types.ChoiceItem{}
	for _, cand := range cands {
		bucket := cuisineBucket(cand)
		if bucket != incumbentBucket {
			differentBucket = append(differentBucket, cand)
			if div.battles < 6 && div.recentBuckets[bucket] == 0 {
				unseenBuckets = append(unseenBuckets, cand)
			}
		}
	}
	if len(unseenBuckets) > 0 {
		return unseenBuckets
	}
	if div.battles < 10 && len(differentBucket) > 0 {
		return differentBucket
	}
	return cands
}

// The global math/rand source has been seeded automatically since Go 1.20.
// Calling rand.Seed here (as this used to) replaced that with a clock-derived
// seed, so two calls landing in the same coarse tick — routine when concurrent
// group battles resolve together — produced identical sequences.
func (s *Server) rankBest(cands []types.ChoiceItem, incumbent types.ChoiceItem, pref *types.SessionPref, target float64, domain types.Domain, div *restaurantDiversity) types.ChoiceItem {
	best := cands[0]
	bestVal := -1e9
	for _, it := range cands {
		sc := logic.Score(it, pref)
		dist := logic.AttrDistance(incumbent, it, domain)
		val := sc - 2.0*math.Abs(dist-target) + diversityValue(it, incumbent, div, domain) + (rand.Float64() * 0.05)
		if val > bestVal {
			bestVal = val
			best = it
		}
	}
	return best
}

func useRandomRestaurantChallenger(ses types.Session) bool {
	if ses.Domain != types.DomainRestaurants || ses.MaxBattles <= 0 {
		return false
	}
	nextBattleNumber := ses.BattlesCount + 1
	firstHalfBattleCount := (ses.MaxBattles + 1) / 2
	return nextBattleNumber <= firstHalfBattleCount
}

func (s *Server) selectExplorationRestaurant(ctx context.Context, sessionID string, incumbent types.ChoiceItem) (types.ChoiceItem, bool) {
	cands := s.fetchCandidates(ctx, sessionID, types.DomainRestaurants, incumbent.ItemID, 120)
	if len(cands) == 0 {
		return types.ChoiceItem{}, false
	}
	bucketCounts := s.restaurantBucketCounts(ctx, sessionID)
	incumbentBucket := cuisineBucket(incumbent)
	bestCount := int(^uint(0) >> 1)
	balanced := []types.ChoiceItem{}
	for _, cand := range cands {
		bucket := cuisineBucket(cand)
		if bucket == incumbentBucket && len(cands) > 1 {
			continue
		}
		count := bucketCounts[bucket]
		if count < bestCount {
			bestCount = count
			balanced = []types.ChoiceItem{cand}
		} else if count == bestCount {
			balanced = append(balanced, cand)
		}
	}
	if len(balanced) == 0 {
		bestCount = int(^uint(0) >> 1)
		for _, cand := range cands {
			count := bucketCounts[cuisineBucket(cand)]
			if count < bestCount {
				bestCount = count
				balanced = []types.ChoiceItem{cand}
			} else if count == bestCount {
				balanced = append(balanced, cand)
			}
		}
	}
	return balanced[rand.Intn(len(balanced))], true
}

func (s *Server) selectNextChallenger(ctx context.Context, ses types.Session, winner types.ChoiceItem, pref *types.SessionPref, markSeen bool) (types.ChoiceItem, bool) {
	target := rampTarget(ses.BattlesCount)
	band := 0.06
	low, _ := clamp(target-band, 0, 1)
	_, high := clamp(target+band, 0, 1)
	var restaurantDiv *restaurantDiversity
	if ses.Domain == types.DomainRestaurants {
		div := s.restaurantDiversityContext(ctx, ses.ID, ses.BattlesCount)
		restaurantDiv = &div
	}

	if useRandomRestaurantChallenger(ses) {
		if challenger, ok := s.selectExplorationRestaurant(ctx, ses.ID, winner); ok {
			if markSeen {
				_ = s.store.MarkSeen(ctx, ses.ID, ses.Domain, challenger.ItemID)
			}
			return challenger, true
		}
	}

	wWidth := band
	for tries := 0; tries < 3; tries++ {
		cands := s.fetchCandidates(ctx, ses.ID, ses.Domain, winner.ItemID, 120)
		filtered := filterByBand(cands, winner, ses.Domain, low, high)
		if restaurantDiv != nil {
			filtered = diversifyRestaurantCandidates(filtered, winner, *restaurantDiv, ses.Domain)
		}
		if len(filtered) > 0 {
			challenger := s.rankBest(filtered, winner, pref, target, ses.Domain, restaurantDiv)
			if markSeen {
				_ = s.store.MarkSeen(ctx, ses.ID, ses.Domain, challenger.ItemID)
			}
			return challenger, true
		}
		wWidth *= 1.8
		low, _ = clamp(target-wWidth, 0, 1)
		_, high = clamp(target+wWidth, 0, 1)
	}

	if nearest, ok := s.selectNearestUnseen(ctx, ses.ID, ses.Domain, winner); ok {
		if markSeen {
			_ = s.store.MarkSeen(ctx, ses.ID, ses.Domain, nearest.ItemID)
		}
		return nearest, true
	}

	return types.ChoiceItem{}, false
}

func (s *Server) selectNearestUnseen(ctx context.Context, sessionID string, domain types.Domain, incumbent types.ChoiceItem) (types.ChoiceItem, bool) {
	cands := s.fetchCandidates(ctx, sessionID, domain, incumbent.ItemID, 200)
	if len(cands) == 0 {
		return types.ChoiceItem{}, false
	}
	if domain == types.DomainRestaurants {
		ses, err := s.store.GetSession(ctx, sessionID)
		if err == nil {
			div := s.restaurantDiversityContext(ctx, sessionID, ses.BattlesCount)
			cands = diversifyRestaurantCandidates(cands, incumbent, div, domain)
		}
	}
	best := cands[0]
	bestDist := logic.AttrDistance(incumbent, best, domain)
	for _, it := range cands[1:] {
		if d := logic.AttrDistance(incumbent, it, domain); d < bestDist {
			best = it
			bestDist = d
		}
	}
	return best, true
}

func rampTarget(battles int) float64 {
	// Start wide, get tighter (distance target from 0..1). Floor prevents getting too similar.
	base := 0.60
	step := 0.08
	floor := 0.15
	t := base - step*float64(battles)
	if t < floor {
		t = floor
	}
	return t
}
func clamp(x, lo, hi float64) (float64, float64) {
	return math.Max(lo, x), math.Min(hi, x)
}

// ErrInvalidBattleInput marks a battle result that is structurally impossible,
// as opposed to a server-side failure.
var ErrInvalidBattleInput = errors.New("invalid battle input")

// validateBattleInput rejects results that could not have come from a battle we
// served. Without this a caller who knows only a session UUID can post any item
// as the winner of any session, and the loser is silently inferred as LeftID —
// permanently poisoning that session's learned preferences.
func validateBattleInput(req types.BattleFinishInput) error {
	switch {
	case strings.TrimSpace(req.SessionID) == "":
		return fmt.Errorf("%w: sessionId is required", ErrInvalidBattleInput)
	case req.Domain != types.DomainRestaurants && req.Domain != types.DomainMovies:
		return fmt.Errorf("%w: unknown domain %q", ErrInvalidBattleInput, req.Domain)
	case strings.TrimSpace(req.LeftID) == "" || strings.TrimSpace(req.RightID) == "":
		return fmt.Errorf("%w: leftId and rightId are required", ErrInvalidBattleInput)
	case req.LeftID == req.RightID:
		return fmt.Errorf("%w: leftId and rightId must differ", ErrInvalidBattleInput)
	case req.WinnerID != req.LeftID && req.WinnerID != req.RightID:
		return fmt.Errorf("%w: winnerId must be leftId or rightId", ErrInvalidBattleInput)
	case req.TimeMs < 0:
		return fmt.Errorf("%w: timeMs must not be negative", ErrInvalidBattleInput)
	}
	return nil
}

func (s *Server) resolveBattle(ctx context.Context, req types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
	if err := validateBattleInput(req); err != nil {
		return nil, nil, nil, err
	}
	if err := s.store.RecordBattle(ctx, types.BattleVote{
		SessionID: req.SessionID, Domain: req.Domain,
		LeftID:      req.LeftID,
		RightID:     req.RightID,
		WinnerID:    req.WinnerID,
		TimeMs:      req.TimeMs,
		AutoTimeout: req.AutoTimeout,
	}); err != nil {
		return nil, nil, nil, err
	}

	winner, err := s.store.GetChoice(ctx, req.Domain, req.WinnerID)
	if err != nil {
		return nil, nil, nil, err
	}
	loserID := req.LeftID
	if loserID == req.WinnerID {
		loserID = req.RightID
	}
	loser, err := s.store.GetChoice(ctx, req.Domain, loserID)
	if err != nil {
		return nil, nil, nil, err
	}
	if req.ForceDone {
		return &types.BattleResponse{Done: true, Winner: winner}, winner, loser, nil
	}

	_ = s.store.InsertPrefIfMissing(ctx, req.SessionID)
	pref, _ := s.store.GetPref(ctx, req.SessionID)
	if pref == nil {
		pref = &types.SessionPref{SessionID: req.SessionID}
	}
	pref = logic.UpdatePreferences(pref, req.Domain, *winner, *loser)
	if err := s.store.UpsertPref(ctx, *pref); err != nil {
		return nil, nil, nil, err
	}

	ses, err := s.store.GetSession(ctx, req.SessionID)
	if err != nil {
		return nil, nil, nil, err
	}

	if err := s.store.MarkSeen(ctx, req.SessionID, req.Domain, req.WinnerID); err != nil {
		return nil, nil, nil, err
	}

	resp := &types.BattleResponse{Done: true, Winner: winner}

	if challenger, ok := s.selectNextChallenger(ctx, ses, *winner, pref, true); ok {
		resp = &types.BattleResponse{
			Done:       false,
			Winner:     winner,
			NextBattle: &types.BattleCandidates{Left: *winner, Right: challenger},
		}
		return resp, winner, loser, nil
	}

	return resp, winner, loser, nil
}
