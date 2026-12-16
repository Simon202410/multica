package execenv

import (
	"context"
	"errors"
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
	// Only the target branch's checkout matters here. The local_directory may
	// point at another checkout of the same repository, and its user edits are
	// not part of this delivery. If main is checked out, keep its working copy
	// untouched by holding the automatic merge until those edits are committed
	// or moved aside. When main has no checkout, MergeIntoTarget creates a clean
	// temporary one and this check is intentionally skipped.
	targetPath, checkedOut, err := autoMergeTargetWorktree(root, target)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: err.Error()}
	}
	if checkedOut {
		status, statusErr := runGitTrimmed(targetPath, "status", "--porcelain")
		if statusErr != nil {
			return gitbranch.Result{Reason: gitbranch.ReasonGitError, Message: statusErr.Error()}
		}
		if status != "" {
			return gitbranch.Result{
				Reason:  gitbranch.ReasonUntrackedConflict,
				Message: "local main has uncommitted changes; automatic merge was held so they remain untouched",
			}
		}
	}
	targetCommit, err := runGitTrimmed(root, "rev-parse", "--verify", "refs/heads/"+target)
	if err != nil {
		return gitbranch.Result{Reason: gitbranch.ReasonBranchMissing, Message: err.Error()}
	}
	return gitbranch.MergeIntoTarget(ctx, repoPath, source, target, sourceCommit, targetCommit)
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
				return "", false, errors.New("local main worktree has no path")
			}
			return path, true, nil
		case line == "":
			path = ""
		}
	}
	return "", false, nil
}
