// SPDX-License-Identifier: MPL-2.0
/** Substitute embedded image artwork without changing its consuming API or format. */
const { replacementFor } = require('./publication-media.cjs');
const { createHash } = require('node:crypto');

function imageExtension(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.subarray(0, 3).toString() === 'GIF') return 'gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

function inlineImages(text, name = '') {
  const values = [];
  for (const match of text.matchAll(/data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/gi)) {
    // Generated Workers type comments contain the literal abbreviated example /9j/... .
    // Scope this exception to that generated declaration filename and exact example.
    if (/(?:^|\/)worker-configuration\.d\.ts$/.test(name) && match[1] === 'jpeg' && match[2] === '/9j/' && text.slice(match.index + match[0].length, match.index + match[0].length + 3) === '...') continue;
    values.push({ original: match[0], bytes: Buffer.from(match[2], 'base64'), ext: match[1] === 'svg+xml' ? 'svg' : match[1] === 'jpeg' ? 'jpg' : match[1], uri: true, subtype: match[1] });
  }
  for (const match of text.matchAll(/(["'`])([A-Za-z0-9+/=]{2048,})\1/g)) {
    const bytes = Buffer.from(match[2], 'base64'), ext = imageExtension(bytes);
    if (ext) values.push({ original: match[2], bytes, ext, uri: false });
  }
  // SVG data URLs may retain spaces and opposite-style attribute quotes. Match
  // the enclosing URI quote rather than stopping at the first SVG whitespace.
  for (const match of text.matchAll(/(["'`])(data:image\/svg\+xml,)([\s\S]*?)\1/g)) {
    values.push({ original: match[2] + match[3], bytes: Buffer.from(decodeURIComponent(match[3])), ext: 'svg', uri: true, subtype: 'svg+xml' });
  }
  return values;
}

async function replaceInlineImages(name, text) {
  const images = inlineImages(text, name);
  for (const image of images) {
    const bytes = await replacementFor(`embedded.${image.ext}`, image.bytes);
    const replacement = image.uri ? `data:image/${image.subtype};base64,${bytes.toString('base64')}` : bytes.toString('base64');
    text = text.split(image.original).join(replacement);
  }
  if (images.length && /ticket-pass-bg-data\.ts$/.test(name)) {
    text = text.replace(/^\/\*\*[\s\S]*?\*\//, '/** Generated neutral ticket artwork for the publication build. */');
  }
  return { text, count: images.length };
}

function inlineHashes(text, name = '') {
  return inlineImages(text, name).map(image => createHash('sha256').update(image.bytes).digest('hex'));
}

module.exports = { inlineImages, inlineHashes, replaceInlineImages };
