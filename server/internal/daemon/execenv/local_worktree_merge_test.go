package execenv

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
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
	envRoot := filepath.Join(t.TempDir(), "env")
	if err := os.MkdirAll(envRoot, 0o755); err != nil {
		t.Fatal(err)
	}

	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   envRoot,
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
}

func TestAutoMergeTaskBranchHoldsWhenMainIsDirty(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)
	envRoot := filepath.Join(t.TempDir(), "env")
	if err := os.MkdirAll(envRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath: repo,
		EnvRoot:   envRoot,
		AgentName: "builder",
		TaskID:    "task-dirty-main",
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
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("user draft\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	result := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, worktree.MergeTarget)
	if result.OK || result.Reason != "untracked_conflict" {
		t.Fatalf("result = %+v, want the dirty main checkout to hold the merge", result)
	}
	content, err := os.ReadFile(filepath.Join(repo, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "user draft\n" {
		t.Fatalf("main content = %q, want the user's draft preserved", content)
	}
}

func TestAutoMergeTaskBranchReportsConflict(t *testing.T) {
	repo := t.TempDir()
	initMergeTestRepo(t, repo)

	prepare := func(taskID string) (*LocalWorktree, LocalWorktreeOutcome) {
		t.Helper()
		worktree, err := PrepareLocalWorktree(LocalWorktreeParams{
			LocalPath: repo,
			EnvRoot:   mergeTestEnvRoot(t),
			AgentName: "builder",
			TaskID:    taskID,
			AutoMerge: true,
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

	_, first := prepare("task-first")
	_, second := prepare("task-second")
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
