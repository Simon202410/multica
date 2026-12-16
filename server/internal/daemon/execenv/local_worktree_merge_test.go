package execenv

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/gitbranch"
)

func TestAutoMergeTaskBranch(t *testing.T) {
	repo := t.TempDir()
	gitTestCommand(t, repo, "init", "-b", "c-main")
	gitTestCommand(t, repo, "config", "user.name", "Test User")
	gitTestCommand(t, repo, "config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("before\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "README.md")
	gitTestCommand(t, repo, "commit", "-m", "initial")

	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "builder",
		TaskID:    "task-1",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "README.md"), []byte("after\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Branch == "" || outcome.Commit == "" {
		t.Fatalf("outcome = %+v, want branch and commit", outcome)
	}
	if worktree.MergeTarget != "c-main" {
		t.Fatalf("merge target = %q, want c-main", worktree.MergeTarget)
	}
	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK {
		t.Fatalf("auto merge failed: %+v", result)
	}
	content, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "after\n" {
		t.Fatalf("main content = %q, want after", content)
	}
	branch := requireListedBranch(t, repo, outcome.Branch)
	if branch.State != gitbranch.StateMerged || branch.MergedInto != "c-main" {
		t.Fatalf("listed branch = %+v, want merged into c-main", branch)
	}
}

