package gitbranch

import (
	"context"
	"os"
	"os/exec"
	"slices"
	"strings"

	"github.com/multica-ai/multica/server/internal/githygiene"
)

type PushTarget struct {
	Branch      string `json:"branch"`
	Commit      string `json:"commit"`
	Remote      string `json:"remote,omitempty"`
	Destination string `json:"destination,omitempty"`
	Pushed      bool   `json:"pushed"`
	tracking    string
}

func pushTargets(ctx context.Context, dir string) (map[string]PushTarget, error) {
	remotes, err := gitQuery(ctx, dir, "remote")
	if err != nil {
		return nil, err
	}
	names := strings.Fields(remotes)
	fallback := ""
	if slices.Contains(names, "origin") {
		fallback = "origin"
	} else if len(names) == 1 {
		fallback = names[0]
	}
	format := "%(refname:strip=2)%00%(objectname)%00%(push:remotename)%00%(push:remoteref)%00%(push)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)"
	out, err := gitQuery(ctx, dir, "for-each-ref", "--format="+format, "refs/heads/")
	if err != nil {
		return nil, err
	}
	targets := map[string]PushTarget{}
	for _, line := range strings.Split(strings.TrimSuffix(out, "\n"), "\n") {
		fields := strings.Split(line, "\x00")
		if len(fields) != 8 {
			continue
		}
		name := fields[0]
		target := PushTarget{Branch: name, Commit: fields[1]}
		remote := fields[2]
		if remote == "" {
			remote = fields[5]
		}
		if remote == "" {
			remote = fallback
		}
		if slices.Contains(names, remote) {
			destRef, tracking := fields[3], fields[4]
			if destRef == "" && remote == fields[5] {
				destRef, tracking = fields[6], fields[7]
			}
			if destRef == "" {
				destRef = "refs/heads/" + name
			}
			if dest, ok := strings.CutPrefix(destRef, "refs/heads/"); ok {
				target.Remote, target.Destination = remote, dest
				if tracking == "" {
					tracking = "refs/remotes/" + remote + "/" + dest
				}
				target.tracking = tracking
			}
		}
		targets[name] = target
	}
	return targets, nil
}

func PushMerged(ctx context.Context, dir, source, sourceCommit string, expected PushTarget) Result {
	tip, err := localTip(ctx, dir, source)
	if err != nil || source == expected.Branch || tip != sourceCommit {
		return failure("stale_review", "Refresh the branch before pushing.")
	}
	targets, err := pushTargets(ctx, dir)
	target, ok := targets[expected.Branch]
	if err != nil || !ok || target.Remote == "" || target.Remote != expected.Remote || target.Destination != expected.Destination || target.Commit != expected.Commit {
		return failure("stale_review", "The push destination or commit changed.")
	}
	if _, err = gitQuery(ctx, dir, "merge-base", "--is-ancestor", tip, target.Commit); err != nil {
		return failure("stale_review", "The target no longer contains the delivery.")
	}
	if guard, guardErr := githygiene.ScanPushRange(ctx, dir, target.tracking, target.Commit); guardErr == nil && guard != nil && guard.Blocked {
		return Result{
			Reason:  "hygiene_blocked",
			Message: guard.Message,
			Hygiene: &githygiene.Report{AutoCleaned: guard.AutoCleaned},
		}
	}
	cmd := exec.CommandContext(ctx, "git", "-C", dir, "-c", "remote."+target.Remote+".mirror=false", "push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no", "--", target.Remote, target.Commit+":refs/heads/"+target.Destination)
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if _, err = cmd.Output(); err != nil {
		return failure("push_failed", "Git could not push the reviewed commit.")
	}
	return Result{OK: true, Reason: "pushed", Commit: target.Commit}
}
