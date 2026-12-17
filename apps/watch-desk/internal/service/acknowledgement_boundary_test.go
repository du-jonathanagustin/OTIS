package service

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/defenseunicorns/ark/framework/go/pkg/identity"
	appv1 "github.com/defenseunicorns/generated-app/gen/app/v1"
)

func TestAcknowledgementInputBoundaries(t *testing.T) {
	dsn := "file:" + filepath.Join(t.TempDir(), "ack.db") + "?_pragma=foreign_keys(1)"
	db := sourceTestDB(t, dsn)
	defer db.Close()
	ctx := context.Background()
	if _, err := db.MessageRecord.Create().SetSourceMessageID("one").SetRawText("raw").SetProvenance("fictional").Save(ctx); err != nil {
		t.Fatal(err)
	}
	owner := identity.NewContext(ctx, &identity.Identity{Subject: "alpha"})
	s := NewDraftService(db)
	cases := []struct {
		name, note, occurred string
		wantErr              bool
	}{
		{"ordinary", "ABC", "", false},
		{"at rune limit", strings.Repeat("é", 2000), "", false},
		{"over rune limit", strings.Repeat("é", 2001), "", true},
		{"invalid UTF-8", string([]byte{0xff}), "", true},
		{"leading control", "\x00ABC", "", true},
		{"later control", "A\x00BC", "", true},
		{"format character", "A\u200bB", "", true},
		{"year one", "", "0001-01-01T00:00:00Z", false},
		{"year zero", "", "0000-01-01T00:00:00Z", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := s.RecordAcknowledgement(owner, connect.NewRequest(&appv1.RecordAcknowledgementRequest{
				SourceMessageId: "one", Note: tc.note, OccurredAt: tc.occurred,
			}))
			if tc.wantErr {
				if connect.CodeOf(err) != connect.CodeInvalidArgument {
					t.Fatalf("expected invalid argument, got %v", err)
				}
			} else if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}
