import { describe, expect, it } from "vitest";
import { resolveModelLogoProvider } from "./model-provider";

describe("resolveModelLogoProvider", () => {
  it("maps model families to the matching provider mark", () => {
    expect(resolveModelLogoProvider("claude-sonnet-4-6", "claude")).toBe("claude");
    expect(resolveModelLogoProvider("gpt-5.5", "codex")).toBe("codex");
    expect(resolveModelLogoProvider("o3-mini", "codex")).toBe("codex");
    expect(resolveModelLogoProvider("deepseek-v4-pro", "dsh")).toBe("dsh");
    expect(resolveModelLogoProvider("gemini-3.1-pro", "antigravity")).toBe("gemini");
    expect(resolveModelLogoProvider("grok-4.6", "grok")).toBe("grok");
    expect(resolveModelLogoProvider("kimi-k2.6", "kimi")).toBe("kimi");
    expect(resolveModelLogoProvider("qwen3-coder", "qwen")).toBe("qwen");
    expect(resolveModelLogoProvider("MiniMax-M3", "mcode")).toBe("mcode");
    expect(resolveModelLogoProvider("composer-2.5", "cursor")).toBe("cursor");
  });

  it("prefers the vendor-prefixed model over the runtime provider", () => {
    expect(resolveModelLogoProvider("anthropic/claude-opus-4-6", "opencode")).toBe("claude");
    expect(resolveModelLogoProvider("openai/gpt-5.5", "opencode")).toBe("codex");
    expect(resolveModelLogoProvider("deepseek/deepseek-v4", "cursor")).toBe("dsh");
    expect(resolveModelLogoProvider("google/gemini-3.1-pro", "opencode")).toBe("gemini");
  });

  it("keeps a runtime-scoped generic model id on that runtime's mark", () => {
    expect(resolveModelLogoProvider("cursor/auto", undefined)).toBe("cursor");
    expect(resolveModelLogoProvider("deepseek:v4-pro", undefined)).toBe("dsh");
  });

  it("falls back to the runtime provider when the model is empty or unknown", () => {
    expect(resolveModelLogoProvider("", "amp")).toBe("amp");
    expect(resolveModelLogoProvider("smart", "amp")).toBe("amp");
    expect(resolveModelLogoProvider(undefined, "opencode")).toBe("opencode");
    expect(resolveModelLogoProvider("", "claude")).toBe("claude");
    expect(resolveModelLogoProvider(null, null)).toBeNull();
    expect(resolveModelLogoProvider("custom-model")).toBeNull();
  });
});
