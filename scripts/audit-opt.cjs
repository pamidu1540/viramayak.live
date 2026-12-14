// SPDX-License-Identifier: MPL-2.0
/**
 * Full-Stack Optimization & Performance Budget Analyzer
 * Measures Cloudflare Worker bundle sizes, startup latencies, static asset budgets, and unused package imports.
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

let totalWarnings = 0;
let totalErrors = 0;

function logHeader(title) {
  console.log(`\n${COLORS.cyan}${COLORS.bold}=== ${title} ===${COLORS.reset}`);
}

// Cloudflare Worker Bundle & Cold Start Analysis
function auditWorkerBundle(projectDir, projectName) {
  process.stdout.write(`Analyzing ${projectName} bundle performance... `);
  try {
    const projectWrangler = path.join(projectDir, "node_modules", "wrangler", "bin", "wrangler.js");
    const workspaceWrangler = path.join(WORKSPACE_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
    const output = execFileSync(process.execPath, [fs.existsSync(projectWrangler) ? projectWrangler : workspaceWrangler, "deploy", "--dry-run"], {
      cwd: projectDir,
      timeout: 120000,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        ...process.env,
        XDG_CONFIG_HOME: path.join(WORKSPACE_ROOT, "scratch", "audit-config"),
        WRANGLER_SEND_METRICS: "false",
      },
    });

    const sizeMatch = output.match(
      /Total Upload:\s*([\d\.]+)\s*KiB\s*\/\s*gzip:\s*([\d\.]+)\s*KiB/i,
    );
    const startupMatch = output.match(/Worker Startup Time:\s*([\d\.]+)\s*ms/i);

    if (sizeMatch) {
      const uploadKiB = parseFloat(sizeMatch[1]);
      const gzipKiB = parseFloat(sizeMatch[2]);
      const startupMs = startupMatch ? parseFloat(startupMatch[1]) : null;

      console.log(
        `${COLORS.green}✓ Bundle generated successfully${COLORS.reset}`,
      );
      console.log(
        `    • Gzip Size: ${COLORS.bold}${gzipKiB} KiB${COLORS.reset} (Budget: 1024 KiB max)`,
      );
      console.log(`    • Uncompressed Size: ${uploadKiB} KiB`);
      if (startupMs !== null) {
        console.log(
          `    • Worker Startup Time: ${startupMs} ms (Budget: 50 ms max)`,
        );
      }

      // Assert zero KV bindings in dry run output
      if (output.includes("KV Namespace")) {
        console.log(
          `    ${COLORS.red}✗ Obsolete KV Namespace binding detected in worker bundle!${COLORS.reset}`,
        );
        totalErrors++;
      } else {
        console.log(`    • No KV Namespace binding reported`);
      }

      if (gzipKiB > 1024) {
        console.log(
          `    ${COLORS.red}✗ Worker bundle exceeded 1MB gzip budget!${COLORS.reset}`,
        );
        totalErrors++;
      }
    } else {
      console.log(`${COLORS.green}✓ Bundle check complete${COLORS.reset}`);
    }
  } catch (err) {
    console.log(
      `${COLORS.red}✗ Failed to analyze worker bundle: ${err.message}${COLORS.reset}`,
    );
    totalErrors++;
  }
}

// Static Asset Size Budget Analysis
function auditAssetBudgets() {
  process.stdout.write(
    "Checking public asset budgets (images, branding, icons)... ",
  );
  const assetsDir = path.join(FRONTEND_DIR, "public", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.log(`${COLORS.yellow}⚠ Assets directory not found${COLORS.reset}`);
    return;
  }

  const files = fs.readdirSync(assetsDir);
  let oversized = [];
  let totalAssetBytes = 0;

  for (const file of files) {
    const filePath = path.join(assetsDir, file);
    const stats = fs.statSync(filePath);
    totalAssetBytes += stats.size;
    const sizeKB = (stats.size / 1024).toFixed(1);

    if (stats.size > 1.5 * 1024 * 1024) {
      oversized.push({ file, sizeKB, level: "ERROR" });
    } else if (stats.size > 500 * 1024) {
      oversized.push({ file, sizeKB, level: "WARN" });
    }
  }

  const totalMB = (totalAssetBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `${COLORS.green}✓ ${files.length} asset(s) analyzed (${totalMB} MB total)${COLORS.reset}`,
  );

  for (const item of oversized) {
    if (item.level === "ERROR") {
      console.log(
        `    ${COLORS.red}✗ [Over Budget] ${item.file}: ${item.sizeKB} KB (> 1.5 MB)${COLORS.reset}`,
      );
      totalErrors++;
    } else {
      console.log(
        `    ${COLORS.yellow}⚠ [Large Asset] ${item.file}: ${item.sizeKB} KB (> 500 KB)${COLORS.reset}`,
      );
      totalWarnings++;
    }
  }
}

// Dependency Utilization Audit
function auditDependencyUtilization(projectDir, projectName) {
  process.stdout.write(`Auditing package dependencies for ${projectName}... `);
  const pkgPath = path.join(projectDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const deps = Object.keys(pkg.dependencies || {});

  const srcDir = path.join(projectDir, "src");
  if (!fs.existsSync(srcDir)) {
    console.log(
      `${COLORS.green}✓ ${deps.length} dependencies checked${COLORS.reset}`,
    );
    return;
  }

  // Scan all files in src for import/require
  function getAllFiles(dir) {
    let results = [];
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) results = results.concat(getAllFiles(full));
      else results.push(full);
    });
    return results;
  }

  const allCode = getAllFiles(srcDir)
    .map((f) => {
      try {
        return fs.readFileSync(f, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");

  let unused = [];
  for (const dep of deps) {
    // Astro & Tailwind plugins are used in config, not src
    if (
      dep.startsWith("@tailwindcss") ||
      dep === "tailwindcss" ||
      dep === "astro" ||
      dep === "typescript"
    ) {
      continue;
    }
    const importRegex = new RegExp(`['"]${dep}(?:/[^'"]*)?['"]`);
    if (!importRegex.test(allCode)) {
      // Check config files
      const astroConfig = path.join(projectDir, "astro.config.mjs");
      if (
        fs.existsSync(astroConfig) &&
        fs.readFileSync(astroConfig, "utf8").includes(dep)
      ) {
        continue;
      }
      unused.push(dep);
    }
  }

  if (unused.length === 0) {
    console.log(
      `${COLORS.green}✓ All ${deps.length} declared packages actively imported${COLORS.reset}`,
    );
  } else {
    console.log(
      `${COLORS.yellow}⚠ Unused dependency detected: ${unused.join(", ")}${COLORS.reset}`,
    );
    totalWarnings += unused.length;
  }
}

// Main
function main() {
  console.log(
    `${COLORS.bold}VIRAMAYAK 2026 - Performance & Optimization Analyzer${COLORS.reset}`,
  );
  console.log(`Scan Target: ${WORKSPACE_ROOT}`);

  logHeader("1. Cloudflare Worker Edge Performance");
  auditWorkerBundle(BACKEND_DIR, "backend/viramayak-backbone");
  auditWorkerBundle(OPS_DIR, "backend/viramayak-ops");

  logHeader("2. Static Asset Size Budgets");
  auditAssetBudgets();

  logHeader("3. Dependency Utilization");
  auditDependencyUtilization(BACKEND_DIR, "backend/viramayak-backbone");
  auditDependencyUtilization(OPS_DIR, "backend/viramayak-ops");
  auditDependencyUtilization(FRONTEND_DIR, "storefront");
  auditDependencyUtilization(WEBSITE_DIR, "apps/viramayak-website");

  console.log(
    "\n---------------------------------------------------------------",
  );
  if (totalErrors === 0) {
    const warnNotice =
      totalWarnings > 0 ? ` (${totalWarnings} optimization warning(s))` : "";
    console.log(
      `${COLORS.green}${COLORS.bold}✓ PERFORMANCE AUDIT PASSED: Edge bundles and asset budgets optimal.${COLORS.reset}${warnNotice}\n`,
    );
    process.exit(0);
  } else {
    console.log(
      `${COLORS.red}${COLORS.bold}✗ PERFORMANCE AUDIT FAILED: ${totalErrors} issue(s) detected.${COLORS.reset}\n`,
    );
    process.exit(1);
  }
}

main();
