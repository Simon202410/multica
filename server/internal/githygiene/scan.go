package githygiene

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	// BaselineDirtySubject and BaselineContinuedDirtySubject match the baseline
	// commit subjects created by execenv.commitBaseline.
	BaselineDirtySubject          = "chore(agent): baseline — uncommitted work from the local directory"
	BaselineContinuedDirtySubject = "chore(agent): uncommitted work from the local directory since the previous turn"
	BaselineCleanSubject          = "chore(agent): baseline — the task worktree started here"

	// UncertainBackupRefPrefix namespaces hidden backup refs created when an
	// uncertain file cannot be placed directly into a checked-out target tree.
	UncertainBackupRefPrefix = "refs/multica/hygiene-uncertain/"
)

// ScanResult captures everything discovered across a branch's commit history
// and final diff relative to targetCommit.
type ScanResult struct {
	MergeBase         string
	HasDirtyBaseline  bool
	HasCleanBaseline  bool
	AgentCommits      []string
	TrackedFiles      map[string]struct{}
	TrackedDirs       map[string]struct{}
	TipPaths          []string // net paths touched in final tree vs target (excluding dirty baseline)
	TipAutoIgnore     []string // exact file paths in final tree to strip as Tier 1
	TipUncertain      []string // exact file paths in final tree to extract as Tier 2
	HistoryGhostPaths []string // Tier 1/2 paths present in intermediate commits but absent at tip
	GitignorePatterns []string // Tier 1 directories to add to .gitignore
	NeedsCleanLanding bool
	PreviewReport     *Report
}

// PushGuardResult reports temporary/junk paths found in commits about to be pushed.
type PushGuardResult struct {
	Blocked     bool
	AutoCleaned []CleanedEntry
	Message     string
}

// ExtractedFile holds one Tier 2 uncertain file extracted before stripping it
// from a clean merge commit so zero bytes are ever lost.
type ExtractedFile struct {
	Path    string
	Content []byte
	Mode    os.FileMode
}

