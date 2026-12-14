# Third-party materials

The project's original source is licensed under [MPL-2.0](LICENSE). That grant does not replace the licenses below. [LICENSING.md](LICENSING.md) defines the coverage and exceptions; the [dependency notice inventory](docs/THIRD_PARTY_DEPENDENCIES.md) records package-level terms and review scope.

## Retained build and font assets

| Material | Included files | License evidence |
| --- | --- | --- |
| Cinzel font | Android `res/font/cinzel.ttf` | [SIL Open Font License](mobile/viramayak-gatepass/source/app/src/main/assets/licenses/cinzel-OFL.txt) |
| Inter font | Android `res/font/inter.ttf` | [SIL Open Font License](mobile/viramayak-gatepass/source/app/src/main/assets/licenses/inter-OFL.txt) |
| Gradle Wrapper | Android `gradle/wrapper/gradle-wrapper.jar`, `gradlew`, `gradlew.bat` | Apache-2.0 notices in the launcher scripts and `META-INF/LICENSE` inside the JAR |
| StPageFlip browser scripts | Three vendored PageFlip browser copies in the website assets | [MIT license, Copyright (c) 2020 Nodlik](LICENSES/page-flip-MIT.txt), retained in each script; exact vendored version is unverified |

The font copyright and license texts are retained without modification. The Gradle project documents the wrapper's embedded license in its [release notes](https://docs.gradle.org/8.5/release-notes.html#wrapper-jar-license-file). On 14 December 2026 the retained wrapper JAR matched the [official Gradle 9.8.2 wrapper checksum](https://services.gradle.org/distributions/gradle-9.8.2-wrapper.jar.sha256): `3b8a25775a69158b5ad2b1d17a80a88dc7b40a352a73eb27d06c612a7ce68e98`. The separate distribution checksum in `gradle-wrapper.properties` covers the downloaded Gradle distribution.

## Application dependencies

JavaScript and Android dependency manifests and lockfiles identify external packages. Their licenses and notices remain applicable when building or distributing an application. This notice is an inventory of bundled third-party material, not a replacement for dependency license review or a grant of rights to the project's own source.

## Event media and publication examples

The private production source retains event photographs, artist and sponsor artwork, video, souvenir documents and derived inline images. Public website availability does not establish permission to redistribute those assets in a source repository.

The publication preparation tool substitutes neutral generated images, videos and PDFs at the existing paths and replaces encoded inline image data. These examples demonstrate the application's media and document features without distributing the private event artwork. Licensed fonts and build tooling are retained with their notices. The publication manifest and verifier record the substitutions and permitted retained binaries.

Original event media must not be copied back into the publication tree without an explicit rights and privacy review.
