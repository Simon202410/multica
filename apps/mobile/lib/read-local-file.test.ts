// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  normalizeLocalFileUri,
  readLocalFileBytes,
  type XhrLike,
} from "./read-local-file";

function createMockXhr(
  behavior: (xhr: XhrLike) => void,
): { factory: () => XhrLike; openSpy: ReturnType<typeof vi.fn> } {
  const openSpy = vi.fn();
  const factory = (): XhrLike => {
    const xhr: XhrLike = {
      responseType: "",
      timeout: 0,
      status: 0,
      response: null,
      onload: null,
      onerror: null,
      ontimeout: null,
      onabort: null,
      open: openSpy,
      send() {
        behavior(xhr);
      },
    };
    return xhr;
  };
  return { factory, openSpy };
}

describe("normalizeLocalFileUri", () => {
  it("prepends file:// for bare POSIX paths and leaves URIs untouched", () => {
    expect(normalizeLocalFileUri("/var/mobile/Caches/a.jpg")).toBe(
      "file:///var/mobile/Caches/a.jpg",
    );
    expect(normalizeLocalFileUri("file:///var/mobile/Caches/a.jpg")).toBe(
      "file:///var/mobile/Caches/a.jpg",
    );
    expect(normalizeLocalFileUri("content://media/external/images/1")).toBe(
      "content://media/external/images/1",
    );
  });
});

describe("readLocalFileBytes", () => {
  it("reads local file:// bytes via XMLHttpRequest (status 0) without calling fetch", async () => {
    const sample = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchFn = vi.fn();
    const { factory, openSpy } = createMockXhr((xhr) => {
      expect(xhr.responseType).toBe("arraybuffer");
      xhr.status = 0;
      xhr.response = sample.buffer.slice(0);
      xhr.onload?.();
    });

    const bytes = await readLocalFileBytes("/var/mobile/Caches/photo.png", 1024, {
      xhrFactory: factory,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(bytes).toEqual(sample);
    expect(openSpy).toHaveBeenCalledWith(
      "GET",
      "file:///var/mobile/Caches/photo.png",
      true,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects when XMLHttpRequest fails to open the local file", async () => {
    const { factory } = createMockXhr((xhr) => {
      xhr.status = 0;
      xhr.onerror?.();
    });

    await expect(
      readLocalFileBytes("file:///missing.png", 1024, { xhrFactory: factory }),
    ).rejects.toMatchObject({
      message: "Failed to read local file",
      status: 0,
    });
  });

  it("rejects oversized files with status 413", async () => {
    const big = new Uint8Array(101);
    const { factory } = createMockXhr((xhr) => {
      xhr.status = 0;
      xhr.response = big.buffer;
      xhr.onload?.();
    });

    await expect(
      readLocalFileBytes("file:///huge.bin", 100, { xhrFactory: factory }),
    ).rejects.toMatchObject({
      message: "File exceeds maximum upload size",
      status: 413,
    });
  });

  it("falls back to fetch when XMLHttpRequest is unavailable", async () => {
    const payload = new Uint8Array([1, 2, 3]);
    const fetchFn = vi.fn(async () => new Response(payload, { status: 200 }));

    const bytes = await readLocalFileBytes("file:///doc.pdf", 1024, {
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(bytes).toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith("file:///doc.pdf");
  });
});
