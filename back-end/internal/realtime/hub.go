package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math/rand"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/db"
	"leftOrRight/internal/types"
)

type BattleResolver func(context.Context, types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error)

// ErrMemberNotInSession is returned when a client presents a member ID that
// belongs to a different session than the one it is trying to join.
var ErrMemberNotInSession = errors.New("member does not belong to this session")

const (
	// writeWait bounds a single frame write so a stalled peer cannot pin writePump forever.
	writeWait = 10 * time.Second
	// pongWait is how long we tolerate silence before treating the socket as dead.
	// Clients that never send anything are kept alive by our pings.
	pongWait = 60 * time.Second
	// pingPeriod must be comfortably below pongWait.
	pingPeriod = 25 * time.Second
	// resolveTimeout bounds the whole resolver chain (6+ queries) so a hung DB
	// cannot wedge a room's goroutine forever.
	resolveTimeout = 20 * time.Second
	// idleRoomTTL is how long a room with no connected clients is retained before
	// the janitor evicts it. Long enough to survive a client reconnect, short
	// enough that abandoned rooms do not accumulate for the process lifetime.
	idleRoomTTL = 15 * time.Minute
	// janitorPeriod is the room sweep interval.
	janitorPeriod = 2 * time.Minute
)

type Hub struct {
	store    *db.Store
	resolver BattleResolver
	mu       sync.Mutex
	rooms    map[string]*Room
	// stop ends the janitor; closed once by Close.
	stop      chan struct{}
	closeOnce sync.Once
}

func NewHub(store *db.Store, resolver BattleResolver) *Hub {
	h := &Hub{
		store:    store,
		resolver: resolver,
		rooms:    make(map[string]*Room),
		stop:     make(chan struct{}),
	}
	go h.janitor()
	return h
}

// janitor evicts rooms that have had no connected clients for idleRoomTTL.
// Without it every session ever created leaks a Room, its member/client maps and
// a live deadline timer for the lifetime of the process.
func (h *Hub) janitor() {
	ticker := time.NewTicker(janitorPeriod)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			h.sweep()
		case <-h.stop:
			return
		}
	}
}

// wsCloseServiceRestart is the standard close code for "the server is
// restarting; try again". The app reconnects on anything but its own
// room-gone code, so players land on the new instance.
const wsCloseServiceRestart = 1012

// Close shuts every room down for a server restart: round timers stop, each
// player is told the server is restarting, and the janitor exits.
//
// http.Server.Shutdown does not touch hijacked connections, and websockets
// are hijacked, so without this the rooms kept running their deadlines (and
// resolving rounds against a database pool being closed) until the process
// exited, and players saw a dropped connection with no reason.
func (h *Hub) Close() {
	h.closeOnce.Do(func() {
		close(h.stop)
		h.mu.Lock()
		rooms := make([]*Room, 0, len(h.rooms))
		for id, room := range h.rooms {
			rooms = append(rooms, room)
			delete(h.rooms, id)
		}
		h.mu.Unlock()
		for _, room := range rooms {
			room.closeWith(wsCloseServiceRestart, "server restarting")
		}
	})
}

func (h *Hub) sweep() {
	h.mu.Lock()
	stale := make([]*Room, 0)
	for id, room := range h.rooms {
		if room.idleSince(idleRoomTTL) {
			stale = append(stale, room)
			delete(h.rooms, id)
		}
	}
	h.mu.Unlock()

	for _, room := range stale {
		room.close()
		log.Printf("realtime: evicted idle room %s", room.session.ID)
	}
}

func (h *Hub) InitSession(ctx context.Context, ses types.Session, initial types.BattleCandidates, autoStart bool) (*Room, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if room, ok := h.rooms[ses.ID]; ok {
		room.UpdateTimer(ses.TimerSeconds)
		room.UpdateMaxBattles(ses.MaxBattles)
		room.UpdateInitial(initial, autoStart)
		return room, nil
	}
	members, _ := h.store.ListMembers(ctx, ses.ID)
	room := NewRoom(h.store, h.resolver, ses, members, initial, ses.TimerSeconds, autoStart)
	h.rooms[ses.ID] = room
	return room, nil
}

