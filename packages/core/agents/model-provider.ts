/**
 * Which provider logo should represent an agent's model.
 *
 * The agent stores a runtime-native model id (possibly `vendor/model` or
 * plain `claude-…`) and inherits the model provider from its runtime when no
 * explicit model is configured. Badges want a stable logo key regardless of
 * which runtime executes the model, so vendor prefixes win over runtime
 * providers and the runtime provider is the fallback.
 */
const PROVIDER_LOGO_ALIASES: Readonly<Record<string, string>> = {
  anthropic: "claude",
  claude: "claude",
  openai: "codex",
  codex: "codex",
  chatgpt: "codex",
  deepseek: "dsh",
  dsh: "dsh",
  moonshot: "kimi",
  moonshotai: "kimi",
  kimi: "kimi",
  xai: "grok",
  grok: "grok",
  google: "gemini",
  gemini: "gemini",
  alibaba: "qwen",
  dashscope: "qwen",
  qwen: "qwen",
  minimax: "mcode",
  mcode: "mcode",
  cursor: "cursor",
  copilot: "copilot",
  amp: "amp",
};

function matchesFamily(id: string, families: string): boolean {
  const match = id.match(new RegExp(`^(?:${families})`));
  if (!match) return false;
  const next = id.charAt(match[0].length);
  return next === "" || /[-_.\s/:0-9]/.test(next);
}

function providerForModelFamily(id: string): string | null {
  if (!id) return null;
  if (
    matchesFamily(
      id,
      "claude|anthropic|sonnet|opus|haiku|fable",
    )
  ) {
    return "claude";
  }
  if (matchesFamily(id, "gpt|chatgpt|codex|openai|o[134]")) {
    return "codex";
  }
  if (matchesFamily(id, "deepseek")) return "dsh";
  if (matchesFamily(id, "gemini|gemma|palm")) return "gemini";
  if (matchesFamily(id, "grok")) return "grok";
  if (matchesFamily(id, "kimi")) return "kimi";
  if (matchesFamily(id, "qwen|qwq")) return "qwen";
  if (matchesFamily(id, "minimax")) return "mcode";
  if (matchesFamily(id, "composer")) return "cursor";
  return null;
}

export function resolveModelLogoProvider(
  model?: string | null,
  runtimeProvider?: string | null,
): string | null {
  const normalizedModel = model?.trim().toLowerCase() ?? "";
  if (normalizedModel) {
    const segments = normalizedModel.split(/[/:]+/).filter(Boolean);
    const modelId = segments[segments.length - 1] ?? "";
    const family = providerForModelFamily(modelId);
    if (family) return family;

    // A provider-qualified id such as `cursor/auto` can rely on the vendor
    // segment even when the model name itself carries no family hint.
    for (const segment of segments.slice(0, -1)) {
      const alias = PROVIDER_LOGO_ALIASES[segment];
      if (alias) return alias;
    }
  }

  const normalizedRuntime = runtimeProvider?.trim().toLowerCase() ?? "";
  if (!normalizedRuntime) return null;
  return PROVIDER_LOGO_ALIASES[normalizedRuntime] ?? normalizedRuntime;
}
