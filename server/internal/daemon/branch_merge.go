package daemon

import (
	"context"
	"path/filepath"
	"strings"
	"time"
)

// A member can ask the server to merge a delivered branch into the branch they
// are working on. The repository is on their machine, so the merge happens
// here: the server queues the request, hints this daemon, and this file carries
// it out.
//
// What "safe" means for this operation, in order:
//
//  1. Nothing runs unless the working copy is clean — no staged, unstaged or
//     untracked changes. A merge that starts on top of someone's edits can
//     produce a tree neither the user nor git wrote.
//  2. Nothing runs on a detached HEAD, because there is no branch to merge into
//     and no way to describe what happened afterwards.
//  3. The merge holds the same per-directory lock a task takes, so it cannot
//     interleave with a run writing into that directory.
//  4. A failed merge is rolled back to the commit it started from, and the
//     report says so if that rollback did not work. Reporting "failed" while
//     the tree is half-merged would be worse than not merging at all.

const (
	// branchMergeTimeout bounds one merge. A large repository can take a while;
	// the request is user-initiated and a timeout mid-merge is rolled back.
	branchMergeTimeout = 5 * time.Minute
	// branchMergeLockWait is how long a merge waits for a run to release the
	// directory before giving up and saying so, rather than queueing invisibly.
	branchMergeLockWait   = 60 * time.Second
	branchMergeClaimLimit = 5
)

// Merge outcomes. `reason` is what the client translates; `message` carries the
// git output a human needs when the reason alone is not actionable.
const (
	mergeReasonMerged        = "merged"
	mergeReasonAlreadyMerged = "already_merged"
	mergeReasonDirtyTree     = "dirty_tree"
	mergeReasonDetachedHead  = "detached_head"
	mergeReasonConflict      = "conflict"
	mergeReasonBranchMissing = "branch_missing"
	mergeReasonBusy          = "busy"
	mergeReasonRollbackFail  = "rollback_failed"
	mergeReasonGitError      = "git_error"
	mergeReasonPathMissing   = "path_unavailable"
)

// BranchMergeClaim is one queued merge handed to this daemon.
type BranchMergeClaim struct {
	ID                string `json:"id"`
	ProjectID         string `json:"project_id"`
	ProjectResourceID string `json:"project_resource_id"`
	WorkspaceID       string `json:"workspace_id"`
	RepoPath          string `json:"repo_path"`
	Branch            string `json:"branch"`
}

type mergeOutcome struct {
	status  string // merged | failed
	reason  string
	message string
	commit  string
}

func mergeFailed(reason, message string) mergeOutcome {
	return mergeOutcome{status: "failed", reason: reason, message: message}
}

// claimBranchMerges runs the queued merges for this daemon. One claim runs at a
// time: the hints arrive per runtime, so the same daemon can be woken for the
// same queue more than once.
func (d *Daemon) claimBranchMerges(ctx context.Context) {
	d.branchMergeMu.Lock()
	if d.branchMergeBusy {
		d.branchMergeMu.Unlock()
		return
	}
	d.branchMergeBusy = true
	d.branchMergeMu.Unlock()
	defer func() {
		d.branchMergeMu.Lock()
		d.branchMergeBusy = false
		d.branchMergeMu.Unlock()
	}()

	claims, err := d.client.ClaimProjectBranchMerges(ctx, branchMergeClaimLimit)
	if err != nil {
		if ctx.Err() == nil {
			d.logger.Debug("branch merge: claim failed", "error", err)
		}
		return
	}
	for _, claim := range claims {
		if ctx.Err() != nil {
			return
		}
		d.executeBranchMerge(ctx, claim)
	}
}

// executeBranchMerge carries one merge out and reports it. The report is sent
// even after the caller's context is cancelled (shutdown during a merge), so a
// merge that actually happened is never left looking queued forever.
func (d *Daemon) executeBranchMerge(ctx context.Context, claim BranchMergeClaim) {
	runCtx, cancel := context.WithTimeout(ctx, branchMergeTimeout)
	outcome := d.mergeDeliveredBranch(runCtx, claim)
	cancel()

	if outcome.status != "merged" {
		d.logger.Info("branch merge failed",
			"merge_id", claim.ID, "branch", claim.Branch, "reason", outcome.reason, "message", outcome.message)
	}
	reportCtx, cancelReport := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancelReport()
	if err := d.client.ReportProjectBranchMerge(reportCtx, claim.ID, outcome.status, outcome.reason, outcome.message, outcome.commit); err != nil && ctx.Err() == nil {
		d.logger.Debug("branch merge: report failed", "merge_id", claim.ID, "error", err)
	}
}

// mergeDeliveredBranch merges claim.Branch into the branch the repository is
// checked out on, holding that directory's lock for the whole operation.
func (d *Daemon) mergeDeliveredBranch(ctx context.Context, claim BranchMergeClaim) mergeOutcome {
	if !usableBranchCheckPath(claim.RepoPath) {
		return mergeFailed(mergeReasonPathMissing, "the folder is not available on this computer")
	}
	realPath, err := filepath.EvalSymlinks(claim.RepoPath)
	if err != nil {
		realPath = claim.RepoPath
	}

	// Same key a task takes, so a merge cannot interleave with a run writing
	// into the same working copy.
	lockCtx, cancel := context.WithTimeout(ctx, branchMergeLockWait)
	release, lockErr := d.localPathLocks.Acquire(lockCtx, realPath, "branch-merge:"+claim.ID, nil)
	cancel()
	if lockErr != nil {
		if ctx.Err() != nil {
			// Shutting down: leave the request claimed; it is re-handed out
			// after the stale window and re-checks the repository first.
			return mergeFailed(mergeReasonBusy, "the daemon stopped before the merge started")
		}
		return mergeFailed(mergeReasonBusy, "a run is using this folder right now")
	}
	defer release()

	return mergeBranchIntoHead(ctx, realPath, claim.Branch)
}

