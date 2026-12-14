// SPDX-License-Identifier: MPL-2.0
import { readFile } from "node:fs/promises";

const site = "https://viramayak.live";
const sitemapPath = new URL("../public/sitemap.xml", import.meta.url);
const configuredKey = process.env.INDEXNOW_KEY?.trim();

const sitemap = await readFile(sitemapPath, "utf8");
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map(([, value]) => value.trim().replaceAll("&amp;", "&"))
  .filter((url) => url.startsWith(`${site}/`));

if (urls.length === 0 || urls.length > 10_000) {
  console.error(`Expected 1–10,000 sitemap URLs for ${site}; found ${urls.length}.`);
  process.exit(1);
}

// The Pages Function serves the verification key from its secret binding.
const keyResponse = await fetch(`${site}/indexnow-key.txt`, {
  signal: AbortSignal.timeout(30_000),
});
const liveKey = (await keyResponse.text()).trim();
if (!keyResponse.ok || !/^[A-Za-z0-9-]{8,128}$/.test(liveKey)) {
  throw new Error("Production IndexNow verification key is unavailable or invalid.");
}
const key = configuredKey ?? liveKey;
if (!/^[A-Za-z0-9-]{8,128}$/.test(key) || key !== liveKey) {
  throw new Error("INDEXNOW_KEY does not match the production verification endpoint.");
}
const sitemapResponse = await fetch(`${site}/sitemap.xml`, {
  signal: AbortSignal.timeout(30_000),
});
const liveSitemap = await sitemapResponse.text();
const liveUrls = [...liveSitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map(([, value]) => value.trim().replaceAll("&amp;", "&"));
if (!sitemapResponse.ok || JSON.stringify([...liveUrls].sort()) !== JSON.stringify([...urls].sort())) {
  throw new Error("Production sitemap URLs do not match the local sitemap; deploy before submitting.");
}

const response = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  signal: AbortSignal.timeout(30_000),
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({
    host: "viramayak.live",
    key,
    keyLocation: `${site}/indexnow-key.txt`,
    urlList: urls,
  }),
});

if (response.status !== 200 && response.status !== 202) {
  const details = (await response.text()).slice(0, 500);
  console.error(`IndexNow rejected the submission (${response.status}): ${details}`);
  process.exit(1);
}

console.log(`IndexNow accepted ${urls.length} URL(s) with HTTP ${response.status}.`);
