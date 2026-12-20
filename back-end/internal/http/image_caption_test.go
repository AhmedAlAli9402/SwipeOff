package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"leftOrRight/internal/db"
)

func strp(s string) *string { return &s }

// The app types caption as an optional string, so an image without one must
// leave the key out entirely: never null, never "".
func TestPublicRestaurantImagesCaption(t *testing.T) {
	base := db.AdminRestaurantImage{
		ID: "i1", RestaurantID: "r1", URL: "/assets/images/restaurants/KFC/Nuggets.jpg",
		IsPrimary: false, IsSelected: true, SortOrder: 3,
	}
	cases := []struct {
		name        string
		caption     *string
		wantCaption string // "" means the key must be absent
	}{
		{"nil", nil, ""},
		{"empty", strp(""), ""},
		{"blank", strp("   "), ""},
		{"set", strp("Nuggets"), "Nuggets"},
		{"untidy", strp("  Hot   Nuggets "), "Hot Nuggets"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			img := base
			img.Caption = c.caption
			body, err := json.Marshal(publicRestaurantImages([]db.AdminRestaurantImage{img}))
			if err != nil {
				t.Fatal(err)
			}
			var got []map[string]any
			if err := json.Unmarshal(body, &got); err != nil {
				t.Fatal(err)
			}
			if len(got) != 1 {
				t.Fatalf("got %d images, want 1: %s", len(got), body)
			}
			caption, present := got[0]["caption"]
			if c.wantCaption == "" {
				if present {
					t.Fatalf("caption present as %#v, want absent: %s", caption, body)
				}
			} else if caption != c.wantCaption {
				t.Fatalf("caption = %#v, want %q", caption, c.wantCaption)
			}
			// The pre-existing fields are unchanged.
			want := map[string]any{
				"id": "i1", "url": base.URL, "isPrimary": false, "isSelected": true,
				"order": float64(3), "sortOrder": float64(3), "restaurantId": "r1",
			}
			for k, v := range want {
				if got[0][k] != v {
					t.Errorf("%s = %#v, want %#v", k, got[0][k], v)
				}
			}
		})
	}
}

func TestPublicRestaurantImagesEmptyIsArray(t *testing.T) {
	body, err := json.Marshal(publicRestaurantImages(nil))
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != "[]" {
		t.Fatalf("got %s, want []", body)
	}
}

// The admin list serialises AdminRestaurantImage directly; it must follow the
// same rule.
func TestAdminRestaurantImageJSONOmitsMissingCaption(t *testing.T) {
	body, _ := json.Marshal(db.AdminRestaurantImage{ID: "i1"})
	if strings.Contains(string(body), "caption") {
		t.Fatalf("uncaptioned image serialised with a caption key: %s", body)
	}
	body, _ = json.Marshal(db.AdminRestaurantImage{ID: "i1", Caption: strp("Pitas")})
	if !strings.Contains(string(body), `"caption":"Pitas"`) {
		t.Fatalf("caption missing: %s", body)
	}
}

func TestAddImageReqCaptionValidation(t *testing.T) {
	cases := []struct {
		body string
		ok   bool
	}{
		{`{"url":"/x.jpg","isSelected":true,"sortOrder":0}`, true}, // older clients
		{`{"url":"/x.jpg","caption":null}`, true},
		{`{"url":"/x.jpg","caption":""}`, true},
		{`{"url":"/x.jpg","caption":"Beef Kabab"}`, true},
		{`{"url":"/x.jpg","caption":"` + strings.Repeat("a", db.MaxCaptionLength) + `"}`, true},
		{`{"url":"/x.jpg","caption":"` + strings.Repeat("a", db.MaxCaptionLength+1) + `"}`, false},
		{`{"url":"/x.jpg","caption":"` + strings.Repeat("é", db.MaxCaptionLength) + `"}`, true},
	}
	for _, c := range cases {
		var req addImageReq
		if err := json.Unmarshal([]byte(c.body), &req); err != nil {
			t.Fatal(err)
		}
		if got := req.validCaption(); got != c.ok {
			t.Errorf("validCaption(%.60s...) = %v, want %v", c.body, got, c.ok)
		}
	}
}

// End to end against Postgres: the public endpoint returns a stored caption and
// omits a missing one. Skips without TEST_DATABASE_URL, like the other
// integration tests here.
func TestGetRestaurantImagesReturnsCaption(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	var rid string
	if err := store.Pool.QueryRow(ctx,
		`insert into restaurant (name) values ('Tren Tren') returning id::text`).Scan(&rid); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx, `
		insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order, caption) values
		  ($1, '/assets/images/restaurants/tren--tren/Beef--Kabab.jpg', false, true, 0, 'Beef Kabab'),
		  ($1, '/assets/images/restaurants/tren--tren/Chicken--Leg.jpg', false, true, 1, null),
		  ($1, '/assets/images/restaurants/tren--tren/Meat--Tikka.jpg', false, true, 2, '')`, rid); err != nil {
		t.Fatal(err)
	}

	srv := &Server{store: store}
	r := chi.NewRouter()
	r.Get("/restaurants/{id}/images", srv.getRestaurantImages)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/restaurants/"+rid+"/images", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), "null") {
		t.Fatalf("response contains null: %s", rec.Body)
	}
	var got []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("got %d images, want 3: %s", len(got), rec.Body)
	}
	if got[0]["caption"] != "Beef Kabab" {
		t.Errorf("first caption = %#v, want Beef Kabab", got[0]["caption"])
	}
	for _, img := range got[1:] {
		if c, ok := img["caption"]; ok {
			t.Errorf("image %v has caption %#v, want none", img["url"], c)
		}
	}
}