// ScanBranch inspects mergeBase..sourceCommit (both intermediate commits and
// final tree delta against targetCommit) to classify temporary and uncertain
// paths without using file size.
func ScanBranch(ctx context.Context, repoDir, targetCommit, sourceCommit string) (*ScanResult, error) {
	mergeBase, err := gitTrimmed(ctx, repoDir, "merge-base", targetCommit, sourceCommit)
	if err != nil || mergeBase == "" {
		return nil, fmt.Errorf("find merge-base between %s and %s: %w", targetCommit, sourceCommit, err)
	}

	hasDirtyBaseline, hasCleanBaseline, agentCommits, err := classifyBranchCommits(ctx, repoDir, mergeBase, sourceCommit)
	if err != nil {
		return nil, err
	}

	trackedRaw, err := listTreePaths(ctx, repoDir, targetCommit)
	if err != nil {
		return nil, err
	}
	trackedFiles, trackedDirs := BuildTrackedSets(trackedRaw)

	// Final tree paths introduced or modified by the branch relative to mergeBase.
	// When a dirty baseline is present, only files touched by non-baseline agent
	// commits belong to the branch's own delivery.
	tipPathSet := make(map[string]struct{})
	if hasDirtyBaseline {
		for _, commit := range agentCommits {
			paths, err := listCommitTouchedPaths(ctx, repoDir, commit)
			if err != nil {
				return nil, err
			}
			for _, p := range paths {
				// Keep only paths that actually exist in sourceCommit's final tree.
				if existsInTree(ctx, repoDir, sourceCommit, p) {
					tipPathSet[p] = struct{}{}
				}
			}
		}
	} else {
		addedOrMod, err := listDiffNonDeletedPaths(ctx, repoDir, mergeBase, sourceCommit)
		if err != nil {
			return nil, err
		}
		for _, p := range addedOrMod {
			tipPathSet[p] = struct{}{}
		}
	}

	// All paths ever touched across intermediate commits in mergeBase..sourceCommit.
	historyPathSet := make(map[string]struct{})
	allHistPaths, err := listRangeTouchedPaths(ctx, repoDir, mergeBase, sourceCommit)
	if err != nil {
		return nil, err
	}
	for _, p := range allHistPaths {
		historyPathSet[p] = struct{}{}
	}

	combined := make([]string, 0, len(tipPathSet)+len(historyPathSet))
	combinedSeen := make(map[string]struct{}, len(tipPathSet)+len(historyPathSet))
	for p := range tipPathSet {
		combinedSeen[p] = struct{}{}
		combined = append(combined, p)
	}
	for p := range historyPathSet {
		if _, ok := combinedSeen[p]; !ok {
			combinedSeen[p] = struct{}{}
			combined = append(combined, p)
		}
	}
	sort.Strings(combined)

	cls := ClassifyPaths(combined, trackedFiles, trackedDirs)

	res := &ScanResult{
		MergeBase:        mergeBase,
		HasDirtyBaseline: hasDirtyBaseline,
		HasCleanBaseline: hasCleanBaseline,
		AgentCommits:     agentCommits,
		TrackedFiles:     trackedFiles,
		TrackedDirs:      trackedDirs,
	}

	for p := range tipPathSet {
		res.TipPaths = append(res.TipPaths, p)
	}
	sort.Strings(res.TipPaths)

	type groupAgg struct {
		path      string
		isDir     bool
		reason    string
		inTree    bool
		inHistory bool
		treeCount int
		histCount int
	}
	cleanedGroups := make(map[string]*groupAgg)
	uncertainGroups := make(map[string]*groupAgg)
	gitignoreSet := make(map[string]struct{})

	for _, p := range combined {
		m, ok := cls.Matches[p]
		if !ok || m.Tier == TierKeep {
			continue
		}
		_, inTip := tipPathSet[p]
		switch m.Tier {
		case TierAutoIgnore:
			if m.GitignorePattern != "" {
				gitignoreSet[m.GitignorePattern] = struct{}{}
			}
			if inTip {
				res.TipAutoIgnore = append(res.TipAutoIgnore, p)
			} else {
				res.HistoryGhostPaths = append(res.HistoryGhostPaths, p)
			}
			g := cleanedGroups[m.GroupPath]
			if g == nil {
				g = &groupAgg{path: m.GroupPath, isDir: m.IsDir, reason: m.Reason}
				cleanedGroups[m.GroupPath] = g
			}
			if inTip {
				g.inTree = true
				g.treeCount++
			} else {
				g.inHistory = true
				g.histCount++
			}
		case TierUncertain:
			if inTip {
				res.TipUncertain = append(res.TipUncertain, p)
				g := uncertainGroups[m.GroupPath]
				if g == nil {
					g = &groupAgg{path: m.GroupPath, isDir: m.IsDir, reason: m.Reason}
					uncertainGroups[m.GroupPath] = g
				}
				g.inTree = true
				g.treeCount++
			} else {
				// Uncertain path already deleted before the branch tip: purge the
				// leftover ghost blob from history without nagging the user.
				res.HistoryGhostPaths = append(res.HistoryGhostPaths, p)
				g := cleanedGroups[m.GroupPath]
				if g == nil {
					g = &groupAgg{path: m.GroupPath, isDir: m.IsDir, reason: m.Reason}
					cleanedGroups[m.GroupPath] = g
				}
				g.inHistory = true
				g.histCount++
			}
		}
	}

	sort.Strings(res.TipAutoIgnore)
	sort.Strings(res.TipUncertain)
	sort.Strings(res.HistoryGhostPaths)
	for pat := range gitignoreSet {
		res.GitignorePatterns = append(res.GitignorePatterns, pat)
	}
	sort.Strings(res.GitignorePatterns)

	report := &Report{}
	cleanedKeys := make([]string, 0, len(cleanedGroups))
	for k := range cleanedGroups {
		cleanedKeys = append(cleanedKeys, k)
	}
	sort.Strings(cleanedKeys)
	for _, k := range cleanedKeys {
		g := cleanedGroups[k]
		src := SourceHistory
		switch {
		case g.inTree && g.inHistory:
			src = SourceBoth
		case g.inTree:
			src = SourceTree
		}
		report.AutoCleaned = append(report.AutoCleaned, CleanedEntry{
			Path:      g.path,
			IsDir:     g.isDir,
			FileCount: g.treeCount + g.histCount,
			Reason:    g.reason,
			Source:    src,
		})
	}

	uncertainKeys := make([]string, 0, len(uncertainGroups))
	for k := range uncertainGroups {
		uncertainKeys = append(uncertainKeys, k)
	}
	sort.Strings(uncertainKeys)
	for _, k := range uncertainKeys {
		g := uncertainGroups[k]
		report.Uncertain = append(report.Uncertain, UncertainEntry{
			Path:        g.path,
			IsDir:       g.isDir,
			FileCount:   g.treeCount,
			Reason:      g.reason,
			Disposition: DispositionPreview,
		})
	}
	if len(res.GitignorePatterns) > 0 {
		report.GitignoreAdded = append([]string(nil), res.GitignorePatterns...)
	}
	if !report.Empty() {
		res.PreviewReport = report
	}

	res.NeedsCleanLanding = res.HasDirtyBaseline ||
		res.HasCleanBaseline ||
		len(res.TipAutoIgnore) > 0 ||
		len(res.TipUncertain) > 0 ||
		len(res.HistoryGhostPaths) > 0 ||
		len(res.GitignorePatterns) > 0

	return res, nil
}

