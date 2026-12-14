// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PDFDocument, PDFName, decodePDFRawStream } = require('pdf-lib');
const { demonstrationPdf, preparePublication, PDF_PATHS } = require('../scripts/prepare-publication.cjs');
const { verifyPublication, STATUS_PATH, MANIFEST_PATH } = require('../scripts/verify-publication.cjs');
const sharp = require('sharp');
const { inlineImages, replaceInlineImages } = require('../scripts/publication-inline.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publication-test-'));
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git(['init', '--quiet', '-b', 'main']);
  git(['config', 'user.name', 'Test fixture']);
  git(['config', 'user.email', 'fixture@example.com']);
  git(['config', 'core.autocrlf', 'false']);
  git(['config', 'core.hooksPath', path.join(root, 'no-hooks')]);
  for (const name of PDF_PATHS) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), '%PDF-original-fixture');
  }
  fs.writeFileSync(path.join(root, 'README.md'), 'Synthetic source fixture\n');
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'Fixture source']);
  return { root, git, close: () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('publication-test-'));
    fs.rmSync(root, { recursive: true, force: true });
  } };
}

test('demonstration PDF is one readable neutral page with deliberate metadata', async () => {
  const pdf = await PDFDocument.load(await demonstrationPdf());
  assert.equal(pdf.getPageCount(), 1);
  assert.equal(pdf.getAuthor(), 'VIRAMAYAK demonstration');
  assert.equal(pdf.getTitle(), 'VIRAMAYAK - Demonstration souvenir');
  assert.equal(pdf.getCreationDate().toISOString(), '2000-01-01T00:00:00.000Z');
  const page = pdf.getPage(0);
  assert.equal(page.getWidth(), 595.28);
  const streams = page.node.lookup(PDFName.of('Contents'));
  const decoded = Buffer.from(decodePDFRawStream(streams.lookup(0)).decode()).toString('utf8');
  // Text is hex-encoded by pdf-lib; check the actual page drawing stream.
  assert.ok(decoded.includes(Buffer.from('DEMONSTRATION SOUVENIR').toString('hex').toUpperCase()));
  assert.ok(decoded.includes(Buffer.from('It is not the original event souvenir.').toString('hex').toUpperCase()));
});

test('inline SVG replacement handles spaces and mixed quotes while generated type abbreviations remain examples', async () => {
  const original = `<link href="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiIgdmlld0JveD0iMCAwIDEyMDAgODAwIj48cmVjdCB3aWR0aD0iMTIwMCIgaGVpZ2h0PSI4MDAiIGZpbGw9IiMxNDI0MmYiIGZpbGwtb3BhY2l0eT0iMSIvPjxjaXJjbGUgY3g9IjkwMCIgY3k9IjI0MCIgcj0iMTgwIiBmaWxsPSIjMzc2MzZlIi8+PHBhdGggZD0iTTAgNjQwTDM4MCAzMDBMNzYwIDY0MEwxMjAwIDQ0MFY4MDBIMFoiIGZpbGw9IiMyNDQzNGYiLz48cmVjdCB4PSI4MCIgeT0iNjUwIiB3aWR0aD0iNDMwIiBoZWlnaHQ9IjUiIGZpbGw9IiM5MmI0YmEiLz48dGV4dCB4PSI4MCIgeT0iNzEwIiBmb250LWZhbWlseT0ic2Fucy1zZXJpZiIgZm9udC1zaXplPSIzMiIgZmlsbD0iI2Q3ZTRlOCI+REVNT05TVFJBVElPTiBNRURJQTwvdGV4dD48L3N2Zz4=">`;
  const result = await replaceInlineImages('public/index.html', original);
  assert.equal(result.count, 1);
  assert.ok(!result.text.includes("fill='red'"));
  const svg = inlineImages(result.text)[0];
  const metadata = await sharp(svg.bytes).metadata();
  assert.equal(metadata.width, 32); assert.equal(metadata.height, 32);
  const example = 'image uri with data (e.g. data:' + 'image/jpeg;base64,/9j/...).';
  const generated = await replaceInlineImages('backend/worker-configuration.d.ts', example);
  assert.equal(generated.count, 0); assert.equal(generated.text, example);
  await assert.rejects(replaceInlineImages('public/real.html', example));
});

