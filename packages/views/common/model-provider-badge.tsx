"use client";

import { ProviderLogo } from "../runtimes/components/provider-logo";

/**
 * Fills the circular model badge owned by the avatar frame. Callers resolve
 * the provider from the agent's model (falling back to its runtime provider).
 */
export function ModelProviderBadge({
  provider,
}: {
  provider: string | null | undefined;
}) {
  if (!provider) return null;
  return <ProviderLogo provider={provider} className="h-full w-full" />;
}
