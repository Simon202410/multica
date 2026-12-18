package githygiene

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// BuildCleanLandingReport constructs the post-merge Report from a ScanResult
// and the actual .gitignore patterns added during landing.
func BuildCleanLandingReport(scan *ScanResult, addedGitignore []string) *Report {
	if scan == nil {
		return nil
	}
	report := &Report{}
	if scan.PreviewReport != nil {
		if len(scan.PreviewReport.AutoCleaned) > 0 {
			report.AutoCleaned = append([]CleanedEntry(nil), scan.PreviewReport.AutoCleaned...)
		}
		if len(scan.PreviewReport.Uncertain) > 0 {
			report.Uncertain = append([]UncertainEntry(nil), scan.PreviewReport.Uncertain...)
		}
	}
	if len(addedGitignore) > 0 {
		report.GitignoreAdded = append([]string(nil), addedGitignore...)
	}
	if report.Empty() {
		return nil
	}
	return report
}

// TryResolveAutoIgnoreConflicts resolves merge conflicts automatically when
// every conflicted path is a Tier 1 auto-ignore temporary file.
func TryResolveAutoIgnoreConflicts(ctx context.Context, workDir string, conflicts []string, scan *ScanResult) bool {
	if len(conflicts) == 0 || scan == nil || len(scan.TipAutoIgnore) == 0 {
		return false
	}
	autoSet := make(map[string]struct{}, len(scan.TipAutoIgnore))
	for _, p := range scan.TipAutoIgnore {
		autoSet[p] = struct{}{}
	}
	for _, c := range conflicts {
		if _, ok := autoSet[normalizeRel(c)]; !ok {
			return false
		}
	}
	args := append([]string{"rm", "-rf", "--ignore-unmatch", "--"}, conflicts...)
	if _, err := gitStdout(ctx, workDir, args...); err != nil {
		return false
	}
	for _, c := range conflicts {
		_ = os.RemoveAll(filepath.Join(workDir, filepath.FromSlash(c)))
	}
	return true
}

// StripAndCommitCleanMerge finalizes an isolated temporary merge worktree
// (which already holds the merged result on top of targetCommit, either via
// `git merge --squash` or via replayed commits) into a single clean commit
// parented only at targetCommit:
//   - Extracts Tier 2 uncertain files so zero bytes are ever lost.
//   - Strips all Tier 1 and Tier 2 paths from the commit and history.
//   - Appends uncovered Tier 1 temporary directories to .gitignore.
//   - Commits with a Simplified Chinese summary and digest.
func StripAndCommitCleanMerge(
	ctx context.Context,
	repoDir, tmpWorktree, targetCommit, source, target, taskTitle string,
	scan *ScanResult,
) (tip string, empty bool, extracted []ExtractedFile, report *Report, err error) {
	head, headErr := gitTrimmed(ctx, tmpWorktree, "rev-parse", "--verify", "HEAD")
	if headErr != nil {
		return "", false, nil, nil, fmt.Errorf("resolve temporary worktree HEAD: %w", headErr)
	}
	if head != targetCommit {
		if _, err := gitStdout(ctx, tmpWorktree, "reset", "--soft", targetCommit); err != nil {
			return "", false, nil, nil, fmt.Errorf("squash replayed commits onto %s: %w", target, err)
		}
	}

	// Extract Tier 2 uncertain files before removing them from the commit.
	if len(scan.TipUncertain) > 0 {
		extracted, err = ExtractFiles(tmpWorktree, scan.TipUncertain)
		if err != nil {
			return "", false, nil, nil, err
		}
	}

	// Strip all Tier 1 and Tier 2 paths from the staged tree and worktree.
	toStrip := make([]string, 0, len(scan.TipAutoIgnore)+len(scan.TipUncertain))
	toStrip = append(toStrip, scan.TipAutoIgnore...)
	toStrip = append(toStrip, scan.TipUncertain...)
	if len(toStrip) > 0 {
		const chunkSize = 200
		for start := 0; start < len(toStrip); start += chunkSize {
			end := min(start+chunkSize, len(toStrip))
			rmArgs := append([]string{"rm", "-rf", "--cached", "--ignore-unmatch", "--"}, toStrip[start:end]...)
			if _, rmErr := gitStdout(ctx, tmpWorktree, rmArgs...); rmErr != nil {
				return "", false, nil, nil, fmt.Errorf("strip temporary/uncertain paths: %w", rmErr)
			}
		}
		for _, p := range toStrip {
			_ = os.RemoveAll(filepath.Join(tmpWorktree, filepath.FromSlash(p)))
		}
	}

	// Automatically add uncovered Tier 1 temporary directories to .gitignore.
	addedGitignore, giErr := ApplyGitignoreUpdates(ctx, tmpWorktree, scan.GitignorePatterns)
	if giErr != nil {
		return "", false, nil, nil, fmt.Errorf("update .gitignore: %w", giErr)
	}
	if len(addedGitignore) > 0 {
		if _, addErr := gitStdout(ctx, tmpWorktree, "add", "--", ".gitignore"); addErr != nil {
			return "", false, nil, nil, fmt.Errorf("stage .gitignore: %w", addErr)
		}
	}

	report = BuildCleanLandingReport(scan, addedGitignore)

	// Check if anything remains staged to commit.
	diffCmd := exec.CommandContext(ctx, "git", "-C", tmpWorktree, "diff", "--cached", "--quiet")
	if diffCmd.Run() == nil {
		return targetCommit, true, extracted, report, nil
	}

	staged, _ := ListStagedChanges(ctx, tmpWorktree)
	msg := BuildMergeCommitMessage(ctx, repoDir, source, target, taskTitle, scan.AgentCommits, staged, report)

	commitArgs := []string{}
	if email, cfgErr := gitTrimmed(ctx, repoDir, "config", "user.email"); cfgErr != nil || email == "" {
		commitArgs = append(commitArgs, "-c", "user.name=Multica Agent", "-c", "user.email=agent@multica.local")
	}
	commitArgs = append(commitArgs, "commit", "--no-verify", "-m", msg)
	if _, cErr := gitStdout(ctx, tmpWorktree, commitArgs...); cErr != nil {
		return "", false, nil, nil, fmt.Errorf("commit clean merge of %s into %s: %w", source, target, cErr)
	}
	newTip, tipErr := gitTrimmed(ctx, tmpWorktree, "rev-parse", "--verify", "HEAD")
	if tipErr != nil || newTip == "" {
		return "", false, nil, nil, fmt.Errorf("resolve clean merge tip: %w", tipErr)
	}
	return newTip, false, extracted, report, nil
}
