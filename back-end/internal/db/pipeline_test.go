package db

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/types"
)

func isSeen(t *testing.T, s *Store, sessionID, itemID string) bool {
	t.Helper()
	var seen bool
	if err := s.Pool.QueryRow(context.Background(),
		`select exists (select 1 from session_seen_option where session_id=$1 and item_id=$2)`,
		sessionID, itemID).Scan(&seen); err != nil {
		t.Fatal(err)
	}
	return seen
}

// The pick runs between the battle's writes and its commit: it sees the
// battle counted and the winner seen, and its choice is marked seen in the
// same transaction.
func TestCommitBattlePicksInsideTheTransaction(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	winner := seedCuisineRestaurant(t, store, "winner", "$", "Burgers")
	loser := seedCuisineRestaurant(t, store, "loser", "$", "Pizza")
	c := seedCuisineRestaurant(t, store, "c", "$", "Sushi")
	d := seedCuisineRestaurant(t, store, "d", "$", "Indian")
	ses := seedSession(t, store)
	if err := store.MarkSeen(ctx, ses.ID, types.DomainRestaurants, loser); err != nil {
		t.Fatal(err)
	}

	vote := types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: loser, WinnerID: winner}
	var picked bool
	_, err := store.CommitBattle(ctx, vote, func(p *types.SessionPref) *types.SessionPref {
		p.AttrWeights = map[string]map[string]float64{"cuisine": {"Burgers": 1}}
		return p
	}, winner, func(got types.Session, pref *types.SessionPref, data PickData) string {
		picked = true
		if got.ID != ses.ID || got.BattlesCount != 1 || got.MaxBattles != 10 {
			t.Errorf("pick saw session %+v; want this battle already counted", got)
		}
		if pref.AttrWeights["cuisine"]["Burgers"] != 1 {
			t.Errorf("pick saw preference %+v; want this battle already learned", pref.AttrWeights)
		}
		if ids := choiceIDs(data.Candidates); len(ids) != 2 || !(ids[0] == c || ids[1] == c) || !(ids[0] == d || ids[1] == d) {
			t.Errorf("candidates %v; want only the two never shown", ids)
		}
		if len(data.RecentCuisines) != 2 || len(data.SeenCuisines) != 2 {
			t.Errorf("recent=%v seen=%v; want this battle in both", data.RecentCuisines, data.SeenCuisines)
		}
		return c
	})
	if err != nil {
		t.Fatalf("CommitBattle: %v", err)
	}
	if !picked {
		t.Fatal("pick was not called")
	}
	if battlesCount(t, store, ses.ID) != 1 || voteRows(t, store, ses.ID) != 1 {
		t.Fatal("the battle was not committed")
	}
	if !isSeen(t, store, ses.ID, winner) || !isSeen(t, store, ses.ID, c) {
		t.Fatal("the winner and the pick must both be marked seen")
	}
	if isSeen(t, store, ses.ID, d) {
		t.Fatal("only the pick is marked seen")
	}
}

func TestCommitBattleCommitsWhenNothingIsLeftToPick(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)
	winner := newUUID(t, store)
	vote := types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, store), WinnerID: winner}

	_, err := store.CommitBattle(ctx, vote, func(p *types.SessionPref) *types.SessionPref { return p }, winner,
		func(types.Session, *types.SessionPref, PickData) string { return "" })
	if err != nil {
		t.Fatalf("CommitBattle: %v", err)
	}
	if battlesCount(t, store, ses.ID) != 1 {
		t.Fatal("the battle must still be committed")
	}
}

