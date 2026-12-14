// SPDX-License-Identifier: MPL-2.0
/** Inventory publishable files and report credential signatures without their values. */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['clerk-secret', /\bsk_(?:live|test)_[A-Za-z0-9]{24,}\b/],
  ['cloudflare-credential', /\bcf(?:oat|ort)_[A-Za-z0-9_.-]{30,}\b/],
  ['resend-key', /\bre_[A-Za-z0-9]{24,}\b/],
  ['google-api-key', /\bAIzaSy[A-Za-z0-9_-]{33}\b/],
  ['honeybadger-project-token', /\bhbp_[A-Za-z0-9]{20,}\b/],
  ['datadog-key-literal', /(?:datadog[_-]?(?:api[_-]?)?key|dd[_-]api[_-]key)["']?\s*[:=]\s*["'][a-f0-9]{32}["']/i],
  ['telegram-token', /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/],
  ['aws-access-key', /\bAKIA[A-Z0-9]{16}\b/],
];
const BINARY = /\.(?:pdf|apk|aab|png|jpe?g|avif|webp|mp4|webm|ico|jar|gif|woff2?|ttf|zip)$/i;

function scanText(file, text) {
  const findings = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    for (const [type, pattern] of RULES) {
      if (pattern.test(line)) findings.push({ path: file, line: index + 1, type });
    }
  }
  return findings;
}

function review(root = ROOT) {
  // Git's inventory excludes ignored local credentials, dependencies and build output.
  const names = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean);
  const files = [], findings = [];
  for (const name of [...new Set(names)].sort()) {
    const absolute = path.join(root, name);
    if (!fs.existsSync(absolute)) continue;
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      files.push({ path: name, kind: 'symlink', bytes: stat.size });
      continue;
    }
    if (!stat.isFile()) continue;
    const buffer = fs.readFileSync(absolute);
    const kind = BINARY.test(name) || buffer.includes(0) ? 'binary' : 'text';
    files.push({ path: name, kind, bytes: stat.size });
    if (kind === 'text') findings.push(...scanText(name, buffer.toString('utf8')));
    if (/(?:^|\/)(?:\.env|\.dev\.vars)(?:\..+)?$/.test(name) && !name.endsWith('.example')) {
      findings.push({ path: name, line: 0, type: 'environment-file-in-public-inventory' });
    }
    if (/\.(?:jks|keystore|p12|pfx|apk|aab|sqlite3?|db)$/i.test(name)) {
      findings.push({ path: name, line: 0, type: 'private-or-release-artifact' });
    }
  }
  return { scope: 'tracked and nonignored working-tree files; Git history and binary contents require separate review', files, findings };
}

if (require.main === module) {
  try {
    const result = review();
    if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`Public source inventory: ${result.files.length} files; ${result.files.filter(file => file.kind === 'text').length} text; ${result.files.filter(file => file.kind === 'binary').length} binary.`);
      console.log(result.scope);
      for (const finding of result.findings) console.log(`${finding.path}:${finding.line}: ${finding.type}`);
      console.log(`${result.findings.length} configured credential/artifact findings.`);
    }
    process.exitCode = result.findings.length ? 1 : 0;
  } catch {
    console.error('Public source review failed. Run from a readable Git checkout.');
    process.exitCode = 1;
  }
}

module.exports = { scanText, review };
