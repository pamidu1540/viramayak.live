# Search indexing

## Google Search

- `public/robots.txt` allows public pages and intentionally excludes `/api/`.
- `public/sitemap.xml` lists the canonical homepage and ticket page.
- Google uses the site's favicon for its search-result icon. The homepage and shared layout declare the square VIRAMAYAK icon; indexing and display timing are controlled by Google.
- After a production deploy, inspect the homepage and sitemap in Search Console and request recrawling when appropriate. Favicon display is not guaranteed.

## Social preview refresh

- Homepage and ticket pages use the dark square social image from `public/assets/social/` for Open Graph and Twitter metadata.
- After deployment, refresh Facebook's cached preview with the [Sharing Debugger](https://developers.facebook.com/tools/debug/).
- Refresh Telegram's cached page preview with [@WebpageBot](https://t.me/WebpageBot).

## IndexNow

IndexNow notifies participating search engines that URLs changed. It does not submit URLs to Google or guarantee indexing. The root-level `/indexnow-key.txt` endpoint is served by `functions/indexnow-key.txt.ts` from the `INDEXNOW_KEY` Pages secret; the key is not stored in the repository.

After deploying a changed sitemap and the key file to production, run:

```sh
npm run seo:indexnow
```

The script reads the sitemap URLs and fetches the verification key from production, then verifies that the live sitemap matches the local file before submitting only those sitemap URLs. Set `INDEXNOW_KEY` only if you need an additional explicit equality check during key rotation. A failed live check means the sitemap changes have not reached production yet; deploy first and rerun.
