package gitbranch

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/multica-ai/multica/server/internal/githygiene"
)

type cleanLandingPlan struct {
	tip        string
	empty      bool
	extracted  []githygiene.ExtractedFile
	report     *githygiene.Report
	sourceTip  string
	needsClean bool
}

// prepareCleanLanding scans mergeBase..sourceCommit for dirty baselines,
// temporary directories/files (in tree or intermediate history), and uncertain
// paths. When any are present, it produces a clean single-parent commit on top
// of targetCommit inside an isolated temporary worktree without touching the
// checked-out repository.
func prepareCleanLanding(
	ctx context.Context,
	repoPath, targetName, targetCommit, branch, sourceCommit, taskTitle string,
) (*cleanLandingPlan, *Result) {
	scan, err := githygiene.ScanBranch(ctx, repoPath, targetCommit, sourceCommit)
	if err != nil {
		// Do not fail a merge merely because hygiene scanning encountered an
		// unexpected git error; let ordinary merge handle it.
		return &cleanLandingPlan{sourceTip: sourceCommit}, nil
	}
	effectiveTitle := githygiene.SanitizeSingleLine(taskTitle)
	if recorded := githygiene.ReadBranchTitle(ctx, repoPath, branch); recorded != "" {
		effectiveTitle = recorded
	}
	isMulticaBranch := scan.HasDirtyBaseline || scan.HasCleanBaseline || effectiveTitle != "" || githygiene.HasBranchRecord(ctx, repoPath, branch)
	if !scan.NeedsCleanLanding && (!isMulticaBranch || alreadyCleanLanded(ctx, repoPath, scan, targetCommit, sourceCommit)) {
		return &cleanLandingPlan{sourceTip: sourceCommit}, nil
	}

	tmpParent, err := os.MkdirTemp("", "multica-branch-hygiene-")
	if err != nil {
		res := failure(ReasonGitError, err.Error())
		return nil, &res
	}
	defer os.RemoveAll(tmpParent)

	tmpWorktree := filepath.Join(tmpParent, "wt")
	if _, err := gitQuery(ctx, repoPath, "worktree", "add", "--detach", tmpWorktree, targetCommit); err != nil {
		res := failure(ReasonGitError, fmt.Sprintf("create temporary merge worktree: %v", err))
		return nil, &res
	}
	cleanupWorktree := func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_, _ = gitQuery(cleanupCtx, repoPath, "worktree", "remove", "--force", tmpWorktree)
	}
	defer cleanupWorktree()

	if scan.HasDirtyBaseline {
		if fail := replayCommitsForManualMerge(ctx, repoPath, tmpWorktree, tmpParent, targetName, scan); fail != nil {
			return nil, fail
		}
	} else {
		if out, mergeErr := gitQuery(ctx, tmpWorktree, "merge", "--squash", sourceCommit); mergeErr != nil {
			conflicts, _ := unmergedPaths(ctx, tmpWorktree)
			if !githygiene.TryResolveAutoIgnoreConflicts(ctx, tmpWorktree, conflicts, scan) {
				_, _ = gitQuery(ctx, tmpWorktree, "reset", "--hard", "HEAD")
				if len(conflicts) > 0 {
					res := Result{Reason: ReasonConflict, Message: firstLines(out+"\n"+mergeErr.Error(), 20), Paths: conflicts}
					return nil, &res
				}
				res := failure(ReasonGitError, firstLines(mergeErr.Error(), 5))
				return nil, &res
			}
		}
	}

	tip, empty, extracted, report, cleanErr := githygiene.StripAndCommitCleanMerge(
		ctx, repoPath, tmpWorktree, targetCommit, branch, targetName, effectiveTitle, scan,
	)
	if cleanErr != nil {
		res := failure(ReasonGitError, cleanErr.Error())
		return nil, &res
	}

	return &cleanLandingPlan{
		tip:        tip,
		empty:      empty,
		extracted:  extracted,
		report:     report,
		sourceTip:  sourceCommit,
		needsClean: true,
	}, nil
}

