package db

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base32"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/types"
)

type Store struct{ Pool *pgxpool.Pool }

func New(ctx context.Context, url string) (*Store, error) {
	p, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	// pgxpool connects lazily, so without this the process starts happily
	// against a database that is unreachable and only fails on first request.
	if err := p.Ping(ctx); err != nil {
		p.Close()
		return nil, fmt.Errorf("connect to database: %w", err)
	}
	return &Store{Pool: p}, nil
}
func (s *Store) Close() { s.Pool.Close() }

func (s *Store) CreateSession(ctx context.Context, userID string, domain types.Domain, timerSeconds int, maxBattles int) (types.Session, error) {
	var ses types.Session
	var uid any
	if userID == "" {
		uid = nil
	} else {
		uid = userID
	}
	var destUserID sql.NullString
	code := generateInviteCode()
	var err error
	if timerSeconds < 3 {
		timerSeconds = 3
	} else if timerSeconds > 120 {
		timerSeconds = 120
	}
	if maxBattles < 0 {
		maxBattles = 0
	}
	for attempt := 0; attempt < 5; attempt++ {
		err = s.Pool.QueryRow(ctx, `
	  insert into decision_session (user_id, domain, invite_code, timer_seconds, max_battles)
	  values ($1,$2,$3,$4,$5)
	  returning id, user_id, domain, status, battles_count, max_battles, timer_seconds, created_at, invite_code
	`, uid, domain, code, timerSeconds, maxBattles).Scan(&ses.ID, &destUserID, &ses.Domain, &ses.Status, &ses.BattlesCount, &ses.MaxBattles, &ses.TimerSeconds, &ses.CreatedAt, &ses.InviteCode)
		if err == nil {
			break
		}
		if isInviteCodeCollision(err) {
			code = generateInviteCode()
			continue
		}
		return ses, err
	}
	if err != nil {
		return ses, err
	}
	if destUserID.Valid {
		ses.UserID = destUserID.String
	}
	ses.TimerSeconds = timerSeconds
	ses.MaxBattles = maxBattles
	return ses, err
}

func generateInviteCode() string {
	var b [5]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "abcdef"
	}
	return strings.ToLower(strings.TrimRight(base32.StdEncoding.EncodeToString(b[:]), "="))
}

// isInviteCodeCollision reports a unique-violation on decision_session's invite
// code, which CreateSession retries with a freshly generated code.
//
// Matches on the SQLSTATE rather than the message text: the previous check was a
// substring test for "invite_code", which would also have matched an unrelated
// error that happened to mention the column, and would break entirely if the
// constraint were ever renamed.
func isInviteCodeCollision(err error) bool {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return false
	}
	const uniqueViolation = "23505"
	return pgErr.Code == uniqueViolation && strings.Contains(pgErr.ConstraintName, "invite_code")
}

func (s *Store) InsertPrefIfMissing(ctx context.Context, sessionID string) error {
	_, err := s.Pool.Exec(ctx, `insert into session_pref(session_id) values ($1) on conflict do nothing`, sessionID)
	return err
}

func (s *Store) GetSessionByInviteCode(ctx context.Context, code string) (types.Session, error) {
	var ses types.Session
	var userID sql.NullString
	err := s.Pool.QueryRow(ctx, `
	  select id, user_id, invite_code, domain, status, battles_count, max_battles, timer_seconds, created_at
	  from decision_session where invite_code=$1
	`, code).Scan(&ses.ID, &userID, &ses.InviteCode, &ses.Domain, &ses.Status, &ses.BattlesCount, &ses.MaxBattles, &ses.TimerSeconds, &ses.CreatedAt)
	if err != nil {
		return ses, err
	}
	if userID.Valid {
		ses.UserID = userID.String
	}
	return ses, nil
}

func (s *Store) GetSession(ctx context.Context, id string) (types.Session, error) {
	var ses types.Session
	var userID sql.NullString
	err := s.Pool.QueryRow(ctx, `
	  select id, user_id, invite_code, domain, status, battles_count, max_battles, timer_seconds, created_at
	  from decision_session where id=$1
	`, id).Scan(&ses.ID, &userID, &ses.InviteCode, &ses.Domain, &ses.Status, &ses.BattlesCount, &ses.MaxBattles, &ses.TimerSeconds, &ses.CreatedAt)
	if err != nil {
		return ses, err
	}
	if userID.Valid {
		ses.UserID = userID.String
	}
	return ses, nil
}

func (s *Store) CreateMember(ctx context.Context, sessionID, displayName string) (types.SessionMember, error) {
	var m types.SessionMember
	err := s.Pool.QueryRow(ctx, `
	  insert into session_member (session_id, display_name)
	  values ($1,$2)
	  returning id, session_id, display_name, joined_at
	`, sessionID, displayName).Scan(&m.ID, &m.SessionID, &m.DisplayName, &m.JoinedAt)
	return m, err
}

