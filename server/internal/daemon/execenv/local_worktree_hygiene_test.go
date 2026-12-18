package execenv

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func initHygieneTestRepo(t *testing.T) string {
	t.Helper()
	repo := t.TempDir()
	gitTestCommand(t, repo, "init", "-b", "main")
	gitTestCommand(t, repo, "config", "user.name", "Test User")
	gitTestCommand(t, repo, "config", "user.email", "test@example.com")
	return repo
}

func gitOutputForHygieneTest(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := runGitStdout(dir, args...)
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return out
}

func TestFinalizeAndAutoMergeHygieneCleansTempAndPreservesUncertain(t *testing.T) {
	repo := initHygieneTestRepo(t)
	writeFile(t, filepath.Join(repo, "app.go"), "package app\n")
	gitTestCommand(t, repo, "add", ".")
	gitTestCommand(t, repo, "commit", "-m", "initial")
	beforeMain := strings.TrimSpace(gitOutputForHygieneTest(t, repo, "rev-parse", "HEAD"))

	wt, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "dr",
		TaskID:          "task-hygiene-1",
		ConversationKey: "g-70",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-70",
		AutoMerge:       true,
		TaskTitle:       "支持商品详情页多图预览",
	}, nil)
	if err != nil {
		t.Fatalf("PrepareLocalWorktree: %v", err)
	}

	// Agent makes a commit with code + temp dir + uncertain file, then deletes temp dir in commit 2.
	writeFile(t, filepath.Join(wt.WorkDir, "feature.go"), "package app\n\nfunc Feature() {}\n")
	writeFile(t, filepath.Join(wt.WorkDir, ".agent-tmp", "SingletonLock"), "lock")
	writeFile(t, filepath.Join(wt.WorkDir, ".agent-tmp", "Default", "Preferences"), "{}")
	writeFile(t, filepath.Join(wt.WorkDir, ".g68-work", "scratch.txt"), "temp")
	writeFile(t, filepath.Join(wt.WorkDir, "artifacts", "output.txt"), "uncertain-output")
	gitTestCommand(t, wt.WorkDir, "add", "-A")
	gitTestCommand(t, wt.WorkDir, "commit", "-m", "新增 Feature 功能")

	_ = os.RemoveAll(filepath.Join(wt.WorkDir, ".agent-tmp"))
	_ = os.RemoveAll(filepath.Join(wt.WorkDir, ".g68-work"))
	gitTestCommand(t, wt.WorkDir, "add", "-A")
	gitTestCommand(t, wt.WorkDir, "commit", "-m", "移除临时目录")

	outcome, err := wt.Finalize(nil)
	if err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	res := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, wt.MergeTarget)
	if !res.OK {
		t.Fatalf("AutoMergeTaskBranch failed: %+v", res)
	}
	if res.Hygiene == nil {
		t.Fatalf("expected Hygiene report from AutoMergeTaskBranch")
	}
	for _, want := range []string{".agent-tmp/", ".g68-work/"} {
		if !slices.Contains(res.Hygiene.GitignoreAdded, want) {
			t.Errorf("expected %q in GitignoreAdded, got %v", want, res.Hygiene.GitignoreAdded)
		}
	}

	// Main history must contain ZERO temp or uncertain paths.
	hist := gitOutputForHygieneTest(t, repo, "log", "--format=", "--name-only", beforeMain+"..main")
	for _, forbidden := range []string{".agent-tmp", ".g68-work", "artifacts/"} {
		if strings.Contains(hist, forbidden) {
			t.Fatalf("main history contains forbidden path %q:\n%s", forbidden, hist)
		}
	}

	// Real code and updated .gitignore landed cleanly.
	if data, err := os.ReadFile(filepath.Join(repo, "feature.go")); err != nil || !strings.Contains(string(data), "func Feature()") {
		t.Fatalf("feature.go missing or wrong: %v %q", err, string(data))
	}
	if gi, err := os.ReadFile(filepath.Join(repo, ".gitignore")); err != nil || !strings.Contains(string(gi), ".agent-tmp/") || !strings.Contains(string(gi), ".g68-work/") {
		t.Fatalf(".gitignore missing temp dirs: %v\n%s", err, string(gi))
	}

	// Uncertain file must be materialized untracked in main's working tree.
	if data, err := os.ReadFile(filepath.Join(repo, "artifacts", "output.txt")); err != nil || string(data) != "uncertain-output" {
		t.Fatalf("artifacts/output.txt not preserved in working tree: %v %q", err, string(data))
	}

	// Commit message on main uses Simplified Chinese summary with task title.
	msg := gitOutputForHygieneTest(t, repo, "log", "-1", "--format=%B", "main")
	if !strings.Contains(msg, "合并任务：支持商品详情页多图预览") || !strings.Contains(msg, "任务标题：支持商品详情页多图预览") || !strings.Contains(msg, "新增 Feature 功能") {
		t.Fatalf("expected Simplified Chinese merge summary with task title, got:\n%s", msg)
	}
}

