package gitbranch

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func localTargets(ctx context.Context, dir, contains string) ([]string, error) {
	args := []string{"for-each-ref", "--format=%(refname:strip=2)"}
	if contains != "" {
		args = append(args, "--contains", contains)
	}
	out, err := gitQuery(ctx, dir, append(args, "refs/heads/")...)
	if err != nil {
		return nil, err
	}
	out = strings.TrimSuffix(out, "\n")
	if out == "" {
		return []string{}, nil
	}
	return strings.Split(out, "\n"), nil
}

func Targets(ctx context.Context, dir string) ([]string, error) { return localTargets(ctx, dir, "") }

func localTip(ctx context.Context, dir, name string) (string, error) {
	ref := "refs/heads/" + name
	if name == "" || strings.HasPrefix(name, "-") {
		return "", errors.New("invalid branch name")
	}
	if _, err := gitQuery(ctx, dir, "check-ref-format", ref); err != nil {
		return "", err
	}
	out, err := gitQuery(ctx, dir, "show-ref", "--verify", "--hash", ref)
	return strings.TrimSpace(out), err
}

func ReviewTarget(ctx context.Context, dir, source, target string) (Branch, error) {
	if source == target {
		return Branch{}, errors.New("choose another branch")
	}
	tip, err := localTip(ctx, dir, source)
	if err != nil {
		return Branch{}, err
	}
	base, err := localTip(ctx, dir, target)
	if err != nil {
		return Branch{}, err
	}
	review := Branch{Name: source, Commit: tip, Target: target, TargetCommit: base, State: StatePending}
	if _, err = gitQuery(ctx, dir, "merge-base", "--is-ancestor", tip, base); err == nil {
		review.State, review.MergedInto = StateMerged, target
		return review, nil
	} else if exitCode(err) != 1 {
		return Branch{}, err
	}
	if applied, ok := contentApplied(ctx, dir, base, tip); ok && applied {
		review.State, review.MergedInto = StateUnknown, target
	}
	changes, ok := changedFiles(ctx, dir, base, tip)
	if !ok {
		return Branch{}, errors.New("could not compare the selected branches")
	}
	review.Files, review.FilesTotal, review.Additions, review.Deletions = changes.Files, changes.Total, changes.Additions, changes.Deletions
	if review.State == StatePending {
		review.Hygiene = previewBranchHygiene(ctx, dir, base, tip)
	}
	return review, nil
}

func MergeIntoTarget(ctx context.Context, dir, source, target, tip, base string) Result {
	return MergeIntoTargetWithTitle(ctx, dir, source, target, tip, base, "")
}

func MergeIntoTargetWithTitle(ctx context.Context, dir, source, target, tip, base, taskTitle string) Result {
	reviewed, err := ReviewTarget(ctx, dir, source, target)
	if err != nil || reviewed.Commit != tip || reviewed.TargetCommit != base {
		return failure("stale_review", "Refresh the selected branches before merging.")
	}
	if reviewed.State == StateMerged {
		return Result{OK: true, Reason: ReasonAlreadyMerged, Commit: base}
	}
	if reviewed.State != StatePending {
		return failure("stale_review", "Review the changes already applied to the target.")
	}
	worktrees, err := gitQuery(ctx, dir, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return failure(ReasonGitError, err.Error())
	}
	for _, record := range strings.Split(worktrees, "\x00\x00") {
		fields := strings.Split(record, "\x00")
		if !strings.HasPrefix(fields[0], "worktree ") {
			continue
		}
		for _, field := range fields[1:] {
			if field == "branch refs/heads/"+target {
				worktreeDir := strings.TrimPrefix(fields[0], "worktree ")
				return mergeIntoHeadWithOptions(ctx, worktreeDir, source, target, tip, base, worktreeDir, taskTitle)
			}
		}
	}
	parent, err := os.MkdirTemp("", "multica-branch-merge-")
	if err != nil {
		return failure(ReasonGitError, err.Error())
	}
	defer os.Remove(parent)
	checkout := filepath.Join(parent, "checkout")
	if _, err = gitQuery(ctx, dir, "worktree", "add", "--no-guess-remote", "--", checkout, target); err != nil {
		return failure(ReasonGitError, err.Error())
	}
	// target is not checked out anywhere, so materializeDir is "" and any Tier 2
	// uncertain files are saved to a hidden backup ref instead of the disposable checkout.
	result := mergeIntoHeadWithOptions(ctx, checkout, source, target, tip, base, "", taskTitle)
	cleanup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if result.Reason == ReasonRollbackFail {
		result.Message += "\n" + checkout
		return result
	}
	if _, err := gitQuery(cleanup, dir, "worktree", "remove", "--", checkout); err != nil {
		result.Message += "\n" + err.Error() + "\n" + checkout
	}
	return result
}
