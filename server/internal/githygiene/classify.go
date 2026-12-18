package githygiene

import (
	"path"
	"regexp"
	"sort"
	"strings"
)

// Known Multica runtime sidecars — excluded from snapshots/commits/history,
// never written to the repository's .gitignore.
var multicaSidecarDirs = map[string]struct{}{
	".agent_context": {},
	".multica":       {},
}

// High-confidence agent temporary directories — always excluded and added to
// .gitignore automatically (unless already tracked in target).
var agentTempDirs = map[string]struct{}{
	".agent-tmp":       {},
	".agent_tmp":       {},
	".agent-temp":      {},
	".agent_temp":      {},
	".agent-work":      {},
	".agent_work":      {},
	".agent-cache":     {},
	".agent_cache":     {},
	".agent-artifacts": {},
	".agent_artifacts": {},
	".agent-scratch":   {},
	".agent_scratch":   {},
	".codex-tmp":       {},
	".claude-tmp":      {},
}

// Unambiguous tool/runtime cache directories — excluded and added to .gitignore
// when target tracks zero files inside them.
var toolCacheDirs = map[string]struct{}{
	"__pycache__":       {},
	".pytest_cache":     {},
	".mypy_cache":       {},
	".ruff_cache":       {},
	".hypothesis":       {},
	".tox":              {},
	".nox":              {},
	".turbo":            {},
	".parcel-cache":     {},
	".vite":             {},
	".cache":            {},
	".svelte-kit":       {},
	".nuxt":             {},
	".next":             {},
	".gradle":           {},
	".dart_tool":        {},
	".terraform":        {},
	".playwright-mcp":   {},
	".playwright":       {},
	"playwright-report": {},
	"test-results":      {},
	"node_modules":      {},
}

// Task-scoped hidden work/ref/temp directories such as .g58_refs, .g68-work,
// .mul-123-tmp, .pr42_scratch.
var taskWorkDirPattern = regexp.MustCompile(`^\.[a-z0-9][a-z0-9_-]{0,19}[-_](tmp|temp|work|refs|cache|scratch|debug|proof|verify|artifacts)$`)

// Ambiguous directory names: commonly temporary outputs, but some repositories
// intentionally track assets inside them. Classified as TierUncertain unless
// they contain a browser profile fingerprint (which upgrades to TierAutoIgnore)
// or are clearly source packages inside a source tree.
var ambiguousTempDirs = map[string]struct{}{
	"tmp":         {},
	"temp":        {},
	"artifacts":   {},
	"artifact":    {},
	"scratch":     {},
	"screenshots": {},
	"screenshot":  {},
	"snapshots":   {},
	"vproof":      {},
	"debug":       {},
	"output":      {},
	"outputs":     {},
	"logs":        {},
	"dump":        {},
	"dumps":       {},
	"dist":        {},
	"build":       {},
	"out":         {},
	"coverage":    {},
	"venv":        {},
	".venv":       {},
}

// Well-known repository configuration dotdirs that should never be flagged as
// unknown hidden directories.
var knownConfigDotDirs = map[string]struct{}{
	".github":       {},
	".gitlab":       {},
	".vscode":       {},
	".idea":         {},
	".agents":       {},
	".claude":       {},
	".cursor":       {},
	".codex":        {},
	".husky":        {},
	".circleci":     {},
	".devcontainer": {},
	".storybook":    {},
	".changeset":    {},
	".yarn":         {},
	".pnpm":         {},
	".config":       {},
	".well-known":   {},
	".cargo":        {},
	".mvn":          {},
	".docker":       {},
	".helm":         {},
	".k8s":          {},
	".buildkite":    {},
	".githooks":     {},
	".git":          {},
	".gemini":       {},
	".opencode":     {},
	".windsurf":     {},
	".zed":          {},
	".expo":         {},
	".swiftpm":      {},
}

