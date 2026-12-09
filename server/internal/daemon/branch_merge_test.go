package daemon

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The merge is the one place Multica writes into the member's working copy, so
// these run against real repositories and assert the repository state, not just
// the returned reason: a "failed" that left a half-merged tree would be worse
// than not merging at all.

func headSHA(t *testing.T, dir string) string {
	t.Helper()
	return strings.TrimSpace(testGit(t, dir, "rev-parse", "HEAD"))
}

func TestMergeBranchIntoHeadFastForwardsCleanHistory(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	before := headSHA(t, dir)

	outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/pricing")

	if outcome.status != "merged" || outcome.reason != mergeReasonMerged {
		t.Fatalf("outcome = %+v, want a merge", outcome)
	}
	after := headSHA(t, dir)
	if after == before {
		t.Fatal("HEAD did not move; nothing was merged")
	}
	if outcome.commit != after {
		t.Fatalf("reported commit %q, want HEAD %q", outcome.commit, after)
	}
	// Fast-forward: the branch tip IS the new HEAD, no merge commit.
	if _, err := gitQuery(context.Background(), dir, "rev-parse", "--verify", "--quiet", "HEAD^2"); err == nil {
		t.Fatal("expected a fast-forward, got a merge commit")
	}
}

func TestMergeBranchIntoHeadCreatesOneCommitWhenHistoryDiverged(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	// The member committed on main after the branch was delivered.
	if err := os.WriteFile(filepath.Join(dir, "notes.md"), []byte("notes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "member work")

	outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/pricing")

	if outcome.status != "merged" {
		t.Fatalf("outcome = %+v, want a merge", outcome)
	}
	if _, err := gitQuery(context.Background(), dir, "rev-parse", "--verify", "--quiet", "HEAD^2"); err != nil {
		t.Fatal("expected a merge commit for diverged history")
	}
	// The member's own work survives.
	if _, err := os.Stat(filepath.Join(dir, "notes.md")); err != nil {
		t.Fatalf("member's file disappeared: %v", err)
	}
}

// A merge on top of someone's edits can produce a tree nobody wrote. Anything
// in the working copy — including untracked files — blocks it.
func TestMergeBranchIntoHeadRefusesADirtyWorkingCopy(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	before := headSHA(t, dir)
	if err := os.WriteFile(filepath.Join(dir, "scratch.txt"), []byte("draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/pricing")

	if outcome.status != "failed" || outcome.reason != mergeReasonDirtyTree {
		t.Fatalf("outcome = %+v, want a dirty_tree failure", outcome)
	}
	if !strings.Contains(outcome.message, "scratch.txt") {
		t.Fatalf("message = %q, want it to name the offending path", outcome.message)
	}
	if got := headSHA(t, dir); got != before {
		t.Fatalf("HEAD moved from %s to %s despite the refusal", before, got)
	}
	if _, err := os.Stat(filepath.Join(dir, "scratch.txt")); err != nil {
		t.Fatalf("the member's file was touched: %v", err)
	}
}

// A conflict must leave the repository exactly where it started: no merge
// commit, no MERGE_HEAD, clean status.
func TestMergeBranchIntoHeadRollsBackAConflict(t *testing.T) {
	dir := newTestRepo(t)
	if err := os.WriteFile(filepath.Join(dir, "shared.txt"), []byte("original\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "shared file")

	commitOn(t, dir, "agent/x/shared", "shared.txt", "agent version\n")
	if err := os.WriteFile(filepath.Join(dir, "shared.txt"), []byte("member version\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "member edits the same file")
	before := headSHA(t, dir)

	outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/shared")

	if outcome.status != "failed" || outcome.reason != mergeReasonConflict {
		t.Fatalf("outcome = %+v, want a conflict failure", outcome)
	}
	if got := headSHA(t, dir); got != before {
		t.Fatalf("HEAD moved from %s to %s; the conflict was not rolled back", before, got)
	}
	if status := testGit(t, dir, "status", "--porcelain"); strings.TrimSpace(status) != "" {
		t.Fatalf("working copy is not clean after rollback: %q", status)
	}
	if _, err := os.Stat(filepath.Join(dir, ".git", "MERGE_HEAD")); err == nil {
		t.Fatal("MERGE_HEAD is still present; the merge is still in progress")
	}
	if content, err := os.ReadFile(filepath.Join(dir, "shared.txt")); err != nil || string(content) != "member version\n" {
		t.Fatalf("the member's file was not restored: %q (%v)", content, err)
	}
}

func TestMergeBranchIntoHeadReportsWorkThatIsAlreadyIn(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/shipped", "shipped.txt", "shipped\n")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/shipped")
	// The member merged it and then committed something else, so the branch is
	// an ancestor rather than the tip.
	if err := os.WriteFile(filepath.Join(dir, "later.md"), []byte("later\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "later work")
	before := headSHA(t, dir)

	outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/shipped")

	if outcome.status != "merged" || outcome.reason != mergeReasonAlreadyMerged {
		t.Fatalf("outcome = %+v, want already_merged", outcome)
	}
	if got := headSHA(t, dir); got != before {
		t.Fatalf("HEAD moved from %s to %s for work that was already in", before, got)
	}
}

func TestMergeBranchIntoHeadRefusesWithoutABranchOrACurrentBranch(t *testing.T) {
	t.Run("missing branch", func(t *testing.T) {
		dir := newTestRepo(t)
		outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/never-existed")
		if outcome.status != "failed" || outcome.reason != mergeReasonBranchMissing {
			t.Fatalf("outcome = %+v, want branch_missing", outcome)
		}
	})

	t.Run("detached HEAD", func(t *testing.T) {
		dir := newTestRepo(t)
		commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
		testGit(t, dir, "checkout", "-q", "--detach", "HEAD")
		outcome := mergeBranchIntoHead(context.Background(), dir, "agent/x/pricing")
		if outcome.status != "failed" || outcome.reason != mergeReasonDetachedHead {
			t.Fatalf("outcome = %+v, want detached_head", outcome)
		}
	})
}
