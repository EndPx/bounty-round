package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestArtworkAllowlistAcceptsBundledIDsAndEmpty(t *testing.T) {
	for _, id := range []string{"", "round-hero", "receipt-parser", "json-keys", "bounty-referee"} {
		if !validArtwork(id) {
			t.Errorf("rejected bundled artwork ID %q", id)
		}
	}
	for _, id := range []string{
		"hero", "ROUND-HERO", "round-hero.webp", "/art/round-hero.webp",
		"https://example.com/art.png", "../round-hero", "round-hero/../json-keys",
		" round-hero", "round-hero ", "bounty-referee.png", "receipt_parser",
	} {
		if validArtwork(id) {
			t.Errorf("accepted non-bundled artwork ID %q", id)
		}
	}
	if len(artworkOptions) != 4 {
		t.Fatalf("expected 4 bundled artwork options, got %d", len(artworkOptions))
	}
	for _, option := range artworkOptions {
		if option.Preview != "/art/"+option.ID+".webp" {
			t.Errorf("option %q preview %q is not its bundled asset", option.ID, option.Preview)
		}
	}
}

func TestProposalWithoutArtworkKeepsLegacyCanonicalBytes(t *testing.T) {
	base := proposal{
		Title: "Receipt parser.", Brief: "Parse it.", InputSpec: "object", OutputSpec: "string",
		Cutoff: time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC),
	}
	base.Prize.Amount = "1000000"
	base.Scoring.Objective = "code-score"
	base.Scoring.Runtimes = []string{"javascript"}
	legacy, err := normalizeJSON(canonical(base))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(legacy), "artwork") {
		t.Fatalf("empty artwork leaked into legacy proposal bytes: %s", legacy)
	}
	if strings.Contains(string(legacy), "artworkUrl") {
		t.Fatalf("empty artworkUrl leaked into legacy proposal bytes: %s", legacy)
	}
	// A legacy stored proposal (no artwork key) unmarshals to the same
	// canonical bytes, so its proposal digest and manifest stay unchanged.
	var stored proposal
	if err := json.Unmarshal([]byte(`{"title":"Receipt parser.","brief":"Parse it.","inputSpec":"object","outputSpec":"string","cutoffAt":"2026-12-20T00:00:00Z","prize":{"amountAtomic":"1000000"},"scoring":{"objective":"code-score","runtimes":["javascript"],"examples":null}}`), &stored); err != nil {
		t.Fatal(err)
	}
	again, err := normalizeJSON(canonical(stored))
	if err != nil {
		t.Fatal(err)
	}
	if string(again) != string(legacy) {
		t.Fatalf("legacy round-trip changed proposal bytes:\n got %s\nwant %s", again, legacy)
	}
	chosen := base
	chosen.Artwork = "json-keys"
	withArtwork, err := normalizeJSON(canonical(chosen))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(withArtwork), `"artwork":"json-keys"`) {
		t.Fatalf("chosen artwork missing from proposal bytes: %s", withArtwork)
	}
	if hash(withArtwork) == hash(legacy) {
		t.Fatal("artwork choice must bind to its own revision digest")
	}
	// A newly uploaded creator image binds the same way through artworkUrl,
	// while the legacy (both fields empty) bytes above stay unchanged.
	cloud := base
	cloud.ArtworkURL = "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/10000000-0000-4000-8000-000000000001/" + strings.Repeat("a", 64) + ".png"
	withCloudArtwork, err := normalizeJSON(canonical(cloud))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(withCloudArtwork), `"artworkUrl":"https://res.cloudinary.com/testcloud/`) {
		t.Fatalf("uploaded artworkUrl missing from proposal bytes: %s", withCloudArtwork)
	}
	if hash(withCloudArtwork) == hash(legacy) || hash(withCloudArtwork) == hash(withArtwork) {
		t.Fatal("artworkUrl choice must bind to its own revision digest")
	}
	// The manifest struct is untouched by artwork: its canonical bytes never
	// carry the field, so settled-round manifest hashes are unaffected.
	manifestBytes := canonical(manifest{Draft: "d", Proposal: hash(legacy)})
	if strings.Contains(string(manifestBytes), "artwork") {
		t.Fatalf("artwork leaked into manifest bytes: %s", manifestBytes)
	}
}

func TestChallengeTypesExposeArtworkOptions(t *testing.T) {
	engine := New(nil, Config{}, nil)
	request := httptest.NewRequest(http.MethodGet, "/v1/challenge-types", nil)
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("challenge-types: got %d %s", response.Code, response.Body.String())
	}
	body := response.Body.String()
	for _, option := range artworkOptions {
		if !strings.Contains(body, `"id":"`+option.ID+`"`) || !strings.Contains(body, `"preview":"`+option.Preview+`"`) {
			t.Errorf("challenge-types missing artwork option %q in %s", option.ID, body)
		}
	}
}
