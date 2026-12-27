# Evidence: the `small-screen`, `tablet` and `oldest-os` variants on Android emulators and iOS simulators — 2026-12-27

`tapdance matrix --variants` with the three variants that run on a device of their own, with the two
demo apps, on the local worker of one Mac.

**What these runs are not.** One host, one run of each command, the command line only. The MCP tool
`run_screen_matrix` with these variants was not run. No host without a fitting model, no device that
could not be leased, and nothing on Tapdance Cloud. The iOS demo app is built for iPhone only, so
what `tablet` shows for an app built for iPad was not seen. The code that ran is the first state of
this change: the rules added after these runs (below, "Not shown by these runs") have unit tests
only. Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | The command line built from the branch `feat/variants-other-device` before it was rebased onto `main`, and before the later changes of the same branch named under "Not shown by these runs" |
| Machine | A Mac with Apple silicon, its local worker |
| Android devices | Android emulators. The host offers API 31, 33 and 34 in general, API 34 only for Pixel 8, and 31, 33 and 34 for Pixel 6 |
| Android app | `examples/android-demo` with `signin.scenario.yaml` as it is in the repository (device Pixel 8, API 34; the app's `minSdkVersion` is 26), and a copy of that scenario with `device: Pixel 6` and an absolute `app.path` |
| iOS devices | iOS simulators. The host offers iOS 18.5 and 26.5 for iPhone 16 |
| iOS app | `examples/ios-demo` with `signin.scenario.yaml` as it is in the repository (device iPhone 16, iOS 26.5); the app is built for iPhone only |

## Android

```
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,small-screen,tablet,oldest-os
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,small-screen,tablet
tapdance matrix <the copy with device: Pixel 6> --variants light-default,oldest-os
```

- **First command: refused before any lease, exit code 2.** `[USAGE] The variant oldest-os would run
  on the scenario's own device: Android API 34 is the oldest the host offers for Pixel 8, and the
  app runs on 26 or later`. The host starts Pixel 8 on API 34 only.
- **Second command: exit code 0, 274.6 s.** `light-default` PASS on Pixel 8 (API 34);
  `small-screen PASS on Small Phone (android 34)`; `tablet PASS on Pixel Tablet (android 34)`. The
  put-back line: `settings put back: text size large (read), appearance light (read)`. No device
  was held after the run.
- **Third command: exit code 0, 212.4 s.** `light-default` PASS on Pixel 6 (API 34);
  `oldest-os PASS on Pixel 6 (android 31)`: the lowest of the three levels the host offers for
  Pixel 6, above the app's minimum of 26. No device was held after the run.

### Refusals

Each was refused before any lease, and no device was held afterwards except the one named.

- `--keep-lease` with `tablet`: exit code 2, `USAGE`, "…the matrix cannot keep the scenario's
  device".
- `--variants tablet` alone: exit code 2, `USAGE`, "…name at least one variant that runs there".
- A session that already held Pixel 8: exit code 3, `LEASE_ALREADY_HELD`. That device was still
  held after the refusal, and was released by hand.

## iOS

```
tapdance matrix examples/ios-demo/signin.scenario.yaml --variants light-default,small-screen,tablet,oldest-os
```

Exit code 12 (one variant failed), 391.0 s. No device was held after the run.

- `light-default` PASS on iPhone 16 (iOS 26.5).
- `small-screen PASS on iPhone SE (3rd generation) (ios 26.5)`.
- **`tablet FAIL on iPad Pro 13-inch (M5) (16GB) (ios 26.5)`.** The demo app is built for iPhone
  only, and iPadOS shows it in a window. Steps 1 to 3 passed: install, launch, and `expect_visible`
  of the id `email`. Step 4, `type_text` into the id `email`, failed with `ELEMENT_NOT_FOUND` ("No
  focused text input was available for typing"), and the later steps were not run. This is a
  failure seen, not explained: whether typing works on an iPad with an app built for iPad is not
  known.
- `oldest-os PASS on iPhone 16 (ios 18.5)`: the lower of the two versions the host offers for
  iPhone 16.
- `matrix.json`: each of the three variants has `device` with `model`, `osVersion`, `leased: true`
  and `released: true`, and its own `restored`.
- `matrix.png`: the screen of the scenario's device first, then one picture per row for the three
  other devices. The tablet's picture is the screenshot of its failure.

## Time

On this host each lease of another device took roughly 60 to 100 s more than a variant on the kept
device.

## Not shown by these runs

- The MCP tool `run_screen_matrix` with these variants.
- A host with no model that fits a rule, and a device that cannot be leased as a failed variant.
- `oldest-os` choosing by an iOS app's `MinimumOSVersion` above the host's lowest version.
- An app built for iPad under `tablet`.
- Tapdance Cloud.
- What was added to the branch after these runs, which has unit tests only: a model passed over
  because the host says it cannot start the scenario's `os_version`; the own-device check of
  `oldest-os` for a model that starts one version only; the scenario's model found whatever its
  letter case; the note of a host that lists nothing in the refusal; the list of variants not run
  after an early stop (`notRun`).
- A put-back or a release of another device that fails.