test('publication uses one root commit, substitutes reviewed media and preserves main/index/files', async () => {
  const f = fixture();
  try {
    const main = f.git(['rev-parse', 'main']);
    const index = f.git(['write-tree']);
    const result = await preparePublication(f.root);
    assert.equal(f.git(['rev-list', '--count', result.commit]), '1');
    assert.equal(f.git(['rev-list', '--parents', '-n', '1', result.commit]), result.commit);
    assert.equal(f.git(['rev-parse', 'main']), main);
    assert.equal(f.git(['branch', '--show-current']), 'main');
    assert.equal(f.git(['write-tree']), index);
    assert.equal(f.git(['status', '--porcelain']), '');
    assert.equal(f.git(['show', `${result.commit}:README.md`]), 'Synthetic source fixture');
    assert.deepEqual(f.git(['diff', '--name-only', main, result.commit]).split('\n'), [...PDF_PATHS, STATUS_PATH, MANIFEST_PATH].sort());
    assert.deepEqual(verifyPublication(f.root).findings, []);
    assert.equal(f.git(['show', `${result.commit}:README.md`]), f.git(['show', 'main:README.md']));
    assert.equal(f.git(['show', '-s', '--format=%ae', result.commit]), 'maintainer@example.com');
    assert.equal(fs.readFileSync(path.join(f.root, PDF_PATHS[0]), 'utf8'), '%PDF-original-fixture');
    const again = await preparePublication(f.root);
    assert.equal(f.git(['rev-parse', 'public/clean-source']), again.commit);
    assert.equal(f.git(['rev-list', '--count', again.commit]), '1');
  } finally { f.close(); }
});

test('publication replaces referenced files and embedded images without retaining original blobs', async () => {
  const f = fixture();
  try {
    const png = await sharp({ create: { width: 20, height: 30, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const jpg = await sharp(png).jpeg().toBuffer();
    fs.mkdirSync(path.join(f.root, 'assets'));
    fs.writeFileSync(path.join(f.root, 'assets', 'portrait.png'), png);
    const inline = `export const image = "data:image/png;base64,${png.toString('base64')}";`;
    fs.writeFileSync(path.join(f.root, 'inline.ts'), inline);
    // JPEG larger than the raw-image threshold exercises code expecting embedJpg.
    const large = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#ff0000' } }).jpeg({ quality: 100 }).toBuffer();
    fs.writeFileSync(path.join(f.root, 'raw.ts'), `export const image = "${Buffer.concat([large, Buffer.alloc(2048)]).toString('base64')}";`);
    f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Synthetic media fixture']);
    const result = await preparePublication(f.root);
    assert.deepEqual(verifyPublication(f.root).findings, []);
    const candidate = execFileSync('git', ['-C', f.root, 'show', `${result.commit}:assets/portrait.png`]);
    const metadata = await sharp(candidate).metadata();
    assert.equal(metadata.width, 20); assert.equal(metadata.height, 30);
    assert.notDeepEqual(candidate, png);
    assert.ok(!f.git(['show', `${result.commit}:inline.ts`]).includes(png.toString('base64')));
    assert.ok(f.git(['show', `${result.commit}:inline.ts`]).includes('data:image/png;base64,'));
    assert.ok(!f.git(['show', `${result.commit}:raw.ts`]).includes(large.toString('base64')));
    assert.equal(fs.readFileSync(path.join(f.root, 'inline.ts'), 'utf8'), inline);
    assert.equal(jpg[0], 255);
    // Restoring an original under a different path must also be rejected.
    f.git(['branch', 'bad-publication', result.commit]);
    f.git(['checkout', '--quiet', 'bad-publication']);
    fs.writeFileSync(path.join(f.root, 'assets', 'copied.png'), png);
    f.git(['add', '.']); f.git(['commit', '--quiet', '--amend', '--no-edit']);
    assert.ok(verifyPublication(f.root, 'bad-publication').findings.some(finding => finding.type === 'original-media-blob-retained'));
  } finally { f.close(); }
});

test('publication rejects dirty, non-main and unexpected PDF sources', async () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'pending.txt'), 'Synthetic pending change');
    await assert.rejects(preparePublication(f.root), /pending source changes/);
    fs.unlinkSync(path.join(f.root, 'pending.txt'));
    f.git(['checkout', '--quiet', '-b', 'other']);
    await assert.rejects(preparePublication(f.root), /main checkout/);
    f.git(['checkout', '--quiet', 'main']);
    fs.writeFileSync(path.join(f.root, 'extra.pdf'), 'Synthetic extra PDF');
    f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Unexpected fixture document']);
    await assert.rejects(preparePublication(f.root), /Unexpected PDF inventory/);
  } finally { f.close(); }
});

