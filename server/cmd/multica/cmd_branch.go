package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/spf13/cobra"

	"github.com/multica-ai/multica/server/internal/cli"
	"github.com/multica-ai/multica/server/internal/gitbranch"
	"github.com/multica-ai/multica/server/internal/githygiene"
)

// Delivered branches live in the member's own repository, so these commands work
// on a folder and need no server: the same answer the desktop app shows is
// available from a terminal.

var branchCmd = &cobra.Command{
	Use:   "branch",
	Short: "Inspect and merge the branches runs delivered into a folder",
	Long: "Work with the branches Multica's worktree runs handed back into a folder.\n\n" +
		"Both commands act on the folder itself, so they need no login and no server:\n" +
		"the repository is the only source of truth for what exists and what is merged.",
}

var branchListCmd = &cobra.Command{
	Use:   "list",
	Short: "List delivered branches and whether each one is merged",
	Long: "List the branches runs delivered into --path, newest outstanding work first.\n\n" +
		"A branch counts as merged when it is contained in the branch the folder is\n" +
		"checked out on or in the remote's default branch. A squash or rebase merge\n" +
		"rewrites the commits, so those show as \"already applied\" instead of unmerged.",
	Args: cobra.NoArgs,
	RunE: runBranchList,
}

var branchMergeCmd = &cobra.Command{
	Use:   "merge",
	Short: "Merge a delivered branch into the folder's current branch",
	Long: "Merge --branch into the branch --path is checked out on.\n\n" +
		"It refuses unless the working copy is clean (untracked files included) and the\n" +
		"folder is on a branch, and it rolls back to the commit it started from if the\n" +
		"merge fails. Nothing is pushed.",
	Args: cobra.NoArgs,
	RunE: runBranchMerge,
}

var branchPushCmd = &cobra.Command{
	Use: "push", Short: "Push a reviewed merge target to its configured remote", Args: cobra.NoArgs,
	RunE: func(cmd *cobra.Command, _ []string) error {
		flag := func(name string) string { v, _ := cmd.Flags().GetString(name); return v }
		ctx, cancel := context.WithTimeout(cmd.Context(), 5*time.Minute)
		defer cancel()
		result := gitbranch.PushMerged(ctx, flag("path"), flag("branch"), flag("commit"), gitbranch.PushTarget{Branch: flag("target"), Commit: flag("target-commit"), Remote: flag("remote"), Destination: flag("destination")})
		if err := cli.PrintJSON(cmd.OutOrStdout(), result); err != nil {
			return err
		}
		if !result.OK {
			return errors.New(result.Message)
		}
		return nil
	},
}

var upstreamCmd = &cobra.Command{
	Use: "upstream", Short: "Fetch and inspect the checked-out branch's upstream", Args: cobra.NoArgs,
	RunE: func(cmd *cobra.Command, _ []string) error {
		path, _ := cmd.Flags().GetString("path")
		ctx, cancel := context.WithTimeout(cmd.Context(), 60*time.Second)
		defer cancel()
		upstream, err := gitbranch.InspectUpstream(ctx, path, true)
		if err != nil {
			return err
		}
		return cli.PrintJSON(cmd.OutOrStdout(), map[string]any{"ok": true, "upstream": upstream})
	},
}

var pullCmd = &cobra.Command{
	Use: "pull", Short: "Pull a reviewed upstream revision into the checked-out branch", Args: cobra.NoArgs,
	RunE: func(cmd *cobra.Command, _ []string) error {
		flag := func(name string) string { value, _ := cmd.Flags().GetString(name); return value }
		ctx, cancel := context.WithTimeout(cmd.Context(), 5*time.Minute)
		defer cancel()
		result := gitbranch.PullUpstream(ctx, flag("path"), gitbranch.Upstream{Branch: flag("branch"), Upstream: flag("upstream"), Commit: flag("commit"), LocalCommit: flag("local-commit")})
		if err := cli.PrintJSON(cmd.OutOrStdout(), result); err != nil {
			return err
		}
		if !result.OK {
			return errors.New(result.Message)
		}
		return nil
	},
}

var branchAutoMergeCmd = &cobra.Command{
	Use:   "auto-merge",
	Short: "Set whether delivered worktree branches auto-merge for a folder",
	Args:  cobra.NoArgs,
	RunE: func(cmd *cobra.Command, _ []string) error {
		path, _ := cmd.Flags().GetString("path")
		enabled, _ := cmd.Flags().GetBool("enabled")
		ctx, cancel := context.WithTimeout(cmd.Context(), 10*time.Second)
		defer cancel()
		if err := gitbranch.SetAutoMerge(ctx, path, enabled); err != nil {
			_ = cli.PrintJSON(cmd.OutOrStdout(), map[string]any{"ok": false, "error": err.Error()})
			return err
		}
		return cli.PrintJSON(cmd.OutOrStdout(), map[string]any{"ok": true, "auto_merge": enabled})
	},
}