func (s *Store) GetMember(ctx context.Context, memberID string) (types.SessionMember, error) {
	var m types.SessionMember
	err := s.Pool.QueryRow(ctx, `
	  select id, session_id, display_name, joined_at
	  from session_member where id=$1
	`, memberID).Scan(&m.ID, &m.SessionID, &m.DisplayName, &m.JoinedAt)
	return m, err
}

func (s *Store) ListMembers(ctx context.Context, sessionID string) ([]types.SessionMember, error) {
	rows, err := s.Pool.Query(ctx, `
	  select id, session_id, display_name, joined_at
	  from session_member where session_id=$1 order by joined_at asc
	`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []types.SessionMember
	for rows.Next() {
		var m types.SessionMember
		if err := rows.Scan(&m.ID, &m.SessionID, &m.DisplayName, &m.JoinedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, nil
}

func (s *Store) RecordMemberVote(ctx context.Context, vote types.MemberVote) error {
	_, err := s.Pool.Exec(ctx, `
	  insert into battle_member_vote (session_id, member_id, battle_number, choice)
	  values ($1,$2,$3,$4)
	  on conflict (session_id, battle_number, member_id)
	  do update set choice = excluded.choice, voted_at = now()
	`, vote.SessionID, vote.MemberID, vote.BattleNumber, vote.Choice)
	return err
}

func scanChoiceRow(row pgx.Row) (*types.ChoiceItem, error) {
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

func (s *Store) GetChoice(ctx context.Context, domain types.Domain, id string) (*types.ChoiceItem, error) {
	switch domain {
	case types.DomainRestaurants:
		return scanChoiceRow(s.Pool.QueryRow(ctx, `select * from choice_restaurant where item_id=$1`, id))
	case types.DomainMovies:
		return scanChoiceRow(s.Pool.QueryRow(ctx, `select * from choice_movie where item_id=$1`, id))
	default:
		return nil, errors.New("unknown domain")
	}
}

func (s *Store) PickTwoStarters(ctx context.Context, domain types.Domain) (types.ChoiceItem, types.ChoiceItem, error) {
	switch domain {
	case types.DomainRestaurants:
		a, err := scanChoiceRow(s.Pool.QueryRow(ctx, `select * from choice_restaurant order by random() limit 1`))
		if err != nil {
			return types.ChoiceItem{}, types.ChoiceItem{}, err
		}
		// contrast cuisine, keep price somewhat near (best effort)
		b, err := scanChoiceRow(s.Pool.QueryRow(ctx, `
		  with inc as (select * from restaurant where id=$1),
		  incp as (select price from inc),
		  inc_c as (select unnest(cuisines) as inc_cuisine from inc)
		  select cr.*
		  from choice_restaurant cr
		  join restaurant r on r.id = cr.item_id
		  where r.id <> $1
		    and (exists (select 1 from inc_c where not (inc_c.inc_cuisine = any(r.cuisines))))
		  order by abs(
		     (case (select price from inc)
		        when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		     -
		     (case r.price when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		  ) asc nulls last, random()
		  limit 1
		`, a.ItemID))
		if err != nil {
			return *a, types.ChoiceItem{}, err
		}
		return *a, *b, nil

	case types.DomainMovies:
		a, err := scanChoiceRow(s.Pool.QueryRow(ctx, `select * from choice_movie order by random() limit 1`))
		if err != nil {
			return types.ChoiceItem{}, types.ChoiceItem{}, err
		}
		b, err := scanChoiceRow(s.Pool.QueryRow(ctx, `
		  with inc as (select * from movie where id=$1),
		  incg as (select unnest(genres) as g from inc)
		  select cm.*
		  from choice_movie cm
		  join movie m on m.id = cm.item_id
		  where m.id <> $1
		    and exists (select 1 from incg where not (incg.g = any(m.genres)))
		  order by abs((select year from inc) - m.year) asc nulls last, random()
		  limit 1
		`, a.ItemID))
		if err != nil {
			return *a, types.ChoiceItem{}, err
		}
		return *a, *b, nil
	}
	return types.ChoiceItem{}, types.ChoiceItem{}, errors.New("unknown domain")
}

func (s *Store) MarkSeen(ctx context.Context, sessionID string, domain types.Domain, itemID string) error {
	_, err := s.Pool.Exec(ctx, `
	  insert into session_seen_option(session_id, domain, item_id)
	  values ($1,$2,$3) on conflict do nothing
	`, sessionID, domain, itemID)
	return err
}

// RecordBattle logs a decided battle and advances the session's counter.
//
// Both statements run in one transaction. They were separate, so a failure
// between them left the vote log and battles_count permanently disagreeing —
// and that counter is not cosmetic: it drives RampTarget, which sets how similar
// the next pair should be, and UseExplorationPhase, which decides whether the
// session is still exploring. A session that lost a count would stay in the
// wrong phase for the rest of its life.
func (s *Store) RecordBattle(ctx context.Context, v types.BattleVote) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `
	  insert into battle_vote(session_id, domain, left_item_id, right_item_id, winner_item_id, time_ms, auto_timeout)
	  values ($1,$2,$3,$4,$5,$6,$7)
	`, v.SessionID, v.Domain, v.LeftID, v.RightID, v.WinnerID, v.TimeMs, v.AutoTimeout); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`update decision_session set battles_count=battles_count+1 where id=$1`, v.SessionID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) GetPref(ctx context.Context, sessionID string) (*types.SessionPref, error) {
	return getPref(ctx, s.Pool, sessionID)
}

// rowQuerier is satisfied by both the pool and a transaction.
type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func getPref(ctx context.Context, q rowQuerier, sessionID string) (*types.SessionPref, error) {
	var sp types.SessionPref
	var wj, nj []byte
	err := q.QueryRow(ctx, `
	  select session_id, attr_weights, num_targets
	  from session_pref where session_id=$1
	`, sessionID).Scan(&sp.SessionID, &wj, &nj)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	_ = json.Unmarshal(wj, &sp.AttrWeights)
	_ = json.Unmarshal(nj, &sp.NumTargets)
	return &sp, nil
}

func (s *Store) UpsertPref(ctx context.Context, sp types.SessionPref) error {
	wj, _ := json.Marshal(sp.AttrWeights)
	nj, _ := json.Marshal(sp.NumTargets)
	_, err := s.Pool.Exec(ctx, `
	  insert into session_pref(session_id, attr_weights, num_targets)
	  values ($1,$2,$3)
	  on conflict (session_id) do update set
	    attr_weights = excluded.attr_weights,
	    num_targets  = excluded.num_targets
	`, sp.SessionID, wj, nj)
	return err
}

// CommitBattle records one decided battle: the vote log, the session counter,
// the updated preference profile, and the winner marked as seen — all in a
// single transaction.
//
// These were four separate statements on the pool, so a failure part-way
// through left the session inconsistent in ways that persist for its whole life:
// a battle logged whose preference was never learned, or a winner that stays
// unseen and can be offered again. battles_count in particular drives which
// phase the selector thinks it is in, so losing an update changes every
// subsequent pairing.
//
// InsertPrefIfMissing is gone from this path: UpsertPref is already an
// `on conflict do update`, so the extra insert was a wasted round-trip on every
// battle.
func (s *Store) CommitBattle(ctx context.Context, v types.BattleVote, learn func(*types.SessionPref) *types.SessionPref, seenItemID string) (*types.SessionPref, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock the session first. The preference is read, adjusted and written back
	// here, inside the transaction, so concurrent battles on one session queue
	// behind each other. It used to be read before the transaction began, and
	// two battles in flight each started from the same profile and the second
	// write erased what the first had learned.
	if _, err := tx.Exec(ctx, `select 1 from decision_session where id = $1 for update`, v.SessionID); err != nil {
		return nil, err
	}
	pref, err := getPref(ctx, tx, v.SessionID)
	if err != nil {
		return nil, err
	}
	if pref == nil {
		pref = &types.SessionPref{}
	}
	pref.SessionID = v.SessionID
	pref = learn(pref)

	if _, err := tx.Exec(ctx, `
	  insert into battle_vote(session_id, domain, left_item_id, right_item_id, winner_item_id, time_ms, auto_timeout)
	  values ($1,$2,$3,$4,$5,$6,$7)
	`, v.SessionID, v.Domain, v.LeftID, v.RightID, v.WinnerID, v.TimeMs, v.AutoTimeout); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx,
		`update decision_session set battles_count=battles_count+1 where id=$1`, v.SessionID); err != nil {
		return nil, err
	}

	wj, err := json.Marshal(pref.AttrWeights)
	if err != nil {
		return nil, err
	}
	nj, err := json.Marshal(pref.NumTargets)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
	  insert into session_pref(session_id, attr_weights, num_targets)
	  values ($1,$2,$3)
	  on conflict (session_id) do update set
	    attr_weights = excluded.attr_weights,
	    num_targets  = excluded.num_targets
	`, v.SessionID, wj, nj); err != nil {
		return nil, err
	}

	if seenItemID != "" {
		if _, err := tx.Exec(ctx, `
		  insert into session_seen_option(session_id, domain, item_id)
		  values ($1,$2,$3) on conflict do nothing
		`, v.SessionID, v.Domain, seenItemID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return pref, nil
}
