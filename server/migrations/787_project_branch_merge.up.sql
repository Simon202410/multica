-- Queued requests to merge one delivered branch into the branch the member is
-- working on (MUL: one-click merge at the delivery point).
--
-- The server cannot run git: the repository lives on the member's machine, so a
-- merge is a request the runtime carries out and reports back on. This table is
-- that queue plus its result.
--
-- One row per (resource, branch) rather than an append-only log: a member
-- retrying after a failure is the same intent, and the row is what the UI
-- renders. A second click while a merge is queued or running must not queue a
-- second merge — the upsert refuses anything that is not currently `failed`,
-- and the claim only ever hands out `pending` rows.
--
-- status: pending (queued) -> claimed (a runtime is merging) -> merged | failed.
-- reason is the machine-readable outcome the UI translates; message carries the
-- git output a human needs when the reason is not enough.
--
-- No foreign keys (repository database rules): project and resource deletion
-- remove these rows in application code.
CREATE TABLE IF NOT EXISTS project_branch_merge (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id        UUID NOT NULL,
    project_id          UUID NOT NULL,
    project_resource_id UUID NOT NULL,
    branch              TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'claimed', 'merged', 'failed')),
    reason              TEXT,
    message             TEXT,
    result_commit       TEXT,
    requested_by        UUID,
    requested_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_at          TIMESTAMPTZ,
    finished_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_resource_id, branch)
);
