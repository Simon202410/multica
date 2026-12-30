package execenv

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/multica-ai/multica/server/internal/gitbranch"
	"github.com/multica-ai/multica/server/internal/githygiene"
)

// AutoMergeTaskBranch merges a finalized task branch into the branch that was
// checked out in the local project when the task started. The repository lock
// covers only this short delivery section, so task execution never holds it
// while the agent is running.
//
// All commit merging and dirty-baseline stripping happen inside an isolated
// temporary worktree first so the user's live checkout is never touched unless
// a clean merged tip exists. When landing onto the user's checkout, only
// overlapping local edits are temporarily stashed, stale unmerged index entries
// left by earlier failed stash pops are self-healed, and a stash-restore
// conflict never leaves UU entries or conflict markers behind in the working
// tree (the user's conflicting edits stay safely preserved in git stash).
func AutoMergeTaskBranch(ctx context.Context, repoPath, source, sourceCommit, target string) gitbranch.Result {
	root, err := resolveGitRoot(repoPath)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonPathMissing, Message: err.Error()}
	}
	lease, err := lockGitRoot(root, gitSection{Op: "merge"}, nil)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonBusy, Message: err.Error()}
	}
	defer lease.unlock()

	target = strings.TrimSpace(target)
	if target == "" {
		target, err = runGitTrimmed(root, "symbolic-ref", "--short", "HEAD")
		if err != nil || target == "" {
			return gitbranch.Result{Reason: gitbranch.ReasonDetachedHead, Message: "the local project is not checked out on a branch"}
		}
	}
	targetCommit, err := runGitTrimmed(root, "rev-parse", "--verify", "refs/heads/"+target)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonBranchMissing, Message: err.Error()}
	}
	source = strings.TrimSpace(source)
	sourceCommit = strings.TrimSpace(sourceCommit)
	if sourceCommit == "" {
		sourceCommit, err = runGitTrimmed(root, "rev-parse", "--verify", "refs/heads/"+source)
		if err != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonBranchMissing, Message: err.Error()}
		}
	}
	if _, err := runGit(root, "merge-base", "--is-ancestor", sourceCommit, targetCommit); err == nil {
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonAlreadyMerged, Commit: targetCommit}
	}

	scan, err := githygiene.ScanBranch(ctx, root, targetCommit, sourceCommit)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	if len(scan.AgentCommits) == 0 {
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonAlreadyMerged, Commit: targetCommit}
	}

	taskTitle := githygiene.ReadBranchTitle(ctx, root, source)
	if taskTitle != "" || githygiene.HasBranchRecord(ctx, root, source) {
		scan.NeedsCleanLanding = true
	}

	// Step 1: Produce a clean merged tip in isolation (never touching the user's
	// checked-out working tree). When the task started from a dirty checkout or
	// carries temporary/uncertain files anywhere in its history, this strips
	// them cleanly, auto-updates .gitignore, and builds a Simplified Chinese
	// commit digest parented solely at targetCommit.
	mergedTip, alreadyMerged, extractedUncertain, hygieneReport, prepFailure := prepareCleanMergedTip(
		ctx, root, target, targetCommit, source, sourceCommit, taskTitle, scan,
	)
	if prepFailure != nil {
		return *prepFailure
	}
	if alreadyMerged && len(extractedUncertain) == 0 {
		if scan.NeedsCleanLanding {
			syncCleanSourceRef(root, source, sourceCommit, targetCommit)
		}
		if hygieneReport != nil && !hygieneReport.Empty() {
			_ = githygiene.WriteFeedback(ctx, root, source, hygieneReport)
		}
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonAlreadyMerged, Commit: targetCommit, Hygiene: hygieneReport}
	}

	// Step 2: Land the clean fast-forward descendant onto the target branch
	// without ever leaving unmerged index entries or conflict markers behind.
	var result gitbranch.Result
	if alreadyMerged {
		result = gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: targetCommit}
	} else {
		result = landMergedTipOntoTarget(ctx, root, target, targetCommit, mergedTip)
		if !result.OK {
			return result
		}
	}

	// Materialize any Tier 2 uncertain files into the checked-out target working
	// tree (or a hidden backup ref) so nothing is ever lost and the user can decide.
	if len(extractedUncertain) > 0 {
		targetPath, checkedOut, _ := autoMergeTargetWorktree(root, target)
		if !checkedOut {
			targetPath = ""
		}
		if matErr := githygiene.MaterializeUncertain(ctx, root, targetPath, source, extractedUncertain, hygieneReport); matErr != nil {
			result.Message = strings.TrimSpace(result.Message + "\n" + matErr.Error())
		}
	}

	if scan.NeedsCleanLanding && mergedTip != sourceCommit {
		syncCleanSourceRef(root, source, sourceCommit, mergedTip)
	}
	if hygieneReport != nil && !hygieneReport.Empty() {
		_ = githygiene.WriteFeedback(ctx, root, source, hygieneReport)
		result.Hygiene = hygieneReport
	}
	return result
}