func replayCommitsForManualMerge(
	ctx context.Context,
	repoPath, tmpWorktree, tmpParent, targetName string,
	scan *githygiene.ScanResult,
) *Result {
	identity := commitIdentityArgs(ctx, repoPath)
	for _, commit := range scan.AgentCommits {
		parentsOut, err := gitQuery(ctx, repoPath, "rev-list", "--parents", "-n", "1", commit)
		if err != nil {
			res := failure(ReasonGitError, fmt.Sprintf("inspect commit %s: %v", shortSHA(commit), err))
			return &res
		}
		parents := strings.Fields(strings.TrimSpace(parentsOut))
		firstParent := ""
		if len(parents) >= 2 {
			firstParent = parents[1]
		}
		if len(parents) <= 2 {
			args := append(append([]string(nil), identity...), "cherry-pick", "--allow-empty", commit)
			if out, pickErr := gitQuery(ctx, tmpWorktree, args...); pickErr != nil {
				conflicts, _ := unmergedPaths(ctx, tmpWorktree)
				if len(conflicts) > 0 && githygiene.TryResolveAutoIgnoreConflicts(ctx, tmpWorktree, conflicts, scan) {
					commitArgs := append(append([]string(nil), identity...), "commit", "--no-edit", "--allow-empty")
					if _, cErr := gitQuery(ctx, tmpWorktree, commitArgs...); cErr == nil {
						continue
					}
				}
				_, _ = gitQuery(ctx, tmpWorktree, "cherry-pick", "--abort")
				if len(conflicts) > 0 {
					res := Result{Reason: ReasonConflict, Message: firstLines(out+"\n"+pickErr.Error(), 20), Paths: conflicts}
					return &res
				}
				res := failure(ReasonGitError, fmt.Sprintf("replay commit %s onto %s: %v", shortSHA(commit), targetName, pickErr))
				return &res
			}
			continue
		}

		// Merge commit: apply its first-parent diff to keep baseline commits out.
		patch, err := gitQuery(ctx, repoPath, "diff", "--binary", firstParent, commit, "--")
		if err != nil {
			res := failure(ReasonGitError, fmt.Sprintf("read merge commit %s: %v", shortSHA(commit), err))
			return &res
		}
		if strings.TrimSpace(patch) == "" {
			continue
		}
		patchPath := filepath.Join(tmpParent, shortSHA(commit)+".patch")
		if err := os.WriteFile(patchPath, []byte(patch), 0o600); err != nil {
			res := failure(ReasonGitError, err.Error())
			return &res
		}
		if out, applyErr := gitQuery(ctx, tmpWorktree, "apply", "--3way", "--index", patchPath); applyErr != nil {
			conflicts, _ := unmergedPaths(ctx, tmpWorktree)
			_, _ = gitQuery(ctx, tmpWorktree, "reset", "--hard", "HEAD")
			if len(conflicts) > 0 {
				res := Result{Reason: ReasonConflict, Message: firstLines(out+"\n"+applyErr.Error(), 20), Paths: conflicts}
				return &res
			}
			if _, revErr := gitQuery(ctx, tmpWorktree, "apply", "--reverse", "--check", patchPath); revErr == nil {
				continue
			}
			res := Result{Reason: ReasonConflict, Message: fmt.Sprintf("merge commit %s needs manual resolution: %s", shortSHA(commit), firstLines(applyErr.Error(), 5))}
			return &res
		}
		if _, diffErr := gitQuery(ctx, tmpWorktree, "diff", "--cached", "--quiet"); diffErr == nil {
			continue
		}
		cArgs := append(append([]string(nil), identity...), "commit", "--no-verify", "-m", "chore(agent): replay merge resolution "+shortSHA(commit))
		if _, cErr := gitQuery(ctx, tmpWorktree, cArgs...); cErr != nil {
			res := failure(ReasonGitError, fmt.Sprintf("commit merge resolution %s: %v", shortSHA(commit), cErr))
			return &res
		}
	}
	return nil
}

func alreadyCleanLanded(ctx context.Context, repoPath string, scan *githygiene.ScanResult, targetCommit, sourceCommit string) bool {
	if scan == nil || len(scan.AgentCommits) != 1 || scan.AgentCommits[0] != sourceCommit {
		return false
	}
	// Only fast-forward an already clean-landed commit when targetCommit is an
	// ancestor of sourceCommit (e.g., merging the same delivery into a second target).
	if _, err := gitQuery(ctx, repoPath, "merge-base", "--is-ancestor", targetCommit, sourceCommit); err != nil {
		return false
	}
	subj, err := gitQuery(ctx, repoPath, "log", "-1", "--format=%s", sourceCommit)
	if err != nil {
		return false
	}
	subj = strings.TrimSpace(subj)
	return strings.HasPrefix(subj, "合并任务：") || strings.HasPrefix(subj, "合并 ")
}

