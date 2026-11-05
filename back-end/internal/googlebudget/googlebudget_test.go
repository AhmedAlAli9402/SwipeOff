package googlebudget

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type countingTransport struct{ calls int }

func (c *countingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	c.calls++
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("")), Request: req}, nil
}

func clientFor(b *Budget) (*http.Client, *countingTransport) {
	base := &countingTransport{}
	return &http.Client{Transport: transport{budget: b, base: base}}, base
}

func get(t *testing.T, c *http.Client, url string) error {
	t.Helper()
	resp, err := c.Get(url)
	if err == nil {
		resp.Body.Close()
	}
	return err
}

func TestBudgetRefusesPastTheLimitWithoutCallingGoogle(t *testing.T) {
	b := New(3)
	c, base := clientFor(b)
	for i := 0; i < 3; i++ {
		if err := get(t, c, "https://places.googleapis.com/v1/places/x"); err != nil {
			t.Fatalf("request %d: %v", i+1, err)
		}
	}
	err := get(t, c, "https://places.googleapis.com/v1/places/x")
	if !errors.Is(err, ErrExhausted) {
		t.Fatalf("4th request: err = %v, want ErrExhausted", err)
	}
	if base.calls != 3 {
		t.Fatalf("Google was called %d times, want 3", base.calls)
	}
	if b.Used() != 3 {
		t.Fatalf("Used() = %d, want 3", b.Used())
	}
}

func TestBudgetOnlyCountsGoogle(t *testing.T) {
	b := New(1)
	c, base := clientFor(b)
	for i := 0; i < 5; i++ {
		if err := get(t, c, "https://example.com/googleapis.com"); err != nil {
			t.Fatal(err)
		}
	}
	if b.Used() != 0 || base.calls != 5 {
		t.Fatalf("used=%d calls=%d; other hosts must pass uncounted", b.Used(), base.calls)
	}
}

func TestBudgetResetsAtMidnightUTC(t *testing.T) {
	now := time.Date(2026, 11, 1, 23, 59, 0, 0, time.UTC)
	b := New(1)
	b.now = func() time.Time { return now }
	c, _ := clientFor(b)
	if err := get(t, c, "https://places.googleapis.com/a"); err != nil {
		t.Fatal(err)
	}
	if err := get(t, c, "https://places.googleapis.com/a"); !errors.Is(err, ErrExhausted) {
		t.Fatalf("same day: err = %v, want ErrExhausted", err)
	}
	now = now.Add(2 * time.Minute)
	if b.Used() != 0 {
		t.Fatalf("Used() after midnight = %d, want 0", b.Used())
	}
	if err := get(t, c, "https://places.googleapis.com/a"); err != nil {
		t.Fatalf("next day: %v", err)
	}
}

func TestZeroLimitIsUnlimited(t *testing.T) {
	c, base := clientFor(New(0))
	for i := 0; i < 50; i++ {
		if err := get(t, c, "https://places.googleapis.com/a"); err != nil {
			t.Fatal(err)
		}
	}
	if base.calls != 50 {
		t.Fatalf("calls = %d, want 50", base.calls)
	}
}

func TestFromEnv(t *testing.T) {
	cases := map[string]int{"": DefaultDailyLimit, "off": 0, "OFF": 0, "250": 250, "0": 0, "lots": DefaultDailyLimit, "-5": DefaultDailyLimit}
	for raw, want := range cases {
		t.Setenv("GOOGLE_DAILY_REQUEST_LIMIT", raw)
		if got := FromEnv().limit; got != want {
			t.Errorf("GOOGLE_DAILY_REQUEST_LIMIT=%q: limit %d, want %d", raw, got, want)
		}
	}
}
