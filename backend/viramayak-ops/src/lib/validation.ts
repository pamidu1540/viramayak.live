// SPDX-License-Identifier: MPL-2.0
/** Shared HTTP error type for the Ops Worker route boundary. */
export class HttpError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: string | Record<string, string>;

  constructor(
    status: number,
    message: string,
    code: string = "BAD_REQUEST",
    details?: string | Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Read JSON under a streamed byte limit before parsing request-controlled input. */
export async function parseJsonLimited(request: Request, maxBytes: number): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!Number.isSafeInteger(declared) || declared < 0) {
      throw new HttpError(400, "Invalid Content-Length header.", "INVALID_CONTENT_LENGTH");
    }
    if (declared > maxBytes)
      throw new HttpError(413, "Request body is too large.", "BODY_TOO_LARGE");
  }
  if (!request.body) throw new HttpError(400, "Request body is required.", "EMPTY_BODY");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Request body is too large.", "BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new HttpError(400, "Invalid JSON body.", "INVALID_JSON");
  }
}
