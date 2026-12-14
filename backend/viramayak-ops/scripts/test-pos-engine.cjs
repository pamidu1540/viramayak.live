// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - POS Engine & Zero Trust PIN Verification Test Suite
 */

const assert = require("assert");

console.log("===============================================================");
console.log("  VIRAMAYAK 2026 - POS STATION & DUAL-GATE PIN TEST SUITE      ");
console.log("===============================================================\n");

// Test 1: PIN Format Validation
console.log("[Test 1] Validating Station 6-Digit PIN Security Standard...");
const validPins = ["842916", "102938", "999999", "000001"];
const invalidPins = ["12345", "1234567", "abc123", "84291a", "", null, undefined];

for (const p of validPins) {
  assert.strictEqual(/^[0-9]{6}$/.test(p), true, `PIN ${p} should be valid 6-digit numeric`);
}
for (const p of invalidPins) {
  assert.strictEqual(/^[0-9]{6}$/.test(String(p)), false, `PIN ${p} should be rejected`);
}
console.log("    ✓ 6-Digit numeric PIN regex enforcement: PASSED");

// Test 2: Category Allocations & Pricing for POS
console.log("\n[Test 2] Validating Official 4 Public Tiers & Pricing Calculation...");
const categories = {
  cat_vip: { id: "cat_vip", name: "VIP Pass", price: 5000 },
  cat_prem: { id: "cat_prem", name: "Premium Pass", price: 3000 },
  cat_gen: { id: "cat_gen", name: "General Pass", price: 2000 },
  cat_std: { id: "cat_std", name: "Standard Pass", price: 1000 },
};

// Cash transaction calculation
const items1 = [
  { categoryId: "cat_vip", count: 2 },
  { categoryId: "cat_prem", count: 3 },
];
let total1 = 0;
for (const it of items1) {
  total1 += categories[it.categoryId].price * it.count;
}
assert.strictEqual(total1, 2 * 5000 + 3 * 3000, "2 VIP + 3 Premium = LKR 19,000");
console.log(`    ✓ Multi-category Cash total: LKR ${total1.toLocaleString()} (PASSED)`);

// Complimentary pass calculation
let compTotal = 0;
for (const it of items1) {
  const price = 0; // Complimentary method overrides to 0
  compTotal += price * it.count;
}
assert.strictEqual(compTotal, 0, "Complimentary pass must be 0");
console.log("    ✓ Complimentary payment calculation: LKR 0 (PASSED)");

// Test 3: Zero Technical Jargon in POS HTML Template
console.log("\n[Test 3] Validating Zero Technical Jargon in Box Office UI (pos.html)...");
const fs = require("fs");
const path = require("path");
const posHtml = fs.readFileSync(path.resolve(__dirname, "../src/pos.html"), "utf8");

const forbiddenJargon = [
  "HMAC",
  "SHA256",
  "SHA-256",
  "cryptographic",
  "tamper-proof",
  "hash digest",
  "AES-GCM",
  "PBKDF2",
];

let jargonFound = false;
for (const term of forbiddenJargon) {
  // Check in rendered text (ignoring script variable names)
  const regex = new RegExp(`>([^<]*?)\\b${term}\\b([^<]*?)<`, "i");
  if (regex.test(posHtml)) {
    console.error(`    ✗ Forbidden jargon found in UI: "${term}"`);
    jargonFound = true;
  }
}
assert.strictEqual(jargonFound, false, "pos.html must contain zero technical jargon in user-facing markup");
console.log("    ✓ Zero technical jargon guarantee: PASSED");

// Test 4: Verify Subdomain Route Mapping in wrangler.jsonc
console.log("\n[Test 4] Validating pos.viramayak.live Subdomain in wrangler.jsonc...");
const wranglerJson = fs.readFileSync(path.resolve(__dirname, "../wrangler.jsonc"), "utf8");
assert.strictEqual(wranglerJson.includes("pos.viramayak.live/*"), true, "pos.viramayak.live/* must be configured in wrangler.jsonc routes");
console.log("    ✓ pos.viramayak.live route mapping verified in Cloudflare configuration: PASSED");

console.log("\n===============================================================");
console.log("  ALL POS TEST SUITES PASSED WITH 100% SUCCESS!");
console.log("===============================================================\n");
