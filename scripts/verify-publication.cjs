// SPDX-License-Identifier: MPL-2.0
/** Verify the committed publication tree rather than an unrelated working checkout. */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { scanText } = require('./review-public-source.cjs');
const { MEDIA_PATTERN } = require('./publication-media.cjs');
const { inlineHashes } = require('./publication-inline.cjs');

const ROOT = path.resolve(__dirname, '..');
const STATUS_PATH = 'docs/PUBLICATION_STATUS.md';
const MANIFEST_PATH = 'docs/PUBLICATION_MEDIA.json';
const LICENSED_BINARIES = new Map([
  ['mobile/viramayak-gatepass/source/app/src/main/res/font/cinzel.ttf', 'mobile/viramayak-gatepass/source/app/src/main/assets/licenses/cinzel-OFL.txt'],
  ['mobile/viramayak-gatepass/source/app/src/main/res/font/inter.ttf', 'mobile/viramayak-gatepass/source/app/src/main/assets/licenses/inter-OFL.txt'],
  ['mobile/viramayak-gatepass/source/gradle/wrapper/gradle-wrapper.jar', 'mobile/viramayak-gatepass/source/gradle/wrapper/gradle-wrapper.jar'],
]);
const GRADLE_WRAPPER_SHA256 = '3b8a25775a69158b5ad2b1d17a80a88dc7b40a352a73eb27d06c612a7ce68e98';

function gitAt(root, args, options = {}) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe'], ...options,
  });
}

function entriesAt(root, ref) {
  return gitAt(root, ['ls-tree', '-rz', ref]).split('\0').filter(Boolean).map(line => {
    const match = line.match(/^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]+)$/);
    if (!match || match[2] !== 'blob' || !['100644', '100755'].includes(match[1])) throw new Error('Unexpected tree entry type.');
    return { mode: match[1], sha: match[3], path: match[4] };
  });
}

function blobsAt(root, entries) {
  const hashes = [...new Set(entries.map(entry => entry.sha))];
  const bytes = gitAt(root, ['cat-file', '--batch'], { input: hashes.join('\n') + '\n', encoding: null });
  const blobs = new Map();
  let offset = 0;
  for (const sha of hashes) {
    const end = bytes.indexOf(10, offset);
    const header = bytes.subarray(offset, end).toString('utf8').split(' ');
    if (header[0] !== sha || header[1] !== 'blob' || !/^\d+$/.test(header[2])) throw new Error('Cannot read publication blobs.');
    const size = Number(header[2]);
    blobs.set(sha, bytes.subarray(end + 1, end + 1 + size));
    offset = end + size + 2;
  }
  return blobs;
}

function verifyPublication(root = ROOT, ref = 'refs/heads/public/clean-source', source = 'refs/heads/main') {
  if (!/^[a-zA-Z0-9_./-]+$/.test(ref) || !/^[a-zA-Z0-9_./-]+$/.test(source)) throw new Error('Invalid publication reference.');
  const commit = gitAt(root, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
  if (gitAt(root, ['rev-list', '--parents', '-n', '1', commit]).trim() !== commit) throw new Error('Publication history must contain one root commit.');
  const entries = entriesAt(root, ref), originals = entriesAt(root, source);
  const originalByPath = new Map(originals.map(entry => [entry.path, entry]));
  // Git's empty blob can also be an intentional .gitkeep, not original artwork.
  const emptyBlob = gitAt(root, ['hash-object', '--stdin'], { input: Buffer.alloc(0) }).trim();
  const originalsMedia = new Set(originals.filter(entry => entry.sha !== emptyBlob && (MEDIA_PATTERN.test(entry.path) || /\.pdf$/i.test(entry.path))).map(entry => entry.sha));
  const blobs = blobsAt(root, entries), byPath = new Map(entries.map(entry => [entry.path, entry]));
  const originalText = originals.filter(entry => !MEDIA_PATTERN.test(entry.path) && !/\.(?:pdf|ttf|jar)$/i.test(entry.path));
  const originalTextBlobs = blobsAt(root, originalText);
  const originalInline = new Set(originalText.flatMap(entry => inlineHashes(originalTextBlobs.get(entry.sha).toString('utf8'), entry.path)));
  const findings = [], replaced = [];
  for (const entry of entries) {
    const bytes = blobs.get(entry.sha);
    // Check complete blobs too; text conversion does not restrict the scan to filenames.
    findings.push(...scanText(entry.path, bytes.toString('utf8')));
    if (originalsMedia.has(entry.sha)) findings.push({ path: entry.path, type: 'original-media-blob-retained' });
    if (MEDIA_PATTERN.test(entry.path) || /\.pdf$/i.test(entry.path)) {
      if (entry.sha === originalByPath.get(entry.path)?.sha) findings.push({ path: entry.path, type: 'media-not-replaced' });
      replaced.push(entry.path);
    } else if (bytes.includes(0) || /\.(?:ttf|woff2?|jar|zip|exe|dll|bin)$/i.test(entry.path)) {
      const license = LICENSED_BINARIES.get(entry.path);
      if (!license || !byPath.has(license)) findings.push({ path: entry.path, type: 'unreviewed-binary' });
      else {
        if (entry.sha !== originalByPath.get(entry.path)?.sha) findings.push({ path: entry.path, type: 'licensed-binary-modified' });
        if (byPath.get(license).sha !== originalByPath.get(license)?.sha) findings.push({ path: license, type: 'license-modified' });
        if (/\.jar$/i.test(entry.path) && createHash('sha256').update(bytes).digest('hex') !== GRADLE_WRAPPER_SHA256) findings.push({ path: entry.path, type: 'wrapper-checksum-mismatch' });
      }
    } else {
      const text = bytes.toString('utf8');
      if (inlineHashes(text, entry.path).some(hash => originalInline.has(hash))) findings.push({ path: entry.path, type: 'original-inline-image-retained' });
    }
    if (/(?:^|\/)(?:\.env|\.dev\.vars)(?:\..+)?$/.test(entry.path) && !entry.path.endsWith('.example')) findings.push({ path: entry.path, type: 'environment-file' });
    if (/\.(?:jks|keystore|p12|pfx|apk|aab|sqlite3?|db)$/i.test(entry.path)) findings.push({ path: entry.path, type: 'private-artifact' });
  }
  for (const original of originals) if (!byPath.has(original.path)) findings.push({ path: original.path, type: 'source-file-removed' });
  if (!byPath.has(STATUS_PATH) || !byPath.has(MANIFEST_PATH)) findings.push({ path: STATUS_PATH, type: 'missing-publication-evidence' });
  if (byPath.has(MANIFEST_PATH)) {
    const manifest = JSON.parse(blobs.get(byPath.get(MANIFEST_PATH).sha).toString('utf8'));
    if (JSON.stringify(manifest.mediaPaths) !== JSON.stringify(replaced.sort())) findings.push({ path: MANIFEST_PATH, type: 'media-inventory-mismatch' });
  }
  return { branch: ref, commit, files: entries.length, replacedMedia: replaced.length, findings };
}

if (require.main === module) {
  try {
    const result = verifyPublication();
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.findings.length ? 1 : 0;
  } catch {
    console.error('Publication verification failed; inspect committed branch and source refs.');
    process.exitCode = 1;
  }
}

module.exports = { verifyPublication, entriesAt, blobsAt, gitAt, STATUS_PATH, MANIFEST_PATH, LICENSED_BINARIES };
