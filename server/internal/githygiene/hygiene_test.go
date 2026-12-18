package githygiene

import (
	"context"
	"slices"
	"strings"
	"testing"
)

func TestClassifyPathsSemanticsWithoutSizeBias(t *testing.T) {
	trackedFiles, trackedDirs := BuildTrackedSets([]string{
		"src/app.ts",
		"tmp/vproof/vases-sheet.jpg",
		"tmp/vproof/vases-zoom.jpg",
	})

	paths := []string{
		// Normal code & nested source packages named build/output/debug
		"src/feature.ts",
		"server/internal/build/builder.go",
		"packages/core/output/format.ts",
		".github/workflows/ci.yml",
		".claude/settings.json",
		// Already tracked in target -> must remain untouched
		"tmp/vproof/vases-sheet.jpg",
		// Definite Tier 1 temp directories
		".agent-tmp/chrome/SingletonLock",
		".agent-tmp/shot.png",
		".g58_refs/ref1.txt",
		".g68-work/plan.md",
		"custom-browser-dir/Default/Preferences",
		"custom-browser-dir/Local State",
		"playwright-report/index.html",
		// Definite Tier 1 OS junk
		"src/.DS_Store",
		// Tier 2 uncertain directories & standalone scratch files
		"artifacts/summary.md",
		"scratch-home-top.png",
		".mystery_dump/data.bin",
	}

	cls := ClassifyPaths(paths, trackedFiles, trackedDirs)

	// Tier 3 (keep)
	for _, keep := range []string{
		"src/feature.ts",
		"server/internal/build/builder.go",
		"packages/core/output/format.ts",
		".github/workflows/ci.yml",
		".claude/settings.json",
		"tmp/vproof/vases-sheet.jpg",
	} {
		if got := cls.Matches[keep].Tier; got != TierKeep {
			t.Errorf("path %q: got tier %q, want %q", keep, got, TierKeep)
		}
	}

	// Tier 1 (auto-ignore)
	for _, auto := range []string{
		".agent-tmp/chrome/SingletonLock",
		".agent-tmp/shot.png",
		".g58_refs/ref1.txt",
		".g68-work/plan.md",
		"custom-browser-dir/Default/Preferences",
		"custom-browser-dir/Local State",
		"playwright-report/index.html",
		"src/.DS_Store",
	} {
		if got := cls.Matches[auto].Tier; got != TierAutoIgnore {
			t.Errorf("path %q: got tier %q, want %q", auto, got, TierAutoIgnore)
		}
	}

	// Definite temp directories must be scheduled for .gitignore
	for _, wantDir := range []string{".agent-tmp/", ".g58_refs/", ".g68-work/", "custom-browser-dir/", "playwright-report/"} {
		if !slices.Contains(cls.GitignoreDirs, wantDir) {
			t.Errorf("expected %q in GitignoreDirs, got %v", wantDir, cls.GitignoreDirs)
		}
	}
	// Never add tmp/ to .gitignore because target already tracks tmp/vproof/vases-sheet.jpg
	if slices.Contains(cls.GitignoreDirs, "tmp/") {
		t.Errorf("tmp/ must not be added to .gitignore when target tracks files under tmp/")
	}

	// Tier 2 (uncertain)
	for _, unc := range []string{
		"artifacts/summary.md",
		"scratch-home-top.png",
		".mystery_dump/data.bin",
	} {
		if got := cls.Matches[unc].Tier; got != TierUncertain {
			t.Errorf("path %q: got tier %q, want %q", unc, got, TierUncertain)
		}
	}
}

func TestMergeGitignoreIdempotent(t *testing.T) {
	initial := "node_modules/\n.env\n"
	updated, added, changed := MergeGitignore(initial, []string{".agent-tmp/", ".g68-work/", "node_modules/"})
	if !changed {
		t.Fatal("expected .gitignore to change")
	}
	if !slices.Equal(added, []string{".agent-tmp/", ".g68-work/"}) {
		t.Fatalf("added = %v, want [.agent-tmp/ .g68-work/]", added)
	}
	if !strings.Contains(updated, gitignoreSectionHeader) || !strings.Contains(updated, ".agent-tmp/\n") {
		t.Fatalf("unexpected .gitignore content:\n%s", updated)
	}

	// Running again with the same patterns must be a no-op.
	updated2, added2, changed2 := MergeGitignore(updated, []string{".agent-tmp/", "/.g68-work"})
	if changed2 || len(added2) != 0 || updated2 != updated {
		t.Fatalf("expected second merge to be a no-op; changed=%v added=%v", changed2, added2)
	}
}

func TestBuildCommitMessagesUseSimplifiedChineseDigest(t *testing.T) {
	staged := []StagedChange{
		{Status: "A", Path: "src/feature.ts"},
		{Status: "M", Path: ".gitignore"},
	}
	report := &Report{
		GitignoreAdded: []string{".agent-tmp/"},
		AutoCleaned:    []CleanedEntry{{Path: ".agent-tmp", IsDir: true, FileCount: 12, Reason: ReasonAgentTempDir, Source: SourceBoth}},
		Uncertain:      []UncertainEntry{{Path: "artifacts", IsDir: true, FileCount: 2, Reason: ReasonAmbiguousTempDir, Disposition: DispositionWorkingTree}},
	}

	autoMsg := BuildAutoCommitMessage("修复首页加载闪烁", staged, report)
	if !strings.Contains(autoMsg, "自动提交：修复首页加载闪烁") || !strings.Contains(autoMsg, "任务标题：修复首页加载闪烁") || !strings.Contains(autoMsg, "变更摘要：共 2 个文件") {
		t.Fatalf("unexpected auto commit message:\n%s", autoMsg)
	}

	mergeMsg := BuildMergeCommitMessage(context.Background(), "", "agent/dr/g-69", "main", "修复首页加载闪烁", nil, staged, report)
	if !strings.Contains(mergeMsg, "合并任务：修复首页加载闪烁") ||
		!strings.Contains(mergeMsg, "任务标题：修复首页加载闪烁") ||
		!strings.Contains(mergeMsg, "合并来源：agent/dr/g-69 -> main") ||
		!strings.Contains(mergeMsg, "已自动将临时目录加入 `.gitignore`") ||
		!strings.Contains(mergeMsg, "以下不确定路径未提交进 git") {
		t.Fatalf("unexpected merge commit message:\n%s", mergeMsg)
	}
}
