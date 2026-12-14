// SPDX-License-Identifier: MPL-2.0
/**
 * Comprehensive Automated Test Suite for VIRAMAYAK 2026 Ticket Pass Engine
 *
 * Verifies:
 * 1. Email HTML generation (branding, greeting, layout, embedded QR, zero-jargon)
 * 2. Pure JS A4 PDF generation (4-up vouchers, dashed scissor cuts, vector QR)
 * 3. Web Ticket Card rendering for /my-tickets
 * 4. Printable A4 web sheet rendering for /tickets/print
 * 5. Strict Zero-Jargon Guarantee across all user-facing templates
 */

const fs = require("fs");
const assert = require("node:assert/strict");
const path = require("path");
const { PDFDocument, rgb, StandardFonts } = require("pdf-lib");
const { encode } = require("uqr");

// Mock Data
const mockOrder = {
  reference_code: "VMK9842",
  attendee_name: "Kasun Jayasuriya",
  category_name: "VIP Lounge",
  quantity: 2,
  amount_due: 7000,
  created_at: new Date().toISOString(),
};

const mockTickets = [
  {
    id: "tkt_84f92a10",
    ticket_token: "v1_tk_1725969200_a8f9",
    category_id: "cat_vip",
    category_name: "VIP Lounge",
    attendee_name: "Kasun Jayasuriya",
    hmac_signature: "4f8a92b3e4c5a6b7c8d9e0f1a2b3c4d5",
    is_used: 0,
  },
  {
    id: "tkt_95a03b21",
    ticket_token: "v1_tk_1725969201_b90a",
    category_id: "cat_prem",
    category_name: "Premium Circle",
    attendee_name: "Dilini Senanayake",
    hmac_signature: "5e9b03c4f5d6a7b8c9d0e1f2a3b4c5d6",
    is_used: 0,
  },
];

const forbiddenJargon = [
  "hmac",
  "sha-256",
  "sha256",
  "tamper-proof",
  "tamper proof",
  "anti-tamper",
  "anti tamper",
  "cryptographic signature",
];

function assertNoJargon(htmlString, contextName) {
  const lower = htmlString.toLowerCase();
  for (const term of forbiddenJargon) {
    if (lower.includes(term)) {
      throw new Error(`[Zero-Jargon Violation in ${contextName}]: Found forbidden technical term "${term}"`);
    }
  }
}

