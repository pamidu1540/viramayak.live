# Retained website versions and source media

These directories preserve earlier VIRAMAYAK work for engineering documentation and historical comparison. The active storefront remains at the repository root; the event homepage application is in apps/viramayak-website.

| Directory | Retained work | Previous location |
| --- | --- | --- |
| website | Static HTML, CSS, JavaScript and assets for an earlier landing page | website |
| website-preview | Standalone Node preview implementation and its assets | frontend/viramayak-website-preview |
| media/artist-originals | Original artist media | Artist |
| media/sith-pawura-originals | Original community-project photo collection | Sithpaura |

All files were moved together. Relative asset paths inside each website version remain unchanged. There are no active build or application consumers of the original directory locations. The media directories are reference originals; some files have byte-identical copies in application asset trees.

## Preview the retained implementation

From legacy/website-preview, run npm run serve, or run node legacy/website-preview/serve.cjs from the repository root. The server binds to localhost and reads assets relative to its own source directory. Set PORT to select a different port. The old dev.ps1 launcher is retained as historical tooling; its port-release behavior can stop an existing process, so use the direct server command when another service may own that port.

The static website version retains its original site-root icon references and does not provide its own Node server. Those references assume the original site host layout.

## Privacy and redistribution

Retention in this private source tree does not establish permission for public redistribution. Artist photographs, community-project photos, sponsor media and named portraits need ownership and consent review. The publication candidate can use neutral demo assets while preserving this historical implementation privately. Do not copy credentials, customer exports or release binaries into these folders.