func TestFinalizeAutoCommitExcludesTempDirsAndAddsGitignore(t *testing.T) {
	repo := initHygieneTestRepo(t)
	writeFile(t, filepath.Join(repo, "app.go"), "package app\n")
	gitTestCommand(t, repo, "add", ".")
	gitTestCommand(t, repo, "commit", "-m", "initial")

	wt, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "dr",
		TaskID:          "task-hygiene-2",
		ConversationKey: "g-71",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-71",
		AutoMerge:       false,
		TaskTitle:       "优化登录态过期提示",
	}, nil)
	if err != nil {
		t.Fatalf("PrepareLocalWorktree: %v", err)
	}

	// Agent leaves uncommitted changes (no manual git commit), including .agent-tmp/.
	writeFile(t, filepath.Join(wt.WorkDir, "clean.go"), "package app\n")
	writeFile(t, filepath.Join(wt.WorkDir, ".agent-tmp", "profile", "SingletonLock"), "lock")

	outcome, err := wt.Finalize(nil)
	if err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if !outcome.AutoCommitted {
		t.Fatalf("expected Finalize to auto-commit")
	}

	files := gitOutputForHygieneTest(t, repo, "ls-tree", "-r", "--name-only", outcome.Commit)
	if strings.Contains(files, ".agent-tmp") {
		t.Fatalf("Finalize auto-commit leaked .agent-tmp:\n%s", files)
	}
	if !strings.Contains(files, "clean.go") || !strings.Contains(files, ".gitignore") {
		t.Fatalf("expected clean.go and .gitignore in auto-commit:\n%s", files)
	}
	msg := gitOutputForHygieneTest(t, repo, "log", "-1", "--format=%B", outcome.Commit)
	if !strings.Contains(msg, "自动提交：优化登录态过期提示") || !strings.Contains(msg, "任务标题：优化登录态过期提示") {
		t.Fatalf("expected Simplified Chinese auto-commit message with task title, got:\n%s", msg)
	}
}

func TestAutoMergeCleanTaskBranchUsesChineseCommitWithTaskTitle(t *testing.T) {
	repo := initHygieneTestRepo(t)
	writeFile(t, filepath.Join(repo, "app.go"), "package app\n")
	gitTestCommand(t, repo, "add", ".")
	gitTestCommand(t, repo, "commit", "-m", "initial")
	beforeMain := strings.TrimSpace(gitOutputForHygieneTest(t, repo, "rev-parse", "HEAD"))

	wt, err := PrepareLocalWorktree(LocalWorktreeParams{
		LocalPath:       repo,
		EnvRoot:         mergeTestEnvRoot(t),
		AgentName:       "dr",
		TaskID:          "task-clean-title",
		ConversationKey: "g-72",
		WorkspaceID:     "ws-1",
		AgentID:         "agent-1",
		ConversationID:  "issue-72",
		AutoMerge:       true,
		TaskTitle:       "修复合版提交摘要缺少中文说明",
	}, nil)
	if err != nil {
		t.Fatalf("PrepareLocalWorktree: %v", err)
	}

	writeFile(t, filepath.Join(wt.WorkDir, "clean_feature.go"), "package app\n\nfunc Clean() {}\n")
	gitTestCommand(t, wt.WorkDir, "add", "-A")
	gitTestCommand(t, wt.WorkDir, "commit", "-m", "add clean feature")

	outcome, err := wt.Finalize(nil)
	if err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	res := AutoMergeTaskBranch(context.Background(), repo, outcome.Branch, outcome.Commit, wt.MergeTarget)
	if !res.OK {
		t.Fatalf("AutoMergeTaskBranch failed: %+v", res)
	}

	subjects := gitOutputForHygieneTest(t, repo, "log", "--format=%s", beforeMain+"..main")
	if strings.Contains(subjects, baselineCleanSubject) {
		t.Fatalf("main history should not contain baselineCleanSubject:\n%s", subjects)
	}
	msg := gitOutputForHygieneTest(t, repo, "log", "-1", "--format=%B", "main")
	if !strings.Contains(msg, "合并任务：修复合版提交摘要缺少中文说明") ||
		!strings.Contains(msg, "任务标题：修复合版提交摘要缺少中文说明") ||
		!strings.Contains(msg, "变更摘要：共 1 个文件") ||
		!strings.Contains(msg, "add clean feature") {
		t.Fatalf("expected clean auto-merge Chinese commit with task title, got:\n%s", msg)
	}
}
