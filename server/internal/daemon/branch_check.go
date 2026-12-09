package daemon

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// A worktree run hands its work back as a branch in the member's own
// repository, and until something looked, "did I merge that run?" had no
// answer anywhere in the product. Only the machine holding the repository can
// answer it, so this loop asks the server which delivered branches are due,
// inspects each one read-only, and reports what it saw.
//
// Nothing here writes to the repository: every command is a query. The loop
// exists so a forgotten merge becomes visible on its own, without the user
// having to remember a branch name.
const (
	// branchStatusPollInterval bounds how long a merge the user just made stays
	// invisible. Checking costs one or two read-only git calls per outstanding
	// branch, so a short interval is cheap; the server also refuses to hand back
	// a branch it saw checked more recently than its own staleness window.
	branchStatusPollInterval = 10 * time.Minute
	// branchStatusFirstDelay lets startup settle before the first poll: the
	// daemon registers, syncs workspaces and recovers tasks around this time.
	branchStatusFirstDelay = 3 * time.Minute
	// branchStatusBatchLimit keeps one poll bounded. The server caps it too.
	branchStatusBatchLimit = 20
	// branchStatusCheckTimeout is per branch, not per poll: a path on a slow or
	// unresponsive mount must not hold the whole loop.
	branchStatusCheckTimeout = 15 * time.Second
)

// Branch observation states. They mirror the server's vocabulary exactly; the
// server rejects anything else, so an added state has to be added on both sides.
const (
	branchStatePending = "pending"
	branchStateMerged  = "merged"
	branchStateMissing = "missing"
	branchStateUnknown = "unknown"
)

// BranchCheckResult is one branch's observation, shaped for the report call.
type BranchCheckResult struct {
	ProjectID  string `json:"project_id"`
	Branch     string `json:"branch"`
	State      string `json:"state"`
	MergedInto string `json:"merged_into,omitempty"`
}

// branchObservation is what one read-only inspection established.
type branchObservation struct {
	state      string
	mergedInto string
}

// branchStatusLoop polls until the daemon shuts down.
func (d *Daemon) branchStatusLoop(ctx context.Context) {
	timer := time.NewTimer(branchStatusFirstDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			d.reportDeliveredBranches(ctx)
			// Fallback claim: a merge request queued while this machine was
			// offline never got its hint, and it must not sit until the member
			// clicks again.
			go d.claimBranchMerges(ctx)
			timer.Reset(branchStatusPollInterval)
		}
	}
}

// reportDeliveredBranches asks for the branches that are due and reports back
// what this machine can establish about them.
//
// Failures are logged at debug level and swallowed: this is a background
// visibility feature, and a server that is briefly unreachable must not fill
// the daemon log with warnings. An inspection that could not run — the path is
// gone, git is missing — is skipped entirely rather than reported, because
// "could not look" is not the same answer as "not merged" and recording it
// would show the user a state that no one established.
func (d *Daemon) reportDeliveredBranches(ctx context.Context) {
	targets, err := d.client.ListPendingBranchChecks(ctx, branchStatusBatchLimit)
	if err != nil {
		if ctx.Err() == nil {
			d.logger.Debug("branch status: list pending checks failed", "error", err)
		}
		return
	}
	if len(targets) == 0 {
		return
	}

	results := make([]BranchCheckResult, 0, len(targets))
	for _, target := range targets {
		if ctx.Err() != nil {
			return
		}
		checkCtx, cancel := context.WithTimeout(ctx, branchStatusCheckTimeout)
		observation, ok := inspectDeliveredBranch(checkCtx, target.RepoPath, target.Branch)
		cancel()
		if !ok {
			continue
		}
		results = append(results, BranchCheckResult{
			ProjectID:  target.ProjectID,
			Branch:     target.Branch,
			State:      observation.state,
			MergedInto: observation.mergedInto,
		})
	}
	if len(results) == 0 {
		return
	}
	if err := d.client.ReportBranchChecks(ctx, results); err != nil && ctx.Err() == nil {
		d.logger.Debug("branch status: report failed", "error", err, "count", len(results))
	}
}

