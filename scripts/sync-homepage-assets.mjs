// SPDX-License-Identifier: MPL-2.0
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inventory = JSON.parse(await fs.readFile(path.join(root, "docs/homepage-asset-map.json"), "utf8"));
const output = path.join(root, "dist/_astro");
const files = await fs.readdir(output);
const report = [];
const redirects = [];

for (const asset of inventory) {
  const stem = path.parse(asset.source).name;
  const candidates = await Promise.all(files
    .filter((name) => name.startsWith(`${stem}.`) && name.endsWith(".webp"))
    .map(async (name) => {
      const file = path.join(output, name);
      const [metadata, stat] = await Promise.all([sharp(file).metadata(), fs.stat(file)]);
      return { url: `/_astro/${name}`, width: metadata.width, bytes: stat.size };
    }));
  candidates.sort((a, b) => a.width - b.width);
  if (!candidates.length) {
    // Legacy public images remain valid when a page does not use HomeImage.
    // Require their files instead of redirecting to an absent Astro variant.
    const original = path.join(root, "public", decodeURI(asset.legacyUrl));
    const [metadata, stat] = await Promise.all([sharp(original).metadata(), fs.stat(original)]);
    if (!stat.isFile()) throw new Error(`Missing public homepage asset: ${asset.legacyUrl}`);
    const source = await fs.stat(path.join(root, asset.source));
    report.push({
      ...asset,
      originalBytes: source.size,
      variants: [{ url: asset.legacyUrl, width: metadata.width, bytes: stat.size }],
      preservedOriginal: true,
    });
    continue;
  }
  const largest = candidates[candidates.length - 1];
  const source = await fs.stat(path.join(root, asset.source));
  const destination = asset.key === "brandMark" ? "/assets/social/viramayak-mark.png"
    : asset.key === "sanuka" ? "/assets/social/sanuka-wickramasinghe.webp" : largest.url;
  redirects.push(`${encodeURI(asset.legacyUrl)} ${destination} 301`);
  report.push({ ...asset, originalBytes: source.size, variants: candidates });
}

const baseRedirects = await fs.readFile(path.join(root, "public/_redirects"), "utf8");
await fs.writeFile(path.join(root, "dist/_redirects"), `${baseRedirects.trim()}\n\n# Generated homepage asset compatibility URLs\n${redirects.join("\n")}\n`);
await fs.mkdir(path.join(root, ".astro"), { recursive: true });
await fs.writeFile(path.join(root, ".astro/homepage-asset-report.json"), `${JSON.stringify(report, null, 2)}\n`);
const before = report.reduce((sum, asset) => sum + asset.originalBytes, 0);
const after = report.reduce((sum, asset) => sum + asset.variants.at(-1).bytes, 0);
console.log(`Homepage images, largest variants: ${before} -> ${after} bytes (${Math.round((1 - after / before) * 100)}% reduction).`);
console.log(`Generated ${redirects.length} legacy image redirects; report: .astro/homepage-asset-report.json`);
