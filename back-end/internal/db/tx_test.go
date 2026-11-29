package db

import (
	"context"
	"testing"

	"leftOrRight/internal/types"
)

func seedSession(t *testing.T, s *Store) types.Session {
	t.Helper()
	ses, err := s.CreateSession(context.Background(), "", types.DomainRestaurants, 30, 10)
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	return ses
}

func battlesCount(t *testing.T, s *Store, sessionID string) int {
	t.Helper()
	var n int
	if err := s.Pool.QueryRow(context.Background(),
		`select battles_count from decision_session where id = $1`, sessionID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func voteRows(t *testing.T, s *Store, sessionID string) int {
	t.Helper()
	var n int
	if err := s.Pool.QueryRow(context.Background(),
		`select count(*) from battle_vote where session_id = $1`, sessionID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// The vote log and battles_count must never disagree: that counter drives which
// phase the selector believes the session is in, so a lost increment changes
// every later pairing.
func TestRecordBattleKeepsTheCounterInStep(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)

	for i := 1; i <= 3; i++ {
		if err := store.RecordBattle(ctx, types.BattleVote{
			SessionID: ses.ID, Domain: types.DomainRestaurants,
			LeftID: newUUID(t, store), RightID: newUUID(t, store), WinnerID: newUUID(t, store),
		}); err != nil {
			t.Fatalf("RecordBattle %d: %v", i, err)
		}
		if got := battlesCount(t, store, ses.ID); got != i {
			t.Fatalf("after %d battles the counter reads %d", i, got)
		}
		if got := voteRows(t, store, ses.ID); got != i {
			t.Fatalf("after %d battles there are %d vote rows", i, got)
		}
	}
}

// A failure inside the transaction must leave nothing behind — not the vote,
// not the counter increment.
func TestRecordBattleRollsBackEntirely(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)

	// session_id has a foreign key, so an unknown session fails the insert.
	err := store.RecordBattle(ctx, types.BattleVote{
		SessionID: "00000000-0000-0000-0000-000000000000", Domain: types.DomainRestaurants,
		LeftID: newUUID(t, store), RightID: newUUID(t, store), WinnerID: newUUID(t, store),
	})
	if err == nil {
		t.Fatal("expected the insert to fail for an unknown session")
	}
	if got := battlesCount(t, store, ses.ID); got != 0 {
		t.Fatalf("an unrelated session's counter moved: %d", got)
	}
}

func TestCommitBattleIsAtomic(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)
	winner := newUUID(t, store)

	vote := types.BattleVote{
		SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, store), WinnerID: winner,
	}
	learn := func(p *types.SessionPref) *types.SessionPref {
		p.AttrWeights = map[string]map[string]float64{"cuisine": {"Sushi": 0.5}}
		p.NumTargets = map[string]float64{}
		return p
	}

	if _, err := store.CommitBattle(ctx, vote, learn, winner, nil); err != nil {
		t.Fatalf("CommitBattle: %v", err)
	}

	if got := voteRows(t, store, ses.ID); got != 1 {
		t.Fatalf("expected the vote to be logged, got %d rows", got)
	}
	if got := battlesCount(t, store, ses.ID); got != 1 {
		t.Fatalf("expected the counter to advance, got %d", got)
	}
	got, err := store.GetPref(ctx, ses.ID)
	if err != nil || got == nil {
		t.Fatalf("expected the preference to be stored: %v", err)
	}
	if got.AttrWeights["cuisine"]["Sushi"] != 0.5 {
		t.Fatalf("preference not persisted: %+v", got.AttrWeights)
	}
	var seen int
	if err := store.Pool.QueryRow(ctx,
		`select count(*) from session_seen_option where session_id=$1 and item_id=$2`,
		ses.ID, winner).Scan(&seen); err != nil {
		t.Fatal(err)
	}
	if seen != 1 {
		t.Fatal("the winner should have been marked seen in the same transaction")
	}
}

// Running it twice must not double-count or fail on the seen-option conflict.
func TestCommitBattleIsRepeatable(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)
	winner := newUUID(t, store)
	vote := types.BattleVote{
		SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, store), WinnerID: winner,
	}
	keep := func(p *types.SessionPref) *types.SessionPref { return p }

	for i := 1; i <= 2; i++ {
		if _, err := store.CommitBattle(ctx, vote, keep, winner, nil); err != nil {
			t.Fatalf("CommitBattle %d: %v", i, err)
		}
		if got := battlesCount(t, store, ses.ID); got != i {
			t.Fatalf("run %d: counter reads %d", i, got)
		}
	}
}

func TestSetPrimaryImageIsAtomic(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Atomic", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "b.jpg", false, false, 1),
	})

	if err := store.SetPrimaryImage(ctx, id, "b.jpg"); err != nil {
		t.Fatalf("SetPrimaryImage: %v", err)
	}
	// Exactly one primary, matching the restaurant, and selected.
	checkInvariants(t, store, id)

	var url string
	if err := store.Pool.QueryRow(ctx, `select primary_image_url from restaurant where id=$1`, id).Scan(&url); err != nil {
		t.Fatal(err)
	}
	if url != "b.jpg" {
		t.Fatalf("expected b.jpg to be promoted, got %q", url)
	}
	// A primary hidden from the app is not a primary.
	var selected bool
	if err := store.Pool.QueryRow(ctx,
		`select is_selected from restaurant_image where restaurant_id=$1 and url='b.jpg'`, id).Scan(&selected); err != nil {
		t.Fatal(err)
	}
	if !selected {
		t.Fatal("promoting an image must also make it selected")
	}
}

// newUUID returns a fresh restaurant id, since battle_vote stores real uuids.
func newUUID(t *testing.T, s *Store) string {
	t.Helper()
	var id string
	if err := s.Pool.QueryRow(context.Background(),
		`insert into restaurant (name) values ('x') returning id::text`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// Preferences were read outside the transaction, so two battles in flight on
// one session both started from the same profile and the later write erased
// the earlier one's learning. Each commit now sees the one before it.
func TestCommitBattleSerialisesPreferenceUpdates(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)

	const n = 12
	votes := make([]types.BattleVote, n)
	for i := range votes {
		winner := newUUID(t, store)
		votes[i] = types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
			LeftID: winner, RightID: newUUID(t, store), WinnerID: winner}
	}
	errs := make(chan error, n)
	for _, vote := range votes {
		go func() {
			winner := vote.WinnerID
			_, err := store.CommitBattle(ctx, vote, func(p *types.SessionPref) *types.SessionPref {
				if p.AttrWeights == nil {
					p.AttrWeights = map[string]map[string]float64{}
				}
				if p.AttrWeights["count"] == nil {
					p.AttrWeights["count"] = map[string]float64{}
				}
				p.AttrWeights["count"]["n"]++
				return p
			}, winner, nil)
			errs <- err
		}()
	}
	for i := 0; i < n; i++ {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}

	got, err := store.GetPref(ctx, ses.ID)
	if err != nil || got == nil {
		t.Fatalf("GetPref: %v", err)
	}
	if c := got.AttrWeights["count"]["n"]; c != n {
		t.Fatalf("%d concurrent battles left the counter at %v: updates were lost", n, c)
	}
}
