package service

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestBuildFailureRecoveryContextIsBoundedAndRedacted(t *testing.T) {
	source := db.AgentTaskQueue{
		Status:        "failed",
		FailureReason: pgtype.Text{String: "idle_watchdog", Valid: true},
		Error:         pgtype.Text{String: "token=secret-value " + strings.Repeat("x", 3000), Valid: true},
	}
	got := BuildFailureRecoveryContext(source)
	if len(got) > maxRecoveryContextBytes+len("…") {
		t.Fatalf("context length = %d, want bounded", len(got))
	}
	if !strings.Contains(got, "idle_watchdog") || !strings.Contains(got, "[REDACTED") {
		t.Fatalf("context missing diagnosis or redaction: %s", got)
	}
	if strings.Contains(got, "secret-value") {
		t.Fatalf("secret leaked: %s", got)
	}
}

func TestBuildFailureRecoveryContextSkipsCompletedTask(t *testing.T) {
	if got := BuildFailureRecoveryContext(db.AgentTaskQueue{Status: "completed"}); got != "" {
		t.Fatalf("completed context = %q", got)
	}
}
