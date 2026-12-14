// SPDX-License-Identifier: MPL-2.0
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'ticket-summary');
const target = path.join(root, 'backend/viramayak-ops/src');
const files = [
  ['worker/summary.mjs', 'lib/summary-collector.mjs'],
  ['public/app.js', 'summary-client.js'],
  ['public/index.html', 'summary.html'],
  ['public/styles.css', 'summary-styles.css'],
];
for (const [from, to] of files) {
  const data = fs.readFileSync(path.join(source, from));
  const destination = path.join(target, to);
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(destination) || !data.equals(fs.readFileSync(destination))) throw Error('Summary parity mismatch: ' + to);
  } else fs.writeFileSync(destination, data);
}
console.log('Summary collector and assets ' + (process.argv.includes('--check') ? 'match.' : 'synchronized.'));
