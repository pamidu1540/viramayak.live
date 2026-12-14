// SPDX-License-Identifier: MPL-2.0
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Clerk is required for ticket checkout and account pages. A Pages build made
// from a clean staging directory may not have the ignored local .env file, so
// fail before publishing static HTML with an uninitialized auth client.
let clerkPublishableKey = process.env.PUBLIC_CLERK_PUBLISHABLE_KEY || '';
if (!clerkPublishableKey) {
  try {
    const envFile = fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8');
    const match = envFile.match(/^\s*PUBLIC_CLERK_PUBLISHABLE_KEY\s*=\s*(.*?)\s*$/m);
    clerkPublishableKey = match?.[1]?.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted) || '';
  } catch {
    // The environment may be supplied by CI instead of a local file.
  }
}
const clerkKeyMatch = /^pk_live_([A-Za-z0-9_-]+)$/.exec(clerkPublishableKey);
const clerkFrontend = clerkKeyMatch ? Buffer.from(clerkKeyMatch[1], 'base64').toString('utf8') : '';
if (clerkFrontend !== 'clerk.viramayak.live$') {
  console.error('[Deploy Guard] Missing or invalid PUBLIC_CLERK_PUBLISHABLE_KEY. Clerk auth would not initialize in the published site.');
  process.exit(1);
}

/**
 * Cloudflare Pages Deployment Guard
 * Strictly enforces that builds only proceed in CI if [deploy] is in the commit message.
 */

const isCloudflareCI = Boolean(process.env.CF_PAGES || process.env.CI);

let commitMsg = '';
try {
  commitMsg = execSync('git log -1 --pretty=%B', { encoding: 'utf8' }).trim();
} catch (e) {
  console.warn('[Deploy Guard] Could not retrieve git commit message:', e.message);
}

const firstLine = commitMsg.split('\n')[0] || '';
console.log(`[Deploy Guard] Latest commit: "${firstLine}"`);

const hasDeployTag = commitMsg.toLowerCase().includes('[deploy]');

if (isCloudflareCI) {
  if (!hasDeployTag) {
    console.error('================================================================');
    console.error('🚫 [DEPLOY GUARD] Automatic Cloudflare deployment blocked!');
    console.error(`Commit message: "${firstLine}"`);
    console.error('Missing mandatory tag: [deploy]');
    console.error('To deploy to Cloudflare, include [deploy] in your commit message.');
    console.error('================================================================');
    process.exit(1);
  } else {
    console.log('✅ [DEPLOY GUARD] [deploy] tag detected. Authorizing build and deploy...');
  }
} else {
  console.log('ℹ️ [Deploy Guard] Local environment detected. Skipping CI enforcement.');
}
