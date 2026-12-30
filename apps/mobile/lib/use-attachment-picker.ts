/**
 * Shared mobile attachment picking, image compression, and upload hook.
 *
 * Used by:
 *   - `MessageComposer` (issue comments, direct chat, project chat)
 *   - `NewIssueModal` (creating an issue with images/files)
 *   - `EditIssue` (adding images/files to an existing issue description)
 *
 * Handles:
 *   - Multi-select photo library picks (`mediaTypes: ["images"]`, iCloud
 *     download enabled) compressed/downscaled via `prepareImageForUpload`
 *     before upload (converting HEIC/HEIF/BMP/TIFF and shrinking large photos).
 *   - Multi-select local document picks copied to cache directory.
 *   - Tracking `isPickingRef` while native modal pickers are open so callers
 *     like `MessageComposer.onBlur` do not collapse the composer mid-pick.
 *   - Per-item upload status (`uploading` / `completed` / `failed`), retry,
 *     and storage-limit error formatting.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { api, MAX_FILE_SIZE, type FileAsset } from "@/data/api";
import type { ComposerAttachmentItem } from "@/components/issue/composer-attachment-row";
import { useT } from "@/lib/i18n";
import {
  DEFAULT_IMAGE_QUALITY,
  prepareImageForUpload,
} from "@/lib/prepare-image-upload";
import { isStorageLimitReached } from "@/lib/upload-error";

export interface AttachmentUploadContext {
  issueId?: string;
  commentId?: string;
  chatSessionId?: string;
}

export interface UseAttachmentPickerOptions {
  uploadContext?: AttachmentUploadContext;
  /** Called right after one or more picked items are queued for upload. */
  onAssetsAdded?: () => void;
}

