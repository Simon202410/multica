"use client";

import { useState } from "react";
import { ArrowLeft, Bookmark, Check, FileText, MoreHorizontal, Pin, PinOff, Plus, Trash2 } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { cn } from "@multica/ui/lib/utils";
import { isImeComposing } from "@multica/core/utils";
import { useT } from "../i18n";
import {
  addChatPrompt,
  deleteChatPrompt,
  toggleChatPromptPinned,
  updateChatPrompt,
  useChatPrompts,
  type ChatPrompt,
} from "../chat/components/chat-prompt-store";

export function PromptPicker({
  disabled,
  onSelect,
  align = "start",
}: {
  disabled: boolean;
  onSelect: (content: string) => void;
  align?: "start" | "center" | "end";
}) {
  const { t } = useT("chat");
  const prompts = useChatPrompts();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [tagInputOpen, setTagInputOpen] = useState(false);
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  const beginNew = () => {
    setEditingId("");
    setContent("");
    setSelectedTags([]);
    setTagInput("");
    setTagInputOpen(false);
  };
  const beginEdit = (prompt: ChatPrompt) => {
    setEditingId(prompt.id);
    setContent(prompt.content);
    setSelectedTags(prompt.tags);
    setTagInput("");
    setTagInputOpen(false);
  };
  const cancelEdit = () => setEditingId(null);
  const addTag = () => {
    const tag = tagInput.trim().replace(/^#/, "");
    if (!tag) return;
    setSelectedTags((current) => current.includes(tag) ? current : [...current, tag].slice(0, 10));
    setTagInput("");
    setTagInputOpen(false);
  };
  const toggleTag = (tag: string) => {
    setSelectedTags((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag].slice(0, 10));
  };
  const saveEdit = () => {
    const nextContent = content.trim();
    if (!nextContent) return;
    const nextTags = Array.from(new Set(selectedTags)).slice(0, 10);
    const value = { title: nextContent.split("\n")[0]!.slice(0, 80), content: nextContent, tags: nextTags, pinned: false };
    if (editingId) {
      const existing = prompts.find((prompt) => prompt.id === editingId);
      updateChatPrompt(editingId, { ...value, pinned: existing?.pinned ?? false });
    } else {
      addChatPrompt(value);
    }
    setEditingId(null);
  };
  const allTags = Array.from(new Set(prompts.flatMap((prompt) => prompt.tags))).sort();
  const visible = prompts
    .filter((prompt) => !tagFilter || prompt.tags.includes(tagFilter))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) cancelEdit(); }}>
      <PopoverTrigger render={<span />}>
        <IconButton
          type="button"
          label={t(($) => $.input.prompt_button)}
          disabled={disabled}
          className="text-muted-foreground"
        >
          <Bookmark />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align={align}
        sideOffset={8}
        className="w-[min(23rem,calc(100vw-2rem))] p-3"
      >
        {editingId !== null ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {editingId && (
                  <IconButton
                    type="button"
                    size="icon-xs"
                    label={t(($) => $.input.prompt_back)}
                    onClick={cancelEdit}
                  >
                    <ArrowLeft />
                  </IconButton>
                )}
                <h3 className="truncate text-title-sm font-semibold">
                  {editingId ? t(($) => $.input.prompt_detail) : t(($) => $.input.prompt_new)}
                </h3>
              </div>
              <button type="button" onClick={cancelEdit} className="text-caption text-muted-foreground hover:text-foreground">
                {t(($) => $.input.prompt_cancel)}
              </button>
            </div>
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={t(($) => $.input.prompt_content_placeholder)}
              aria-label={t(($) => $.input.prompt_content)}
              rows={5}
              className="max-h-40 resize-y"
            />
            <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5" aria-label={t(($) => $.input.prompt_tags)}>
              {tagInputOpen ? (
                <div className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-surface-hover px-1.5">
                  <span className="text-body font-medium text-muted-foreground">#</span>
                  <input
                    value={tagInput}
                    onChange={(event) => setTagInput(event.target.value)}
                    onKeyDown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter") { event.preventDefault(); addTag(); } }}
                    placeholder={t(($) => $.input.prompt_tag_input_placeholder)}
                    aria-label={t(($) => $.input.prompt_tag_input_placeholder)}
                    autoFocus
                    className="h-6 w-24 bg-transparent text-caption outline-none placeholder:text-muted-foreground"
                  />
                  <button type="button" onClick={addTag} aria-label={t(($) => $.input.prompt_add_tag)} className="rounded-sm p-0.5 text-brand hover:bg-surface-raised">
                    <Check className="size-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setTagInputOpen(true)}
                  aria-label={t(($) => $.input.prompt_add_tag)}
                  className="inline-flex h-7 shrink-0 items-center justify-center rounded-md bg-surface-hover px-2 text-body font-medium text-muted-foreground hover:text-foreground"
                >
                  #
                </button>
              )}
              {Array.from(new Set([...allTags, ...selectedTags])).map((tag) => (
                <button
                  type="button"
                  key={tag}
                  onClick={() => toggleTag(tag)}
                  aria-pressed={selectedTags.includes(tag)}
                  className={cn("shrink-0 rounded-md px-2 py-1 text-micro", selectedTags.includes(tag) ? "bg-accent text-foreground" : "bg-surface-hover text-muted-foreground hover:text-foreground")}
                >
                  #{tag}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={saveEdit}
              disabled={!content.trim()}
              className="h-8 rounded-input bg-brand px-3 text-body font-medium text-brand-foreground hover:bg-brand/90 disabled:pointer-events-none disabled:opacity-50"
            >
              {t(($) => $.input.prompt_save)}
            </button>
          </div>
        ) : (
          <div className="flex max-h-[min(28rem,70vh)] flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-title-sm font-semibold">{t(($) => $.input.prompt_manage)}</h3>
              <button
                type="button"
                onClick={beginNew}
                className="inline-flex h-7 items-center gap-1 rounded-input px-2 text-caption font-medium text-brand hover:bg-surface-hover"
              >
                <Plus className="size-3.5" />
                {t(($) => $.input.prompt_add)}
              </button>
            </div>
            {allTags.length > 0 && (
              <div className="flex max-w-full gap-1 overflow-x-auto pb-0.5" aria-label={t(($) => $.input.prompt_tags)}>
                <button
                  type="button"
                  onClick={() => setTagFilter(null)}
                  className={cn("shrink-0 rounded-md px-2 py-0.5 text-micro", !tagFilter ? "bg-accent text-foreground" : "bg-surface-hover text-muted-foreground")}
                >
                  {t(($) => $.input.prompt_all_tags)}
                </button>
                {allTags.map((tag) => (
                  <button
                    type="button"
                    key={tag}
                    onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                    className={cn("shrink-0 rounded-md px-2 py-0.5 text-micro", tagFilter === tag ? "bg-accent text-foreground" : "bg-surface-hover text-muted-foreground")}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
            <div className="min-h-0 space-y-1 overflow-y-auto">
              {visible.length === 0 ? (
                <p className="px-2 py-5 text-center text-caption text-muted-foreground">
                  {prompts.length === 0 ? t(($) => $.input.prompt_empty) : t(($) => $.input.prompt_no_match)}
                </p>
              ) : visible.map((prompt) => (
                <div
                  key={prompt.id}
                  className="group relative min-w-0 rounded-lg border border-surface-border bg-surface-raised p-3 pr-10 transition-colors hover:border-ring/60 hover:bg-surface-hover"
                >
                  <button
                    type="button"
                    onClick={() => { onSelect(prompt.content); setOpen(false); }}
                    className="block min-w-0 w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex min-w-0 items-start gap-1 text-body font-medium">
                      {prompt.pinned && <Pin aria-hidden className="mt-0.5 size-3 shrink-0 text-brand" />}
                      <span className="line-clamp-2 whitespace-pre-wrap">{prompt.content}</span>
                    </div>
                    {prompt.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {prompt.tags.map((tag) => <span key={tag} className="rounded-md bg-surface px-1.5 py-0.5 text-micro text-muted-foreground ring-1 ring-surface-border">{tag}</span>)}
                      </div>
                    )}
                  </button>
                  <div className="absolute right-2 top-2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <IconButton
                            type="button"
                            size="icon-xs"
                            label={t(($) => $.input.prompt_more)}
                            className="text-muted-foreground"
                          />
                        }
                      >
                        <MoreHorizontal />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto min-w-36">
                        <DropdownMenuItem onClick={() => toggleChatPromptPinned(prompt.id)}>
                          {prompt.pinned ? <PinOff /> : <Pin />}
                          {prompt.pinned ? t(($) => $.input.prompt_unpin) : t(($) => $.input.prompt_pin)}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => beginEdit(prompt)}>
                          <FileText />
                          {t(($) => $.input.prompt_detail)}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => deleteChatPrompt(prompt.id)}>
                          <Trash2 />
                          {t(($) => $.input.prompt_delete)}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
