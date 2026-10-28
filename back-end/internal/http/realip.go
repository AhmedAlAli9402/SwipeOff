package httpapi

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
)

// trustedProxies is the set of peers allowed to tell us who the client is, read
// from TRUSTED_PROXIES as a comma-separated list of IPs or CIDRs.
//
// chi's RealIP used to sit here, and it believes X-Forwarded-For, X-Real-IP and
// True-Client-IP from anyone. The rate limiter keys on the resolved address, so
// a random header per request was a fresh bucket per request: unlimited billed
// photo fetches, unlimited admin-token guesses, and an unbounded bucket map.
//
// Unset means no proxy is trusted and the TCP peer is the client. That is right
// for the current deployment, which terminates TLS itself via autocert. Behind a
// load balancer, set this to the balancer's addresses or every user will share
// the balancer's single rate-limit bucket.
func trustedProxies() ([]netip.Prefix, error) {
	raw := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES"))
	if raw == "" {
		return nil, nil
	}
	var out []netip.Prefix
	for _, entry := range strings.Split(raw, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			p, err := netip.ParsePrefix(entry)
			if err != nil {
				return nil, fmt.Errorf("TRUSTED_PROXIES: %q: %w", entry, err)
			}
			out = append(out, p.Masked())
			continue
		}
		a, err := netip.ParseAddr(entry)
		if err != nil {
			return nil, fmt.Errorf("TRUSTED_PROXIES: %q: %w", entry, err)
		}
		a = a.Unmap()
		out = append(out, netip.PrefixFrom(a, a.BitLen()))
	}
	return out, nil
}

func isTrusted(trusted []netip.Prefix, a netip.Addr) bool {
	a = a.Unmap()
	for _, p := range trusted {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// realIP rewrites RemoteAddr to the client address, consulting X-Forwarded-For
// only when the TCP peer is a trusted proxy.
//
// The header is walked from the right, because each proxy appends the address
// it received the request from: entries to the right of the last trusted hop
// were written by our own infrastructure, anything to the left of it by the
// client and is not evidence of anything. The first untrusted entry from the
// right is therefore the real client.
func realIP(trusted []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if client, ok := resolveClient(trusted, r); ok {
				r.RemoteAddr = net.JoinHostPort(client.String(), "0")
			}
			next.ServeHTTP(w, r)
		})
	}
}

func resolveClient(trusted []netip.Prefix, r *http.Request) (netip.Addr, bool) {
	if len(trusted) == 0 {
		return netip.Addr{}, false
	}
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil || !isTrusted(trusted, peer.Addr()) {
		return netip.Addr{}, false
	}

	var hops []string
	for _, h := range r.Header.Values("X-Forwarded-For") {
		hops = append(hops, strings.Split(h, ",")...)
	}
	var last netip.Addr
	for i := len(hops) - 1; i >= 0; i-- {
		a, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil {
			// A malformed entry means we cannot tell who sent it; stop at the
			// last address we could vouch for rather than trust what lies beyond.
			break
		}
		a = a.Unmap()
		if !isTrusted(trusted, a) {
			return a, true
		}
		last = a
	}
	if last.IsValid() {
		return last, true
	}
	return netip.Addr{}, false
}
