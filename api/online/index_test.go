package online

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/EndPx/gnome-tavern-coding-arena/api"
)

const bounty = "805eb615-3a8d-41b9-b3a3-efc5bc8fa693"
const payout = "de2b8205c538ea8210e7929e760a0f4a6731a50901a7aa43836d7be56cb0a0af"

func request(t *testing.T, handler http.HandlerFunc, method, path string, status int) string {
	t.Helper()
	rec := httptest.NewRecorder()
	handler(rec, httptest.NewRequest(method, path, nil))
	if rec.Code != status || rec.Header().Get("Cache-Control") != "no-store" || !json.Valid(rec.Body.Bytes()) {
		t.Fatalf("%s %s: got %d %s", method, path, rec.Code, rec.Body.String())
	}
	return rec.Body.String()
}

func TestPublicOnlyWithMissingConfiguration(t *testing.T) {
	h := api.NewProjection(nil).ServeHTTP
	request(t, h, "GET", "/api/public/healthz", 503)
	for _, pair := range [][2]string{
		{"POST", "/api/public/bounties"},
		{"POST", "/v1/bounty-drafts"},
		{"POST", "/v1/receipts"},
		{"POST", "/v1/bounties/" + bounty + "/entry-artifacts"},
		{"GET", "/v1/bounty-drafts/" + bounty + "/funding-intent"},
		{"GET", "/api/online/index.go?arenaRoute=internal/review-queue"},
		{"PUT", "/v1/internal/approval-jobs/" + bounty + "/broadcast"},
	} {
		request(t, h, pair[0], pair[1], 404)
	}
}

func TestReplayedOnyxProjectionCarriesArtwork(t *testing.T) {
	if os.Getenv("ARENA_PUBLIC_DATABASE_URL") == "" {
		t.Skip("run scripts/test-onyx-projection.sh for disposable PostgreSQL")
	}
	// The synthetic fixture round (id 10000000-…00aa, ordered before the
	// legacy fixture round) was replayed from a payload whose round carries
	// artwork; the read-only API must serve it verbatim in both detail and
	// list. The legacy fixture round has no artwork field and must still
	// serve (frontend falls back to the default).
	detail := request(t, Handler, "GET", "/api/public/bounties/10000000-0000-4000-8000-0000000000aa", 200)
	if !strings.Contains(detail, `"artwork":"receipt-parser"`) {
		t.Errorf("detail lost creator artwork: %s", detail)
	}
	list := request(t, Handler, "GET", "/api/public/bounties", 200)
	if !strings.Contains(list, `"artwork":"receipt-parser"`) {
		t.Errorf("list lost creator artwork: %s", list)
	}
	// The creator-uploaded PNG fixture (id 10000000-...00ab) likewise carries
	// its stored versioned CDN reference verbatim; the read-only API never
	// rewrites it.
	cloudDetail := request(t, Handler, "GET", "/api/public/bounties/10000000-0000-4000-8000-0000000000ab", 200)
	if !strings.Contains(cloudDetail, `"artworkUrl":"https://res.cloudinary.com/gnome-round-fixture/image/upload/v42/bounty-artwork/v1/10000000-0000-4000-8000-0000000000ab/creator-artwork-fixture.png"`) {
		t.Errorf("detail lost creator artworkUrl: %s", cloudDetail)
	}
	if !strings.Contains(list, `"artworkUrl":"https://res.cloudinary.com/gnome-round-fixture/image/upload/v42/`) {
		t.Errorf("list lost creator artworkUrl: %s", list)
	}
}

func TestReplayedOnyxProjection(t *testing.T) {
	if os.Getenv("ARENA_PUBLIC_DATABASE_URL") == "" {
		t.Skip("run scripts/test-onyx-projection.sh for disposable PostgreSQL")
	}
	for _, tc := range []struct{ path, want string }{
		{"/api/public/healthz", `"mode":"read-only"`},
		{"/api/online/index.go?arenaRoute=bounties&state=paid", bounty},
		{"/v1/bounties?state=open", `"items":[]`},
		{"/v1/bounties?cursor=" + bounty, `"items":[]`},
		{"/api/public/bounties/" + bounty, `"winnerWallet":"g1d64tmsnhfyts39eq6nt7893ws85jr94vs5rpm6"`},
		{"/api/public/bounties/" + bounty + "/report", `"score":2`},
		{"/api/public/bounties/" + bounty + "/report", `"score":4`},
		{"/api/public/bounties/" + bounty + "/evidence", `"chainId":"onyx-1"`},
		{"/api/public/receipts/" + payout, `"blockHeight":"1754923"`},
		{"/api/public/receipts/" + payout, `"afterClaim"`},
		{"/v1/activity", payout},
	} {
		body := request(t, Handler, "GET", tc.path, 200)
		if !strings.Contains(strings.ReplaceAll(body, ": ", ":"), tc.want) {
			t.Errorf("%s missing %s", tc.path, tc.want)
		}
	}
	request(t, Handler, "GET", "/v1/bounties/"+bounty+"/report/bundle", 404)
	request(t, Handler, "GET", "/v1/receipts/"+strings.Repeat("0", 64), 404)
	request(t, Handler, "GET", "/v1/activity?cursor=bad", 422)
	request(t, Handler, "POST", "/v1/receipts", 404)
}