// inspectDeliveredBranch answers where one delivered branch stands, using only
// read-only git queries inside repoPath.
//
// The second return value is false when the question could not be asked at all
// (bad path, not a repository, git failed). Callers must not turn that into a
// state: an unanswered question is not an observation.
func inspectDeliveredBranch(ctx context.Context, repoPath, branch string) (branchObservation, bool) {
	if !usableBranchCheckPath(repoPath) || strings.TrimSpace(branch) == "" {
		return branchObservation{}, false
	}

	ref := "refs/heads/" + branch
	if _, err := gitQuery(ctx, repoPath, "rev-parse", "--verify", "--quiet", ref); err != nil {
		// No such local ref. Distinguish "the branch is gone" from "git itself
		// failed" so a broken repository is not reported as a pile of missing
		// branches.
		if gitExitCode(err) == 1 {
			return branchObservation{state: branchStateMissing}, true
		}
		return branchObservation{}, false
	}

	compared := 0
	for _, target := range comparisonRefs(ctx, repoPath, branch) {
		compared++
		_, err := gitQuery(ctx, repoPath, "merge-base", "--is-ancestor", ref, target.ref)
		if err == nil {
			return branchObservation{state: branchStateMerged, mergedInto: target.name}, true
		}
		if gitExitCode(err) != 1 {
			return branchObservation{}, false
		}
		// Not an ancestor. A squash or rebase merge rewrites the commits, so
		// ancestry stays false even though the work is in — compare patches to
		// recognize that instead of reporting a finished merge as outstanding.
		if applied, ok := branchContentApplied(ctx, repoPath, target.ref, ref); ok && applied {
			return branchObservation{state: branchStateUnknown, mergedInto: target.name}, true
		}
	}

	if compared == 0 {
		// Nothing to compare against: the repository has no current branch and
		// no origin HEAD. Reporting pending would claim the branch is unmerged
		// without having checked it.
		return branchObservation{}, false
	}
	return branchObservation{state: branchStatePending}, true
}

type comparisonRef struct {
	name string // short name for display, e.g. "main"
	ref  string // full ref
}

// comparisonRefs lists what a delivered branch should be contained in: the
// branch the repository is checked out on now, and the remote's default branch.
// Both, because the user may have switched away from the branch they will
// merge into.
func comparisonRefs(ctx context.Context, repoPath, branch string) []comparisonRef {
	var refs []comparisonRef
	seen := map[string]bool{}

	add := func(name, full string) {
		if full == "" || seen[full] || name == branch || strings.HasSuffix(name, "/"+branch) {
			return
		}
		seen[full] = true
		refs = append(refs, comparisonRef{name: name, ref: full})
	}

	if head, err := gitQuery(ctx, repoPath, "symbolic-ref", "--short", "HEAD"); err == nil {
		name := strings.TrimSpace(head)
		if name != "" {
			add(name, "refs/heads/"+name)
		}
	}
	// origin/HEAD is a symref to the remote's default branch; --short prints
	// e.g. "origin/main".
	if out, err := gitQuery(ctx, repoPath, "symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"); err == nil {
		name := strings.TrimSpace(out)
		if short, ok := strings.CutPrefix(name, "origin/"); ok && short != "" {
			add(short, "refs/remotes/origin/"+short)
		}
	}
	return refs
}

// branchContentApplied reports whether every commit unique to headname is
// already applied on target with a different hash — what a squash or rebase
// merge leaves behind. git cherry prints "- <sha>" for such commits and
// "+ <sha>" for ones still missing.
func branchContentApplied(ctx context.Context, repoPath, target, headRef string) (bool, bool) {
	out, err := gitQuery(ctx, repoPath, "cherry", target, headRef)
	if err != nil {
		return false, false
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	pending := 0
	applied := 0
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		switch {
		case strings.HasPrefix(line, "+"):
			pending++
		case strings.HasPrefix(line, "-"):
			applied++
		}
	}
	return applied > 0 && pending == 0, true
}

// usableBranchCheckPath rejects anything this loop must not run git in. The
// path comes from the server (which took it from a member's resource), so it
// still has to look like the directory a member pinned: absolute and present.
// The commands are read-only, but a wrong path should produce no work at all.
func usableBranchCheckPath(repoPath string) bool {
	if repoPath == "" || !filepath.IsAbs(repoPath) {
		return false
	}
	info, err := os.Stat(repoPath)
	return err == nil && info.IsDir()
}

// gitQuery runs one read-only git command inside dir and returns its stdout.
func gitQuery(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", &gitError{err: err, stderr: strings.TrimSpace(stderr.String())}
	}
	return stdout.String(), nil
}

// gitError keeps the exit status so callers can tell git's "no" (exit 1, a
// real answer) from git's "failed" (anything else).
type gitError struct {
	err    error
	stderr string
}

func (e *gitError) Error() string {
	if e.stderr == "" {
		return e.err.Error()
	}
	return e.err.Error() + ": " + e.stderr
}

func (e *gitError) Unwrap() error { return e.err }

// gitExitCode returns the process exit code, or -1 when the command never ran.
func gitExitCode(err error) int {
	var ge *gitError
	if !errors.As(err, &ge) {
		return -1
	}
	var exitErr *exec.ExitError
	if errors.As(ge.err, &exitErr) {
		return exitErr.ExitCode()
	}
	return -1
}
