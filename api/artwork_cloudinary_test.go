package api

import (
	"bytes"
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

func testPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x % 256), G: uint8(y % 256), B: 128, A: 255})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestValidatePNGRejectsNonPNGAndOutOfRange(t *testing.T) {
	valid := testPNG(t, 64, 32)
	got, err := validatePNG(valid)
	if err != nil || got.Width != 64 || got.Height != 32 {
		t.Fatalf("valid PNG: got %+v err %v", got, err)
	}
	for name, data := range map[string][]byte{
		"text":            []byte("not a png at all, despite the name"),
		"truncated":       append(append([]byte{}, pngSignature...), []byte("garbage")...),
		"too small":       testPNG(t, 8, 8),
		"too wide":        testPNG(t, 4097, 16),
		"renamed jpeg":    append([]byte{0xff, 0xd8, 0xff, 0xe0}, valid[4:]...),
		"oversized slice": append(append([]byte{}, pngSignature...), make([]byte, maxArtworkBytes)...),
	} {
		if _, err := validatePNG(data); err == nil {
			t.Errorf("%s: accepted invalid PNG", name)
		}
	}
}

func TestCloudinarySignaturePinsSortedDigest(t *testing.T) {
	draft := "10000000-0000-4000-8000-000000000001"
	content := strings.Repeat("a", 64)
	expectedRaw := "overwrite=false&public_id=bounty-artwork/v1/" + draft + "/" + content + "&timestamp=1234567890test-secret"
	sum := sha1.Sum([]byte(expectedRaw))
	want := hex.EncodeToString(sum[:])
	got := cloudinarySignature(map[string]string{
		"timestamp": "1234567890", "public_id": artworkPublicID(draft, content), "overwrite": "false",
	}, "test-secret")
	if got != want {
		t.Fatalf("signature\n got %s\nwant %s", got, want)
	}
	if artworkPublicID(draft, content) != "bounty-artwork/v1/"+draft+"/"+content ||
		artworkPublicID("20000000-0000-4000-8000-000000000002", content) == artworkPublicID(draft, content) {
		t.Fatal("public ID must be server-derived and bound to the draft")
	}
}

func TestParseCloudinaryArtworkURLAcceptsOnlyVersionedHTTPSPNG(t *testing.T) {
	draft := "10000000-0000-4000-8000-000000000001"
	content := strings.Repeat("a", 64)
	valid := "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png"
	ref, ok := parseCloudinaryArtworkURL(valid)
	if !ok || ref.Cloud != "testcloud" || ref.Version != 42 || ref.PublicID != "bounty-artwork/v1/"+draft+"/"+content {
		t.Fatalf("valid URL rejected: %+v ok=%v", ref, ok)
	}
	for _, bad := range []string{
		"",
		"http://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png",
		"https://example.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png",
		"https://res.cloudinary.com/testcloud/image/upload/bounty-artwork/v1/" + draft + "/" + content + ".png",
		"https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".jpg",
		"https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png?sig=1",
		"https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/../" + content + ".png",
		"https://res.cloudinary.com/testcloud/image/upload/v0/bounty-artwork/v1/" + draft + "/" + content + ".png",
		"https://user@res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png",
		"https://res.cloudinary.com/TestCloud/image/upload/v42/bounty-artwork/v1/" + draft + "/" + content + ".png",
	} {
		if _, ok := parseCloudinaryArtworkURL(bad); ok {
			t.Errorf("accepted invalid artwork URL %q", bad)
		}
	}
}

func TestChallengeTypesReportsCloudinaryCapabilityWithoutSecrets(t *testing.T) {
	secret := "do-not-leak-this-secret-value"
	apiKey := "123456789012345"
	cases := []struct {
		name string
		cfg  Config
		want string
	}{
		{"disabled by default", Config{}, `"enabled":false`},
		{"enabled when configured", Config{CloudinaryCloudName: "testcloud", CloudinaryAPIKey: apiKey, CloudinaryAPISecret: secret}, `"enabled":true`},
	}
	for _, tc := range cases {
		engine := New(nil, tc.cfg, nil)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/challenge-types", nil))
		body := rec.Body.String()
		if rec.Code != http.StatusOK || !strings.Contains(body, tc.want) ||
			!strings.Contains(body, `"artworkCloudinaryUpload"`) || !strings.Contains(body, `"accept":"image/png"`) ||
			!strings.Contains(body, `"field":"file"`) || !strings.Contains(body, `"overwrite":false`) {
			t.Errorf("%s: bad capability payload: %d %s", tc.name, rec.Code, body)
		}
		if strings.Contains(body, secret) || strings.Contains(body, apiKey) {
			t.Errorf("%s: capability payload leaked a credential: %s", tc.name, body)
		}
	}
}

