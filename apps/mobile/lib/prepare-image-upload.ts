/**
 * Zero-dependency image upload preparation built purely on `expo-image-picker`'s
 * existing native iOS/Android capabilities (no extra npm packages or Pods).
 *
 * How compression + format normalization works on iOS without adding Pods:
 *   1. Callers pass `quality: DEFAULT_IMAGE_QUALITY` (0.75),
 *      `preferredAssetRepresentationMode: Compatible`, and `base64: true` to
 *      `ImagePicker.launchImageLibraryAsync`.
 *   2. For regular photos, iOS's `PHPickerViewController` transcodes HEIC to
 *      JPEG and `ImageUtils.swift` compresses with `jpegData(compressionQuality)`.
 *   3. Even when `ImageUtils.swift` returns raw `.heic` / `.tiff` / `.bmp` or
 *      an oversized `.png` (> 1MB), `MediaHandler.swift` ALWAYS generates
 *      `asset.base64` as JPEG compressed at `options.quality` (`readJpegBase64From`).
 *      Decoding that JPEG `base64` into `Uint8Array` guarantees web/desktop
 *      browser compatibility and smaller uploads with zero extra native modules.
 *   4. Animated GIFs, SVGs, and small PNG screenshots (<= 1MB) keep their
 *      original file URI verbatim so animation and crisp screenshot text are
 *      preserved.
 */

export const DEFAULT_IMAGE_QUALITY = 0.75;
export const DEFAULT_MAX_PASSTHROUGH_PNG_BYTES = 1 * 1024 * 1024;

export interface PickedImageInput {
  uri: string;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
  mimeType?: string | null;
  fileName?: string | null;
  base64?: string | null;
}

export interface PrepareImageOptions {
  maxPassthroughPngBytes?: number;
  fallbackPrefix?: string;
}

export interface PreparedImageAsset {
  uri: string;
  name: string;
  type: string;
  fileSize?: number;
  /** Present when we use `expo-image-picker`'s compressed JPEG base64 bytes
   *  directly (e.g. HEIC/HEIF/BMP/TIFF conversion or oversized PNG shrinkage),
   *  avoiding an extra disk read. */
  bytes?: Uint8Array<ArrayBuffer>;
  compressed: boolean;
}

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < alphabet.length; i++) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
})();

/**
 * Pure RFC 4648 base64 decoder -> `Uint8Array<ArrayBuffer>`. Works uniformly
 * in Hermes, Web, and Node without `atob` or `Buffer` polyfills.
 */
export function decodeBase64ToBytes(raw: string): Uint8Array<ArrayBuffer> {
  const cleaned = raw.replace(/\s+/g, "");
  const len = cleaned.length;
  if (len === 0) return new Uint8Array(0);

  let padding = 0;
  if (cleaned.charCodeAt(len - 1) === 61 /* '=' */) padding++;
  if (len > 1 && cleaned.charCodeAt(len - 2) === 61 /* '=' */) padding++;

  const byteLen = Math.floor((len * 3) / 4) - padding;
  const out = new Uint8Array(Math.max(0, byteLen));
  let outIdx = 0;

  for (let i = 0; i < len; i += 4) {
    const c0 = cleaned.charCodeAt(i);
    const c1 = i + 1 < len ? cleaned.charCodeAt(i + 1) : 65;
    const c2 = i + 2 < len ? cleaned.charCodeAt(i + 2) : 61;
    const c3 = i + 3 < len ? cleaned.charCodeAt(i + 3) : 61;

    const a = c0 < 128 ? BASE64_LOOKUP[c0]! : -1;
    const b = c1 < 128 ? BASE64_LOOKUP[c1]! : -1;
    const c = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2]! : -1;
    const d = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3]! : -1;
    if (a < 0 || b < 0 || c < 0 || d < 0) {
      throw new Error("Invalid base64 image payload");
    }

    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (outIdx < out.length) out[outIdx++] = (triple >> 16) & 0xff;
    if (outIdx < out.length) out[outIdx++] = (triple >> 8) & 0xff;
    if (outIdx < out.length) out[outIdx++] = triple & 0xff;
  }

  return out;
}