func syncCleanSourceRef(root, source, sourceCommit, mergedTip string) {
	if _, checkedOut, err := autoMergeTargetWorktree(root, source); err == nil && checkedOut {
		return
	}
	if _, err := runGit(root, "update-ref", "refs/heads/"+source, mergedTip, sourceCommit); err == nil {
		refreshBranchRecordCheckpoint(root, source, mergedTip)
	}
}

func prepareCleanMergedTip(
	ctx context.Context,
	root, target, targetCommit, source, sourceCommit, taskTitle string,
	scan *githygiene.ScanResult,
) (mergedTip string, alreadyMerged bool, extractedUncertain []githygiene.ExtractedFile, report *githygiene.Report, failure *gitbranch.Result) {
	if scan.HasDirtyBaseline {
		return replayAgentCommitsOntoTarget(ctx, root, target, targetCommit, source, taskTitle, scan)
	}
	if scan.NeedsCleanLanding {
		return squashCleanMergeOntoTarget(ctx, root, target, targetCommit, source, sourceCommit, taskTitle, scan)
	}
	// Fast-forward when history is clean and allows it.
	if _, err := runGit(root, "merge-base", "--is-ancestor", targetCommit, sourceCommit); err == nil {
		if _, diffErr := runGit(root, "diff", "--quiet", targetCommit, sourceCommit); diffErr == nil {
			return targetCommit, true, nil, nil, nil
		}
		return sourceCommit, false, nil, nil, nil
	}

	tmpParent, err := os.MkdirTemp("", "multica-automerge-")
	if err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
		return "", false, nil, nil, &res
	}
	defer os.RemoveAll(tmpParent)

	tmpWorktree := filepath.Join(tmpParent, "wt")
	if out, err := runGit(root, "worktree", "add", "--detach", tmpWorktree, targetCommit); err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("create temporary merge worktree: %s: %v", strings.TrimSpace(out), err)}
		return "", false, nil, nil, &res
	}
	removed := false
	defer func() {
		if !removed {
			_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
		}
	}()

	diffChanges, _ := githygiene.ListDiffChanges(ctx, root, scan.MergeBase, sourceCommit)
	msg := githygiene.BuildMergeCommitMessage(ctx, root, source, target, taskTitle, scan.AgentCommits, diffChanges, nil)

	identity := commitIdentityArgs(root)
	args := append(append([]string(nil), identity...), "merge", "--no-edit", "-m", msg, sourceCommit)
	if out, err := runGit(tmpWorktree, args...); err != nil {
		conflicts, _ := unmergedPaths(tmpWorktree)
		_, _ = runGit(tmpWorktree, "merge", "--abort")
		if len(conflicts) > 0 {
			res := gitbranch.Result{Reason: gitbranch.ReasonConflict, Message: strings.TrimSpace(out), Paths: conflicts}
			return "", false, nil, nil, &res
		}
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("merge %s into %s: %s", source, target, strings.TrimSpace(out))}
		return "", false, nil, nil, &res
	}

	if _, err := runGit(tmpWorktree, "diff", "--quiet", targetCommit, "HEAD"); err == nil {
		_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
		removed = true
		return targetCommit, true, nil, nil, nil
	}
	tip, err := runGitTrimmed(tmpWorktree, "rev-parse", "--verify", "HEAD")
	if err != nil || tip == "" {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("resolve merged tip: %v", err)}
		return "", false, nil, nil, &res
	}
	_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
	removed = true
	return tip, false, nil, nil, nil
}