function makeLocalId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useAttachmentPicker({
  uploadContext,
  onAssetsAdded,
}: UseAttachmentPickerOptions = {}) {
  const { t } = useT("chat");
  const [attachments, setAttachments] = useState<ComposerAttachmentItem[]>([]);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  // Keeps prepared in-memory JPEG bytes (if any) per localId so retries work
  // without re-opening the picker, and clears them once an item completes or
  // is removed.
  const uploadAssetsRef = useRef(new Map<string, FileAsset>());
  const isPickingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const assetsMap = uploadAssetsRef.current;
    return () => {
      mountedRef.current = false;
      assetsMap.clear();
    };
  }, []);

  const startUpload = useCallback(
    async (localId: string, asset: FileAsset) => {
      uploadAssetsRef.current.set(localId, asset);
      try {
        const result = await api.uploadFile(asset, uploadContext);
        uploadAssetsRef.current.delete(localId);
        if (!mountedRef.current) return;
        setAttachments((prev) =>
          prev.map((it) =>
            it.localId === localId
              ? {
                  ...it,
                  status: "completed",
                  id: result.id,
                  url: result.url,
                  downloadUrl: result.download_url,
                  markdownUrl: result.markdown_url,
                  error: undefined,
                }
              : it,
          ),
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const message = isStorageLimitReached(err)
          ? t("editor:upload.storage_full_title")
          : err instanceof Error
            ? err.message
            : t("common:states.error");
        setAttachments((prev) =>
          prev.map((it) =>
            it.localId === localId
              ? { ...it, status: "failed", error: message }
              : it,
          ),
        );
      }
    },
    [uploadContext, t],
  );

  const pickImages = useCallback(async () => {
    if (isPickingRef.current) return;
    isPickingRef.current = true;
    try {
      const picker = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        quality: DEFAULT_IMAGE_QUALITY,
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
        shouldDownloadFromNetwork: true,
        base64: true,
      });
      if (picker.canceled || !picker.assets?.length || !mountedRef.current) {
        return;
      }

      const queued: {
        item: ComposerAttachmentItem;
        asset: FileAsset;
      }[] = [];
      let skippedOversized = false;

      for (const picked of picker.assets) {
        if (!picked?.uri) continue;
        const prepared = prepareImageForUpload({
          uri: picked.uri,
          width: picked.width,
          height: picked.height,
          fileSize: picked.fileSize,
          mimeType: picked.mimeType,
          fileName: picked.fileName,
          base64: picked.base64,
        });
        if (prepared.fileSize != null && prepared.fileSize > MAX_FILE_SIZE) {
          skippedOversized = true;
          continue;
        }
        const localId = makeLocalId();
        queued.push({
          item: {
            localId,
            localUri: prepared.uri,
            filename: prepared.name,
            mimeType: prepared.type,
            status: "uploading",
          },
          asset: {
            uri: prepared.uri,
            name: prepared.name,
            type: prepared.type,
            ...(prepared.bytes ? { bytes: prepared.bytes } : {}),
          },
        });
      }

      if (skippedOversized) {
        Alert.alert(
          t("composer.file_too_large_title"),
          t("composer.file_too_large_message"),
        );
      }
      if (queued.length === 0 || !mountedRef.current) return;

      setAttachments((prev) => [...prev, ...queued.map((q) => q.item)]);
      onAssetsAdded?.();
      await Promise.all(
        queued.map((q) => startUpload(q.item.localId, q.asset)),
      );
    } catch (err) {
      if (!mountedRef.current) return;
      Alert.alert(
        t("composer.pick_failed_title"),
        err instanceof Error ? err.message : t("common:states.error"),
      );
    } finally {
      isPickingRef.current = false;
    }
  }, [onAssetsAdded, startUpload, t]);

  const pickFiles = useCallback(async () => {
    if (isPickingRef.current) return;
    isPickingRef.current = true;
    try {
      const picker = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: true,
        multiple: true,
      });
      if (picker.canceled || !picker.assets?.length || !mountedRef.current) {
        return;
      }

      const queued: {
        item: ComposerAttachmentItem;
        asset: { uri: string; name: string; type: string };
      }[] = [];
      let skippedOversized = false;

      for (const picked of picker.assets) {
        if (!picked?.uri) continue;
        if (picked.size != null && picked.size > MAX_FILE_SIZE) {
          skippedOversized = true;
          continue;
        }
        const mimeType = picked.mimeType ?? "application/octet-stream";
        const filename = picked.name || `file-${Date.now()}`;
        const localId = makeLocalId();
        queued.push({
          item: {
            localId,
            localUri: picked.uri,
            filename,
            mimeType,
            status: "uploading",
          },
          asset: {
            uri: picked.uri,
            name: filename,
            type: mimeType,
          },
        });
      }

      if (skippedOversized) {
        Alert.alert(
          t("composer.file_too_large_title"),
          t("composer.file_too_large_message"),
        );
      }
      if (queued.length === 0 || !mountedRef.current) return;

      setAttachments((prev) => [...prev, ...queued.map((q) => q.item)]);
      onAssetsAdded?.();
      await Promise.all(
        queued.map((q) => startUpload(q.item.localId, q.asset)),
      );
    } catch (err) {
      if (!mountedRef.current) return;
      Alert.alert(
        t("composer.pick_failed_title"),
        err instanceof Error ? err.message : t("common:states.error"),
      );
    } finally {
      isPickingRef.current = false;
    }
  }, [onAssetsAdded, startUpload, t]);

  const removeAttachment = useCallback((localId: string) => {
    uploadAssetsRef.current.delete(localId);
    setAttachments((prev) => prev.filter((it) => it.localId !== localId));
  }, []);

  const retryAttachment = useCallback(
    (localId: string) => {
      const item = attachmentsRef.current.find((it) => it.localId === localId);
      if (!item) return;
      setAttachments((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? { ...it, status: "uploading", error: undefined }
            : it,
        ),
      );
      const cached = uploadAssetsRef.current.get(localId);
      void startUpload(
        localId,
        cached ?? {
          uri: item.localUri,
          name: item.filename,
          type: item.mimeType,
        },
      );
    },
    [startUpload],
  );

  const hasInFlightUpload = attachments.some((a) => a.status === "uploading");
  const completedAttachments = attachments.filter(
    (a) => a.status === "completed",
  );

  return {
    attachments,
    setAttachments,
    completedAttachments,
    hasInFlightUpload,
    isPickingRef,
    pickImages,
    pickFiles,
    removeAttachment,
    retryAttachment,
  };
}
