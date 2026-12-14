// SPDX-License-Identifier: MPL-2.0
const fs = require('node:fs');
const path = require('node:path');

// Inspect the published artifact too: a prebuild environment check alone cannot
// prove that Astro actually included the configuration in its client bundle.
function checkBuiltAuth(dist) {
  const assets = path.join(dist, '_astro');
  const configured = fs.readdirSync(assets).filter(name => name.endsWith('.js')).some(name => {
    const source = fs.readFileSync(path.join(assets, name), 'utf8');
    return [...source.matchAll(/pk_live_([A-Za-z0-9_-]+)/g)].some(match =>
      Buffer.from(match[1], 'base64').toString('utf8') === 'clerk.viramayak.live$');
  });
  if (!configured) throw new Error('Production Clerk configuration is missing from the built client assets. Deployment blocked.');
}

module.exports = { checkBuiltAuth };
if (require.main === module) {
  checkBuiltAuth(path.resolve('dist'));
  console.log('[Deploy Guard] Built production Clerk configuration verified.');
}