func squashCleanMergeOntoTarget(
	ctx context.Context,
	root, target, targetCommit, source, sourceCommit, taskTitle string,
	scan *githygiene.ScanResult,
) (string, bool, []githygiene.ExtractedFile, *githygiene.Report, *gitbranch.Result) {
	tmpParent, err := os.MkdirTemp("", "multica-automerge-")
	if err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
		return "", false, nil, nil, &res
	}
	defer os.RemoveAll(tmpParent)

	tmpWorktree := filepath.Join(tmpParent, "wt")
	if out, err := runGit(root, "worktree", "add", "--detach", tmpWorktree, targetCommit); err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("create temporary merge worktree: %s: %v", strings.TrimSpace(out), err)}
		return "", false, nil, nil, &res
	}
	removed := false
	defer func() {
		if !removed {
			_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
		}
	}()

	if out, err := runGit(tmpWorktree, "merge", "--squash", sourceCommit); err != nil {
		conflicts, _ := unmergedPaths(tmpWorktree)
		if !githygiene.TryResolveAutoIgnoreConflicts(ctx, tmpWorktree, conflicts, scan) {
			_, _ = runGit(tmpWorktree, "reset", "--hard", "HEAD")
			if len(conflicts) > 0 {
				res := gitbranch.Result{Reason: gitbranch.ReasonConflict, Message: strings.TrimSpace(out), Paths: conflicts}
				return "", false, nil, nil, &res
			}
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("merge %s into %s: %s", source, target, strings.TrimSpace(out))}
			return "", false, nil, nil, &res
		}
	}

	tip, empty, extracted, report, cleanErr := githygiene.StripAndCommitCleanMerge(
		ctx, root, tmpWorktree, targetCommit, source, target, taskTitle, scan,
	)
	if cleanErr != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: cleanErr.Error()}
		return "", false, nil, nil, &res
	}
	_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
	removed = true
	return tip, empty, extracted, report, nil
}

func landMergedTipOntoTarget(ctx context.Context, root, target, targetCommit, mergedTip string) gitbranch.Result {
	_ = ctx
	targetPath, checkedOut, err := autoMergeTargetWorktree(root, target)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	if !checkedOut {
		if out, err := runGit(root, "update-ref", "refs/heads/"+target, mergedTip, targetCommit); err != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("update %s: %s: %v", target, strings.TrimSpace(out), err)}
		}
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: mergedTip}
	}

	dirtyPaths, unmerged, err := inspectTargetWorkingTree(targetPath)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}

	var (
		healedConflictMarkers bool
		forceStashPaths       []string
	)
	if len(unmerged) > 0 {
		// Never interrupt an active manual merge/rebase/cherry-pick.
		if hasActiveGitSequencer(targetPath) {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonConflict,
				Message: fmt.Sprintf("local branch %q has an active git merge or rebase (%s); automatic merge was held", target, summarizeAutoMergePaths(unmerged, 5)),
				Paths:   unmerged,
			}
		}
		// Stale UU entries without an active sequencer come from an earlier failed
		// stash pop. Reset only the index stages so disk contents stay intact, then
		// stash them safely before landing the clean merge.
		healedConflictMarkers = anyFileHasConflictMarkers(targetPath, unmerged)
		if out, resetErr := runGit(targetPath, "reset", "--mixed", "HEAD"); resetErr != nil {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonGitError,
				Message: fmt.Sprintf("clear stale unmerged index on %q: %s: %v", target, strings.TrimSpace(out), resetErr),
				Paths:   unmerged,
			}
		}
		forceStashPaths = append(forceStashPaths, unmerged...)
		dirtyPaths, unmerged, err = inspectTargetWorkingTree(targetPath)
		if err != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
		}
		if len(unmerged) > 0 {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonConflict,
				Message: fmt.Sprintf("local branch %q still has unresolved files (%s)", target, summarizeAutoMergePaths(unmerged, 5)),
				Paths:   unmerged,
			}
		}
	}

	mergedFiles, err := diffChangedFiles(root, targetCommit, mergedTip)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	overlapping := unionPaths(overlappingAutoMergePaths(dirtyPaths, mergedFiles), forceStashPaths)

	if len(overlapping) == 0 {
		if out, err := runGit(targetPath, "merge", "--ff-only", mergedTip); err != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("fast-forward %s: %s", target, strings.TrimSpace(out))}
		}
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: mergedTip}
	}

	stashRef, stashedPaths, stashErr := stashTargetPaths(targetPath, overlapping)
	if stashErr != nil {
		return gitbranch.Result{
			Reason:  gitbranch.ReasonUntrackedConflict,
			Message: fmt.Sprintf("local branch %q has overlapping uncommitted changes that could not be stashed: %v", target, stashErr),
			Paths:   overlapping,
		}
	}

	if out, err := runGit(targetPath, "merge", "--ff-only", mergedTip); err != nil {
		if stashRef != "" {
			if restoreErr := popTargetStashOntoOriginal(targetPath, stashRef); restoreErr != nil {
				return gitbranch.Result{
					Reason:  gitbranch.ReasonGitError,
					Message: fmt.Sprintf("fast-forward %s failed (%s); local changes remain in stash %s: %v", target, strings.TrimSpace(out), stashRef, restoreErr),
				}
			}
		}
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("fast-forward %s: %s", target, strings.TrimSpace(out))}
	}

	if stashRef == "" {
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: mergedTip}
	}

	// If we just self-healed a working tree that carried stale conflict markers
	// from an earlier broken stash pop, do not re-inject those markers on top of
	// the clean merged result; keep the backup safely in git stash.
	if healedConflictMarkers {
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: mergedTip}
	}

	// Apply without dropping first so a conflict can be cleaned up without ever
	// losing the user's edits or poisoning the working tree with UU markers.
	if applied := applyStashCleanly(targetPath, stashRef, stashedPaths); applied {
		_, _ = runGit(targetPath, "stash", "drop", stashRef)
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonMerged, Commit: mergedTip}
	}

	// Reapplying local edits conflicted with the merged commit. Keep the merged
	// branch cleanly landed and leave the working tree free of UU entries and
	// conflict markers; the user's conflicting edits remain safely in git stash.
	conflicted, _ := unmergedPaths(targetPath)
	pathsToClear := unionPaths(stashedPaths, conflicted)
	clearPathsToHead(targetPath, pathsToClear)
	if len(conflicted) == 0 {
		conflicted = overlapping
	}
	return gitbranch.Result{
		OK:      true,
		Reason:  gitbranch.ReasonMergedStashConflict,
		Commit:  mergedTip,
		Paths:   conflicted,
		Message: fmt.Sprintf("merged cleanly; conflicting local edits in %s were preserved in git stash (%s)", summarizeAutoMergePaths(conflicted, 5), stashRef),
	}
}

