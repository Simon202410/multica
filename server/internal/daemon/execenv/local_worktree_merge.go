package execenv

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/multica-ai/multica/server/internal/gitbranch"
)

// AutoMergeTaskBranch merges a finalized task branch into the branch that was
// checked out in the local project when the task started. The repository lock
// covers only this short delivery section, so task execution never holds it
// while the agent is running.
func AutoMergeTaskBranch(ctx context.Context, repoPath, source, sourceCommit, target string) gitbranch.Result {
	root, err := resolveGitRoot(repoPath)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonPathMissing, Message: err.Error()}
	}
	unlock, err := lockGitRoot(root, nil)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonBusy, Message: err.Error()}
	}
	defer unlock()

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

	mergeBase, err := runGitTrimmed(root, "merge-base", targetCommit, sourceCommit)
	if err != nil || mergeBase == "" {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("find merge base between %s and %s: %v", target, source, err)}
	}
	hasDirtyBaseline, agentCommits, err := classifyAutoMergeCommits(root, mergeBase, sourceCommit)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	if len(agentCommits) == 0 {
		return gitbranch.Result{OK: true, Reason: gitbranch.ReasonAlreadyMerged, Commit: targetCommit}
	}
	agentFiles, err := autoMergeChangedFiles(root, mergeBase, sourceCommit, hasDirtyBaseline, agentCommits)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}

	// Only the target branch's checkout matters here. Unrelated dirty or
	// untracked files in the user's checkout should not block automatic merge;
	// hold only when the working copy has unresolved conflicts or uncommitted
	// edits overlapping the files this task actually changed.
	targetPath, checkedOut, err := autoMergeTargetWorktree(root, target)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	if checkedOut {
		dirtyPaths, unmerged, statusErr := inspectTargetWorkingTree(targetPath)
		if statusErr != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: statusErr.Error()}
		}
		if len(unmerged) > 0 {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonConflict,
				Message: fmt.Sprintf("local branch %q has unresolved merge conflicts (%s); automatic merge was held", target, summarizeAutoMergePaths(unmerged, 5)),
				Paths:   unmerged,
			}
		}
		if overlapping := overlappingAutoMergePaths(dirtyPaths, agentFiles); len(overlapping) > 0 {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonUntrackedConflict,
				Message: fmt.Sprintf("local branch %q has uncommitted changes in overlapping files (%s); automatic merge was held so they remain untouched", target, summarizeAutoMergePaths(overlapping, 5)),
				Paths:   overlapping,
			}
		}
	}

	if !hasDirtyBaseline {
		return gitbranch.MergeIntoTarget(ctx, root, source, target, sourceCommit, targetCommit)
	}

	// When the worktree started from a dirty local directory, the task branch
	// carries a daemon baseline commit with the user's WIP/untracked files.
	// Replay only the agent's own commits onto the target tip so the user's
	// uncommitted files are never committed into the target branch.
	cleanTip, replayRes := replayAgentCommitsOntoTarget(root, target, targetCommit, source, agentCommits)
	if replayRes != nil {
		return *replayRes
	}
	if out, err := runGit(root, "update-ref", "refs/heads/"+source, cleanTip, sourceCommit); err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("update branch %s: %s: %v", source, strings.TrimSpace(out), err)}
	}
	result := gitbranch.MergeIntoTarget(ctx, root, source, target, cleanTip, targetCommit)
	if !result.OK {
		_, _ = runGit(root, "update-ref", "refs/heads/"+source, sourceCommit, cleanTip)
		return result
	}
	refreshBranchRecordCheckpoint(root, source, cleanTip)
	return result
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

func autoMergeChangedFiles(root, mergeBase, sourceCommit string, hasDirtyBaseline bool, agentCommits []string) ([]string, error) {
	seen := make(map[string]struct{})
	addNulPaths := func(out string) {
		for _, p := range strings.Split(out, "\x00") {
			p = strings.TrimSpace(filepath.ToSlash(p))
			if p != "" {
				seen[p] = struct{}{}
			}
		}
	}
	if !hasDirtyBaseline {
		out, err := runGitStdout(root, "diff", "--name-only", "-z", mergeBase, sourceCommit)
		if err != nil {
			return nil, fmt.Errorf("list changed files on task branch: %w", err)
		}
		addNulPaths(out)
	} else {
		for _, commit := range agentCommits {
			out, err := runGitStdout(root, "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--root", commit)
			if err != nil {
				return nil, fmt.Errorf("list changed files for commit %s: %w", shortID(commit), err)
			}
			addNulPaths(out)
		}
	}
	paths := make([]string, 0, len(seen))
	for p := range seen {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	return paths, nil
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
				seen[cleanAgent] = struct{}{}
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

func replayAgentCommitsOntoTarget(root, target, targetCommit, source string, agentCommits []string) (string, *gitbranch.Result) {
	for _, commit := range agentCommits {
		parentsOut, err := runGitTrimmed(root, "rev-list", "--parents", "-n", "1", commit)
		if err != nil {
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("inspect commit %s: %v", shortID(commit), err)}
			return "", &res
		}
		if len(strings.Fields(parentsOut)) > 2 {
			res := gitbranch.Result{
				Reason:  gitbranch.ReasonConflict,
				Message: fmt.Sprintf("branch %q contains a merge commit on top of uncommitted local changes and could not be automatically replayed onto %q", source, target),
			}
			return "", &res
		}
	}

	tmpParent, err := os.MkdirTemp("", "multica-automerge-")
	if err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
		return "", &res
	}
	defer os.RemoveAll(tmpParent)

	tmpWorktree := filepath.Join(tmpParent, "wt")
	if out, err := runGit(root, "worktree", "add", "--detach", tmpWorktree, targetCommit); err != nil {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("create temporary merge worktree: %s: %v", strings.TrimSpace(out), err)}
		return "", &res
	}
	removed := false
	defer func() {
		if !removed {
			_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
		}
	}()

	identity := commitIdentityArgs(root)
	for _, commit := range agentCommits {
		args := append(append([]string(nil), identity...), "cherry-pick", "--allow-empty", commit)
		if out, err := runGit(tmpWorktree, args...); err != nil {
			conflicts, _ := unmergedPaths(tmpWorktree)
			_, _ = runGit(tmpWorktree, "cherry-pick", "--abort")
			if len(conflicts) > 0 {
				res := gitbranch.Result{
					Reason:  gitbranch.ReasonConflict,
					Message: strings.TrimSpace(out),
					Paths:   conflicts,
				}
				return "", &res
			}
			res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("replay commit %s onto %s: %s", shortID(commit), target, strings.TrimSpace(out))}
			return "", &res
		}
	}

	cleanTip, err := runGitTrimmed(tmpWorktree, "rev-parse", "--verify", "HEAD")
	if err != nil || cleanTip == "" {
		res := gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: fmt.Sprintf("resolve replayed tip: %v", err)}
		return "", &res
	}
	_ = removeLocalWorktreeDir(root, tmpWorktree, nil)
	removed = true
	return cleanTip, nil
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
	_, _ = writeBranchRecord(root, branch, userState, checkpoint, rec.owner, rec.taskID)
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
