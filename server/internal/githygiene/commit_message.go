package githygiene

import (
	"context"
	"fmt"
	"path"
	"sort"
	"strings"
)

// StagedChange represents one file change staged for commit.
type StagedChange struct {
	Status string // A, M, D, R, etc.
	Path   string
}

const (
	maxSubjectsInMergeDigest = 10
	maxFilesInCommitDigest   = 15
	maxSubjectRunes          = 72
)

// BuildMergeCommitMessage builds a clear Simplified Chinese commit title and
// structured digest describing what was merged from source into target,
// including the task title when available plus any hygiene actions taken.
func BuildMergeCommitMessage(
	ctx context.Context,
	repoDir, source, target, taskTitle string,
	agentCommits []string,
	staged []StagedChange,
	report *Report,
) string {
	taskTitle = SanitizeSingleLine(taskTitle)
	if taskTitle == "" && repoDir != "" && source != "" {
		taskTitle = ReadBranchTitle(ctx, repoDir, source)
	}
	subjects := meaningfulCommitSubjects(ctx, repoDir, agentCommits)
	title := buildMergeTitle(source, target, taskTitle, subjects, staged)

	var b strings.Builder
	b.WriteString(title)
	b.WriteString("\n\n")
	if taskTitle != "" {
		fmt.Fprintf(&b, "任务标题：%s\n", taskTitle)
	}
	fmt.Fprintf(&b, "合并来源：%s -> %s\n", source, target)

	if len(staged) > 0 {
		b.WriteString("\n")
		writeFileChangeDigest(&b, staged)
	}

	if len(subjects) > 0 {
		b.WriteString("\n包含提交：\n")
		limit := min(len(subjects), maxSubjectsInMergeDigest)
		for _, s := range subjects[:limit] {
			fmt.Fprintf(&b, "- %s\n", s)
		}
		if len(subjects) > limit {
			fmt.Fprintf(&b, "- …… 另有 %d 条提交\n", len(subjects)-limit)
		}
	}

	if summary := FormatReportSummary(report); summary != "" {
		b.WriteString("\n卫生清理与反馈：\n")
		b.WriteString(summary)
		b.WriteString("\n")
	}

	return strings.TrimRight(b.String(), "\n")
}

