// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Generate Sample PDF + Email Preview for Manual Inspection
 * Run: node scripts/generate-preview.cjs
 * Outputs:
 *   scripts/preview-email.html  → Open in browser to preview the email
 *   scripts/preview-tickets.pdf → Open in PDF viewer to check printable passes
 *   scripts/preview-print-a4.html → Open in browser, click Print to check print layout
 */

const fs = require("fs");
const path = require("path");
const ts = require("typescript");

// 1. Load & transpile the engines
function transpileTs(filePath) {
  const code = fs.readFileSync(filePath, "utf8");
  return ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

// qr-engine
const qrJs = transpileTs(path.join(__dirname, "../src/engines/qr-engine.ts"));
const qrModule = { exports: {} };
new Function("require", "exports", "module", qrJs)(require, qrModule.exports, qrModule);

// ticket-pass-engine imports this TypeScript module at runtime. Transpile it
// here too so the preview generator can load the same embedded pass artwork.
const bgDataJs = transpileTs(path.join(__dirname, "../src/engines/ticket-pass-bg-data.ts"));
const bgDataModule = { exports: {} };
new Function("require", "exports", "module", bgDataJs)(require, bgDataModule.exports, bgDataModule);

// ticket-pass-engine (patch require to redirect qr-engine import)
const engineJs = transpileTs(path.join(__dirname, "../src/engines/ticket-pass-engine.ts"));
const engineModule = { exports: {} };
const customRequire = (id) => {
  if (id.endsWith("qr-engine") || id === "./qr-engine") return qrModule.exports;
  if (id.endsWith("ticket-pass-bg-data") || id === "./ticket-pass-bg-data") return bgDataModule.exports;
  return require(id);
};
new Function("require", "exports", "module", engineJs)(customRequire, engineModule.exports, engineModule);

const { generateEmailHtml, generateTicketPdf, renderPrintableA4Html } = engineModule.exports;

// 2. Sanitized sample based on a production booking profile (4 passes).
// Values reflect a real approved booking's quantity, category, and pricing;
// seat labels, names, reference, and QR credentials below are preview-only.
const logoPath = path.join(__dirname, "../../../public/assets/viramayak-logo.png");
const logoPngBytes = fs.existsSync(logoPath) ? new Uint8Array(fs.readFileSync(logoPath)) : undefined;
if (logoPngBytes) {
  console.log(`  ✓ Logo loaded: ${logoPath} (${logoPngBytes.byteLength} bytes)`);
} else {
  console.warn(`  ⚠ Logo not found at ${logoPath} — PDF will use text fallback`);
}

const mockOrder = {
  reference_code: "SAMPLE-4PASS",
  attendee_name: "Sample Pass Holder 1",
  category_id: "cat_std",
  category_name: "Main Floor",
  quantity: 4,
  amount_due: 4000,
  created_at: new Date().toISOString(),
};

const mockTickets = [
  {
    id: "preview_ticket_1",
    ticket_token: "preview_token_1",
    category_id: "cat_std",
    price: 1000,
    attendee_name: "Sample Pass Holder 1",
    hmac_signature: "00000000000000000000000000000001",
    is_used: 0,
  },
  {
    id: "preview_ticket_2",
    ticket_token: "preview_token_2",
    category_id: "cat_std",
    price: 1000,
    attendee_name: "Sample Pass Holder 2",
    hmac_signature: "00000000000000000000000000000002",
    is_used: 0,
  },
  {
    id: "preview_ticket_3",
    ticket_token: "preview_token_3",
    category_id: "cat_std",
    price: 1000,
    attendee_name: "Sample Pass Holder 3",
    hmac_signature: "00000000000000000000000000000003",
    is_used: 0,
  },
  {
    id: "preview_ticket_4",
    ticket_token: "preview_token_4",
    category_id: "cat_std",
    price: 1000,
    attendee_name: "Sample Pass Holder 4",
    hmac_signature: "00000000000000000000000000000004",
    is_used: 0,
  },
];

// Use `--passes=10` to reproduce the partial-final-page layout in the supplied
// original 10-ticket PDFs, with production-derived category pricing and fake
// attendee and QR data. Defaults to the observed four-pass production profile.
const requestedCount = Number(
  process.argv.find((arg) => arg.startsWith("--passes="))?.split("=")[1] || 4,
);
if (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 100) {
  throw new RangeError("Preview pass count must be an integer from 1 to 100.");
}
const previewOrder = {
  ...mockOrder,
  reference_code: `SAMPLE-${requestedCount}PASS`,
  quantity: requestedCount,
  amount_due: requestedCount * 1000,
};
const previewTickets = Array.from({ length: requestedCount }, (_, index) => ({
  ...mockTickets[index % mockTickets.length],
  id: `preview_ticket_${index + 1}`,
  ticket_token: `preview_token_${index + 1}`,
  attendee_name: `Sample Pass Holder ${index + 1}`,
  seat_number: `WING-A-ROW-10-SEAT-${index + 1}`,
  hmac_signature: (index + 1).toString(16).padStart(32, "0"),
}));

// 3. Generate Email HTML Preview
console.log("Generating email HTML preview...");
const emailHtml = generateEmailHtml(previewOrder, previewTickets);
const emailOutputPath = path.join(__dirname, "preview-email.html");
fs.writeFileSync(emailOutputPath, emailHtml, "utf8");
console.log(`  ✓ Email preview: ${emailOutputPath}`);

// 4. Generate A4 PDF
async function generateAll() {
  console.log(`Generating A4 printable PDF (${requestedCount} passes)...`);
  const pdfBytes = await generateTicketPdf(previewOrder, previewTickets, { logoPngBytes });
  const pdfOutputPath = path.join(__dirname, "preview-tickets.pdf");
  fs.writeFileSync(pdfOutputPath, Buffer.from(pdfBytes));
  console.log(`  ✓ PDF preview: ${pdfOutputPath} (${pdfBytes.length} bytes)`);


  // 5. Generate Printable A4 Web Sheet HTML
  console.log("Generating printable A4 sheet HTML...");
  const a4Html = renderPrintableA4Html(previewOrder, previewTickets);
  const a4OutputPath = path.join(__dirname, "preview-print-a4.html");
  fs.writeFileSync(a4OutputPath, a4Html, "utf8");
  console.log(`  ✓ Print sheet preview: ${a4OutputPath}`);

  console.log("\n=== All preview files ready! ===");
  console.log(`  📧 Email:       scripts/preview-email.html`);
  console.log(`  📄 PDF:         scripts/preview-tickets.pdf`);
  console.log(`  🖨️  Print Sheet: scripts/preview-print-a4.html`);
}

generateAll().catch((err) => {
  console.error("Failed:", err);
  process.exit(1);
});
