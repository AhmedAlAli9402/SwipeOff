package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/types"
)

// Round trips, not queries, are what a battle costs. The hosted database is in
// Tokyo, a couple of hundred milliseconds from the API, while its queries take
// a few milliseconds each. A solo battle used to make about seventeen trips one
// after another, eight of them for its transaction alone, so the player waited
// seconds for the next card. The helpers here send statements in batches, one
// trip per batch.

// pipelinedTx is a transaction sent as a few batches, one round trip each, with
// BEGIN queued at the start of the first batch and COMMIT at the end of the
// last. pgx.Tx spends a trip on BEGIN, one on COMMIT and one on every statement
// in between.
//
// If a statement fails, the server skips the rest of its batch (COMMIT
// included) and the transaction is left aborted; end rolls it back.
type pipelinedTx struct {
	conn *pgxpool.Conn
}

func (s *Store) acquirePipelined(ctx context.Context) (*pipelinedTx, error) {
	conn, err := s.Pool.Acquire(ctx)
	if err != nil {
		return nil, err
	}
	return &pipelinedTx{conn: conn}, nil
}

// send runs one batch and its queued callbacks, returning the first error.
func (t *pipelinedTx) send(ctx context.Context, b *pgx.Batch) error {
	return t.conn.SendBatch(ctx, b).Close()
}

// end rolls back whatever did not commit and returns the connection. It uses a
// context of its own because the request's may be what failed. A connection it
// cannot bring back to idle is closed by the pool on release, never reused.
func (t *pipelinedTx) end() {
	pg := t.conn.Conn().PgConn()
	if !pg.IsClosed() && pg.TxStatus() != 'I' {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, _ = t.conn.Exec(ctx, "rollback")
		cancel()
	}
	t.conn.Release()
}

// PickData is everything choosing the next challenger reads from the database.
type PickData struct {
	// Candidates are up to PickCandidates items the session has not been shown,
	// in random order.
	Candidates []types.ChoiceItem
	// RecentCuisines (both sides of the last few battles) and SeenCuisines
	// (every restaurant shown) feed the restaurant diversity rules. Both are
	// empty for movies.
	RecentCuisines [][]string
	SeenCuisines   [][]string
}

const (
	// PickCandidates is how many unseen items one pick considers. The picker
	// widens its similarity band over this one sample rather than querying
	// again for each width.
	PickCandidates = 200
	// recentDiversityBattles is how many past battles count as recent for
	// cuisine variety.
	recentDiversityBattles = 4
)

func choiceView(domain types.Domain) (string, error) {
	switch domain {
	case types.DomainRestaurants:
		return "choice_restaurant", nil
	case types.DomainMovies:
		return "choice_movie", nil
	}
	return "", errors.New("unknown domain")
}

// unseenChoicesSQL selects $3 random items the session $2 has not seen in
// domain $4, leaving out the ids in $1.
func unseenChoicesSQL(domain types.Domain) (string, error) {
	view, err := choiceView(domain)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf(`
	  select c.*
	  from %s c
	  where c.item_id <> all($1::uuid[])
	    and not exists (
	      select 1 from session_seen_option sso
	      where sso.session_id=$2 and sso.domain=$4 and sso.item_id=c.item_id
	    )
	  order by random() limit $3
	`, view), nil
}

const recentCuisinesSQL = `
	with recent as (
		select left_item_id, right_item_id
		from battle_vote
		where session_id = $1 and domain = 'restaurants'
		order by decided_at desc
		limit $2
	),
	shown as (
		select left_item_id as item_id from recent
		union all
		select right_item_id as item_id from recent
	)
	select cuisines
	from shown
	join restaurant r on r.id = shown.item_id
`

const seenCuisinesSQL = `
	select r.cuisines
	from session_seen_option sso
	join restaurant r on r.id = sso.item_id
	where sso.session_id = $1 and sso.domain = 'restaurants'
`

func scanChoices(out *[]types.ChoiceItem) func(pgx.Rows) error {
	return func(rows pgx.Rows) error {
		for rows.Next() {
			// A row that does not scan is left out rather than failing the pick.
			if it, err := scanChoiceRow(rows); err == nil {
				*out = append(*out, *it)
			}
		}
		return rows.Err()
	}
}

func scanCuisines(out *[][]string) func(pgx.Rows) error {
	return func(rows pgx.Rows) error {
		for rows.Next() {
			var cuisines []string
			if err := rows.Scan(&cuisines); err != nil {
				continue
			}
			*out = append(*out, cuisines)
		}
		return rows.Err()
	}
}

