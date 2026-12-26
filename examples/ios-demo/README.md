# iOS demo app

A one-screen SwiftUI sign-in form for exercising Tapdance end to end on an iOS simulator: labelled
fields with accessibility identifiers (`email`, `password`, `sign-in`, `result`) and a result text.

Build (macOS with Xcode; no Xcode project needed):

```bash
examples/ios-demo/build.sh   # prints the path to build/TapdanceDemo.app
```

Drive it:

```bash
tapdance device lease --platform ios --device "iPhone 16"
tapdance app install examples/ios-demo/build/TapdanceDemo.app
tapdance app launch dev.tapdance.demo
tapdance ui type "ada@example.com" --id email
tapdance ui type "secret1" --id password
tapdance ui tap --text "Sign in"
tapdance ui wait --text "Welcome, ada@example.com"
tapdance screenshot
tapdance device release
```

Or replay the same flow from a scenario file, which writes a report and a proof page with evidence
(see [docs/scenarios.md](../../docs/scenarios.md)). It passed on a real iPhone 16
simulator on 2026-12-14 ([evidence](../../docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).

```bash
tapdance run examples/ios-demo/signin.scenario.yaml
```

## Unit test

The sign-in rule (`SignIn.swift`: an email with an "@", a password of four characters or more) has a
unit test that runs on the Mac with `swiftc` alone, no simulator and no Xcode project:

```bash
examples/ios-demo/test.sh   # prints "6 passed"
```

## Builds broken on purpose

`breaks/` holds three patch files. Each breaks the app in a way the unit test does not see and the
scenario's steps do not see: the welcome text is still set and still in the UI tree.

| Patch | What it does | What caught it |
| --- | --- | --- |
| `breaks/invisible-welcome.patch` | The result text is drawn in the background colour, so nobody can read the welcome. | The comparison of the checkpoint's screenshot with a baseline run. |
| `breaks/crash-after-sign-in.patch` | The app crashes five seconds after a successful sign-in. | The `crashes` and `fault_logs` checks every run makes. |
| `breaks/fixed-text-size.patch` | The result text gets a fixed font size, so the welcome does not follow the device's text size. | Meant for the "may be clipped" note of `tapdance matrix` ([a screen matrix](../../docs/scenarios.md#a-screen-matrix)), which noted the welcome text, and only it, as one whose height did not grow ([evidence](../../docs/testing/evidence/2026-12-26-screen-matrix-ios.md)). |

The first two ran on an iPhone 16 simulator on 2026-12-14
([evidence](../../docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)): the unit test printed
"6 passed" with each patch applied, and `tapdance run` ended with FAIL for both.

```bash
examples/ios-demo/build.sh
tapdance run examples/ios-demo/signin.scenario.yaml --out runs/ios-good   # the build you trust

git apply examples/ios-demo/breaks/invisible-welcome.patch
examples/ios-demo/test.sh                                                 # still "6 passed"
examples/ios-demo/build.sh
tapdance run examples/ios-demo/signin.scenario.yaml --out runs/ios-broken --baseline runs/ios-good
git apply -R examples/ios-demo/breaks/invisible-welcome.patch             # back to the good app
```

Open `runs/ios-broken/proof.html` for the verdict, the two screenshots and the difference.

Or ask your agent: *"Lease an iOS simulator, install examples/ios-demo/build/TapdanceDemo.app, sign in
as ada@example.com with password secret1, and confirm the welcome message with a screenshot."*

The integration test can use it too: `TAPDANCE_IT_APP=examples/ios-demo/build/TapdanceDemo.app
TAPDANCE_IT_APP_ID=dev.tapdance.demo`.