func (h *Hub) AttachClient(ctx context.Context, sessionID, memberID string, conn *websocket.Conn) error {
	h.mu.Lock()
	room, ok := h.rooms[sessionID]
	h.mu.Unlock()
	if !ok {
		ses, err := h.store.GetSession(ctx, sessionID)
		if err != nil {
			return err
		}
		initial := types.BattleCandidates{}
		room, _ = h.InitSession(ctx, ses, initial, true)
	}
	return room.AddClient(ctx, memberID, conn)
}

func (h *Hub) NotifyMemberJoined(sessionID string, member types.SessionMember) {
	h.mu.Lock()
	room, ok := h.rooms[sessionID]
	h.mu.Unlock()
	if ok {
		room.AddMemberSnapshot(member)
	}
}

type Room struct {
	store    *db.Store
	resolver BattleResolver
	session  types.Session

	mu            sync.Mutex
	members       map[string]types.SessionMember
	clients       map[string]*Client
	current       types.BattleCandidates
	phase         string
	deadline      time.Time
	roundStarted  time.Time
	battleNumber  int
	timerSeconds  int
	voteTallies   map[string]string
	deadlineTimer *time.Timer
	stickyWinner  *struct {
		ID   string
		Side string
	}
	maxBattles     int
	lastWinner     *types.ChoiceItem
	lastWinnerSide string
	// paused is set when a round's deadline passes with nobody connected. The
	// round is left open rather than force-resolved, because a forced resolve
	// with no voters picks a random winner and commits it to the session.
	paused bool
	// lastActive is bumped whenever a client attaches, detaches or sends a
	// message; the hub janitor uses it to evict abandoned rooms.
	lastActive time.Time
}

// idleSince reports whether the room has no connected clients and has seen no
// activity for at least ttl.
func (r *Room) idleSince(ttl time.Duration) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.clients) == 0 && time.Since(r.lastActive) >= ttl
}

func (r *Room) touch() {
	r.mu.Lock()
	r.lastActive = time.Now()
	r.mu.Unlock()
}

// close releases the room's timer and drops any remaining clients. Only called
// by the hub once the room is no longer reachable from h.rooms.
func (r *Room) close() { r.closeWith(0, "") }

// closeWith closes the room; a non-zero code is first sent to every client as
// a websocket close frame.
func (r *Room) closeWith(code int, reason string) {
	r.mu.Lock()
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
		r.deadlineTimer = nil
	}
	clients := make([]*Client, 0, len(r.clients))
	for _, c := range r.clients {
		clients = append(clients, c)
	}
	r.clients = make(map[string]*Client)
	r.mu.Unlock()

	for _, c := range clients {
		if code != 0 {
			// WriteControl is safe alongside writePump's writes.
			_ = c.conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(code, reason), time.Now().Add(time.Second))
		}
		c.cleanup()
	}
}

func NewRoom(store *db.Store, resolver BattleResolver, ses types.Session, members []types.SessionMember, initial types.BattleCandidates, timerSeconds int, autoStart bool) *Room {
	memberMap := make(map[string]types.SessionMember)
	for _, m := range members {
		memberMap[m.ID] = m
	}
	if timerSeconds < 3 {
		timerSeconds = 3
	} else if timerSeconds > 120 {
		timerSeconds = 120
	}
	room := &Room{
		store:        store,
		resolver:     resolver,
		session:      ses,
		members:      memberMap,
		clients:      make(map[string]*Client),
		phase:        "idle",
		roundStarted: time.Now(),
		timerSeconds: timerSeconds,
		voteTallies:  make(map[string]string),
		maxBattles:   ses.MaxBattles,
		lastActive:   time.Now(),
	}
	if initial.Left.ItemID != "" && initial.Right.ItemID != "" {
		if autoStart {
			room.startBattle(initial)
		} else {
			room.current = initial
			room.phase = "idle"
		}
	} else {
		room.current = initial
	}
	return room
}

