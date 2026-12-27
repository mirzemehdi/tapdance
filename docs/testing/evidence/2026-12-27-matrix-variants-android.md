# Evidence: `landscape` and `reduced-motion` on an Android emulator — 2026-12-27

The claim under test: `tapdance matrix <file> --variants light-default,landscape,reduced-motion`
runs the scenario once per name on one kept device, the `landscape` run shows the app in landscape,
the `reduced-motion` run has the animations off, an app locked to portrait gets a note and not a
failure, and the device is left as it was.

The first runs, with Tapdance built from `main`, showed that the `landscape` run was in portrait
most of the time, and that an app locked to portrait stopped the matrix. Both are fixed on the
branch `fix/landscape-after-launch`. Two runs are of that branch on Simlock 0.6.0 and agent-device
0.21.36, and a last one is of the branch with `main` merged in, on Simlock 0.12.0 and agent-device
0.22.15.

**What these runs are not.** One device model and one Android version, on the emulator inside a
GitHub-hosted runner, plus one emulator on a Mac for the cause. The command line only: MCP
`run_screen_matrix` with `variants` was not run on a device. Nothing here is iOS: on a simulator
`landscape` passed once with the old order
([record](2026-12-27-simlock-0.12-agent-device-0.22.md)), and the new order (below) applies there
too and has not run. That the animations are off
during the `reduced-motion` run was not observed, only that the run passes and what the device
answers after it. It is not in a release.

## Environment

| | |
| --- | --- |
| Where | A workflow started by hand in the public test repository of the [earlier records](2026-12-26-screen-matrix-android.md). It checks out this repository at a ref, builds it (`pnpm install --frozen-lockfile`, `pnpm build`) and runs `node packages/cli/dist/main.js matrix` |
| Runner | GitHub-hosted `ubuntu-latest` of a public repository (image `ubuntu-26.04`, version 20261214.36.1) |
| Device | Pixel 8 profile, system image `android-34;google_apis;x86_64` (Android 14), screen 1080×2400. In all runs but the last, the emulator and the worker of `actions/android-emulator@v0.13.0` (Simlock 0.6.0, agent-device 0.21.36), and only the command under test from the ref. In the last run the worker was the branch's own too (`tapdance worker install`; `doctor` named Simlock 0.12.0) |
| App | `examples/android-demo`, built on the runner with `build.sh`, with `signin.scenario.yaml` as it is in the repository; the same app with `android:screenOrientation="portrait"` added to its activity for the locked case; and the system's Settings app with a scenario of two steps (launch, wait) |
| Runs of `main` | [52028267349](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52028267349), then four shorter ones that looked for the cause: [52038533201](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52038533201), [52039396213](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52039396213), [52040248603](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52040248603), [52041468538](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52041468538). One more run was cancelled at its time limit, in a diagnostic step of the workflow, and left no log |
| Runs of the fix | [52046312211](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52046312211) and [52047179059](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52047179059), both of the branch at commit `9f5ffe1`, 8 minutes each; then [52052398180](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52052398180) at commit `35a05da`, with `main` merged in, 7 minutes |

## What `main` did

| Matrix | Result |
| --- | --- |
| The demo app, `light-default,landscape,reduced-motion` | PASS, 3 passed. In four of the five runs the `landscape` run had the note "The last screen is portrait: the app did not turn." and a screen of 1080×2400; in one it was in landscape (2400×1080) |
| The demo app locked to portrait, `light-default,landscape` | FAIL, exit code 12: `✗ stopped at landscape: DEVICE_ERROR The screen did not turn to landscape-left: dev.tapdance.demo stays portrait` |

- **`reduced-motion` ran and passed every time**, and the animations were put back:
  `animations on (assumed)`, on an emulator just made, where
  `settings get global animator_duration_scale` answers `null`.
- **The put-back was right every time.** Each matrix ended with the text size, the appearance and
  the orientation put back, and `tapdance device setting orientation` after it answered
  `The screen is portrait (1080×2400)`.
- **`landscape` was in portrait for an app that can turn.** The demo app has no orientation lock,
  and the same matrix turned it once in five runs. The note was true, its reason was not: the app
  was never asked to turn.

## The cause

Reproduced by hand on a Pixel 8 emulator of a Mac's local worker, one command at a time, reading
`dumpsys settings` through `tapdance device shell` after each:

1. `tapdance device setting orientation landscape`: `user_rotation` is 1, written by
   `pkg:com.android.shell`. The screen is in landscape.
2. The Home Screen comes to the front, then an app is opened: `user_rotation` is 0 and the display
   is at `ROTATION_0`, written by `pkg:android`. Android itself took the turn back.
3. Stopping an app and starting it again without the Home Screen in between keeps the turn.

The matrix set the orientation before the run's first step. The first step of a scenario is as a
rule `launch_app`, and an install or a relaunch shows the Home Screen on the way, so the app opened
in portrait. One run in five kept the turn, and the Settings app kept it more often than the demo
app; the likely reason, not measured, is how long the Home Screen is in front.

## The fix

- **The matrix sets `landscape` after each `launch_app` step that passed**, not before the first
  step. A scenario with no `launch_app` step gets it before the first step, as before. `runScenario`
  has a new option for this, `afterStep`, called after each step that passed.
