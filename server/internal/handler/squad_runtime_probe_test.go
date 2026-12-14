//go:build runtimeprobe

package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/daemon"
	"github.com/multica-ai/multica/server/internal/metrics"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
)

// Run against a disposable, migrated DATABASE_URL. The daemon HTTP client and
// server are real; a local driver replaces wakeups, authentication and the model.
// A/B: one digest solo or via leader. C/D: three chained digests via leader;
// E/F: direct handoffs. G/H/I: three independent digests ready at one gate.
// C/E/G share three slots; D/F/H split them; I shares one slot.
// Offsets are microseconds relative to assignment (controls: claim gate).
// Created/Dispatched are DB timestamps, not transaction commit times.
type probeSample struct {
	Group                                string
	Round, Order                         int
	StartUTC                             time.Time
	Result, FirstWorker, Overlap         int64
	Peak, ActivePeak, Denials, ExtraHTTP int
	Failed                               bool
	Calls                                []probeCall
	Tasks                                []*probeTask
}

type probeCall struct {
	Begin, End   int64
	Transactions []*probeTransaction
}

type probeTransaction struct {
	Agent                   string
	Begin, End, CapacitySQL int64
}

type probeTask struct {
	ID, Issue, Agent, Runtime, Trigger, Comment                                         string
	Leader                                                                              bool
	Batch                                                                               int
	Created, Dispatched, StartRequest, Started, Tool, Executed, Post, Posted, Completed int64
}

// Observe the claim transaction without changing its SQL, isolation or locks.
// CapacitySQL includes the round trip; it is NOT a lock wait measurement.
type probeStarter struct{ service.TxStarter }
type probeTx struct {
	pgx.Tx
	trace  *probeTransaction
	sample *probeSample
}
type probeKey struct{}
type probeRequest struct {
	sample *probeSample
	call   *probeCall
}

func (s probeStarter) Begin(ctx context.Context) (pgx.Tx, error) {
	req, ok := ctx.Value(probeKey{}).(probeRequest)
	begin := time.Now()
	tx, err := s.TxStarter.Begin(ctx)
	if err != nil || !ok {
		return tx, err
	}
	tr := &probeTransaction{Begin: begin.Sub(req.sample.StartUTC).Microseconds()}
	return &probeTx{tx, tr, req.sample}, nil
}

func (tx *probeTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if strings.HasPrefix(sql, "-- name: GetAgentForClaimUpdate ") {
		tx.trace.Agent = uuidToString(args[0].(pgtype.UUID))
		req := ctx.Value(probeKey{}).(probeRequest)
		req.call.Transactions = append(req.call.Transactions, tx.trace)
	}
	return tx.Tx.QueryRow(ctx, sql, args...)
}

func (tx *probeTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	begin := time.Now()
	tag, err := tx.Tx.Exec(ctx, sql, args...)
	if strings.HasPrefix(sql, "-- name: LockRuntimeClaimCapacity ") {
		tx.trace.CapacitySQL = time.Since(begin).Microseconds()
	}
	return tag, err
}

func (tx *probeTx) Commit(ctx context.Context) error {
	err := tx.Tx.Commit(ctx)
	tx.trace.End = tx.sample.now()
	return err
}

func (s *probeSample) now() int64 { return time.Since(s.StartUTC).Microseconds() }

func probeDigest(input string) string {
	sum := sha256.Sum256([]byte(input))
	for range 524288 {
		sum = sha256.Sum256(sum[:])
	}
	return hex.EncodeToString(sum[:])
}

