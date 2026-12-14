# Third-party dependency licensing

Reviewed 14 December 2026. First-party project source and third-party components have separate licenses. The project's MPL-2.0 license does not relicense dependencies, fonts, the Gradle wrapper, vendored JavaScript, or service providers' material.

This is a source-publication inventory. It is not an assertion that every future browser bundle, Worker bundle, container, executable, or Android APK/AAB already contains its required notices. Produce notices from the exact resolved release artifacts before distributing those artifacts.

## Inventory and evidence

[dependency-licenses.json](dependency-licenses.json) records names, versions, original license expressions, lockfile occurrences, direct manifest declarations, Android POM evidence, and bundled components. Evidence is package metadata, not a legal review of every upstream source file.

- Three tracked npm lockfiles contain **630 unique package/version pairs** across root, website, and backbone. All entries have a declared license expression.
- Two tracked pnpm locks contain **671 package entries**, counting repeated entries across locks. All have license metadata verified by exact name/version against an npm lock entry or the public npm registry. Importer versions supply the direct dependency resolutions.
- Each pnpm file currently contains two YAML documents: package-manager tool dependencies followed by application dependencies. Both were inventoried. This pre-existing lock format is recorded, not changed by this licensing update; verify package-manager behavior before relying on a fresh install.
- **46 direct npm declarations** are listed below; development/test tools are included. Versions shown are lock metadata, not proof that the current machine installed or release shipped that version.
- **38 Android library declarations** used by the app build were inspected. Exact declared-version POM license elements were found for 28 declarations, including repeated configurations. Compose artifacts controlled by the BOM have no per-artifact resolution recorded here; their exact versions/licenses and the full transitive Gradle closure remain a release verification step.
- Unused entries in the Android version catalog are not presented as shipped libraries. Android build plugin declarations and downloaded SDK/toolchain artifacts are not a resolved release dependency inventory.

## Files included directly in this repository

| Component | License and notice location | Handling |
| --- | --- | --- |
| Cinzel font | SIL OFL-1.1; `mobile/viramayak-gatepass/source/app/src/main/assets/licenses/cinzel-OFL.txt` | Original font copyright and full OFL retained alongside Android assets. |
| Inter font | SIL OFL-1.1; `mobile/viramayak-gatepass/source/app/src/main/assets/licenses/inter-OFL.txt` | Original font copyright and full OFL retained alongside Android assets. |
| Gradle wrapper | Apache-2.0; `META-INF/LICENSE` within `mobile/viramayak-gatepass/source/gradle/wrapper/gradle-wrapper.jar` | Embedded license and wrapper script notices retained. |
| StPageFlip browser script | MIT, Copyright (c) 2020 Nodlik; [full license](../LICENSES/page-flip-MIT.txt) | Full MIT notice included as a leading comment in all three vendored copies so deployments retain it. |