func hasActiveGitSequencer(repoPath string) bool {
	for _, ref := range []string{"MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"} {
		if _, err := runGit(repoPath, "rev-parse", "--verify", "--quiet", ref); err == nil {
			return true
		}
	}
	for _, dir := range []string{"rebase-merge", "rebase-apply"} {
		gitPath, err := runGitTrimmed(repoPath, "rev-parse", "--git-path", dir)
		if err != nil || gitPath == "" {
			continue
		}
		if !filepath.IsAbs(gitPath) {
			gitPath = filepath.Join(repoPath, gitPath)
		}
		if _, statErr := os.Stat(gitPath); statErr == nil {
			return true
		}
	}
	return false
}

func anyFileHasConflictMarkers(repoPath string, paths []string) bool {
	for _, p := range paths {
		data, err := os.ReadFile(filepath.Join(repoPath, filepath.FromSlash(p)))
		if err != nil {
			continue
		}
		if textHasConflictMarkers(string(data)) {
			return true
		}
	}
	return false
}

func textHasConflictMarkers(text string) bool {
	var hasStart, hasMid, hasEnd bool
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, "\r")
		switch {
		case strings.HasPrefix(line, "<<<<<<< "):
			hasStart = true
		case line == "=======":
			if hasStart {
				hasMid = true
			}
		case strings.HasPrefix(line, ">>>>>>> "):
			if hasMid {
				hasEnd = true
			}
		}
		if hasStart && hasMid && hasEnd {
			return true
		}
	}
	return false
}

func blobHasConflictMarkers(root, spec string) bool {
	out, err := runGitStdout(root, "show", spec)
	if err != nil {
		return false
	}
	return textHasConflictMarkers(out)
}