func (r *Room) UpdateInitial(initial types.BattleCandidates, autoStart bool) {
	if initial.Left.ItemID == "" || initial.Right.ItemID == "" {
		return
	}
	if autoStart {
		r.startBattle(initial)
		return
	}
	r.mu.Lock()
	r.current = initial
	r.phase = "idle"
	r.voteTallies = make(map[string]string)
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
		r.deadlineTimer = nil
	}
	r.deadline = time.Time{}
	r.mu.Unlock()
	r.broadcastRoomState()
}

func (r *Room) UpdateTimer(seconds int) {
	if seconds < 3 {
		seconds = 3
	} else if seconds > 120 {
		seconds = 120
	}
	r.mu.Lock()
	r.timerSeconds = seconds
	r.session.TimerSeconds = seconds
	r.mu.Unlock()
}

func (r *Room) UpdateMaxBattles(limit int) {
	if limit < 0 {
		limit = 0
	}
	r.mu.Lock()
	r.maxBattles = limit
	r.session.MaxBattles = limit
	r.mu.Unlock()
}

func (r *Room) AddClient(ctx context.Context, memberID string, conn *websocket.Conn) error {
	r.mu.Lock()
	member, ok := r.members[memberID]
	if !ok {
		m, err := r.store.GetMember(ctx, memberID)
		if err != nil {
			r.mu.Unlock()
			return err
		}
		// The member ID is supplied by the client, so it must be checked against
		// this room. Without this a member of session A can attach to and vote in
		// session B just by knowing both UUIDs.
		if m.SessionID != r.session.ID {
			r.mu.Unlock()
			return ErrMemberNotInSession
		}
		member = m
		r.members[memberID] = m
	}
	// Replace any existing connection for this member so a reconnect does not
	// orphan the previous client (whose writePump would otherwise linger).
	if prev, exists := r.clients[memberID]; exists {
		delete(r.clients, memberID)
		defer prev.cleanup()
	}
	client := NewClient(conn, memberID, r)
	r.clients[memberID] = client
	r.lastActive = time.Now()
	r.resumeLocked()
	currentBattle := r.current
	shouldStart := r.phase == "idle" && r.current.Left.ItemID != "" && r.current.Right.ItemID != "" && len(r.members) >= 2
	r.mu.Unlock()

	go client.Listen()

	if shouldStart {
		r.startBattle(currentBattle)
		return nil
	}

	r.broadcastRoomState()
	r.broadcastEvent("room.member_joined", map[string]any{"member": member})
	return nil
}

func (r *Room) CurrentState() (types.BattleCandidates, string, int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	timeLeft := int(time.Until(r.deadline).Seconds())
	if timeLeft < 0 {
		timeLeft = 0
	}
	return r.current, r.phase, timeLeft
}

func (r *Room) AddMemberSnapshot(member types.SessionMember) {
	r.mu.Lock()
	r.members[member.ID] = member
	r.mu.Unlock()

	r.broadcastRoomState()
	r.broadcastEvent("room.member_joined", map[string]any{"member": member})
}