// queuePickReads adds the reads behind one pick to b; out is filled when the
// batch runs. Queued after a battle's writes, inside its transaction, they see
// that battle already counted and its winner already seen.
func queuePickReads(b *pgx.Batch, sessionID string, domain types.Domain, excludeIDs []string, out *PickData) error {
	return queuePickReadsRecent(b, sessionID, domain, excludeIDs, recentDiversityBattles, out)
}

// queuePickReadsRecent is queuePickReads with the number of past battles that
// count as recent passed in.
func queuePickReadsRecent(b *pgx.Batch, sessionID string, domain types.Domain, excludeIDs []string, recentBattles int, out *PickData) error {
	sql, err := unseenChoicesSQL(domain)
	if err != nil {
		return err
	}
	// A nil slice would be sent as NULL, and "<> all(NULL)" matches nothing.
	exclude := append([]string{}, excludeIDs...)
	b.Queue(sql, exclude, sessionID, PickCandidates, string(domain)).Query(scanChoices(&out.Candidates))
	if domain == types.DomainRestaurants {
		b.Queue(recentCuisinesSQL, sessionID, recentBattles).Query(scanCuisines(&out.RecentCuisines))
		b.Queue(seenCuisinesSQL, sessionID).Query(scanCuisines(&out.SeenCuisines))
	}
	return nil
}

// LoadPreviewPickData reads what the pick after the battle on screen (leftID
// against rightID) will need, before that battle is decided, in one round
// trip. It differs from LoadPickData in counting the battle on screen as the
// most recent one, which the real pick sees once the battle is recorded: the
// pair takes one of the recent battle slots, and the oldest drops out.
func (s *Store) LoadPreviewPickData(ctx context.Context, sessionID string, domain types.Domain, leftID, rightID string) (PickData, error) {
	var data PickData
	b := &pgx.Batch{}
	pair := []string{leftID, rightID}
	if err := queuePickReadsRecent(b, sessionID, domain, pair, recentDiversityBattles-1, &data); err != nil {
		return data, err
	}
	if domain == types.DomainRestaurants {
		b.Queue(`select cuisines from restaurant where id = any($1::uuid[])`, pair).
			Query(scanCuisines(&data.RecentCuisines))
	}
	err := s.Pool.SendBatch(ctx, b).Close()
	return data, err
}

// LoadPickData reads what a pick needs in one round trip, outside any battle.
func (s *Store) LoadPickData(ctx context.Context, sessionID string, domain types.Domain, excludeIDs ...string) (PickData, error) {
	var data PickData
	b := &pgx.Batch{}
	if err := queuePickReads(b, sessionID, domain, excludeIDs, &data); err != nil {
		return data, err
	}
	err := s.Pool.SendBatch(ctx, b).Close()
	return data, err
}

const sessionColumns = `id, user_id, invite_code, domain, status, battles_count, max_battles, timer_seconds, created_at`

// scanSession reads sessionColumns, followed by any extra destinations.
func scanSession(row pgx.Row, ses *types.Session, extra ...any) error {
	var userID *string
	dest := append([]any{&ses.ID, &userID, &ses.InviteCode, &ses.Domain, &ses.Status,
		&ses.BattlesCount, &ses.MaxBattles, &ses.TimerSeconds, &ses.CreatedAt}, extra...)
	if err := row.Scan(dest...); err != nil {
		return err
	}
	ses.UserID = ""
	if userID != nil {
		ses.UserID = *userID
	}
	return nil
}

// SessionForBattle loads a session and whether anyone has joined it as a group
// member, in one query.
func (s *Store) SessionForBattle(ctx context.Context, id string) (types.Session, bool, error) {
	var ses types.Session
	var hasMembers bool
	err := scanSession(s.Pool.QueryRow(ctx, `
	  select `+sessionColumns+`,
	         exists (select 1 from session_member m where m.session_id = s.id)
	  from decision_session s where id = $1
	`, id), &ses, &hasMembers)
	return ses, hasMembers, err
}

// GetChoicePair loads two choices in one query. Either missing is
// pgx.ErrNoRows, as GetChoice reports it.
func (s *Store) GetChoicePair(ctx context.Context, domain types.Domain, aID, bID string) (*types.ChoiceItem, *types.ChoiceItem, error) {
	view, err := choiceView(domain)
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.Pool.Query(ctx, `select * from `+view+` where item_id in ($1, $2)`, aID, bID)
	if err != nil {
		return nil, nil, err
	}
	var got []types.ChoiceItem
	if err := scanChoices(&got)(rows); err != nil {
		return nil, nil, err
	}
	var a, b *types.ChoiceItem
	for i := range got {
		switch got[i].ItemID {
		case aID:
			a = &got[i]
		case bID:
			b = &got[i]
		}
	}
	if a == nil || b == nil {
		return nil, nil, pgx.ErrNoRows
	}
	return a, b, nil
}