// stashTargetPaths stashes only the overlapping paths so unrelated WIP in the
// user's checkout is never disturbed. Falls back to a full stash if pathspec
// stashing fails on an unusual path shape.
func stashTargetPaths(targetPath string, paths []string) (stashRef string, stashedPaths []string, err error) {
	beforeTop, _ := runGitTrimmed(targetPath, "rev-parse", "--verify", "--quiet", "refs/stash")

	args := []string{"stash", "push", "--include-untracked", "--message", "multica: automatic merge", "--"}
	args = append(args, paths...)
	out, pushErr := runGit(targetPath, args...)
	if pushErr != nil {
		// Fall back to full working-tree stash if pathspec stash failed.
		out, pushErr = runGit(targetPath, "stash", "push", "--include-untracked", "--message", "multica: automatic merge")
		if pushErr != nil {
			return "", nil, fmt.Errorf("stash local changes: %s: %w", strings.TrimSpace(out), pushErr)
		}
	}

	afterTop, revErr := runGitTrimmed(targetPath, "rev-parse", "--verify", "--quiet", "refs/stash")
	if revErr != nil || afterTop == "" || afterTop == beforeTop {
		// Nothing actually needed to be stashed (e.g. paths were clean).
		return "", nil, nil
	}
	stashRef = "stash@{0}"
	recorded := listStashPaths(targetPath, stashRef)
	if len(recorded) == 0 {
		recorded = paths
	}
	return stashRef, recorded, nil
}

func listStashPaths(targetPath, stashRef string) []string {
	out, err := runGitStdout(targetPath, "stash", "show", "--include-untracked", "--name-only", "-z", stashRef)
	if err != nil || out == "" {
		return nil
	}
	seen := make(map[string]struct{})
	for _, p := range strings.Split(out, "\x00") {
		p = strings.TrimSpace(filepath.ToSlash(p))
		if p != "" {
			seen[p] = struct{}{}
		}
	}
	res := make([]string, 0, len(seen))
	for p := range seen {
		res = append(res, p)
	}
	sort.Strings(res)
	return res
}

func applyStashCleanly(targetPath, stashRef string, stashedPaths []string) bool {
	if _, err := runGit(targetPath, "stash", "apply", "--index", stashRef); err == nil {
		if unmerged, _ := unmergedPaths(targetPath); len(unmerged) == 0 {
			return true
		}
	}
	// Reset only the paths touched by the failed --index attempt and retry
	// without --index (handles cases where only staged vs unstaged metadata
	// collided while the file diff itself applies cleanly).
	unmerged, _ := unmergedPaths(targetPath)
	clearPathsToHead(targetPath, unionPaths(stashedPaths, unmerged))
	if _, err := runGit(targetPath, "stash", "apply", stashRef); err == nil {
		if unmerged, _ := unmergedPaths(targetPath); len(unmerged) == 0 {
			return true
		}
	}
	return false
}

func popTargetStashOntoOriginal(targetPath, stashRef string) error {
	if _, err := runGit(targetPath, "stash", "pop", "--index", stashRef); err == nil {
		return nil
	}
	out, err := runGit(targetPath, "stash", "pop", stashRef)
	if err != nil {
		return fmt.Errorf("restore local changes: %s: %w", strings.TrimSpace(out), err)
	}
	return nil
}

// clearPathsToHead restores only the specified paths back to clean HEAD without
// disturbing any unrelated modified, staged, or untracked files in the tree.
func clearPathsToHead(targetPath string, paths []string) {
	if len(paths) == 0 {
		return
	}
	resetArgs := append([]string{"reset", "--"}, paths...)
	_, _ = runGit(targetPath, resetArgs...)

	var tracked []string
	for _, p := range paths {
		if _, err := runGit(targetPath, "cat-file", "-e", "HEAD:"+p); err == nil {
			tracked = append(tracked, p)
		} else {
			_ = os.Remove(filepath.Join(targetPath, filepath.FromSlash(p)))
		}
	}
	if len(tracked) > 0 {
		checkoutArgs := append([]string{"checkout", "HEAD", "--"}, tracked...)
		_, _ = runGit(targetPath, checkoutArgs...)
	}
}