func (r *Room) startBattle(battle types.BattleCandidates) {
	r.mu.Lock()
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
		r.deadlineTimer = nil
	}
	if r.maxBattles > 0 && r.battleNumber >= r.maxBattles {
		r.phase = "completed"
		r.current = types.BattleCandidates{}
		r.mu.Unlock()
		r.broadcastRoomState()
		return
	}
	if r.stickyWinner != nil {
		if r.stickyWinner.Side == "right" && battle.Left.ItemID == r.stickyWinner.ID {
			battle = types.BattleCandidates{Left: battle.Right, Right: battle.Left}
		} else if r.stickyWinner.Side == "left" && battle.Right.ItemID == r.stickyWinner.ID {
			battle = types.BattleCandidates{Left: battle.Right, Right: battle.Left}
		}
	}
	r.current = battle
	r.phase = "voting"
	if r.timerSeconds <= 0 {
		r.timerSeconds = 30
	}
	duration := time.Duration(r.timerSeconds) * time.Second
	r.voteTallies = make(map[string]string)
	r.battleNumber++
	r.paused = false
	r.armDeadlineLocked(duration)
	deadline := r.deadline
	battleNumber := r.battleNumber
	current := r.current
	prevWinner := r.lastWinner
	prevSide := r.lastWinnerSide
	maxBattles := r.maxBattles
	r.mu.Unlock()

	r.broadcastRoomState()
	r.broadcastEvent("battle.started", map[string]any{
		"left":               current.Left,
		"right":              current.Right,
		"deadline":           deadline,
		"battleNumber":       battleNumber,
		"maxBattles":         maxBattles,
		"previousWinner":     prevWinner,
		"previousWinnerSide": prevSide,
	})
	r.mu.Lock()
	r.stickyWinner = nil
	r.lastWinner = nil
	r.lastWinnerSide = ""
	r.mu.Unlock()
}

func (r *Room) broadcastRoomState() {
	r.mu.Lock()
	members := make([]types.SessionMember, 0, len(r.members))
	for _, m := range r.members {
		members = append(members, m)
	}
	timeLeft := int(time.Until(r.deadline).Seconds())
	if timeLeft < 0 {
		timeLeft = 0
	}
	payload := map[string]any{
		"members":      members,
		"phase":        r.phase,
		"left":         r.current.Left,
		"right":        r.current.Right,
		"timeLeft":     timeLeft,
		"battle":       r.battleNumber,
		"deadline":     r.deadline,
		"timerSeconds": r.timerSeconds,
		"maxBattles":   r.maxBattles,
	}
	r.broadcastLocked("room.state", payload)
	r.mu.Unlock()
}

func (r *Room) broadcastEvent(kind string, payload any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.broadcastLocked(kind, payload)
}

func (r *Room) broadcastLocked(kind string, payload any) {
	msg := map[string]any{"type": kind, "payload": payload}
	data, _ := json.Marshal(msg)
	for _, client := range r.clients {
		client.Enqueue(data)
	}
}

type Client struct {
	conn     *websocket.Conn
	memberID string
	room     *Room
	send     chan []byte
	// done is closed exactly once by cleanup. writePump exits on it, so the
	// goroutine is never leaked, and Enqueue uses it to avoid queueing onto a
	// client that is already gone. Note that send is deliberately never closed:
	// broadcastLocked can call Enqueue concurrently with cleanup, and closing
	// send would turn that into a send-on-closed-channel panic.
	done      chan struct{}
	closeOnce sync.Once
}

func NewClient(conn *websocket.Conn, memberID string, room *Room) *Client {
	c := &Client{
		conn:     conn,
		memberID: memberID,
		room:     room,
		send:     make(chan []byte, 8),
		done:     make(chan struct{}),
	}
	go c.writePump()
	return c
}

func (c *Client) Listen() {
	defer c.cleanup()
	c.conn.SetReadLimit(1024)
	// Without a read deadline a half-open connection is never reaped, which keeps
	// its room alive and its writePump goroutine parked forever.
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})
	for {
		_, message, err := c.conn.ReadMessage()
		if err != nil {
			// net.ErrClosed is our own side closing the socket: a room shut
			// down, or a newer connection for the same member replacing it.
			if !websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) && !errors.Is(err, net.ErrClosed) {
				log.Printf("realtime: read error for member %s: %v", c.memberID, err)
			}
			return
		}
		_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
		c.room.touch()
		c.room.handleClientMessage(c, message)
	}
}

func (c *Client) Enqueue(data []byte) {
	select {
	case <-c.done:
		return
	default:
	}
	select {
	case c.send <- data:
	default:
		// Buffer full: the peer is not draining. Drop it rather than block
		// broadcastLocked, which runs while holding the room lock.
		go c.cleanup()
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer ticker.Stop()
	for {
		select {
		case msg := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				go c.cleanup()
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				go c.cleanup()
				return
			}
		case <-c.done:
			return
		}
	}
}

