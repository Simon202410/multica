-- Pending-branch visibility: which branches a project's runs delivered, and
-- where each one stands. See migrations/786_project_branch_status.up.sql for
-- why the existence of a branch and its merged-ness live in different places.

-- name: ListProjectDeliveredBranches :many
-- Every branch the project's runs handed back, newest delivery first. Both task
-- kinds count: an issue task reaches the project through its issue, a chat task
-- through its session (chat sessions may carry a project too).
--
-- Whitespace is trimmed and blanks are dropped: a daemon that reports an empty
-- branch name is not a delivery, and two spellings of the same ref would split
-- into two rows that never converge.
SELECT
    btrim(t.branch_name)::text AS branch,
    MIN(t.created_at)::timestamptz AS first_delivered_at,
    MAX(t.created_at)::timestamptz AS last_delivered_at,
    COUNT(*)::bigint AS run_count,
    (ARRAY_AGG(t.id ORDER BY t.created_at DESC))[1]::uuid AS latest_task_id
FROM agent_task_queue t
LEFT JOIN issue i ON i.id = t.issue_id
LEFT JOIN chat_session cs ON cs.id = t.chat_session_id
WHERE t.branch_name IS NOT NULL
  AND btrim(t.branch_name) <> ''
  AND (i.project_id = sqlc.arg('project_id')::uuid OR cs.project_id = sqlc.arg('project_id')::uuid)
GROUP BY btrim(t.branch_name)
ORDER BY MAX(t.created_at) DESC
LIMIT sqlc.arg('row_limit')::int;

-- name: ListProjectBranchStatuses :many
-- Observations recorded for this project, one per (resource, branch).
SELECT
    s.project_resource_id,
    s.branch,
    s.state,
    s.merged_into,
    s.checked_at
FROM project_branch_status s
WHERE s.project_id = sqlc.arg('project_id')::uuid;

-- name: GetProjectLocalDirectoryResourceForDaemon :one
-- The single local_directory resource a project has on one machine. The server
-- enforces one per (project, daemon), so this is the row that owns any branch
-- observed on that machine.
SELECT
    id,
    workspace_id,
    resource_ref,
    COALESCE(label, '')::text AS label
FROM project_resource
WHERE project_id = sqlc.arg('project_id')::uuid
  AND resource_type = 'local_directory'
  AND resource_ref->>'daemon_id' = sqlc.arg('daemon_id')::text
LIMIT 1;

-- name: ListPendingBranchChecks :many
-- The work list for one machine: branches delivered in this project's directory
-- that no runtime has looked at recently, or ever.
--
-- Scoped by daemon_id through the resource ref, so a machine is only ever asked
-- about directories it actually serves — the server never names a path that the
-- daemon has not been pinned to by a member.
SELECT
    d.project_id,
    pr.id AS project_resource_id,
    pr.workspace_id,
    (pr.resource_ref ->> 'local_path')::text AS repo_path,
    d.branch
FROM (
    -- Same two paths as ListProjectDeliveredBranches: a branch delivered by a
    -- chat turn must be checkable too, or it would sit at "pending" forever.
    SELECT DISTINCT
        COALESCE(i.project_id, cs.project_id)::uuid AS project_id,
        btrim(t.branch_name)::text AS branch
    FROM agent_task_queue t
    LEFT JOIN issue i ON i.id = t.issue_id
    LEFT JOIN chat_session cs ON cs.id = t.chat_session_id
    WHERE t.branch_name IS NOT NULL
      AND btrim(t.branch_name) <> ''
      AND COALESCE(i.project_id, cs.project_id) IS NOT NULL
) d
JOIN project_resource pr
  ON pr.project_id = d.project_id
 AND pr.resource_type = 'local_directory'
 AND pr.resource_ref->>'daemon_id' = sqlc.arg('daemon_id')::text
LEFT JOIN project_branch_status s
  ON s.project_resource_id = pr.id
 AND s.branch = d.branch
WHERE s.id IS NULL
   OR s.checked_at < sqlc.arg('checked_before')::timestamptz
ORDER BY d.project_id, d.branch
LIMIT sqlc.arg('row_limit')::int;

-- name: UpsertProjectBranchStatus :exec
-- Records what a runtime observed. checked_at is always "now": the caller has
-- just looked, and a stale write must not read as fresh.
INSERT INTO project_branch_status (
    workspace_id, project_id, project_resource_id, branch, state, merged_into, checked_at
) VALUES (
    sqlc.arg('workspace_id')::uuid,
    sqlc.arg('project_id')::uuid,
    sqlc.arg('project_resource_id')::uuid,
    sqlc.arg('branch')::text,
    sqlc.arg('state')::text,
    sqlc.narg('merged_into')::text,
    now()
)
ON CONFLICT (project_resource_id, branch) DO UPDATE
SET state      = EXCLUDED.state,
    merged_into = EXCLUDED.merged_into,
    checked_at = EXCLUDED.checked_at;

