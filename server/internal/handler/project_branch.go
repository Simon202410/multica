package handler

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// Delivered task branches arrive as refs inside the user's own repository, so
// nothing on the server can answer "did this one ever land?". The runtime that
// holds the repository can, and reports back through these endpoints; the
// member endpoint reads what the runtimes observed.
//
// Absence of an observation reads as pending. Every recorded state therefore
// has to mean something a runtime actually established, and a failed check is
// never recorded — an unreachable path must not look like an answer.
const (
	// branchStatePending means a runtime looked and the branch is not contained
	// in any branch we compare against yet.
	branchStatePending = "pending"
	// branchStateMerged means the branch is an ancestor of one of the compared
	// refs; merged_into names it.
	branchStateMerged = "merged"
	// branchStateMissing means the repository no longer has the branch at all.
	branchStateMissing = "missing"
	// branchStateUnknown means the ref exists but cannot be classified — the
	// usual cause is a squash merge, which rewrites the commits and makes
	// ancestry false forever. Reporting it as pending would show a merge the
	// user already made as outstanding work.
	branchStateUnknown = "unknown"
)

// branchCheckStaleAfter is how long an observation stays fresh. Checking is one
// read-only git call per outstanding branch, so this only bounds the work a
// daemon does on a timer; a merge the user performs is visible within it.
const branchCheckStaleAfter = 30 * time.Minute

const (
	branchCheckDefaultLimit = 20
	branchCheckMaxLimit     = 100
	// branchNameMaxLen guards the TEXT columns on the report path: a branch name
	// is a ref, and anything this long is not one.
	branchNameMaxLen = 512
	// projectBranchListLimit bounds the derived list. The list is computed from
	// every run the project ever made, so a long-lived project would otherwise
	// return branches nobody needs to see again; newest deliveries come first.
	projectBranchListLimit = 200
)

// ProjectBranchResponse is one delivered branch in one directory of a project.
// A project can be attached to a directory on several machines, and the same
// branch name means different things on each, so the resource is part of the
// identity rather than a detail.
type ProjectBranchResponse struct {
	ResourceID       string `json:"resource_id"`
	Branch           string `json:"branch"`
	State            string `json:"state"`
	MergedInto       string `json:"merged_into,omitempty"`
	CheckedAt        string `json:"checked_at,omitempty"`
	RunCount         int64  `json:"run_count"`
	FirstDeliveredAt string `json:"first_delivered_at"`
	LastDeliveredAt  string `json:"last_delivered_at"`
	LatestTaskID     string `json:"latest_task_id,omitempty"`
}

// ListProjectBranches returns every branch the project's runs delivered, with
// where each one stands in each of the project's local directories. Branches
// nobody has checked yet are reported as pending.
//
// GET /api/projects/{id}/branches
func (h *Handler) ListProjectBranches(w http.ResponseWriter, r *http.Request) {
	project, ok := h.loadProjectForResource(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}

	resources, err := h.Queries.ListProjectResources(r.Context(), project.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list project resources")
		return
	}
	directoryIDs := make([]string, 0, len(resources))
	for _, res := range resources {
		if res.ResourceType == "local_directory" {
			directoryIDs = append(directoryIDs, uuidToString(res.ID))
		}
	}
	if len(directoryIDs) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"branches": []ProjectBranchResponse{}, "total": 0})
		return
	}

	delivered, err := h.Queries.ListProjectDeliveredBranches(r.Context(), db.ListProjectDeliveredBranchesParams{
		ProjectID: project.ID,
		RowLimit:  projectBranchListLimit,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list delivered branches")
		return
	}
	statuses, err := h.Queries.ListProjectBranchStatuses(r.Context(), project.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list branch statuses")
		return
	}

	type statusKey struct{ resourceID, branch string }
	observed := make(map[statusKey]db.ListProjectBranchStatusesRow, len(statuses))
	for _, s := range statuses {
		observed[statusKey{uuidToString(s.ProjectResourceID), s.Branch}] = s
	}

	resp := make([]ProjectBranchResponse, 0, len(directoryIDs)*len(delivered))
	for _, resourceID := range directoryIDs {
		for _, d := range delivered {
			item := ProjectBranchResponse{
				ResourceID:       resourceID,
				Branch:           d.Branch,
				State:            branchStatePending,
				RunCount:         d.RunCount,
				FirstDeliveredAt: formatBranchTime(d.FirstDeliveredAt),
				LastDeliveredAt:  formatBranchTime(d.LastDeliveredAt),
			}
			if d.LatestTaskID.Valid {
				item.LatestTaskID = uuidToString(d.LatestTaskID)
			}
			if s, found := observed[statusKey{resourceID, d.Branch}]; found {
				item.State = s.State
				if s.MergedInto.Valid {
					item.MergedInto = s.MergedInto.String
				}
				item.CheckedAt = formatBranchTime(s.CheckedAt)
			}
			resp = append(resp, item)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"branches": resp, "total": len(resp)})
}

func formatBranchTime(ts pgtype.Timestamptz) string {
	if !ts.Valid {
		return ""
	}
	return ts.Time.UTC().Format(time.RFC3339)
}