func init() {
	upstreamCmd.Flags().String("path", "", "Repository folder")
	_ = upstreamCmd.MarkFlagRequired("path")
	for _, name := range []string{"path", "branch", "upstream", "commit", "local-commit"} {
		pullCmd.Flags().String(name, "", "Reviewed "+name)
		_ = pullCmd.MarkFlagRequired(name)
	}
	branchCmd.AddCommand(upstreamCmd, pullCmd)
	for _, name := range []string{"path", "branch", "commit", "target", "target-commit", "remote", "destination"} {
		branchPushCmd.Flags().String(name, "", "Reviewed "+name)
		_ = branchPushCmd.MarkFlagRequired(name)
	}
	branchCmd.AddCommand(branchPushCmd)
	branchListCmd.Flags().String("path", "", "Folder inside the repository (required)")
	branchListCmd.Flags().String("branch", "", "Source branch to preview")
	branchListCmd.Flags().String("target", "", "Local target branch to preview")
	branchListCmd.Flags().String("output", "table", "Output format: table or json")

	branchMergeCmd.Flags().String("path", "", "Folder inside the repository (required)")
	branchMergeCmd.Flags().String("branch", "", "Branch to merge (required)")
	branchMergeCmd.Flags().String("target", "", "Expected checked-out target branch")
	branchMergeCmd.Flags().String("target-commit", "", "Reviewed target commit for an explicit local destination")
	branchMergeCmd.Flags().String("commit", "", "Expected source commit")
	branchMergeCmd.Flags().String("title", "", "Optional task title for the merge commit summary")
	branchMergeCmd.Flags().String("output", "json", "Output format: table or json")

	branchAutoMergeCmd.Flags().String("path", "", "Folder inside the repository (required)")
	_ = branchAutoMergeCmd.MarkFlagRequired("path")
	branchAutoMergeCmd.Flags().Bool("enabled", true, "Whether worktree deliveries auto-merge")

	branchCmd.AddCommand(branchListCmd)
	branchCmd.AddCommand(branchMergeCmd)
	branchCmd.AddCommand(branchAutoMergeCmd)
}

// branchListResult is the CLI's JSON contract with the desktop app, which shells
// out to this command rather than reimplementing the git checks.
type branchListResult struct {
	OK        bool               `json:"ok"`
	Path      string             `json:"path"`
	AutoMerge bool               `json:"auto_merge"`
	Targets   []string           `json:"targets,omitempty"`
	Branches  []gitbranch.Branch `json:"branches"`
	Error     string             `json:"error,omitempty"`
}

func runBranchList(cmd *cobra.Command, _ []string) error {
	path, _ := cmd.Flags().GetString("path")
	if path == "" {
		return errors.New("--path is required")
	}
	output, _ := cmd.Flags().GetString("output")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	source, _ := cmd.Flags().GetString("branch")
	target, _ := cmd.Flags().GetString("target")
	var branches []gitbranch.Branch
	var err error
	if target != "" || source != "" {
		var review gitbranch.Branch
		review, err = gitbranch.ReviewTarget(ctx, path, source, target)
		branches = []gitbranch.Branch{review}
	} else {
		branches, err = gitbranch.List(ctx, path)
	}
	if err != nil {
		if output == "json" {
			_ = cli.PrintJSON(os.Stdout, branchListResult{Path: path, Branches: []gitbranch.Branch{}, Error: err.Error()})
		}
		return err
	}

	if output == "json" {
		targets, err := gitbranch.Targets(ctx, path)
		if err != nil {
			return err
		}
		return cli.PrintJSON(os.Stdout, branchListResult{
			OK:        true,
			Path:      path,
			AutoMerge: gitbranch.AutoMergeEnabled(ctx, path),
			Branches:  branches,
			Targets:   targets,
		})
	}

	rows := make([][]string, 0, len(branches))
	for _, b := range branches {
		state := b.State
		if b.MergedInto != "" {
			state = fmt.Sprintf("%s (%s)", b.State, b.MergedInto)
		}
		changes := ""
		if b.FilesTotal > 0 {
			changes = fmt.Sprintf("%d files, +%d -%d", b.FilesTotal, b.Additions, b.Deletions)
		}
		rows = append(rows, []string{b.Name, state, changes, b.DeliveredAt})
	}
	cli.PrintTable(os.Stdout, []string{"BRANCH", "STATE", "CHANGES", "DELIVERED"}, rows)
	return nil
}

func runBranchMerge(cmd *cobra.Command, _ []string) error {
	path, _ := cmd.Flags().GetString("path")
	branch, _ := cmd.Flags().GetString("branch")
	output, _ := cmd.Flags().GetString("output")
	if path == "" {
		return errors.New("--path is required")
	}
	if branch == "" {
		return errors.New("--branch is required")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	target, _ := cmd.Flags().GetString("target")
	commit, _ := cmd.Flags().GetString("commit")
	title, _ := cmd.Flags().GetString("title")
	var result gitbranch.Result
	targetCommit, _ := cmd.Flags().GetString("target-commit")
	if targetCommit != "" {
		result = gitbranch.MergeIntoTargetWithTitle(ctx, path, branch, target, commit, targetCommit, title)
	} else if target != "" || commit != "" {
		result = gitbranch.MergeReviewedWithTitle(ctx, path, branch, target, commit, title)
	} else {
		result = gitbranch.MergeWithTitle(ctx, path, branch, title)
	}
	if output == "json" {
		if err := cli.PrintJSON(os.Stdout, result); err != nil {
			return err
		}
	} else if result.OK {
		fmt.Printf("merged %s (%s)\n", branch, result.Reason)
		if summary := githygiene.FormatReportSummary(result.Hygiene); summary != "" {
			fmt.Println(summary)
		}
	} else {
		fmt.Printf("merge failed (%s): %s\n", result.Reason, result.Message)
	}

	if !result.OK {
		// Non-zero exit so a script notices; the JSON on stdout is still the
		// full answer, which is what the desktop app reads.
		return fmt.Errorf("merge failed: %s", result.Reason)
	}
	return nil
}
