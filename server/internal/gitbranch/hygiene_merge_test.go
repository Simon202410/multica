package gitbranch

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/githygiene"
)

func TestMergeCleansTempHistoryAddsGitignoreAndPreservesUncertainInWorkingTree(t *testing.T) {
	repo := newTestRepo(t)
	writeHygieneFile(t, repo, "src/app.ts", "export const v = 1;\n")
	writeHygieneFile(t, repo, "tmp/vproof/vases-sheet.jpg", "existing-tracked-proof")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "initial tracked baseline")
	beforeMain := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))

	// Simulate agent/dr/g-69: commit 1 adds real code + .agent-tmp Chrome profile
	// + .g58_refs + .g68-work + uncertain artifacts/ and scratch-home-top.png.
	// Commit 2 removes .agent-tmp, .g58_refs, .g68-work (leaving ghost blobs in history).
	testGit(t, repo, "checkout", "-b", "agent/dr/g-69")
	writeHygieneFile(t, repo, "src/feature.ts", "export const feature = true;\n")
	writeHygieneFile(t, repo, ".agent-tmp/SingletonLock", "lock")
	writeHygieneFile(t, repo, ".agent-tmp/Default/Preferences", `{"profile":true}`)
	writeHygieneFile(t, repo, ".agent-tmp/shot.png", "fake-png")
	writeHygieneFile(t, repo, ".g58_refs/ref.txt", "ref")
	writeHygieneFile(t, repo, ".g68-work/work.txt", "work")
	writeHygieneFile(t, repo, "artifacts/report.md", "uncertain report content\n")
	writeHygieneFile(t, repo, "scratch-home-top.png", "uncertain-screenshot")
	testGit(t, repo, "add", "-A")
	testGit(t, repo, "commit", "-m", "实现新功能并附带临时文件")

	for _, dir := range []string{".agent-tmp", ".g58_refs", ".g68-work"} {
		if err := os.RemoveAll(filepath.Join(repo, dir)); err != nil {
			t.Fatalf("remove %s: %v", dir, err)
		}
	}
	testGit(t, repo, "add", "-A")
	testGit(t, repo, "commit", "-m", "清理部分临时目录")
	branchTip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))

	// Record Multica ownership state so List discovers the branch.
	recordDeliveredBranch(t, repo, "agent/dr/g-69", branchTip)

	testGit(t, repo, "checkout", "main")

	// Pre-merge List should show hygiene preview.
	listedBefore, err := List(context.Background(), repo)
	if err != nil {
		t.Fatalf("List before merge: %v", err)
	}
	if len(listedBefore) != 1 || listedBefore[0].Hygiene == nil {
		t.Fatalf("expected hygiene preview on pending branch, got %+v", listedBefore)
	}
	if !slices.Contains(listedBefore[0].Hygiene.GitignoreAdded, ".agent-tmp/") {
		t.Fatalf("expected .agent-tmp/ in preview GitignoreAdded, got %+v", listedBefore[0].Hygiene)
	}

	// Manual merge into main.
	res := Merge(context.Background(), repo, "agent/dr/g-69")
	if !res.OK {
		t.Fatalf("Merge failed: %+v", res)
	}
	if res.Hygiene == nil {
		t.Fatalf("expected hygiene report in merge result")
	}
	for _, wantIgnore := range []string{".agent-tmp/", ".g58_refs/", ".g68-work/"} {
		if !slices.Contains(res.Hygiene.GitignoreAdded, wantIgnore) {
			t.Errorf("expected %q in GitignoreAdded, got %v", wantIgnore, res.Hygiene.GitignoreAdded)
		}
	}

	// Verify .gitignore in main contains all definite temp directories.
	giBytes, err := os.ReadFile(filepath.Join(repo, ".gitignore"))
	if err != nil {
		t.Fatalf("read .gitignore: %v", err)
	}
	gi := string(giBytes)
	for _, wantIgnore := range []string{".agent-tmp/", ".g58_refs/", ".g68-work/"} {
		if !strings.Contains(gi, wantIgnore) {
			t.Errorf(".gitignore missing %q:\n%s", wantIgnore, gi)
		}
	}

	// Verify real code landed and already-tracked tmp/vproof file stayed untouched.
	if got := readFile(t, repo, "src/feature.ts"); got != "export const feature = true;\n" {
		t.Fatalf("src/feature.ts = %q", got)
	}
	if got := readFile(t, repo, "tmp/vproof/vases-sheet.jpg"); got != "existing-tracked-proof" {
		t.Fatalf("already-tracked tmp/vproof/vases-sheet.jpg was altered: %q", got)
	}

	// CRITICAL: Zero temp or uncertain paths anywhere in main's new commit history!
	histPaths := testGit(t, repo, "log", "--format=", "--name-only", beforeMain+"..main")
	for _, forbidden := range []string{".agent-tmp", ".g58_refs", ".g68-work", "artifacts/", "scratch-home-top.png"} {
		if strings.Contains(histPaths, forbidden) {
			t.Fatalf("main history still contains forbidden path %q:\n%s", forbidden, histPaths)
		}
	}

	// CRITICAL: Uncertain files must be materialized untracked in main's working tree (zero data loss).
	if got := readFile(t, repo, "artifacts/report.md"); got != "uncertain report content\n" {
		t.Fatalf("artifacts/report.md content = %q", got)
	}
	if got := readFile(t, repo, "scratch-home-top.png"); got != "uncertain-screenshot" {
		t.Fatalf("scratch-home-top.png content = %q", got)
	}
	status := testGit(t, repo, "status", "--porcelain")
	if !strings.Contains(status, "?? artifacts/") || !strings.Contains(status, "?? scratch-home-top.png") {
		t.Fatalf("expected uncertain files as untracked in working tree, got git status:\n%s", status)
	}

	// Commit message on main must use Simplified Chinese summary and digest.
	commitMsg := testGit(t, repo, "log", "-1", "--format=%B", "main")
	if !strings.Contains(commitMsg, "合并 agent/dr/g-69") || !strings.Contains(commitMsg, "合并来源：agent/dr/g-69 -> main") {
		t.Fatalf("expected Simplified Chinese merge commit message, got:\n%s", commitMsg)
	}

	// Post-merge List must show branch as merged AND retain persisted hygiene feedback.
	listedAfter, err := List(context.Background(), repo)
	if err != nil {
		t.Fatalf("List after merge: %v", err)
	}
	if len(listedAfter) != 1 || listedAfter[0].State != StateMerged {
		t.Fatalf("expected branch to be merged after clean landing, got %+v", listedAfter)
	}
	if listedAfter[0].Hygiene == nil || len(listedAfter[0].Hygiene.Uncertain) == 0 {
		t.Fatalf("expected persisted hygiene feedback after merge, got %+v", listedAfter[0].Hygiene)
	}
}

