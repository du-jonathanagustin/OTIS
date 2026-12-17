package service

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/defenseunicorns/ark/framework/go/pkg/identity"
	"github.com/defenseunicorns/generated-app/ent"
	appv1 "github.com/defenseunicorns/generated-app/gen/app/v1"
)

func TestPreparationRollbackLogging(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	dsn := "file:" + filepath.Join(t.TempDir(), "preparation.db") + "?_pragma=foreign_keys(1)"
	db := sourceTestDB(t, dsn)
	s := NewDraftService(db)
	ctx := context.Background()
	owner := identity.NewContext(ctx, &identity.Identity{Subject: "alpha"})
	if _, err := db.MessageRecord.Create().SetSourceMessageID("one").SetRawText("raw").SetProvenance("fictional").Save(ctx); err != nil {
		t.Fatal(err)
	}
	save := func() error {
		_, err := s.SavePreparation(owner, connect.NewRequest(&appv1.SavePreparationRequest{SourceMessageId: "one", FieldsJson: "{}"}))
		return err
	}
	if err := save(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	if strings.Contains(logs.String(), "preparation transaction rollback failed") {
		t.Fatalf("successful commit produced rollback warning: %s", logs.String())
	}
	db.AcknowledgementActivity.Use(func(next ent.Mutator) ent.Mutator {
		return ent.MutateFunc(func(context.Context, ent.Mutation) (ent.Value, error) {
			return nil, errors.New("audit storage unavailable")
		})
	})
	if err := save(); err == nil {
		t.Fatal("expected audit failure")
	}
	if strings.Contains(logs.String(), "preparation transaction rollback failed") {
		t.Fatalf("successful rollback produced warning: %s", logs.String())
	}
}
