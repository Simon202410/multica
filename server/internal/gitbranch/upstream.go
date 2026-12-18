package gitbranch

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// Upstream is the checked-out branch and the exact revision offered for pull.
type Upstream struct {
	Branch      string   `json:"branch"`
	Upstream    string   `json:"upstream"`
	LocalCommit string   `json:"localCommit"`
	Commit      string   `json:"commit"`
	Behind      int      `json:"behind"`
	Conflicts   []string `json:"conflicts,omitempty"`
}

func InspectUpstream(ctx context.Context, dir string, fetch bool) (*Upstream, error) {
	head, err := gitQuery(ctx, dir, "symbolic-ref", "--quiet", "HEAD")
	if exitCode(err) == 1 {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ref := strings.TrimSpace(head)
	info, err := gitQuery(ctx, dir, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)", ref)
	if err != nil {
		return nil, err
	}
	fields := strings.Split(strings.TrimSuffix(info, "\n"), "\x00")
	if len(fields) != 6 || fields[0] != ref || fields[2] == "" {
		return nil, nil
	}
	if fetch && fields[4] != "." {
		if !strings.HasPrefix(fields[2], "refs/remotes/") || !strings.HasPrefix(fields[5], "refs/heads/") {
			return nil, errors.New("unsupported upstream mapping")
		}
		cmd := exec.CommandContext(ctx, "git", "-C", dir, "fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--refmap=", "--", fields[4], "+"+fields[5]+":"+fields[2])
		cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		if err := cmd.Run(); err != nil {
			return nil, errors.New("could not fetch the configured upstream")
		}
	}
	tip, err := gitQuery(ctx, dir, "rev-parse", "--verify", fields[2]+"^{commit}")
	if err != nil {
		return nil, err
	}
	tip = strings.TrimSpace(tip)
	count, err := gitQuery(ctx, dir, "rev-list", "--count", fields[1]+".."+tip)
	if err != nil {
		return nil, err
	}
	behind, err := strconv.Atoi(strings.TrimSpace(count))
	if err != nil {
		return nil, err
	}
	conflicts, err := unmergedPaths(ctx, dir)
	if err != nil {
		return nil, err
	}
	return &Upstream{Conflicts: conflicts, Branch: strings.TrimPrefix(ref, "refs/heads/"), Upstream: fields[3], LocalCommit: fields[1], Commit: tip, Behind: behind}, nil
}

func PullUpstream(ctx context.Context, dir string, expected Upstream) Result {
	current, err := InspectUpstream(ctx, dir, false)
	if err != nil || current == nil || current.Branch != expected.Branch || current.Upstream != expected.Upstream || current.Commit != expected.Commit || current.LocalCommit != expected.LocalCommit {
		return failure("stale_review", "Review the upstream changes again.")
	}
	if len(current.Conflicts) > 0 {
		return Result{Reason: "working_tree_conflict", Paths: current.Conflicts, Message: strings.Join(current.Conflicts, "\n")}
	}
	if merging, err := mergeInProgress(ctx, dir); err != nil || merging {
		return failure(ReasonBusy, "A merge is already in progress.")
	}
	return mergeRefIntoHead(ctx, dir, current.Commit, current.Upstream, current.Branch, current.Commit, current.LocalCommit, false, "", "")
}