func TestSquadRuntimeProbe(t *testing.T) {
	if os.Getenv("DATABASE_URL") == "" || os.Getenv("PROBE_OUTPUT") == "" {
		t.Fatal("set DATABASE_URL and PROBE_OUTPUT")
	}
	file, err := os.OpenFile(os.Getenv("PROBE_OUTPUT"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	expected := []string{"seed"}
	for range 3 {
		expected = append(expected, probeDigest(expected[len(expected)-1]))
	}
	svc := testHandler.TaskService
	oldStarter, oldMetrics := svc.TxStarter, svc.Metrics
	svc.TxStarter = probeStarter{oldStarter}
	svc.Metrics = metrics.NewBusinessMetrics()
	defer func() { svc.TxStarter, svc.Metrics = oldStarter, oldMetrics }()
	rng := rand.New(rand.NewSource(20241220))
	for round := 0; round <= 5; round++ {
		for order, i := range rng.Perm(9) {
			s := &probeSample{Group: string("ABCDEFGHI"[i]), Round: round, Order: order}
			t.Run(fmt.Sprintf("%d-%s", round, s.Group), func(t *testing.T) {
				defer func() {
					s.Failed = t.Failed()
					if err := json.NewEncoder(file).Encode(s); err != nil {
						t.Fatal(err)
					}
				}()
				s.run(t, expected)
			})
		}
	}
}

func probeDenials(t *testing.T) int {
	family := metrics.GatherForTest(t, testHandler.TaskService.Metrics)["multica_agent_task_claim_decision_total"]
	n := 0
	for _, m := range family.GetMetric() {
		for _, l := range m.GetLabel() {
			if l.GetName() == "outcome" && l.GetValue() == "runtime_no_capacity" {
				n += int(m.GetCounter().GetValue())
			}
		}
	}
	return n
}

func (s *probeSample) run(t *testing.T, expected []string) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	control := s.Group >= "G"
	direct := s.Group == "E" || s.Group == "F"
	split := s.Group == "D" || s.Group == "F" || s.Group == "H"
	n := 3
	if s.Group <= "B" {
		n = 1
	}
	var runtimes, workers []string
	dirs := map[string]string{}
	runtimeID := ""
	for i := 0; i < n; i++ {
		if i == 0 || split {
			cap := 3
			if split || s.Group == "I" {
				cap = 1
			}
			runtimeID = dbfx.Runtime(t, fmt.Sprintf("worker-%d", i), testutil.Cols{"max_concurrent_tasks": cap})
			runtimes = append(runtimes, runtimeID)
		}
		agent := dbfx.Agent(t, fmt.Sprintf("worker-%d", i), runtimeID)
		workers = append(workers, agent)
		dirs[agent] = t.TempDir()
	}
	kind, owner := "agent", workers[0]
	if s.Group != "A" && !control {
		rt := dbfx.Runtime(t, "leader", testutil.Cols{"max_concurrent_tasks": 1})
		runtimes = append(runtimes, rt)
		leader := dbfx.Agent(t, "leader", rt)
		mode := service.SquadHandoffModeLeader
		if direct {
			mode = service.SquadHandoffModeDirect
		}
		kind, owner = "squad", dbfx.Squad(t, "probe", leader, testutil.Cols{"handoff_mode": mode})
		for _, w := range workers {
			dbfx.SquadMember(t, owner, "agent", w)
		}
	}
	var request probeRequest
	var mu sync.Mutex
	httpCount := 0
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/daemon/tasks/claim", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		req := request
		mu.Unlock()
		testHandler.ClaimTasksByRuntime(w, r.WithContext(context.WithValue(r.Context(), probeKey{}, req)))
	})
	for action, h := range map[string]http.HandlerFunc{"start": testHandler.StartTask, "complete": testHandler.CompleteTask} {
		mux.HandleFunc("POST /api/daemon/tasks/{id}/"+action, func(w http.ResponseWriter, r *http.Request) { h(w, withURLParam(r, "taskId", r.PathValue("id"))) })
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		httpCount++
		mu.Unlock()
		r.Header.Set("X-Workspace-ID", testWorkspaceID)
		mux.ServeHTTP(w, asRuntimeOwner(r))
	}))
	defer srv.Close()
	client := daemon.NewClient(srv.URL)
	defer client.CloseIdleConnections()
	before := probeDenials(t)
	create := func(kind, id string) {
		req := newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, map[string]any{"title": "digest " + id, "assignee_type": kind, "assignee_id": id})
		issue := testutil.Decode[IssueResponse](t, testHandler.CreateIssue, req, http.StatusCreated)
		dbfx.Cleanup(t, `DELETE FROM issue WHERE id=$1`, issue.ID)
		dbfx.Cleanup(t, `DELETE FROM agent_task_queue WHERE issue_id=$1`, issue.ID)
		dbfx.Cleanup(t, `DELETE FROM comment WHERE issue_id=$1`, issue.ID)
	}
	if control {
		for _, w := range workers {
			create("agent", w)
		}
	}
	s.StartUTC = time.Now()
	if !control {
		create(kind, owner)
	}
	completed := 0
	for {
		call := probeCall{Begin: s.now()}
		mu.Lock()
		request = probeRequest{s, &call}
		mu.Unlock()
		tasks, err := client.ClaimTasks(ctx, batchClaimTestDaemonID, runtimes, 3)
		call.End = s.now()
		s.Calls = append(s.Calls, call)
		if err != nil {
			t.Fatal(err)
		}
		if len(tasks) == 0 || len(s.Calls) > 8 {
			t.Fatalf("unexpected claim batch %d: %d tasks", len(s.Calls), len(tasks))
		}
		wantBatch := 1
		if control && s.Group != "I" {
			wantBatch = 3
		}
		if len(tasks) != wantBatch {
			t.Fatalf("batch %d: got %d tasks, want %d", len(s.Calls), len(tasks), wantBatch)
		}
		var wg sync.WaitGroup
		for _, task := range tasks {
			tr := &probeTask{ID: task.ID, Issue: task.IssueID, Agent: task.AgentID, Runtime: task.RuntimeID, Leader: task.IsLeaderTask, Trigger: task.TriggerCommentID, Batch: len(s.Calls)}
			s.Tasks = append(s.Tasks, tr)
			wg.Go(func() {
				tr.StartRequest = s.now()
				if _, err := client.StartTask(ctx, *task); err != nil {
					t.Error(err)
					return
				}
				tr.Started = s.now()
				idx := slices.Index(workers, task.AgentID)
				input := "seed"
				if task.TriggerCommentID != "" {
					fields := strings.Fields(task.TriggerCommentContent)
					if len(fields) == 0 {
						t.Error("missing trigger content")
						return
					}
					input = fields[0]
				}
				output := input
				if !task.IsLeaderTask {
					if idx < 0 || (!control && idx != completed) {
						t.Errorf("unexpected worker %d at step %d", idx, completed)
						return
					}
					tr.Tool = s.now()
					output = probeDigest(input)
					if err := os.WriteFile(filepath.Join(dirs[task.AgentID], "result"), []byte(output), 0600); err != nil {
						t.Error(err)
						return
					}
					tr.Executed = s.now()
				}
				step := completed
				if !task.IsLeaderTask {
					step++
				}
				if control {
					step = 1
				}
				if step >= len(expected) || output != expected[step] {
					t.Errorf("wrong digest at step %d", step)
					return
				}
				if !control && step < n && (task.IsLeaderTask || direct) {
					output += " " + handoffMention("agent", "worker", workers[step])
				}
				body := map[string]string{"content": output}
				parent := task.TriggerCommentID
				if task.TriggerReplyOverride {
					parent = task.TriggerReplyParentID
				}
				if parent != "" {
					body["parent_id"] = parent
				}
				req := withURLParam(newRequest("POST", "/api/issues/"+task.IssueID+"/comments", body), "id", task.IssueID)
				req.Header.Set("X-Agent-ID", task.AgentID)
				req.Header.Set("X-Task-ID", task.ID)
				rec := httptest.NewRecorder()
				tr.Post = s.now()
				testHandler.CreateComment(rec, req)
				tr.Posted = s.now()
				var comment CommentResponse
				if rec.Code != 201 || json.Unmarshal(rec.Body.Bytes(), &comment) != nil || comment.Content != output {
					t.Errorf("result comment status %d", rec.Code)
					return
				}
				tr.Comment = comment.ID
				if err := client.CompleteTask(ctx, task.ID, output, "", "", "", false, "", ""); err != nil {
					t.Error(err)
					return
				}
				tr.Completed = s.now()
			})
		}
		wg.Wait()
		if t.Failed() {
			return
		}
		for _, task := range tasks {
			if !task.IsLeaderTask {
				completed++
			}
		}
		// Consume the final return to the leader, not just the last worker.
		if completed == n && (kind != "squad" || tasks[0].IsLeaderTask) {
			break
		}
	}
	s.Denials = probeDenials(t) - before
	wantTasks := map[string]int{"A": 1, "B": 3, "C": 7, "D": 7, "E": 5, "F": 5, "G": 3, "H": 3, "I": 3}
	if len(s.Tasks) != wantTasks[s.Group] || (s.Denials > 0) != (s.Group == "I") {
		t.Errorf("group %s: %d tasks and %d capacity denials", s.Group, len(s.Tasks), s.Denials)
	}
	mu.Lock()
	s.ExtraHTTP = httpCount - len(s.Calls) - 2*len(s.Tasks)
	mu.Unlock()
	seen := make(map[string]bool)
	for i, tr := range s.Tasks {
		if !tr.Leader {
			if seen[tr.Agent] {
				t.Errorf("duplicate worker %s", tr.Agent)
			}
			seen[tr.Agent] = true
		}
		if !control && i > 0 && tr.Trigger != s.Tasks[i-1].Comment {
			t.Errorf("broken handoff at task %d", i)
		}
		var created, dispatched time.Time
		dbfx.QueryRow(t, `SELECT created_at,dispatched_at FROM agent_task_queue WHERE id=$1 AND status='completed'`, tr.ID).Scan(&created, &dispatched)
		tr.Created = created.Sub(s.StartUTC).Microseconds()
		tr.Dispatched = dispatched.Sub(s.StartUTC).Microseconds()
		// A claim is active from its commit until completion. The daemon
		// response and completion acknowledgement bound the observed window.
		active := 0
		at := s.Calls[tr.Batch-1].End
		for _, other := range s.Tasks {
			if s.Calls[other.Batch-1].End <= at && at < other.Completed {
				active++
			}
		}
		s.ActivePeak = max(s.ActivePeak, active)
		s.Result = max(s.Result, tr.Posted)
		if !tr.Leader && (s.FirstWorker == 0 || tr.Started < s.FirstWorker) {
			s.FirstWorker = tr.Started
		}
	}
	if len(seen) != n {
		t.Errorf("expected %d distinct workers, got %d", n, len(seen))
	}
	var times []int64
	for _, tr := range s.Tasks {
		if !tr.Leader {
			times = append(times, tr.Tool, tr.Executed)
		}
	}
	slices.Sort(times)
	for i, at := range times {
		active := 0
		for _, tr := range s.Tasks {
			if !tr.Leader && tr.Tool <= at && at < tr.Executed {
				active++
			}
		}
		s.Peak = max(s.Peak, active)
		if active >= 2 {
			s.Overlap += times[i+1] - at
		}
	}
}
