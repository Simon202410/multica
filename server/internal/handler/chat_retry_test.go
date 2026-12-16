package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/multica-ai/multica/server/internal/util"
)

func TestRetryChatTask_ReenqueuesFailedTurnAndIsIdempotent(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}

	ctx := t.Context()
	agentID := createHandlerTestAgent(t, "ChatRetryAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)

	sendReq := newRequest(http.MethodPost, "/api/chat/sessions/"+sessionID+"/messages", map[string]any{
		"content": "please fix the glow offset",
	})
	sendReq = withURLParam(sendReq, "sessionId", sessionID)
	sendReq = withChatTestWorkspaceCtx(t, sendReq)
	sendW := httptest.NewRecorder()
	testHandler.SendChatMessage(sendW, sendReq)
	if sendW.Code != http.StatusCreated {
		t.Fatalf("SendChatMessage: status=%d body=%s", sendW.Code, sendW.Body.String())
	}
	var sent SendChatMessageResponse
	if err := json.Unmarshal(sendW.Body.Bytes(), &sent); err != nil {
		t.Fatalf("decode send response: %v", err)
	}

	if _, err := testPool.Exec(ctx, `
		UPDATE agent_task_queue
		SET status = 'failed',
		    failure_reason = 'agent_blocked',
		    error = 'loop stopped',
		    session_id = 'ses-intact-1',
		    work_dir = '/tmp/chat-retry-workdir',
		    completed_at = now()
		WHERE id = $1
	`, sent.TaskID); err != nil {
		t.Fatalf("mark source task failed: %v", err)
	}

	retry := func(taskID string) *httptest.ResponseRecorder {
		t.Helper()
		req := newRequest(http.MethodPost, "/api/chat/sessions/"+sessionID+"/retry", map[string]any{
			"task_id": taskID,
		})
		req = withURLParam(req, "sessionId", sessionID)
		req = withChatTestWorkspaceCtx(t, req)
		w := httptest.NewRecorder()
		testHandler.RetryChatTask(w, req)
		return w
	}

	firstW := retry(sent.TaskID)
	if firstW.Code != http.StatusCreated {
		t.Fatalf("RetryChatTask first: status=%d body=%s", firstW.Code, firstW.Body.String())
	}
	var firstResp RetryChatTaskResponse
	if err := json.Unmarshal(firstW.Body.Bytes(), &firstResp); err != nil {
		t.Fatalf("decode first retry response: %v", err)
	}
	if firstResp.TaskID == "" || firstResp.TaskID == sent.TaskID {
		t.Fatalf("retry task_id = %q, want a new task id (source %q)", firstResp.TaskID, sent.TaskID)
	}
	if firstResp.Status != "queued" || firstResp.Queued {
		t.Fatalf("first retry status=%q queued=%v, want queued/false", firstResp.Status, firstResp.Queued)
	}

	child, err := testHandler.Queries.GetAgentTask(ctx, parseUUID(firstResp.TaskID))
	if err != nil {
		t.Fatalf("load retry task: %v", err)
	}
	if util.UUIDToString(child.RerunOfTaskID) != sent.TaskID {
		t.Errorf("rerun_of_task_id = %q, want %q", util.UUIDToString(child.RerunOfTaskID), sent.TaskID)
	}
	if util.UUIDToString(child.ChatInputTaskID) != sent.TaskID {
		t.Errorf("chat_input_task_id = %q, want %q", util.UUIDToString(child.ChatInputTaskID), sent.TaskID)
	}
	if child.ForceFreshSession {
		t.Errorf("force_fresh_session = true, want false for resume-safe agent_blocked failure")
	}
	if child.SessionID.String != "ses-intact-1" {
		t.Errorf("session_id = %q, want ses-intact-1", child.SessionID.String)
	}
	if child.WorkDir.String != "/tmp/chat-retry-workdir" {
		t.Errorf("work_dir = %q, want /tmp/chat-retry-workdir", child.WorkDir.String)
	}

	// Ensure no duplicate user message was inserted.
	var userMsgCount int
	if err := testPool.QueryRow(ctx, `
		SELECT count(*) FROM chat_message WHERE chat_session_id = $1 AND role = 'user'
	`, sessionID).Scan(&userMsgCount); err != nil {
		t.Fatalf("count user messages: %v", err)
	}
	if userMsgCount != 1 {
		t.Errorf("user message count = %d, want 1", userMsgCount)
	}

	// Double-clicking Retry while the first retry is still pending is idempotent.
	secondW := retry(sent.TaskID)
	if secondW.Code != http.StatusCreated {
		t.Fatalf("RetryChatTask replay: status=%d body=%s", secondW.Code, secondW.Body.String())
	}
	var secondResp RetryChatTaskResponse
	if err := json.Unmarshal(secondW.Body.Bytes(), &secondResp); err != nil {
		t.Fatalf("decode replay response: %v", err)
	}
	if secondResp.TaskID != firstResp.TaskID {
		t.Fatalf("replay created a second task %q instead of returning %q", secondResp.TaskID, firstResp.TaskID)
	}
}

