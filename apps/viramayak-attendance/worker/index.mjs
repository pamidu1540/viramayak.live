// SPDX-License-Identifier: MPL-2.0
import { handleReportRequest, SECURITY_HEADERS } from './access.mjs';

async function attendance(env, gate) {
  const scopeFilter = gate === "legacy"
    ? "AND t.is_used = 1 AND COALESCE(t.checked_in_by, '') NOT IN ('gate-1','gate-2','gate-3','gate-4')"
    : gate ? "AND t.is_used = 1 AND t.checked_in_by = ?" : "";
  const query = env.DB.prepare(`SELECT t.id, t.attendee_name, t.category_id, t.is_used, t.used_at, t.checked_in_by,
    o.reference_code, c.name AS category_name
    FROM issued_tickets t JOIN orders o ON o.id=t.order_id
    LEFT JOIN ticket_categories c ON c.id=t.category_id
    WHERE o.status='APPROVED' ${scopeFilter} ORDER BY t.used_at DESC, t.id LIMIT 10001`);
  const result = await (gate && gate !== "legacy" ? query.bind(gate) : query).all();
  if (result.results.length > 10000) throw new Error('Attendance limit exceeded');
  return { generatedAt: new Date().toISOString(), tickets: result.results.map(t => ({
    id:t.id, name:t.attendee_name || 'Guest', reference:t.reference_code,
    category:t.category_name || t.category_id, admitted: t.is_used === 1,
    admittedAt:t.used_at, gate:t.checked_in_by || 'Not recorded'
  })) };
}
export default {
  async fetch(request, env) {
    const response = await handleReportRequest(request, env, gate => attendance(env, gate));
    if (response) return response;
    if (new URL(request.url).pathname.startsWith('/api/')) return new Response('Not found', {status:404});
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    for (const [k,v] of Object.entries(SECURITY_HEADERS)) headers.set(k,v);
    headers.set('Cache-Control','no-store');
    headers.set('X-Robots-Tag','noindex, nofollow');
    headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    return new Response(asset.body,{status:asset.status,headers});
  }
};
