// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const { scanText } = createRequire(import.meta.url)('../scripts/review-public-source.cjs');

test('public source findings identify location without disclosing credential values', () => {
  const token = ['sk', 'live', 'a'.repeat(32)].join('_');
  const findings = scanText('fixture.js', `// fixture\nconst key = "${token}";`);
  assert.deepEqual(findings, [{ path: 'fixture.js', line: 2, type: 'clerk-secret' }]);
  assert.equal(JSON.stringify(findings).includes(token), false);
});

test('public source scan accepts environment lookups and replacement examples', () => {
  assert.deepEqual(scanText('fixture.js', 'process.env.CLERK_SECRET_KEY;\nsk_live_REPLACE_ME'), []);
});

test('publication rejects monitoring tokens without returning the captured value', () => {
  const token = ['hbp', 'Z'.repeat(32)].join('_');
  const input = `const monitoring = "${token}";\nconst DATADOG_API_KEY = "${'a'.repeat(32)}";`;
  const findings = scanText('monitoring.js', input);
  assert.deepEqual(findings.map(item => item.type), ['honeybadger-project-token', 'datadog-key-literal']);
  assert.equal(JSON.stringify(findings).includes(token), false);
  assert.equal(JSON.stringify(findings).includes('a'.repeat(32)), false);
});
