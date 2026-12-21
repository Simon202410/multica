import { useSyncExternalStore } from "react";

export interface ChatPrompt {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  updatedAt: number;
}

const STORAGE_KEY = "multica:chat:prompts";
const EMPTY: ChatPrompt[] = [];
let prompts: ChatPrompt[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function readPrompts(): ChatPrompt[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!Array.isArray(parsed)) return EMPTY;
    return parsed.flatMap((value): ChatPrompt[] => {
      if (typeof value !== "object" || value === null) return [];
      const item = value as Partial<ChatPrompt>;
      if (typeof item.id !== "string" || typeof item.content !== "string") return [];
      return [{
        id: item.id,
        title: typeof item.title === "string" ? item.title : item.content.split("\n")[0] ?? "",
        content: item.content,
        tags: Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === "string") : [],
        pinned: item.pinned === true,
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : 0,
      }];
    });
  } catch {
    return EMPTY;
  }
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  prompts = readPrompts();
}

function notify() {
  for (const listener of listeners) listener();
}

function save(next: ChatPrompt[]) {
  ensureLoaded();
  prompts = next;
  if (typeof window === "undefined") {
    notify();
    return;
  }
  try {
    if (next.length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private browsing or a full storage quota should not block the composer.
  }
  notify();
}

function makeId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useChatPrompts(): ChatPrompt[] {
  return useSyncExternalStore(
    (listener) => {
      ensureLoaded();
      listeners.add(listener);
      const onStorage = (event: StorageEvent) => {
        if (event.key !== STORAGE_KEY) return;
        prompts = readPrompts();
        notify();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", onStorage);
      };
    },
    () => {
      ensureLoaded();
      return prompts;
    },
    () => EMPTY,
  );
}

export function addChatPrompt(input: Omit<ChatPrompt, "id" | "updatedAt">) {
  ensureLoaded();
  const now = Date.now();
  save([{ ...input, id: makeId(), updatedAt: now }, ...prompts]);
}

export function updateChatPrompt(id: string, input: Omit<ChatPrompt, "id" | "updatedAt">) {
  ensureLoaded();
  save(prompts.map((prompt) => prompt.id === id ? { ...prompt, ...input, updatedAt: Date.now() } : prompt));
}

export function deleteChatPrompt(id: string) {
  ensureLoaded();
  save(prompts.filter((prompt) => prompt.id !== id));
}

export function toggleChatPromptPinned(id: string) {
  ensureLoaded();
  save(prompts.map((prompt) => prompt.id === id ? { ...prompt, pinned: !prompt.pinned, updatedAt: Date.now() } : prompt));
}
