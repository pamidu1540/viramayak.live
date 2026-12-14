// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('deployment status distinguishes unknown history, deployed dirty source, and later changes', () => {
  const workspace = mkdtempSync(path.join(tmpdir(), 'deployment-status-'));
  const root = path.join(workspace, 'project');
  const repo = path.join(root, 'apps', 'viramayak-website');
  const scripts = path.join(root, 'scripts');
  const run = (program, args) => {
    const result = spawnSync(program, args, { cwd: repo, encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  try {
    mkdirSync(scripts, { recursive: true });
    mkdirSync(path.join(repo, 'src'), { recursive: true });
    copyFileSync(new URL('../scripts/deploy-stack.ps1', import.meta.url), path.join(scripts, 'deploy-stack.ps1'));
    writeFileSync(path.join(repo, '.gitignore'), '.deploy-state/\n.deploy-*/\n');
    writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const value = 1;');
    run('git', ['init', '--quiet']);
    const status = () => JSON.parse(run('pwsh', ['-NoProfile', '-File', path.join(scripts, 'deploy-stack.ps1'), '-Action', 'status']));
    const initial = status();
    assert.equal(initial.deployment, 'UNVERIFIED_HISTORY');
    assert.ok(initial.gitChanges > 0);
    mkdirSync(path.join(repo, '.deploy-state'));
    writeFileSync(path.join(repo, '.deploy-state', 'production.json'), JSON.stringify({
      sourceHash: initial.sourceHash, deploymentId: 'fixture-only', deployedAt: new Date().toISOString(),
    }));
    assert.equal(status().deployment, 'MATCHES_LAST_RECORDED_DEPLOYMENT');
    mkdirSync(path.join(repo, '.deploy-old'));
    writeFileSync(path.join(repo, '.deploy-old', 'temp.txt'), 'temporary build');
    assert.equal(status().deployment, 'MATCHES_LAST_RECORDED_DEPLOYMENT');
    writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const value = 2;');
    assert.equal(status().deployment, 'SOURCE_CHANGED_SINCE_RECORDED_DEPLOYMENT');
    assert.equal(status().remote, 'not queried');
  } finally { rmSync(workspace, { recursive: true, force: true }); }
});
