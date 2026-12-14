# Licensing scope and distribution

The original VIRAMAYAK project source is licensed under the **Mozilla Public License 2.0**, as provided in [LICENSE](LICENSE). Copyright remains with the respective authors. Project membership and collaboration credits do not transfer copyright ownership.

## First-party coverage

MPL-2.0 covers the project's original application code, tests, scripts, SQL migrations, configuration, documentation and original generated demonstration assets, except where a file or component carries different upstream terms. This includes the storefront, event site, Backbone, Ops, reporting portals, observability service and GatePass application.

Authored source files carry `SPDX-License-Identifier: MPL-2.0` comments in their language's syntax. Project package manifests declare `MPL-2.0`. Strict data files and generated mirrors are covered by this scope declaration where an inline comment would invalidate the format or be overwritten by generation. Generated first-party bundles remain associated with their authored source and its license.

This project has not applied the MPL Exhibit B notice declaring incompatibility with secondary licenses. The presence of Exhibit B in the unmodified full license text does not apply that notice to the source.

## Separately licensed material

| Material | Treatment |
| --- | --- |
| Cinzel and Inter font files and their OFL texts | Remain under SIL OFL 1.1; preserve the bundled notices. |
| Gradle Wrapper JAR and launcher scripts | Retain their Apache-2.0 license and upstream notices. |
| Vendored PageFlip browser scripts | Retain their upstream MIT license and attribution. |
| Generated Cloudflare runtime declaration files | Preserve their upstream copyright/license content; they are not relabeled as project-authored MPL source. |
| Installed npm, Maven, Gradle and SDK dependencies | Retain their upstream terms. Their installation does not place them under the project's MPL license. |
| Third-party license texts and copyright notices | Remain verbatim under their own terms. |
| Provider names and event branding | This source license does not grant trademark rights or license private original event media. |

Read [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), the [dependency notice inventory](docs/THIRD_PARTY_DEPENDENCIES.md), and the [compatibility review](docs/LICENSE_REVIEW.md) together with this document.

## Source and executable releases

When distributing covered source, retain the MPL notice and keep covered modifications under MPL-2.0. When distributing an executable, including browser-delivered minified JavaScript or an APK, inform recipients how to obtain the corresponding MPL-covered source. The repository URL is a useful reference only when those recipients can actually access the source for their release.

For a release, retain a source tag or archive matching the build, include the relevant license texts/notices, and provide a usable source location or accompany the executable with its corresponding source. A private repository URL alone is insufficient for recipients who lack access.

GatePass includes the project license and a source notice in `app/src/main/assets/licenses/`, alongside the font licenses. Those assets complement release documentation; they do not replace a resolved Android dependency notice report for an APK.

For bundled native dependencies such as Sharp/libvips, review the actual binary package's LGPL or compound terms. Preserve required notices and meet the applicable source and library replacement/relinking requirements. Applying MPL to the application does not waive those obligations. External FFmpeg binaries are not distributed in this repository and require their own review if added to an installer or container.

## Maintaining the notices

1. Preserve existing upstream copyright and license headers when updating a dependency or generated runtime declaration.
2. Add an MPL SPDX comment to new first-party source using the appropriate comment syntax.
3. Keep generated mirrors tied to their authored source; avoid changing upstream license identifiers during regeneration.
4. Update the dependency notice inventory when lockfiles or Android dependency declarations change.
5. Review the resolved dependency set and shipped artifacts before distributing a new executable, APK or container.
6. Keep provider service terms, trademarks and private event-media rights separate from source-code licensing.

Run `npm run check:licenses` to check authored source headers. Use `node scripts/license-headers.cjs --write` for new first-party files after reviewing their provenance. This check preserves existing upstream notices; it does not audit dependency or binary license compliance.

See [Mozilla's FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) for file-level copyleft and source/executable distribution, and its [MPL/LGPL guidance](https://www.mozilla.org/en-US/MPL/2.0/combining-mpl-and-gpl/) for combining separately licensed components.
