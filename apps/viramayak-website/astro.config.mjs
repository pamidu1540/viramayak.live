// SPDX-License-Identifier: MPL-2.0
import { defineConfig } from "astro/config";
export default defineConfig({
  site: "https://viramayak.live",
  trailingSlash: "always",
  vite: { build: { cssMinify: false } },
});
