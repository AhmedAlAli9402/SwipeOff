package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"leftOrRight/internal/realtime"
	"leftOrRight/internal/types"
)

// End to end against Postgres: the challenger /battles/finish serves is the
// one /preview-next predicted for that winner, so the photos the app preloaded
// are the ones it shows. Skips without TEST_DATABASE_URL.
func TestBattleFinishServesThePreviewedChallenger(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	prices := []string{"$", "$$", "$$$", "$$$$"}
	cuisines := []string{"Burgers", "Pizza", "Sushi", "Indian", "Thai", "Mexican", "Lebanese", "Chinese"}
	var ids []string
	for i := 0; i < 40; i++ {
		var id string
		if err := store.Pool.QueryRow(ctx,
			`insert into restaurant (name, price, cuisines) values ($1, $2::price_bucket, $3) returning id::text`,
			fmt.Sprintf("r%02d", i), prices[i%len(prices)], []string{cuisines[i%len(cuisines)]}).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}

	srv := &Server{store: store, nextPicks: newNextPickCache(time.Minute, 100)}
	srv.hub = realtime.NewHub(store, srv.resolveBattle)
	t.Cleanup(srv.hub.Close)
	r := chi.NewRouter()
	r.Get("/sessions/{id}/preview-next", srv.getSessionPreviewNext)
	r.Post("/battles/finish", srv.postBattleFinish)

	ses, err := store.CreateSession(ctx, "", types.DomainRestaurants, 30, 20)
	if err != nil {
		t.Fatal(err)
	}
	left, right := ids[0], ids[1]
	for _, id := range []string{left, right} {
		if err := store.MarkSeen(ctx, ses.ID, types.DomainRestaurants, id); err != nil {
			t.Fatal(err)
		}
	}

	// Several rounds, alternating winners, each previewed first.
	for round := 0; round < 4; round++ {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet,
			fmt.Sprintf("/sessions/%s/preview-next?leftId=%s&rightId=%s", ses.ID, left, right), nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("round %d preview: status %d: %s", round, rec.Code, rec.Body)
		}
		var preview struct {
			IfLeftWins  *types.BattleCandidates `json:"ifLeftWins"`
			IfRightWins *types.BattleCandidates `json:"ifRightWins"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &preview); err != nil {
			t.Fatal(err)
		}
		winner, predicted := left, preview.IfLeftWins
		if round%2 == 1 {
			winner, predicted = right, preview.IfRightWins
		}
		if predicted == nil {
			t.Fatalf("round %d: no prediction for the winner: %s", round, rec.Body)
		}

		body, _ := json.Marshal(types.BattleFinishInput{
			SessionID: ses.ID, Domain: types.DomainRestaurants,
			LeftID: left, RightID: right, WinnerID: winner,
		})
		rec = httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/battles/finish", bytes.NewReader(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("round %d finish: status %d: %s", round, rec.Code, rec.Body)
		}
		var resp types.BattleResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.NextBattle == nil {
			t.Fatalf("round %d: no next battle: %s", round, rec.Body)
		}
		if got, want := resp.NextBattle.Right.ItemID, predicted.Right.ItemID; got != want {
			t.Fatalf("round %d: served challenger %s, previewed %s", round, got, want)
		}

		// The served challenger is marked seen, like any pick.
		var seen bool
		if err := store.Pool.QueryRow(ctx,
			`select exists (select 1 from session_seen_option where session_id = $1 and item_id = $2)`,
			ses.ID, resp.NextBattle.Right.ItemID).Scan(&seen); err != nil {
			t.Fatal(err)
		}
		if !seen {
			t.Fatalf("round %d: served challenger not marked seen", round)
		}
		left, right = resp.NextBattle.Left.ItemID, resp.NextBattle.Right.ItemID
	}

	// Without a preview the battle still resolves, picking afresh.
	body, _ := json.Marshal(types.BattleFinishInput{
		SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: left, RightID: right, WinnerID: left,
	})
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/battles/finish", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("unpreviewed finish: status %d: %s", rec.Code, rec.Body)
	}
	var resp types.BattleResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.NextBattle == nil || resp.NextBattle.Right.ItemID == left || resp.NextBattle.Right.ItemID == right {
		t.Fatalf("unpreviewed finish: want a fresh challenger, got %s", rec.Body)
	}
}