func diffChangedFiles(root, fromCommit, toCommit string) ([]string, error) {
	out, err := runGitStdout(root, "diff", "--name-only", "-z", fromCommit, toCommit)
	if err != nil {
		return nil, fmt.Errorf("list changed files between %s and %s: %w", shortID(fromCommit), shortID(toCommit), err)
	}
	seen := make(map[string]struct{})
	for _, p := range strings.Split(out, "\x00") {
		p = strings.TrimSpace(filepath.ToSlash(p))
		if p != "" {
			seen[p] = struct{}{}
		}
	}
	paths := make([]string, 0, len(seen))
	for p := range seen {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	return paths, nil
}

func unionPaths(a, b []string) []string {
	if len(a) == 0 && len(b) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(a)+len(b))
	for _, p := range a {
		if clean := strings.TrimSpace(filepath.ToSlash(p)); clean != "" {
			seen[clean] = struct{}{}
		}
	}
	for _, p := range b {
		if clean := strings.TrimSpace(filepath.ToSlash(p)); clean != "" {
			seen[clean] = struct{}{}
		}
	}
	out := make([]string, 0, len(seen))
	for p := range seen {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

func classifyAutoMergeCommits(root, mergeBase, sourceCommit string) (hasDirtyBaseline bool, agentCommits []string, err error) {
	out, err := runGitStdout(root, "log", "--reverse", "--first-parent", "--format=%H%x00%s", mergeBase+".."+sourceCommit)
	if err != nil {
		return false, nil, fmt.Errorf("list commits on task branch: %w", err)
	}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			continue
		}
		sha, subject, ok := strings.Cut(line, "\x00")
		if !ok || sha == "" {
			continue
		}
		switch subject {
		case baselineDirtySubject, baselineContinuedDirtySubject:
			hasDirtyBaseline = true
		case baselineCleanSubject:
			// Empty baseline marker; nothing to replay or filter out.
		default:
			agentCommits = append(agentCommits, sha)
		}
	}
	return hasDirtyBaseline, agentCommits, nil
}

func inspectTargetWorkingTree(targetPath string) (dirtyPaths []string, unmerged []string, err error) {
	out, err := runGitStdout(targetPath, "status", "--porcelain=v1", "-z")
	if err != nil {
		return nil, nil, err
	}
	if out == "" {
		return nil, nil, nil
	}
	dirtySeen := make(map[string]struct{})
	unmergedSeen := make(map[string]struct{})
	entries := strings.Split(out, "\x00")
	for i := 0; i < len(entries); i++ {
		entry := entries[i]
		if len(entry) < 4 {
			continue
		}
		x, y := entry[0], entry[1]
		path := filepath.ToSlash(entry[3:])
		isUnmerged := x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D')
		if isUnmerged {
			unmergedSeen[path] = struct{}{}
		} else {
			dirtySeen[path] = struct{}{}
		}
		// Rename/copy entries carry a second NUL-delimited path (the original path).
		if x == 'R' || x == 'C' || y == 'R' || y == 'C' {
			if i+1 < len(entries) {
				i++
				if orig := filepath.ToSlash(entries[i]); orig != "" {
					dirtySeen[orig] = struct{}{}
				}
			}
		}
	}
	for p := range dirtySeen {
		dirtyPaths = append(dirtyPaths, p)
	}
	for p := range unmergedSeen {
		unmerged = append(unmerged, p)
	}
	sort.Strings(dirtyPaths)
	sort.Strings(unmerged)
	return dirtyPaths, unmerged, nil
}

func overlappingAutoMergePaths(dirtyPaths, agentFiles []string) []string {
	if len(dirtyPaths) == 0 || len(agentFiles) == 0 {
		return nil
	}
	seen := make(map[string]struct{})
	for _, dirty := range dirtyPaths {
		cleanDirty := strings.TrimSuffix(dirty, "/")
		for _, agent := range agentFiles {
			cleanAgent := strings.TrimSuffix(agent, "/")
			if cleanDirty == cleanAgent ||
				strings.HasPrefix(cleanDirty, cleanAgent+"/") ||
				strings.HasPrefix(cleanAgent, cleanDirty+"/") {
				seen[cleanDirty] = struct{}{}
			}
		}
	}
	if len(seen) == 0 {
		return nil
	}
	result := make([]string, 0, len(seen))
	for p := range seen {
		result = append(result, p)
	}
	sort.Strings(result)
	return result
}