func TestMergeIntoUncheckedOutTargetSavesUncertainToBackupRef(t *testing.T) {
	repo := newTestRepo(t)
	writeHygieneFile(t, repo, "main.txt", "base\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "base")

	testGit(t, repo, "branch", "release")
	releaseBase := strings.TrimSpace(testGit(t, repo, "rev-parse", "refs/heads/release"))

	testGit(t, repo, "checkout", "-b", "agent/x/feat", "release")
	writeHygieneFile(t, repo, "code.go", "package main\n")
	writeHygieneFile(t, repo, "artifacts/preview.txt", "keep-me-safe")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "添加代码与产物")
	sourceTip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))

	testGit(t, repo, "checkout", "main")

	res := MergeIntoTarget(context.Background(), repo, "agent/x/feat", "release", sourceTip, releaseBase)
	if !res.OK {
		t.Fatalf("MergeIntoTarget failed: %+v", res)
	}
	if res.Hygiene == nil || res.Hygiene.BackupRef == "" {
		t.Fatalf("expected BackupRef for unchecked-out target uncertain files, got %+v", res.Hygiene)
	}
	if res.Hygiene.Uncertain[0].Disposition != githygiene.DispositionSavedRef {
		t.Fatalf("expected DispositionSavedRef, got %+v", res.Hygiene.Uncertain[0])
	}
	saved := testGit(t, repo, "show", res.Hygiene.BackupRef+":artifacts/preview.txt")
	if saved != "keep-me-safe" {
		t.Fatalf("backup ref content = %q, want keep-me-safe", saved)
	}
}

func TestPushMergedBlocksTempPathsInOutgoingHistory(t *testing.T) {
	remote := t.TempDir()
	testGit(t, remote, "init", "--bare", "-b", "main")

	repo := newTestRepo(t)
	writeHygieneFile(t, repo, "app.txt", "v1\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "initial")
	testGit(t, repo, "remote", "add", "origin", remote)
	testGit(t, repo, "push", "-u", "origin", "main")

	// Simulate dirty local commit on main containing .agent-tmp in history.
	testGit(t, repo, "checkout", "-b", "agent/x/dirty")
	writeHygieneFile(t, repo, ".agent-tmp/cache.bin", "temp")
	writeHygieneFile(t, repo, "app.txt", "v2\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "dirty commit")
	dirtyTip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))
	testGit(t, repo, "checkout", "main")
	testGit(t, repo, "merge", "--ff-only", "agent/x/dirty")
	mainTip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))

	res := PushMerged(context.Background(), repo, "agent/x/dirty", dirtyTip, PushTarget{
		Branch:      "main",
		Commit:      mainTip,
		Remote:      "origin",
		Destination: "main",
	})
	if res.OK || res.Reason != "hygiene_blocked" {
		t.Fatalf("expected hygiene_blocked push refusal, got %+v", res)
	}
}

