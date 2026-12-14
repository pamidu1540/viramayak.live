// SPDX-License-Identifier: MPL-2.0
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.join(root, "public/assets/social/viramayak-square-v1.png");

// Preserve the approved wordmark exactly. Compose it at its native size on an
// opaque square canvas so social platforms cannot supply a white background.
// Centering also keeps the lettering within a landscape preview's central crop.
const wordmark = await fs.readFile(path.join(root, "src/assets/brand/viramayak-wordmark.png"));
await fs.mkdir(path.dirname(destination), { recursive: true });
await sharp({
  create: { width: 1080, height: 1080, channels: 3, background: "#090909" },
})
  .composite([{ input: wordmark, gravity: "centre" }])
  .removeAlpha()
  .png({ compressionLevel: 9 })
  .toFile(destination);
console.log("Generated opaque square VIRAMAYAK wordmark: assets/social/viramayak-square-v1.png");
