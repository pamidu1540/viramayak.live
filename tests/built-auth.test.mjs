// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import guard from '../scripts/check-built-auth.cjs';

test('deployment rejects a bundle with missing, placeholder, or wrong-instance Clerk configuration', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'built-auth-'));
  const assets = path.join(folder, '_astro');
  mkdirSync(assets);
  try {
    for (const text of ['', 'pk_live_REPLACE_WITH_CLERK_PUBLISHABLE_KEY', 'pk_live_' + Buffer.from('wrong.example$').toString('base64')]) {
      writeFileSync(path.join(assets, 'client.js'), text);
      assert.throws(() => guard.checkBuiltAuth(folder), /Deployment blocked/);
    }
    writeFileSync(path.join(assets, 'client.js'), 'pk_live_' + Buffer.from('clerk.viramayak.live$').toString('base64'));
    assert.doesNotThrow(() => guard.checkBuiltAuth(folder));
  } finally {
    rmSync(folder, { recursive: true });
  }
});
