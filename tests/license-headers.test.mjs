// SPDX-License-Identifier: MPL-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { addHeader, isAuthoredSource } = createRequire(import.meta.url)('../scripts/license-headers.cjs');

test('headers preserve executable and document preambles and are idempotent', () => {
  for (const [file, source, opening] of [
    ['tool.mjs', '#!/usr/bin/env node\nconsole.log(1);\n', '#!/usr/bin/env node\n// SPDX'],
    ['page.astro', '---\nconst title = "Hello";\n---\n<h1>{title}</h1>', '---\n// SPDX'],
    ['page.html', '<!doctype html>\n<html></html>', '<!doctype html>\n<!-- SPDX'],
    ['style.css', '@charset "UTF-8";\nbody {}', '@charset "UTF-8";\n/* SPDX'],
    ['script.ps1', 'param([string]$Name)\r\n', '# SPDX-License-Identifier: MPL-2.0\r\nparam'],
    ['schema.sql', 'CREATE TABLE example (id TEXT);', '-- SPDX'],
  ]) {
    const result = addHeader(source, file);
    assert.ok(result.startsWith(opening), file);
    assert.equal(addHeader(result, file), result, file);
  }
});

test('upstream notices, BOM, and generated source exclusions are preserved', () => {
  const upstream = '// SPDX-License-Identifier: Apache-2.0\nconst value = 1;';
  assert.equal(addHeader(upstream, 'upstream.js'), upstream);
  const copyright = '/* Copyright (c) Example; licensed under MIT */\nconst value = 1;';
  assert.equal(addHeader(copyright, 'upstream.js'), copyright);
  assert.ok(addHeader('\uFEFFconst value = 1;', 'file.js').startsWith('\uFEFF// SPDX'));
  for (const file of ['backend/viramayak-ops/worker-configuration.d.ts', 'src/lib/ticket-pass-bg-data.ts', 'backend/viramayak-ops/src/pos-html.ts', 'public/assets/event-website/bundle.css', 'apps/viramayak-website/public/souvenir/vendor/page-flip.browser.js']) {
    assert.equal(isAuthoredSource(file), false, file);
  }
  assert.equal(isAuthoredSource('src/scripts/tickets.ts'), true);
});