// ReadBranchTitle returns the Multica-Title trailer recorded on a delivered
// task branch's state ref (refs/multica/local-state/<branch>), or "" if absent.
func ReadBranchTitle(ctx context.Context, repoDir, branch string) string {
	branch = strings.TrimSpace(branch)
	if repoDir == "" || branch == "" {
		return ""
	}
	out, err := gitTrimmed(ctx, repoDir, "log", "-1", "--format=%(trailers:key=Multica-Title,valueonly)", "refs/multica/local-state/"+branch)
	if err != nil {
		return ""
	}
	return SanitizeSingleLine(out)
}

// HasBranchRecord reports whether branch has a Multica delivery state ref.
func HasBranchRecord(ctx context.Context, repoDir, branch string) bool {
	branch = strings.TrimSpace(branch)
	if repoDir == "" || branch == "" {
		return false
	}
	_, err := gitTrimmed(ctx, repoDir, "rev-parse", "--verify", "--quiet", "refs/multica/local-state/"+branch)
	return err == nil
}

// SanitizeSingleLine collapses newlines and excess whitespace so a task title
// fits safely on one commit subject or git trailer line.
func SanitizeSingleLine(s string) string {
	s = strings.ReplaceAll(s, "\r\n", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\r", " ")
	return strings.TrimSpace(strings.Join(strings.Fields(s), " "))
}

// ScanPushRange inspects commits reachable from localCommit that are not yet
// reachable from remoteRef (when remoteRef exists) and blocks pushing if any
// Tier 1 temporary directories or junk paths are present in the outgoing history.
func ScanPushRange(ctx context.Context, repoDir, remoteRef, localCommit string) (*PushGuardResult, error) {
	baseRef := ""
	if remoteRef != "" {
		if _, err := gitTrimmed(ctx, repoDir, "rev-parse", "--verify", "--quiet", remoteRef); err == nil {
			baseRef = remoteRef
		}
	}
	if baseRef == "" {
		return &PushGuardResult{}, nil
	}

	trackedRaw, err := listTreePaths(ctx, repoDir, baseRef)
	if err != nil {
		return nil, err
	}
	trackedFiles, trackedDirs := BuildTrackedSets(trackedRaw)

	touched, err := listRangeTouchedPaths(ctx, repoDir, baseRef, localCommit)
	if err != nil {
		return nil, err
	}
	if len(touched) == 0 {
		return &PushGuardResult{}, nil
	}

	cls := ClassifyPaths(touched, trackedFiles, trackedDirs)
	if len(cls.AutoIgnorePaths) == 0 {
		return &PushGuardResult{}, nil
	}

	groups := make(map[string]*CleanedEntry)
	for _, p := range cls.AutoIgnorePaths {
		m := cls.Matches[p]
		entry := groups[m.GroupPath]
		if entry == nil {
			entry = &CleanedEntry{
				Path:   m.GroupPath,
				IsDir:  m.IsDir,
				Reason: m.Reason,
				Source: SourceHistory,
			}
			groups[m.GroupPath] = entry
		}
		entry.FileCount++
	}
	keys := make([]string, 0, len(groups))
	for k := range groups {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	cleaned := make([]CleanedEntry, 0, len(keys))
	names := make([]string, 0, len(keys))
	for _, k := range keys {
		cleaned = append(cleaned, *groups[k])
		name := groups[k].Path
		if groups[k].IsDir {
			name += "/"
		}
		names = append(names, name)
	}

	return &PushGuardResult{
		Blocked:     true,
		AutoCleaned: cleaned,
		Message:     fmt.Sprintf("push blocked: outgoing commit history contains temporary paths (%s); clean those commits before pushing", strings.Join(names, ", ")),
	}, nil
}

// ExtractFiles reads the given repo-relative regular files from workDir into
// memory before they are stripped from a commit.
func ExtractFiles(workDir string, paths []string) ([]ExtractedFile, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	files := make([]ExtractedFile, 0, len(paths))
	for _, rel := range paths {
		abs := filepath.Join(workDir, filepath.FromSlash(rel))
		info, err := os.Lstat(abs)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return nil, fmt.Errorf("stat uncertain file %s: %w", rel, err)
		}
		if !info.Mode().IsRegular() {
			continue
		}
		data, err := os.ReadFile(abs)
		if err != nil {
			return nil, fmt.Errorf("read uncertain file %s: %w", rel, err)
		}
		mode := os.FileMode(0o644)
		if info.Mode()&0o111 != 0 {
			mode = 0o755
		}
		files = append(files, ExtractedFile{Path: rel, Content: data, Mode: mode})
	}
	return files, nil
}

// MaterializeUncertain restores extracted Tier 2 uncertain files into the
// checked-out target working tree as untracked files so the user can inspect
// and decide what to do with them. If targetWorktree is empty or a file already
// exists on disk with different bytes, those files are saved to a hidden git
// backup ref instead so nothing is ever overwritten or lost.
func MaterializeUncertain(
	ctx context.Context,
	repoDir, targetWorktree, branch string,
	files []ExtractedFile,
	report *Report,
) error {
	if len(files) == 0 || report == nil {
		return nil
	}

	var backupFiles []ExtractedFile
	fileDisposition := make(map[string]string, len(files))

	for _, f := range files {
		if targetWorktree == "" {
			backupFiles = append(backupFiles, f)
			fileDisposition[f.Path] = DispositionSavedRef
			continue
		}
		dst := filepath.Join(targetWorktree, filepath.FromSlash(f.Path))
		if existing, err := os.ReadFile(dst); err == nil {
			if bytes.Equal(existing, f.Content) {
				fileDisposition[f.Path] = DispositionWorkingTree
				continue
			}
			// Never overwrite the user's different local file.
			backupFiles = append(backupFiles, f)
			fileDisposition[f.Path] = DispositionSavedRef
			continue
		} else if !errors.Is(err, os.ErrNotExist) {
			backupFiles = append(backupFiles, f)
			fileDisposition[f.Path] = DispositionSavedRef
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			backupFiles = append(backupFiles, f)
			fileDisposition[f.Path] = DispositionSavedRef
			continue
		}
		if err := os.WriteFile(dst, f.Content, f.Mode); err != nil {
			backupFiles = append(backupFiles, f)
			fileDisposition[f.Path] = DispositionSavedRef
			continue
		}
		fileDisposition[f.Path] = DispositionWorkingTree
	}

	if len(backupFiles) > 0 {
		ref, err := saveUncertainBackupRef(ctx, repoDir, branch, backupFiles)
		if err != nil {
			return err
		}
		report.BackupRef = ref
	}

	// Update per-entry dispositions on report.Uncertain.
	for i := range report.Uncertain {
		entry := &report.Uncertain[i]
		hasWorking := false
		hasSaved := false
		for p, disp := range fileDisposition {
			if p == entry.Path || (entry.IsDir && strings.HasPrefix(p, entry.Path+"/")) {
				if disp == DispositionSavedRef {
					hasSaved = true
				} else {
					hasWorking = true
				}
			}
		}
		switch {
		case hasSaved:
			entry.Disposition = DispositionSavedRef
		case hasWorking:
			entry.Disposition = DispositionWorkingTree
		default:
			entry.Disposition = DispositionWorkingTree
		}
	}
	return nil
}

func saveUncertainBackupRef(ctx context.Context, repoDir, branch string, files []ExtractedFile) (string, error) {
	tmpDir, err := os.MkdirTemp("", "multica-hygiene-backup-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmpDir)

	indexPath := filepath.Join(tmpDir, "index")
	env := append(os.Environ(), "GIT_INDEX_FILE="+indexPath)

	for _, f := range files {
		hashCmd := exec.CommandContext(ctx, "git", "-C", repoDir, "hash-object", "-w", "--stdin")
		hashCmd.Stdin = bytes.NewReader(f.Content)
		hashOut, err := hashCmd.Output()
		if err != nil {
			return "", fmt.Errorf("hash backup file %s: %w", f.Path, err)
		}
		blobSHA := strings.TrimSpace(string(hashOut))
		mode := "100644"
		if f.Mode&0o111 != 0 {
			mode = "100755"
		}
		upd := exec.CommandContext(ctx, "git", "-C", repoDir, "update-index", "--add", "--cacheinfo", mode+","+blobSHA+","+f.Path)
		upd.Env = env
		if out, err := upd.CombinedOutput(); err != nil {
			return "", fmt.Errorf("stage backup file %s: %s: %w", f.Path, strings.TrimSpace(string(out)), err)
		}
	}

	wtCmd := exec.CommandContext(ctx, "git", "-C", repoDir, "write-tree")
	wtCmd.Env = env
	treeOut, err := wtCmd.Output()
	if err != nil {
		return "", fmt.Errorf("write backup tree: %w", err)
	}
	treeSHA := strings.TrimSpace(string(treeOut))

	msg := fmt.Sprintf("multica: uncertain files kept out of merge for %s\n\nInspect with `git show --stat <ref>` or restore with `git restore --source=<ref> -- <path>`.\n", branch)
	args := []string{"-C", repoDir}
	if email, err := gitTrimmed(ctx, repoDir, "config", "user.email"); err != nil || email == "" {
		args = append(args, "-c", "user.name=Multica Agent", "-c", "user.email=agent@multica.local")
	}
	args = append(args, "commit-tree", treeSHA, "-m", msg)
	commitCmd := exec.CommandContext(ctx, "git", args...)
	commitOut, err := commitCmd.Output()
	if err != nil {
		return "", fmt.Errorf("create backup commit: %w", err)
	}
	commitSHA := strings.TrimSpace(string(commitOut))

	cleanBranch := strings.Trim(strings.ReplaceAll(branch, "..", "-"), "/")
	if cleanBranch == "" {
		cleanBranch = "branch"
	}
	ref := fmt.Sprintf("%s%s/%d", UncertainBackupRefPrefix, cleanBranch, time.Now().UnixNano())
	if _, err := gitTrimmed(ctx, repoDir, "update-ref", ref, commitSHA); err != nil {
		return "", fmt.Errorf("write backup ref %s: %w", ref, err)
	}
	return ref, nil
}

// WriteFeedback persists a branch's post-merge hygiene report inside the
// repository's common git dir (<git-common-dir>/multica/hygiene/<hash>.json)
// so both Desktop UI and CLI can display it after auto-merge or manual merge.
func WriteFeedback(ctx context.Context, repoDir, branch string, report *Report) error {
	path, err := feedbackFilePath(ctx, repoDir, branch)
	if err != nil {
		return err
	}
	if report == nil || report.Empty() {
		_ = os.Remove(path)
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(report)
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

// ReadFeedback loads a previously persisted post-merge hygiene report for branch.
func ReadFeedback(ctx context.Context, repoDir, branch string) *Report {
	path, err := feedbackFilePath(ctx, repoDir, branch)
	if err != nil {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var report Report
	if err := json.Unmarshal(data, &report); err != nil || report.Empty() {
		return nil
	}
	return &report
}

// ClearFeedback removes any persisted hygiene report for branch.
func ClearFeedback(ctx context.Context, repoDir, branch string) {
	if path, err := feedbackFilePath(ctx, repoDir, branch); err == nil {
		_ = os.Remove(path)
	}
}

func feedbackFilePath(ctx context.Context, repoDir, branch string) (string, error) {
	commonDir, err := gitTrimmed(ctx, repoDir, "rev-parse", "--git-common-dir")
	if err != nil || commonDir == "" {
		return "", fmt.Errorf("resolve git common dir: %w", err)
	}
	if !filepath.IsAbs(commonDir) {
		commonDir = filepath.Join(repoDir, commonDir)
	}
	sum := sha256.Sum256([]byte(strings.TrimSpace(branch)))
	return filepath.Join(commonDir, "multica", "hygiene", hex.EncodeToString(sum[:16])+".json"), nil
}

// FormatReportSummary renders a concise, actionable Simplified Chinese summary
// for commit messages, task output comments, CLI output, and logs.
func FormatReportSummary(report *Report) string {
	if report == nil || report.Empty() {
		return ""
	}
	var lines []string
	if len(report.GitignoreAdded) > 0 {
		lines = append(lines, fmt.Sprintf("- 已自动将临时目录加入 `.gitignore`：%s", joinCodeSpans(report.GitignoreAdded)))
	}
	if len(report.AutoCleaned) > 0 {
		cleanedNames := make([]string, 0, len(report.AutoCleaned))
		for _, item := range report.AutoCleaned {
			name := item.Path
			if item.IsDir {
				name += "/"
			}
			if item.FileCount > 0 {
				name = fmt.Sprintf("%s (%d 个文件)", name, item.FileCount)
			}
			cleanedNames = append(cleanedNames, name)
		}
		lines = append(lines, fmt.Sprintf("- 已自动从提交与历史中排除临时路径：%s", strings.Join(cleanedNames, "、")))
	}
	if len(report.Uncertain) > 0 {
		var workingNames, savedNames []string
		for _, item := range report.Uncertain {
			name := item.Path
			if item.IsDir {
				name += "/"
			}
			if item.Disposition == DispositionSavedRef {
				savedNames = append(savedNames, name)
			} else {
				workingNames = append(workingNames, name)
			}
		}
		if len(workingNames) > 0 {
			lines = append(lines, fmt.Sprintf("- 以下不确定路径未提交进 git，已保留在当前工作区等待你处理（自行决定提交、删除或加入 `.gitignore`）：%s", joinCodeSpans(workingNames)))
		}
		if len(savedNames) > 0 {
			refNote := ""
			if report.BackupRef != "" {
				refNote = fmt.Sprintf("（备份引用 `%s`）", report.BackupRef)
			}
			lines = append(lines, fmt.Sprintf("- 以下不确定路径未提交进 git，已安全保存在备份引用中%s：%s", refNote, joinCodeSpans(savedNames)))
		}
	}
	return strings.Join(lines, "\n")
}

func joinCodeSpans(items []string) string {
	quoted := make([]string, 0, len(items))
	for _, item := range items {
		quoted = append(quoted, "`"+item+"`")
	}
	return strings.Join(quoted, ", ")
}

func classifyBranchCommits(ctx context.Context, repoDir, mergeBase, sourceCommit string) (hasDirtyBaseline bool, hasCleanBaseline bool, agentCommits []string, err error) {
	out, err := gitStdout(ctx, repoDir, "log", "--reverse", "--first-parent", "--format=%H%x00%s", mergeBase+".."+sourceCommit)
	if err != nil {
		return false, false, nil, fmt.Errorf("list branch commits: %w", err)
	}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			continue
		}
		sha, subject, ok := strings.Cut(line, "\x00")
		if !ok || sha == "" {
			continue
		}
		switch subject {
		case BaselineDirtySubject, BaselineContinuedDirtySubject:
			hasDirtyBaseline = true
		case BaselineCleanSubject:
			hasCleanBaseline = true
		default:
			agentCommits = append(agentCommits, sha)
		}
	}
	return hasDirtyBaseline, hasCleanBaseline, agentCommits, nil
}

func listTreePaths(ctx context.Context, repoDir, commit string) ([]string, error) {
	out, err := gitStdout(ctx, repoDir, "ls-tree", "-r", "--name-only", "-z", commit)
	if err != nil {
		return nil, fmt.Errorf("list tracked files at %s: %w", commit, err)
	}
	return splitNulPaths(out), nil
}

func listDiffNonDeletedPaths(ctx context.Context, repoDir, fromCommit, toCommit string) ([]string, error) {
	out, err := gitStdout(ctx, repoDir, "diff", "--name-only", "--diff-filter=d", "-z", fromCommit, toCommit)
	if err != nil {
		return nil, fmt.Errorf("list diff paths %s..%s: %w", fromCommit, toCommit, err)
	}
	return splitNulPaths(out), nil
}

func listCommitTouchedPaths(ctx context.Context, repoDir, commit string) ([]string, error) {
	out, err := gitStdout(ctx, repoDir, "diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", "-z", commit)
	if err != nil {
		return nil, fmt.Errorf("list commit paths for %s: %w", commit, err)
	}
	return splitNulPaths(out), nil
}

func listRangeTouchedPaths(ctx context.Context, repoDir, fromCommit, toCommit string) ([]string, error) {
	out, err := gitStdout(ctx, repoDir, "log", "--format=", "--name-only", "--no-renames", "-z", fromCommit+".."+toCommit)
	if err != nil {
		return nil, fmt.Errorf("list range paths %s..%s: %w", fromCommit, toCommit, err)
	}
	seen := make(map[string]struct{})
	for _, p := range splitNulPaths(out) {
		seen[p] = struct{}{}
	}
	paths := make([]string, 0, len(seen))
	for p := range seen {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	return paths, nil
}

func existsInTree(ctx context.Context, repoDir, commit, path string) bool {
	cmd := exec.CommandContext(ctx, "git", "-C", repoDir, "cat-file", "-e", commit+":"+path)
	return cmd.Run() == nil
}

func splitNulPaths(out string) []string {
	if out == "" {
		return nil
	}
	var paths []string
	for _, raw := range strings.Split(out, "\x00") {
		if p := normalizeRel(raw); p != "" {
			paths = append(paths, p)
		}
	}
	return paths
}

func gitStdout(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return stdout.String(), fmt.Errorf("%s: %w", msg, err)
		}
		return stdout.String(), err
	}
	return stdout.String(), nil
}

func gitTrimmed(ctx context.Context, dir string, args ...string) (string, error) {
	out, err := gitStdout(ctx, dir, args...)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}
