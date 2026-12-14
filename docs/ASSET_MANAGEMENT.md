# Homepage assets

## Ownership

- `src/assets/brand`, `artists`, `home`, and `gallery/{concert,sith-pawura}` hold original homepage images. Use descriptive lowercase kebab-case names; gallery sequence numbers preserve display order.
- `src/lib/home-assets.ts` defines responsive widths and display sizes. `HomeImage.astro` generates WebP variants, dimensions and loading attributes while retaining image-only markup for the established CSS.
- `src/styles/homepage.css` and `src/scripts/homepage.js` are the editable homepage style and behavior sources. Astro minifies and fingerprints them under `/_astro/`.
- `public/assets/social/` holds predictable public social/SEO image URLs. Update social metadata and sitemap together when replacing these.
- `docs/homepage-asset-map.json` maps legacy URLs to the managed source files. `scripts/sync-homepage-assets.mjs` generates compatibility redirects after Astro builds and writes size/variant details to `.astro/homepage-asset-report.json`.
- Old public CSS/JS URLs remain for previously cached HTML. Edit the source versions for the current homepage.
- Other existing public assets belong to ticket generation, historical media or other pages; they have not been classified as removable.

## Updating images

1. Add or replace the original under the appropriate `src/assets/` folder.
2. Import it into `home-assets.ts`; choose widths for the actual display size and device pixel ratios. Preserve transparency in the source. Do not enlarge a source.
3. Use `HomeImage` with the asset key and meaningful alt text. Keep hero/navigation eager. Use the default lazy loading for content below the fold.
4. Hidden programme images use `deferred`; the expansion handler applies both `data-srcset` and `data-src` only when shown.
5. Add legacy mappings for any replaced public URL and keep them during the compatibility period. Never manually edit generated hashed filenames.
6. Run `npm run build`. This also creates redirects for the root storefront. The root `npm run deploy` selects the separate event homepage; it is not a deployment of these storefront assets.

Do not put secrets in source, asset inventories or public files. Keep originals outside `public/` unless they intentionally require direct public access. Do not delete public ticket backgrounds or historical media without mapping their consumers.
