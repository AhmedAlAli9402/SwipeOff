package realtime

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/types"
)

func pair(l, r string) types.BattleCandidates {
	return types.BattleCandidates{Left: types.ChoiceItem{ItemID: l}, Right: types.ChoiceItem{ItemID: r}}
}

// stubResolver records each call and answers with next (nil means no next
// battle). It never touches a database.
func stubResolver(calls *atomic.Int32, next *types.BattleCandidates) BattleResolver {
	return func(_ context.Context, in types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
		calls.Add(1)
		winner := &types.ChoiceItem{ItemID: in.WinnerID}
		return &types.BattleResponse{Winner: winner, NextBattle: next}, winner, nil, nil
	}
}

// attach connects a real websocket client to the room through AddClient. The
// member must already be in r.members so AddClient never reaches the store.
func attach(t *testing.T, room *Room, memberID string) *websocket.Conn {
	t.Helper()
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	added := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			added <- err
			return
		}
		added <- room.AddClient(context.Background(), memberID, conn)
	}))
	t.Cleanup(srv.Close)
	peer, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	if err := <-added; err != nil {
		t.Fatalf("AddClient: %v", err)
	}
	return peer
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestResolveInstallsNextBattleBeforeReopeningVoting(t *testing.T) {
	room := newVotingRoom()
	var calls atomic.Int32
	next := pair("n-left", "n-right")
	room.resolver = stubResolver(&calls, &next)
	room.voteTallies["member-1"] = "left"
	defer room.close()

	room.tryResolve(true, false)

	room.mu.Lock()
	defer room.mu.Unlock()
	if calls.Load() != 1 {
		t.Fatalf("resolver called %d times, want 1", calls.Load())
	}
	if room.phase != "voting" || room.current.Left.ItemID != "n-left" || room.battleNumber != 2 {
		t.Fatalf("phase=%s current=%s battle=%d; want voting on the next pair as battle 2",
			room.phase, room.current.Left.ItemID, room.battleNumber)
	}
	if len(room.voteTallies) != 0 {
		t.Fatal("votes for the resolved battle must not carry over")
	}
}

// Without a next battle the room used to reopen voting on the pair it had just
// committed, so another vote could resolve that same battle again.
func TestResolveWithoutNextBattleDoesNotReopenTheOldOne(t *testing.T) {
	room := newVotingRoom()
	var calls atomic.Int32
	room.resolver = stubResolver(&calls, nil)
	room.voteTallies["member-1"] = "left"

	room.tryResolve(true, false)
	room.handleVote(&Client{memberID: "member-1"}, []byte(`{"choice":"right"}`))

	room.mu.Lock()
	phase := room.phase
	room.mu.Unlock()
	if phase == "voting" {
		t.Fatal("the committed battle must not be open for voting again")
	}
	if calls.Load() != 1 {
		t.Fatalf("battle resolved %d times, want exactly once", calls.Load())
	}
}

// Rounds used to wait for every member who had ever joined, so after one left
// each later round sat out the whole timer.
func TestLeaverNoLongerHoldsUpTheRound(t *testing.T) {
	room := newVotingRoom()
	room.members["member-2"] = types.SessionMember{ID: "member-2", SessionID: room.session.ID}
	var calls atomic.Int32
	next := pair("n-left", "n-right")
	room.resolver = stubResolver(&calls, &next)
	defer room.close()

	stay := attach(t, room, "member-1")
	defer stay.Close()
	leave := attach(t, room, "member-2")

	room.mu.Lock()
	room.armDeadlineLocked(time.Minute) // far away: only the leave can resolve it
	room.mu.Unlock()

	room.handleVote(&Client{memberID: "member-1"}, []byte(`{"choice":"left"}`))
	if calls.Load() != 0 {
		t.Fatal("one vote of two connected must not resolve the round")
	}

	_ = leave.Close()
	waitFor(t, "the round to resolve once the leaver went", func() bool { return calls.Load() == 1 })

	room.mu.Lock()
	defer room.mu.Unlock()
	if room.battleNumber != 2 {
		t.Fatalf("battleNumber = %d, want 2", room.battleNumber)
	}
}
