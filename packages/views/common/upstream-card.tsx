"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { inspectUpstream, pullUpstream, type Upstream } from "../platform/local-branches";
import { BranchMergeFailure } from "./local-branch-row";

export function UpstreamCard({ path, projectId }: { path: string; projectId: string }) {
  const { t } = useT("projects");
  const client = useQueryClient();
  const branchKey = ["local-branches", path];
  const key = ["local-upstream", path];
  const check = useQuery({ queryKey: key, refetchOnMount: "always", refetchOnWindowFocus: false, retry: false,
    queryFn: async () => {
      const upstream = await inspectUpstream(path);
      if (upstream) await client.invalidateQueries({ queryKey: branchKey });
      return upstream;
    },
  });
  const pull = useMutation({
    mutationFn: (review: Upstream) => pullUpstream(path, review),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const review = check.data;
  const result = pull.data;
  const attempted = pull.variables;
  const sameTarget = attempted && review && attempted.branch === review.branch && attempted.upstream === review.upstream;
  const failedPull = sameTarget && result && !result.ok && (result.reason === "stale_review" ||
    (review.commit === attempted.commit && review.localCommit === attempted.localCommit)) ? result : null;
  const error = review?.conflicts?.length ? {
    reason: "working_tree_conflict", paths: review.conflicts, message: review.conflicts.join("\n"),
  } : failedPull;
  const failure = review && error ? { ...error, ok: false as const, source: review.upstream, sourceCommit: review.commit,
    target: review.branch, targetCommit: review.localCommit } : null;
  if (check.isError && !failure) return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-caption">
    {t(($) => $.resources.upstream_check_failed)}<Button size="xs" variant="secondary" onClick={() => void check.refetch()}>{t(($) => $.access.retry)}</Button>
  </div>;
  if (!review || (!review.behind && !failure && !pull.isError)) return null;
  return <section className="space-y-2 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h4 className="text-body font-semibold">{review.behind ? t(($) => $.resources.upstream_updates) : t(($) => $.resources.upstream_conflict)}</h4>
        <p className="break-all text-caption text-muted-foreground">{review.upstream} → {review.branch}{review.behind > 0 && " · +" + review.behind}</p>
      </div>
      {review.behind > 0 && <Button size="sm" variant="secondary" disabled={pull.isPending || check.isFetching || !!review.conflicts?.length} onClick={() => pull.mutate(review)}>
        {pull.isPending && <Spinner className="size-3.5" />}{t(($) => $.resources.upstream_pull)}
      </Button>}
    </div>
    {failure && <BranchMergeFailure result={failure} projectId={projectId} />}
    {pull.isError && <p role="alert" className="text-caption text-destructive">{t(($) => $.resources.branches_merge_failed_unknown)}</p>}
  </section>;
}
