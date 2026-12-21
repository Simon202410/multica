// @vitest-environment node
import { describe, expect, it } from "vitest";
import { latestChatPromptSuggestion } from "./chat-prompt-suggestion";

describe("latestChatPromptSuggestion", () => {
  it("uses the primary action on the latest assistant reply", () => {
    expect(latestChatPromptSuggestion([
      { role: "assistant", quick_actions: [{ prompt: "older" }] },
      {
        role: "assistant",
        quick_actions: [
          { prompt: "secondary" },
          { prompt: "primary", primary: true },
        ],
      },
    ])).toBe("primary");
  });

  it("hides a suggestion after the assistant reply is no longer latest", () => {
    expect(latestChatPromptSuggestion([
      { role: "assistant", quick_actions: [{ prompt: "continue" }] },
      { role: "user" },
    ])).toBeNull();
  });
});
