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

`breaks/` holds patch files. Each breaks the app in a way the unit test does not see and the
scenario's steps do not see. The three of this table have run on a device; with these the welcome
text is still set and still in the UI tree.

| Patch | What it does | What catches it |
| --- | --- | --- |
| `breaks/invisible-welcome.patch` | The result text is drawn transparent, so nobody can read the welcome. | The comparison of the checkpoint's screenshot with a baseline run. |
| `breaks/crash-after-sign-in.patch` | The app crashes five seconds after a successful sign-in. | The `crashes` check every run makes. |
| `breaks/clipped-label.patch` | The result text gets a fixed height that fits the default text size only, so the welcome is cut off at the largest. | The "may be clipped" note of `tapdance matrix` ([a screen matrix](../../docs/scenarios.md#a-screen-matrix)): on an Android 14 emulator the matrix flagged the welcome text in both variants with the largest text size, and nothing else ([evidence](../../docs/testing/evidence/2026-12-26-screen-matrix-android.md)). |

The first two were caught on a Tapdance Cloud Android emulator, with the unit test passing on each
([evidence](../../docs/testing/evidence/2026-12-13-proof-broken-builds.md)): the invisible welcome by the
screenshot comparison (it passes without a baseline), the crash by the `crashes` check.

`breaks/` also holds fourteen patches planted for the [tester types](../../docs/tester-types.md). Each
puts into the app one thing that a type's list of what counts as a finding names. With each of them
the app builds and the unit test passes (no patch touches the sign-in rule), and, read step by step, the
scenario's own steps still pass. **They ran on an Android emulator on 2026-12-28: an agent in a
separate session followed the brief of each of the eleven built-in types once, against the app with
the set and, for `the-change`, the app with `enter-signs-in` alone. Each of the fifteen patches in
those two apps was reported by at least one session, and by each type its row names, with one
exception: `interrupted` did not report `forgets-email-on-return` in its first session, where it
came back at once, and did in a second, where it stayed away five seconds. That is one run for each
type, sorted from the sessions' reports: it does not say which type finds which the next time**
([evidence](../../docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). A row for `security` is
for a tester type of that name; `tapdance tester list` shows whether your build has it.

| Patch | What it does | Tester type whose list covers it | In the set, or alone |
| --- | --- | --- | --- |
| `breaks/clipped-label.patch` | In the table above. | `reads-everything` | set |
| `breaks/misspelt-title.patch` | The title reads "Tapdance Dmeo". | `reads-everything` | set |
| `breaks/error-at-start.patch` | The screen opens with "Invalid email or password", before anything was typed. | `first-run` | set |
| `breaks/double-sign-in.patch` | A second tap on Sign in within five seconds signs in a second time: the welcome is on the screen twice. | `in-a-hurry` | set |
| `breaks/forgets-email-on-return.patch` | After Home and a return to the app, the Email field is empty. | `interrupted` | set |
| `breaks/refusal-clears-email.patch` | A refused sign-in empties the Email field, also when the password was the reason. | `odd-input` | set |
| `breaks/colour-only-refusal.patch` | A refused sign-in shows a red bar and no text. | `accessibility-by-tree`, `odd-input` | set |
| `breaks/unlabelled-button.patch` | Adds a button with a cross that empties both fields; it has an icon and no label. | `accessibility-by-tree` | set |
| `breaks/back-does-nothing.patch` | Back does nothing on the screen, where it should leave the app. | `back-and-forth` | set |
| `breaks/stale-welcome.patch` | After the first accepted sign-in, a sign-in with another email still greets the first email. | `back-and-forth` | set |
| `breaks/asks-again.patch` | Adds a question, "Send me news?", with Yes and No; three seconds after No it is back. | `says-no` | set |
| `breaks/waits-forever-offline.patch` | Makes Sign in ask for a network; with none it shows "Signing in..." and nothing more. | `offline` | set |
| `breaks/sign-out-keeps-password.patch` | Adds a Sign out button; it leaves the password in the Password field. | `security` | set |
| `breaks/plain-password-field.patch` | The Password field is an ordinary text field: the password is shown as typed. | `security` | set |
| `breaks/enter-signs-in.patch` | A change, "the Enter key in the Password field signs in", that hands the two fields over the wrong way round. | `the-change` | alone: the type tests one change, and the patch is that change |
| `breaks/crash-after-sign-in.patch` | In the table above. | the types whose list names a crash | alone: the crash ends the session |
| `breaks/invisible-welcome.patch` | In the table above. | none: no list names a text that is in the UI tree and cannot be seen | alone: it hides the welcome that other patches change |

The table also places the three patches of the table above. `waits-forever-offline` keeps the
scenario passing on a device that has a network, and not on one that has none.

Lines of the lists that have no patch, because the app has one screen, no list, no saved data, no
permission request and no link into it: an item shown twice or a deleted item that is back, first-run
screens shown again, a draft lost after the app was ended, a refused system permission, something sent
twice once the network is back, a screen opened from outside the app with nobody signed in, and a
neighbouring screen with old data.

`breaks/planted-set.txt` names the patches that apply together, one a line, in the order to apply
them: none of them ends the session or keeps a sign-in from succeeding. The app with all of them
ran on an Android emulator in those sessions. To make that app in a copy of this folder outside the
repository:

```bash
cp -R examples/android-demo /tmp/android-demo-planted && cd /tmp/android-demo-planted
while read -r patch; do git apply -p3 "breaks/$patch"; done < breaks/planted-set.txt
./test.sh      # still "6 passed"
./build.sh
```

The planted patches carry context lines only below each change, so that several can change one place
and still apply one after the other. `git apply` takes them; `patch` does not.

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
