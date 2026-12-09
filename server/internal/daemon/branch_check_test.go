package daemon

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// These tests drive real git repositories: the whole question "is this branch
// merged?" is answered by git, and a stub would only re-assert what this code
// already assumes about it.

func testGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=test", "GIT_AUTHOR_EMAIL=test@example.com",
		"GIT_COMMITTER_NAME=test", "GIT_COMMITTER_EMAIL=test@example.com",
		"GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_SYSTEM=/dev/null",
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

// newTestRepo creates a repository whose HEAD is main with one commit.
func newTestRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not available")
	}
	dir := t.TempDir()
	testGit(t, dir, "init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("base\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "base")
	return dir
}

// commitOn creates branch from HEAD, adds one file, and commits.
func commitOn(t *testing.T, dir, branch, file, content string) {
	t.Helper()
	testGit(t, dir, "checkout", "-q", "-b", branch)
	if err := os.WriteFile(filepath.Join(dir, file), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "work on "+branch)
	testGit(t, dir, "checkout", "-q", "main")
}

func TestInspectDeliveredBranchReportsMergedWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/done", "done.txt", "done\n")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/done")

	got, ok := inspectDeliveredBranch(context.Background(), dir, "agent/x/done")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.state != branchStateMerged || got.mergedInto != "main" {
		t.Fatalf("got %+v, want merged into main", got)
	}
}

func TestInspectDeliveredBranchReportsOutstandingWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pending", "pending.txt", "pending\n")

	got, ok := inspectDeliveredBranch(context.Background(), dir, "agent/x/pending")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.state != branchStatePending {
		t.Fatalf("got %+v, want pending", got)
	}
}

func TestInspectDeliveredBranchReportsDeletedBranchAsMissing(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/gone", "gone.txt", "gone\n")
	testGit(t, dir, "branch", "-D", "agent/x/gone")

	got, ok := inspectDeliveredBranch(context.Background(), dir, "agent/x/gone")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.state != branchStateMissing {
		t.Fatalf("got %+v, want missing", got)
	}
}

// A squash merge rewrites the commits, so ancestry is false forever. Reporting
// that as outstanding would show the user a merge they already made.
func TestInspectDeliveredBranchRecognizesSquashMergedWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/squashed", "squashed.txt", "squashed\n")
	testGit(t, dir, "merge", "-q", "--squash", "agent/x/squashed")
	testGit(t, dir, "commit", "-q", "-m", "squash agent/x/squashed")

	got, ok := inspectDeliveredBranch(context.Background(), dir, "agent/x/squashed")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.state != branchStateUnknown || got.mergedInto != "main" {
		t.Fatalf("got %+v, want unknown with main named", got)
	}
}

// The user may have switched away from the branch they merge into, so the
// remote's default branch counts as a target too.
func TestInspectDeliveredBranchComparesAgainstOriginDefault(t *testing.T) {
	origin := newTestRepo(t)
	clone := t.TempDir()
	testGit(t, filepath.Dir(clone), "clone", "-q", origin, clone)

	// Deliver on a branch in the clone, merge it into origin/main from the
	// origin itself, then fetch so only the remote-tracking ref has the merge.
	testGit(t, clone, "checkout", "-q", "-b", "agent/x/remote")
	if err := os.WriteFile(filepath.Join(clone, "remote.txt"), []byte("remote\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, clone, "add", ".")
	testGit(t, clone, "commit", "-q", "-m", "work")
	testGit(t, clone, "push", "-q", "origin", "agent/x/remote:agent/x/remote")
	// Stay checked out somewhere that does NOT contain the work, then let the
	// remote receive the merge. Only the remote-tracking ref can answer now.
	testGit(t, clone, "checkout", "-q", "-b", "unrelated", "main")
	testGit(t, origin, "merge", "-q", "--ff-only", "agent/x/remote")
	testGit(t, clone, "fetch", "-q", "origin")
	testGit(t, clone, "remote", "set-head", "origin", "main")

	got, ok := inspectDeliveredBranch(context.Background(), clone, "agent/x/remote")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.state != branchStateMerged || got.mergedInto != "main" {
		t.Fatalf("got %+v, want merged into main via origin", got)
	}
}

// An unanswered question is not an observation: these must not be reported as
// merged, pending or missing.
func TestInspectDeliveredBranchDeclinesWithoutARepository(t *testing.T) {
	cases := []struct {
		name string
		path string
	}{
		{"missing path", filepath.Join(t.TempDir(), "nope")},
		{"relative path", "relative/dir"},
		{"not a repository", t.TempDir()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, ok := inspectDeliveredBranch(context.Background(), tc.path, "agent/x/branch"); ok {
				t.Fatalf("%s: expected the inspection to decline, got an observation", tc.name)
			}
		})
	}
}
