package gitbranch

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The merge is the one place Multica writes into the member's working copy, so
// these assert the repository state, not just the returned reason: a "failed"
// that left a half-merged tree would be worse than not merging at all.

func headSHA(t *testing.T, dir string) string {
	t.Helper()
	return strings.TrimSpace(testGit(t, dir, "rev-parse", "HEAD"))
}

func TestMergeFastForwardsCleanHistory(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	before := headSHA(t, dir)

	result := Merge(context.Background(), dir, "agent/x/pricing")

	if !result.OK || result.Reason != ReasonMerged {
		t.Fatalf("result = %+v, want a merge", result)
	}
	after := headSHA(t, dir)
	if after == before {
		t.Fatal("HEAD did not move; nothing was merged")
	}
	if result.Commit != after {
		t.Fatalf("reported commit %q, want HEAD %q", result.Commit, after)
	}
	// Fast-forward: the branch tip IS the new HEAD, no merge commit.
	if _, err := gitQuery(context.Background(), dir, "rev-parse", "--verify", "--quiet", "HEAD^2"); err == nil {
		t.Fatal("expected a fast-forward, got a merge commit")
	}
}

func TestMergeCreatesOneCommitWhenHistoryDiverged(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	// The member committed on main after the branch was delivered.
	if err := os.WriteFile(filepath.Join(dir, "notes.md"), []byte("notes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "member work")

	result := Merge(context.Background(), dir, "agent/x/pricing")

	if !result.OK {
		t.Fatalf("result = %+v, want a merge", result)
	}
	if _, err := gitQuery(context.Background(), dir, "rev-parse", "--verify", "--quiet", "HEAD^2"); err != nil {
		t.Fatal("expected a merge commit for diverged history")
	}
	if _, err := os.Stat(filepath.Join(dir, "notes.md")); err != nil {
		t.Fatalf("member's file disappeared: %v", err)
	}
}

// A merge on top of someone's edits can produce a tree nobody wrote. Anything in
// the working copy — untracked files included — blocks it.
func TestMergeRefusesADirtyWorkingCopy(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	before := headSHA(t, dir)
	if err := os.WriteFile(filepath.Join(dir, "scratch.txt"), []byte("draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	result := Merge(context.Background(), dir, "agent/x/pricing")

	if result.OK || result.Reason != ReasonDirtyTree {
		t.Fatalf("result = %+v, want a dirty_tree failure", result)
	}
	if !strings.Contains(result.Message, "scratch.txt") {
		t.Fatalf("message = %q, want it to name the offending path", result.Message)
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
func TestMergeRollsBackAConflict(t *testing.T) {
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

	result := Merge(context.Background(), dir, "agent/x/shared")

	if result.OK || result.Reason != ReasonConflict {
		t.Fatalf("result = %+v, want a conflict failure", result)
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

func TestMergeReportsWorkThatIsAlreadyIn(t *testing.T) {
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

	result := Merge(context.Background(), dir, "agent/x/shipped")

	if !result.OK || result.Reason != ReasonAlreadyMerged {
		t.Fatalf("result = %+v, want already_merged", result)
	}
	if got := headSHA(t, dir); got != before {
		t.Fatalf("HEAD moved from %s to %s for work that was already in", before, got)
	}
}

// Git's own lock file is what says another process is working in the folder —
// the daemon committing a task, or the member's own git.
func TestMergeRefusesWhileGitIsBusy(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
	lock, err := lockPath(dir)
	if err != nil {
		t.Fatalf("resolve lock path: %v", err)
	}
	if err := os.WriteFile(lock, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Remove(lock) })

	result := Merge(context.Background(), dir, "agent/x/pricing")

	if result.OK || result.Reason != ReasonBusy {
		t.Fatalf("result = %+v, want busy", result)
	}
}

func TestMergeRefusesWithoutABranchOrACurrentBranch(t *testing.T) {
	t.Run("missing branch", func(t *testing.T) {
		dir := newTestRepo(t)
		result := Merge(context.Background(), dir, "agent/x/never-existed")
		if result.OK || result.Reason != ReasonBranchMissing {
			t.Fatalf("result = %+v, want branch_missing", result)
		}
	})

	t.Run("detached HEAD", func(t *testing.T) {
		dir := newTestRepo(t)
		commitOn(t, dir, "agent/x/pricing", "pricing.txt", "pricing\n")
		testGit(t, dir, "checkout", "-q", "--detach", "HEAD")
		result := Merge(context.Background(), dir, "agent/x/pricing")
		if result.OK || result.Reason != ReasonDetachedHead {
			t.Fatalf("result = %+v, want detached_head", result)
		}
	})

	t.Run("missing folder", func(t *testing.T) {
		result := Merge(context.Background(), filepath.Join(t.TempDir(), "nope"), "agent/x/pricing")
		if result.OK || result.Reason != ReasonPathMissing {
			t.Fatalf("result = %+v, want path_unavailable", result)
		}
	})
}
