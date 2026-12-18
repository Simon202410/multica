package githygiene

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

const gitignoreSectionHeader = "# Multica auto-ignored temporary directories"

// NormalizeDirPattern converts a repo-relative directory path into a clean
// .gitignore directory pattern with a trailing slash (e.g. ".agent-tmp/").
func NormalizeDirPattern(dir string) string {
	dir = normalizeRel(dir)
	if dir == "" {
		return ""
	}
	return dir + "/"
}

// MergeGitignore idempotently adds patterns to existing .gitignore content
// without duplicating entries that are already present.
func MergeGitignore(existing string, patterns []string) (updated string, added []string, changed bool) {
	if len(patterns) == 0 {
		return existing, nil, false
	}

	present := make(map[string]struct{})
	for _, line := range strings.Split(existing, "\n") {
		trimmed := strings.TrimSpace(strings.TrimRight(line, "\r"))
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		present[canonicalGitignoreKey(trimmed)] = struct{}{}
	}

	unique := make([]string, 0, len(patterns))
	seenNew := make(map[string]struct{})
	for _, raw := range patterns {
		pat := strings.TrimSpace(raw)
		if pat == "" {
			continue
		}
		key := canonicalGitignoreKey(pat)
		if _, ok := present[key]; ok {
			continue
		}
		if _, dup := seenNew[key]; dup {
			continue
		}
		seenNew[key] = struct{}{}
		unique = append(unique, pat)
	}
	if len(unique) == 0 {
		return existing, nil, false
	}
	sort.Strings(unique)

	// Preserve CRLF if the existing file uses CRLF, otherwise LF.
	eol := "\n"
	if strings.Contains(existing, "\r\n") {
		eol = "\r\n"
	}

	var b strings.Builder
	b.WriteString(existing)
	if len(existing) > 0 && !strings.HasSuffix(existing, "\n") {
		b.WriteString(eol)
	}
	if !strings.Contains(existing, gitignoreSectionHeader) {
		if len(existing) > 0 && !strings.HasSuffix(existing, "\n\n") && !strings.HasSuffix(existing, "\r\n\r\n") {
			b.WriteString(eol)
		}
		b.WriteString(gitignoreSectionHeader)
		b.WriteString(eol)
	}
	for _, pat := range unique {
		b.WriteString(pat)
		b.WriteString(eol)
	}
	return b.String(), unique, true
}

// FilterUncoveredPatterns drops patterns whose directory is already ignored by
// git in workDir (via repo .gitignore, nested .gitignore, or global excludes).
func FilterUncoveredPatterns(ctx context.Context, workDir string, patterns []string) []string {
	if len(patterns) == 0 {
		return nil
	}
	var uncovered []string
	for _, pat := range patterns {
		probe := strings.TrimSuffix(normalizeRel(pat), "/")
		if probe == "" {
			continue
		}
		// Probe both the directory path and a synthetic child path so rules like
		// ".agent-tmp/" and ".agent-tmp/*" are both detected.
		if isIgnoredByGit(ctx, workDir, probe+"/") || isIgnoredByGit(ctx, workDir, probe+"/__multica_probe__") {
			continue
		}
		uncovered = append(uncovered, pat)
	}
	return uncovered
}

// ApplyGitignoreUpdates writes any uncovered patterns into workDir/.gitignore
// and returns the list of patterns that were actually added.
func ApplyGitignoreUpdates(ctx context.Context, workDir string, patterns []string) ([]string, error) {
	uncovered := FilterUncoveredPatterns(ctx, workDir, patterns)
	if len(uncovered) == 0 {
		return nil, nil
	}
	gitignorePath := filepath.Join(workDir, ".gitignore")
	var existing string
	if data, err := os.ReadFile(gitignorePath); err == nil {
		existing = string(data)
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	updated, added, changed := MergeGitignore(existing, uncovered)
	if !changed {
		return nil, nil
	}
	if err := os.WriteFile(gitignorePath, []byte(updated), 0o644); err != nil {
		return nil, err
	}
	return added, nil
}

func isIgnoredByGit(ctx context.Context, workDir, path string) bool {
	cmd := exec.CommandContext(ctx, "git", "-C", workDir, "check-ignore", "-q", "--no-index", "--", path)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	return cmd.Run() == nil
}

func canonicalGitignoreKey(pattern string) string {
	p := strings.TrimSpace(pattern)
	p = strings.TrimPrefix(p, "/")
	p = strings.TrimSuffix(p, "/**")
	p = strings.TrimSuffix(p, "/*")
	p = strings.TrimSuffix(p, "/")
	return p
}