test('publication refuses current source credential findings', async () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'fixture.js'), ['sk', 'live', 'a'.repeat(32)].join('_'));
    f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Synthetic finding fixture']);
    await assert.rejects(preparePublication(f.root), /source review has findings/);
    assert.throws(() => f.git(['rev-parse', '--verify', 'public/clean-source']));
  } finally { f.close(); }
});

test('publication refuses unknown binaries and a forged approved build-tool binary', async () => {
  for (const filename of ['unreviewed.bin', 'mobile/viramayak-gatepass/source/gradle/wrapper/gradle-wrapper.jar']) {
    const f = fixture();
    try {
      fs.mkdirSync(path.dirname(path.join(f.root, filename)), { recursive: true });
      fs.writeFileSync(path.join(f.root, filename), Buffer.from([0, 1, 2, 3]));
      f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Synthetic unreviewed binary']);
      await assert.rejects(preparePublication(f.root), /Publication tree verification/);
      assert.throws(() => f.git(['rev-parse', '--verify', 'public/clean-source']));
    } finally { f.close(); }
  }
});

test('empty original media is replaced while an empty Git placeholder is preserved', async () => {
  const f = fixture();
  try {
    fs.mkdirSync(path.join(f.root, 'legacy/media/sith-pawura-originals'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'legacy/media/sith-pawura-originals/16.jpeg'), '');
    fs.writeFileSync(path.join(f.root, '.gitkeep'), '');
    f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Synthetic empty original']);
    const result = await preparePublication(f.root);
    assert.deepEqual(verifyPublication(f.root).findings, []);
    assert.equal(f.git(['show', `${result.commit}:.gitkeep`]), '');
    assert.notEqual(f.git(['rev-parse', `${result.commit}:legacy/media/sith-pawura-originals/16.jpeg`]), f.git(['hash-object', '--stdin']));
  } finally { f.close(); }
});

test('publication verifier rejects changed retained fonts and removed font license evidence', async () => {
  const f = fixture();
  const font = 'mobile/viramayak-gatepass/source/app/src/main/res/font/cinzel.ttf';
  const license = 'mobile/viramayak-gatepass/source/app/src/main/assets/licenses/cinzel-OFL.txt';
  try {
    for (const filename of [font, license]) fs.mkdirSync(path.dirname(path.join(f.root, filename)), { recursive: true });
    fs.writeFileSync(path.join(f.root, font), Buffer.from([0, 1, 2]));
    fs.writeFileSync(path.join(f.root, license), 'Synthetic license fixture');
    f.git(['add', '.']); f.git(['commit', '--quiet', '-m', 'Synthetic licensed binary']);
    const result = await preparePublication(f.root);
    assert.deepEqual(verifyPublication(f.root).findings, []);
    f.git(['checkout', '--quiet', '-b', 'bad-font', result.commit]);
    fs.writeFileSync(path.join(f.root, font), Buffer.from([0, 1, 3]));
    f.git(['add', '.']); f.git(['commit', '--quiet', '--amend', '--no-edit']);
    assert.ok(verifyPublication(f.root, 'bad-font').findings.some(finding => finding.type === 'licensed-binary-modified'));
    fs.unlinkSync(path.join(f.root, license));
    f.git(['add', '.']); f.git(['commit', '--quiet', '--amend', '--no-edit']);
    assert.ok(verifyPublication(f.root, 'bad-font').findings.some(finding => finding.type === 'unreviewed-binary'));
  } finally { f.close(); }
});
