// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { MEDIA_PATTERN, replacementFor, neutralPng, neutralWav, videoDimensions } = require('../scripts/publication-media.cjs');

test('publication images retain dimensions and supported format without source metadata', async () => {
  for (const extension of ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif']) {
    const format = ['jpg', 'jpeg'].includes(extension) ? 'jpeg' : extension;
    const original = await sharp({ create: { width: 80, height: 60, channels: 4, background: '#bc4444' } })
      .withExif({ IFD0: { Artist: 'Private source metadata' } }).toFormat(format).toBuffer();
    const output = await replacementFor(`fixture.${extension}`, original);
    const info = await sharp(output).metadata();
    assert.equal(info.width, 80); assert.equal(info.height, 60);
    assert.equal(info.exif, undefined); assert.equal(info.xmp, undefined);
    assert.notDeepEqual(output, original);
  }
});

test('publication SVG is self-contained geometric markup', async () => {
  const original = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><text>Private original</text></svg>');
  const output = await replacementFor('example.svg', original);
  const info = await sharp(output).metadata();
  assert.equal(info.width, 64); assert.equal(info.height, 48);
  assert.match(output.toString(), /DEMONSTRATION MEDIA/);
  assert.doesNotMatch(output.toString(), /Private original|href=|script/);
});

test('damaged historical resources have explicit bounded publication replacements', async () => {
  const original = await sharp({ create: { width: 72, height: 72, channels: 3, background: '#bc4444' } }).webp().toBuffer();
  const encoded = Buffer.from(original.toString('latin1'), 'utf8');
  const replacement = await replacementFor('mobile/mipmap-hdpi/ic_launcher.webp', encoded);
  assert.equal((await sharp(replacement).metadata()).width, 72);
  const empty = await replacementFor('legacy/media/sith-pawura-originals/16.jpeg', Buffer.alloc(0));
  assert.equal((await sharp(empty).metadata()).width, 1200);
  await assert.rejects(replacementFor('unknown.jpeg', Buffer.alloc(0)), /Unsupported or damaged/);
});

test('publication icon keeps directory sizes and contains independently decodable PNG images', async () => {
  const png = await neutralPng(16, 16), header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4); header[6] = header[7] = 16;
  header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12); header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
  const output = await replacementFor('favicon.ico', Buffer.concat([header, png]));
  assert.equal(output.readUInt16LE(4), 1);
  const metadata = await sharp(output.subarray(output.readUInt32LE(18))).metadata();
  assert.equal(metadata.width, 16); assert.equal(metadata.height, 16);
  await assert.rejects(replacementFor('invalid.ico', Buffer.alloc(3)), /Invalid source icon/);
});

test('publication sound is valid bounded PCM audio synthesized without source bytes', () => {
  const audio = neutralWav();
  assert.equal(audio.subarray(0, 4).toString(), 'RIFF');
  assert.equal(audio.subarray(8, 12).toString(), 'WAVE');
  assert.equal(audio.readUInt32LE(24), 44100);
  assert.equal(audio.readUInt32LE(40), audio.length - 44);
  assert.ok(audio.length > 1000 && audio.length < 20000);
});

test('media formats are explicit and unsupported files fail closed', async () => {
  assert.ok(MEDIA_PATTERN.test('sound.wav')); assert.ok(MEDIA_PATTERN.test('video.MP4'));
  assert.ok(!MEDIA_PATTERN.test('font.ttf'));
  await assert.rejects(replacementFor('example.psd', Buffer.alloc(2)), /Unsupported publication media/);
});

test('publication MP4 and WebM preserve stream dimensions and contain generated footage', {
  skip: !process.env.PUBLICATION_FFMPEG && 'Set PUBLICATION_FFMPEG to exercise video encoders.',
}, async () => {
  assert.throws(() => videoDimensions(Buffer.alloc(16 * 1024 * 1024)), /Could not determine|Publication media tool failed/);
  for (const extension of ['mp4', 'webm']) {
    const codec = extension === 'mp4'
      ? ['-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4']
      : ['-c:v', 'libvpx-vp9', '-f', 'webm'];
    const original = spawnSync(process.env.PUBLICATION_FFMPEG, ['-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=red:s=64x48:r=12:d=0.25', '-an', '-threads', '1', ...codec, 'pipe:1'],
    { maxBuffer: 8 * 1024 * 1024, timeout: 30000 });
    assert.equal(original.status, 0);
    // A header-only FFmpeg process exits before all large stdin bytes are read.
    // EOF/EPIPE from that intentional early close must not masquerade as a missing binary.
    const largeInput = Buffer.concat([original.stdout, Buffer.alloc(16 * 1024 * 1024)]);
    assert.deepEqual(videoDimensions(largeInput), { width: 64, height: 48 });
    const output = await replacementFor(`fixture.${extension}`, original.stdout);
    assert.deepEqual(videoDimensions(output), { width: 64, height: 48 });
    assert.notDeepEqual(output, original.stdout);
  }
});