func (c *Client) cleanup() {
	c.closeOnce.Do(func() {
		close(c.done)
		_ = c.conn.Close()
		c.room.removeClient(c.memberID, c)
	})
}

// removeClient drops the given client only if it is still the one registered for
// that member. The identity check matters because a reconnect installs a new
// Client under the same member ID, and the old client's cleanup must not evict it.
func (r *Room) removeClient(memberID string, c *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if existing, ok := r.clients[memberID]; ok && (c == nil || existing == c) {
		delete(r.clients, memberID)
		r.lastActive = time.Now()
		r.broadcastLocked("room.member_left", map[string]any{"memberId": memberID})
		// If everyone still here has voted, the leaver was the one being
		// waited on; resolve now rather than at the deadline. tryResolve
		// rechecks under the lock, so a stale decision here is harmless.
		if r.phase == "voting" && len(r.clients) > 0 && len(r.voteTallies) >= len(r.clients) {
			go r.tryResolve(false, false)
		}
	}
}

// voterCountLocked is how many votes complete a round: the members connected
// right now. It was len(r.members), which only ever grows, so once anyone left
// every later round sat out the full timer waiting for a vote that could not
// come.
func (r *Room) voterCountLocked() int {
	return len(r.clients)
}

func (r *Room) handleClientMessage(c *Client, message []byte) {
	var env struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(message, &env); err != nil {
		return
	}

	switch env.Type {
	case "member.rename":
		r.handleRename(c, env.Data)
	case "vote.cast":
		r.handleVote(c, env.Data)
	case "host.next":
		r.handleHostNext(c)
	}
}

