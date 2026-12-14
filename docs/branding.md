# Sign-in/sign-up logos and Facebook preview

## Approved scope

- Only the sign-in/sign-up page headers and embedded Clerk forms replace their
  old logo with the existing storefront wordmark: /assets/wiramayak-logo2.png.
- src/lib/clerk-brand.ts sets only appearance.options.logoImageUrl. The forms
  keep their original colors, backgrounds, logo link behavior, and card styles.
- Only the homepage Open Graph preview uses the opaque dark square image at
  /assets/social/viramayak-square-v1.png. Its original gold wordmark is composed
  at native resolution on a 1080×1080 #090909 canvas to avoid a white background.
- Homepage hero/preloader, storefront artwork, favicons, Twitter metadata, event
  structured data, page backgrounds, and other pages' previews retain their
  existing artwork and behavior.

Generate only the Facebook preview asset with npm run preview:generate.
The preview image is not a website logo or favicon source.

## Files

- src/pages/sign-in.astro and src/pages/sign-up.astro: page logo and Clerk override.
- src/lib/clerk-brand.ts: shared image URL override, with no color/style overrides.
- src/lib/brand.ts: Facebook preview image metadata only.
- src/components/SocialImage.astro: homepage Open Graph image tags only.
- scripts/generate-brand-assets.mjs: generates the Facebook preview image.

## Preview refresh

After publishing, use [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) to request a fresh scrape if its preview still shows an old image. Keep deployment receipts in private operational storage.