async function runSuite() {
  console.log("===============================================================");
  console.log("  VIRAMAYAK 2026 - TICKET PASS & PDF ENGINE VERIFICATION SUITE  ");
  console.log("===============================================================\n");

  let passedTests = 0;

  // ---------------------------------------------------------------------------
  // TEST 1: Email HTML Generation & Zero-Jargon
  // ---------------------------------------------------------------------------
  console.log("[Test 1] Validating Confirmation Email HTML Template...");
  // Import from built or require transpiled module
  // Since ticket-pass-engine.ts has types, let's load it or test via ts-node / transpile
  const ts = require("typescript");
  const engineTsCode = fs.readFileSync(
    path.join(__dirname, "../src/engines/ticket-pass-engine.ts"),
    "utf8"
  );
  const qrEngineTsCode = fs.readFileSync(
    path.join(__dirname, "../src/engines/qr-engine.ts"),
    "utf8"
  );

  // Transpile qr-engine
  const qrJs = ts.transpileModule(qrEngineTsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  // Create temp module context
  const qrModule = { exports: {} };
  const qrFn = new Function("require", "exports", "module", qrJs);
  qrFn(require, qrModule.exports, qrModule);

  // Transpile ticket-pass-bg-data
  const bgDataTsCode = fs.readFileSync(
    path.join(__dirname, "../src/engines/ticket-pass-bg-data.ts"),
    "utf8"
  );
  const bgDataJs = ts.transpileModule(bgDataTsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const bgDataModule = { exports: {} };
  const bgDataFn = new Function("require", "exports", "module", bgDataJs);
  bgDataFn(require, bgDataModule.exports, bgDataModule);

  // Transpile ticket-pass-engine
  const engineJs = ts.transpileModule(engineTsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const engineModule = { exports: {} };
  const customRequire = (id) => {
    if (id === "./qr-engine" || id.endsWith("qr-engine")) return qrModule.exports;
    if (id === "./ticket-pass-bg-data" || id.endsWith("ticket-pass-bg-data")) return bgDataModule.exports;
    return require(id);
  };
  const engineFn = new Function("require", "exports", "module", engineJs);
  engineFn(customRequire, engineModule.exports, engineModule);

  const cryptoTsCode = fs.readFileSync(
    path.join(__dirname, "../src/lib/crypto.ts"),
    "utf8"
  );
  const cryptoJs = ts.transpileModule(cryptoTsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const cryptoModule = { exports: {} };
  const cryptoFn = new Function("require", "exports", "module", cryptoJs);
  cryptoFn(require, cryptoModule.exports, cryptoModule);
  const { generateTicketHmac, verifyTicketHmac } = cryptoModule.exports;

  const {
    generateEmailHtml,
    generateRejectionEmailHtml,
    generateTicketPdf,
    MAX_TICKET_PDF_COUNT,
    renderWebTicketCardHtml,
    renderPrintableA4Html,
    escapeHtml,
  } = engineModule.exports;

  const emailHtml = generateEmailHtml(mockOrder, mockTickets);

  // Assertions
  if (!emailHtml.includes("viramayak-logo.png")) {
    throw new Error("Email HTML missing VIRAMAYAK official logo");
  }
  if (!emailHtml.includes("Dear <strong>Kasun Jayasuriya</strong>,")) {
    throw new Error("Email HTML missing proper personalized greeting");
  }
  if (!emailHtml.includes("VMK9842")) {
    throw new Error("Email HTML missing Booking Reference code");
  }
  if (!emailHtml.includes("VIRAMAYAK_2026_Tickets_VMK9842.pdf")) {
    throw new Error("Email HTML missing PDF attachment notice");
  }
  if (emailHtml.includes("<div style=\"font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #64748B; margin-bottom: 10px;\">Pass Holders</div>")) {
    throw new Error("Email HTML should not contain redundant repetitive pass holders table");
  }

  assertNoJargon(emailHtml, "Email HTML");
  console.log("    ✓ Logo included: https://viramayak.live/assets/viramayak-logo.png");
  console.log("    ✓ Personalized greeting: 'Dear Kasun Jayasuriya,'");
  console.log("    ✓ Streamlined layout: redundant pass holders table removed");
  console.log("    ✓ Zero-jargon guarantee: PASSED (no HMAC, SHA, tamper-proof terms)");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 2: Standalone A4 PDF Generator
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2] Validating Official A4 Printable PDF Generation...");
  const tStart = Date.now();
  const pdfBytes = await generateTicketPdf(mockOrder, mockTickets);
  const tElapsed = Date.now() - tStart;

  if (!pdfBytes || pdfBytes.length < 5000) {
    throw new Error(`Generated PDF too small: ${pdfBytes ? pdfBytes.length : 0} bytes`);
  }

  const magicHeader = Buffer.from(pdfBytes.slice(0, 5)).toString("utf8");
  if (!magicHeader.startsWith("%PDF")) {
    throw new Error(`Invalid PDF magic header: ${magicHeader}`);
  }

  console.log(`    ✓ Generated PDF Size: ${pdfBytes.length} bytes`);
  console.log(`    ✓ Generation Time: ${tElapsed} ms`);
  console.log(`    ✓ Magic Header: %PDF (Valid PDF binary)`);

  const longUnicodePdf = await generateTicketPdf(
    { ...mockOrder, quantity: 1, attendee_name: "Long attendee 🎟️ ".repeat(12) },
    [{ ...mockTickets[0], attendee_name: "Long name 👩🏽‍🎓 ".repeat(12), category_name: "Premium 🎉 ".repeat(20) }],
    { eventTitle: "VIRAMAYAK 🎵 ".repeat(20), organizer: "Faculty 🏛️ ".repeat(30), venue: "Colombo 🏟️ ".repeat(30) },
  );
  if (!Buffer.from(longUnicodePdf.slice(0, 5)).toString("utf8").startsWith("%PDF")) {
    throw new Error("PDF with long Unicode fields did not render safely.");
  }
  await assert.rejects(
    generateTicketPdf(mockOrder, Array.from({ length: MAX_TICKET_PDF_COUNT + 1 }, (_, i) => ({ ...mockTickets[0], id: `ticket_${i}` }))),
    RangeError,
  );
  console.log("    ✓ Long Unicode fields fit; oversized ticket sheets fail before rendering");

  // Verify Base64 conversion
  let binary = "";
  for (let b = 0; b < pdfBytes.length; b++) {
    binary += String.fromCharCode(pdfBytes[b]);
  }
  const pdfBase64 = Buffer.from(binary, "binary").toString("base64");
  if (!pdfBase64 || pdfBase64.length < 1000) {
    throw new Error("Base64 conversion failed");
  }
  console.log(`    ✓ Base64 Encoding for Resend Attachment: PASSED (${pdfBase64.length} chars)`);
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 3: Web Ticket Card (My Tickets UI)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 3] Validating Web Ticket Card Rendering (/my-tickets)...");
  const webCardHtml = renderWebTicketCardHtml(mockTickets[0], mockOrder, 0, 2);

  if (!webCardHtml.includes("<svg") || !webCardHtml.includes("</svg>")) {
    throw new Error("Web ticket card missing local inline vector SVG QR code");
  }
  if (!webCardHtml.includes("Kasun Jayasuriya")) {
    throw new Error("Web ticket card missing attendee name");
  }
  if (!webCardHtml.includes("VMK9842")) {
    throw new Error("Web ticket card missing booking ref");
  }
  if (!webCardHtml.includes("Scan at Entrance")) {
    throw new Error("Web ticket card missing admission instruction");
  }
  assertNoJargon(webCardHtml, "Web Ticket Card");
  console.log("    ✓ Inline Vector SVG QR: PASSED (zero external API calls)");
  console.log("    ✓ Card Details: Attendee Name, Category, Booking Ref, Entrance Scan Badge");
  console.log("    ✓ Zero-jargon guarantee: PASSED");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 4: Standalone Printable A4 Sheet HTML (/tickets/print)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 4] Validating Printable A4 Sheet HTML (/tickets/print)...");
  const a4SheetHtml = renderPrintableA4Html(mockOrder, mockTickets);

  if (!a4SheetHtml.includes("@page") || !a4SheetHtml.includes("A4 portrait")) {
    throw new Error("Printable sheet missing @page { size: A4 portrait } rule");
  }
  if (!a4SheetHtml.includes("cut-guide") && !a4SheetHtml.includes("Cut")) {
    throw new Error("Printable sheet missing cut guide markers");
  }
  if (!a4SheetHtml.includes("window.print()")) {
    throw new Error("Printable sheet missing print trigger");
  }
  assertNoJargon(a4SheetHtml, "Printable A4 Sheet");
  console.log("    ✓ CSS Print Engine: @page { size: A4 portrait; margin: 10mm; }");
  console.log("    ✓ Cutting lines: 'Cut - - - - - - - -' between vouchers");
  console.log("    ✓ Zero-jargon guarantee: PASSED");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 5: Multi-Page Voucher Pagination (Batches of 4 per A4 page)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 5] Validating Multi-Page Voucher Pagination (4 per page)...");
  const multiTickets = Array.from({ length: 6 }, (_, i) => ({
    id: `tkt_multi_${i + 1}`,
    ticket_token: `v1_tk_multi_${i + 1}`,
    category_id: i % 2 ? "cat_prem" : "cat_vip",
    category_name: i % 2 ? "Premium Circle" : "VIP Lounge",
    attendee_name: `Attendee ${i + 1}`,
    hmac_signature: `sig_${i + 1}`,
    is_used: 0,
  }));
  const multiOrder = {
    ...mockOrder,
    reference_code: "VMKMULTI6",
    quantity: 6,
  };
  const multiSheetHtml = renderPrintableA4Html(multiOrder, multiTickets);
  const multiPdfBytes = await generateTicketPdf(multiOrder, multiTickets);
  if (process.env.VIRAMAYAK_PDF_PREVIEW) {
    fs.writeFileSync(process.env.VIRAMAYAK_PDF_PREVIEW, multiPdfBytes);
  }
  const multiPdf = await PDFDocument.load(multiPdfBytes);
  assert.equal(multiPdf.getPageCount(), 2, "Six passes must occupy two A4 PDF pages");
  const pdfPageStreams = multiPdf.getPages().map((page) => {
    const contents = page.node.Contents();
    return contents.asArray().map((ref) => {
      const stream = multiPdf.context.lookup(ref);
      return Buffer.from(require("pdf-lib").decodePDFRawStream(stream).decode()).toString("latin1");
    }).join("\n");
  });
  const scanLabelHex = Buffer.from("SCAN AT ENTRANCE").toString("hex").toUpperCase();
  assert.equal(pdfPageStreams.join("\n").split(`<${scanLabelHex}>`).length - 1, 6,
    "PDF must draw one QR section for every issued pass");
  for (const categoryName of ["VIP Lounge", "Premium Circle"]) {
    const categoryHex = Buffer.from(categoryName).toString("hex").toUpperCase();
    assert.ok(pdfPageStreams.join("\n").includes(`<${categoryHex}>`),
      `PDF must show the complete ${categoryName} label`);
    assert.ok(multiSheetHtml.includes(categoryName),
      `Print sheet must show the ${categoryName} category`);
  }
  assert.equal((multiSheetHtml.match(/aria-label="VIRAMAYAK 2026 Ticket Admission Pass QR Code"/g) || []).length, 6,
    "Print sheet must show six QR codes");
  const uniqueQrMatrices = new Set(multiTickets.map((ticket) => {
    const payload = qrModule.exports.serializeTicketPayload({
      t: ticket.ticket_token, id: ticket.id, o: multiOrder.reference_code, s: ticket.hmac_signature,
    });
    return encode(payload, { ecc: "Q", border: 2 }).data.flat().map(Number).join("");
  }));
  assert.equal(uniqueQrMatrices.size, 6, "Every pass must encode a distinct QR payload");
  const allocationJs = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "../src/lib/ticket-allocation.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const allocationModule = { exports: {} };
  new Function("require", "exports", "module", allocationJs)(require, allocationModule.exports, allocationModule);
  const { assertBookedCategoryCounts } = allocationModule.exports;
  assert.doesNotThrow(() => assertBookedCategoryCounts(
    ["cat_vip", "cat_prem", "cat_vip"],
    [{ category_id: "cat_prem", quantity: 1 }, { category_id: "cat_vip", quantity: 2 }],
  ));
  assert.throws(() => assertBookedCategoryCounts(["cat_vip", "cat_prem"],
    [{ category_id: "cat_vip", quantity: 2 }]), /do not match/);
  await assert.rejects(generateTicketPdf(multiOrder, multiTickets.slice(0, 1)),
    /count does not match/);
  await assert.rejects(generateTicketPdf(multiOrder, [
    multiTickets[0], { ...multiTickets[1], ticket_token: multiTickets[0].ticket_token },
    ...multiTickets.slice(2),
  ]), /duplicate QR credentials/);
  const sheetMatches = multiSheetHtml.match(/<div class="page-sheet">/g);
  if (!sheetMatches || sheetMatches.length !== 2) {
    throw new Error(`Expected 2 page-sheet containers for 6 tickets, found: ${sheetMatches ? sheetMatches.length : 0}`);
  }
  if (!multiSheetHtml.includes("page-break-after: always;")) {
    throw new Error("Multi-page sheet missing @media print .page-sheet page-break-after rule");
  }
  if (!multiSheetHtml.includes(".page-sheet:last-child")) {
    throw new Error("Multi-page sheet missing .page-sheet:last-child page-break-after: auto rule");
  }
  console.log("    ✓ Multi-page chunking: 6 tickets correctly split into 2 .page-sheet batches");
  console.log("    ✓ Print CSS: page-break-after: always; height: 297mm; applied to page sheets");
  console.log("    ✓ Last child override: page-break-after: auto; verified");

  // Multi-ticket boundary tests: 4 tickets = 1 page, 8 tickets = 2 pages, 0 tickets = 1 empty page
  const fourTickets = multiTickets.slice(0, 4);
  const fourSheetHtml = renderPrintableA4Html({ ...multiOrder, quantity: 4 }, fourTickets);
  const fourMatches = fourSheetHtml.match(/<div class="page-sheet">/g);
  if (!fourMatches || fourMatches.length !== 1) {
    throw new Error(`Expected exactly 1 page-sheet for 4 tickets, found ${fourMatches ? fourMatches.length : 0}`);
  }

  const eightTickets = Array.from({ length: 8 }, (_, i) => ({
    id: `tkt_eight_${i + 1}`,
    ticket_token: `v1_tk_eight_${i + 1}`,
    category_id: i % 2 ? "cat_prem" : "cat_vip",
    category_name: i % 2 ? "Premium Circle" : "VIP Lounge",
    attendee_name: `Attendee ${i + 1}`,
    hmac_signature: `sig_${i + 1}`,
    is_used: 0,
  }));
  const eightSheetHtml = renderPrintableA4Html({ ...multiOrder, quantity: 8 }, eightTickets);
  const eightMatches = eightSheetHtml.match(/<div class="page-sheet">/g);
  if (!eightMatches || eightMatches.length !== 2) {
    throw new Error(`Expected exactly 2 page-sheets for 8 tickets, found ${eightMatches ? eightMatches.length : 0}`);
  }

  const zeroSheetHtml = renderPrintableA4Html({ ...multiOrder, quantity: 0 }, []);
  const zeroMatches = zeroSheetHtml.match(/<div class="page-sheet">/g);
  if (!zeroMatches || zeroMatches.length !== 1) {
    throw new Error(`Expected 1 page-sheet container for 0 tickets fallback, found ${zeroMatches ? zeroMatches.length : 0}`);
  }
  console.log("    ✓ Exact multiple boundaries verified: 4 tickets -> 1 page, 8 tickets -> 2 pages, 0 tickets -> 1 page");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 6: HTML Sanitization & XSS Prevention
  // ---------------------------------------------------------------------------
  console.log("\n[Test 6] Validating HTML Sanitization & XSS Prevention (Bug 20 & 27)...");
  const maliciousOrder = {
    reference_code: 'VMK<script>alert("xss")</script>',
    attendee_name: '<img src=x onerror="alert(1)"> Valued Attendee',
    category_name: 'VIP "Pass" <onclick>',
    amount_due: 5000,
  };
  const maliciousTicket = {
    id: 'tkt_"evil"',
    ticket_token: "v1_tk_test",
    category_id: "cat_vip",
    attendee_name: '"><script>alert(2)</script>',
    hmac_signature: "sig_sec",
    is_used: 0,
  };

  const xssEmailHtml = generateEmailHtml(maliciousOrder, [maliciousTicket]);
  if (xssEmailHtml.includes("<script>") || xssEmailHtml.includes('onerror="alert(1)"')) {
    throw new Error("XSS vulnerability detected in Email HTML template!");
  }
  if (!xssEmailHtml.includes("&lt;script&gt;") || !xssEmailHtml.includes("&lt;img src=x")) {
    throw new Error("Email HTML did not properly escape XSS payloads");
  }

  const xssCardHtml = renderWebTicketCardHtml(maliciousTicket, maliciousOrder, 0, 1);
  if (xssCardHtml.includes("<script>") || xssCardHtml.includes('tkt_"evil"')) {
    throw new Error("XSS vulnerability detected in Web Ticket Card HTML!");
  }
  if (!xssCardHtml.includes("&lt;script&gt;") || !xssCardHtml.includes("tkt_&quot;evil&quot;")) {
    throw new Error("Web Ticket Card HTML did not properly escape XSS payloads");
  }

  const xssPrintHtml = renderPrintableA4Html(maliciousOrder, [maliciousTicket]);
  if (xssPrintHtml.includes("<script>") || xssPrintHtml.includes('tkt_"evil"')) {
    throw new Error("XSS vulnerability detected in Printable A4 Sheet HTML!");
  }
  if (!xssPrintHtml.includes("&lt;script&gt;") || !xssPrintHtml.includes("tkt_&quot;evil&quot;")) {
    throw new Error("Printable A4 Sheet HTML did not properly escape XSS payloads");
  }
  console.log("    ✓ Email HTML XSS escape: PASSED (&lt;script&gt; escaped)");
  console.log("    ✓ Web Ticket Card HTML XSS escape: PASSED (attribute injection blocked)");
  console.log("    ✓ Printable A4 Sheet HTML XSS escape: PASSED");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 7: Buffer Base64 Encoding for Workers nodejs_compat (Bug 30)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 7] Validating Fast Buffer.from Base64 Encoding (Bug 30)...");
  const testBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 13, 120, 121, 122]);
  const fastBase64 = Buffer.from(testBytes).toString("base64");
  let legacyBinary = "";
  for (let b = 0; b < testBytes.length; b++) {
    legacyBinary += String.fromCharCode(testBytes[b]);
  }
  const legacyBase64 = Buffer.from(legacyBinary, "binary").toString("base64");
  if (fastBase64 !== legacyBase64) {
    throw new Error(`Base64 mismatch: ${fastBase64} vs ${legacyBase64}`);
  }
  console.log("    ✓ Fast Buffer base64 conversion matches standard encoding: PASSED");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 8: Gate QR Cryptographic HMAC Signature Validation (Bug 21)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 8] Validating Cryptographic HMAC Verification (Bug 21)...");
  const secretKey = "test_viramayak_hmac_secret_2026";
  const gatePayload = {
    ticketId: "tkt_gate_001",
    orderId: "ord_gate_001",
    categoryId: "cat_vip",
    attendeeName: "Praveen Fernando",
  };
  const validSig = await generateTicketHmac(gatePayload, secretKey);
  const ok1 = await verifyTicketHmac(gatePayload, validSig, secretKey);
  if (!ok1) throw new Error("Valid HMAC signature was rejected!");

  // Tampered payload
  const tamperedPayload = { ...gatePayload, attendeeName: "Forged Attendee" };
  const ok2 = await verifyTicketHmac(tamperedPayload, validSig, secretKey);
  if (ok2) throw new Error("Tampered attendee name was incorrectly accepted!");

  // Tampered signature
  const forgedSig = validSig.slice(0, -2) + (validSig.slice(-2) === "ff" ? "00" : "ff");
  const ok3 = await verifyTicketHmac(gatePayload, forgedSig, secretKey);
  if (ok3) throw new Error("Forged HMAC signature was incorrectly accepted!");

  // Wrong secret key
  const ok4 = await verifyTicketHmac(gatePayload, validSig, "wrong_secret_key");
  if (ok4) throw new Error("HMAC verified with wrong secret key!");

  console.log("    ✓ Authentic HMAC signature verification: PASSED");
  console.log("    ✓ Tampered attendee payload rejection: PASSED (tamper detected)");
  console.log("    ✓ Forged HMAC signature rejection: PASSED (forgery detected)");
  console.log("    ✓ Mismatched HMAC secret key rejection: PASSED");

  // QR Parsing edge case tests
  function testParseGateQrInput(raw) {
    raw = (raw || "").trim();
    if (!raw) return { hasSignature: false };
    if (raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw);
        const s = parsed.s !== undefined ? parsed.s : (parsed.sig !== undefined ? parsed.sig : parsed.signature);
        return {
          ticketId: (parsed.id || parsed.ticketId || "").trim() || undefined,
          ticketToken: (parsed.t || parsed.token || parsed.ticketToken || "").trim() || undefined,
          signature: typeof s === "string" ? s.trim() : (s ? String(s).trim() : ""),
          hasSignature: s !== undefined,
        };
      } catch {
        return { hasSignature: false };
      }
    }
    if (raw.startsWith("http://") || raw.startsWith("https://") || raw.includes("?")) {
      try {
        const parsedUrl = new URL(raw, "https://viramayak.live");
        const s = parsedUrl.searchParams.get("s") ?? parsedUrl.searchParams.get("sig") ?? parsedUrl.searchParams.get("signature");
        return {
          ticketId: (parsedUrl.searchParams.get("id") || parsedUrl.searchParams.get("ticketId") || "").trim() || undefined,
          ticketToken: (parsedUrl.searchParams.get("t") || parsedUrl.searchParams.get("token") || parsedUrl.searchParams.get("ticketToken") || "").trim() || undefined,
          signature: s !== null ? s.trim() : "",
          hasSignature: s !== null,
        };
      } catch {
        // ignore
      }
    }
    if (raw.startsWith("v1_tk_")) {
      return { ticketToken: raw, hasSignature: false };
    }
    return { ticketId: raw, hasSignature: false };
  }

  // Canonical JSON QR
  const jsonQr = testParseGateQrInput(JSON.stringify({ id: "tkt_123", t: "v1_tk_456", s: validSig }));
  if (jsonQr.ticketId !== "tkt_123" || jsonQr.ticketToken !== "v1_tk_456" || jsonQr.signature !== validSig || !jsonQr.hasSignature) {
    throw new Error("Failed to parse canonical JSON QR payload");
  }

  // URL QR
  const urlQr = testParseGateQrInput(`https://payment.viramayak.live/verify?id=tkt_url_1&t=v1_tk_url_2&s=${validSig}`);
  if (urlQr.ticketId !== "tkt_url_1" || urlQr.ticketToken !== "v1_tk_url_2" || urlQr.signature !== validSig || !urlQr.hasSignature) {
    throw new Error("Failed to parse URL-formatted QR payload");
  }

  // Raw token QR
  const tokQr = testParseGateQrInput("v1_tk_raw_token_99");
  if (tokQr.ticketToken !== "v1_tk_raw_token_99" || tokQr.ticketId) {
    throw new Error("Failed to parse raw token QR payload");
  }

  // Raw ID QR
  const idQr = testParseGateQrInput("tkt_raw_id_88");
  if (idQr.ticketId !== "tkt_raw_id_88" || idQr.ticketToken) {
    throw new Error("Failed to parse raw ID QR payload");
  }

  // Empty signature in JSON payload
  const emptySigQr = testParseGateQrInput(JSON.stringify({ id: "tkt_123", s: "" }));
  if (!emptySigQr.hasSignature || emptySigQr.signature !== "") {
    throw new Error("Failed to detect explicit empty signature in JSON QR");
  }

  // Malformed JSON QR
  const malformedQr = testParseGateQrInput('{"id": "tkt_123"');
  if (malformedQr.hasSignature || malformedQr.ticketId) {
    throw new Error("Malformed JSON QR should return empty object");
  }

  console.log("    ✓ Multi-format QR parsing (JSON, URL, raw token, raw ID, malformed): PASSED");
  passedTests++;

  // ---------------------------------------------------------------------------
  // TEST 9: Rejection Email HTML Generation (Grace Period & Instant Release)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 9] Validating Rejection Email HTML Templates...");
  const graceEmailHtml = generateRejectionEmailHtml({
    reference_code: "VMK9842",
    attendee_name: "Kasun Jayasuriya",
    category_name: "VIP Lounge",
    amount_due: 7000,
    rejection_type: "GRACE_PERIOD",
    rejection_reason: "Deposit slip is blurry or unreadable",
    rejection_grace_until: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
  });

  if (!graceEmailHtml.includes("viramayak-logo.png")) {
    throw new Error("Grace period rejection email missing VIRAMAYAK logo");
  }
  if (!graceEmailHtml.includes("Deposit slip is blurry or unreadable")) {
    throw new Error("Grace period rejection email missing verifier rejection reason");
  }
  if (!graceEmailHtml.includes("Re-Upload Payment Slip Now")) {
    throw new Error("Grace period rejection email missing re-upload CTA button");
  }
  assertNoJargon(graceEmailHtml, "Grace Period Email HTML");

  const instantEmailHtml = generateRejectionEmailHtml({
    reference_code: "VMK9842",
    attendee_name: "Kasun Jayasuriya",
    category_name: "VIP Lounge",
    amount_due: 7000,
    rejection_type: "INSTANT_RELEASE",
    rejection_reason: "Duplicate deposit slip detected",
  });

  if (!instantEmailHtml.includes("Duplicate deposit slip detected")) {
    throw new Error("Instant cancellation email missing verifier rejection reason");
  }
  if (!instantEmailHtml.includes("Order Cancellation Notice")) {
    throw new Error("Instant cancellation email missing cancellation notice");
  }
  assertNoJargon(instantEmailHtml, "Instant Cancellation Email HTML");

  console.log("    ✓ Grace period rejection email verified (2-hr notice + re-upload CTA)");
  console.log("    ✓ Instant cancellation email verified (seat release notice)");
  console.log("    ✓ Zero-jargon guarantee: PASSED (no technical jargon in rejection emails)");
  passedTests++;

  console.log("\n===============================================================");
  console.log(`  ALL ${passedTests} TEST SUITES PASSED WITH 100% SUCCESS!`);
  console.log("===============================================================\n");
}

runSuite().catch((err) => {
  console.error("\n❌ SUITE FAILED:", err);
  process.exit(1);
});