// BranchCheckTarget is one branch a runtime should look at, in a directory that
// runtime is pinned to. The server names the path because only it knows the
// resource; the daemon re-validates before touching anything.
type BranchCheckTarget struct {
	ProjectID         string `json:"project_id"`
	ProjectResourceID string `json:"project_resource_id"`
	WorkspaceID       string `json:"workspace_id"`
	RepoPath          string `json:"repo_path"`
	Branch            string `json:"branch"`
}

// ListPendingBranchChecks hands a daemon the branches due for a look.
//
// GET /api/daemon/branch-checks/pending
func (h *Handler) ListPendingBranchChecks(w http.ResponseWriter, r *http.Request) {
	daemonID := middleware.DaemonIDFromContext(r.Context())
	if daemonID == "" {
		// A user token on this route has no machine identity, so there is no
		// directory it is authoritative for.
		writeError(w, http.StatusUnauthorized, "daemon identity required")
		return
	}

	limit := branchCheckDefaultLimit
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			limit = min(n, branchCheckMaxLimit)
		}
	}

	rows, err := h.Queries.ListPendingBranchChecks(r.Context(), db.ListPendingBranchChecksParams{
		DaemonID:      daemonID,
		CheckedBefore: pgtype.Timestamptz{Time: time.Now().Add(-branchCheckStaleAfter), Valid: true},
		RowLimit:      int32(limit),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list pending branch checks")
		return
	}

	targets := make([]BranchCheckTarget, 0, len(rows))
	for _, row := range rows {
		targets = append(targets, BranchCheckTarget{
			ProjectID:         uuidToString(row.ProjectID),
			ProjectResourceID: uuidToString(row.ProjectResourceID),
			WorkspaceID:       uuidToString(row.WorkspaceID),
			RepoPath:          row.RepoPath,
			Branch:            row.Branch,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"targets": targets, "total": len(targets)})
}

// BranchCheckResult is one observation. MergedInto is set only for merged.
type BranchCheckResult struct {
	ProjectID  string `json:"project_id"`
	Branch     string `json:"branch"`
	State      string `json:"state"`
	MergedInto string `json:"merged_into,omitempty"`
}

// ReportBranchChecks stores what a runtime observed.
//
// Only the machine that serves a project's local directory may report on it:
// the resource row is resolved from the caller's own daemon identity, and it —
// not the request — supplies the workspace and resource the observation is
// stored under. Anything else is dropped rather than stored against a project
// the caller has nothing to do with.
//
// POST /api/daemon/branch-checks
func (h *Handler) ReportBranchChecks(w http.ResponseWriter, r *http.Request) {
	daemonID := middleware.DaemonIDFromContext(r.Context())
	if daemonID == "" {
		writeError(w, http.StatusUnauthorized, "daemon identity required")
		return
	}

	var req struct {
		Checks []BranchCheckResult `json:"checks"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	// One lookup per project per request: a poll covers a handful of branches
	// and they cluster in the same project.
	type projectTarget struct {
		resource db.GetProjectLocalDirectoryResourceForDaemonRow
		ok       bool
	}
	targets := make(map[string]projectTarget)

	recorded, ignored := 0, 0
	for _, check := range req.Checks {
		branch := strings.TrimSpace(check.Branch)
		if branch == "" || len(branch) > branchNameMaxLen {
			ignored++
			continue
		}
		if !validBranchState(check.State) {
			ignored++
			continue
		}
		mergedInto := ""
		if check.State == branchStateMerged {
			mergedInto = strings.TrimSpace(check.MergedInto)
			if mergedInto == "" || len(mergedInto) > branchNameMaxLen {
				// "merged" without saying what contains it is not an answer the
				// UI can show, and treating it as merged anyway would hide work.
				ignored++
				continue
			}
		}

		projectUUID, err := util.ParseUUID(check.ProjectID)
		if err != nil {
			ignored++
			continue
		}
		target, seen := targets[check.ProjectID]
		if !seen {
			resource, err := h.Queries.GetProjectLocalDirectoryResourceForDaemon(r.Context(), db.GetProjectLocalDirectoryResourceForDaemonParams{
				ProjectID: projectUUID,
				DaemonID:  daemonID,
			})
			target = projectTarget{resource: resource, ok: err == nil}
			if err != nil && err != pgx.ErrNoRows {
				slog.Warn("branch check: resolve local directory failed", "project_id", check.ProjectID, "error", err)
			}
			targets[check.ProjectID] = target
		}
		if !target.ok {
			ignored++
			continue
		}

		params := db.UpsertProjectBranchStatusParams{
			WorkspaceID:       target.resource.WorkspaceID,
			ProjectID:         projectUUID,
			ProjectResourceID: target.resource.ID,
			Branch:            util.SanitizeTextForPostgres(branch),
			State:             check.State,
		}
		if mergedInto != "" {
			params.MergedInto = pgtype.Text{String: util.SanitizeTextForPostgres(mergedInto), Valid: true}
		}
		if err := h.Queries.UpsertProjectBranchStatus(r.Context(), params); err != nil {
			slog.Warn("branch check: upsert failed", "project_id", check.ProjectID, "branch", branch, "error", err)
			ignored++
			continue
		}
		recorded++
	}

	writeJSON(w, http.StatusOK, map[string]any{"recorded": recorded, "ignored": ignored})
}

func validBranchState(state string) bool {
	switch state {
	case branchStatePending, branchStateMerged, branchStateMissing, branchStateUnknown:
		return true
	}
	return false
}
