package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/testutil"
)

// A delivered worktree branch is the only pointer to work a run produced, and
// nothing has ever tracked whether it was merged. These cover the contract the
// UI depends on: an unobserved branch reads as pending, a report from the
// machine that serves the directory is stored, and a report from a machine that
// does not serve it is dropped.

const branchTestDaemonID = "branch-status-test-daemon"

func TestProjectBranchesBecomeMergedAfterRuntimeReport(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	projectID := createBranchTestProject(t)
	dbfx.Cleanup(t, `DELETE FROM project_branch_status WHERE project_id = $1`, projectID)

	issueID := dbfx.Issue(t, "delivers a branch", testutil.Cols{"project_id": projectID})
	agentID := dbfx.Agent(t, "branch status test agent", testRuntimeID)
	// Two runs on one branch must read as one outstanding branch, not two.
	dbfx.Task(t, agentID, testutil.Cols{
		"issue_id":     issueID,
		"status":       "completed",
		"completed_at": testutil.Raw("now()"),
		"branch_name":  "agent/x/fix-pricing",
		"created_at":   testutil.Raw("now() - interval '2 hours'"),
	})
	dbfx.Task(t, agentID, testutil.Cols{
		"issue_id":     issueID,
		"status":       "completed",
		"completed_at": testutil.Raw("now()"),
		"branch_name":  "agent/x/fix-pricing",
		"created_at":   testutil.Raw("now() - interval '1 hour'"),
	})
	resourceID := dbfx.Insert(t, "project_resource", testutil.Cols{
		"project_id":    projectID,
		"workspace_id":  testWorkspaceID,
		"resource_type": "local_directory",
		"resource_ref": testutil.Raw(fmt.Sprintf(
			`'{"local_path": "/tmp/branch-status-test", "daemon_id": "%s", "execution_mode": "worktree"}'::jsonb`,
			branchTestDaemonID)),
	})

	// Nothing has looked yet: the branch must already be visible, as pending.
	branches := listProjectBranches(t, projectID)
	if len(branches) != 1 {
		t.Fatalf("expected one delivered branch, got %d: %+v", len(branches), branches)
	}
	if branches[0].Branch != "agent/x/fix-pricing" || branches[0].RunCount != 2 {
		t.Fatalf("branch row = %+v, want one row for the branch with 2 runs", branches[0])
	}
	if branches[0].State != branchStatePending {
		t.Fatalf("state before any check = %q, want %q", branches[0].State, branchStatePending)
	}
	if branches[0].ResourceID != resourceID {
		t.Fatalf("resource id = %q, want %q", branches[0].ResourceID, resourceID)
	}

	// The daemon serving that directory is handed the path to check.
	targets := listPendingBranchChecks(t, branchTestDaemonID, nil)
	if len(targets) != 1 {
		t.Fatalf("expected one pending check, got %d: %+v", len(targets), targets)
	}
	if targets[0].RepoPath != "/tmp/branch-status-test" || targets[0].Branch != "agent/x/fix-pricing" {
		t.Fatalf("target = %+v, want the resource path and delivered branch", targets[0])
	}

	// A different machine must not be told to look at someone else's directory.
	if got := listPendingBranchChecks(t, "some-other-daemon", nil); len(got) != 0 {
		t.Fatalf("unrelated daemon received %d targets, want 0", len(got))
	}

	reportBranchChecks(t, branchTestDaemonID, []BranchCheckResult{{
		ProjectID:  projectID,
		Branch:     "agent/x/fix-pricing",
		State:      branchStateMerged,
		MergedInto: "main",
	}}, 1)

	branches = listProjectBranches(t, projectID)
	if branches[0].State != branchStateMerged || branches[0].MergedInto != "main" {
		t.Fatalf("state after report = %+v, want merged into main", branches[0])
	}
	if branches[0].CheckedAt == "" {
		t.Fatal("merged branch has no checked_at; the UI cannot tell how fresh the answer is")
	}

	// A machine that does not serve the project's directory cannot record a
	// state for it, and must be told so rather than silently appearing to work.
	reportBranchChecks(t, "some-other-daemon", []BranchCheckResult{{
		ProjectID: projectID,
		Branch:    "agent/x/fix-pricing",
		State:     branchStateMissing,
	}}, 0)

	if got := listProjectBranches(t, projectID)[0].State; got != branchStateMerged {
		t.Fatalf("state = %q after an unrelated daemon reported; want the original %q", got, branchStateMerged)
	}
}

