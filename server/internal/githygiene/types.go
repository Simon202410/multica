package githygiene

// Tier classifies a repository path for commit and merge hygiene.
// Classification is strictly semantic and structural — never based on file size.
type Tier string

const (
	// TierAutoIgnore marks high-confidence temporary directories or OS/editor
	// junk files that must never enter git commits or history. Definite
	// temporary directories are also appended to .gitignore automatically.
	TierAutoIgnore Tier = "auto_ignore"

	// TierUncertain marks ambiguous directories or standalone scratch files
	// whose intent cannot be proven automatically. During merge, normal code
	// lands cleanly while uncertain paths are kept out of git history,
	// materialized as untracked files in the target working tree (or saved
	// under a hidden backup ref when that would overwrite local edits or the
	// target is not checked out), and surfaced in Feedback for the user.
	TierUncertain Tier = "uncertain"

	// TierKeep marks ordinary project files.
	TierKeep Tier = "keep"
)

// Machine-readable classification reasons (translated by UI clients).
const (
	ReasonAgentTempDir      = "agent_temp_dir"
	ReasonBrowserProfileDir = "browser_profile_dir"
	ReasonTaskWorkDir       = "task_work_dir"
	ReasonToolCacheDir      = "tool_cache_dir"
	ReasonOSOrEditorJunk    = "os_or_editor_junk"
	ReasonMulticaSidecar    = "multica_sidecar"

	ReasonAmbiguousTempDir = "ambiguous_temp_dir"
	ReasonUnknownHiddenDir = "unknown_hidden_dir"
	ReasonScratchFile      = "scratch_file"
)

// Dispositions for uncertain items.
const (
	DispositionWorkingTree = "working_tree"
	DispositionSavedRef    = "saved_ref"
	DispositionPreview     = "preview"
)

// Sources describe where a cleaned path was found.
const (
	SourceTree    = "tree"
	SourceHistory = "history"
	SourceBoth    = "both"
)

// CleanedEntry describes one path or directory automatically excluded from
// commits/history.
type CleanedEntry struct {
	Path      string `json:"path"`
	IsDir     bool   `json:"is_dir,omitempty"`
	FileCount int    `json:"file_count,omitempty"`
	Reason    string `json:"reason"`
	Source    string `json:"source"`
}

// UncertainEntry describes one ambiguous path or directory kept out of git
// history so the user can decide whether to commit, delete, or ignore it.
type UncertainEntry struct {
	Path        string `json:"path"`
	IsDir       bool   `json:"is_dir,omitempty"`
	FileCount   int    `json:"file_count,omitempty"`
	Reason      string `json:"reason"`
	Disposition string `json:"disposition"`
}

// Report is the structured hygiene feedback returned by merge/list operations
// and persisted per branch so the UI and task summaries can surface it.
type Report struct {
	AutoCleaned    []CleanedEntry   `json:"auto_cleaned,omitempty"`
	GitignoreAdded []string         `json:"gitignore_added,omitempty"`
	Uncertain      []UncertainEntry `json:"uncertain,omitempty"`
	BackupRef      string           `json:"backup_ref,omitempty"`
}

// Empty reports whether there is nothing to show the user.
func (r *Report) Empty() bool {
	return r == nil || (len(r.AutoCleaned) == 0 && len(r.GitignoreAdded) == 0 && len(r.Uncertain) == 0)
}

// HasUncertain reports whether any uncertain items need user attention.
func (r *Report) HasUncertain() bool {
	return r != nil && len(r.Uncertain) > 0
}

// PathMatch is the classification of one repository-relative path.
type PathMatch struct {
	Path             string
	Tier             Tier
	Reason           string
	GroupPath        string // directory path when matched as a directory, else Path
	IsDir            bool
	GitignorePattern string // non-empty when this match should be added to .gitignore
}
