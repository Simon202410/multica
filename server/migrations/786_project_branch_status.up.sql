-- Whether each delivered task branch has landed in the branch it was meant to
-- join (MUL: pending-branch visibility).
--
-- Worktree-mode runs hand their result back as a branch in the user's own
-- repository and nothing has ever tracked whether that branch got merged, so a
-- forgotten merge is invisible: agent_task_queue.branch_name points at the
-- work, but no surface answers "is this still outstanding?".
--
-- Two facts live in two places on purpose:
--   * which branches exist     -> agent_task_queue.branch_name (unchanged, the
--                                 source of truth written at task finalize)
--   * where each one stands    -> this table, written only by a runtime that
--                                 could look. Merged-ness changes over time and
--                                 only the machine holding the repository can
--                                 observe it, so the answer is always an
--                                 observation with a timestamp, never a fact
--                                 the server derives.
--
-- Absence of a row means "not observed yet" and reads as pending; 'pending' is
-- still stored once a runtime confirms the branch is not merged, so the check
-- cadence is driven by checked_at instead of re-checking on every poll.
--
-- Keyed by (project_resource, branch): a project may be attached to one
-- directory on each of several machines, and the same branch name means
-- different things on each. A runtime that does not have the branch reports
-- 'missing' for ITS row only, which is the honest answer for that machine.
--
-- No foreign keys: rows are cleaned up in application code (project deletion
-- and resource removal), per the repository database rules.
CREATE TABLE IF NOT EXISTS project_branch_status (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id        UUID NOT NULL,
    project_id          UUID NOT NULL,
    project_resource_id UUID NOT NULL,
    branch              TEXT NOT NULL,
    state               TEXT NOT NULL
        CHECK (state IN ('pending', 'merged', 'missing', 'unknown')),
    merged_into         TEXT,
    checked_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_resource_id, branch)
);