// PickFunc chooses the next challenger from what a battle's transaction read:
// the session with this battle counted, the preference with it learned, and
// the candidates. It returns the item to mark seen, or "" when there is none.
type PickFunc func(ses types.Session, pref *types.SessionPref, data PickData) string

// CommitBattle records one decided battle and, when pick is set, chooses the
// next challenger, all in one transaction of three round trips: the session is
// locked and its preference read; the vote, counter, preference and winner's
// seen mark are written and the pick's reads made; the challenger is marked
// seen and the transaction committed. Without pick it takes two.
//
// Everything is one transaction because these used to be separate statements,
// and a failure part-way left a battle logged whose preference was never
// learned, or a counter that disagreed with the vote log for the rest of the
// session. The session row is locked before the preference is read, so two
// battles in flight on one session queue behind each other instead of both
// learning from the same starting profile and the second erasing the first.
func (s *Store) CommitBattle(ctx context.Context, v types.BattleVote, learn func(*types.SessionPref) *types.SessionPref, seenItemID string, pick PickFunc) (*types.SessionPref, error) {
	tx, err := s.acquirePipelined(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.end()

	var ses types.Session
	var pref *types.SessionPref
	b := &pgx.Batch{}
	b.Queue(`begin`)
	b.Queue(`select `+sessionColumns+` from decision_session where id = $1 for update`, v.SessionID).
		QueryRow(func(row pgx.Row) error { return scanSession(row, &ses) })
	b.Queue(`select attr_weights, num_targets from session_pref where session_id = $1`, v.SessionID).
		QueryRow(func(row pgx.Row) error {
			var wj, nj []byte
			if err := row.Scan(&wj, &nj); err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return nil
				}
				return err
			}
			pref = &types.SessionPref{}
			_ = json.Unmarshal(wj, &pref.AttrWeights)
			_ = json.Unmarshal(nj, &pref.NumTargets)
			return nil
		})
	if err := tx.send(ctx, b); err != nil {
		return nil, err
	}

	if pref == nil {
		pref = &types.SessionPref{}
	}
	pref.SessionID = v.SessionID
	pref = learn(pref)
	ses.BattlesCount++ // the update below, already applied for the pick

	wj, err := json.Marshal(pref.AttrWeights)
	if err != nil {
		return nil, err
	}
	nj, err := json.Marshal(pref.NumTargets)
	if err != nil {
		return nil, err
	}

	b = &pgx.Batch{}
	b.Queue(`
	  insert into battle_vote(session_id, domain, left_item_id, right_item_id, winner_item_id, time_ms, auto_timeout)
	  values ($1,$2,$3,$4,$5,$6,$7)
	`, v.SessionID, v.Domain, v.LeftID, v.RightID, v.WinnerID, v.TimeMs, v.AutoTimeout)
	b.Queue(`update decision_session set battles_count=battles_count+1 where id=$1`, v.SessionID)
	b.Queue(`
	  insert into session_pref(session_id, attr_weights, num_targets)
	  values ($1,$2,$3)
	  on conflict (session_id) do update set
	    attr_weights = excluded.attr_weights,
	    num_targets  = excluded.num_targets
	`, v.SessionID, wj, nj)
	if seenItemID != "" {
		b.Queue(`
		  insert into session_seen_option(session_id, domain, item_id)
		  values ($1,$2,$3) on conflict do nothing
		`, v.SessionID, v.Domain, seenItemID)
	}
	var data PickData
	if pick == nil {
		b.Queue(`commit`)
	} else if err := queuePickReads(b, v.SessionID, v.Domain, []string{v.WinnerID}, &data); err != nil {
		return nil, err
	}
	if err := tx.send(ctx, b); err != nil {
		return nil, err
	}
	if pick == nil {
		return pref, nil
	}

	b = &pgx.Batch{}
	if next := pick(ses, pref, data); next != "" {
		b.Queue(`
		  insert into session_seen_option(session_id, domain, item_id)
		  values ($1,$2,$3) on conflict do nothing
		`, v.SessionID, v.Domain, next)
	}
	b.Queue(`commit`)
	if err := tx.send(ctx, b); err != nil {
		return nil, err
	}
	return pref, nil
}
