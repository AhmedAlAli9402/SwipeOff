package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/types"
)

// nextEvent reads frames from peer until one of type kind arrives.
func nextEvent(t *testing.T, peer *websocket.Conn, kind string) map[string]any {
	t.Helper()
	return nextEventWhere(t, peer, kind, func(map[string]any) bool { return true })
}

// nextEventWhere reads frames from peer until one of type kind whose payload
// satisfies match arrives.
func nextEventWhere(t *testing.T, peer *websocket.Conn, kind string, match func(map[string]any) bool) map[string]any {
	t.Helper()
	_ = peer.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		_, raw, err := peer.ReadMessage()
		if err != nil {
			t.Fatalf("waiting for %s: %v", kind, err)
		}
		var msg struct {
			Type    string         `json:"type"`
			Payload map[string]any `json:"payload"`
		}
		if err := json.Unmarshal(raw, &msg); err != nil {
			t.Fatalf("bad frame %q: %v", raw, err)
		}
		if msg.Type == kind && match(msg.Payload) {
			return msg.Payload
		}
	}
}

func roomPhase(room *Room) string {
	room.mu.Lock()
	defer room.mu.Unlock()
	return room.phase
}

// A resolver failure (a database error, a timeout) must not wedge the room in
// "resolving": voting reopens on the same pair, with a fresh clock, and the
// players are told to vote again.
func TestResolverErrorReopensVoting(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	room.resolver = func(context.Context, types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
		return nil, nil, nil, errors.New("database unavailable")
	}
	peer := attach(t, room, "member-1")
	defer peer.Close()

	room.handleVote(&Client{memberID: "member-1"}, []byte(`{"choice":"left"}`))

	payload := nextEvent(t, peer, "battle.resolve_failed")
	if payload["message"] == "" || payload["deadline"] == nil {
		t.Fatalf("resolve_failed payload = %v; want a message and the new deadline", payload)
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.phase != "voting" || room.current.Left.ItemID != "left" || room.battleNumber != 1 {
		t.Fatalf("phase=%s pair=%s battle=%d; want voting again on battle 1",
			room.phase, room.current.Left.ItemID, room.battleNumber)
	}
	if len(room.voteTallies) != 0 {
		t.Fatal("the failed round's votes must be cleared so everyone can vote again")
	}
	if !room.deadline.After(time.Now()) {
		t.Fatal("the round clock must be rearmed")
	}
}

// The last battle of a limited session completes the room even when the
// resolver offers another pair.
func TestRoomCompletesAtMaxBattles(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	room.maxBattles = 1
	var calls atomic.Int32
	var forceDone atomic.Bool
	next := pair("n-left", "n-right")
	room.resolver = func(ctx context.Context, in types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
		forceDone.Store(in.ForceDone)
		return stubResolver(&calls, &next)(ctx, in)
	}
	room.voteTallies["member-1"] = "right"

	room.tryResolve(true, false)

	if !forceDone.Load() {
		t.Fatal("the resolver must be told this is the last battle")
	}
	room.mu.Lock()
	phase, battle, current := room.phase, room.battleNumber, room.current
	room.mu.Unlock()
	if phase != "completed" || battle != 1 || current.Left.ItemID == "n-left" {
		t.Fatalf("phase=%s battle=%d pair=%s; want completed after battle 1", phase, battle, current.Left.ItemID)
	}

	room.handleVote(&Client{memberID: "member-1"}, []byte(`{"choice":"left"}`))
	if calls.Load() != 1 {
		t.Fatalf("resolver called %d times; a completed room must not take votes", calls.Load())
	}
}

func TestResolverDoneCompletesRoom(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	room.resolver = func(_ context.Context, in types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error) {
		winner := &types.ChoiceItem{ItemID: in.WinnerID}
		return &types.BattleResponse{Winner: winner, Done: true}, winner, nil, nil
	}
	peer := attach(t, room, "member-1")
	defer peer.Close()

	room.handleVote(&Client{memberID: "member-1"}, []byte(`{"choice":"right"}`))

	resolved := nextEvent(t, peer, "battle.resolved")
	if resolved["winnerChoice"] != "right" {
		t.Fatalf("winnerChoice = %v, want right", resolved["winnerChoice"])
	}
	state := nextEvent(t, peer, "room.state")
	if state["phase"] != "completed" {
		t.Fatalf("room.state phase = %v, want completed", state["phase"])
	}
}

// Malformed votes, votes for neither side, repeat votes and votes outside a
// round are all dropped without touching the tally.
func TestInvalidVotesAreIgnored(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	room.members["member-2"] = types.SessionMember{ID: "member-2", SessionID: room.session.ID}
	var calls atomic.Int32
	room.resolver = stubResolver(&calls, nil)
	voter := &Client{memberID: "member-1"}
	// Two connected players, so one vote is not a majority and the round
	// stays open for the checks below.
	for _, id := range []string{"member-1", "member-2"} {
		peer := attach(t, room, id)
		defer peer.Close()
	}

	for _, bad := range []string{`not json`, `{"choice":"middle"}`, `{}`} {
		room.handleVote(voter, []byte(bad))
	}
	room.mu.Lock()
	if len(room.voteTallies) != 0 {
		room.mu.Unlock()
		t.Fatalf("tally = %v after invalid votes, want empty", room.voteTallies)
	}
	room.mu.Unlock()

	room.handleVote(voter, []byte(`{"choice":"left"}`))
	room.handleVote(voter, []byte(`{"choice":"right"}`))
	room.mu.Lock()
	got := room.voteTallies["member-1"]
	room.mu.Unlock()
	if got != "left" {
		t.Fatalf("member-1 vote = %q; a second vote must not replace the first", got)
	}

	room.mu.Lock()
	room.phase = "idle"
	room.voteTallies = map[string]string{}
	room.mu.Unlock()
	room.handleVote(voter, []byte(`{"choice":"left"}`))
	room.mu.Lock()
	defer room.mu.Unlock()
	if len(room.voteTallies) != 0 {
		t.Fatal("a vote between rounds must be dropped")
	}
}

// host.next clears everyone's votes, so only the host (the earliest member to
// join) may send it.
func TestOnlyTheHostCanClearVotes(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	now := time.Now()
	room.members["member-1"] = types.SessionMember{ID: "member-1", SessionID: room.session.ID, JoinedAt: now.Add(-time.Minute)}
	room.members["member-2"] = types.SessionMember{ID: "member-2", SessionID: room.session.ID, JoinedAt: now}
	room.voteTallies["member-1"] = "left"
	room.voteTallies["member-2"] = "right"

	room.handleClientMessage(&Client{memberID: "member-2"}, []byte(`{"type":"host.next"}`))
	room.mu.Lock()
	kept := len(room.voteTallies)
	room.mu.Unlock()
	if kept != 2 {
		t.Fatalf("a guest's host.next left %d votes, want both kept", kept)
	}

	room.handleClientMessage(&Client{memberID: "member-1"}, []byte(`{"type":"host.next"}`))
	room.mu.Lock()
	defer room.mu.Unlock()
	if len(room.voteTallies) != 0 {
		t.Fatalf("the host's host.next left %d votes, want none", len(room.voteTallies))
	}
}

func TestRenameTrimsAndIgnoresBlankNames(t *testing.T) {
	room := newVotingRoom()
	defer room.close()
	room.members["member-1"] = types.SessionMember{ID: "member-1", SessionID: room.session.ID, DisplayName: "Host"}
	peer := attach(t, room, "member-1")
	defer peer.Close()
	me := &Client{memberID: "member-1"}

	room.handleClientMessage(me, []byte(`{"type":"member.rename","data":{"displayName":"  Ahmed  "}}`))
	// Connecting sent a room.state with the old name first.
	nextEventWhere(t, peer, "room.state", func(state map[string]any) bool {
		members, _ := state["members"].([]any)
		return len(members) == 1 && members[0].(map[string]any)["displayName"] == "Ahmed"
	})

	room.handleClientMessage(me, []byte(`{"type":"member.rename","data":{"displayName":"   "}}`))
	room.handleClientMessage(&Client{memberID: "stranger"}, []byte(`{"type":"member.rename","data":{"displayName":"Mallory"}}`))
	room.handleClientMessage(me, []byte(`{"type":"unknown.kind"}`))
	room.mu.Lock()
	defer room.mu.Unlock()
	if name := room.members["member-1"].DisplayName; name != "Ahmed" {
		t.Fatalf("display name = %q; a blank rename must be ignored", name)
	}
	if _, ok := room.members["stranger"]; ok {
		t.Fatal("a rename from a non-member must not add a member")
	}
}

// The janitor evicts rooms nobody has been connected to for idleRoomTTL, and
// only those.
func TestSweepEvictsOnlyIdleRooms(t *testing.T) {
	idle := newTestRoom()
	idle.lastActive = time.Now().Add(-2 * idleRoomTTL)
	idle.mu.Lock()
	idle.armDeadlineLocked(time.Hour)
	idle.mu.Unlock()

	recent := newTestRoom()

	connected := newVotingRoom()
	connected.lastActive = time.Now().Add(-2 * idleRoomTTL)
	peer := attach(t, connected, "member-1")
	defer peer.Close()
	defer connected.close()

	h := &Hub{rooms: map[string]*Room{"idle": idle, "recent": recent, "connected": connected}}
	h.sweep()

	if _, ok := h.SessionRoom("idle"); ok {
		t.Fatal("the idle room must be evicted")
	}
	for _, id := range []string{"recent", "connected"} {
		if _, ok := h.SessionRoom(id); !ok {
			t.Fatalf("room %q must be kept", id)
		}
	}
	idle.mu.Lock()
	defer idle.mu.Unlock()
	if idle.deadlineTimer != nil {
		t.Fatal("an evicted room's deadline timer must be stopped")
	}
}

// Shutting down tells every connected player the server is restarting (so the
// app reconnects to the next instance) and stops the rooms' round timers.
func TestHubCloseTellsPlayersAndStopsRooms(t *testing.T) {
	room := newVotingRoom()
	room.mu.Lock()
	room.armDeadlineLocked(time.Hour)
	room.mu.Unlock()
	peer := attach(t, room, "member-1")
	defer peer.Close()

	h := &Hub{rooms: map[string]*Room{"s": room}, stop: make(chan struct{})}
	h.Close()
	h.Close() // a second call is a no-op

	_ = peer.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		_, _, err := peer.ReadMessage()
		if err == nil {
			continue // room.state and the like, sent before the close
		}
		if !websocket.IsCloseError(err, wsCloseServiceRestart) {
			t.Fatalf("read error %v; want close code %d", err, wsCloseServiceRestart)
		}
		break
	}
	if _, ok := h.SessionRoom("s"); ok {
		t.Fatal("the hub must drop its rooms")
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.deadlineTimer != nil || len(room.clients) != 0 {
		t.Fatal("the room's timer and clients must be gone")
	}
	select {
	case <-h.stop:
	default:
		t.Fatal("the janitor must be told to stop")
	}
}