func TestMergeCleanTaskBranchUsesChineseSummaryWithTaskTitle(t *testing.T) {
	repo := newTestRepo(t)
	writeHygieneFile(t, repo, "src/app.ts", "export const v = 1;\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "initial")
	beforeMain := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))

	// Clean Multica task branch (no temp files, fast-forwardable) with baseline + English commit.
	testGit(t, repo, "checkout", "-b", "agent/dr/g-88")
	testGit(t, repo, "commit", "--allow-empty", "-m", githygiene.BaselineCleanSubject)
	writeHygieneFile(t, repo, "src/nav.ts", "export const nav = true;\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "feat: add nav bar")
	tip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))
	recordDeliveredBranchWithTitle(t, repo, "agent/dr/g-88", tip, "新增顶部导航栏组件")
	testGit(t, repo, "checkout", "main")

	res := Merge(context.Background(), repo, "agent/dr/g-88")
	if !res.OK {
		t.Fatalf("Merge failed: %+v", res)
	}

	// Must have landed a single clean Chinese commit with the task title, stripping baselineCleanSubject.
	logSubjects := testGit(t, repo, "log", "--format=%s", beforeMain+"..main")
	if strings.Contains(logSubjects, githygiene.BaselineCleanSubject) {
		t.Fatalf("main history still contains empty baseline commit:\n%s", logSubjects)
	}
	msg := testGit(t, repo, "log", "-1", "--format=%B", "main")
	if !strings.Contains(msg, "合并任务：新增顶部导航栏组件") ||
		!strings.Contains(msg, "任务标题：新增顶部导航栏组件") ||
		!strings.Contains(msg, "变更摘要：共 1 个文件") ||
		!strings.Contains(msg, "feat: add nav bar") {
		t.Fatalf("expected Simplified Chinese merge commit with task title and digest, got:\n%s", msg)
	}
}

func TestMergeWithTitleFallbackForLegacyBranchWithoutTrailer(t *testing.T) {
	repo := newTestRepo(t)
	writeHygieneFile(t, repo, "src/app.ts", "export const v = 1;\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "initial")

	testGit(t, repo, "checkout", "-b", "agent/dr/g-89")
	writeHygieneFile(t, repo, "src/footer.ts", "export const footer = true;\n")
	testGit(t, repo, "add", ".")
	testGit(t, repo, "commit", "-m", "add footer")
	tip := strings.TrimSpace(testGit(t, repo, "rev-parse", "HEAD"))
	recordDeliveredBranch(t, repo, "agent/dr/g-89", tip)
	testGit(t, repo, "checkout", "main")

	res := MergeWithTitle(context.Background(), repo, "agent/dr/g-89", "补齐页面底部版权信息")
	if !res.OK {
		t.Fatalf("MergeWithTitle failed: %+v", res)
	}
	msg := testGit(t, repo, "log", "-1", "--format=%B", "main")
	if !strings.Contains(msg, "合并任务：补齐页面底部版权信息") || !strings.Contains(msg, "任务标题：补齐页面底部版权信息") {
		t.Fatalf("expected fallback task title in merge commit, got:\n%s", msg)
	}
}

func recordDeliveredBranch(t *testing.T, repo, branch, tip string) {
	recordDeliveredBranchWithTitle(t, repo, branch, tip, "")
}

func recordDeliveredBranchWithTitle(t *testing.T, repo, branch, tip, title string) {
	t.Helper()
	msg := "multica: task branch record\n\nMultica-Workspace: ws-1\nMultica-Agent: ag-1\nMultica-Conversation: conv-1\nMultica-Task: task-1\n"
	if title != "" {
		msg += "Multica-Title: " + title + "\n"
	}
	rec := strings.TrimSpace(testGit(t, repo, "commit-tree", tip+"^{tree}", "-p", tip, "-m", msg))
	testGit(t, repo, "update-ref", refPrefix+"/"+branch, rec)
}

func writeHygieneFile(t *testing.T, repo, rel, content string) {
	t.Helper()
	full := filepath.Join(repo, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", rel, err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", rel, err)
	}
}

func readFile(t *testing.T, repo, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(repo, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	return string(b)
}
