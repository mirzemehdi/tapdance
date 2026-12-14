# Evidence: builds broken on purpose, caught on the Android demo app — 2026-12-13

The claim under test: a build that is broken on purpose, and that the app's unit test still passes,
is caught by `tapdance run`, with evidence files. It was tested with the repository's Android demo
app (`examples/android-demo`) and its two patch files under `breaks/`, on an Android device of the
deployed Tapdance Cloud service. Both breaks were caught. This was also the first run on a device of
scenario checkpoints (Y-18), the checks, `--out`, `--baseline` and the verdict (Y-19), the comparison
of screenshots (Y-06), the proof page (Y-20) and the smaller MCP screenshot (Y-21).

**What this run is not.** One machine, one Android emulator type, one screen of a demo app that does
not move. Each broken build ran twice (with and without a baseline) and the good build five times;
that is not a measure of how often the same build compares as equal. iOS was not part of it: nothing
here says anything about an iOS simulator, the iOS status-bar strip or iOS crash reports. Six things
did not work as they should or read badly; they are listed under "Found in this run", as they were in
this run.

## Environment

| | |
| --- | --- |
| Client | Built from `main` at `14ffb84` (`pnpm build`); it reports version 0.6.2, and the features under test are not in a release yet |
| Build machine | Linux, Node 22.22.2, pnpm 10.20.0, OpenJDK 17.0.19, Android build-tools 36.0.0, platform `android-34` |
| Service | The deployed Tapdance Cloud service, `provider: "cloud"` |
| Device | Android emulator: Pixel 8 profile, Android API 34, screen 1080 × 2400 |
| Window | 2026-12-13 22:18 to 22:33 UTC |

## The three builds

`examples/android-demo/test.sh` printed `6 passed` for all three sources: the unit test does not see
either break.

| Build | Source | Unit test | APK SHA-256 (first 16) |
| --- | --- | --- | --- |
| good | `main` as it is | `6 passed` | `9f7696c1899ce12f` |
| invisible welcome | `breaks/invisible-welcome.patch` applied | `6 passed` | `9c114824d8f2d8e0` |
| crash after sign-in | `breaks/crash-after-sign-in.patch` applied | `6 passed` | `dc3d3fe92e3db5ed` |

Each patch was removed again with `git apply -R`; the clone was clean at the end.

## The runs

All with `tapdance run examples/android-demo/signin.scenario.yaml --out <folder>`, one at a time.
"Baseline" is `--baseline` with the folder of the first good run. Exit code 12 is a failed scenario.

| Run | Build | Baseline | Verdict | Exit | Time | `crashes` | `fault_logs` | `accessibility` | `frames` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| good-1 | good | no | PASS | 0 | 38 s | pass | pass | pass | info |
| good-2 | good | yes | PASS | 0 | 24 s | pass | pass | pass | info |
| good-3 | good | yes | PASS | 0 | 24 s | pass | pass | pass | info |
| invisible-plain | invisible welcome | no | PASS | 0 | 27 s | pass | pass | pass | info |
| invisible-vs-good | invisible welcome | yes | **FAIL** | 12 | 20 s | pass | pass | pass | info |
| crash-plain | crash after sign-in | no | **FAIL** | 12 | 34 s | **fail** | unsure | pass | info |
| crash-vs-good | crash after sign-in | yes | **FAIL** | 12 | 32 s | **fail** | **fail** | pass | info |
| good-after | good, built again | yes | PASS | 0 | 28 s | pass | pass | pass | info |
| good-recorded | good, built again | no | PASS | 0 | 25 s | pass | pass | pass | info |

In every run above all nine steps passed, the `checkpoint` (step 8) and the seven second wait
included. Each folder held `report.json`, `report.md`, `proof.html`, `proof.md`,
`step-08-checkpoint.png`, `step-08-tree.json` and `step-08-audit.json`. One more run failed at its
first step for a reason of its own (finding 1) and is not in the table.

The accessibility audit of the demo screen: no errors, two `small-target` warnings (the Email and
Password fields are 45 dp high, under the 48 dp minimum). Warnings do not fail the check.

## The breaks

| Break | Without a baseline | With the baseline | Caught by |
| --- | --- | --- | --- |
| Invisible welcome | PASS: the text is still in the UI tree, and the audit does not see transparent text | FAIL | The comparison of the checkpoint's screenshot |
| Crash after sign-in | FAIL | FAIL | The `crashes` check |

**Invisible welcome.** The output of the run with the baseline:

```text
✗ checkpoint "signed in": The UI tree is the same as the baseline but the screenshot differs: 0.272 % of the pixels (limit 0.020 %); the changed pixels are red in the last file
```

