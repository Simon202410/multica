package gitbranch

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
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
	// The file may name a directory that does not exist yet ("assets/icon.txt").
	if err := os.MkdirAll(filepath.Dir(filepath.Join(dir, file)), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, file), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "work on "+branch)
	testGit(t, dir, "checkout", "-q", "main")
}

// recordDelivery writes the ownership ref the daemon writes when it hands the
// branch back, which is how List knows the branch came from a run.
func recordDelivery(t *testing.T, dir, branch string) {
	t.Helper()
	tip := strings.TrimSpace(testGit(t, dir, "rev-parse", "refs/heads/"+branch))
	testGit(t, dir, "update-ref", refPrefix+"/"+branch, tip)
}

func TestInspectReportsMergedWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/done", "done.txt", "done\n")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/done")

	got, ok := Inspect(context.Background(), dir, "agent/x/done")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.State != StateMerged || got.MergedInto != "main" {
		t.Fatalf("got %+v, want merged into main", got)
	}
}

func TestInspectReportsOutstandingWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/pending", "pending.txt", "pending\n")

	got, ok := Inspect(context.Background(), dir, "agent/x/pending")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.State != StatePending {
		t.Fatalf("got %+v, want pending", got)
	}
}

func TestInspectReportsDeletedBranchAsMissing(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/gone", "gone.txt", "gone\n")
	testGit(t, dir, "branch", "-D", "agent/x/gone")

	got, ok := Inspect(context.Background(), dir, "agent/x/gone")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.State != StateMissing {
		t.Fatalf("got %+v, want missing", got)
	}
}

// A squash merge rewrites the commits, so ancestry is false forever. Reporting
// that as outstanding would show the member a merge they already made.
func TestInspectRecognizesSquashMergedWork(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/squashed", "squashed.txt", "squashed\n")
	testGit(t, dir, "merge", "-q", "--squash", "agent/x/squashed")
	testGit(t, dir, "commit", "-q", "-m", "squash agent/x/squashed")

	got, ok := Inspect(context.Background(), dir, "agent/x/squashed")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.State != StateUnknown || got.MergedInto != "main" {
		t.Fatalf("got %+v, want unknown with main named", got)
	}
}

// The member may have switched away from the branch they merge into, so the
// remote's default branch counts as a target too.
func TestInspectComparesAgainstOriginDefault(t *testing.T) {
	origin := newTestRepo(t)
	clone := t.TempDir()
	testGit(t, filepath.Dir(clone), "clone", "-q", origin, clone)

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

	got, ok := Inspect(context.Background(), clone, "agent/x/remote")
	if !ok {
		t.Fatal("inspection declined to answer for a real repository")
	}
	if got.State != StateMerged || got.MergedInto != "main" {
		t.Fatalf("got %+v, want merged into main via origin", got)
	}
}

// An unanswered question is not an observation: these must not be reported as
// merged, pending or missing.
func TestInspectDeclinesWithoutARepository(t *testing.T) {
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
			if _, ok := Inspect(context.Background(), tc.path, "agent/x/branch"); ok {
				t.Fatalf("%s: expected the inspection to decline, got an observation", tc.name)
			}
		})
	}
}

// Only branches a run handed back are listed. A member's own branch that happens
// to be named agent/... is theirs, and calling it outstanding work would be
// wrong.
func TestListOnlyReturnsDeliveredBranches(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/delivered", "delivered.txt", "delivered\n")
	recordDelivery(t, dir, "agent/x/delivered")
	commitOn(t, dir, "agent/manual/mine", "mine.txt", "mine\n")

	branches, err := List(context.Background(), dir)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(branches) != 1 {
		t.Fatalf("listed %d branches, want only the delivered one: %+v", len(branches), branches)
	}
	if branches[0].Name != "agent/x/delivered" || branches[0].State != StatePending {
		t.Fatalf("branch = %+v, want the delivered one, pending", branches[0])
	}
	if branches[0].Commit == "" || branches[0].DeliveredAt == "" {
		t.Fatalf("branch = %+v, want its tip and delivery time", branches[0])
	}
}

// Outstanding work first: the merge the member owes should be the first thing
// they meet, not buried under branches already in.
func TestListPutsOutstandingWorkFirst(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/merged", "merged.txt", "merged\n")
	recordDelivery(t, dir, "agent/x/merged")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/merged")
	commitOn(t, dir, "agent/x/outstanding", "outstanding.txt", "outstanding\n")
	recordDelivery(t, dir, "agent/x/outstanding")

	branches, err := List(context.Background(), dir)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(branches) != 2 {
		t.Fatalf("listed %d branches, want 2", len(branches))
	}
	if branches[0].Name != "agent/x/outstanding" || branches[1].State != StateMerged {
		t.Fatalf("order = %+v, want outstanding first", branches)
	}
}

func TestListRejectsFoldersWithoutARepository(t *testing.T) {
	if _, err := List(context.Background(), t.TempDir()); err == nil {
		t.Fatal("expected an error for a folder that is not a repository")
	}
}

func TestListIsEmptyForAFolderWithNoDeliveries(t *testing.T) {
	branches, err := List(context.Background(), newTestRepo(t))
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(branches) != 0 {
		t.Fatalf("listed %+v, want none", branches)
	}
}

