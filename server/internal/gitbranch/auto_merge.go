package gitbranch

import (
	"context"
	"errors"
	"strings"
)

// autoMergeConfigKey stores this machine's worktree auto-merge preference in
// the repository's local .git/config so both the bundled desktop CLI and local
// daemon share one source of truth without depending on cloud server fields.
const autoMergeConfigKey = "multica.autoMerge"

// AutoMergeEnabled reports whether automatic merging of delivered worktree
// branches is enabled for the repository at dir. Unset defaults to true.
func AutoMergeEnabled(ctx context.Context, dir string) bool {
	if strings.TrimSpace(dir) == "" {
		return true
	}
	out, err := gitQuery(ctx, dir, "config", "--bool", "--get", autoMergeConfigKey)
	if err != nil {
		return true
	}
	return strings.TrimSpace(out) != "false"
}

// SetAutoMerge persists this machine's worktree auto-merge preference into the
// repository's local .git/config.
func SetAutoMerge(ctx context.Context, dir string, enabled bool) error {
	if strings.TrimSpace(dir) == "" {
		return errors.New("repository path is required")
	}
	if _, err := gitQuery(ctx, dir, "rev-parse", "--git-dir"); err != nil {
		return err
	}
	value := "false"
	if enabled {
		value = "true"
	}
	_, err := gitQuery(ctx, dir, "config", "--local", autoMergeConfigKey, value)
	return err
}
