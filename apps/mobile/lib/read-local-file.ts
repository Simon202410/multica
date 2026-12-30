/**
 * Read local picked file bytes (`file://` or absolute path) into a `Uint8Array`
 * without adding any native/Pod dependencies.
 *
 * Why we use React Native's built-in `XMLHttpRequest` instead of `fetch("file://...")`:
 *   - Expo SDK 57 replaces `globalThis.fetch` with `expo/fetch`, whose native
 *     `ExpoURLSessionTask` calls `task.resume()` before `urlSessionDidStart`
 *     and whose `NativeResponse.state.didSet` checks `self.state` lazily. For
 *     local `file://` loads that finish in microseconds, `URLSession` can
 *     reach `.bodyCompleted` before `waitFor([.responseReceived, .errorReceived])`
 *     observes it, leaving `fetch(localUrl)` hanging indefinitely.
 *   - React Native's built-in `XMLHttpRequest` (`responseType = "arraybuffer"`)
 *     routes `file://` directly through `RCTFileRequestHandler`
 *     (`NSData dataWithContentsOfURL:`), completely bypassing `expo/fetch`.
 *
 * Falls back to `fetch(localUrl)` in Node unit tests or environments where
 * `XMLHttpRequest` is unavailable.
 */

export interface LocalFileReadError extends Error {
  status: number;
}

export interface ReadLocalFileDeps {
  xhrFactory?: () => XhrLike;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface XhrLike {
  responseType: string;
  timeout: number;
  status: number;
  response: unknown;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  onabort: (() => void) | null;
  open(method: string, url: string, async?: boolean): void;
  send(): void;
}

const DEFAULT_LOCAL_READ_TIMEOUT_MS = 30_000;

export function normalizeLocalFileUri(uri: string): string {
  return uri.startsWith("/") ? `file://${uri}` : uri;
}

function makeReadError(message: string, status: number): LocalFileReadError {
  const err = new Error(message) as LocalFileReadError;
  err.status = status;
  return err;
}

function readViaXhr(
  localUrl: string,
  createXhr: () => XhrLike,
  timeoutMs: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const xhr = createXhr();
    xhr.responseType = "arraybuffer";
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      // RCTFileRequestHandler uses NSURLResponse (non-HTTP), so local file
      // reads report status === 0 on success.
      const ok = xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300);
      if (!ok) {
        reject(
          makeReadError(
            `Failed to read local file: ${xhr.status}`,
            xhr.status,
          ),
        );
        return;
      }
      if (xhr.response instanceof ArrayBuffer) {
        resolve(new Uint8Array(xhr.response));
        return;
      }
      if (ArrayBuffer.isView(xhr.response)) {
        const view = xhr.response;
        const copy = new Uint8Array(view.byteLength);
        copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        resolve(copy);
        return;
      }
      reject(makeReadError("Failed to read local file bytes", 0));
    };
    xhr.onerror = () => {
      reject(makeReadError("Failed to read local file", xhr.status || 0));
    };
    xhr.ontimeout = () => {
      reject(makeReadError("Timed out reading local file", 0));
    };
    xhr.onabort = () => {
      reject(makeReadError("Aborted reading local file", 0));
    };
    xhr.open("GET", localUrl, true);
    xhr.send();
  });
}

function defaultXhrFactory(): (() => XhrLike) | null {
  if (typeof process !== "undefined" && process.env?.VITEST) {
    return null;
  }
  if (typeof XMLHttpRequest === "function") {
    return () => new XMLHttpRequest() as unknown as XhrLike;
  }
  return null;
}

export async function readLocalFileBytes(
  uri: string,
  maxBytes: number,
  deps?: ReadLocalFileDeps,
): Promise<Uint8Array<ArrayBuffer>> {
  const localUrl = normalizeLocalFileUri(uri);
  const xhrFactory = deps?.xhrFactory ?? defaultXhrFactory();

  let bytes: Uint8Array<ArrayBuffer>;
  if (xhrFactory) {
    bytes = await readViaXhr(
      localUrl,
      xhrFactory,
      deps?.timeoutMs ?? DEFAULT_LOCAL_READ_TIMEOUT_MS,
    );
  } else {
    const fetchImpl = deps?.fetchFn ?? fetch;
    const localRes = await fetchImpl(localUrl);
    if (!localRes.ok) {
      throw makeReadError(
        `Failed to read local file: ${localRes.status}`,
        localRes.status,
      );
    }
    bytes = new Uint8Array(await localRes.arrayBuffer());
  }

  if (bytes.byteLength > maxBytes) {
    throw makeReadError("File exceeds maximum upload size", 413);
  }
  return bytes;
}
