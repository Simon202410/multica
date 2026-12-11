package gitbranch

import (
	"context"
	"strings"
	"testing"
)

func TestPushMergedTargetsIndependently(t *testing.T) {
	ctx := context.Background()
	dir := newTestRepo(t)
	remote := t.TempDir()
	testGit(t, remote, "init", "--bare")
	testGit(t, dir, "remote", "add", "origin", remote)
	source := "agent/delivery"
	commitOn(t, dir, source, "delivered.txt", "change")
	recordDelivery(t, dir, source)
	testGit(t, dir, "merge", "--ff-only", source)
	testGit(t, dir, "branch", "release")
	read := func() Branch {
		t.Helper()
		rows, err := List(ctx, dir)
		if err != nil || len(rows) != 1 {
			t.Fatal(rows, err)
		}
		return rows[0]
	}
	branch := read()
	if branch.Pushed || len(branch.PushTargets) != 2 {
		t.Fatal(branch)
	}
	for index, target := range branch.PushTargets {
		if target.Remote != "origin" || target.Destination != target.Branch || target.Pushed {
			t.Fatal(target)
		}
		if got := PushMerged(ctx, dir, source, branch.Commit, target); !got.OK {
			t.Fatal(got)
		}
		got := read()
		if !got.PushTargets[index].Pushed || got.Pushed != (index == 1) {
			t.Fatal(got)
		}
		if tip := strings.TrimSpace(testGit(t, remote, "rev-parse", "refs/heads/"+target.Destination)); tip != target.Commit {
			t.Fatal(tip)
		}
	}
	target := branch.PushTargets[0]
	testGit(t, dir, "commit", "--allow-empty", "-m", "advance main")
	if got := PushMerged(ctx, dir, source, branch.Commit, target); got.OK || got.Reason != "stale_review" {
		t.Fatal(got)
	}
}