// Source parent directories where a nested package named e.g. build/ or debug/
// containing only source code files is normal project code, not temp output.
var sourceTreeRoots = map[string]struct{}{
	"src":        {},
	"lib":        {},
	"pkg":        {},
	"internal":   {},
	"cmd":        {},
	"app":        {},
	"apps":       {},
	"packages":   {},
	"server":     {},
	"client":     {},
	"web":        {},
	"mobile":     {},
	"components": {},
	"modules":    {},
	"services":   {},
	"crates":     {},
	"tests":      {},
	"test":       {},
}

var sourceCodeExtensions = map[string]struct{}{
	".go": {}, ".ts": {}, ".tsx": {}, ".js": {}, ".jsx": {}, ".mjs": {}, ".cjs": {},
	".py": {}, ".rs": {}, ".rb": {}, ".java": {}, ".kt": {}, ".kts": {}, ".swift": {},
	".c": {}, ".cc": {}, ".cpp": {}, ".h": {}, ".hpp": {}, ".m": {}, ".mm": {},
	".cs": {}, ".php": {}, ".vue": {}, ".svelte": {}, ".astro": {},
	".css": {}, ".scss": {}, ".sass": {}, ".less": {},
	".sql": {}, ".graphql": {}, ".gql": {}, ".proto": {},
	".md": {}, ".mdx": {}, ".json": {}, ".yaml": {}, ".yml": {}, ".toml": {},
}

// Definite OS/editor junk filenames.
var osJunkBasenames = map[string]struct{}{
	".ds_store":   {},
	"thumbs.db":   {},
	"desktop.ini": {},
}

var osJunkExtensions = map[string]struct{}{
	".swp":  {},
	".swo":  {},
	".swn":  {},
	".tmp":  {},
	".temp": {},
	".bak":  {},
	".orig": {},
	".pid":  {},
	".har":  {},
}

// Standalone scratch/temp filenames (classified as TierUncertain so users can
// decide when still present at branch tip, and auto-cleaned when only in old history).
var scratchFilePattern = regexp.MustCompile(`^(scratch|tmp|temp|debug|verify|proof)[-_].*\.(png|jpg|jpeg|webp|gif|pdf|mp4|mov|log|txt|html|json|csv|sh|py|mjs|js)$`)

var scratchExactNames = map[string]struct{}{
	"trace.zip": {},
}

var rootRuntimeArtifactExtensions = map[string]struct{}{
	".log":          {},
	".cpuprofile":   {},
	".heapsnapshot": {},
	".prof":         {},
	".db-shm":       {},
	".db-wal":       {},
}

// Browser / Chromium / Playwright profile marker paths (relative to a candidate
// directory). Presence of strong markers or 2+ secondary markers proves the
// directory is a browser runtime profile regardless of its name.
var strongBrowserProfileMarkers = map[string]struct{}{
	"singletonlock":       {},
	"singletonsocket":     {},
	"singletoncookie":     {},
	"default/preferences": {},
	"default/web data":    {},
	"default/history":     {},
	"default/cookies":     {},
	"default/local state": {},
}

var secondaryBrowserProfileMarkers = map[string]struct{}{
	"local state":       {},
	"crashpad":          {},
	"browsermetrics":    {},
	"grshadercache":     {},
	"graphitedawncache": {},
	"shadercache":       {},
	"default/cache":     {},
	"default/network":   {},
	"default/sessions":  {},
	"first run":         {},
	"variations":        {},
}

// IsMulticaSidecar reports whether a repo-relative path belongs to Multica's
// own runtime sidecar directories (.agent_context or .multica) at any depth.
func IsMulticaSidecar(rel string) bool {
	rel = normalizeRel(rel)
	for _, seg := range strings.Split(rel, "/") {
		if _, ok := multicaSidecarDirs[seg]; ok {
			return true
		}
	}
	return false
}

// DefaultAgentExcludePatterns returns high-confidence temporary directory
// gitignore patterns to inject into the agent's task-private core.excludesFile
// so routine `git add -A` inside the agent run skips them automatically.
func DefaultAgentExcludePatterns() []string {
	patterns := make([]string, 0, len(agentTempDirs))
	for name := range agentTempDirs {
		patterns = append(patterns, name+"/")
	}
	sort.Strings(patterns)
	return patterns
}

