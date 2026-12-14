# Viramayak GatePass

The Android scanner verifies event passes online and supports a locally cached registry for offline admission. Each station signs in using its assigned gate PIN. Pending offline admissions are uploaded when the station reconnects.

## Source and configuration

The Android project is in `source/`. Use the checked-in Gradle wrapper, a supported JDK and the Android SDK required by the build files. Keep local SDK paths, station credentials, signing keystores, and signed APKs outside version control.

Release signing reads `KEYSTORE_PATH`, `STORE_PASSWORD`, `KEY_ALIAS`, and `KEY_PASSWORD` from the process environment. Obtain credentials from an external secret store. The public source contains no operational PINs or signing material.

## Build and checks

From `source/`, run `./gradlew :app:assembleDebug :app:lintDebug :app:testDebugUnitTest`. Configure release signing before assembling a release. Validate camera scanning, station locking, registry refresh, offline admission and reconnection on a physical device before distributing a signed build.

The backend API defaults to `https://viramayak.live/`; point a development build at your own backend before using operational data. Release binaries are distributed separately from this source repository.
