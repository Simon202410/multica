/**
 * Description input block shared by `new-issue.tsx` and `issue/[id]/edit.tsx`.
 *
 * Focus-tinted `rounded-xl` container wrapping the `AutosizeTextArea` —
 * matches the "write markdown body" treatment used by the comment composer
 * so all three surfaces feel like the same control.
 *
 * Pure UI shell. The mention pipeline lives in the caller's `useMentionInput`
 * instance, passed in as `description`. Callers also own the floating
 * `MentionSuggestionBar` (it has to sit above the keyboard, outside the
 * scroll view).
 */
import { useState } from "react";
import { View } from "react-native";
import { AutosizeTextArea } from "@/components/ui/autosize-textarea";
import { IconButton } from "@/components/ui/icon-button";
import { MIN_BODY_INPUT_HEIGHT_PX } from "@/components/ui/input-tokens";
import {
  ComposerAttachmentRow,
  type ComposerAttachmentItem,
} from "@/components/issue/composer-attachment-row";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import type { UseMentionInputReturn } from "@/lib/use-mention-input";
import { continuousCorners } from "@/lib/radius";

const NOOP_REMOVE_MENTION = () => {};

export interface DescriptionAttachmentsProps {
  items: ComposerAttachmentItem[];
  onPickImages: () => void;
  onPickFiles: () => void;
  onRemove: (localId: string) => void;
  onRetry: (localId: string) => void;
}

export function DescriptionField({
  description,
  disabled,
  placeholder,
  attachments,
}: {
  description: UseMentionInputReturn;
  disabled: boolean;
  placeholder?: string;
  attachments?: DescriptionAttachmentsProps;
}) {
  const { t } = useT("issues");
  const { t: tChat } = useT("chat");
  const [focused, setFocused] = useState(false);
  const resolvedPlaceholder = placeholder ?? t("new.description_placeholder");
  return (
    <View
      className={cn(
        "rounded-3xl border px-4 py-3 gap-2",
        focused
          ? "border-brand/40 bg-card"
          : "border-border bg-card",
      )}
      style={continuousCorners}
    >
      {attachments && attachments.items.length > 0 ? (
        <ComposerAttachmentRow
          mentions={[]}
          attachments={attachments.items}
          onRemoveMention={NOOP_REMOVE_MENTION}
          onRemoveAttachment={attachments.onRemove}
          onRetryAttachment={attachments.onRetry}
        />
      ) : null}
      <AutosizeTextArea
        value={description.text}
        onChangeText={description.handlers.onChangeText}
        selection={description.selection}
        onSelectionChange={description.handlers.onSelectionChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={resolvedPlaceholder}
        className="py-0"
        minHeight={MIN_BODY_INPUT_HEIGHT_PX}
        editable={!disabled}
      />
      {attachments ? (
        <View className="flex-row items-center gap-1 pt-1 border-t border-border/50">
          <IconButton
            name="image-outline"
            iconSize={18}
            disabled={disabled}
            onPress={attachments.onPickImages}
            accessibilityLabel={tChat("composer.upload_image")}
            className="size-9 rounded-full bg-secondary/70"
          />
          <IconButton
            name="attach-outline"
            iconSize={18}
            disabled={disabled}
            onPress={attachments.onPickFiles}
            accessibilityLabel={tChat("composer.upload_file")}
            className="size-9 rounded-full bg-secondary/70"
          />
        </View>
      ) : null}
    </View>
  );
}