// The file list is what makes an outstanding branch reviewable from the sidebar:
// it says what merging would actually bring in.
func TestListReportsWhatAPendingBranchChanges(t *testing.T) {
	dir := newTestRepo(t)
	testGit(t, dir, "checkout", "-q", "-b", "agent/x/files")
	if err := os.WriteFile(filepath.Join(dir, "added.txt"), []byte("one\ntwo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("base\nmore\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	testGit(t, dir, "add", ".")
	testGit(t, dir, "commit", "-q", "-m", "work")
	testGit(t, dir, "checkout", "-q", "main")
	testGit(t, dir, "rm", "-q", "README.md")
	testGit(t, dir, "commit", "-q", "-m", "member removes the readme on main")
	// Measured from the merge base, so the member's own later removal of the
	// readme stays theirs: the branch modified it, it did not add it.
	recordDelivery(t, dir, "agent/x/files")

	branches, err := List(context.Background(), dir)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(branches) != 1 {
		t.Fatalf("branches = %+v, want one", branches)
	}
	got := branches[0]
	if got.State != StatePending {
		t.Fatalf("state = %q, want pending", got.State)
	}
	if got.FilesTotal != 2 || len(got.Files) != 2 {
		t.Fatalf("files = %+v (total %d), want both changed files", got.Files, got.FilesTotal)
	}
	statuses := map[string]string{}
	for _, file := range got.Files {
		statuses[file.Path] = file.Status
	}
	if statuses["added.txt"] != FileAdded || statuses["README.md"] != FileModified {
		t.Fatalf("statuses = %v, want added.txt added and README.md modified", statuses)
	}
	if got.Additions != 3 || got.Deletions != 0 {
		t.Fatalf("additions/deletions = %d/%d, want 3/0", got.Additions, got.Deletions)
	}
}

// A merged branch has nothing left to review, so the diff is not even asked for.
func TestListSkipsFileListsForMergedBranches(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/shipped", "shipped.txt", "shipped\n")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/shipped")
	recordDelivery(t, dir, "agent/x/shipped")

	branches, err := List(context.Background(), dir)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(branches) != 1 || branches[0].State != StateMerged {
		t.Fatalf("branches = %+v, want one merged", branches)
	}
	if len(branches[0].Files) != 0 || branches[0].FilesTotal != 0 {
		t.Fatalf("files = %+v, want none for a merged branch", branches[0].Files)
	}
}

func TestListIdentifiesDeliveredChatTurn(t *testing.T) {
	dir := newTestRepo(t)
	branch := "agent/chat"
	commitOn(t, dir, branch, "change.txt", "new")
	tip := strings.TrimSpace(testGit(t, dir, "rev-parse", branch))
	record := strings.TrimSpace(testGit(t, dir, "commit-tree", tip+"^{tree}", "-p", tip, "-m", "delivery\n\nMultica-Workspace: space\nMultica-Conversation: chat\nMultica-Task: turn\nMultica-Agent: maintainer"))
	testGit(t, dir, "update-ref", refPrefix+"/"+branch, record)
	branches, err := List(context.Background(), dir)
	if err != nil || len(branches) != 1 {
		t.Fatalf("%v: %v", branches, err)
	}
	got := branches[0]
	if got.WorkspaceID != "space" || got.ConversationID != "chat" || got.AgentID != "maintainer" || got.TaskID != "turn" || got.Commit != tip || got.Target != "main" {
		t.Fatalf("%+v", got)
	}
}

// Work merged into main is usually contained in later agent/... branches too,
// and git lists those names before main. The branch the work landed in has to
// stay the one the page offers to push, not the alphabetically first one.
func TestListPrefersTrunkOverAgentBranchesAsTheMergeTarget(t *testing.T) {
	dir := newTestRepo(t)
	commitOn(t, dir, "agent/x/done", "done.txt", "done\n")
	testGit(t, dir, "merge", "-q", "--ff-only", "agent/x/done")
	recordDelivery(t, dir, "agent/x/done")
	// Cut after the merge: it contains the delivery without being where it
	// landed. The folder is then checked out on it, which is exactly what made
	// the page offer that branch as the merge target.
	testGit(t, dir, "checkout", "-q", "-b", "agent/x/later")
	// A normal clone carries the remote's default branch; that is the branch the
	// delivery landed in, whatever the folder has checked out.
	testGit(t, dir, "update-ref", "refs/remotes/origin/main", "refs/heads/main")
	testGit(t, dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")

	branches, err := List(context.Background(), dir)
	if err != nil || len(branches) != 1 {
		t.Fatalf("%v: %v", branches, err)
	}
	if !slices.Equal(branches[0].MergedTargets, []string{"main", "agent/x/later"}) {
		t.Fatalf("merged targets = %v, want main first", branches[0].MergedTargets)
	}
	if branches[0].MergedInto != "main" {
		t.Fatalf("merged into %q, want main", branches[0].MergedInto)
	}
	if len(branches[0].PushTargets) == 0 || branches[0].PushTargets[0].Branch != "main" {
		t.Fatalf("push targets = %+v, want main first", branches[0].PushTargets)
	}
}
