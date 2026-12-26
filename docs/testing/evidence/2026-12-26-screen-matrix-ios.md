# Evidence: a screen matrix on an iOS simulator — 2026-12-26

The claim under test: `tapdance matrix` of release 0.13.0 runs a scenario four times on one iOS
simulator, in light and dark, each at the default and the largest text size, puts the four last
screens side by side, notes a text that does not follow the text size, and puts the text size back.
Before this record the matrix had run on an Android emulator only
([record](2026-12-26-screen-matrix-android.md)), and `breaks/fixed-text-size.patch` of the iOS demo
app was only checked to apply.

**What this is not.** One Mac, one simulator model and iOS version, the demo app of this repository,
three matrices in seven minutes. The command came from this repository's build at the commit after
the release tag (the same code as release 0.13.0; `tapdance --version` printed `0.13.0`), not from
the npm package. Only the command line ran: MCP `run_screen_matrix` did not run on a device. No
matrix stopped early and no device was lost. The appearance cannot be read on iOS, so "put back" is
"set to light", and the simulator was a new one that was light before.

## Environment

| | |
| --- | --- |
| Tapdance | The build of this repository at `ccf1dd9`, version 0.13.0; mode `local` |
| Worker | The Simlock worker on the same Mac (0.6.0), agent-device as the iOS backend |
| Machine | A Mac with Apple silicon, macOS 26.5, Xcode 26.5 |
| Device | iOS simulator made by the worker for the lease: iPhone 16, iOS 26.5. One lease for the three matrices, released at the end |
| App | `examples/ios-demo`, built by its `build.sh`; then the same with `breaks/fixed-text-size.patch` |
| Scenario | `examples/ios-demo/signin.scenario.yaml`: ten steps, one checkpoint |
| Window | 2026-12-26 22:59 to 23:07 UTC |

## What happened

| Matrix | Status | Variants | Flags | Time |
| --- | --- | --- | --- | --- |
| The app as it is, on the simulator just booted | FAIL | `light-default` FAIL, the other three PASS | none | 171 s |
| The app as it is, again on the same simulator | PASS | 4 of 4 PASS | none | 93 s |
| The app with `breaks/fixed-text-size.patch` | PASS | 4 of 4 PASS | `Welcome, ada@example.com` (id `result`), in `light-largest` and `dark-largest` | 94 s |

- **The four screens are four different screens.** In `matrix.png` the two rows of the dark
  appearance are dark, and in the right-hand column every text of the app is larger than in the
  left-hand one. The iOS demo app follows both settings, unlike the Android demo app, which has a
  light theme only.
- **The break is the only flag.** With the patch the welcome text keeps a fixed font size: in the
  picture it stays small beside the grown title, fields and button, and the matrix lists it in both
  variants of the largest text size, with the reason "Its height did not grow at the largest text
  size: it may be cut off, or it does not follow the text size." The app as it is got no flag in
  either run. The status stayed PASS: the flag is a note.
- **The first variant of the first matrix failed, and not because of the matrix.** All ten steps
  passed; the check for fault-level log lines found one line of the app, from UIKit's keyboard
  (`Keyboard queue task timeout detected`), written about when the first text was typed, on a
  simulator that had just booted. Launching the app and signing in (steps 2 to 8) took 28 seconds
  there, 13 in the next variant and 8 to 9 in every later run. The same app on the same simulator
  gave four PASS in the next matrix. So a matrix on a simulator that has just booted can fail its
  first variant through the fault-log check.
- **A system notification is in one picture.** In the first matrix the last screen of
  `light-largest` shows a banner of the new simulator ("Ready for Apple Intelligence") above the
  app. It was not flagged and did not come back in the later matrices.
- **Settings put back.** Each matrix ended with `text size large (read), appearance light
  (assumed)`: the text size was read before the first run and set again, the appearance was set to
  light.
- **One lease.** The first matrix leased the simulator (a new one was made and booted in about
  half a minute); with `--keep-lease` the other two ran on it. `tapdance device release` released it, and
  the worker then showed no running and no leased device.

Every variant's run folder holds `proof-message.txt`. The one of a passing variant:

```
PASS
iOS demo sign-in
iPhone 16 (iOS 26.5)
0 failed, 0 unsure, 13 passed
git ccf1dd9f51aa (main)
```

## Not seen

- MCP `run_screen_matrix` on a device.
- A matrix that stops early; a lost device.
- An appearance other than light before the matrix, a text size other than the default before it.
- Another simulator model or iOS version, an iPad, an app that is not the demo app.
- A text that reaches outside its parent, the second kind of flag.