// BuildAutoCommitMessage builds a clear Simplified Chinese commit message for
// Finalize auto-commits based on the task title and staged changes.
func BuildAutoCommitMessage(taskTitle string, staged []StagedChange, report *Report) string {
	taskTitle = SanitizeSingleLine(taskTitle)
	summaryLabel := summarizeTopAreas(staged)
	var title string
	switch {
	case taskTitle != "" && len(staged) > 0:
		title = fmt.Sprintf("自动提交：%s（共 %d 个文件）", taskTitle, len(staged))
	case taskTitle != "":
		title = fmt.Sprintf("自动提交：%s", taskTitle)
	case summaryLabel != "":
		title = fmt.Sprintf("自动提交任务改动：更新 %s（共 %d 个文件）", summaryLabel, len(staged))
	default:
		title = fmt.Sprintf("自动提交任务改动（共 %d 个文件）", len(staged))
	}
	title = truncateRunes(title, maxSubjectRunes)

	var b strings.Builder
	b.WriteString(title)
	b.WriteString("\n")

	if taskTitle != "" {
		fmt.Fprintf(&b, "\n任务标题：%s\n", taskTitle)
	}
	if len(staged) > 0 {
		b.WriteString("\n")
		writeFileChangeDigest(&b, staged)
	}
	if summary := FormatReportSummary(report); summary != "" {
		b.WriteString("\n卫生清理与反馈：\n")
		b.WriteString(summary)
		b.WriteString("\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

// ListStagedChanges returns the currently staged changes in workDir.
func ListStagedChanges(ctx context.Context, workDir string) ([]StagedChange, error) {
	out, err := gitStdout(ctx, workDir, "diff", "--cached", "--name-status", "--no-renames", "-z")
	if err != nil {
		return nil, err
	}
	return parseNameStatusNul(out), nil
}

// ListDiffChanges returns the file changes between baseCommit and headCommit.
func ListDiffChanges(ctx context.Context, repoDir, baseCommit, headCommit string) ([]StagedChange, error) {
	out, err := gitStdout(ctx, repoDir, "diff", "--name-status", "--no-renames", "-z", baseCommit, headCommit)
	if err != nil {
		return nil, err
	}
	return parseNameStatusNul(out), nil
}

func parseNameStatusNul(out string) []StagedChange {
	if out == "" {
		return nil
	}
	tokens := strings.Split(strings.TrimSuffix(out, "\x00"), "\x00")
	changes := make([]StagedChange, 0, len(tokens)/2)
	for i := 0; i+1 < len(tokens); i += 2 {
		status := strings.TrimSpace(tokens[i])
		p := normalizeRel(tokens[i+1])
		if status == "" || p == "" {
			continue
		}
		changes = append(changes, StagedChange{Status: status[:1], Path: p})
	}
	sort.Slice(changes, func(i, j int) bool {
		return changes[i].Path < changes[j].Path
	})
	return changes
}

func meaningfulCommitSubjects(ctx context.Context, repoDir string, commits []string) []string {
	var subjects []string
	seen := make(map[string]struct{})
	for _, sha := range commits {
		subj, err := gitTrimmed(ctx, repoDir, "log", "-1", "--format=%s", sha)
		if err != nil {
			continue
		}
		subj = strings.TrimSpace(subj)
		if subj == "" || isBoilerplateSubject(subj) {
			continue
		}
		if _, dup := seen[subj]; dup {
			continue
		}
		seen[subj] = struct{}{}
		subjects = append(subjects, subj)
	}
	return subjects
}

func isBoilerplateSubject(subj string) bool {
	switch subj {
	case BaselineDirtySubject, BaselineContinuedDirtySubject, BaselineCleanSubject:
		return true
	case "chore(agent): uncommitted changes from task",
		"chore(agent): put this turn's work back on its task branch":
		return true
	}
	return strings.HasPrefix(subj, "chore(agent): replay merge resolution ") ||
		strings.HasPrefix(subj, "自动提交任务改动") ||
		strings.HasPrefix(subj, "自动提交：")
}

func buildMergeTitle(source, target, taskTitle string, subjects []string, staged []StagedChange) string {
	var title string
	switch {
	case taskTitle != "":
		if areas := summarizeTopAreas(staged); areas != "" && len(staged) > 0 {
			title = fmt.Sprintf("合并任务：%s（更新 %s 等 %d 个文件）", taskTitle, areas, len(staged))
		} else {
			title = fmt.Sprintf("合并任务：%s", taskTitle)
		}
	case len(subjects) == 1:
		title = fmt.Sprintf("合并 %s：%s", source, subjects[0])
	case len(subjects) > 1:
		title = fmt.Sprintf("合并 %s：%s 等 %d 项提交", source, subjects[0], len(subjects))
	default:
		areas := summarizeTopAreas(staged)
		switch {
		case areas != "" && len(staged) > 0:
			title = fmt.Sprintf("合并 %s 到 %s：更新 %s（共 %d 个文件）", source, target, areas, len(staged))
		case len(staged) > 0:
			title = fmt.Sprintf("合并 %s 到 %s（共 %d 个文件）", source, target, len(staged))
		default:
			title = fmt.Sprintf("合并 %s 到 %s", source, target)
		}
	}
	return truncateRunes(title, maxSubjectRunes)
}

func writeFileChangeDigest(b *strings.Builder, changes []StagedChange) {
	var added, modified, deleted int
	for _, c := range changes {
		switch c.Status {
		case "A":
			added++
		case "D":
			deleted++
		default:
			modified++
		}
	}
	fmt.Fprintf(b, "变更摘要：共 %d 个文件（新增 %d / 修改 %d / 删除 %d）\n", len(changes), added, modified, deleted)
	limit := min(len(changes), maxFilesInCommitDigest)
	for _, c := range changes[:limit] {
		fmt.Fprintf(b, "- [%s] %s\n", statusLabelZH(c.Status), c.Path)
	}
	if len(changes) > limit {
		fmt.Fprintf(b, "- …… 另有 %d 个文件\n", len(changes)-limit)
	}
}

func statusLabelZH(status string) string {
	switch status {
	case "A":
		return "新增"
	case "D":
		return "删除"
	case "R":
		return "重命名"
	default:
		return "修改"
	}
}

func summarizeTopAreas(changes []StagedChange) string {
	if len(changes) == 0 {
		return ""
	}
	counts := make(map[string]int)
	for _, c := range changes {
		if c.Path == ".gitignore" && len(changes) > 1 {
			continue
		}
		dir := path.Dir(c.Path)
		area := c.Path
		if dir != "." && dir != "" {
			parts := strings.Split(dir, "/")
			if len(parts) >= 2 {
				area = parts[0] + "/" + parts[1]
			} else {
				area = parts[0]
			}
		}
		counts[area]++
	}
	if len(counts) == 0 {
		return ".gitignore"
	}
	areas := make([]string, 0, len(counts))
	for area := range counts {
		areas = append(areas, area)
	}
	sort.Slice(areas, func(i, j int) bool {
		if counts[areas[i]] != counts[areas[j]] {
			return counts[areas[i]] > counts[areas[j]]
		}
		return areas[i] < areas[j]
	})
	if len(areas) > 2 {
		areas = areas[:2]
	}
	return strings.Join(areas, "、")
}

func truncateRunes(s string, maxLen int) string {
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen-1]) + "…"
}
