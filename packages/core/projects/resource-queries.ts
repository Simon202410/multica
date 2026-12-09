import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { projectKeys } from "./queries";
import type {
  CreateProjectResourceRequest,
  ListProjectBranchesResponse,
  ListProjectResourcesResponse,
  UpdateProjectResourceRequest,
} from "../types";

export const projectResourceKeys = {
  list: (wsId: string, projectId: string) =>
    [...projectKeys.detail(wsId, projectId), "resources"] as const,
  branches: (wsId: string, projectId: string) =>
    [...projectKeys.detail(wsId, projectId), "branches"] as const,
};

/**
 * Branches the project's runs delivered, with the merged-ness each computer
 * reported. Only the computer holding a folder can answer that, so a branch can
 * stay `pending` here until a daemon has looked; the surface that renders it
 * must not imply it is definitely unmerged.
 */
export function projectBranchesOptions(wsId: string, projectId: string) {
  return queryOptions({
    queryKey: projectResourceKeys.branches(wsId, projectId),
    queryFn: () => api.listProjectBranches(projectId),
    select: (data) => data.branches,
    // The answer only changes when a daemon reports, minutes apart; refetching
    // on every window focus would add nothing the user could act on.
    staleTime: 60_000,
  });
}

export function projectResourcesOptions(wsId: string, projectId: string) {
  return queryOptions({
    queryKey: projectResourceKeys.list(wsId, projectId),
    queryFn: () => api.listProjectResources(projectId),
    select: (data) => data.resources,
  });
}

export function useCreateProjectResource(wsId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateProjectResourceRequest) =>
      api.createProjectResource(projectId, data),
    onSuccess: (created) => {
      qc.setQueryData<ListProjectResourcesResponse>(
        projectResourceKeys.list(wsId, projectId),
        (old) =>
          old && !old.resources.some((r) => r.id === created.id)
            ? {
                ...old,
                resources: [...old.resources, created],
                total: old.total + 1,
              }
            : old,
      );
    },
    onSettled: () => {
      qc.invalidateQueries({
        queryKey: projectResourceKeys.list(wsId, projectId),
      });
    },
  });
}

export function useUpdateProjectResource(wsId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      resourceId,
      data,
    }: {
      resourceId: string;
      data: UpdateProjectResourceRequest;
    }) => api.updateProjectResource(projectId, resourceId, data),
    onSuccess: (updated) => {
      qc.setQueryData<ListProjectResourcesResponse>(
        projectResourceKeys.list(wsId, projectId),
        (old) =>
          old
            ? {
                ...old,
                resources: old.resources.map((r) =>
                  r.id === updated.id ? updated : r,
                ),
              }
            : old,
      );
    },
    onSettled: () => {
      qc.invalidateQueries({
        queryKey: projectResourceKeys.list(wsId, projectId),
      });
    },
  });
}

export function useDeleteProjectResource(wsId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (resourceId: string) =>
      api.deleteProjectResource(projectId, resourceId),
    onSuccess: async (_data, resourceId) => {
      // Reads started during DELETE may still contain the removed resource.
      await qc.cancelQueries({
        queryKey: projectResourceKeys.list(wsId, projectId),
      });
      qc.setQueryData<ListProjectResourcesResponse>(
        projectResourceKeys.list(wsId, projectId),
        (old) =>
          old && old.resources.some((r) => r.id === resourceId)
            ? {
                ...old,
                resources: old.resources.filter((r) => r.id !== resourceId),
                total: old.total - 1,
              }
            : old,
      );
    },
    onSettled: () => {
      qc.invalidateQueries({
        queryKey: projectResourceKeys.list(wsId, projectId),
      });
      // The server drops that folder's branch observations along with it.
      qc.invalidateQueries({
        queryKey: projectResourceKeys.branches(wsId, projectId),
      });
    },
  });
}

/**
 * Queues a merge of one delivered branch. The request only says what should
 * happen — the machine holding the folder carries it out and reports back — so
 * the immediate answer is "queued", and the branch's merge state arrives on the
 * next refetch.
 */
export function useMergeProjectBranch(wsId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ resourceId, branch }: { resourceId: string; branch: string }) =>
      api.mergeProjectBranch(projectId, { resource_id: resourceId, branch }),
    onSuccess: (merge, { resourceId, branch }) => {
      qc.setQueryData<ListProjectBranchesResponse>(
        projectResourceKeys.branches(wsId, projectId),
        (old) =>
          old
            ? {
                ...old,
                branches: old.branches.map((b) =>
                  b.resource_id === resourceId && b.branch === branch
                    ? { ...b, merge }
                    : b,
                ),
              }
            : old,
      );
    },
    onSettled: () => {
      qc.invalidateQueries({
        queryKey: projectResourceKeys.branches(wsId, projectId),
      });
    },
  });
}