func TestArtworkUploadRejectsAnonymousBeforeDatabase(t *testing.T) {
	engine := New(nil, Config{CloudinaryCloudName: "testcloud", CloudinaryAPIKey: "k", CloudinaryAPISecret: "s"}, nil)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, _ := writer.CreateFormFile("file", "artwork.png")
	part.Write(testPNG(t, 64, 32))
	writer.Close()
	req := httptest.NewRequest(http.MethodPost, "/v1/bounty-drafts/10000000-0000-4000-8000-000000000001/artwork-upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "DRAFT_ACCESS_DENIED") {
		t.Fatalf("anonymous upload: got %d %s", rec.Code, rec.Body.String())
	}
}

// fakeCloudinary verifies the signed fixed parameters exactly as the real
// image/upload endpoint would, then returns a versioned CDN reference.
func fakeCloudinary(t *testing.T, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodPost {
			t.Errorf("cloudinary method = %s", r.Method)
			http.Error(w, "method", 400)
			return
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("cloudinary multipart: %v", err)
			http.Error(w, "multipart", 400)
			return
		}
		params := map[string]string{
			"overwrite": r.FormValue("overwrite"), "public_id": r.FormValue("public_id"), "timestamp": r.FormValue("timestamp"),
		}
		if params["overwrite"] != "false" || r.FormValue("api_key") != "123456789012345" ||
			r.FormValue("signature") != cloudinarySignature(params, "test-secret-value") {
			t.Errorf("cloudinary signed params rejected: overwrite=%q api_key=%q", params["overwrite"], r.FormValue("api_key"))
			http.Error(w, "bad signature", 400)
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			t.Errorf("cloudinary file field: %v", err)
			http.Error(w, "file", 400)
			return
		}
		defer file.Close()
		data, _ := io.ReadAll(file)
		cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || format != "png" {
			t.Errorf("cloudinary received a non-PNG file")
			http.Error(w, "png", 400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{
			"secure_url": fmt.Sprintf("https://res.cloudinary.com/testcloud/image/upload/v42/%s.png", params["public_id"]),
			"public_id":  params["public_id"], "version": 42,
			"width": cfg.Width, "height": cfg.Height, "bytes": len(data),
			"format": "png", "resource_type": "image",
		})
	}))
}

func doJSON(t *testing.T, engine http.Handler, method, path, token, payload string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("%s %s: non-JSON %d %s", method, path, rec.Code, rec.Body.String())
	}
	return rec.Code, out
}

func doUpload(t *testing.T, engine http.Handler, draft, token string, data []byte) (int, map[string]any) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", "creator-image.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/v1/bounty-drafts/"+draft+"/artwork-upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("upload: non-JSON %d %s", rec.Code, rec.Body.String())
	}
	return rec.Code, out
}

func proposalJSON(artwork, artworkURL string) string {
	cutoff := time.Now().AddDate(0, 0, 30).Truncate(time.Second).UTC().Format(time.RFC3339)
	p := map[string]any{
		"title": "Receipt parser.", "brief": "Parse it.", "inputSpec": "object", "outputSpec": "string",
		"cutoffAt": cutoff, "prize": map[string]any{"amountAtomic": "1000000"},
		"scoring": map[string]any{"objective": "code-score", "runtimes": []string{"javascript"}, "examples": []any{map[string]any{"input": nil, "output": nil}}},
	}
	if artwork != "" {
		p["artwork"] = artwork
	}
	if artworkURL != "" {
		p["artworkUrl"] = artworkURL
	}
	b, _ := json.Marshal(p)
	return string(b)
}

