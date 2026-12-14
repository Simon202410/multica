"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { FolderKanban, GitMerge } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { projectListOptions } from "@multica/core/projects/queries";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import type { Project } from "@multica/core/types";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import { PanelBody, PanelHeader } from "../layout/panel-nav";
import { PrivateProjectLock, TreeRow } from "../layout/panels/sidebar-tree";
import { ProjectIcon } from "../projects/components/project-icon";
import { mergeProjectChoices, resolveMergeProjectId } from "./merge-selection";

const EMPTY_PROJECTS: Project[] = [];

/**
 * The 合版 space's panel: one row per project, in list order. The row is the
 * detailed view's project switch, so it stays a link — a tab keeps its own
 * selection in the query string, and the lit row is the project the page
 * actually shows (the first one when the URL names none).
 */
export function MergeProjectsPanel() {
  const { t } = useT("layout");
  const { t: tProjects } = useT("projects");
  const p = useWorkspacePaths();
  const { searchParams } = useNavigation();
  const wsId = useCurrentWorkspace()?.id;
  const projects = useQuery({
    ...projectListOptions(wsId ?? ""),
    enabled: !!wsId,
  });
  const choices = useMemo(
    () => mergeProjectChoices(projects.data ?? EMPTY_PROJECTS),
    [projects.data],
  );
  const selectedId = resolveMergeProjectId(choices, searchParams.get("project"));

  return (
    <>
      <PanelHeader title={t(($) => $.nav.merge)} />
      <PanelBody>
        {projects.isPending ? (
          <div className="flex items-center justify-center px-3 py-4">
            <Spinner />
          </div>
        ) : projects.isError ? (
          <div className="flex flex-col items-start gap-2 px-3 py-2">
            <p className="text-caption text-muted-foreground">{tProjects(($) => $.merge.load_error)}</p>
            <Button size="xs" variant="ghost" onClick={() => void projects.refetch()}>
              {tProjects(($) => $.access.retry)}
            </Button>
          </div>
        ) : choices.length === 0 ? (
          <div className="flex flex-col gap-1 px-3 py-2">
            <p className="flex items-center gap-2 text-body text-muted-foreground">
              <GitMerge className="size-4 shrink-0" aria-hidden="true" />
              {tProjects(($) => $.merge.empty)}
            </p>
            <p className="text-caption text-muted-foreground/80">{tProjects(($) => $.merge.empty_hint)}</p>
          </div>
        ) : (
          <ul data-sidebar-list="merge">
            {choices.map((project) => (
              <li key={project.id}>
                <TreeRow
                  href={p.mergeProject(project.id)}
                  label={project.title}
                  icon={
                    project.icon ? (
                      <ProjectIcon project={project} size="md" />
                    ) : (
                      <FolderKanban className="size-4 shrink-0" />
                    )
                  }
                  active={project.id === selectedId}
                  labelSuffix={project.visibility === "private" && <PrivateProjectLock />}
                />
              </li>
            ))}
          </ul>
        )}
      </PanelBody>
    </>
  );
}
