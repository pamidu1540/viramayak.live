// SPDX-License-Identifier: MPL-2.0
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcLogo = path.join(rootDir, "src/assets/brand/viramayak-mark.png");

async function generateIcons() {
  console.log("Reading source logo from:", srcLogo);
  const metadata = await sharp(srcLogo).metadata();
  console.log("Logo metadata:", metadata.width, "x", metadata.height);

  // 1. Generate PNGs: 16x16, 32x32, 48x48, 180x180, 512x512
  const png16 = await sharp(srcLogo).resize(16, 16).png().toBuffer();
  const png32 = await sharp(srcLogo).resize(32, 32).png().toBuffer();
  const png48 = await sharp(srcLogo).resize(48, 48).png().toBuffer();
  const png180 = await sharp(srcLogo).resize(180, 180).png().toBuffer();
  const png512 = await sharp(srcLogo).resize(512, 512).png().toBuffer();

  fs.writeFileSync(path.join(rootDir, "public/favicon-16x16.png"), png16);
  fs.writeFileSync(path.join(rootDir, "public/favicon-32x32.png"), png32);
  fs.writeFileSync(path.join(rootDir, "public/favicon-48x48.png"), png48);
  fs.writeFileSync(path.join(rootDir, "public/apple-touch-icon.png"), png180);

  // 2. Generate multi-resolution ICO file (containing 16x16, 32x32, 48x48 PNG frames)
  const frames = [
    { width: 16, height: 16, buffer: png16 },
    { width: 32, height: 32, buffer: png32 },
    { width: 48, height: 48, buffer: png48 },
  ];

  const headerSize = 6;
  const dirEntrySize = 16;
  const numImages = frames.length;
  let offset = headerSize + numImages * dirEntrySize;

  const icoBuffers = [];
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // ICO type = 1
  header.writeUInt16LE(numImages, 4);
  icoBuffers.push(header);

  for (const frame of frames) {
    const entry = Buffer.alloc(dirEntrySize);
    entry.writeUInt8(frame.width === 256 ? 0 : frame.width, 0);
    entry.writeUInt8(frame.height === 256 ? 0 : frame.height, 1);
    entry.writeUInt8(0, 2); // Color palette
    entry.writeUInt8(0, 3); // Reserved
    entry.writeUInt16LE(1, 4); // Color planes
    entry.writeUInt16LE(32, 6); // Bits per pixel
    entry.writeUInt32LE(frame.buffer.length, 8); // Image size in bytes
    entry.writeUInt32LE(offset, 12); // Image offset
    icoBuffers.push(entry);
    offset += frame.buffer.length;
  }

  for (const frame of frames) {
    icoBuffers.push(frame.buffer);
  }

  const icoData = Buffer.concat(icoBuffers);
  fs.writeFileSync(path.join(rootDir, "public/favicon.ico"), icoData);
  console.log("Wrote public/favicon.ico (size:", icoData.length, "bytes)");

  // 3. Generate self-contained, crisp SVG favicon embedding high-resolution 512x512 logo
  const b64_512 = png512.toString("base64");
  const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <defs>
    <clipPath id="circle-clip">
      <circle cx="256" cy="256" r="256"/>
    </clipPath>
  </defs>
  <image href="data:image/png;base64,${b64_512}" width="512" height="512" preserveAspectRatio="xMidYMid meet"/>
</svg>
`;
  fs.writeFileSync(path.join(rootDir, "public/favicon.svg"), svgContent);
  console.log("Wrote public/favicon.svg (size:", svgContent.length, "bytes)");

  console.log("All Viramayak favicon assets generated successfully!");
}

generateIcons().catch((err) => {
  console.error("Failed to generate icons:", err);
  process.exit(1);
});
