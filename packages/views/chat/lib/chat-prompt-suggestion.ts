interface ChatPromptSuggestionMessage {
  role: string;
  quick_actions?: readonly {
    prompt?: string | null;
    primary?: boolean;
  }[] | null;
}

/** Returns the primary follow-up prompt from the latest assistant reply. */
export function latestChatPromptSuggestion(
  messages: readonly ChatPromptSuggestionMessage[],
): string | null {
  const latest = messages.at(-1);
  if (latest?.role !== "assistant" || !latest.quick_actions?.length) return null;
  const action = latest.quick_actions.find((item) => item.primary) ?? latest.quick_actions[0];
  const prompt = action?.prompt?.trim();
  return prompt || null;
}
