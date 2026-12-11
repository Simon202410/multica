package gitbranch

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInspectAndPullUpstream(t *testing.T) {
	ctx := context.Background()
	origin := newTestRepo(t)
	if state, err := InspectUpstream(ctx, origin, true); err != nil || state != nil {
		t.Fatal(state, err)
	}
	dir := t.TempDir()
	testGit(t, dir, "clone", origin, ".")
	commitFile := func(folder, name, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(folder, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
		testGit(t, folder, "add", name)
		testGit(t, folder, "commit", "-m", name)
	}
	inspect := func() Upstream {
		t.Helper()
		up, err := InspectUpstream(ctx, dir, true)
		if err != nil || up == nil {
			t.Fatal(up, err)
		}
		return *up
	}
	commitFile(origin, "recipe.txt", "first")
	review := inspect()
	if review.Behind != 1 || review.Upstream != "origin/main" {
		t.Fatal(review)
	}
	if got := PullUpstream(ctx, dir, review); !got.OK {
		t.Fatal(got)
	}
	if inspect().Behind != 0 {
		t.Fatal("still behind after fast-forward")
	}
	commitFile(origin, "recipe.txt", "upstream")
	review = inspect()
	commitFile(dir, "recipe.txt", "local")
	if got := PullUpstream(ctx, dir, review); got.Reason != "stale_review" {
		t.Fatal(got)
	}
	review = inspect()
	if got := PullUpstream(ctx, dir, review); got.Reason != ReasonConflict || !strings.Contains(strings.Join(got.Paths, " "), "recipe.txt") {
		t.Fatal(got)
	}
	if got := strings.TrimSpace(testGit(t, dir, "rev-parse", "HEAD")); got != review.LocalCommit {
		t.Fatal(got)
	}
	if status := testGit(t, dir, "status", "--porcelain"); status != "" {
		t.Fatal(status)
	}
}
