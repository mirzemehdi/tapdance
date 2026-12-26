# Android demo app

A one-screen sign-in form (Email, Password, Sign in, result text) for exercising Tapdance on an Android
emulator. Built with the Android SDK's own tools — `aapt2`, `javac`, `d8`, `zipalign`, `apksigner` —
so it needs no Gradle and no resources. Needs a JDK (17+), build-tools and an `android-34`+ platform.

```bash
examples/android-demo/build.sh   # prints the path to build/TapdanceDemo.apk (debug-signed)
```

```bash
tapdance device lease --platform android --device "Pixel 8"
tapdance app install examples/android-demo/build/TapdanceDemo.apk
tapdance app launch dev.tapdance.demo
tapdance ui type "ada@example.com" --text Email
tapdance ui type "secret1" --text Password
tapdance ui tap --text "Sign in"
tapdance ui wait --text "Welcome, ada@example.com"
tapdance screenshot
tapdance device release
```

Or replay the same flow from a scenario file, which writes a report and a proof page with evidence
(see [docs/scenarios.md](../../docs/scenarios.md)). The whole file passed on a Tapdance Cloud Android
emulator ([evidence](../../docs/testing/evidence/2026-12-13-proof-broken-builds.md)).

```bash
tapdance run examples/android-demo/signin.scenario.yaml
```

## Unit test

The sign-in rule (`SignIn.java`: an email with an "@", a password of four characters or more) has a
unit test that needs only a JDK, no Android SDK and no device:

```bash
examples/android-demo/test.sh   # prints "6 passed"
```

## Builds broken on purpose

`breaks/` holds three patch files. Each breaks the app in a way the unit test does not see and the
scenario's steps do not see: the welcome text is still set and still in the UI tree.

| Patch | What it does | What catches it |
| --- | --- | --- |
| `breaks/invisible-welcome.patch` | The result text is drawn transparent, so nobody can read the welcome. | The comparison of the checkpoint's screenshot with a baseline run. |
| `breaks/crash-after-sign-in.patch` | The app crashes five seconds after a successful sign-in. | The `crashes` check every run makes. |
| `breaks/clipped-label.patch` | The result text gets a fixed height that fits the default text size only, so the welcome is cut off at the largest. | The "may be clipped" note of `tapdance matrix` ([a screen matrix](../../docs/scenarios.md#a-screen-matrix)): on an Android 14 emulator the matrix flagged the welcome text in both variants with the largest text size, and nothing else ([evidence](../../docs/testing/evidence/2026-12-26-screen-matrix-android.md)). |

The first two were caught on a Tapdance Cloud Android emulator, with the unit test passing on each
([evidence](../../docs/testing/evidence/2026-12-13-proof-broken-builds.md)): the invisible welcome by the
screenshot comparison (it passes without a baseline), the crash by the `crashes` check.

The app has one look, a light theme only: in a screen matrix its dark row looks like its light row.

`build.sh` signs every build with a new debug key, and a device refuses an app whose key differs from
the installed one (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). Remove the app before the first run of each
new build: `tapdance app uninstall dev.tapdance.demo`.

```bash
examples/android-demo/build.sh
tapdance run examples/android-demo/signin.scenario.yaml --out runs/android-good   # the build you trust

git apply examples/android-demo/breaks/invisible-welcome.patch
examples/android-demo/test.sh                                                     # still "6 passed"
examples/android-demo/build.sh
tapdance app uninstall dev.tapdance.demo                                          # the new build has a new key
tapdance run examples/android-demo/signin.scenario.yaml --out runs/android-broken --baseline runs/android-good
git apply -R examples/android-demo/breaks/invisible-welcome.patch                 # back to the good app
```

Open `runs/android-broken/proof.html` for the verdict, the two screenshots and the difference.

Integration test: `TAPDANCE_IT_PLATFORM=android TAPDANCE_IT_APP=examples/android-demo/build/TapdanceDemo.apk
TAPDANCE_IT_APP_ID=dev.tapdance.demo pnpm test:integration`.

`./build.sh --aab` also builds `build/TapdanceDemo.aab` with bundletool (set `BUNDLETOOL` to its .jar, or
put it in `~/.tapdance/tools/bundletool/`). `tapdance app install build/TapdanceDemo.aab` turns it back
into a universal APK before uploading.
