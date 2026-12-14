// SPDX-License-Identifier: MPL-2.0
const fs = require('fs');
const path = require('path');

const srcPath = path.join(__dirname, '..', 'src');
const indexFile = path.join(srcPath, 'index.ts');
const code = fs.readFileSync(indexFile, 'utf8');

// 1. Extract Gate query section
const gateStartStr = '    // =========================================================================\n    // SIMPLE GATE QUERY & SCAN ENDPOINT';
const gateEndStr = '    // =========================================================================\n    // PROXY TO PAGES FOR STATIC ASSETS';

const gateStart = code.indexOf(gateStartStr);
const gateEnd = code.indexOf(gateEndStr);

if (gateStart === -1 || gateEnd === -1) {
  console.error('Gate section not found');
  process.exit(1);
}

const gateCode = code.slice(gateStart, gateEnd);

const gateModule = [
  '/**',
  ' * VIRAMAYAK 2026 - Gate Ticket Scanner & QR Validation Route Module',
  ' * Handles GET & POST /api/gate/query for attendance scanning.',
  ' */',
  '',
  'import { verifyTicketHmac } from "../lib/crypto";',
  '',
  'export interface GateRouteContext {',
  '  request: Request;',
  '  env: any;',
  '  ctx: ExecutionContext;',
  '  url: URL;',
  '  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;',
  '}',
  '',
  'export async function handleGateRoutes(context: GateRouteContext): Promise<Response | null> {',
  '  const { request, env, url, jsonResponse } = context;',
  '',
  gateCode,
  '',
  '  return null;',
  '}',
  ''
].join('\n');

fs.writeFileSync(path.join(srcPath, 'routes', 'gate.ts'), gateModule, 'utf8');
console.log('Successfully created src/routes/gate.ts');

// 2. Extract Admin Orders section
const adminStartStr = '    // =========================================================================\n    // ADMIN ORDER APIS (Protected by Dual-Gate)';
const adminEndStr = '    // =========================================================================\n    // PUBLIC STOREFRONT APIS (viramayak.live/api/*)';

const adminStart = code.indexOf(adminStartStr);
const adminEnd = code.indexOf(adminEndStr);

if (adminStart === -1 || adminEnd === -1) {
  console.error('Admin section not found');
  process.exit(1);
}

const adminCode = code.slice(adminStart, adminEnd);

const adminModule = [
  '/**',
  ' * VIRAMAYAK 2026 - Admin Orders & Verification Route Module',
  ' * Handles review queue, locks, approvals, rejections, OCR trigger, and DR sync.',
  ' */',
  '',
  'import { generateTicketHmac, generateSecondarySecurityKey } from "../lib/crypto";',
  'import { sendResendEmail, syncTransactionToGoogleForm } from "../lib/cloudflare";',
  'import { generateEmailHtml, generateRejectionEmailHtml, generateTicketPdf } from "../engines/ticket-pass-engine";',
  'import { runGeminiVisionOcr } from "../lib/ocr";',
  'import { sweepExpiredOrders } from "../index";',
  '',
  'export interface AdminRouteContext {',
  '  request: Request;',
  '  env: any;',
  '  ctx: ExecutionContext;',
  '  url: URL;',
  '  isFullyUnlocked: boolean;',
  '  isGate2Passed: boolean;',
  '  zeroTrustEmail?: string;',
  '  secretKey: string;',
  '  CORS_HEADERS: Record<string, string>;',
  '  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;',
  '  adminJsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;',
  '}',
  '',
  'export async function handleAdminRoutes(context: AdminRouteContext): Promise<Response | null> {',
  '  const {',
  '    request,',
  '    env,',
  '    ctx,',
  '    url,',
  '    isFullyUnlocked,',
  '    isGate2Passed,',
  '    zeroTrustEmail,',
  '    secretKey,',
  '    CORS_HEADERS,',
  '    jsonResponse,',
  '    adminJsonResponse,',
  '  } = context;',
  '',
  adminCode,
  '',
  '  return null;',
  '}',
  ''
].join('\n');

fs.writeFileSync(path.join(srcPath, 'routes', 'admin.ts'), adminModule, 'utf8');
console.log('Successfully created src/routes/admin.ts');

// 3. Extract Storefront section
const storeStartStr = '    // =========================================================================\n    // PUBLIC STOREFRONT APIS (viramayak.live/api/*)';
const storeEndStr = '    // =========================================================================\n    // SIMPLE GATE QUERY & SCAN ENDPOINT';

const storeStart = code.indexOf(storeStartStr);
const storeEnd = code.indexOf(storeEndStr);

if (storeStart === -1 || storeEnd === -1) {
  console.error('Storefront section not found');
  process.exit(1);
}

const storeCode = code.slice(storeStart, storeEnd);

const storeModule = [
  '/**',
  ' * VIRAMAYAK 2026 - Storefront Booking & Public Ticket Pass Routes',
  ' * Handles order create, slip upload, status check, user orders, categories, and PDF pass download.',
  ' */',
  '',
  'import { generateTicketPdf } from "../engines/ticket-pass-engine";',
  'import { decodeClerkJwt, generateMeaningfulRefCode } from "../lib/crypto";',
  'import { syncTransactionToGoogleForm } from "../lib/cloudflare";',
  'import { runGeminiVisionOcr } from "../lib/ocr";',
  'import { validateOrderCreatePayload, validateSlipUploadFormData } from "../lib/validation";',
  '',
  'export interface StorefrontRouteContext {',
  '  request: Request;',
  '  env: any;',
  '  ctx: ExecutionContext;',
  '  url: URL;',
  '  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;',
  '}',
  '',
  'export async function handleStorefrontRoutes(context: StorefrontRouteContext): Promise<Response | null> {',
  '  const { request, env, ctx, url, jsonResponse } = context;',
  '',
  storeCode,
  '',
  '  return null;',
  '}',
  ''
].join('\n');

fs.writeFileSync(path.join(srcPath, 'routes', 'storefront.ts'), storeModule, 'utf8');
console.log('Successfully created src/routes/storefront.ts');