// Classification holds the per-path decisions for a set of candidate paths.
type Classification struct {
	Matches         map[string]PathMatch
	AutoIgnorePaths []string
	UncertainPaths  []string
	GitignoreDirs   []string
	BrowserProfiles map[string]struct{}
}

// ClassifyPaths classifies all candidate repo-relative paths semantically.
// trackedPaths and trackedDirs represent what is ALREADY tracked in the target
// branch (e.g. main): any path already tracked in target is always TierKeep,
// and any directory that already contains tracked files in target is never
// auto-ignored as a whole directory.
func ClassifyPaths(paths []string, trackedPaths, trackedDirs map[string]struct{}) Classification {
	res := Classification{
		Matches:         make(map[string]PathMatch, len(paths)),
		BrowserProfiles: make(map[string]struct{}),
	}
	if len(paths) == 0 {
		return res
	}

	normalized := make([]string, 0, len(paths))
	seen := make(map[string]struct{}, len(paths))
	for _, raw := range paths {
		p := normalizeRel(raw)
		if p == "" {
			continue
		}
		if _, dup := seen[p]; dup {
			continue
		}
		seen[p] = struct{}{}
		normalized = append(normalized, p)
	}
	sort.Strings(normalized)

	// Build directory -> relative child file lists for structural inspection
	// (browser profile fingerprints and source-only package detection).
	dirFiles := make(map[string][]string)
	for _, p := range normalized {
		if _, tracked := trackedPaths[p]; tracked {
			continue
		}
		segs := strings.Split(p, "/")
		for depth := 1; depth < len(segs); depth++ {
			dir := strings.Join(segs[:depth], "/")
			child := strings.Join(segs[depth:], "/")
			dirFiles[dir] = append(dirFiles[dir], child)
		}
	}

	// Detect browser profile directories (shallowest untracked directory wins).
	candidateDirs := make([]string, 0, len(dirFiles))
	for dir := range dirFiles {
		candidateDirs = append(candidateDirs, dir)
	}
	sort.Slice(candidateDirs, func(i, j int) bool {
		di := strings.Count(candidateDirs[i], "/")
		dj := strings.Count(candidateDirs[j], "/")
		if di != dj {
			return di < dj
		}
		return candidateDirs[i] < candidateDirs[j]
	})
	for _, dir := range candidateDirs {
		if _, hasTracked := trackedDirs[dir]; hasTracked {
			continue
		}
		if hasAncestorInSet(dir, res.BrowserProfiles) {
			continue
		}
		if isBrowserProfileDir(dirFiles[dir]) {
			res.BrowserProfiles[dir] = struct{}{}
		}
	}

	gitignoreSet := make(map[string]struct{})
	for _, p := range normalized {
		m := classifyOne(p, dirFiles, res.BrowserProfiles, trackedPaths, trackedDirs)
		res.Matches[p] = m
		switch m.Tier {
		case TierAutoIgnore:
			res.AutoIgnorePaths = append(res.AutoIgnorePaths, p)
			if m.GitignorePattern != "" {
				gitignoreSet[m.GitignorePattern] = struct{}{}
			}
		case TierUncertain:
			res.UncertainPaths = append(res.UncertainPaths, p)
		}
	}

	for pat := range gitignoreSet {
		res.GitignoreDirs = append(res.GitignoreDirs, pat)
	}
	sort.Strings(res.GitignoreDirs)
	return res
}

