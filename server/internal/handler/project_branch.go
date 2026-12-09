package handler

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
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
	// Merge is the state of a one-click merge request, absent when none was
	// ever made. The UI uses it to show "merging" and to explain a failure.
	Merge *ProjectBranchMergeResponse `json:"merge,omitempty"`
}

// ProjectBranchMergeResponse is one merge request's state.
//
// Reason is machine-readable and translated by the client; Message carries the
// git output for the cases a reason cannot explain. Neither is a promise that
// the working copy is intact — only a successful merge says that.
type ProjectBranchMergeResponse struct {
	Status      string `json:"status"`
	Reason      string `json:"reason,omitempty"`
	Message     string `json:"message,omitempty"`
	ResultSHA   string `json:"result_commit,omitempty"`
	RequestedAt string `json:"requested_at,omitempty"`
	FinishedAt  string `json:"finished_at,omitempty"`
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
	merges, err := h.Queries.ListProjectBranchMerges(r.Context(), project.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list branch merges")
		return
	}
	merging := make(map[statusKey]db.ProjectBranchMerge, len(merges))
	for _, m := range merges {
		merging[statusKey{uuidToString(m.ProjectResourceID), m.Branch}] = m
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
			key := statusKey{resourceID, d.Branch}
			if s, found := observed[key]; found {
				item.State = s.State
				if s.MergedInto.Valid {
					item.MergedInto = s.MergedInto.String
				}
				item.CheckedAt = formatBranchTime(s.CheckedAt)
			}
			if m, found := merging[key]; found {
				item.Merge = branchMergeToResponse(m)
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

// optionalText stores an empty string as SQL NULL: "no reason" and "the empty
// reason" are the same thing here, and NULL keeps the column honest.
func optionalText(value string) pgtype.Text {
	value = util.SanitizeTextForPostgres(strings.TrimSpace(value))
	if value == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: value, Valid: true}
}

func branchMergeToResponse(m db.ProjectBranchMerge) *ProjectBranchMergeResponse {
	resp := &ProjectBranchMergeResponse{
		Status:      m.Status,
		RequestedAt: formatBranchTime(m.RequestedAt),
		FinishedAt:  formatBranchTime(m.FinishedAt),
	}
	if m.Reason.Valid {
		resp.Reason = m.Reason.String
	}
	if m.Message.Valid {
		resp.Message = m.Message.String
	}
	if m.ResultCommit.Valid {
		resp.ResultSHA = m.ResultCommit.String
	}
	return resp
}

// MergeProjectBranch queues a request to merge one delivered branch into the
// branch the member is working on.
//
// The merge itself runs on the machine that owns the repository — nothing here
// touches the working copy. Two things are checked before the request is
// queued: the resource must be this project's local directory, and the branch
// must actually have been delivered by a run of this project. A merge writes to
// a directory, so a name typed into a request must never be enough to make one
// happen.
//
// POST /api/projects/{id}/branches/merge
func (h *Handler) MergeProjectBranch(w http.ResponseWriter, r *http.Request) {
	project, ok := h.loadProjectForResource(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}

	var req struct {
		ResourceID string `json:"resource_id"`
		Branch     string `json:"branch"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	branch := strings.TrimSpace(req.Branch)
	if branch == "" || len(branch) > branchNameMaxLen {
		writeError(w, http.StatusBadRequest, "branch is required")
		return
	}

	resourceUUID, ok := parseUUIDOrBadRequest(w, req.ResourceID, "resource id")
	if !ok {
		return
	}
	resource, err := h.Queries.GetProjectResourceInWorkspace(r.Context(), db.GetProjectResourceInWorkspaceParams{
		ID: resourceUUID, WorkspaceID: project.WorkspaceID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "project resource not found")
		return
	}
	if uuidToString(resource.ProjectID) != uuidToString(project.ID) || resource.ResourceType != "local_directory" {
		writeError(w, http.StatusNotFound, "project resource not found")
		return
	}

	delivered, err := h.Queries.ProjectDeliversBranch(r.Context(), db.ProjectDeliversBranchParams{
		Branch:    branch,
		ProjectID: project.ID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to check the branch")
		return
	}
	if !delivered {
		writeError(w, http.StatusNotFound, "branch not found")
		return
	}

	var requestedBy pgtype.UUID
	if userID, ok := requireUserID(w, r); ok {
		if parsed, err := util.ParseUUID(userID); err == nil {
			requestedBy = parsed
		}
	}

	merge, err := h.Queries.UpsertProjectBranchMerge(r.Context(), db.UpsertProjectBranchMergeParams{
		WorkspaceID:       project.WorkspaceID,
		ProjectID:         project.ID,
		ProjectResourceID: resource.ID,
		Branch:            util.SanitizeTextForPostgres(branch),
		RequestedBy:       requestedBy,
	})
	switch {
	case err == nil:
		// Queued (or re-queued after a failure): wake the machine that owns the
		// directory. Every runtime of that daemon may carry it out, and the
		// daemon dedupes the hint itself.
		h.notifyDaemonBranchMerge(r, uuidToString(project.WorkspaceID), resource.ResourceRef)
	case errors.Is(err, pgx.ErrNoRows):
		// Already queued, running, or merged. The caller gets the existing state
		// instead of a second merge of the same branch.
		existing, getErr := h.Queries.GetProjectBranchMerge(r.Context(), db.GetProjectBranchMergeParams{
			ProjectResourceID: resource.ID,
			Branch:            branch,
		})
		if getErr != nil {
			writeError(w, http.StatusInternalServerError, "failed to read the merge request")
			return
		}
		writeJSON(w, http.StatusOK, branchMergeToResponse(existing))
		return
	default:
		slog.Warn("branch merge: queue failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to queue the merge")
		return
	}

	writeJSON(w, http.StatusAccepted, branchMergeToResponse(merge))
}

// notifyDaemonBranchMerge wakes the runtimes of the daemon that holds the
// resource's directory. A failure here is not fatal: the request stays queued
// and the daemon claims it on its next visit.
func (h *Handler) notifyDaemonBranchMerge(r *http.Request, workspaceID string, resourceRef json.RawMessage) {
	var ref localDirectoryRef
	if err := json.Unmarshal(resourceRef, &ref); err != nil || ref.DaemonID == "" {
		return
	}
	wsUUID, err := util.ParseUUID(workspaceID)
	if err != nil {
		return
	}
	runtimes, err := h.Queries.ListAgentRuntimes(r.Context(), wsUUID)
	if err != nil {
		slog.Warn("branch merge: list runtimes failed", append(logger.RequestAttrs(r), "error", err)...)
		return
	}
	for _, rt := range runtimes {
		if daemonIDOfRuntime(rt) != ref.DaemonID {
			continue
		}
		h.requestDaemonPendingWork(uuidToString(rt.ID), protocol.PendingWorkKindBranchMerge)
	}
}

// daemonIDOfRuntime reads the daemon a runtime registered from.
func daemonIDOfRuntime(rt db.AgentRuntime) string {
	if rt.DaemonID.Valid {
		return rt.DaemonID.String
	}
	return ""
}

// ClaimProjectBranchMerges hands a daemon the merge requests queued for its
// directories.
//
// POST /api/daemon/branch-merges/claim
func (h *Handler) ClaimProjectBranchMerges(w http.ResponseWriter, r *http.Request) {
	daemonID := middleware.DaemonIDFromContext(r.Context())
	if daemonID == "" {
		writeError(w, http.StatusUnauthorized, "daemon identity required")
		return
	}
	rows, err := h.Queries.ClaimProjectBranchMerges(r.Context(), db.ClaimProjectBranchMergesParams{
		DaemonID:    daemonID,
		StaleBefore: pgtype.Timestamptz{Time: time.Now().Add(-branchMergeStaleAfter), Valid: true},
		RowLimit:    branchMergeClaimLimit,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to claim branch merges")
		return
	}
	claims := make([]BranchMergeClaim, 0, len(rows))
	for _, row := range rows {
		claims = append(claims, BranchMergeClaim{
			ID:                uuidToString(row.ID),
			ProjectID:         uuidToString(row.ProjectID),
			ProjectResourceID: uuidToString(row.ProjectResourceID),
			WorkspaceID:       uuidToString(row.WorkspaceID),
			RepoPath:          row.RepoPath,
			Branch:            row.Branch,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"merges": claims, "total": len(claims)})
}

// BranchMergeClaim is one queued merge, shaped for the runtime.
type BranchMergeClaim struct {
	ID                string `json:"id"`
	ProjectID         string `json:"project_id"`
	ProjectResourceID string `json:"project_resource_id"`
	WorkspaceID       string `json:"workspace_id"`
	RepoPath          string `json:"repo_path"`
	Branch            string `json:"branch"`
}

// ReportProjectBranchMerge records what the merge did.
//
// POST /api/daemon/branch-merges/{mergeId}/result
func (h *Handler) ReportProjectBranchMerge(w http.ResponseWriter, r *http.Request) {
	daemonID := middleware.DaemonIDFromContext(r.Context())
	if daemonID == "" {
		writeError(w, http.StatusUnauthorized, "daemon identity required")
		return
	}
	mergeID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "mergeId"), "merge id")
	if !ok {
		return
	}

	var req struct {
		Status    string `json:"status"`
		Reason    string `json:"reason"`
		Message   string `json:"message"`
		ResultSHA string `json:"result_commit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Status != branchMergeMerged && req.Status != branchMergeFailed {
		writeError(w, http.StatusBadRequest, "invalid merge status")
		return
	}

	// The row must belong to a directory this daemon serves; the claim query
	// already guarantees it, and this keeps a replay against another project
	// from landing.
	var owner pgtype.UUID
	if err := h.DB.QueryRow(r.Context(), `
		SELECT m.project_resource_id
		FROM project_branch_merge m
		JOIN project_resource pr ON pr.id = m.project_resource_id
		WHERE m.id = $1 AND pr.resource_ref->>'daemon_id' = $2
	`, mergeID, daemonID).Scan(&owner); err != nil {
		writeError(w, http.StatusNotFound, "merge request not found")
		return
	}

	updated, err := h.Queries.FinishProjectBranchMerge(r.Context(), db.FinishProjectBranchMergeParams{
		ID:           mergeID,
		Status:       req.Status,
		Reason:       optionalText(req.Reason),
		Message:      optionalText(req.Message),
		ResultCommit: optionalText(req.ResultSHA),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to record the merge result")
		return
	}
	if updated == 0 {
		// The request was re-queued or already answered; the report is stale.
		writeError(w, http.StatusConflict, "merge request is no longer claimed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": req.Status})
}

const (
	// branchMergeStaleAfter bounds how long a claim may sit unanswered before
	// another attempt is handed out: a daemon that died mid-merge leaves its row
	// claimed forever otherwise.
	branchMergeStaleAfter = 15 * time.Minute
	// branchMergeClaimLimit keeps one daemon visit bounded.
	branchMergeClaimLimit = 5
)

const (
	branchMergeMerged = "merged"
	branchMergeFailed = "failed"
)
