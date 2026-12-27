# Evidence: the `right-to-left` and `long-words` variants on an Android emulator and an iOS simulator — 2026-12-27

`tapdance matrix --variants light-default,right-to-left,long-words` with the two demo apps, on one
Android emulator and one iOS simulator.

**What these runs are not.** One emulator model (API 34) and one simulator model on one Mac. The
demo apps have no Arabic and no German texts, so no translated screen was seen on either platform
and `long-words` shows the same screen as the default. The Android demo app does not declare
`android:supportsRtl`; for these runs only, the built app got `android:supportsRtl="true"` (the
repository's app is unchanged). Android 13 (API 33), the refusal below API 33, the MCP tool and a
worker guard in front of the worker were not run. Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/variants-language` at the commit that is `1632553` in the branch now: the runs were made before the branch was rebased onto `main` (the code under `packages` is the same before and after), and before the later commit that refuses a `launch_app` step of another app than `app.id` on Android, a refusal that did not run on a device |
| Machine | A Mac with Apple silicon, its local worker on Simlock 0.12.0 with agent-device 0.22.15 |
| Android device | Android emulator: Pixel 8, API 34 |
| Android app | `examples/android-demo` with `signin.scenario.yaml` as it is in the repository (it installs its app and has `launch_app` with `relaunch: true`); the built app with `android:supportsRtl="true"` |
| iOS device | iOS simulator: iPhone 16, iOS 26.5 |
| iOS app | `examples/ios-demo` with `signin.scenario.yaml` as it is in the repository |

## Android

```
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,right-to-left,long-words --keep-lease
tapdance device shell -- cmd locale get-app-locales dev.tapdance.demo
tapdance matrix examples/android-demo/signin.scenario.yaml --variants right-to-left,light-default --keep-lease
tapdance device shell -- cmd locale get-app-locales dev.tapdance.demo
```

- First run: PASS, 3 passed, 39.1 s. The put-back line: `text size large (read), appearance light
  (read), the app's own language cleared`. `matrix.json`: `variants[1].language` is `ar`,
  `variants[2].language` is `de`, `restored.language` is `{value: "system", source: "assumed",
  done: true}`.
- **The app ran in Arabic under `right-to-left`.** On the sheet the app's title bar has its title
  at the right edge in that variant and at the left edge in the other two. The scenario installs its
  app, so the language was set after the install and was still there after the relaunch.
- The fields and the button in the middle of the screen look the same in all three: the demo app
  centres them. The status bar is not mirrored: the device's own language is not changed.
- After the run, `get-app-locales` answered `Locales for dev.tapdance.demo for user 0 are []`:
  the app's own language was cleared.
- Second run, the language variant first: PASS, 2 passed, 24.9 s; `light-default` after
  `right-to-left` has its title at the left edge again, and the list of the app's languages is
  empty after the run.

## iOS

```
tapdance device setting language
tapdance matrix examples/ios-demo/signin.scenario.yaml --variants light-default,right-to-left,long-words --keep-lease
tapdance device setting language
```

- PASS, 3 passed, 107.3 s. The put-back line names the language that was read before the run
  (`language … (read)`), and `tapdance device setting language` answered the same value before and
  after the run. `restored.language.source` is `read`, `done` is `true`.
- **The three screens look the same.** The demo app has no Arabic and no German localization, so
  it kept its own language and direction, as the docs say such an app does.

Both devices were released after their runs.

## Not shown by these runs

- An app with Arabic or German texts on either platform, so no screen with long words and no
  right-to-left screen on iOS.
- Android 13 (API 33), and the refusal on an emulator below API 33.
- A scenario that does not install its app (the language set before the first step).
- The MCP tool `run_screen_matrix` with these variants, and the new guard rule on a real worker
  guard.
