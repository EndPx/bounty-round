package api

import (
	"strings"
	"testing"
)

func TestRuntimeBindingFailsClosed(t *testing.T) {
	pinned := strings.Repeat("a", 64)
	other := strings.Repeat("b", 64)
	s := Server{cfg: Config{RuntimeDigest: pinned}}
	for _, check := range []struct {
		reported, frozen string
		want             bool
	}{{pinned, pinned, true}, {"", pinned, false}, {other, pinned, false}, {pinned, other, false}} {
		if s.validRuntime(check.reported, check.frozen) != check.want {
			t.Fatalf("unexpected runtime binding for %q %q", check.reported, check.frozen)
		}
	}
	fixture := Server{}
	if !fixture.validRuntime("", fixture.runtimeDigest()) || fixture.validRuntime(pinned, fixture.runtimeDigest()) || fixture.validRuntime("", pinned) {
		t.Fatal("fixture reports must never authorize a pinned runtime")
	}
}
