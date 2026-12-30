package gitbranch

import (
	"context"
	"os/exec"
	"testing"
)

func TestAutoMergeLocalGitConfig(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	repo := t.TempDir()
	cmd := exec.Command("git", "init", repo)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, out)
	}

	if !AutoMergeEnabled(ctx, repo) {
		t.Fatal("AutoMergeEnabled default = false, want true")
	}
	if err := SetAutoMerge(ctx, repo, false); err != nil {
		t.Fatalf("SetAutoMerge(false): %v", err)
	}
	if AutoMergeEnabled(ctx, repo) {
		t.Fatal("AutoMergeEnabled after false = true, want false")
	}
	if err := SetAutoMerge(ctx, repo, true); err != nil {
		t.Fatalf("SetAutoMerge(true): %v", err)
	}
	if !AutoMergeEnabled(ctx, repo) {
		t.Fatal("AutoMergeEnabled after true = false, want true")
	}

	nonRepo := t.TempDir()
	if err := SetAutoMerge(ctx, nonRepo, false); err == nil {
		t.Fatal("SetAutoMerge on non-repo = nil, want error")
	}
}
