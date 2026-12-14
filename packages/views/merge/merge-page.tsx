"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitMerge } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { projectListOptions } from "@multica/core/projects/queries";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { Project } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { ProjectBranches } from "../common/project-branches";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import { PAGE_GUTTER, PageHeader } from "../layout/page-header";
import { ProjectIcon } from "../projects/components/project-icon";
import { mergeProjectChoices, resolveMergeProjectId } from "./merge-selection";

const EMPTY_PROJECTS: Project[] = [];

/**
 * 合版: the branches & merges view of one project, picked from the space
 * panel. It is the project detail's Branches & merges tab without the rest of
 * the project — the merging itself is that same `ProjectBranches` component,
 * so branch states, conflicts, push targets and errors behave identically
 * wherever the user opens them.
 *
 * The selection lives in `?project=`. A missing, archived or foreign id falls
 * back to the first project, which is what makes a fresh tab, a reload and a
 * shared link all land on a project that exists.
 */
export function MergePage() {
  const { t } = useT("layout");
  const wsId = useCurrentWorkspace()?.id;
  const { searchParams } = useNavigation();
  const projects = useQuery({
    ...projectListOptions(wsId ?? ""),
    enabled: !!wsId,
  });
  const choices = useMemo(
    () => mergeProjectChoices(projects.data ?? EMPTY_PROJECTS),
    [projects.data],
  );
  const projectId = resolveMergeProjectId(choices, searchParams.get("project"));
  const project = choices.find((choice) => choice.id === projectId) ?? null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader>
        <div className="flex min-w-0 items-center gap-2">
          {project ? (
            <ProjectIcon project={project} size="sm" />
          ) : (
            <GitMerge className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <h1 className="min-w-0 truncate text-title-sm font-semibold">
            {project ? project.title : t(($) => $.nav.merge)}
          </h1>
        </div>
      </PageHeader>
      <MergeBody
        loading={projects.isPending}
        error={projects.isError}
        onRetry={() => void projects.refetch()}
        projectId={projectId}
      />
    </div>
  );
}

function MergeBody({
  loading,
  error,
  onRetry,
  projectId,
}: {
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  projectId: string | null;
}) {
  const { t } = useT("layout");
  const { t: tProjects } = useT("projects");

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (error) {
    return (
      <div className={cn("flex flex-1 flex-col items-center justify-center gap-3 text-center", PAGE_GUTTER)}>
        <p className="text-body font-medium">{tProjects(($) => $.merge.load_error)}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          {tProjects(($) => $.access.retry)}
        </Button>
      </div>
    );
  }
  if (!projectId) {
    return (
      <div className={cn("flex flex-1 flex-col items-center justify-center gap-2", PAGE_GUTTER)}>
        <GitMerge className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-title-sm font-medium">{t(($) => $.nav.merge)}</p>
        <p className="text-body text-muted-foreground">{tProjects(($) => $.merge.empty)}</p>
        <p className="max-w-sm text-center text-caption text-muted-foreground">
          {tProjects(($) => $.merge.empty_hint)}
        </p>
      </div>
    );
  }
  // Keyed: the branch list's own state (per-row target picks, bulk target)
  // belongs to one project, so switching projects must not carry it over.
  return <ProjectBranches key={projectId} projectId={projectId} />;
}
