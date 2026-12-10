package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPrivateDemoRejectsRunnerExecutionCredentialBeforeLedgerAccess(t *testing.T) {
	engine := New(nil, Config{PrivateDemo: true, OperatorToken: strings.Repeat("a", 32), RunnerToken: strings.Repeat("b", 32)}, nil)
	for _, path := range []string{"/v1/bounty-drafts", "/v1/bounties/local/entry-artifacts", "/v1/receipts"} {
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		request.Header.Set("Authorization", "Bearer "+strings.Repeat("c", 32))
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, request)
		if response.Code != http.StatusForbidden || !strings.Contains(response.Body.String(), "PLATFORM_ACCESS_DENIED") {
			t.Fatalf("%s accepted a non-platform credential: %d %s", path, response.Code, response.Body.String())
		}
	}
}

func TestAtomicAmount(t *testing.T) {
	for _, s := range []string{"1", "1000000", "9223372036854775807"} {
		if _, ok := amount(s); !ok {
			t.Errorf("rejected valid atomic amount %q", s)
		}
	}
	for _, s := range []string{"", "0", "-1", "+1", "01", "1.0", "1e6", " 1", "9223372036854775808"} {
		if _, ok := amount(s); ok {
			t.Errorf("accepted invalid atomic amount %q", s)
		}
	}
}