func replayAgentCommitsOntoTarget(
	ctx context.Context,
	root, target, targetCommit, source, taskTitle string,
	scan *githygiene.ScanResult,
) (string, bool, []githygiene.ExtractedFile, *githygiene.Report, *gitbranch.Result) {
	mergeBase := scan.MergeBase
	agentCommits := scan.AgentCommits
	tmpParent, err := os.MkdirTemp("", "multica-automerge-")
	if err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
		return "", false, nil, nil, &res
	}
	defer os.RemoveAll(tmpParent)

	tmpWorktree := filepath.Join(tmpParent, "wt")
	if out, err := runGit(root, "worktree", "add", "--detach", tmpWorktree, targetCommit); err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("create temporary merge worktree: %s: %v", strings.TrimSpace(out), err)}
		return "", false, nil, nil, &res
	}
	removed := false
	defer func() {
		if !removed {
			_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
		}
	}()

	identity := commitIdentityArgs(root)
	for _, commit := range agentCommits {
		parentsOut, err := runGitTrimmed(root, "rev-list", "--parents", "-n", "1", commit)
		if err != nil {
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("inspect commit %s: %v", shortID(commit), err)}
			return "", false, nil, nil, &res
		}
		parents := strings.Fields(parentsOut)
		firstParent := ""
		if len(parents) >= 2 {
			firstParent = parents[1]
		}
		if len(parents) <= 2 {
			args := append(append([]string(nil), identity...), "cherry-pick", "--allow-empty", commit)
			if out, err := runGit(tmpWorktree, args...); err != nil {
				conflicts, _ := unmergedPaths(tmpWorktree)
				if len(conflicts) > 0 && githygiene.TryResolveAutoIgnoreConflicts(ctx, tmpWorktree, conflicts, scan) {
					commitArgs := append(append([]string(nil), identity...), "commit", "--no-edit", "--allow-empty")
					if cOut, cErr := runGit(tmpWorktree, commitArgs...); cErr == nil {
						continue
					} else {
						_, _ = runGit(tmpWorktree, "cherry-pick", "--abort")
						res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("commit replayed %s onto %s: %s", shortID(commit), target, strings.TrimSpace(cOut))}
						return "", false, nil, nil, &res
					}
				}
				if len(conflicts) > 0 && firstParent != "" && resolveConflictMarkerBaseline(root, tmpWorktree, mergeBase, targetCommit, firstParent, commit, conflicts) {
					commitArgs := append(append([]string(nil), identity...), "commit", "--no-edit", "--allow-empty")
					if cOut, cErr := runGit(tmpWorktree, commitArgs...); cErr == nil {
						continue
					} else {
						_, _ = runGit(tmpWorktree, "cherry-pick", "--abort")
						res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("commit replayed %s onto %s: %s", shortID(commit), target, strings.TrimSpace(cOut))}
						return "", false, nil, nil, &res
					}
				}
				_, _ = runGit(tmpWorktree, "cherry-pick", "--abort")
				if len(conflicts) > 0 {
					res := gitbranch.Result{Reason: gitbranch.ReasonConflict, Message: strings.TrimSpace(out), Paths: conflicts}
					return "", false, nil, nil, &res
				}
				res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("replay commit %s onto %s: %s", shortID(commit), target, strings.TrimSpace(out))}
				return "", false, nil, nil, &res
			}
			continue
		}

		// A merge commit cannot be cherry-picked without choosing a mainline.
		// Its first-parent diff is the agent's resolved result relative to the
		// task branch before it synchronized the target branch. Apply that diff
		// to the temporary target checkout, which keeps the user's baseline out
		// of the target while retaining conflict resolutions from the merge.
		patch, err := runGitStdout(root, "diff", "--binary", firstParent, commit, "--")
		if err != nil {
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("read merge commit %s: %v", shortID(commit), err)}
			return "", false, nil, nil, &res
		}
		if strings.TrimSpace(patch) == "" {
			continue
		}
		patchPath := filepath.Join(tmpParent, shortID(commit)+".patch")
		if err := os.WriteFile(patchPath, []byte(patch), 0o600); err != nil {
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("save merge patch %s: %v", shortID(commit), err)}
			return "", false, nil, nil, &res
		}
		if out, err := runGit(tmpWorktree, "apply", "--3way", "--index", patchPath); err != nil {
			conflicts, _ := unmergedPaths(tmpWorktree)
			if len(conflicts) > 0 && resolveConflictMarkerBaseline(root, tmpWorktree, mergeBase, targetCommit, firstParent, commit, conflicts) {
				// Resolved cleanly by adopting the agent's cleaned file(s); fall
				// through to commit the staged result.
			} else {
				_, _ = runGit(tmpWorktree, "reset", "--hard", "HEAD")
				if len(conflicts) > 0 {
					res := gitbranch.Result{Reason: gitbranch.ReasonConflict, Message: fmt.Sprintf("merge commit %s needs manual merge: %s", shortID(commit), strings.TrimSpace(out)), Paths: conflicts}
					return "", false, nil, nil, &res
				}
				// The target may already contain the second parent's changes.
				if _, reverseErr := runGit(tmpWorktree, "apply", "--reverse", "--check", patchPath); reverseErr == nil {
					continue
				}
				// When the dirty baseline itself contained stale conflict markers,
				// git apply --3way may fail before recording unmerged paths. Check if
				// every file touched by this merge commit was cleaning conflict markers
				// from an untouched target file.
				changed, _ := diffChangedFiles(root, firstParent, commit)
				if len(changed) > 0 && resolveConflictMarkerBaseline(root, tmpWorktree, mergeBase, targetCommit, firstParent, commit, changed) {
					// Resolved cleanly; fall through to commit below.
				} else {
					res := gitbranch.Result{Reason: gitbranch.ReasonConflict, Message: fmt.Sprintf("merge commit %s needs manual merge: %s", shortID(commit), strings.TrimSpace(out))}
					return "", false, nil, nil, &res
				}
			}
		}
		if _, err := runGit(tmpWorktree, "diff", "--cached", "--quiet"); err == nil {
			continue
		}
		args := append(append([]string(nil), identity...), "commit", "-m", fmt.Sprintf("chore(agent): replay merge resolution %s", shortID(commit)))
		if out, err := runGit(tmpWorktree, args...); err != nil {
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("commit merge resolution %s: %s", shortID(commit), strings.TrimSpace(out))}
			return "", false, nil, nil, &res
		}
	}

	tip, empty, extracted, report, cleanErr := githygiene.StripAndCommitCleanMerge(
		ctx, root, tmpWorktree, targetCommit, source, target, taskTitle, scan,
	)
	if cleanErr != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: cleanErr.Error()}
		return "", false, nil, nil, &res
	}
	_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
	removed = true
	return tip, empty, extracted, report, nil
}

