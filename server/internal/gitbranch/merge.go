package gitbranch

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Merging a delivered branch into the branch the member is working on is the one
// place this package writes to their repository. What "safe" means here, in
// order:
//
//  1. Nothing runs unless the working copy is clean — no staged, unstaged or
//     untracked changes. A merge that starts on top of someone's edits can
//     produce a tree neither they nor git wrote.
//  2. Nothing runs on a detached HEAD: there is no branch to merge into and no
//     way to describe what happened afterwards.
//  3. Nothing runs while git itself is mid-operation (a lock file is present),
//     which is the honest local signal that another process — the daemon running
//     a task, or the member's own git — is working in that folder.
//  4. A failed merge is rolled back to the commit it started from, and the
//     result says so if that rollback did not work. Reporting "failed" while the
//     tree is half-merged would be worse than not merging at all.

// Outcomes. Reason is what the UI translates; Message carries the git output a
// human needs when the reason alone is not actionable.
const (
	ReasonMerged        = "merged"
	ReasonAlreadyMerged = "already_merged"
	ReasonDirtyTree     = "dirty_tree"
	ReasonDetachedHead  = "detached_head"
	ReasonConflict      = "conflict"
	ReasonBranchMissing = "branch_missing"
	ReasonBusy          = "busy"
	ReasonRollbackFail  = "rollback_failed"
	ReasonGitError      = "git_error"
	ReasonPathMissing   = "path_unavailable"
)

// Result reports what a merge did.
type Result struct {
	// OK is true only when the branch is now in the working branch — including
	// the case where it already was.
	OK bool `json:"ok"`
	// Reason is one of the Reason* constants; empty on an unexpected early exit.
	Reason string `json:"reason,omitempty"`
	// Message is git's own output, for the cases a reason cannot explain.
	Message string `json:"message,omitempty"`
	// Commit is the resulting HEAD.
	Commit string `json:"commit,omitempty"`
}

// Merge merges branch into the branch repoPath is checked out on.
func Merge(ctx context.Context, repoPath, branch string) Result {
	branch = strings.TrimSpace(branch)
	if !usablePath(repoPath) {
		return failure(ReasonPathMissing, "the folder is not available")
	}
	if branch == "" {
		return failure(ReasonBranchMissing, "no branch given")
	}
	return mergeIntoHead(ctx, repoPath, branch)
}

func failure(reason, message string) Result {
	return Result{Reason: reason, Message: message}
}

func mergeIntoHead(ctx context.Context, repoPath, branch string) Result {
	ref := "refs/heads/" + branch
	if _, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", ref); err != nil {
		if exitCode(err) == 1 {
			return failure(ReasonBranchMissing, "the branch no longer exists in this folder")
		}
		return failure(ReasonGitError, err.Error())
	}

	current, err := gitQuery(ctx, repoPath, "symbolic-ref", "--short", "HEAD")
	if err != nil {
		// git prints "ref HEAD is not a symbolic ref" and exits 128 on a
		// detached HEAD; anything else is a real failure.
		if strings.Contains(err.Error(), "not a symbolic ref") {
			return failure(ReasonDetachedHead, "this folder is not on a branch")
		}
		return failure(ReasonGitError, err.Error())
	}
	if strings.TrimSpace(current) == branch {
		return failure(ReasonAlreadyMerged, "the folder is already on that branch")
	}

	if busy, detail := gitBusy(repoPath); busy {
		return failure(ReasonBusy, detail)
	}

	// Clean working copy, untracked files included: the merge may have to write
	// them, and a half-merged tree is the one outcome nobody can recover from by
	// reading the message.
	if dirty, err := gitQuery(ctx, repoPath, "status", "--porcelain"); err != nil {
		return failure(ReasonGitError, err.Error())
	} else if paths := dirtyPaths(dirty); len(paths) > 0 {
		return failure(ReasonDirtyTree, dirtyPathsMessage(len(paths), paths))
	}

	before, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return failure(ReasonGitError, err.Error())
	}
	before = strings.TrimSpace(before)

	if _, err := gitQuery(ctx, repoPath, "merge-base", "--is-ancestor", ref, "HEAD"); err == nil {
		return Result{OK: true, Reason: ReasonAlreadyMerged, Commit: before}
	} else if exitCode(err) != 1 {
		return failure(ReasonGitError, err.Error())
	}

	// Fast-forward when history allows (the common case, and no merge commit to
	// explain); a real merge otherwise, so the result is one reviewable commit
	// instead of an interleaved history.
	if _, err := gitQuery(ctx, repoPath, "merge", "--ff-only", "--no-edit", ref); err != nil {
		if _, mergeErr := gitQuery(ctx, repoPath, "merge", "--no-ff", "--no-edit", ref); mergeErr != nil {
			return rollBack(ctx, repoPath, before, mergeErr)
		}
	}

	after, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return Result{OK: true, Reason: ReasonMerged}
	}
	return Result{OK: true, Reason: ReasonMerged, Commit: strings.TrimSpace(after)}
}

// gitBusy reports whether another git process is working in the repository.
//
// A lock file is git's own exclusion record: while the daemon commits a task's
// work, or the member's editor runs a fetch, the file exists. Everything this
// package does is short, so waiting a moment is friendlier than a flat refusal —
// but not indefinitely, because the caller is a click waiting for an answer.
func gitBusy(repoPath string) (bool, string) {
	deadline := time.Now().Add(5 * time.Second)
	for {
		lock, err := lockPath(repoPath)
		if err != nil {
			// Cannot tell where .git is; let git report the real problem.
			return false, ""
		}
		if _, statErr := os.Stat(lock); statErr != nil {
			return false, ""
		}
		if time.Now().After(deadline) {
			return true, "another git operation is using this folder"
		}
		time.Sleep(150 * time.Millisecond)
	}
}

// lockPath resolves the index lock inside the repository git would use for
// repoPath, which is not always repoPath/.git (a linked worktree has a file
// there pointing elsewhere).
func lockPath(repoPath string) (string, error) {
	out, err := gitQuery(context.Background(), repoPath, "rev-parse", "--git-path", "index.lock")
	if err != nil {
		return "", err
	}
	path := strings.TrimSpace(out)
	if path == "" {
		return "", errors.New("no git path")
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(repoPath, path)
	}
	return path, nil
}

// rollBack restores the commit the merge started from and describes what went
// wrong. When the rollback itself fails the report names both commits and says
// so — that is the one state a human has to look at.
func rollBack(ctx context.Context, repoPath, before string, mergeErr error) Result {
	// Read the unmerged paths BEFORE aborting: --abort clears them, and they are
	// what makes the failure actionable.
	conflicted := false
	if conflicts, err := gitQuery(ctx, repoPath, "ls-files", "-u"); err == nil {
		conflicted = strings.TrimSpace(conflicts) != ""
	}
	_, _ = gitQuery(ctx, repoPath, "merge", "--abort")

	after, err := gitQuery(ctx, repoPath, "rev-parse", "HEAD")
	if err != nil {
		return failure(ReasonRollbackFail, "the merge failed and the folder could not be inspected afterwards: "+mergeErr.Error())
	}
	after = strings.TrimSpace(after)
	if after != before {
		return failure(ReasonRollbackFail, "the merge failed and the folder is now at "+shortSHA(after)+" instead of "+shortSHA(before))
	}

	if conflicted {
		return failure(ReasonConflict, firstLines(mergeErr.Error(), 3))
	}
	return failure(ReasonGitError, firstLines(mergeErr.Error(), 3))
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
