package httpapi

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"leftOrRight/internal/realtime"
)

// The client stops reconnecting on wsCloseRoomGone, so only errors that no
// retry can fix may map to it.
func TestRoomIsGone(t *testing.T) {
	for _, tc := range []struct {
		err  error
		gone bool
	}{
		{fmt.Errorf("get session: %w", pgx.ErrNoRows), true},
		{realtime.ErrMemberNotInSession, true},
		{&pgconn.PgError{Code: "22P02"}, true},
		{errors.New("connection refused"), false},
		{&pgconn.PgError{Code: "57P01"}, false}, // admin shutdown
	} {
		if got := roomIsGone(tc.err); got != tc.gone {
			t.Errorf("roomIsGone(%v) = %v, want %v", tc.err, got, tc.gone)
		}
	}
}