// mergeBranchIntoHead is the git work, separated from the daemon so it can be
// tested against real repositories.
func mergeBranchIntoHead(ctx context.Context, repoPath, branch string) mergeOutcome {
	ref := "refs/heads/" + branch
	if _, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", ref); err != nil {
		if gitExitCode(err) == 1 {
			return mergeFailed(mergeReasonBranchMissing, "the branch no longer exists in this folder")
		}
		return mergeFailed(mergeReasonGitError, err.Error())
	}

	current, err := gitQuery(ctx, repoPath, "symbolic-ref", "--short", "HEAD")
	if err != nil {
		// git prints "ref HEAD is not a symbolic ref" and exits 128 when the
		// repository is on a detached HEAD; anything else is a real failure.
		if strings.Contains(err.Error(), "not a symbolic ref") {
			return mergeFailed(mergeReasonDetachedHead, "this folder is not on a branch")
		}
		return mergeFailed(mergeReasonGitError, err.Error())
	}
	current = strings.TrimSpace(current)
	if current == branch {
		return mergeFailed(mergeReasonAlreadyMerged, "the folder is already on that branch")
	}

	// Clean working copy, untracked files included: a merge may have to write
	// them, and a half-merged tree is the one outcome nobody can recover from
	// by reading the message.
	if dirty, err := gitQuery(ctx, repoPath, "status", "--porcelain"); err != nil {
		return mergeFailed(mergeReasonGitError, err.Error())
	} else if paths := dirtyPaths(dirty); len(paths) > 0 {
		return mergeFailed(mergeReasonDirtyTree, dirtyPathsMessage(len(paths), paths))
	}

	before, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return mergeFailed(mergeReasonGitError, err.Error())
	}
	before = strings.TrimSpace(before)

	if _, err := gitQuery(ctx, repoPath, "merge-base", "--is-ancestor", ref, "HEAD"); err == nil {
		return mergeOutcome{status: "merged", reason: mergeReasonAlreadyMerged, commit: before}
	} else if gitExitCode(err) != 1 {
		return mergeFailed(mergeReasonGitError, err.Error())
	}

	// Fast-forward when history allows (the common case, and no merge commit to
	// explain); a real merge otherwise, so the result is one reviewable commit
	// instead of an interleaved history.
	if _, err := gitQuery(ctx, repoPath, "merge", "--ff-only", "--no-edit", ref); err != nil {
		if _, mergeErr := gitQuery(ctx, repoPath, "merge", "--no-ff", "--no-edit", ref); mergeErr != nil {
			return rollBackMerge(ctx, repoPath, before, mergeErr)
		}
	}

	after, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return mergeOutcome{status: "merged", reason: mergeReasonMerged}
	}
	return mergeOutcome{status: "merged", reason: mergeReasonMerged, commit: strings.TrimSpace(after)}
}

// rollBackMerge restores the commit the merge started from and describes what
// went wrong. When the rollback itself fails the report names both commits and
// says so — that is the one state a human has to look at.
func rollBackMerge(ctx context.Context, repoPath, before string, mergeErr error) mergeOutcome {
	// Read the unmerged paths BEFORE aborting: --abort clears them, and they are
	// what makes the failure actionable.
	conflicted := false
	if conflicts, err := gitQuery(ctx, repoPath, "ls-files", "-u"); err == nil {
		conflicted = strings.TrimSpace(conflicts) != ""
	}
	_, _ = gitQuery(ctx, repoPath, "merge", "--abort")

	after, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return mergeFailed(mergeReasonRollbackFail, "the merge failed and the folder could not be inspected afterwards: "+mergeErr.Error())
	}
	after = strings.TrimSpace(after)
	if after != before {
		return mergeFailed(mergeReasonRollbackFail, "the merge failed and the folder is now at "+shortSHA(after)+" instead of "+shortSHA(before))
	}

	if conflicted {
		return mergeFailed(mergeReasonConflict, firstLines(mergeErr.Error(), 3))
	}
	return mergeFailed(mergeReasonGitError, firstLines(mergeErr.Error(), 3))
}

// dirtyPaths splits `git status --porcelain` output into paths, dropping the
// status prefix. One entry per reported path.
func dirtyPaths(status string) []string {
	var paths []string
	for _, line := range strings.Split(status, "\n") {
		line = strings.TrimRight(line, "\r")
		if strings.TrimSpace(line) == "" {
			continue
		}
		// "XY path" or "XY old -> new" — the path starts at column 3.
		path := line
		if len(line) > 3 {
			path = strings.TrimSpace(line[3:])
		}
		paths = append(paths, path)
	}
	return paths
}

// dirtyPathsMessage names the first few offending paths so the failure is
// actionable without opening a terminal.
func dirtyPathsMessage(count int, paths []string) string {
	shown := paths
	if len(shown) > 3 {
		shown = shown[:3]
	}
	message := "the folder has uncommitted changes: " + strings.Join(shown, ", ")
	if count > len(shown) {
		message += ", …"
	}
	return message
}

func shortSHA(sha string) string {
	if len(sha) > 8 {
		return sha[:8]
	}
	return sha
}

func firstLines(text string, limit int) string {
	text = strings.TrimSpace(text)
	if text == "" {
		return ""
	}
	lines := strings.Split(text, "\n")
	if len(lines) > limit {
		lines = lines[:limit]
	}
	return strings.Join(lines, "\n")
}
