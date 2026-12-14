// SPDX-License-Identifier: MPL-2.0
// Canonical browser filter; run scripts/sync-viramayak-observability.cjs after edits.
function filterViramayakNotice(notice) {
  if (notice.context && (notice.context.expected === true || notice.context.cancelledByUser === true)) return false;
  if (/^ResizeObserver loop (limit exceeded|completed with undelivered notifications)/.test(notice.message || "")) return false;
  const origin = (notice.backtrace && notice.backtrace[0] && notice.backtrace[0].file) || "";
  if (/^(chrome|moz|safari)-extension:\/\//.test(origin)) return false;
  const sensitive = /authorization|cookie|password|secret|token|signature|apikey|session|credential|email|phone|attendeename|qrpayload|ocrtext/i;
  function scrub(value, depth) {
    if (depth > 6) return "[TRUNCATED]";
    if (typeof value === "string") return value
      .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]")
      .replace(/https?:\/\/[^\s<>"']+/gi, function (raw) {
        try { const url = new URL(raw); url.search = ""; url.hash = ""; url.username = ""; url.password = ""; return url.toString(); }
        catch { return "[REDACTED_URL]"; }
      })
      .replace(/\b(pin|token|password|secret|signature|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
      .slice(0, 2000);
    if (Array.isArray(value)) return value.slice(0, 50).map(function (item) { return scrub(item, depth + 1); });
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).slice(0, 100).forEach(function (key) {
        const name = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
        out[key] = (["pin", "nic", "body"].includes(name) || name.startsWith("pin") || name.endsWith("pin") || sensitive.test(name))
          ? "[REDACTED]" : scrub(value[key], depth + 1);
      });
      return out;
    }
    return value;
  }
  ["context", "params", "message", "url", "stack", "backtrace", "breadcrumbs", "headers", "request", "causes"].forEach(function (key) {
    if (notice[key]) notice[key] = scrub(notice[key], 0);
  });
  return true;
}