function estimateBase64DecodedBytes(raw: string): number {
  const len = raw.length;
  if (len === 0) return 0;
  let padding = 0;
  if (raw.endsWith("==")) padding = 2;
  else if (raw.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

function extensionOf(nameOrUri: string | null | undefined): string {
  if (!nameOrUri) return "";
  const clean = nameOrUri.split(/[?#]/, 1)[0] ?? "";
  const lastDot = clean.lastIndexOf(".");
  const lastSlash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  if (lastDot <= lastSlash || lastDot < 0) return "";
  return clean.slice(lastDot).toLowerCase();
}

function isMimeOrExt(
  mimeType: string | null | undefined,
  nameOrUri: string | null | undefined,
  mimes: readonly string[],
  exts: readonly string[],
): boolean {
  const normalizedMime = mimeType?.toLowerCase().trim() ?? "";
  if (normalizedMime && mimes.includes(normalizedMime)) return true;
  const ext = extensionOf(nameOrUri);
  return ext !== "" && exts.includes(ext);
}

/**
 * Produce a clean filename with the target extension (e.g. `.jpg` after JPEG
 * conversion), fabricating a stable name when the picker omits `fileName`.
 */
export function normalizeImageFilename(
  fileName: string | null | undefined,
  targetExt: string,
  fallbackPrefix = "image",
  now: number = Date.now(),
): string {
  const cleanExt = targetExt.startsWith(".") ? targetExt : `.${targetExt}`;
  const trimmed = fileName?.trim();
  if (!trimmed) {
    return `${fallbackPrefix}-${now}${cleanExt}`;
  }
  const existingExt = extensionOf(trimmed);
  if (!existingExt) {
    return `${trimmed}${cleanExt}`;
  }
  if (existingExt === cleanExt.toLowerCase()) {
    return trimmed;
  }
  return `${trimmed.slice(0, -existingExt.length)}${cleanExt}`;
}

/**
 * Decide whether to upload the picker's compressed JPEG `base64` bytes or the
 * local file URI as-is.
 */
export function shouldUseJpegBase64(
  input: PickedImageInput,
  options: PrepareImageOptions = {},
): boolean {
  if (!input.base64) return false;
  const nameOrUri = input.fileName || input.uri;

  // Never flatten animated GIFs or vector SVGs into JPEG.
  if (
    isMimeOrExt(input.mimeType, nameOrUri, ["image/gif"], [".gif"]) ||
    isMimeOrExt(input.mimeType, nameOrUri, ["image/svg+xml"], [".svg"])
  ) {
    return false;
  }

  // Always convert HEIC/HEIF/TIFF/BMP to web-safe compressed JPEG.
  if (
    isMimeOrExt(
      input.mimeType,
      nameOrUri,
      [
        "image/heic",
        "image/heif",
        "image/heic-sequence",
        "image/heif-sequence",
        "image/tiff",
        "image/bmp",
        "image/x-ms-bmp",
      ],
      [".heic", ".heif", ".tif", ".tiff", ".bmp"],
    )
  ) {
    return true;
  }

  // For oversized PNGs (> 1MB), switch to compressed JPEG if it actually saves bytes.
  const maxPngBytes =
    options.maxPassthroughPngBytes ?? DEFAULT_MAX_PASSTHROUGH_PNG_BYTES;
  if (isMimeOrExt(input.mimeType, nameOrUri, ["image/png"], [".png"])) {
    const originalSize = input.fileSize ?? null;
    if (originalSize != null && originalSize > maxPngBytes) {
      return estimateBase64DecodedBytes(input.base64) < originalSize;
    }
    return false;
  }

  // For JPEG / other raster formats, `expo-image-picker` with `quality < 1`
  // already compressed the file on disk; only prefer `base64` when it is
  // strictly smaller than the original file.
  if (input.fileSize != null && input.fileSize > 0) {
    return estimateBase64DecodedBytes(input.base64) < input.fileSize;
  }
  return false;
}

export function prepareImageForUpload(
  input: PickedImageInput,
  options: PrepareImageOptions = {},
  now: number = Date.now(),
): PreparedImageAsset {
  const fallbackPrefix = options.fallbackPrefix ?? "image";
  const initialExt = extensionOf(input.fileName || input.uri) || ".jpg";
  const fallbackMime = input.mimeType || "image/jpeg";
  const fallbackName = normalizeImageFilename(
    input.fileName,
    initialExt,
    fallbackPrefix,
    now,
  );

  if (shouldUseJpegBase64(input, options) && input.base64) {
    try {
      const bytes = decodeBase64ToBytes(input.base64);
      if (bytes.byteLength > 0) {
        return {
          uri: input.uri,
          name: normalizeImageFilename(
            input.fileName,
            ".jpg",
            fallbackPrefix,
            now,
          ),
          type: "image/jpeg",
          fileSize: bytes.byteLength,
          bytes,
          compressed: true,
        };
      }
    } catch (err) {
      console.warn(
        "[upload] failed to decode compressed JPEG base64, falling back to file URI",
        err,
      );
    }
  }

  return {
    uri: input.uri,
    name: fallbackName,
    type: fallbackMime,
    fileSize: input.fileSize ?? undefined,
    compressed: false,
  };
}