// resolveConflictMarkerBaseline recovers when a dirty baseline captured stale
// git conflict markers (e.g. from an earlier failed stash pop) and the agent
// intentionally cleaned and resolved those files while target stayed unchanged.
func resolveConflictMarkerBaseline(root, tmpWorktree, mergeBase, targetCommit, firstParent, commit string, paths []string) bool {
	if len(paths) == 0 {
		return false
	}
	for _, p := range paths {
		// Target branch must not have modified this file since the branch diverged.
		if _, err := runGit(root, "diff", "--quiet", mergeBase, targetCommit, "--", p); err != nil {
			return false
		}
		// The dirty baseline must have contained conflict markers, and the agent's
		// commit must have cleanly resolved them.
		if !blobHasConflictMarkers(root, firstParent+":"+p) || blobHasConflictMarkers(root, commit+":"+p) {
			return false
		}
	}
	for _, p := range paths {
		if _, err := runGit(root, "cat-file", "-e", commit+":"+p); err == nil {
			if _, err := runGit(tmpWorktree, "checkout", commit, "--", p); err != nil {
				return false
			}
			if _, err := runGit(tmpWorktree, "add", "--", p); err != nil {
				return false
			}
		} else {
			if _, err := runGit(tmpWorktree, "rm", "-f", "--", p); err != nil {
				return false
			}
		}
	}
	return true
}

func refreshBranchRecordCheckpoint(root, branch, checkpoint string) {
	existingRef, err := readUserStateRef(root, branch)
	if err != nil || existingRef == "" {
		return
	}
	rec, err := readBranchRecord(root, existingRef)
	if err != nil {
		return
	}
	userState, err := runGitTrimmed(root, "rev-parse", "--verify", "--quiet", existingRef+"^1")
	if err != nil || userState == "" {
		userState = existingRef
	}
	_, _ = writeBranchRecordWithTitle(root, branch, userState, checkpoint, rec.owner, rec.taskID, rec.taskTitle)
}

func summarizeAutoMergePaths(paths []string, limit int) string {
	if len(paths) <= limit {
		return strings.Join(paths, ", ")
	}
	return fmt.Sprintf("%s, … (+%d)", strings.Join(paths[:limit], ", "), len(paths)-limit)
}

func autoMergeTargetWorktree(repoPath, target string) (string, bool, error) {
	out, err := runGitTrimmed(repoPath, "worktree", "list", "--porcelain")
	if err != nil {
		return "", false, err
	}
	var path string
	for _, line := range strings.Split(out, "\n") {
		switch {
		case strings.HasPrefix(line, "worktree "):
			path = strings.TrimSpace(strings.TrimPrefix(line, "worktree "))
		case line == "branch refs/heads/"+target:
			if path == "" {
				return "", false, fmt.Errorf("local branch %q worktree has no path", target)
			}
			return path, true, nil
		case line == "":
			path = ""
		}
	}
	return "", false, nil
}
