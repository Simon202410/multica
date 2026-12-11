package gitbranch

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestReviewAndMergeMultipleTargets(t *testing.T) {
	ctx := context.Background()
	dir := newTestRepo(t)
	source := "agent/delivery"
	commitOn(t, dir, source, "new.txt", "delivered")
	recordDelivery(t, dir, source)
	testGit(t, dir, "branch", "release/next")
	for _, target := range []string{"main", "release/next"} {
		review, err := ReviewTarget(ctx, dir, source, target)
		if err != nil || review.State != StatePending || review.FilesTotal != 1 {
			t.Fatal(review, err)
		}
		result := MergeIntoTarget(ctx, dir, source, target, review.Commit, review.TargetCommit)
		if !result.OK {
			t.Fatal(result)
		}
		review, err = ReviewTarget(ctx, dir, source, target)
		if err != nil || review.State != StateMerged {
			t.Fatal(review, err)
		}
	}
	branches, err := List(ctx, dir)
	if err != nil || len(branches) != 1 || !slices.Equal(branches[0].MergedTargets, []string{"main", "release/next"}) {
		t.Fatal(branches, err)
	}
	if got := strings.TrimSpace(testGit(t, dir, "branch", "--show-current")); got != "main" {
		t.Fatal(got)
	}
	if got := testGit(t, dir, "worktree", "list", "--porcelain"); strings.Count(got, "worktree ") != 1 {
		t.Fatal(got)
	}
}

func TestTargetConflictAndChangedTargetDoNotLand(t *testing.T) {
	ctx := context.Background()
	dir := newTestRepo(t)
	commitOn(t, dir, "source", "README.md", "source")
	commitOn(t, dir, "release", "README.md", "release")
	review, err := ReviewTarget(ctx, dir, "source", "release")
	if err != nil {
		t.Fatal(err)
	}
	before := testGit(t, dir, "rev-parse", "HEAD")
	if got := MergeIntoTarget(ctx, dir, "source", "release", review.Commit, review.TargetCommit); got.OK || got.Reason != ReasonConflict {
		t.Fatal(got)
	}
	if got := testGit(t, dir, "rev-parse", "HEAD"); got != before {
		t.Fatal(got)
	}
	if got := strings.TrimSpace(testGit(t, dir, "rev-parse", "release")); got != review.TargetCommit {
		t.Fatal(got)
	}
	checkout := filepath.Join(t.TempDir(), "release")
	testGit(t, dir, "worktree", "add", checkout, "release")
	testGit(t, checkout, "commit", "--allow-empty", "-m", "move target")
	if got := MergeIntoTarget(ctx, dir, "source", "release", review.Commit, review.TargetCommit); got.Reason != "stale_review" {
		t.Fatal(got)
	}
	commitOn(t, dir, "topic", "work.txt", "work")
	review, err = ReviewTarget(ctx, dir, "topic", "release")
	if err != nil {
		t.Fatal(err)
	}
	if got := MergeIntoTarget(ctx, dir, "topic", "release", review.Commit, review.TargetCommit); !got.OK {
		t.Fatal(got)
	}
	if data, err := os.ReadFile(filepath.Join(checkout, "work.txt")); err != nil || string(data) != "work" {
		t.Fatal(err, string(data))
	}
}
