package httpapi

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Imports and fix-images stream for minutes, far past the server's 30s
// ReadTimeout and 60s WriteTimeout. streamingWriteDeadlineOff clears the write
// deadline; the read deadline is cleared by net/http itself once it starts its
// background read on the connection, which it does for both a bodiless request
// and one whose JSON body the handler has decoded. This guards both: without
// the write-deadline reset the stream dies at the first write past the
// timeout, and a future change to how net/http arms that read would show up
// here as a cancelled context.
func TestStreamingOutlivesServerReadTimeout(t *testing.T) {
	t.Run("no body", func(t *testing.T) { streamPastReadTimeout(t, "") })
	// The import posts its options as JSON and the handler decodes them, which
	// is what arms net/http's background read on the rest of the connection.
	t.Run("json body", func(t *testing.T) { streamPastReadTimeout(t, `{"limit":5}`) })
}

func streamPastReadTimeout(t *testing.T, body string) {
	const timeout = 200 * time.Millisecond
	cancelled := make(chan bool, 1)

	srv := &http.Server{
		ReadTimeout:  timeout,
		WriteTimeout: timeout,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var opts map[string]any
			_ = json.NewDecoder(r.Body).Decode(&opts)
			streamingWriteDeadlineOff(w)
			w.Header().Set("Content-Type", "text/event-stream")
			for i := 0; i < 6; i++ {
				select {
				case <-r.Context().Done():
					cancelled <- true
					return
				case <-time.After(timeout):
				}
				fmt.Fprintf(w, "data: %d\n\n", i)
				http.NewResponseController(w).Flush()
			}
			cancelled <- false
		}),
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go srv.Serve(ln)
	t.Cleanup(func() { srv.Close() })

	conn, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprintf(conn, "POST /admin/import/restaurants HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s", len(body), body)

	events := 0
	rd := bufio.NewReader(conn)
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		line, err := rd.ReadString('\n')
		if err != nil {
			break
		}
		if strings.HasPrefix(line, "data: ") {
			events++
		}
		if events == 6 {
			break
		}
	}

	if <-cancelled {
		t.Fatalf("request context was cancelled mid-stream after %d of 6 events", events)
	}
	if events != 6 {
		t.Fatalf("got %d of 6 events", events)
	}
}
