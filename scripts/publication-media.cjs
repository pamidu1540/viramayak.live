// SPDX-License-Identifier: MPL-2.0
/** Generate original geometric fixtures without redistributing event photographs or footage. */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');

const MEDIA_PATTERN = /\.(?:png|jpe?g|avif|webp|gif|ico|svg|mp4|webm|wav)$/i;
const cache = new Map();

function dimensions(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new Error('Unsupported media dimensions; inspect the publication asset.');
  }
  return { width, height };
}

function geometricSvg(width, height, transparent = false) {
  dimensions(width, height);
  // ViewBox coordinates keep the same original geometry at any requested size.
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#14242f" fill-opacity="${transparent ? '0' : '1'}"/><circle cx="900" cy="240" r="180" fill="#37636e"/><path d="M0 640L380 300L760 640L1200 440V800H0Z" fill="#24434f"/><rect x="80" y="650" width="430" height="5" fill="#92b4ba"/><text x="80" y="710" font-family="sans-serif" font-size="32" fill="#d7e4e8">DEMONSTRATION MEDIA</text></svg>`);
}

async function neutralPng(width = 1200, height = 800) {
  return sharp(geometricSvg(width, height)).png().toBuffer();
}

function ffmpeg(args, input, probeOnly = false) {
  const result = spawnSync(process.env.PUBLICATION_FFMPEG || 'ffmpeg', args, {
    input, encoding: null, maxBuffer: 128 * 1024 * 1024, timeout: 120000,
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.error) {
    // Header-only probing intentionally exits before consuming a large stdin.
    // Node reports that closed pipe as EOF on Windows and EPIPE on other hosts.
    const diagnostic = result.stderr?.toString('utf8') || '';
    const completedProbe = probeOnly && ['EOF', 'EPIPE'].includes(result.error.code)
      && result.status === 1 && /At least one output file must be specified/.test(diagnostic)
      && /^\s*Stream #\d+:\d+.*\bVideo:.*\b\d{2,5}x\d{2,5}\b/m.test(diagnostic);
    if (!completedProbe) {
      if (result.error.code === 'ENOENT') throw new Error('FFmpeg is required for publication video fixtures; set PUBLICATION_FFMPEG.');
      throw new Error(`Publication media tool failed (${result.error.code || 'PROCESS_ERROR'}).`);
    }
  }
  return result;
}

function videoDimensions(original) {
  // Inspect stream headers only. No source frame enters the generated fixture.
  const result = ffmpeg(['-hide_banner', '-i', 'pipe:0'], original, true);
  const info = result.stderr.toString('utf8');
  const stream = info.split(/\r?\n/).find(line => /^\s*Stream #\d+:\d+.*\bVideo:/.test(line)) || '';
  const match = stream.match(/\b(\d{2,5})x(\d{2,5})\b/);
  if (!match) throw new Error('Could not determine original video dimensions.');
  return dimensions(Number(match[1]), Number(match[2]));
}

function neutralVideo(extension, width, height) {
  dimensions(width, height);
  if (width % 2 || height % 2) throw new Error('Video dimensions must be even for the publication encoder.');
  const filter = `nullsrc=s=${width}x${height}:r=12:d=2,geq=lum='35+20*sin(2*PI*(X/W+T/2))':cb='120+10*sin(2*PI*Y/H)':cr=135`;
  const codec = extension === '.mp4'
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4']
    : ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '35', '-b:v', '0', '-f', 'webm'];
  const result = ffmpeg(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', filter,
    '-an', '-map_metadata', '-1', '-pix_fmt', 'yuv420p', '-threads', '2', ...codec, 'pipe:1']);
  if (result.status !== 0 || !result.stdout.length) throw new Error('Neutral publication video encoding failed.');
  return result.stdout;
}

async function neutralIco(original) {
  if (original.length < 6 || original.readUInt16LE(0) !== 0 || original.readUInt16LE(2) !== 1) throw new Error('Invalid source icon.');
  const count = original.readUInt16LE(4);
  if (count < 1 || count > 32 || original.length < 6 + count * 16) throw new Error('Invalid source icon directory.');
  const sizes = [...new Set(Array.from({ length: count }, (_, index) => original[6 + index * 16] || 256))];
  const images = await Promise.all(sizes.map(size => neutralPng(size, size)));
  const header = Buffer.alloc(6 + sizes.length * 16); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, index) => {
    const entry = 6 + index * 16;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(images[index].length, entry + 8); header.writeUInt32LE(offset, entry + 12);
    offset += images[index].length;
  });
  return Buffer.concat([header, ...images]);
}

function neutralWav() {
  const rate = 44100, count = Math.round(rate * 0.12), data = Buffer.alloc(count * 2), header = Buffer.alloc(44);
  for (let index = 0; index < count; index++) {
    const envelope = Math.sin(Math.PI * index / count) ** 2;
    data.writeInt16LE(Math.round(Math.sin(index / rate * 2 * Math.PI * 440) * envelope * 1500), index * 2);
  }
  header.write('RIFF'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function rasterMetadata(filename, original) {
  if (original.length === 0 && filename.replaceAll('\\', '/') === 'legacy/media/sith-pawura-originals/16.jpeg') {
    // This retained historical path is an empty original, not an image to decode.
    return { width: 1200, height: 800, hasAlpha: false };
  }
  try { return await sharp(original).metadata(); }
  catch {
    // Some imported Android resources were Latin-1 bytes written as UTF-8.
    // Recover dimensions only; generated media never includes their source pixels.
    const recovered = Buffer.from(original.toString('utf8'), 'latin1');
    try { return await sharp(recovered).metadata(); }
    catch {
      if (filename.replaceAll('\\', '/').endsWith('/src/test/screenshots/greeting.png') && recovered.subarray(0, 4).toString('hex') === '89504e47') {
        const header = recovered.indexOf(Buffer.from('IHDR'));
        if (header > 0 && header < 32 && recovered.length >= header + 12) {
          return { ...dimensions(recovered.readUInt32BE(header + 4), recovered.readUInt32BE(header + 8)), hasAlpha: false };
        }
      }
      throw new Error('Unsupported or damaged source image; review its publication dimensions.');
    }
  }
}

async function replacementFor(filename, original) {
  const extension = path.extname(filename).toLowerCase();
  if (!MEDIA_PATTERN.test(filename)) throw new Error('Unsupported publication media format.');
  if (!Buffer.isBuffer(original)) original = Buffer.from(original);
  if (extension === '.wav') return neutralWav();
  if (extension === '.ico') return neutralIco(original);
  if (extension === '.mp4' || extension === '.webm') {
    const { width, height } = videoDimensions(original), key = `${extension}:${width}:${height}`;
    if (!cache.has(key)) cache.set(key, neutralVideo(extension, width, height));
    return cache.get(key);
  }
  let metadata;
  if (extension === '.svg') {
    metadata = await sharp(original).metadata();
    return geometricSvg(metadata.width, metadata.height);
  }
  metadata = await rasterMetadata(filename, original);
  const { width, height } = dimensions(metadata.width, metadata.height);
  const format = extension === '.jpg' || extension === '.jpeg' ? 'jpeg' : extension.slice(1);
  const key = `${format}:${width}:${height}:${Boolean(metadata.hasAlpha)}`;
  if (!cache.has(key)) {
    const pending = sharp(geometricSvg(width, height, metadata.hasAlpha)).toFormat(format).toBuffer();
    cache.set(key, pending);
  }
  return cache.get(key);
}

module.exports = { MEDIA_PATTERN, replacementFor, neutralPng, geometricSvg, neutralWav, videoDimensions };