func (r *Room) handleRename(c *Client, data json.RawMessage) {
	var payload struct {
		DisplayName string `json:"displayName"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return
	}
	if strings.TrimSpace(payload.DisplayName) == "" {
		return
	}
	r.mu.Lock()
	member, ok := r.members[c.memberID]
	if !ok {
		r.mu.Unlock()
		return
	}
	member.DisplayName = strings.TrimSpace(payload.DisplayName)
	r.members[c.memberID] = member
	r.mu.Unlock()
	r.broadcastRoomState()
}

func (r *Room) tryResolve(force bool, autoTimeout bool) {
	// The resolver chain runs 6+ queries; bound it so a hung database cannot park
	// this goroutine (and wedge the room in "resolving") indefinitely.
	ctx, cancel := context.WithTimeout(context.Background(), resolveTimeout)
	defer cancel()
	r.mu.Lock()
	if r.phase == "completed" || r.phase == "resolving" {
		r.mu.Unlock()
		return
	}
	memberCount := r.voterCountLocked()
	votes := make(map[string]string, len(r.voteTallies))
	leftVotes := 0
	rightVotes := 0
	for memberID, choice := range r.voteTallies {
		votes[memberID] = choice
		if choice == "left" {
			leftVotes++
		} else if choice == "right" {
			rightVotes++
		}
	}
	if memberCount == 0 {
		memberCount = len(votes)
	}
	if !force && (memberCount == 0 || len(votes) < memberCount) {
		r.mu.Unlock()
		return
	}
	current := r.current
	session := r.session
	battleNumber := r.battleNumber
	roundStarted := r.roundStarted
	maxBattles := r.maxBattles
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
		r.deadlineTimer = nil
	}
	r.phase = "resolving"
	r.mu.Unlock()

	for memberID, choice := range votes {
		if r.store == nil {
			break // store-less rooms exist only in tests
		}
		_ = r.store.RecordMemberVote(ctx, types.MemberVote{
			SessionID:    session.ID,
			MemberID:     memberID,
			BattleNumber: battleNumber,
			Choice:       choice,
		})
	}

	winnerChoice := "left"
	if rightVotes > leftVotes {
		winnerChoice = "right"
	} else if rightVotes == leftVotes {
		if rand.Intn(2) == 0 {
			winnerChoice = "left"
		} else {
			winnerChoice = "right"
		}
	}

	winnerID := current.Left.ItemID
	if winnerChoice == "right" {
		winnerID = current.Right.ItemID
	}

	forceDone := maxBattles > 0 && battleNumber >= maxBattles
	input := types.BattleFinishInput{
		SessionID:   session.ID,
		Domain:      session.Domain,
		LeftID:      current.Left.ItemID,
		RightID:     current.Right.ItemID,
		WinnerID:    winnerID,
		TimeMs:      int(time.Since(roundStarted).Milliseconds()),
		AutoTimeout: autoTimeout,
		ForceDone:   forceDone,
	}

	resp, winner, _, err := r.resolver(ctx, input)
	if err != nil || resp == nil {
		if err == nil {
			err = errors.New("resolver returned no response")
		}
		log.Printf("realtime: resolve error in session %s battle %d: %v", session.ID, battleNumber, err)
		// Recover instead of leaving the room stuck in "resolving" forever:
		// handleVote only accepts votes while phase == "voting" and tryResolve
		// early-returns on "resolving", so without this one transient DB error
		// kills the game with no way back and no client notification.
		r.recoverFromFailedResolve()
		return
	}
	if resp.Winner == nil && winner != nil {
		resp.Winner = winner
	}

	if forceDone {
		resp.Done = true
	}

	if resp.Winner != nil {
		r.mu.Lock()
		r.stickyWinner = &struct {
			ID   string
			Side string
		}{ID: resp.Winner.ItemID, Side: winnerChoice}
		winnerCopy := *resp.Winner
		r.lastWinner = &winnerCopy
		r.lastWinnerSide = winnerChoice
		r.mu.Unlock()
	}

	payload := map[string]any{
		"leftVotes":    leftVotes,
		"rightVotes":   rightVotes,
		"total":        leftVotes + rightVotes,
		"winnerChoice": winnerChoice,
		"autoTimeout":  autoTimeout,
		"result":       resp,
		"maxBattles":   maxBattles,
	}

	// The phase stays "resolving" until startBattle installs the next pair and
	// reopens voting under the same lock. It used to flip back to "voting" here,
	// before the next battle existed, so a vote landing in the gap was counted
	// against the battle just committed and could resolve it a second time:
	// a duplicate battle_vote and a double preference update.
	r.mu.Lock()
	r.voteTallies = make(map[string]string)
	switch {
	case resp.Done:
		r.phase = "completed"
	case resp.NextBattle == nil:
		r.phase = "idle"
	}
	r.mu.Unlock()

	r.broadcastEvent("battle.resolved", payload)

	if resp.Done || resp.NextBattle == nil {
		r.broadcastRoomState()
		return
	}

	r.startBattle(*resp.NextBattle)
}

// recoverFromFailedResolve puts a room back into a votable state after the
// resolver failed, rearming the round deadline and telling clients why.
func (r *Room) recoverFromFailedResolve() {
	r.mu.Lock()
	if r.phase != "resolving" {
		r.mu.Unlock()
		return
	}
	if r.current.Left.ItemID == "" || r.current.Right.ItemID == "" {
		// Nothing votable to return to.
		r.phase = "idle"
		r.mu.Unlock()
		r.broadcastRoomState()
		return
	}
	r.phase = "voting"
	r.voteTallies = make(map[string]string)
	if r.timerSeconds <= 0 {
		r.timerSeconds = 30
	}
	r.paused = false
	r.armDeadlineLocked(time.Duration(r.timerSeconds) * time.Second)
	deadline := r.deadline
	r.mu.Unlock()

	r.broadcastEvent("battle.resolve_failed", map[string]any{
		"message":  "Could not score that round. Please vote again.",
		"deadline": deadline,
	})
	r.broadcastRoomState()
}

// hostMemberID is the earliest-joined member. The backend has no explicit host
// column, and the client derives host-ness from a URL param, so this is the one
// ordering both sides can agree on without a schema change.
func (r *Room) hostMemberIDLocked() string {
	hostID := ""
	var earliest time.Time
	for id, m := range r.members {
		if hostID == "" || m.JoinedAt.Before(earliest) {
			hostID = id
			earliest = m.JoinedAt
		}
	}
	return hostID
}

func (r *Room) handleVote(c *Client, data json.RawMessage) {
	var payload struct {
		Choice string `json:"choice"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return
	}
	if payload.Choice != "left" && payload.Choice != "right" {
		return
	}

	r.mu.Lock()
	if r.phase != "voting" {
		r.mu.Unlock()
		return
	}
	if _, ok := r.voteTallies[c.memberID]; ok {
		r.mu.Unlock()
		return
	}
	r.voteTallies[c.memberID] = payload.Choice
	leftVotes := 0
	rightVotes := 0
	for _, choice := range r.voteTallies {
		if choice == "left" {
			leftVotes++
		} else if choice == "right" {
			rightVotes++
		}
	}
	total := len(r.voteTallies)
	memberCount := r.voterCountLocked()
	if memberCount == 0 {
		memberCount = total
	}
	shouldForce := memberCount > 0 && (leftVotes*2 > memberCount || rightVotes*2 > memberCount)
	r.mu.Unlock()

	r.broadcastEvent("battle.tally", map[string]any{
		"leftVotes":  leftVotes,
		"rightVotes": rightVotes,
		"total":      total,
	})

	if shouldForce {
		r.tryResolve(true, false)
	} else {
		r.tryResolve(false, false)
	}
}

