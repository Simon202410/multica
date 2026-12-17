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

func TestAutoMergeTaskBranchReplaysMergeCommitWithDirtyBaseline(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("user draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "builder",
		TaskID:    "task-merge-with-dirty-baseline",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "agent.txt"), []byte("agent\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, worktree.WorkDir, "add", "agent.txt")
	gitTestCommand(t, worktree.WorkDir, "commit", "-m", "agent change")

	// Advance the target branch while the task is running, then merge it into
	// the task branch. This produces the history that previously could not be
	// replayed when the user's checkout also had uncommitted work.
	if err := os.WriteFile(filepath.Join(repo, "main.txt"), []byte("main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "main.txt")
	gitTestCommand(t, repo, "commit", "-m", "main update")
	gitTestCommand(t, worktree.WorkDir, "merge", "--no-edit", "main")

	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK {
		t.Fatalf("auto merge with merge commit failed: %+v", result)
	}
	for _, want := range []struct {
		file, body string
	}{
		{"agent.txt", "agent\n"},
		{"main.txt", "main\n"},
		{"README.md", "user draft\n"},
	} {
		content, readErr := os.ReadFile(filepath.Join(repo, want.file))
		if readErr != nil || string(content) != want.body {
			t.Fatalf("%s = %q (%v), want %q", want.file, content, readErr, want.body)
		}
	}
	if got := gitTestOutput(t, repo, "show", "HEAD:README.md"); got != "before\n" {
		t.Fatalf("HEAD:README.md = %q, want user's draft excluded from main", got)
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
	if err := os.WriteFile(filepath.Join(repo, "notes.txt"), []byte("keep me untouched\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK || result.Reason != gitbranch.ReasonMergedStashConflict || !slices.Contains(result.Paths, "README.md") {
		t.Fatalf("result = %+v, want merge success with conflicting edits preserved in stash", result)
	}
	// Working tree must stay clean and free of conflict markers or UU entries
	// so future tasks and merges are never poisoned.
	content, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "agent edit\n" {
		t.Fatalf("main content = %q, want clean agent edit without conflict markers", content)
	}
	if _, unmerged, err := inspectTargetWorkingTree(repo); err != nil || len(unmerged) != 0 {
		t.Fatalf("unmerged = %v (%v), want zero unmerged entries", unmerged, err)
	}
	if notes, err := os.ReadFile(filepath.Join(repo, "notes.txt")); err != nil || string(notes) != "keep me untouched\n" {
		t.Fatalf("unrelated notes.txt = %q (%v), want untouched", notes, err)
	}
	if stash := gitTestOutput(t, repo, "stash", "list"); !strings.Contains(stash, "multica: automatic merge") {
		t.Fatalf("stash list = %q, want the user's changes preserved in stash", stash)
	}
	listed := requireListedBranch(t, repo, "agent/builder/g-47")
	if listed.State != gitbranch.StateMerged {
		t.Fatalf("listed branch = %+v, want merged branch after automatic delivery", listed)
	}

	// Verify a subsequent task can still auto-merge cleanly with zero errors.
	next, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "builder",
		TaskID:    "task-after-stash-conflict",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(next.WorkDir, "next.txt"), []byte("next\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	nextOutcome, err := next.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}
	if nextRes := AutoMergeTaskBranch(context.Background(), repo, nextOutcome.Branch, nextOutcome.Commit, next.MergeTarget); !nextRes.OK {
		t.Fatalf("follow-up auto merge failed after stash conflict: %+v", nextRes)
	}
}

func TestAutoMergeTaskBranchStripsDirtyBaselineBeforeOverlappingStash(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	base := strings.Join([]string{
		"line 1",
		"line 2",
		"line 3",
		"line 4",
		"line 5",
		"line 6",
		"line 7",
		"line 8",
		"",
	}, "\n")
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte(base), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "README.md")
	gitTestCommand(t, repo, "commit", "-m", "multiline base")

	// User has an uncommitted edit near the top BEFORE the task starts.
	userDirty := strings.Replace(base, "line 1", "user line 1", 1)
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte(userDirty), 0o644); err != nil {
		t.Fatal(err)
	}

	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "builder",
		TaskID:    "task-dirty-baseline-overlap",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Agent edits a non-overlapping line near the bottom of the same file.
	agentEdited := strings.Replace(userDirty, "line 8", "agent line 8", 1)
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "README.md"), []byte(agentEdited), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK || result.Reason != gitbranch.ReasonMerged {
		t.Fatalf("result = %+v, want clean merged without stash conflict", result)
	}
	// Committed HEAD has ONLY the agent's edit; user's WIP stays uncommitted on disk.
	committed := gitTestOutput(t, repo, "show", "HEAD:README.md")
	if strings.Contains(committed, "user line 1") || !strings.Contains(committed, "agent line 8") {
		t.Fatalf("HEAD:README.md = %q, want agent edit only", committed)
	}
	onDisk, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(onDisk), "user line 1") || !strings.Contains(string(onDisk), "agent line 8") {
		t.Fatalf("working tree README.md = %q, want both user WIP and agent edit", onDisk)
	}
	if stash := strings.TrimSpace(gitTestOutput(t, repo, "stash", "list")); stash != "" {
		t.Fatalf("stash list = %q, want empty after clean restore", stash)
	}
}

func TestAutoMergeTaskBranchSelfHealsStaleStashPopUnmergedTree(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	if err := os.WriteFile(filepath.Join(repo, "render.js"), []byte("const vase = 'v1';\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "render.js")
	gitTestCommand(t, repo, "commit", "-m", "add render.js")

	// Simulate an older failed `git stash pop` that left UU unmerged entries and
	// conflict markers in the main working directory (with no MERGE_HEAD).
	if err := os.WriteFile(filepath.Join(repo, "render.js"), []byte("const vase = 'user';\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "stash", "push", "-m", "old stash")
	if err := os.WriteFile(filepath.Join(repo, "render.js"), []byte("const vase = 'main-v2';\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitTestCommand(t, repo, "add", "render.js")
	gitTestCommand(t, repo, "commit", "-m", "advance render.js")
	// Intentionally trigger a stash pop conflict to poison the working tree.
	_ = exec.Command("git", "-C", repo, "stash", "pop").Run()
	if _, unmerged, err := inspectTargetWorkingTree(repo); err != nil || len(unmerged) == 0 {
		t.Fatalf("setup failed: expected poisoned unmerged render.js, got %v (%v)", unmerged, err)
	}

	// Agent starts a task on this poisoned repo (inheriting conflict markers in
	// its dirty baseline) and cleanly resolves render.js.
	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   mergeTestEnvRoot(t),
		AgentName: "dr",
		TaskID:    "task-self-heal",
		AutoMerge: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktree.WorkDir, "render.js"), []byte("const vase = 'resolved-clean';\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outcome, err := worktree.Finalize(nil)
	if err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if !result.OK {
		t.Fatalf("auto merge failed to self-heal stale unmerged tree: %+v", result)
	}
	content, err := os.ReadFile(filepath.Join(repo, "render.js"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "const vase = 'resolved-clean';\n" {
		t.Fatalf("render.js = %q, want clean resolved version", content)
	}
	if _, unmerged, err := inspectTargetWorkingTree(repo); err != nil || len(unmerged) != 0 {
		t.Fatalf("unmerged after self-heal = %v (%v), want empty", unmerged, err)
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
