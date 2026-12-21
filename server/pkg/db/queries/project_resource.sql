-- name: ListProjectResources :many
SELECT * FROM project_resource
WHERE project_id = $1
ORDER BY position ASC, created_at ASC;

-- name: ListProjectResourcesInWorkspace :many
-- Workspace-scoped read for the daemon claim path. project_resource carries its
-- own workspace_id, so a corrupt project reference cannot pull another tenant's
-- repository URLs or local paths into a claim response.
SELECT * FROM project_resource
WHERE project_id = $1 AND workspace_id = $2
ORDER BY position ASC, created_at ASC;

-- name: GetProjectResourceInWorkspace :one
SELECT * FROM project_resource
WHERE id = $1 AND workspace_id = $2;

-- name: GetProjectResourceInWorkspaceForUpdate :one
-- Same row as GetProjectResourceInWorkspace, but takes a row lock held until
-- the caller's transaction ends, serializing the read-decide-write flow in
-- UpdateProjectResource against competing partial updates (#9238).
SELECT * FROM project_resource
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: CreateProjectResource :one
-- Takes the workspace write fence (see LockWorkspaceForDelete). project_id
-- has no foreign key to lean on either (MUL-11572): the statement also takes
-- the FOR KEY SHARE lock on the project that the key used to take, after the
-- workspace's, and writes no row (pgx.ErrNoRows) once the project is gone.
INSERT INTO project_resource (
    project_id, workspace_id, resource_type, resource_ref, label, position, created_by
)
SELECT $1, $2, $3, $4, $5, $6, $7
WHERE EXISTS (SELECT 1 FROM workspace WHERE workspace.id = $2 FOR KEY SHARE)
  AND EXISTS (
    SELECT 1 FROM project WHERE project.id = $1 AND project.workspace_id = $2 FOR KEY SHARE
  )
RETURNING *;

-- name: UpdateProjectResource :one
UPDATE project_resource
SET resource_ref = $2,
    label        = $3,
    position     = $4
WHERE id = $1
RETURNING *;

-- name: DeleteProjectResource :exec
DELETE FROM project_resource WHERE id = $1;

-- name: CountProjectResources :one
SELECT count(*) FROM project_resource WHERE project_id = $1;

-- name: GetProjectResourceCounts :many
SELECT project_id, count(*)::bigint AS resource_count
FROM project_resource
WHERE project_id = ANY(sqlc.arg('project_ids')::uuid[])
GROUP BY project_id;

-- name: ListProjectResourceBranchIssues :many
SELECT DISTINCT task.branch_name, i.id, i.number, i.title, i.status, i.stage, i.assignee_type, i.assignee_id
FROM project_resource AS resource
JOIN issue AS i ON i.project_id = resource.project_id AND i.workspace_id = resource.workspace_id
JOIN agent_task_queue AS task ON task.issue_id = i.id
JOIN agent_runtime AS runtime ON runtime.id = task.runtime_id
WHERE resource.id = sqlc.arg(resource_id)
  AND resource.project_id = sqlc.arg(project_id)
  AND resource.workspace_id = sqlc.arg(workspace_id)
  AND resource.resource_type = 'local_directory'
  AND runtime.daemon_id = resource.resource_ref->>'daemon_id'
  AND COALESCE(task.durable_work_dir, task.work_dir) = resource.resource_ref->>'local_path'
  AND task.branch_name IS NOT NULL
ORDER BY task.branch_name, i.number;