func commitIdentityArgs(ctx context.Context, repoPath string) []string {
	if email, err := gitQuery(ctx, repoPath, "config", "user.email"); err == nil && strings.TrimSpace(email) != "" {
		return nil
	}
	return []string{"-c", "user.name=Multica Agent", "-c", "user.email=agent@multica.local"}
}

func branchCheckedOutAnywhere(ctx context.Context, repoPath, branch string) bool {
	out, err := gitQuery(ctx, repoPath, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return false
	}
	want := "branch refs/heads/" + branch
	for _, record := range strings.Split(out, "\x00\x00") {
		for _, field := range strings.Split(record, "\x00") {
			if field == want {
				return true
			}
		}
	}
	return false
}

// syncCleanSourceBranch advances refs/heads/<branch> to cleanTip (when the
// branch is not checked out elsewhere) and refreshes its Multica local-state
// checkpoint so Inspect/List immediately show it as merged and old dirty
// commits are no longer pinned.
func syncCleanSourceBranch(ctx context.Context, repoPath, branch, oldTip, cleanTip string) {
	if branch == "" || oldTip == "" || cleanTip == "" || oldTip == cleanTip {
		return
	}
	if branchCheckedOutAnywhere(ctx, repoPath, branch) {
		return
	}
	if _, err := gitQuery(ctx, repoPath, "update-ref", "refs/heads/"+branch, cleanTip, oldTip); err != nil {
		return
	}
	stateRef := refPrefix + "/" + branch
	existing, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", stateRef)
	if err != nil || strings.TrimSpace(existing) == "" {
		return
	}
	existing = strings.TrimSpace(existing)
	userState, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", existing+"^1")
	if err != nil || strings.TrimSpace(userState) == "" {
		userState = existing
	} else {
		userState = strings.TrimSpace(userState)
	}
	body, err := gitQuery(ctx, repoPath, "log", "-1", "--format=%B", existing)
	if err != nil {
		return
	}
	args := append(commitIdentityArgs(ctx, repoPath), "commit-tree", userState+"^{tree}", "-p", userState, "-p", cleanTip, "-m", strings.TrimRight(body, "\n"))
	record, err := gitQuery(ctx, repoPath, args...)
	if err != nil || strings.TrimSpace(record) == "" {
		return
	}
	_, _ = gitQuery(ctx, repoPath, "update-ref", stateRef, strings.TrimSpace(record))
}

func buildCleanMergeCommitMessage(ctx context.Context, repoPath, source, target, targetCommit, sourceCommit, taskTitle string) string {
	mergeBase, err := gitQuery(ctx, repoPath, "merge-base", targetCommit, sourceCommit)
	if err != nil || strings.TrimSpace(mergeBase) == "" {
		if title := githygiene.SanitizeSingleLine(taskTitle); title != "" {
			return fmt.Sprintf("合并任务：%s\n\n任务标题：%s\n合并来源：%s -> %s", title, title, source, target)
		}
		return fmt.Sprintf("合并 %s 到 %s", source, target)
	}
	mergeBase = strings.TrimSpace(mergeBase)
	out, _ := gitQuery(ctx, repoPath, "rev-list", "--reverse", "--first-parent", mergeBase+".."+sourceCommit)
	var commits []string
	for _, line := range strings.Split(out, "\n") {
		if sha := strings.TrimSpace(line); sha != "" {
			commits = append(commits, sha)
		}
	}
	changes, _ := githygiene.ListDiffChanges(ctx, repoPath, mergeBase, sourceCommit)
	return githygiene.BuildMergeCommitMessage(ctx, repoPath, source, target, taskTitle, commits, changes, nil)
}

func previewBranchHygiene(ctx context.Context, repoPath, targetRef, sourceRef string) *githygiene.Report {
	targetSHA, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", targetRef)
	if err != nil || strings.TrimSpace(targetSHA) == "" {
		return nil
	}
	sourceSHA, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", sourceRef)
	if err != nil || strings.TrimSpace(sourceSHA) == "" {
		return nil
	}
	scan, err := githygiene.ScanBranch(ctx, repoPath, strings.TrimSpace(targetSHA), strings.TrimSpace(sourceSHA))
	if err != nil || scan == nil || scan.PreviewReport == nil {
		return nil
	}
	uncovered := githygiene.FilterUncoveredPatterns(ctx, repoPath, scan.GitignorePatterns)
	return githygiene.BuildCleanLandingReport(scan, uncovered)
}
