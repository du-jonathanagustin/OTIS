package arkcompat_test

import (
	"context"
	"testing"

	"github.com/defenseunicorns/ark/framework/go/pkg/identity"
)

func TestResolveRolePriorityAndTies(t *testing.T) {
	cfg := &identity.RoleConfig{DefaultRole: "fallback", Roles: map[string]identity.RoleDefinition{
		"low":   {Groups: []string{"/low"}, Priority: 0},
		"alpha": {Groups: []string{"/a"}, Priority: 5},
		"zeta":  {Groups: []string{"/z"}, Priority: 5},
		"high":  {Groups: []string{"/h"}, Priority: 6},
	}}
	cases := []struct {
		name   string
		groups []string
		want   string
	}{
		{"empty", nil, "fallback"},
		{"unmatched", []string{"/x/a"}, "fallback"},
		{"lowest priority", []string{"/low"}, "low"},
		{"higher priority", []string{"/a", "/h"}, "high"},
		{"equal priority uses name", []string{"/z", "/a"}, "alpha"},
		{"case sensitive", []string{"/A"}, "fallback"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for i := 0; i < 30; i++ {
				if got := cfg.ResolveRole(tc.groups); got != tc.want {
					t.Fatalf("ResolveRole(%v) = %q, want %q", tc.groups, got, tc.want)
				}
			}
		})
	}
}

func TestCurrentIdentityAndExactGroups(t *testing.T) {
	ctx := context.Background()
	if got := identity.Current(ctx); got.Username != "unknown" || got.Role != "user" || got.Subject != "" {
		t.Fatalf("missing identity fallback = %+v", got)
	}
	var absent *identity.Identity
	if absent.HasGroup("/ops/admin") {
		t.Fatal("nil identity has group")
	}
	original := &identity.Identity{Subject: "subject", Username: "alice", Role: "operator", Groups: []string{"/ops/admin"}}
	ctx = identity.NewContext(ctx, original)
	got := identity.Current(ctx)
	if got.Subject != original.Subject || got.Username != original.Username || got.Role != original.Role {
		t.Fatalf("current identity = %+v", got)
	}
	if !got.HasGroup("/ops/admin") || got.HasGroup("admin") || got.HasGroup("/other/admin") || got.HasGroup("") {
		t.Fatalf("group membership must be exact: %+v", got.Groups)
	}
	got.Groups[0] = "/changed"
	if original.Groups[0] != "/ops/admin" {
		t.Fatal("identity.Current aliased context groups")
	}
}
