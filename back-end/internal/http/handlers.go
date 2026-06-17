package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/cors"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"

	"leftOrRight/internal/db"
	"leftOrRight/internal/logic"
	"leftOrRight/internal/realtime"
	"leftOrRight/internal/types"
)

type Server struct {
	store *db.Store
	hub   *realtime.Hub
}

var wsUpgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func New(store *db.Store) *Server {
	srv := &Server{store: store}
	srv.hub = realtime.NewHub(store, srv.resolveBattle)
	return srv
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
	UserID        string       `json:"userId"`
	Domain        types.Domain `json:"domain"` // "restaurants" | "movies"
	TimerSeconds  int          `json:"timerSeconds"`
	GroupMode     bool         `json:"groupMode"`
	QuestionCount int          `json:"questionCount"`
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

	a, b, err := s.store.PickTwoStarters(ctx, req.Domain)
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
	_ = json.NewDecoder(r.Body).Decode(&req)
	ctx := r.Context()

	resp, _, _, err := s.resolveBattle(ctx, req)
	if err != nil {
		fmt.Printf("postBattleFinish resolveBattle: %v\n", err)
		http.Error(w, err.Error(), 500)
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

func (s *Server) getRestaurantImages(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	rows, err := s.store.Pool.Query(r.Context(), `
	  select id, url, is_primary, sort_order
	  from restaurant_image where restaurant_id=$1
	  order by is_primary desc, sort_order asc
	`, id)
	if err != nil {
		fmt.Printf("getRestaurantImages Query: %v\n", err)
		http.Error(w, err.Error(), 500)
		return
	}
	defer rows.Close()

	var out []map[string]any
	for rows.Next() {
		var rid, url string
		var prim bool
		var ord int
		_ = rows.Scan(&rid, &url, &prim, &ord)
		out = append(out, map[string]any{"id": rid, "url": url, "isPrimary": prim, "order": ord})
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

	apiKey := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY"))
	if apiKey == "" {
		http.Error(w, "google places api key is not configured", http.StatusInternalServerError)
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

	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "" {
		w.Header().Set("Cache-Control", cc)
	}
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		w.Header().Set("Content-Length", cl)
	}

	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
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

func (s *Server) rankBest(cands []types.ChoiceItem, incumbent types.ChoiceItem, pref *types.SessionPref, target float64, domain types.Domain) types.ChoiceItem {
	rand.Seed(time.Now().UnixNano())
	best := cands[0]
	bestVal := -1e9
	for _, it := range cands {
		sc := logic.Score(it, pref)
		dist := logic.AttrDistance(incumbent, it, domain)
		val := sc - 2.0*math.Abs(dist-target) + (rand.Float64() * 0.05)
		if val > bestVal {
			bestVal = val
			best = it
		}
	}
	return best
}

func (s *Server) selectNearestUnseen(ctx context.Context, sessionID string, domain types.Domain, incumbent types.ChoiceItem) (types.ChoiceItem, bool) {
	cands := s.fetchCandidates(ctx, sessionID, domain, incumbent.ItemID, 200)
	if len(cands) == 0 {
		return types.ChoiceItem{}, false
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

func (s *Server) resolveBattle(ctx context.Context, req types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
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

	target := rampTarget(ses.BattlesCount)
	band := 0.06
	low, _ := clamp(target-band, 0, 1)
	_, high := clamp(target+band, 0, 1)

	resp := &types.BattleResponse{Done: true, Winner: winner}

	wWidth := band
	for tries := 0; tries < 3; tries++ {
		cands := s.fetchCandidates(ctx, req.SessionID, req.Domain, winner.ItemID, 120)
		filtered := filterByBand(cands, *winner, req.Domain, low, high)
		if len(filtered) > 0 {
			challenger := s.rankBest(filtered, *winner, pref, target, req.Domain)
			_ = s.store.MarkSeen(ctx, req.SessionID, req.Domain, challenger.ItemID)
			resp = &types.BattleResponse{
				Done:       false,
				Winner:     winner,
				NextBattle: &types.BattleCandidates{Left: *winner, Right: challenger},
			}
			return resp, winner, loser, nil
		}
		// widen band
		wWidth *= 1.8
		low, _ = clamp(target-wWidth, 0, 1)
		_, high = clamp(target+wWidth, 0, 1)
	}

	if nearest, ok := s.selectNearestUnseen(ctx, req.SessionID, req.Domain, *winner); ok {
		_ = s.store.MarkSeen(ctx, req.SessionID, req.Domain, nearest.ItemID)
		resp = &types.BattleResponse{
			Done:       false,
			Winner:     winner,
			NextBattle: &types.BattleCandidates{Left: *winner, Right: nearest},
		}
		return resp, winner, loser, nil
	}

	return resp, winner, loser, nil
}