StPageFlip copies are `apps/viramayak-website/public/souvenir/vendor/page-flip.browser.js`, `apps/viramayak-website/public/assets/beta-20261129/souvenir/js/page-flip.browser.js`, and `public/assets/event-website/souvenir/st-page-flip.browser.js`. Their original payloads are identical. The precise upstream release/version has not been established; do not label them 2.0.7 merely from the current upstream package version. [Upstream project](https://github.com/Nodlik/StPageFlip) and [upstream MIT notice](https://github.com/Nodlik/StPageFlip/blob/master/LICENSE).

## Direct JavaScript dependencies

Repeated name/version/license combinations are grouped. Full transitive occurrences and development/optional flags remain in the JSON inventory. A dependency listed in more than one manifest can be resolved differently; separate rows retain differing versions.

| Package | Locked version | Declared license | Manifest |
| --- | --- | --- | --- |
| `@astrojs/check` | 0.9.12 | MIT | `package.json` |
| `@clerk/astro` | 4.1.21 | MIT | `package.json` |
| `@clerk/themes` | 2.4.57 | MIT | `package.json` |
| `@eslint/js` | 10.0.1 | MIT | `ticket-summary/package.json` |
| `@honeybadger-io/core` | 6.12.0 | MIT | `backend/viramayak-ops/package.json` |
| `@honeybadger-io/js` | 6.17.0 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json` |
| `@tailwindcss/cli` | 4.3.4 | MIT | `backend/viramayak-ops/package.json` |
| `@tailwindcss/vite` | 4.3.4 | MIT | `package.json` |
| `@typescript-eslint/eslint-plugin` | 8.72.1 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `@typescript-eslint/parser` | 8.72.1 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `astro` | 7.4.5 | MIT | `apps/viramayak-website/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `eslint` | 10.14.0 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json`<br>`ticket-summary/package.json` |
| `eslint-plugin-astro` | 3.2.1 | MIT | `package.json` |
| `eslint-plugin-security` | 4.2.1 | Apache-2.0 | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json` |
| `globals` | 17.14.0 | MIT | `ticket-summary/package.json` |
| `pdf-lib` | 1.17.1 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `prettier` | 3.9.10 | MIT | `backend/viramayak-backbone/package.json`<br>`package.json`<br>`ticket-summary/package.json` |
| `prettier-plugin-astro` | 1.1.2 | MIT | `package.json` |
| `tailwindcss` | 4.3.4 | MIT | `backend/viramayak-ops/package.json`<br>`package.json` |
| `typescript` | 6.0.3 | Apache-2.0 | `apps/viramayak-website/package.json`<br>`backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `uqr` | 0.1.3 | MIT | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`package.json` |
| `wrangler` | 4.157.0 | MIT OR Apache-2.0 | `backend/viramayak-backbone/package.json`<br>`backend/viramayak-ops/package.json`<br>`ticket-summary/package.json` |
| `wrangler` | 4.159.0 | MIT OR Apache-2.0 | `package.json` |

### Native and copyleft dependencies

Lightning CSS (including platform-specific packages) declares **MPL-2.0**. Preserve its notices and make the corresponding covered source, including changes to covered files, available when distributing covered executable code. These upstream files retain their own authorship and license; adding the project license does not replace it.

The npm `sharp` wrapper declares Apache-2.0, while selected `@img/sharp-*` and `@img/sharp-libvips-*` native/Wasm packages declare **LGPL-3.0-or-later** or combined expressions such as **Apache-2.0 AND LGPL-3.0-or-later AND MIT**. Do not simplify an AND expression to one chosen license. The locked platform packages include optional binaries for several platforms; inventory inclusion does not mean every binary is loaded or shipped. Determine the native libraries actually included in a release. Preserve all upstream native notices and satisfy the applicable LGPL source, modification, and relinking/replacement requirements for the actual distribution. The libvips project's own source license and each prebuilt package's effective license may differ. [Sharp installation/distribution guidance](https://sharp.pixelplumbing.com/install/#licensing), [libvips](https://www.libvips.org/).

Node build dependencies are not automatically shipped to users merely because a lockfile lists them. Conversely, dependencies embedded in downloadable bundles or a shipped native package need artifact-specific review. FFmpeg is an external media-generation tool, not a bundled project executable; any later redistribution must be reviewed for that build's enabled codecs and license.

## Android libraries directly referenced by the app

POM license names are retained as upstream states them; links below are license URLs from version-specific POMs. A POM is evidence of declared licensing, not a replacement for an artifact's additional LICENSE/NOTICE files or proprietary SDK terms. `configuration` records build use, not proof of inclusion after shrinking.

| Coordinate | Declared version | POM license evidence | Configuration |
| --- | --- | --- | --- |
| `androidx.compose:compose-bom` | 2026.09.00 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation, androidTestImplementation |
| `com.google.firebase:firebase-bom` | 35.1.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.activity:activity-compose` | 1.13.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.compose.material:material-icons-core` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.compose.material:material-icons-extended` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.compose.material3:material3` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.compose.ui:ui` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.compose.ui:ui-graphics` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.compose.ui:ui-tooling-preview` | Compose BOM managed | Version-specific license not verified | implementation |
| `androidx.core:core-ktx` | 1.19.1 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.lifecycle:lifecycle-runtime-compose` | 2.11.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.lifecycle:lifecycle-runtime-ktx` | 2.11.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.lifecycle:lifecycle-viewmodel-compose` | 2.11.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.room:room-ktx` | 2.8.5 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.room:room-runtime` | 2.8.5 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `com.squareup.retrofit2:converter-gson` | 3.0.0 | [The Apache Software License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `com.google.android.gms:play-services-code-scanner` | 16.1.0 | [ML Kit Terms of Service](https://developers.google.com/ml-kit/terms) | implementation |
| `org.jetbrains.kotlinx:kotlinx-coroutines-android` | 1.11.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `org.jetbrains.kotlinx:kotlinx-coroutines-core` | 1.11.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `com.squareup.okhttp3:okhttp` | 5.5.1 | [The Apache Software License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `com.squareup.retrofit2:retrofit` | 3.0.0 | [The Apache Software License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | implementation |
| `androidx.compose.ui:ui-test-junit4` | Compose BOM managed | Version-specific license not verified | testImplementation, androidTestImplementation |
| `androidx.test:core` | 1.7.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | testImplementation |
| `androidx.test.ext:junit` | 1.3.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | testImplementation, androidTestImplementation |
| `junit:junit` | 4.13.2 | [Eclipse Public License 1.0](http://www.eclipse.org/legal/epl-v10.html) | testImplementation |
| `org.jetbrains.kotlinx:kotlinx-coroutines-test` | 1.11.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0.txt) | testImplementation |
| `org.robolectric:robolectric` | 4.17 | [The MIT License](https://opensource.org/licenses/MIT) | testImplementation |
| `io.github.takahirom.roborazzi:roborazzi` | 1.77.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | testImplementation |
| `io.github.takahirom.roborazzi:roborazzi-compose` | 1.77.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | testImplementation |
| `io.github.takahirom.roborazzi:roborazzi-junit-rule` | 1.77.0 | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | testImplementation |
| `androidx.test.espresso:espresso-core` | 3.7.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | androidTestImplementation |
| `androidx.test:runner` | 1.7.0 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | androidTestImplementation |
| `androidx.compose.ui:ui-test-manifest` | Compose BOM managed | Version-specific license not verified | debugImplementation |
| `androidx.compose.ui:ui-tooling` | Compose BOM managed | Version-specific license not verified | debugImplementation |
| `androidx.room:room-compiler` | 2.8.5 | [The Apache Software License, Version 2.0](http://www.apache.org/licenses/LICENSE-2.0.txt) | ksp |

The exact code-scanner 16.1.0 POM identifies [ML Kit Terms of Service](https://developers.google.com/ml-kit/terms), rather than an open-source SPDX license. Review these service/SDK terms and bundled runtime modules separately. Do not describe every Android dependency as open-source Apache-2.0 solely because many AndroidX components use Apache-2.0. The Firebase BOM is a dependency constraint declaration; it does not by itself establish that a Firebase service is used.

## Hosted services and SDKs

Clerk, Cloudflare, Resend, Telegram, Google Gemini, Honeybadger, and Datadog integrations depend on each provider's service, account, privacy, and acceptable-use terms. An open-source client SDK license covers SDK code, not rights to a hosted service, an account, event branding, customer data, or provider trademarks. No service credentials or customer records are licensed for redistribution by this document. See the [integration documentation](integrations/README.md) for operational configuration.

## Preparing a distribution

1. Resolve dependencies with the release's committed locks and toolchain. Export an artifact-specific dependency inventory for browser bundles, Workers, Android packages, and any packaged native tooling; distinguish tooling from redistributed runtime components.
2. Preserve license/copyright notices for MIT, BSD, ISC, Apache and other permissive components. Carry applicable Apache NOTICE contents when upstream provides them, and mark modifications as required. Preserve complete upstream licenses rather than replacing them with project headers.
3. Include the relevant MPL notices and a clear way to obtain the exact covered source for distributed MPL executable/minified code. Review LGPL native payloads separately, including source and relinking/replacement obligations. Preserve font OFL notices and reserved-name conditions for any modified fonts.
4. Include third-party notices in or alongside the actual downloadable artifact and make them accessible to its recipients. Repository-only notices do not establish that an APK or browser bundle includes them.
5. Review provider SDK/Google Play services terms and asset rights independently. Keep any newly added proprietary or separately licensed materials outside a blanket project-source license claim.

## Maintaining this inventory

When a manifest, npm/pnpm lock, Gradle catalog, vendored script, font, or wrapper changes, update this document and JSON together. Read every npm `packages` entry, deduplicate by name/version while preserving lock occurrences, and copy license expressions verbatim. Parse **all YAML documents** in the pnpm files; match exact versions against npm lock metadata or `https://registry.npmjs.org/<encoded-name>/<version>`, recording the source. Do not infer a license from a similar package name or a different installed version.

For Android, collect the release's resolved dependency graph (including BOM-selected versions and transitives), then retain the corresponding artifact LICENSE/NOTICE files and inspect exact-version POMs from Google's Maven repository or Maven Central. The current catalog alone is insufficient for that task. Check whether upstream exceptions, custom terms, embedded third-party code, or required NOTICE files change. Recheck this source-only review when release packaging changes.
