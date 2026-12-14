// SPDX-License-Identifier: MPL-2.0
// Narrow build-time fixes validated against Clerk 4.1.16 / its shared loader.
// Keep vendor files intact and fail the build if upstream changes these paths.
export function clerkLoaderRecovery() {
  return {
    name: 'viramayak-clerk-loader-recovery',
    enforce: 'pre',
    transform(code, id) {
      const path = id.replaceAll('\\', '/').split('?')[0];
      if (path.endsWith('/@clerk/astro/dist/create-clerk-instance-DJMC9xqR.js')) {
        const old = 'const clerkJsChunk = getClerkJsEntryChunk(options);\n\tconst ClerkUI = getClerkUIEntryChunk(options);\n\tawait clerkJsChunk;';
        if (!code.includes(old)) throw new Error('Review Clerk parallel loader recovery against the installed SDK.');
        return code.replace(old, 'const [, ClerkUI] = await Promise.all([getClerkJsEntryChunk(options), getClerkUIEntryChunk(options)]);');
      }
      if (path.endsWith('/@clerk/shared/dist/loadClerkJsScript.mjs')) {
        const old = /loadScript\(scriptUrl, \{([\s\S]*?)\}\)\.catch\(\(error\) => \{\s*throw rejectWith\(error\);\s*\}\);\s*return loadPromise;/g;
        const matches = [...code.matchAll(old)];
        if (matches.length !== 2) throw new Error('Review Clerk script rejection recovery against the installed SDK.');
        return code.replace(old, 'return Promise.all([loadPromise, loadScript(scriptUrl, {$1}).catch((error) => { throw rejectWith(error); })]).then(() => null);');
      }
      if (path.endsWith('/@clerk/astro/dist/internal/index.js')) {
        const old = 'const runInjectionScript = createInjectionScriptRunner(createClerkInstance);';
        if (!code.includes(old)) throw new Error('Review Clerk initialization recovery against the installed SDK.');
        return code.replace(old, `const initializeClerk = createInjectionScriptRunner(createClerkInstance);
const runInjectionScript = async (options) => {
  try {
    await initializeClerk(options);
    if (!window.Clerk?.loaded) throw new Error('Sign-in could not finish loading.');
  } catch (error) {
    window.dispatchEvent(new CustomEvent('viramayak:auth-load-error', { detail: error }));
    window.Honeybadger?.notify(error, { context: { component: 'clerk-loader', recovery: 'manual-reload' } });
  }
};`);
      }
    },
  };
}