func classifyOne(
	p string,
	dirFiles map[string][]string,
	browserProfiles map[string]struct{},
	trackedPaths, trackedDirs map[string]struct{},
) PathMatch {
	// Hard invariant: never touch paths already tracked in target.
	if _, tracked := trackedPaths[p]; tracked {
		return PathMatch{Path: p, Tier: TierKeep, GroupPath: p}
	}

	segs := strings.Split(p, "/")

	// 1. Check directory prefixes from shallowest to deepest for Tier 1 dirs.
	for depth := 1; depth < len(segs); depth++ {
		seg := segs[depth-1]
		lowerSeg := strings.ToLower(seg)
		dir := strings.Join(segs[:depth], "/")

		// Multica's own sidecars are always excluded at any depth, never gitignored.
		if _, ok := multicaSidecarDirs[lowerSeg]; ok {
			return PathMatch{
				Path:      p,
				Tier:      TierAutoIgnore,
				Reason:    ReasonMulticaSidecar,
				GroupPath: dir,
				IsDir:     true,
			}
		}

		// Never auto-ignore a directory that already holds tracked files in target.
		if _, hasTracked := trackedDirs[dir]; hasTracked {
			continue
		}

		if _, ok := agentTempDirs[lowerSeg]; ok {
			return PathMatch{
				Path:             p,
				Tier:             TierAutoIgnore,
				Reason:           ReasonAgentTempDir,
				GroupPath:        dir,
				IsDir:            true,
				GitignorePattern: NormalizeDirPattern(dir),
			}
		}

		if taskWorkDirPattern.MatchString(lowerSeg) {
			return PathMatch{
				Path:             p,
				Tier:             TierAutoIgnore,
				Reason:           ReasonTaskWorkDir,
				GroupPath:        dir,
				IsDir:            true,
				GitignorePattern: NormalizeDirPattern(dir),
			}
		}

		if _, ok := browserProfiles[dir]; ok {
			return PathMatch{
				Path:             p,
				Tier:             TierAutoIgnore,
				Reason:           ReasonBrowserProfileDir,
				GroupPath:        dir,
				IsDir:            true,
				GitignorePattern: NormalizeDirPattern(dir),
			}
		}

		if _, ok := toolCacheDirs[lowerSeg]; ok {
			return PathMatch{
				Path:             p,
				Tier:             TierAutoIgnore,
				Reason:           ReasonToolCacheDir,
				GroupPath:        dir,
				IsDir:            true,
				GitignorePattern: NormalizeDirPattern(dir),
			}
		}
	}

	// 2. Definite OS/editor junk files (at any depth).
	base := segs[len(segs)-1]
	if isOSOrEditorJunk(base) {
		return PathMatch{
			Path:      p,
			Tier:      TierAutoIgnore,
			Reason:    ReasonOSOrEditorJunk,
			GroupPath: p,
			IsDir:     false,
		}
	}

	// 3. Check directory prefixes for Tier 2 uncertain directories.
	for depth := 1; depth < len(segs); depth++ {
		seg := segs[depth-1]
		lowerSeg := strings.ToLower(seg)
		dir := strings.Join(segs[:depth], "/")

		if _, hasTracked := trackedDirs[dir]; hasTracked {
			continue
		}

		// Unknown top-level hidden directory (not in known config whitelist).
		if depth == 1 && strings.HasPrefix(seg, ".") && len(seg) > 1 {
			if _, known := knownConfigDotDirs[lowerSeg]; !known {
				return PathMatch{
					Path:      p,
					Tier:      TierUncertain,
					Reason:    ReasonUnknownHiddenDir,
					GroupPath: dir,
					IsDir:     true,
				}
			}
		}

		if _, ambiguous := ambiguousTempDirs[lowerSeg]; ambiguous {
			if depth > 1 && isNestedSourcePackage(segs[:depth], dirFiles[dir]) {
				continue
			}
			return PathMatch{
				Path:      p,
				Tier:      TierUncertain,
				Reason:    ReasonAmbiguousTempDir,
				GroupPath: dir,
				IsDir:     true,
			}
		}
	}

	// 4. Standalone scratch / runtime dump files.
	if isScratchFile(segs, base) {
		return PathMatch{
			Path:      p,
			Tier:      TierUncertain,
			Reason:    ReasonScratchFile,
			GroupPath: p,
			IsDir:     false,
		}
	}

	return PathMatch{Path: p, Tier: TierKeep, GroupPath: p}
}