// armDeadlineLocked starts the round clock from now. The deadline is bound into
// the callback so a timer that fires after the round has moved on, or after the
// room was resumed with a fresh deadline, recognises itself as stale.
func (r *Room) armDeadlineLocked(duration time.Duration) {
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
	}
	r.roundStarted = time.Now()
	r.deadline = r.roundStarted.Add(duration)
	battleNumber, deadline := r.battleNumber, r.deadline
	r.deadlineTimer = time.AfterFunc(duration, func() {
		r.handleDeadline(battleNumber, deadline)
	})
}

// resumeLocked restarts the clock on a round that was paused for lack of
// connected clients. The battle number and any votes already cast are kept, so
// the round carries on rather than being counted twice.
func (r *Room) resumeLocked() {
	if !r.paused || r.phase != "voting" {
		return
	}
	r.paused = false
	r.armDeadlineLocked(time.Duration(r.timerSeconds) * time.Second)
}

func (r *Room) handleDeadline(expectedBattleNumber int, expectedDeadline time.Time) {
	r.mu.Lock()
	if r.phase != "voting" || r.battleNumber != expectedBattleNumber || !r.deadline.Equal(expectedDeadline) {
		r.mu.Unlock()
		return
	}
	if len(r.clients) == 0 {
		r.paused = true
		r.deadlineTimer = nil
		r.mu.Unlock()
		return
	}
	r.mu.Unlock()
	r.tryResolve(true, true)
}

func (r *Room) handleHostNext(c *Client) {
	r.mu.Lock()
	// Gate on the host: this clears everyone's votes, so any connected client
	// being able to call it is a griefing vector.
	if host := r.hostMemberIDLocked(); host != "" && host != c.memberID {
		r.mu.Unlock()
		return
	}
	r.voteTallies = make(map[string]string)
	r.mu.Unlock()
}

func (h *Hub) SessionRoom(sessionID string) (*Room, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room, ok := h.rooms[sessionID]
	return room, ok
}

func (h *Hub) RemoveClient(sessionID, memberID string) {
	h.mu.Lock()
	room, ok := h.rooms[sessionID]
	h.mu.Unlock()
	if ok {
		room.removeClient(memberID, nil)
	}
}

func (h *Hub) BroadcastDeadline(sessionID string, deadline time.Time) {
	if room, ok := h.SessionRoom(sessionID); ok {
		room.broadcastEvent("room.deadline", map[string]any{"deadline": deadline})
	}
}
