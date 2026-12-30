// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  decodeBase64ToBytes,
  normalizeImageFilename,
  prepareImageForUpload,
  shouldUseJpegBase64,
} from "./prepare-image-upload";

const JPEG_HEADER_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const JPEG_HEADER_B64 = Buffer.from(JPEG_HEADER_BYTES).toString("base64");

describe("decodeBase64ToBytes", () => {
  it("decodes standard RFC 4648 base64 payloads across all padding lengths", () => {
    for (const raw of [
      new Uint8Array([]),
      new Uint8Array([1]),
      new Uint8Array([1, 2]),
      new Uint8Array([1, 2, 3]),
      JPEG_HEADER_BYTES,
    ]) {
      const encoded = Buffer.from(raw).toString("base64");
      expect(decodeBase64ToBytes(encoded)).toEqual(raw);
    }
  });
});

describe("shouldUseJpegBase64", () => {
  it("never flattens animated GIFs or SVGs", () => {
    expect(
      shouldUseJpegBase64({
        uri: "file:///anim.gif",
        mimeType: "image/gif",
        fileName: "anim.gif",
        fileSize: 5 * 1024 * 1024,
        base64: JPEG_HEADER_B64,
      }),
    ).toBe(false);

    expect(
      shouldUseJpegBase64({
        uri: "file:///icon.svg",
        mimeType: "image/svg+xml",
        base64: JPEG_HEADER_B64,
      }),
    ).toBe(false);
  });

  it("always converts HEIC/HEIF/TIFF/BMP to compressed JPEG when base64 is present", () => {
    expect(
      shouldUseJpegBase64({
        uri: "file:///IMG_001.HEIC",
        mimeType: "image/heic",
        fileName: "IMG_001.HEIC",
        fileSize: 3_500_000,
        base64: JPEG_HEADER_B64,
      }),
    ).toBe(true);
  });

  it("keeps small PNG screenshots lossless but compresses oversized PNGs when JPEG is smaller", () => {
    expect(
      shouldUseJpegBase64({
        uri: "file:///shot.png",
        mimeType: "image/png",
        fileSize: 600 * 1024,
        base64: JPEG_HEADER_B64,
      }),
    ).toBe(false);

    expect(
      shouldUseJpegBase64({
        uri: "file:///big-shot.png",
        mimeType: "image/png",
        fileSize: 3 * 1024 * 1024,
        base64: JPEG_HEADER_B64,
      }),
    ).toBe(true);
  });
});

describe("normalizeImageFilename", () => {
  it("replaces old extensions when transcoded and fabricates names when missing", () => {
    expect(normalizeImageFilename("IMG_1234.HEIC", ".jpg")).toBe("IMG_1234.jpg");
    expect(normalizeImageFilename("screenshot.png", ".jpg")).toBe("screenshot.jpg");
    expect(normalizeImageFilename("photo", ".jpg")).toBe("photo.jpg");
    expect(normalizeImageFilename(null, ".jpg", "avatar", 1700000000)).toBe(
      "avatar-1700000000.jpg",
    );
  });
});

describe("prepareImageForUpload", () => {
  it("uses decoded JPEG bytes for HEIC photos and normalizes filename/mimeType", () => {
    const prepared = prepareImageForUpload({
      uri: "file:///cache/IMG_999.HEIC",
      mimeType: "image/heic",
      fileName: "IMG_999.HEIC",
      fileSize: 4_200_000,
      base64: JPEG_HEADER_B64,
    });

    expect(prepared).toEqual({
      uri: "file:///cache/IMG_999.HEIC",
      name: "IMG_999.jpg",
      type: "image/jpeg",
      fileSize: JPEG_HEADER_BYTES.byteLength,
      bytes: JPEG_HEADER_BYTES,
      compressed: true,
    });
  });

  it("falls back to original URI if base64 decoding fails", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const prepared = prepareImageForUpload({
      uri: "file:///cache/IMG_999.HEIC",
      mimeType: "image/heic",
      fileName: "IMG_999.HEIC",
      fileSize: 4_200_000,
      base64: "!!!invalid!!!",
    });
    warnSpy.mockRestore();

    expect(prepared).toEqual({
      uri: "file:///cache/IMG_999.HEIC",
      name: "IMG_999.HEIC",
      type: "image/heic",
      fileSize: 4_200_000,
      compressed: false,
    });
  });
});
