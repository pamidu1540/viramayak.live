# Project license selection

No project-wide license has been applied. MPL-2.0 is the current recommendation for review by the project's copyright holders; third-party files retain their existing licenses.

## Why MPL-2.0 fits

MPL-2.0 applies copyleft at the source-file level. Distributed modifications to covered files remain under MPL, while separate files can use other licenses. It permits commercial use and allows a larger application to contain separately licensed components. Server functionality offered over a network is not, by itself, distribution under MPL; browser-delivered code has a different distribution boundary. See [Mozilla's FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) and the [license text](https://www.mozilla.org/en-US/MPL/2.0/).

If source-sharing obligations for hosted modifications are a central goal, consider EUPL-1.2 as an alternative. The European Commission's [EUPL guidance](https://interoperable-europe.ec.europa.eu/collection/eupl/how-use-eupl) explains its treatment of public network services. That is a different licensing choice with broader reciprocity implications.

## Findings for this repository

The review inspected checked-in npm lockfile metadata, dependency declarations across the components, available installed-package license metadata, and the retained font and Gradle Wrapper notices. These sources show no direct conflict requiring rejection of MPL-2.0.

| Component group | Observed license | Treatment |
| --- | --- | --- |
| Astro, Clerk SDKs, Honeybadger SDKs, Tailwind, pdf-lib and uqr | MIT in inspected package metadata | Retain applicable third-party copyright and license notices. |
| TypeScript and selected tooling | Apache-2.0 | Preserve applicable notices; project licensing does not relicense upstream files. |
| Wrangler | MIT OR Apache-2.0 | Follow the selected upstream license and retain its notices. |
| Lightning CSS and platform packages | MPL-2.0 | Already covered by MPL; preserve its license and any relevant modification obligations. |
| Sharp native/libvips packages | LGPL-3.0-or-later, including compound license expressions | Follow the actual package's licenses when distributing binaries or modifications. Source references alone do not replace binary-distribution compliance. |
| Cinzel and Inter fonts | SIL OFL 1.1 | Keep the fonts under OFL with the included license texts. |
| Gradle Wrapper | Apache-2.0 | Retain embedded and launcher notices; the wrapper checksum was verified separately. |

Mozilla states that no special license changes are needed when an MPL application links to an LGPL library. See its [MPL and GPL/LGPL developer guidance](https://www.mozilla.org/en-US/MPL/2.0/combining-mpl-and-gpl/). This does not remove the library's license obligations.

The libvips project identifies the core library as [LGPL-2.1-or-later](https://www.libvips.org/index.html); the native packages recorded in this repository's npm lockfiles declare LGPL-3.0-or-later or compound terms. Use the package actually distributed when reviewing a release.

## Boundaries that remain important

- Apply a chosen project license to code the project has the rights to license. Obtain agreement from other copyright holders for their contributions.
- Preserve upstream licenses instead of adding MPL headers to vendor files, fonts or the Gradle Wrapper.
- Review native binaries, application distributions and container contents separately from a source-only repository. An external FFmpeg executable is not included in this source tree.
- Android dependency declarations have not been treated as a complete resolved-Maven license audit. Include that review before distributing an APK with its resolved SDK dependencies.
- Hosted services such as Clerk, Resend, Gemini, Cloudflare, Telegram, Honeybadger and Datadog retain their service terms. A source license does not grant provider access or replace those terms.
- Event branding and private original media are not licensed by choosing a source-code license. This repository uses generated demonstration assets; retained third-party fonts keep their existing terms.

See [third-party notices](../THIRD_PARTY_NOTICES.md) for bundled materials and [contributors](../CONTRIBUTORS.md) for the project membership record. This document records a scoped compatibility review, not a declaration that a project-wide license has already been selected.
