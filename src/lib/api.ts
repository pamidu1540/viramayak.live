// SPDX-License-Identifier: MPL-2.0
export const API_BASE = window.location.port === "4321" ? "http://127.0.0.1:8787" : "";

/** Keep actionable messages; replace implementation details at the display boundary. */
export function userMessage(value: unknown, fallback: string): string {
  const text = typeof value === "string" ? value : value instanceof Error ? value.message : "";
  const technical =
    /\b(?:api|ocr|r2|d1|json|payload|database|storage|worker|gateway|schema|sql|hmac|sha256|jwt|csrf|cors|idempotency|mutex|atomic|ledger|lease|leasing|locking|inventory|stack|TypeError|ReferenceError|SyntaxError|AbortError|undefined)\b|\b(?:server|http)\s+(?:error|status)|failed to fetch|fetch failed|is not defined|not configured|configuration|Cloudflare|Zero Trust|Gate [12]|[A-Z][A-Z0-9]*_(?:KEY|SECRET|TOKEN)|request (?:body|key)|request was aborted/i;
  return text && text.length <= 500 && !technical.test(text) ? text : fallback;
}

/** Fetch a storefront API endpoint with a finite default timeout. */
export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  if (init.signal) {
    return window.fetch(input, init);
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await window.fetch(input, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (controller.signal.aborted || err?.name === "AbortError") {
      throw new Error("Request timed out. Please check your internet connection and retry.");
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