func TestRetryChatTask_ForcesFreshSessionOnPoisonedFailureAndRejectsInvalidStates(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}

	ctx := context.Background()
	agentID := createHandlerTestAgent(t, "ChatRetryPoisonAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)
	otherSessionID := createHandlerTestChatSession(t, agentID)

	sendReq := newRequest(http.MethodPost, "/api/chat/sessions/"+sessionID+"/messages", map[string]any{
		"content": "summarize everything",
	})
	sendReq = withURLParam(sendReq, "sessionId", sessionID)
	sendReq = withChatTestWorkspaceCtx(t, sendReq)
	sendW := httptest.NewRecorder()
	testHandler.SendChatMessage(sendW, sendReq)
	if sendW.Code != http.StatusCreated {
		t.Fatalf("SendChatMessage: status=%d body=%s", sendW.Code, sendW.Body.String())
	}
	var sent SendChatMessageResponse
	if err := json.Unmarshal(sendW.Body.Bytes(), &sent); err != nil {
		t.Fatalf("decode send response: %v", err)
	}

	callRetry := func(targetSessionID, taskID string) *httptest.ResponseRecorder {
		t.Helper()
		req := newRequest(http.MethodPost, "/api/chat/sessions/"+targetSessionID+"/retry", map[string]any{
			"task_id": taskID,
		})
		req = withURLParam(req, "sessionId", targetSessionID)
		req = withChatTestWorkspaceCtx(t, req)
		w := httptest.NewRecorder()
		testHandler.RetryChatTask(w, req)
		return w
	}

	// Invalid UUID -> 400
	if w := callRetry(sessionID, "not-a-uuid"); w.Code != http.StatusBadRequest {
		t.Fatalf("invalid task_id status = %d, want 400", w.Code)
	}

	// Queued (non-terminal) task -> 409
	if w := callRetry(sessionID, sent.TaskID); w.Code != http.StatusConflict {
		t.Fatalf("queued task status = %d, want 409", w.Code)
	}

	// Cross-session task -> 404
	if _, err := testPool.Exec(ctx, `
		UPDATE agent_task_queue
		SET status = 'failed',
		    failure_reason = 'agent_error.context_overflow',
		    error = 'context length exceeded',
		    session_id = 'ses-poisoned',
		    work_dir = '/tmp/chat-poison-workdir',
		    completed_at = now()
		WHERE id = $1
	`, sent.TaskID); err != nil {
		t.Fatalf("mark task context_overflow: %v", err)
	}
	if w := callRetry(otherSessionID, sent.TaskID); w.Code != http.StatusNotFound {
		t.Fatalf("cross-session retry status = %d, want 404", w.Code)
	}

	// Poisoned failure -> 201 with force_fresh_session = true and NULL session_id
	w := callRetry(sessionID, sent.TaskID)
	if w.Code != http.StatusCreated {
		t.Fatalf("poisoned retry status = %d body=%s", w.Code, w.Body.String())
	}
	var resp RetryChatTaskResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	child, err := testHandler.Queries.GetAgentTask(ctx, parseUUID(resp.TaskID))
	if err != nil {
		t.Fatalf("load child task: %v", err)
	}
	if !child.ForceFreshSession {
		t.Error("force_fresh_session = false, want true for context_overflow")
	}
	if child.SessionID.Valid {
		t.Errorf("session_id = %q, want NULL when force_fresh_session is true", child.SessionID.String)
	}
	if child.WorkDir.String != "/tmp/chat-poison-workdir" {
		t.Errorf("work_dir = %q, want /tmp/chat-poison-workdir", child.WorkDir.String)
	}
}
