// Package googlebudget caps how many requests the server makes to Google's
// APIs per day, as a last line of defence for the bill.
//
// Every Google call (photo proxy cache misses, refills, imports, the
// fix-images sweep) used to be unbounded: a crawler walking photo URLs, a
// refill loop or a runaway import could spend without limit until someone
// noticed the invoice. All of them now share one counter through Client.
//
// The count lives in memory and resets at midnight UTC and on restart, so set
// a quota in the Google Cloud console as well; this cap catches a problem
// within a day, the console quota is the hard limit.
package googlebudget

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultDailyLimit applies when GOOGLE_DAILY_REQUEST_LIMIT is unset. At
// Places pricing of a few cents per photo or details request it bounds a bad
// day to a few hundred dollars, while normal traffic, mostly served from the
// photo cache, stays well under it.
const DefaultDailyLimit = 5000

// ErrExhausted is returned instead of making a request once today's budget is
// spent.
var ErrExhausted = errors.New("daily Google API request budget exhausted")

// Budget counts requests per UTC day.
type Budget struct {
	limit int // 0 = unlimited
	now   func() time.Time

	mu     sync.Mutex
	day    string
	used   int
	warned bool
}

// New returns a budget of limit requests a day; 0 means no limit.
func New(limit int) *Budget {
	return &Budget{limit: limit, now: time.Now}
}

// FromEnv reads GOOGLE_DAILY_REQUEST_LIMIT: a number, or "off" for no limit.
func FromEnv() *Budget {
	raw := strings.TrimSpace(os.Getenv("GOOGLE_DAILY_REQUEST_LIMIT"))
	switch {
	case raw == "":
		return New(DefaultDailyLimit)
	case strings.EqualFold(raw, "off"):
		log.Printf("googlebudget: GOOGLE_DAILY_REQUEST_LIMIT=off; Google requests are not capped")
		return New(0)
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		log.Printf("googlebudget: invalid GOOGLE_DAILY_REQUEST_LIMIT %q; using %d", raw, DefaultDailyLimit)
		return New(DefaultDailyLimit)
	}
	return New(n)
}

// take claims one request, or reports that today's budget is spent.
func (b *Budget) take() error {
	if b.limit <= 0 {
		return nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if day := b.now().UTC().Format("2006-01-02"); day != b.day {
		b.day, b.used, b.warned = day, 0, false
	}
	if b.used >= b.limit {
		if !b.warned {
			b.warned = true
			log.Printf("googlebudget: %d Google API requests today, the daily limit; refusing more until midnight UTC (GOOGLE_DAILY_REQUEST_LIMIT)", b.limit)
		}
		return ErrExhausted
	}
	b.used++
	if b.used == b.limit*8/10 {
		log.Printf("googlebudget: %d of %d Google API requests used today", b.used, b.limit)
	}
	return nil
}

// Used reports today's request count.
func (b *Budget) Used() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.now().UTC().Format("2006-01-02") != b.day {
		return 0
	}
	return b.used
}

type transport struct {
	budget *Budget
	base   http.RoundTripper
}

func (t transport) RoundTrip(req *http.Request) (*http.Response, error) {
	if strings.HasSuffix(req.URL.Hostname(), ".googleapis.com") {
		if err := t.budget.take(); err != nil {
			return nil, fmt.Errorf("%s %s: %w", req.Method, req.URL.Host, err)
		}
	}
	return t.base.RoundTrip(req)
}

// Client returns an HTTP client whose requests to *.googleapis.com count
// against b.
func (b *Budget) Client(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, Transport: transport{budget: b, base: http.DefaultTransport}}
}

var (
	sharedOnce sync.Once
	shared     *Budget
)

// Shared is the process-wide budget, configured from the environment on first
// use. Every Google call in the server goes through it.
func Shared() *Budget {
	sharedOnce.Do(func() { shared = FromEnv() })
	return shared
}

// Client is Shared().Client(timeout).
func Client(timeout time.Duration) *http.Client {
	return Shared().Client(timeout)
}