`step-08-diff.png` shows this run's screen in grey with the welcome line in red, and nothing else in
red. The share is about thirteen times the limit.

**Crash after sign-in.** The output of the run without a baseline:

```text
✗ check crashes: dev.tapdance.demo crashed during the run
```

`report.json` and the proof page carry the stack trace
(`java.lang.IllegalStateException: Demo break: crash after sign-in`, at `MainActivity.java:51`). The
app crashed five seconds after the welcome, inside the scenario's wait, so the checkpoint before it
passed and, with the baseline, compared as the same screen.

**Back to the good build.** The run after the two broken builds (good-after) passed with `crashes`
pass: the earlier crash on the same device was not counted, as only what a run adds counts.

## The same build compared with itself

good-2, good-3 and good-after were each compared with good-1:

```text
| signed in | PASS | The same UI tree as the baseline, and the same screenshot (0.000 % of the pixels differ, limit 0.020 %) |
```

A count made outside Tapdance on the same PNG files: good-2 and good-3 differ from good-1 in 155 and
482 pixels over the threshold, all in rows 14 to 46, which is the status-bar clock. The comparison
leaves those rows out, and the rest of the screen was the same pixel for pixel. No diff file was
written. A text cursor is in the Password field in every checkpoint screenshot; it was in the same
state each time here, which five runs do not prove for every run.

## The proof page

`proof.html` of good-1, invisible-vs-good and crash-plain was opened from disk in headless Chromium
at 1280 px and 360 px wide.

| Check | Result |
| --- | --- |
| Verdict at the top | Matches the run in all three |
| Checkpoint screenshot | Shown; with the baseline: the baseline's, this run's and the difference |
| Checks | Listed; the failed `crashes` check with its stack trace |
| Network requests | None |
| 360 px | Nothing cut off, nothing overlapping |

`proof.md` reads as a short summary for a pull request: the verdict, what failed or was undecided,
the checkpoints, the checks, the steps folded away.

**A run with a recording** (good-recorded: the scenario with `start_recording` first and
`stop_recording` last): `recording.mp4` (18.9 s) is in the folder and the page plays it. The page
says the checkpoint was taken 0:10 into the recording (`recordingOffsetMs` 10536). A frame at 10.5 s
shows the welcome and a frame at 8.5 s does not.

## MCP screenshot size

`take_screenshot` on the same device through `tapdance mcp`:

| Call | Inline image |
| --- | --- |
| As it is | 450 × 1000, with `image` reporting the full size 1080 × 2400 |
| `full_size: true` | 1080 × 2400 |

## Found in this run

Findings 2 to 6 were changed afterwards. The changes for 2, 3 and 5 and the step count of 6 then ran
on an iOS simulator ([evidence](2026-12-14-proof-broken-builds-ios.md)); the changes for 4 and for the
refused install of 6 are unit-tested only.

1. **A second build of the demo app does not install over the first.** `build.sh` makes a new debug
   key on every build, so the next `tapdance run` fails at its first step with
   `INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package dev.tapdance.demo signatures do not match
   newer version`. The error's own hint (uninstall first) is right:
   `tapdance app uninstall dev.tapdance.demo` before the first run of each new build. The demo's
   README did not say so; it does now.
2. **The last line counts steps, not criteria.** A run that fails on a checkpoint or a check prints
   `FAIL Android demo sign-in · 9 passed, 0 failed, 0 skipped`. `proof.html` and `proof.md` count
   criteria ("1 failed, 0 unsure, 12 passed").
3. **Two evidence files are written outside the `--out` folder.** The crash log and the fault-log
   file that the checks point to go to the session's artifacts folder, and `proof.md` lists that
   absolute path. The folder is then not complete on its own.
4. **`fault_logs` gave two answers for the same crash.** crash-plain: `unsure` ("was not running
   after the last step, so its log lines could not be told apart"); crash-vs-good, the same APK:
   `fail` with two lines. The verdict was FAIL both times through `crashes`.
5. **The comparison reports a share only.** No count of changed pixels, no image size and nothing
   about the rows it left out are in the output or in `report.json`.
6. Smaller: the first line says "(8 steps)" and nine are listed, as installing the app is
   a step; in the run that failed at the install, `crashes` and `fault_logs` say "pass … during the
   run" for an app that never ran.

## Not shown by this run

- Anything on iOS.
- A screen that moves (an animation, a list that loads, a keyboard that is open): the demo screen is
  still, and the limits of the comparison (32 of 255 per channel, 0.020 % of the pixels) were only
  shown to hold for it.
- A crash that happens after the run has ended, or a crash of another process.
- MCP `run_scenario`: the runs above were made with the CLI.
