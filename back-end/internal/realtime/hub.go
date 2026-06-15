package realtime

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/db"
	"leftOrRight/internal/types"
)

type BattleResolver func(context.Context, types.BattleFinishInput) (*types.BattleResponse, *types.ChoiceItem, *types.ChoiceItem, error)

type Hub struct {
	store    *db.Store
	resolver BattleResolver
	mu       sync.Mutex
	rooms    map[string]*Room
}

func NewHub(store *db.Store, resolver BattleResolver) *Hub {
	return &Hub{
		store:    store,
		resolver: resolver,
		rooms:    make(map[string]*Room),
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
		member = m
		r.members[memberID] = m
	}
	client := NewClient(conn, memberID, r)
	r.clients[memberID] = client
	shouldStart := r.phase == "idle" && r.current.Left.ItemID != "" && r.current.Right.ItemID != "" && len(r.members) >= 2
	r.mu.Unlock()

	go client.Listen()

	if shouldStart {
		r.startBattle(r.current)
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
	r.roundStarted = time.Now()
	if r.timerSeconds <= 0 {
		r.timerSeconds = 30
	}
	duration := time.Duration(r.timerSeconds) * time.Second
	r.deadline = r.roundStarted.Add(duration)
	r.voteTallies = make(map[string]string)
	r.battleNumber++
	deadline := r.deadline
	battleNumber := r.battleNumber
	current := r.current
	r.deadlineTimer = time.AfterFunc(duration, func() {
		r.handleDeadline(battleNumber, deadline)
	})
	prevWinner := r.lastWinner
	prevSide := r.lastWinnerSide
	r.mu.Unlock()

	r.broadcastRoomState()
	r.broadcastEvent("battle.started", map[string]any{
		"left":               current.Left,
		"right":              current.Right,
		"deadline":           deadline,
		"battleNumber":       battleNumber,
		"maxBattles":         r.maxBattles,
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
}

func NewClient(conn *websocket.Conn, memberID string, room *Room) *Client {
	c := &Client{
		conn:     conn,
		memberID: memberID,
		room:     room,
		send:     make(chan []byte, 8),
	}
	go c.writePump()
	return c
}

func (c *Client) Listen() {
	defer c.cleanup()
	c.conn.SetReadLimit(1024)
	for {
		_, message, err := c.conn.ReadMessage()
		if err != nil {
			log.Printf("client read error: %v", err)
			return
		}
		c.room.handleClientMessage(c, message)
	}
}

func (c *Client) Enqueue(data []byte) {
	select {
	case c.send <- data:
	default:
		go c.cleanup()
	}
}

func (c *Client) writePump() {
	for msg := range c.send {
		_ = c.conn.WriteMessage(websocket.TextMessage, msg)
	}
}

func (c *Client) cleanup() {
	_ = c.conn.Close()
	c.room.removeClient(c.memberID)
}

func (r *Room) removeClient(memberID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.clients[memberID]; ok {
		delete(r.clients, memberID)
		r.broadcastLocked("room.member_left", map[string]any{"memberId": memberID})
	}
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
	ctx := context.Background()
	r.mu.Lock()
	if r.phase == "completed" || r.phase == "resolving" {
		r.mu.Unlock()
		return
	}
	memberCount := len(r.members)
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
	if r.deadlineTimer != nil {
		r.deadlineTimer.Stop()
		r.deadlineTimer = nil
	}
	r.phase = "resolving"
	r.mu.Unlock()

	for memberID, choice := range votes {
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

	forceDone := r.maxBattles > 0 && battleNumber >= r.maxBattles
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
	if err != nil {
		log.Printf("resolve error: %v", err)
		return
	}
	if resp.Winner == nil && winner != nil {
		resp.Winner = winner
	}

	if forceDone && resp != nil {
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
		"maxBattles":   r.maxBattles,
	}

	r.mu.Lock()
	r.voteTallies = make(map[string]string)
	if resp.Done {
		r.phase = "completed"
	} else {
		r.phase = "voting"
	}
	r.mu.Unlock()

	r.broadcastEvent("battle.resolved", payload)

	if resp.Done || resp.NextBattle == nil {
		r.broadcastRoomState()
		return
	}

	r.startBattle(*resp.NextBattle)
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
	memberCount := len(r.members)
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

func (r *Room) handleDeadline(expectedBattleNumber int, expectedDeadline time.Time) {
	r.mu.Lock()
	if r.phase != "voting" || r.battleNumber != expectedBattleNumber || !r.deadline.Equal(expectedDeadline) {
		r.mu.Unlock()
		return
	}
	r.mu.Unlock()
	r.tryResolve(true, true)
}

func (r *Room) handleHostNext(c *Client) {
	r.mu.Lock()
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
		room.removeClient(memberID)
	}
}

func (h *Hub) BroadcastDeadline(sessionID string, deadline time.Time) {
	if room, ok := h.SessionRoom(sessionID); ok {
		room.broadcastEvent("room.deadline", map[string]any{"deadline": deadline})
	}
}
