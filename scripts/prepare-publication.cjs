// SPDX-License-Identifier: MPL-2.0
/** Build a local publication commit without exposing the preserved project history. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { review } = require('./review-public-source.cjs');
const { MEDIA_PATTERN, replacementFor } = require('./publication-media.cjs');
const { replaceInlineImages } = require('./publication-inline.cjs');
const { entriesAt, blobsAt, verifyPublication, STATUS_PATH, MANIFEST_PATH } = require('./verify-publication.cjs');

const ROOT = path.resolve(__dirname, '..');
const TARGET = 'refs/heads/public/clean-source';
const PDF_PATHS = [
  'apps/viramayak-website/public/assets/beta-20261129/souvenir/assets/pdf/viramayak-2026-souvenir-booklet.pdf',
  'apps/viramayak-website/public/assets/beta-20261129/souvenir/assets/pdf/viramayak-souvenir-source.pdf',
  'apps/viramayak-website/public/souvenir/assets/pdf/viramayak-2026-e-souvenir.pdf',
  'public/assets/event-website/souvenir/viramayak-2026-souvenir-booklet.pdf',
].sort();

async function demonstrationPdf() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('VIRAMAYAK - Demonstration souvenir');
  pdf.setSubject('Neutral example for the public source project');
  pdf.setAuthor('VIRAMAYAK demonstration');
  pdf.setCreator('VIRAMAYAK publication preparation');
  pdf.setProducer('VIRAMAYAK publication preparation');
  pdf.setCreationDate(new Date('2000-01-01T00:00:00Z'));
  pdf.setModificationDate(new Date('2000-01-01T00:00:00Z'));
  const page = pdf.addPage([595.28, 841.89]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawRectangle({ x: 44, y: 678, width: 507, height: 5, color: rgb(0.18, 0.37, 0.42) });
  page.drawText('VIRAMAYAK', { x: 44, y: 738, size: 28, font: bold });
  page.drawText('DEMONSTRATION SOUVENIR', { x: 44, y: 703, size: 17, font: bold });
  const lines = [
    'This one-page example accompanies the public source project.',
    'It demonstrates the PDF download and souvenir viewer features.',
    '',
    'It is not the original event souvenir.',
    'Original documents remain in the private project archive.',
    '',
    'No participant records, personal contacts or payment details',
    'are included in this demonstration document.',
  ];
  lines.forEach((line, index) => page.drawText(line, {
    x: 44, y: 638 - index * 23, size: 12, font: regular,
  }));
  page.drawText('PUBLIC SOURCE EXAMPLE  /  1', { x: 44, y: 46, size: 9, font: regular });
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

async function preparePublication(root = ROOT) {
  for (const name of ['GIT_INDEX_FILE', 'GIT_DIR', 'GIT_WORK_TREE']) {
    if (process.env[name]) throw new Error(`Unset ${name} before preparing publication.`);
  }
  const git = (args, options = {}) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000,
    stdio: ['pipe', 'pipe', 'pipe'], ...options,
  }).trim();
  const clean = () => {
    if (git(['status', '--porcelain', '--untracked-files=normal'])) {
      throw new Error('Commit or remove pending source changes before preparing publication.');
    }
  };
  if (git(['branch', '--show-current']) !== 'main') throw new Error('Run from the main checkout.');
  clean();
  const baseline = git(['rev-parse', 'refs/heads/main']);
  const baselineTree = git(['rev-parse', `${baseline}^{tree}`]);
  if (git(['rev-parse', 'HEAD']) !== baseline) throw new Error('HEAD must match committed main.');
  const pdfPaths = git(['ls-tree', '-r', '--name-only', baseline]).split('\n').filter(name => /\.pdf$/i.test(name)).sort();
  if (JSON.stringify(pdfPaths) !== JSON.stringify(PDF_PATHS)) throw new Error('Unexpected PDF inventory; review publication replacements.');
  if (git(['worktree', 'list', '--porcelain']).split('\n').includes(`branch ${TARGET}`)) {
    throw new Error('The publication branch is checked out; release that worktree first.');
  }
  if (review(root).findings.length) throw new Error('Public source review has findings; resolve them first.');
  const oldResult = spawnSync('git', ['-C', root, 'rev-parse', '--verify', TARGET], { encoding: 'utf8', timeout: 30000 });
  if (oldResult.error || ![0, 128].includes(oldResult.status)) throw new Error('Cannot inspect publication branch.');
  const previous = oldResult.status === 0 ? oldResult.stdout.trim() : '0'.repeat(baseline.length);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'viramayak-publication-'));
  const env = {
    ...process.env, GIT_INDEX_FILE: path.join(temporary, 'index'),
    GIT_AUTHOR_NAME: 'VIRAMAYAK project', GIT_AUTHOR_EMAIL: 'maintainer@example.com',
    GIT_COMMITTER_NAME: 'VIRAMAYAK project', GIT_COMMITTER_EMAIL: 'maintainer@example.com',
  };
  try {
    git(['read-tree', baselineTree], { env });
    const entries = entriesAt(root, baseline), originals = blobsAt(root, entries);
    const replacedPaths = [], mediaPaths = [], inlinePaths = [];
    const pdf = await demonstrationPdf();
    const stage = (name, content, mode = '100644') => {
      const blob = git(['hash-object', '-w', '--stdin'], { input: content, env });
      git(['update-index', '--add', '--cacheinfo', `${mode},${blob},${name}`], { env });
      replacedPaths.push(name);
    };
    for (const entry of entries) {
      const bytes = originals.get(entry.sha);
      if (/\.pdf$/i.test(entry.path)) {
        stage(entry.path, pdf, entry.mode); mediaPaths.push(entry.path);
      } else if (MEDIA_PATTERN.test(entry.path)) {
        try { stage(entry.path, await replacementFor(entry.path, bytes), entry.mode); mediaPaths.push(entry.path); }
        catch { throw new Error(`Publication media replacement failed at ${entry.path}`); }
      } else if (!bytes.includes(0)) {
        let result;
        try { result = await replaceInlineImages(entry.path, bytes.toString('utf8')); }
        catch { throw new Error(`Publication inline replacement failed at ${entry.path}`); }
        if (result.count) { stage(entry.path, Buffer.from(result.text), entry.mode); inlinePaths.push(entry.path); }
      }
    }
    stage(MANIFEST_PATH, Buffer.from(JSON.stringify({
      schemaVersion: 1, sourceCommit: baseline,
      mediaPaths: mediaPaths.sort(), inlinePaths: inlinePaths.sort(),
      retainedLicensedBinaries: [
        'mobile/viramayak-gatepass/source/app/src/main/res/font/cinzel.ttf',
        'mobile/viramayak-gatepass/source/app/src/main/res/font/inter.ttf',
        'mobile/viramayak-gatepass/source/gradle/wrapper/gradle-wrapper.jar',
      ],
    }, null, 2) + '\n'));
    stage(STATUS_PATH, Buffer.from('# Publication candidate\n\n'
      + 'This tree contains the production application sources with fresh Git history. Original event photos, artist and sponsor artwork, souvenir PDFs, videos, audio and embedded image payloads have been replaced with generated neutral demonstration assets at the existing paths. Application features are retained; these assets do not represent the original event presentation.\n\n'
      + 'The private main tree retains the originals. Publication preparation never contacts providers, changes production services, publishes this branch or changes repository visibility. The media manifest lists substitutions and retained licensed font/build-tool assets.\n\n'
      + 'The candidate source has been checked for configured credential signatures and private artifacts, and original media blobs are excluded from its reachable tree. These checks do not establish whether an old provider credential has been revoked. Provider rotation is a separate account-security responsibility and must not be represented as completed without provider-side evidence.\n\n'
      + 'Publish only this reviewed root commit or its source archive. Existing private repository branches, tags, backups and local ignored files are outside this candidate and must remain private.\n'));
    const tree = git(['write-tree'], { env });
    const changes = git(['diff', '--name-status', baselineTree, tree]).split('\n');
    const expected = replacedPaths.sort().map(name => `${entries.some(entry => entry.path === name) ? 'M' : 'A'}\t${name}`);
    if (JSON.stringify(changes) !== JSON.stringify(expected)) {
      throw new Error('Publication tree differs from the generated replacement manifest.');
    }
    const commit = git(['commit-tree', tree, '-m', 'Prepare demonstration sources for public review'], { env });
    if (git(['rev-list', '--count', commit]) !== '1' || git(['rev-list', '--parents', '-n', '1', commit]) !== commit) {
      throw new Error('Publication commit must have no history.');
    }
    const checked = verifyPublication(root, commit, baseline);
    if (checked.findings.length) throw new Error('Publication tree verification found retained originals or private artifacts.');
    clean();
    if (git(['branch', '--show-current']) !== 'main' || git(['rev-parse', 'refs/heads/main']) !== baseline || git(['rev-parse', 'HEAD']) !== baseline) {
      throw new Error('Main changed during preparation; retry after review.');
    }
    // Atomically verify main and replace only the local publication branch.
    git(['update-ref', '--stdin'], { input: `start\nverify refs/heads/main ${baseline}\nupdate ${TARGET} ${commit} ${previous}\nprepare\ncommit\n` });
    return { branch: 'public/clean-source', commit, sourceCommit: baseline, replacedPaths: replacedPaths.sort() };
  } finally {
    // Only delete the checked temporary directory created by this invocation.
    if (path.dirname(temporary) !== path.resolve(os.tmpdir()) || !path.basename(temporary).startsWith('viramayak-publication-')) {
      throw new Error('Unexpected temporary index location; cleanup refused.');
    }
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length !== 2) {
    console.error('Usage: node scripts/prepare-publication.cjs (fixed local main -> public/clean-source)');
    process.exitCode = 1;
  } else preparePublication().then(result => {
    console.log(`Prepared local ${result.branch}: ${result.commit}`);
    console.log(`Generated media, inline artwork and status replacements: ${result.replacedPaths.length}`);
  }).catch(error => {
    // Git errors can contain source text or environment details; never dump them.
    console.error(error.stderr ? 'Publication Git operation failed; source and remote history were not replaced.' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { demonstrationPdf, preparePublication, PDF_PATHS };