// A statement failing in any batch leaves nothing behind, and the connection
// goes back to the pool usable.
func TestCommitBattleRollsBackAFailedBatch(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)
	winner := newUUID(t, store)
	keep := func(p *types.SessionPref) *types.SessionPref { return p }

	// First batch: no such session to lock.
	unknown := types.BattleVote{SessionID: "00000000-0000-0000-0000-000000000000", Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, store), WinnerID: winner}
	if _, err := store.CommitBattle(ctx, unknown, keep, winner, nil); err == nil {
		t.Fatal("an unknown session must fail")
	}

	// Second batch: the vote insert fails after the counter was locked.
	bad := types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: "not-a-uuid", WinnerID: winner}
	if _, err := store.CommitBattle(ctx, bad, keep, winner, nil); err == nil {
		t.Fatal("a malformed id must fail")
	}
	if battlesCount(t, store, ses.ID) != 0 || voteRows(t, store, ses.ID) != 0 || isSeen(t, store, ses.ID, winner) {
		t.Fatal("a failed battle must leave nothing behind")
	}
	if pref, err := store.GetPref(ctx, ses.ID); err != nil || pref != nil {
		t.Fatalf("a failed battle stored a preference: %+v, %v", pref, err)
	}

	// Third batch: the pick's choice is not a restaurant id.
	good := types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, store), WinnerID: winner}
	if _, err := store.CommitBattle(ctx, good, keep, winner,
		func(types.Session, *types.SessionPref, PickData) string { return "not-a-uuid" }); err == nil {
		t.Fatal("a malformed pick must fail")
	}
	if battlesCount(t, store, ses.ID) != 0 {
		t.Fatal("a failed commit must roll the battle back")
	}

	// Every connection is still good: run more battles than the pool holds.
	for i := 0; i < int(store.Pool.Config().MaxConns)+2; i++ {
		if _, err := store.CommitBattle(ctx, good, keep, winner, nil); err != nil {
			t.Fatalf("battle %d after the failures: %v", i+1, err)
		}
	}
}

// tripCounter counts the queries and batches sent, each one network round trip
// once its statements are prepared on the connection.
type tripCounter struct{ n atomic.Int32 }

func (c *tripCounter) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	c.n.Add(1)
	return ctx
}
func (c *tripCounter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}
func (c *tripCounter) TraceBatchStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchStartData) context.Context {
	c.n.Add(1)
	return ctx
}
func (c *tripCounter) TraceBatchQuery(context.Context, *pgx.Conn, pgx.TraceBatchQueryData) {}
func (c *tripCounter) TraceBatchEnd(context.Context, *pgx.Conn, pgx.TraceBatchEndData)     {}

// The point of the batching: a battle with its next pick is three round
// trips, without one two, and a bare record one. Each used to be several
// times that, at a couple of hundred milliseconds apiece in production.
func TestBattleRoundTrips(t *testing.T) {
	base := migratedStore(t)
	ctx := context.Background()
	cfg := base.Pool.Config()
	counter := &tripCounter{}
	cfg.ConnConfig.Tracer = counter
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := &Store{Pool: pool}

	for i := 0; i < 4; i++ {
		seedCuisineRestaurant(t, base, "r", "$", "Burgers")
	}
	ses := seedSession(t, base)
	winner := newUUID(t, base)
	vote := types.BattleVote{SessionID: ses.ID, Domain: types.DomainRestaurants,
		LeftID: winner, RightID: newUUID(t, base), WinnerID: winner}
	keep := func(p *types.SessionPref) *types.SessionPref { return p }
	pickFirst := func(_ types.Session, _ *types.SessionPref, data PickData) string {
		if len(data.Candidates) == 0 {
			return ""
		}
		return data.Candidates[0].ItemID
	}

	trips := func(run func() error) int32 {
		t.Helper()
		counter.n.Store(0)
		if err := run(); err != nil {
			t.Fatal(err)
		}
		return counter.n.Load()
	}
	cases := []struct {
		name string
		want int32
		run  func() error
	}{
		{"CommitBattle with a pick", 3, func() error { _, err := store.CommitBattle(ctx, vote, keep, winner, pickFirst); return err }},
		{"CommitBattle without one", 2, func() error { _, err := store.CommitBattle(ctx, vote, keep, winner, nil); return err }},
		{"RecordBattle", 1, func() error { return store.RecordBattle(ctx, vote) }},
		{"LoadPickData", 1, func() error { _, err := store.LoadPickData(ctx, ses.ID, types.DomainRestaurants, winner); return err }},
		{"LoadPreviewPickData", 1, func() error {
			_, err := store.LoadPreviewPickData(ctx, ses.ID, types.DomainRestaurants, vote.LeftID, vote.RightID)
			return err
		}},
		{"SessionForBattle", 1, func() error { _, _, err := store.SessionForBattle(ctx, ses.ID); return err }},
	}
	for _, tc := range cases {
		if got := trips(tc.run); got != tc.want {
			t.Errorf("%s: %d round trips, want %d", tc.name, got, tc.want)
		}
	}
}