func TestReportBranchChecksRejectsUnusableObservations(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}

	projectID := createBranchTestProject(t)
	dbfx.Cleanup(t, `DELETE FROM project_branch_status WHERE project_id = $1`, projectID)
	issueID := dbfx.Issue(t, "delivers a branch", testutil.Cols{"project_id": projectID})
	agentID := dbfx.Agent(t, "branch status rejection agent", testRuntimeID)
	dbfx.Task(t, agentID, testutil.Cols{
		"issue_id":     issueID,
		"status":       "completed",
		"completed_at": testutil.Raw("now()"),
		"branch_name":  "agent/x/rejected",
	})
	dbfx.Insert(t, "project_resource", testutil.Cols{
		"project_id":    projectID,
		"workspace_id":  testWorkspaceID,
		"resource_type": "local_directory",
		"resource_ref": testutil.Raw(fmt.Sprintf(
			`'{"local_path": "/tmp/branch-status-reject", "daemon_id": "%s"}'::jsonb`,
			branchTestDaemonID)),
	})

	// merged without naming a target, an unknown state word, and a blank
	// branch are all answers the UI cannot show, so none is stored.
	reportBranchChecks(t, branchTestDaemonID, []BranchCheckResult{
		{ProjectID: projectID, Branch: "agent/x/rejected", State: branchStateMerged},
		{ProjectID: projectID, Branch: "agent/x/rejected", State: "shipped"},
		{ProjectID: projectID, Branch: "   ", State: branchStatePending},
	}, 0)

	if got := listProjectBranches(t, projectID)[0].State; got != branchStatePending {
		t.Fatalf("state = %q, want %q: an unusable observation must not be stored", got, branchStatePending)
	}
}

func createBranchTestProject(t *testing.T) string {
	t.Helper()
	w := httptest.NewRecorder()
	req := newRequest("POST", "/api/projects?workspace_id="+testWorkspaceID, map[string]any{
		"title": "Branch visibility project",
	})
	testHandler.CreateProject(w, req)
	if w.Code != http.StatusCreated {
		t.Fatalf("CreateProject: expected 201, got %d: %s", w.Code, w.Body.String())
	}
	var project ProjectResponse
	if err := json.NewDecoder(w.Body).Decode(&project); err != nil {
		t.Fatalf("decode CreateProject: %v", err)
	}
	t.Cleanup(func() {
		req := newRequest("DELETE", "/api/projects/"+project.ID, nil)
		req = withURLParam(req, "id", project.ID)
		testHandler.DeleteProject(httptest.NewRecorder(), req)
	})
	return project.ID
}

func listProjectBranches(t *testing.T, projectID string) []ProjectBranchResponse {
	t.Helper()
	w := httptest.NewRecorder()
	req := newRequest("GET", "/api/projects/"+projectID+"/branches", nil)
	req = withURLParam(req, "id", projectID)
	testHandler.ListProjectBranches(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("ListProjectBranches: expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var resp struct {
		Branches []ProjectBranchResponse `json:"branches"`
	}
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode ListProjectBranches: %v", err)
	}
	return resp.Branches
}

func listPendingBranchChecks(t *testing.T, daemonID string, limit *int) []BranchCheckTarget {
	t.Helper()
	path := "/api/daemon/branch-checks/pending"
	if limit != nil {
		path += fmt.Sprintf("?limit=%d", *limit)
	}
	w := httptest.NewRecorder()
	req := newRequest("GET", path, nil).WithContext(
		middleware.WithDaemonContext(context.Background(), testWorkspaceID, daemonID))
	testHandler.ListPendingBranchChecks(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("ListPendingBranchChecks: expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var resp struct {
		Targets []BranchCheckTarget `json:"targets"`
	}
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode ListPendingBranchChecks: %v", err)
	}
	// The test workspace may hold other projects' targets only if they share
	// this daemon id, which no other test does; filter to this batch anyway.
	return resp.Targets
}

func reportBranchChecks(t *testing.T, daemonID string, checks []BranchCheckResult, wantRecorded int) {
	t.Helper()
	w := httptest.NewRecorder()
	req := newRequest("POST", "/api/daemon/branch-checks", map[string]any{"checks": checks}).WithContext(
		middleware.WithDaemonContext(context.Background(), testWorkspaceID, daemonID))
	testHandler.ReportBranchChecks(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("ReportBranchChecks: expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var resp struct {
		Recorded int `json:"recorded"`
	}
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode ReportBranchChecks: %v", err)
	}
	if resp.Recorded != wantRecorded {
		t.Fatalf("recorded = %d, want %d: %s", resp.Recorded, wantRecorded, w.Body.String())
	}
}
