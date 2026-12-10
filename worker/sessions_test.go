package worker

import (
	"context"
	"io"
	"strings"
	"testing"
)

func TestDeepSeekRequestBoundary(t *testing.T) {
	t.Setenv("DEEPSEEK_MODEL", "deepseek-flash")
	t.Setenv("DEEPSEEK_API_KEY", "synthetic")
	cfg, err := LoadDeepSeekConfig()
	if err != nil {
		t.Fatal(err)
	}
	public := PublicChallenge{Title: "Receipt parser fixture"}
	var bodies []string
	for _, session := range []string{"composer", "tester"} {
		req, err := cfg.NewRequest(context.Background(), session, public)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(req.Body)
		req.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if req.URL.String() != DeepSeekBaseURL+"/chat/completions" || !strings.Contains(string(b), public.Title) || !strings.HasPrefix(req.Header.Get("Authorization"), "Bearer ") {
			t.Fatal("unexpected provider request")
		}
		bodies = append(bodies, string(b))
	}
	if bodies[0] == bodies[1] {
		t.Fatal("model sessions must use distinct instructions")
	}
}
