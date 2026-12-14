import { isProjectArchived } from "@multica/core/projects";
import type { Project } from "@multica/core/types";

/**
 * The projects 合版 offers. Archived projects are hidden: their branches are
 * history, and offering them as merge targets would put a dead project next to
 * the live ones. Order is the list's own, so the first row stays the same
 * across loads while the user has not chosen anything.
 */
export function mergeProjectChoices(projects: readonly Project[]): Project[] {
  return projects.filter((project) => !isProjectArchived(project));
}

/**
 * The project the 合版 view acts on.
 *
 * A project named by the URL wins only while it is still in the list: after a
 * project is archived, deleted or opened by a link from another workspace, the
 * view falls back to the first one rather than to an empty pane or to the
 * previous project's branches. `null` means there is nothing to merge.
 */
export function resolveMergeProjectId(
  projects: readonly Project[],
  requestedId: string | null | undefined,
): string | null {
  if (requestedId && projects.some((project) => project.id === requestedId)) return requestedId;
  return projects[0]?.id ?? null;
}
