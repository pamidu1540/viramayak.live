// SPDX-License-Identifier: MPL-2.0
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const extensions = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.astro', '.css', '.sql', '.ps1', '.html', '.kt', '.kts']);

// These files retain upstream notices or inherit the source licensing as generated output.
function isAuthoredSource(file) {
  return extensions.has(path.posix.extname(file))
    && !file.includes('/vendor/')
    && !file.endsWith('/page-flip.browser.js')
    && !file.endsWith('/st-page-flip.browser.js')
    && !file.endsWith('/worker-configuration.d.ts')
    && !file.endsWith('/ticket-pass-bg-data.ts')
    && !/^backend\/viramayak-ops\/src\/(?:cockpit-(?:html|client-bundle|css-bundle)|pos-html|summary-html)\.ts$/.test(file)
    && !/^public\/assets\/event-website\//.test(file)
    && !/^(?:src\/lib|backend\/viramayak-ops\/src|ticket-summary\/worker)\/maintenance-page\.(?:ts|mjs)$/.test(file)
    && file !== 'public/maintenance/503.html';
}

function addHeader(source, file) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = source.slice(bom.length);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  // Existing licenses must be reviewed rather than silently relicensed.
  const prefix = text.slice(0, 2048);
  if (/SPDX-License-Identifier:|copyright\s*(?:\(c\)|©)|licensed under/i.test(prefix)) return source;
  const ext = path.posix.extname(file);
  const notice = 'SPDX-License-Identifier: MPL-2.0';
  if (ext === '.astro') {
    if (/^---\r?\n/.test(text)) return bom + text.replace(/^(---\r?\n)/, `$1// ${notice}${newline}`);
    return bom + `<!-- ${notice} -->${newline}` + text;
  }
  if (ext === '.html') {
    // Keep the doctype first, which preserves standards-mode rendering.
    if (/^<!doctype[^>]*>\r?\n/i.test(text)) return bom + text.replace(/^(<!doctype[^>]*>\r?\n)/i, `$1<!-- ${notice} -->${newline}`);
    return bom + `<!-- ${notice} -->${newline}` + text;
  }
  const comment = ext === '.css' ? `/* ${notice} */` : ext === '.sql' ? `-- ${notice}` : ext === '.ps1' ? `# ${notice}` : `// ${notice}`;
  if (text.startsWith('#!')) return bom + text.replace(/^(#![^\r\n]*(?:\r?\n|$))/, `$1${comment}${newline}`);
  // CSS @charset is required to occupy the first position if present.
  if (ext === '.css' && /^@charset [^;]+;\r?\n/.test(text)) return bom + text.replace(/^(@charset [^;]+;\r?\n)/, `$1${comment}${newline}`);
  return bom + comment + newline + text;
}

function main() {
  const root = path.resolve(__dirname, '..');
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const missing = [];
  for (const file of files.filter(isAuthoredSource)) {
    const absolute = path.join(root, file);
    const before = fs.readFileSync(absolute, 'utf8');
    const after = addHeader(before, file);
    if (before === after) continue;
    missing.push(file);
    if (process.argv.includes('--write')) fs.writeFileSync(absolute, after);
  }
  console.log(`${missing.length} authored source files ${process.argv.includes('--write') ? 'updated' : 'need license headers'}.`);
  if (!process.argv.includes('--write') && missing.length) {
    console.error(missing.join('\n'));
    process.exitCode = 1;
  }
}

module.exports = { addHeader, isAuthoredSource };
if (require.main === module) main();