func TestAutoMergeTaskBranchBindsSingleBranchPerIssue(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)

	newParams := func(taskID string) LocalWorktreeParams {
		return LocalWorktreeParams{
			LocalPath:       repo,
			EnvRoot:         mergeTestEnvRoot(t),
			AgentName:       "Dr",
			TaskID:          taskID,
			ConversationKey: "G-46",
			WorkspaceID:     "ws-1",
			AgentID:         "agent-dr",
			ConversationID:  "issue-g-46",
			AutoMerge:       true,
		}
	}

	first, err := PrepareLocalWorktree(newParams("task-run-1"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if first.Branch != "agent/dr/g-46" {
		t.Fatalf("first branch = %q, want agent/dr/g-46", first.Branch)
	}
	if err := os.WriteFile(filepath.Join(first.WorkDir, "step1.txt"), []byte("run 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	firstOutcome, err := first.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	if firstOutcome.Branch != "agent/dr/g-46" {
		t.Fatalf("first outcome branch = %q, want agent/dr/g-46", firstOutcome.Branch)
	}
	listed := requireListedBranch(t, repo, "agent/dr/g-46")
	if listed.State != gitbranch.StatePending {
		t.Fatalf("listed branch after run 1 = %+v, want pending", listed)
	}

	// A retry or follow-up before merge must continue the exact same branch.
	second, err := PrepareLocalWorktree(newParams("task-run-2"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if second.Branch != "agent/dr/g-46" || !second.Continued {
		t.Fatalf("second = {Branch: %q, Continued: %v}, want continued agent/dr/g-46", second.Branch, second.Continued)
	}
	if err := os.WriteFile(filepath.Join(second.WorkDir, "step2.txt"), []byte("run 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	secondOutcome, err := second.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	if res := AutoMergeTaskBranch(context.Background(), repo, secondOutcome.Branch, secondOutcome.Commit, second.MergeTarget); !res.OK {
		t.Fatalf("auto merge failed: %+v", res)
	}
	for _, want := range []struct {
		file, body string
	}{
		{"step1.txt", "run 1\n"},
		{"step2.txt", "run 2\n"},
	} {
		got, err := os.ReadFile(filepath.Join(repo, want.file))
		if err != nil {
			t.Fatalf("read %s: %v", want.file, err)
		}
		if string(got) != want.body {
			t.Fatalf("%s = %q, want %q", want.file, got, want.body)
		}
	}
	listed = requireListedBranch(t, repo, "agent/dr/g-46")
	if listed.State != gitbranch.StateMerged || listed.MergedInto != "main" {
		t.Fatalf("listed branch after merge = %+v, want merged into main", listed)
	}

	// A follow-up after auto-merge reuses the same branch name reset to HEAD.
	third, err := PrepareLocalWorktree(newParams("task-run-3"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if third.Branch != "agent/dr/g-46" || third.Continued {
		t.Fatalf("third = {Branch: %q, Continued: %v}, want fresh reset on agent/dr/g-46", third.Branch, third.Continued)
	}
	third.Discard(nil)
}

func TestAutoMergeTaskBranchAllowsUnrelatedDirtyAndUntrackedFiles(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	// Dirty tracked file + untracked file already present BEFORE task starts.
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("user draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "notes.txt"), []byte("scratch\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "builder",
		TaskID:          "task-dirty-before-start",
		ConversationKey: "G-46",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-g-46",
		AutoMerge:       true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "agent.txt"), []byte("agent\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK {
		t.Fatalf("auto merge failed despite non-overlapping local edits: %+v", result)
	}

	// Agent's file landed in main.
	agentContent, err := os.ReadFile(filepath.Join(repo, "agent.txt"))
	if err != nil || string(agentContent) != "agent\n" {
		t.Fatalf("agent.txt = %q (%v), want agent", agentContent, err)
	}
	// User's dirty edit and untracked file remain uncommitted and untouched.
	readmeContent, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil || string(readmeContent) != "user draft\n" {
		t.Fatalf("README.md = %q (%v), want user draft", readmeContent, err)
	}
	notesContent, err := os.ReadFile(filepath.Join(repo, "notes.txt"))
	if err != nil || string(notesContent) != "scratch\n" {
		t.Fatalf("notes.txt = %q (%v), want scratch", notesContent, err)
	}
	committedReadme := gitTestOutput(t, repo, "show", "HEAD:README.md")
	if committedReadme != "before\n" {
		t.Fatalf("HEAD:README.md = %q, want user draft NOT committed into main", committedReadme)
	}
	if err := exec.Command("git", "-C", repo, "cat-file", "-e", "HEAD:notes.txt").Run(); err == nil {
		t.Fatal("notes.txt was unexpectedly committed into main")
	}

	// Branch stays visible as merged, and a follow-up still owns it.
	listed := requireListedBranch(t, repo, "agent/builder/g-46")
	if listed.State != gitbranch.StateMerged || listed.MergedInto != "main" {
		t.Fatalf("listed branch = %+v, want merged into main", listed)
	}
	followup, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "builder",
		TaskID:          "task-dirty-followup",
		ConversationKey: "G-46",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-g-46",
		AutoMerge:       true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if followup.Branch != "agent/builder/g-46" {
		t.Fatalf("followup branch = %q, want agent/builder/g-46", followup.Branch)
	}
	followup.Discard(nil)
}

func TestAutoMergeTaskBranchAllowsUnrelatedDirtyFileCreatedMidRun(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "builder",
		TaskID:    "task-dirty-mid-run",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "agent.txt"), []byte("agent\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	// User edits an unrelated file while the agent ran.
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("user draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "scratch.md"), []byte("untracked\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK {
		t.Fatalf("result = %+v, want merge to succeed when dirty files do not overlap", result)
	}
	if content, err := os.ReadFile(filepath.Join(repo, "agent.txt")); err != nil || string(content) != "agent\n" {
		t.Fatalf("agent.txt = %q (%v), want agent", content, err)
	}
	if content, err := os.ReadFile(filepath.Join(repo, "README.md")); err != nil || string(content) != "user draft\n" {
		t.Fatalf("README.md = %q (%v), want the user's draft preserved", content, err)
	}
	if content, err := os.ReadFile(filepath.Join(repo, "scratch.md")); err != nil || string(content) != "untracked\n" {
		t.Fatalf("scratch.md = %q (%v), want untracked file preserved", content, err)
	}
}

func TestAutoMergeTaskBranchHoldsWhenOverlappingFileIsDirty(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "builder",
		TaskID:          "task-dirty-overlap",
		ConversationKey: "G-47",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-g-47",
		AutoMerge:       true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "README.md"), []byte("agent edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("user draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if result.OK || result.Reason != gitbranch.ReasonUntrackedConflict || !slices.Contains(result.Paths, "README.md") {
		t.Fatalf("result = %+v, want overlapping dirty file to hold the merge", result)
	}
	content, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "user draft\n" {
		t.Fatalf("main content = %q, want the user's draft preserved", content)
	}
	listed := requireListedBranch(t, repo, "agent/builder/g-47")
	if listed.State != gitbranch.StatePending {
		t.Fatalf("listed branch = %+v, want pending branch preserved for manual review", listed)
	}
}

func TestAutoMergeTaskBranchReportsConflict(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)

	prepare := func(taskID, issueKey string) (*LocalWorktree, LocalWorktreeOutcome) {
		t.Helper()
		worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
			LocalPath:       repo,
			EnvRoot:         mergeTestEnvRoot(t),
			AgentName:       "builder",
			TaskID:          taskID,
			ConversationKey: issueKey,
			WorkspaceID:     "ws-1",
			AgentID:         "agent-1",
			ConversationID:  "issue-" + issueKey,
			AutoMerge:       true,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(worktree.WorkDir, "README.md"), []byte(taskID+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		outcome, err := worktree.Finalize(nil)
		if err != nil {
			t.Fatal(err)
		}
		return worktree, outcome
	}

	_, first := prepare("task-first", "G-1")
	_, second := prepare("task-second", "G-2")
	if result := AutoMergeTaskBranch(context.Background(), repo, first.Branch, first.Commit, "main"); !result.OK {
		t.Fatalf("first merge = %+v", result)
	}
	result := AutoMergeTaskBranch(context.Background(), repo, second.Branch, second.Commit, "main")
	if result.OK || result.Reason != "conflict" {
		t.Fatalf("second merge = %+v, want a conflict", result)
	}
	if len(result.Paths) == 0 {
		t.Fatalf("second merge = %+v, want conflicted paths", result)
	}
	listed := requireListedBranch(t, repo, second.Branch)
	if listed.State != gitbranch.StatePending {
		t.Fatalf("conflicted branch = %+v, want pending", listed)
	}
}

func requireListedBranch(t *testing.T, repo, name string) gitbranch.Branch {
	t.Helper()
	branches, err := gitbranch.List(context.Background(), repo)
	if err != nil {
		t.Fatalf("gitbranch.List: %v", err)
	}
	for _, b := range branches {
		if b.Name == name {
			return b
		}
	}
	t.Fatalf("branch %q not found in gitbranch.List(%+v)", name, branches)
	return gitbranch.Branch{}
}

func mergeTestEnvRoot(t *testing.T) string {
	t.Helper()
	root := filepath.Join(t.TempDir(), "env")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	return root
}

func initMergeTestRepo(t *testing.T, repo string) {
	t.Helper()
	gitTestCommand(t, repo, "init", "-b", "main")
	gitTestCommand(t, repo, "config", "user.name", "Test User")
	gitTestCommand(t, repo, "config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("before\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "README.md")
	gitTestCommand(t, repo, "commit", "-m", "initial")
}

func gitTestCommand(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}
}

func gitTestOutput(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}
	return strings.TrimRight(string(output), "\r")
}
