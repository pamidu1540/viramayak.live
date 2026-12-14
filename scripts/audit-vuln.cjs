// SPDX-License-Identifier: MPL-2.0
/**
 * Full-Stack Vulnerability & Security Scanner
 * Audits dependency CVEs, scans for hardcoded secrets, and verifies HTTP security headers.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(WORKSPACE_ROOT, "backend", "viramayak-backbone");
const OPS_DIR = path.join(WORKSPACE_ROOT, "backend", "viramayak-ops");
const FRONTEND_DIR = WORKSPACE_ROOT;
const WEBSITE_DIR = path.join(WORKSPACE_ROOT, "apps", "viramayak-website");

const COLORS = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
};

let totalIssues = 0;

function logHeader(title) {
  console.log(`\n${COLORS.cyan}${COLORS.bold}=== ${title} ===${COLORS.reset}`);
}

// Dependency CVE Audit
function auditDependencies(projectDir, projectName) {
  process.stdout.write(`Scanning ${projectName} dependencies for CVEs... `);
  const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  const usesPnpm = fs.existsSync(path.join(projectDir, "pnpm-lock.yaml"));
  let stdout;
  try {
    stdout = execFileSync(usesPnpm ? "pwsh" : process.execPath,
      usesPnpm ? ["-NoProfile", "-Command", "pnpm.cmd audit --json"] : [npmCli, "audit", "--json"], {
      cwd: projectDir,
      timeout: 120000,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
    });
  } catch (err) {
    stdout = err.stdout;
  }
  let report;
  try {
    report = JSON.parse(stdout || "");
  } catch {
    report = null;
  }
  if (!report?.metadata?.vulnerabilities) {
    console.log(`${COLORS.red}✗ npm audit could not produce a vulnerability report${COLORS.reset}`);
    if (report?.error?.code) console.log(`    npm error: ${report.error.code}`);
    totalIssues++;
    return;
  }
  const vulns = report.metadata.vulnerabilities;
  const total = (vulns.critical || 0) + (vulns.high || 0) + (vulns.moderate || 0) + (vulns.low || 0);
  console.log(`${total ? COLORS.yellow : COLORS.green}${total} vulnerability(ies) found${COLORS.reset}`);
  if (total) console.log(`    Critical: ${vulns.critical || 0} | High: ${vulns.high || 0} | Moderate: ${vulns.moderate || 0} | Low: ${vulns.low || 0}`);
  totalIssues += (vulns.critical || 0) + (vulns.high || 0);
}

// Secret & Credential Scanner
const { review: reviewPublicSource } = require("./review-public-source.cjs");

function scanLocalCredentialFiles() {
  const findings = [];
  const mobileSource = path.join(WORKSPACE_ROOT, "mobile", "viramayak-gatepass", "source");
  const projectDirs = [FRONTEND_DIR, BACKEND_DIR, OPS_DIR, WEBSITE_DIR, mobileSource];
  for (const dir of projectDirs) {
    for (const name of [".dev.vars", ".env"]) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (match && /(?:SECRET|TOKEN|PASSWORD|PIN|PRIVATE|API_KEY)/i.test(match[1]) && line.split("=").slice(1).join("=").trim()) {
          findings.push({ file: path.relative(WORKSPACE_ROOT, file), line: index + 1, rule: `Plaintext local credential (${match[1]})` });
        }
      });
    }
  }
  const signingKey = path.join(mobileSource, "my-upload-key.jks");
  if (fs.existsSync(signingKey)) findings.push({ file: path.relative(WORKSPACE_ROOT, signingKey), line: 0, rule: "Signing keystore in project directory" });
  return findings;
}

// Security Headers Verification
function auditSecurityHeaders(projectDir, projectName) {
  process.stdout.write(`Checking Edge HTTP security headers for ${projectName}... `);
  const indexPath = path.join(projectDir, "src", "index.ts");
  if (!fs.existsSync(indexPath)) {
    console.log(
      `${COLORS.red}✗ Missing entry point: ${projectName}/src/index.ts${COLORS.reset}`,
    );
    totalIssues++;
    return;
  }

  const content = fs.readFileSync(indexPath, "utf8");
  const requiredHeaders = [
    { name: "X-Frame-Options", value: "DENY" },
    { name: "X-Content-Type-Options", value: "nosniff" },
    { name: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];

  let missing = [];
  for (const header of requiredHeaders) {
    if (!content.includes(header.name) || !content.includes(header.value)) {
      missing.push(header.name);
    }
  }

  if (missing.length === 0) {
    console.log(
      `${COLORS.green}✓ All standard edge security headers configured${COLORS.reset}`,
    );
  } else {
    console.log(
      `${COLORS.red}✗ Missing security headers: ${missing.join(", ")}${COLORS.reset}`,
    );
    totalIssues += missing.length;
  }
}

// Main Runner
function main() {
  console.log(
    `${COLORS.bold}VIRAMAYAK 2026 - Vulnerability & Security Scanner${COLORS.reset}`,
  );
  console.log(`Scan Target: ${WORKSPACE_ROOT}`);

  logHeader("1. Dependency Vulnerability Audit");
  auditDependencies(BACKEND_DIR, "backend/viramayak-backbone");
  auditDependencies(OPS_DIR, "backend/viramayak-ops");
  auditDependencies(FRONTEND_DIR, "storefront");
  auditDependencies(WEBSITE_DIR, "apps/viramayak-website");

  logHeader("2. Hardcoded Secret & Credential Scan");
  process.stdout.write(
    "Scanning publishable files for configured credential signatures... ",
  );
  const secretFindings = [
    ...scanLocalCredentialFiles(),
    ...reviewPublicSource().findings.map(f => ({ file: f.path, line: f.line, rule: f.type })),
  ];

  if (secretFindings.length === 0) {
    console.log(
      `${COLORS.green}✓ No matches from configured credential checks${COLORS.reset}`,
    );
  } else {
    console.log(
      `${COLORS.red}✗ ${secretFindings.length} hardcoded secret(s) found!${COLORS.reset}`,
    );
    secretFindings.forEach((f) => {
      console.log(
        `    ${COLORS.red}• [${f.rule}]${COLORS.reset} ${f.file}:${f.line}`,
      );
    });
    totalIssues += secretFindings.length;
  }

  logHeader("3. HTTP Security Headers Check");
  auditSecurityHeaders(BACKEND_DIR, "backend/viramayak-backbone");
  auditSecurityHeaders(OPS_DIR, "backend/viramayak-ops");

  console.log(
    "\n---------------------------------------------------------------",
  );
  if (totalIssues === 0) {
    console.log(
      `${COLORS.green}${COLORS.bold}✓ SECURITY AUDIT PASSED: configured checks reported no high/critical advisories or credential findings.${COLORS.reset}\n`,
    );
    process.exit(0);
  } else {
    console.log(
      `${COLORS.red}${COLORS.bold}✗ SECURITY AUDIT FAILED: ${totalIssues} issue(s) detected.${COLORS.reset}\n`,
    );
    process.exit(1);
  }
}

main();
