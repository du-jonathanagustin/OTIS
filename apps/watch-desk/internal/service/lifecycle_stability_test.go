package service

import (
	"testing"
	"time"

	"github.com/defenseunicorns/generated-app/ent"
	"github.com/defenseunicorns/generated-app/internal/sourcedata"
)

func TestSourceLifecycleStableForEqualSortKeys(t *testing.T) {
	at := time.Date(2026, 11, 5, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name       string
		recordedAt *time.Time
	}{{"unknown time", nil}, {"same time", &at}} {
		t.Run(tc.name, func(t *testing.T) {
			m := &ent.MessageRecord{LifecycleEntries: []sourcedata.MessageLifecycleEntry{
				{ID: "same", Milestone: "parsed", RecordedAt: tc.recordedAt, Detail: "first"},
				{ID: "same", Milestone: "parsed", RecordedAt: tc.recordedAt, Detail: "second"},
			}}
			got := sourceLifecycleToProto(m)
			if len(got) != 2 || got[0].Detail != "first" || got[1].Detail != "second" {
				t.Fatalf("equal sort keys must retain source order: %+v", got)
			}
		})
	}
}
