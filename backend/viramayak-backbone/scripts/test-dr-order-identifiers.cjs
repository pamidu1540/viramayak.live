// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the actual recovery extractor without contacting Sheets or reading
// real backups. Include all currently generated storefront and POS ID forms.
const source = fs.readFileSync(path.join(__dirname, 'restore_from_dr_sheet.cjs'), 'utf8');
const extractionPattern = vm.runInNewContext(source.match(/sql\.match\((\/[^\n]+\/g)\)/)[1]);
const ids = ['ord_0123456789abcdef', 'ord_pos_0123456789abcdef', 'ord_pos_Legacy-id_123'];
const sql = ids.map(id => `INSERT INTO orders(id) VALUES('${id}');`).join('\n');
const extracted = Array.from(sql.match(extractionPattern) || [], value => value.replace(/'/g, ''));
assert.deepEqual(extracted, ids);
for (const file of [path.join(__dirname, '../src/lib/cloudflare.ts'), path.join(__dirname, '../../viramayak-ops/src/lib/cloudflare.ts')]) {
  if (!fs.existsSync(file)) continue;
  const module = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(output, { module, exports: module.exports });
  const { optionalSeatMetadata } = module.exports;
  for (const value of [undefined, null, '', 'null', 'malformed', '{}', 42]) {
    assert.deepEqual(Array.from(optionalSeatMetadata(value)), [], 'Missing/obsolete seat data must not break DR snapshots');
  }
  assert.deepEqual(Array.from(optionalSeatMetadata('["historical-label",null,12]')), ['historical-label']);
}
console.log('DR backup extraction includes ordinary, deterministic and POS order identifiers.');