- **An app that keeps its orientation is not an error of the matrix.** The provider marks that
  refusal (`details.reason: "app-keeps-orientation"`), the matrix goes on with the run, and the
  variant gets its note with the status its run had. Any other refusal of the turn is still an
  error: before the first step it is an error of the command in the first run and stops the matrix
  in a later one, after a `launch_app` step it fails that step.

## The runs of the fix

Four matrices on one lease (`--keep-lease`), one after another, twice. Both runs gave the same
results; the times are of the first and the second.

| Matrix | Variants | The `landscape` screen | Status | Took |
| --- | --- | --- | --- | --- |
| The demo app, `light-default,landscape,reduced-motion` | 3 passed | 2400×1080 | PASS | 196.7 s and 189.0 s, with the first lease, which boots the emulator |
| The demo app locked to portrait, `light-default,landscape` | 2 passed | 1080×2400, with the note | PASS | 81.0 s and 81.5 s |
| The Settings app, `light-default,landscape,reduced-motion` | 3 unsure | 2400×1080 | UNSURE | 20.2 s and 21.1 s |
| The Settings app after `tapdance device setting animations off`, `light-default,landscape` | 2 unsure | 2400×1080 | UNSURE | 11.2 s and 11.0 s |

- **The demo app is in landscape**, at the scenario's checkpoint and at the last screen: the
  heading, both text fields, the button and the welcome text are on the wide screen.
- **The locked app has the note and the matrix goes on.** Its line:
  `✓ landscape PASS … The last screen is portrait: the app did not turn.` The refused turn took
  about a minute: that run took about 65 s where the same run of the app as it is took about 20 s.
- **The device was left as it was.** After every matrix `tapdance device setting orientation`
  answered `The screen is portrait (1080×2400)`, and each matrix ended with
  `settings put back: text size large (read), appearance light (read), orientation portrait (read)`,
  with `animations on (assumed)` after the first matrix and `animations on (read)` after the third.
- **The animation scale, read in the second run** with
  `settings get global animator_duration_scale`: `1` after the first and the third matrix, which
  both ran `reduced-motion`. In the fourth, `0` before and `0` after: a matrix with `landscape` and
  without `reduced-motion` did not touch the animations.
- **UNSURE on Settings is the scenario's**: it has no checkpoint.

On the Mac's emulator the fixed matrix passed two runs of two with the demo app in landscape
(2400×1080) at the checkpoint and at the last screen. Earlier runs there are not counted: the
emulator was under load from the hand checks before them and had system dialogs in front.

## With `main` merged in: Simlock 0.12.0 and agent-device 0.22.15

`main` moved to these versions while the fix was open. agent-device 0.22.15 waits 15 s for the
display to turn and then answers `orientation landscape-left did not take effect: the display still
reports rotation 0 after 15000ms`. The provider passed that on as it was: with the Home Screen in
front the turn was an error ([record](2026-12-27-simlock-0.12-agent-device-0.22.md)), and an app
that keeps its orientation would not have been told apart. Commit `35a05da` reads that answer as
the earlier ones: after one try, the screen's shape and the app in front decide.

Run [52052398180](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52052398180), the same four matrices:

| Matrix | Variants | The `landscape` screen | Status | Took |
| --- | --- | --- | --- | --- |
| The demo app, `light-default,landscape,reduced-motion` | 3 passed | 2400×1080, at the checkpoint too | PASS | 214.4 s, with the first lease |
| The demo app locked to portrait, `light-default,landscape` | 2 passed | 1080×2400, with the note | PASS | 48.3 s |
| The Settings app, `light-default,landscape,reduced-motion` | 3 unsure | 2400×1080 | UNSURE | 20.2 s |
| The Settings app after `tapdance device setting animations off`, `light-default,landscape` | 2 unsure | 2400×1080 | UNSURE | 11.2 s |

The put-back lines, the orientation read after each matrix and the animation scale (`1`, `1`, then
`0` before and `0` after) were the same as in the runs before. The locked app's `landscape` run
took 30 s where it took about 65 s on the earlier versions: one refused try of 15 s, not three.
`doctor` had the one warning the record of these versions names (the proxy's agent-device 0.22.4).

## Not seen

- `landscape` on an iOS simulator with the new order.
- A scenario that goes to the Home Screen in the middle of its run. By the cause above it loses the
  turn again, and the matrix sets it only after a `launch_app` step.
- A refused turn that is not an app keeping its orientation, and a turn asked while the Home Screen
  is still in front right after a `launch_app` step: the device then answers without turning. All
  nine `landscape` runs of an app that can turn were in landscape.
- An app locked to landscape under a variant that is not `landscape`: by the code that refusal
  still stops the matrix.
- The animations during the `reduced-motion` run. The demo app has no animation to tell by.
- A device whose animation scales are neither all 1 nor all 0, and a device that was in landscape
  before the matrix.
- Other device models, a tablet, a foldable, and Android versions other than 14.

## Found on the way, not changed

- `tapdance device setting animations` with no value is refused
  (`settings animations requires a state: on|off`), so the animations cannot be read that way. The
  workflow reads `settings get global animator_duration_scale` through `tapdance device shell`.
- `tapdance device shell` returns the end of a long output, not all of it.