func TestCloudinaryArtworkUploadAuthenticatedDisposableDB(t *testing.T) {
	dsn := os.Getenv("ARENA_ARTWORK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set ARENA_ARTWORK_TEST_DATABASE_URL against a disposable database with db/001_arena.sql and db/003_cloudinary_artwork.sql applied")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Ping(); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	cloud := fakeCloudinary(t, &calls)
	defer cloud.Close()
	engine := New(db, Config{
		OperatorToken:       strings.Repeat("o", 32),
		CloudinaryCloudName: "testcloud", CloudinaryAPIKey: "123456789012345",
		CloudinaryAPISecret: "test-secret-value", CloudinaryUploadURL: cloud.URL,
	}, nil)

	wallet := "g1d64tmsnhfyts39eq6nt7893ws85jr94vs5rpm6"
	mkDraft := func(creator string) (string, string) {
		code, out := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts", "", fmt.Sprintf(`{"creatorAddress":%q}`, creator))
		if code != 201 {
			t.Fatalf("create draft: %d %v", code, out)
		}
		return out["draftId"].(string), out["accessToken"].(string)
	}
	draft1, token1 := mkDraft(wallet)
	draft2, token2 := mkDraft(wallet)
	pngBytes := testPNG(t, 160, 96)

	if code, out := doUpload(t, engine, draft1, "", pngBytes); code != 403 {
		t.Fatalf("anonymous upload: %d %v", code, out)
	}
	if code, out := doUpload(t, engine, draft1, token2, pngBytes); code != 403 {
		t.Fatalf("other draft's token upload: %d %v", code, out)
	}
	if calls.Load() != 0 {
		t.Fatalf("rejected uploads reached Cloudinary %d times", calls.Load())
	}

	code, out := doUpload(t, engine, draft1, token1, pngBytes)
	if code != 201 {
		t.Fatalf("authenticated upload: %d %v", code, out)
	}
	artworkURL1, _ := out["artworkUrl"].(string)
	wantPublic := artworkPublicID(draft1, hash(pngBytes))
	wantURL := "https://res.cloudinary.com/testcloud/image/upload/v42/" + wantPublic + ".png"
	if out["publicId"] != wantPublic || artworkURL1 != wantURL || out["width"] != float64(160) || out["height"] != float64(96) || calls.Load() != 1 {
		t.Fatalf("unexpected upload response: %v calls=%d", out, calls.Load())
	}
	if strings.Contains(fmt.Sprint(out), "test-secret-value") || strings.Contains(fmt.Sprint(out), "123456789012345") {
		t.Fatal("upload response leaked a Cloudinary credential")
	}

	code, replay := doUpload(t, engine, draft1, token1, pngBytes)
	if code != 200 || replay["artworkUrl"] != artworkURL1 || replay["idempotent"] != true || calls.Load() != 1 {
		t.Fatalf("idempotent replay: %d %v calls=%d", code, replay, calls.Load())
	}

	code, out = doUpload(t, engine, draft2, token2, pngBytes)
	if code != 201 {
		t.Fatalf("second draft upload: %d %v", code, out)
	}
	artworkURL2, _ := out["artworkUrl"].(string)
	if artworkURL2 == artworkURL1 || calls.Load() != 2 {
		t.Fatalf("second draft must get its own namespaced object: %v calls=%d", out, calls.Load())
	}

	if code, out := doUpload(t, engine, draft1, token1, []byte("fake png bytes")); code != 422 || calls.Load() != 2 {
		t.Fatalf("invalid PNG: %d %v calls=%d", code, out, calls.Load())
	}

	// Ownership: another draft's validated URL and any free-form URL are refused.
	for name, url := range map[string]string{
		"other draft":   artworkURL2,
		"free-form URL": "https://res.cloudinary.com/testcloud/image/upload/v42/bounty-artwork/v1/" + draft1 + "/" + strings.Repeat("b", 64) + ".png",
		"external host": "https://example.com/artwork.png",
	} {
		if code, out := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts/"+draft1+"/revisions", token1, proposalJSON("", url)); code != 422 {
			t.Errorf("%s revision: got %d %v", name, code, out)
		}
	}
	if code, out := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts/"+draft1+"/revisions", token1, proposalJSON("receipt-parser", artworkURL1)); code != 422 {
		t.Errorf("bundled ID plus artworkUrl together: got %d %v", code, out)
	}

	code, legacy := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts/"+draft1+"/revisions", token1, proposalJSON("", ""))
	if code != 201 {
		t.Fatalf("legacy revision: %d %v", code, legacy)
	}
	code, withCloud := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts/"+draft1+"/revisions", token1, proposalJSON("", artworkURL1))
	if code != 201 || withCloud["proposalSha256"] == legacy["proposalSha256"] {
		t.Fatalf("artworkUrl revision must bind a new digest: %d %v (legacy %v)", code, withCloud, legacy)
	}
	code, bundled := doJSON(t, engine, http.MethodPost, "/v1/bounty-drafts/"+draft1+"/revisions", token1, proposalJSON("receipt-parser", ""))
	if code != 201 || bundled["proposalSha256"] == legacy["proposalSha256"] || bundled["proposalSha256"] == withCloud["proposalSha256"] {
		t.Fatalf("bundled fallback revision: %d %v", code, bundled)
	}
}