func isBrowserProfileDir(relChildren []string) bool {
	if len(relChildren) == 0 {
		return false
	}
	secondaryHits := make(map[string]struct{})
	for _, child := range relChildren {
		lower := strings.ToLower(normalizeRel(child))
		if _, ok := strongBrowserProfileMarkers[lower]; ok {
			return true
		}
		// Match first segment or first two segments for nested cache dirs like
		// "Crashpad/settings.dat" or "Default/Cache/Cache_Data/index".
		parts := strings.Split(lower, "/")
		if len(parts) >= 1 {
			if _, ok := strongBrowserProfileMarkers[parts[0]]; ok {
				return true
			}
			if _, ok := secondaryBrowserProfileMarkers[parts[0]]; ok {
				secondaryHits[parts[0]] = struct{}{}
			}
		}
		if len(parts) >= 2 {
			two := parts[0] + "/" + parts[1]
			if _, ok := strongBrowserProfileMarkers[two]; ok {
				return true
			}
			if _, ok := secondaryBrowserProfileMarkers[two]; ok {
				secondaryHits[two] = struct{}{}
			}
		}
		if len(secondaryHits) >= 2 {
			return true
		}
	}
	return false
}

func isOSOrEditorJunk(base string) bool {
	lower := strings.ToLower(base)
	if _, ok := osJunkBasenames[lower]; ok {
		return true
	}
	if strings.HasSuffix(lower, "~") && len(lower) > 1 {
		return true
	}
	ext := strings.ToLower(path.Ext(lower))
	_, ok := osJunkExtensions[ext]
	return ok
}

func isScratchFile(segs []string, base string) bool {
	lower := strings.ToLower(base)
	if _, ok := scratchExactNames[lower]; ok {
		return true
	}
	if scratchFilePattern.MatchString(lower) {
		return true
	}
	// Root-level runtime dumps (logs, profiles, sqlite WAL/SHM).
	if len(segs) == 1 {
		ext := strings.ToLower(path.Ext(lower))
		if _, ok := rootRuntimeArtifactExtensions[ext]; ok {
			return true
		}
	}
	return false
}

func isNestedSourcePackage(dirSegs []string, relChildren []string) bool {
	if len(dirSegs) < 2 || len(relChildren) == 0 {
		return false
	}
	inSourceTree := false
	for _, seg := range dirSegs[:len(dirSegs)-1] {
		if _, ok := sourceTreeRoots[strings.ToLower(seg)]; ok {
			inSourceTree = true
			break
		}
	}
	if !inSourceTree {
		return false
	}
	for _, child := range relChildren {
		ext := strings.ToLower(path.Ext(child))
		if _, ok := sourceCodeExtensions[ext]; !ok {
			return false
		}
	}
	return true
}

func hasAncestorInSet(dir string, set map[string]struct{}) bool {
	cur := dir
	for {
		idx := strings.LastIndex(cur, "/")
		if idx <= 0 {
			return false
		}
		cur = cur[:idx]
		if _, ok := set[cur]; ok {
			return true
		}
	}
}

func normalizeRel(p string) string {
	p = strings.ReplaceAll(strings.TrimSpace(p), "\\", "/")
	p = strings.TrimPrefix(p, "./")
	p = strings.TrimPrefix(p, "/")
	p = strings.TrimSuffix(p, "/")
	if p == "." {
		return ""
	}
	return p
}

// BuildTrackedSets computes the exact tracked file set and parent directory
// prefix set from a list of tracked repository-relative paths.
func BuildTrackedSets(tracked []string) (files map[string]struct{}, dirs map[string]struct{}) {
	files = make(map[string]struct{}, len(tracked))
	dirs = make(map[string]struct{})
	for _, raw := range tracked {
		p := normalizeRel(raw)
		if p == "" {
			continue
		}
		files[p] = struct{}{}
		segs := strings.Split(p, "/")
		for depth := 1; depth < len(segs); depth++ {
			dirs[strings.Join(segs[:depth], "/")] = struct{}{}
		}
	}
	return files, dirs
}