-- name: DeleteProjectBranchStatusesForResource :execrows
-- Removing or repointing a local_directory resource drops its observations: the
-- next resource on that path records its own.
DELETE FROM project_branch_status WHERE project_resource_id = sqlc.arg('project_resource_id')::uuid;

-- name: DeleteProjectBranchStatusesForProject :execrows
-- Project deletion has no cascading foreign key on this table by design, so the
-- rows are removed explicitly by the delete path.
DELETE FROM project_branch_status WHERE project_id = sqlc.arg('project_id')::uuid;

-- --- One-click merge ---------------------------------------------------------
-- A merge runs on the member's machine (only it can touch the repository), so
-- the server queues the request, hints the daemon, and stores what came back.

-- name: UpsertProjectBranchMerge :one
-- Queues a merge, or re-queues one that failed. Anything still queued, running
-- or already merged returns no row: the caller reads the existing row instead
-- of starting a second merge of the same branch.
INSERT INTO project_branch_merge (
    workspace_id, project_id, project_resource_id, branch, status, requested_by, requested_at
) VALUES (
    sqlc.arg('workspace_id')::uuid,
    sqlc.arg('project_id')::uuid,
    sqlc.arg('project_resource_id')::uuid,
    sqlc.arg('branch')::text,
    'pending',
    sqlc.narg('requested_by')::uuid,
    now()
)
ON CONFLICT (project_resource_id, branch) DO UPDATE
SET status = 'pending',
    reason = NULL,
    message = NULL,
    result_commit = NULL,
    requested_by = EXCLUDED.requested_by,
    requested_at = now(),
    claimed_at = NULL,
    finished_at = NULL
WHERE project_branch_merge.status = 'failed'
RETURNING *;

-- name: GetProjectBranchMerge :one
-- The current merge state of one branch, including a request that is still
-- queued or running.
SELECT * FROM project_branch_merge
WHERE project_resource_id = sqlc.arg('project_resource_id')::uuid
  AND branch = sqlc.arg('branch')::text;

-- name: ListProjectBranchMerges :many
-- Every merge request in the project, for the branch list's merge state.
SELECT * FROM project_branch_merge WHERE project_id = sqlc.arg('project_id')::uuid;

-- name: ClaimProjectBranchMerges :many
-- The work list for one machine. A row stuck in `claimed` past the timeout is
-- handed out again: the request that was doing the work most likely died (the
-- daemon restarted mid-merge), and the merge itself re-checks the repository
-- before touching anything, so a second attempt is safe.
WITH claimed AS (
    UPDATE project_branch_merge m
    SET status = 'claimed', claimed_at = now()
    WHERE m.id IN (
        SELECT c.id
        FROM project_branch_merge c
        JOIN project_resource pr ON pr.id = c.project_resource_id
        WHERE pr.resource_ref->>'daemon_id' = sqlc.arg('daemon_id')::text
          AND (
              c.status = 'pending'
              OR (c.status = 'claimed' AND c.claimed_at < sqlc.arg('stale_before')::timestamptz)
          )
        ORDER BY c.requested_at
        LIMIT sqlc.arg('row_limit')::int
        FOR UPDATE OF c SKIP LOCKED
    )
    RETURNING m.*
)
SELECT
    c.id,
    c.project_id,
    c.project_resource_id,
    c.workspace_id,
    c.branch,
    (pr.resource_ref ->> 'local_path')::text AS repo_path
FROM claimed c
JOIN project_resource pr ON pr.id = c.project_resource_id;

-- name: FinishProjectBranchMerge :execrows
-- Records the outcome, but only for the request that was claimed. A stale
-- report after the row was re-queued must not overwrite the newer attempt.
UPDATE project_branch_merge
SET status = sqlc.arg('status')::text,
    reason = sqlc.narg('reason')::text,
    message = sqlc.narg('message')::text,
    result_commit = sqlc.narg('result_commit')::text,
    finished_at = now()
WHERE id = sqlc.arg('id')::uuid AND status = 'claimed';

-- name: ProjectDeliversBranch :one
-- Whether this project's runs actually delivered the branch. A merge writes to
-- the member's working copy, so it must never run on a name someone typed.
SELECT EXISTS (
    SELECT 1
    FROM agent_task_queue t
    LEFT JOIN issue i ON i.id = t.issue_id
    LEFT JOIN chat_session cs ON cs.id = t.chat_session_id
    WHERE btrim(t.branch_name) = sqlc.arg('branch')::text
      AND (i.project_id = sqlc.arg('project_id')::uuid OR cs.project_id = sqlc.arg('project_id')::uuid)
) AS delivered;

-- name: DeleteProjectBranchMergesForResource :execrows
DELETE FROM project_branch_merge WHERE project_resource_id = sqlc.arg('project_resource_id')::uuid;

-- name: DeleteProjectBranchMergesForProject :execrows
DELETE FROM project_branch_merge WHERE project_id = sqlc.arg('project_id')::uuid;
