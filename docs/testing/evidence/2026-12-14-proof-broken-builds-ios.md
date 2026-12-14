# Evidence: builds broken on purpose, caught on the iOS demo app — 2026-12-14

The claim under test: a build that is broken on purpose, and that the app's unit test still passes,
is caught by `tapdance run`, with evidence files. The
[Android run](2026-12-13-proof-broken-builds.md) tested it the day before. This run tested it with
the repository's iOS demo app (`examples/ios-demo`) and its two patch files under `breaks/`, on an
iPhone 16 simulator of a local worker. Both breaks were caught. It was also the first run on an iOS
simulator of scenario checkpoints (Y-18), the checks, `--out`, `--baseline` and the verdict (Y-19),
the comparison of screenshots (Y-06) and the proof files (Y-20).

**What this run is not.** One Mac, one simulator model, one screen of a demo app that does not move.
The good build was compared with an earlier run of itself five times; that is not a measure of how
often the same build compares as equal. The first good runs did not pass: three things were found,
two were changed during the run and one afterwards. They are under "Found in this run". The proof page
was not opened in a browser, and nothing ran through MCP.

## Environment

| | |
| --- | --- |
| Client | Built from the branch of this change, on `main` at `b14399f` (`pnpm build`); it reports version 0.6.2, and the features under test are not in a release yet |
| Machine | Mac (Apple silicon), macOS 26.5, Xcode 26.5, Node 22.22.0, pnpm 10.20.0; busy with other work during the run (load average between 10 and 50) |
| Worker | Local: Simlock on the same Mac (`tapdance worker start`) |
| Device | iPhone 16 simulator, iOS 26.5; checkpoint screenshots 393 × 852 |
| Window | 2026-12-14 16:13 to 16:26 UTC |

## The three builds

`examples/ios-demo/test.sh` printed `6 passed` for all three sources: the unit test does not see
either break. Each build was made with `examples/ios-demo/build.sh`.

| Build | Source | Unit test |
| --- | --- | --- |
| good | the branch as it is | `6 passed` |
| invisible welcome | `breaks/invisible-welcome.patch` applied | `6 passed` |
| crash after sign-in | `breaks/crash-after-sign-in.patch` applied | `6 passed` |

Each patch was removed again with `git apply -R`. No hash of the built apps was recorded.

## The runs

All with `tapdance run examples/ios-demo/signin.scenario.yaml --out <folder>`, one at a time, on one
lease. "Baseline" is `--baseline` with the folder of good-1. Exit code 12 is a failed scenario. These
are the runs after the two changes described under "Found in this run"; the runs before them are
listed there.

| Run | Build | Baseline | Verdict | Exit | Time | `crashes` | `fault_logs` | `accessibility` | `frames` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| good-1 | good | no | PASS | 0 | 21 s | pass | pass | pass | info |
| good-2 | good | yes | PASS | 0 | 21 s | pass | pass | pass | info |
| good-3 | good | yes | PASS | 0 | 21 s | pass | pass | pass | info |
| good-4 | good | yes | PASS | 0 | 24 s | pass | pass | pass | info |
| good-5 | good | yes | PASS | 0 | 23 s | pass | pass | pass | info |
| invisible-plain | invisible welcome | no | PASS | 0 | 24 s | pass | pass | pass | info |
| invisible-vs-good | invisible welcome | yes | **FAIL** | 12 | 22 s | pass | pass | pass | info |
| crash-plain | crash after sign-in | no | **FAIL** | 12 | 26 s | pass | **fail** | pass | info |
| crash-vs-good | crash after sign-in | yes | **FAIL** | 12 | 34 s | pass | **fail** | pass | info |
| good-after | good, built again | yes | PASS | 0 | 39 s | pass | pass | pass | info |

In every run above all ten steps passed, the `checkpoint` (step 9) and the seven second wait
included. Each folder held `report.json`, `report.md`, `proof.html`, `proof.md`,
`step-09-checkpoint.png`, `step-09-tree.json` and `step-09-audit.json`. `frames` is "not available on
iOS simulators" in every run.

The accessibility audit of the demo screen: no errors, three `small-target` warnings (the Email and
Password fields and the "Sign in" button are 34 pt high, under the 44 pt minimum). Warnings do not
fail the check.

## The breaks

| Break | Without a baseline | With the baseline | Caught by |
| --- | --- | --- | --- |
| Invisible welcome | PASS: the text is still in the UI tree, and the audit does not see text in the background colour | FAIL | The comparison of the checkpoint's screenshot |
| Crash after sign-in | FAIL | FAIL | The `fault_logs` check; the `crashes` check only with a longer wait (finding 3, changed afterwards) |

**Invisible welcome.** The output of the run with the baseline:

```text
✗ checkpoint "signed in": The UI tree is the same as the baseline but the screenshot differs: 0.395 % of the pixels (1227 of 310470, limit 0.020 %); the changed pixels are red in the last file; the top 62 rows (the status bar) were not compared
FAIL iOS demo sign-in · 1 failed, 0 unsure, 13 passed · 21.9 s
```

`step-09-diff.png` shows this run's screen in grey with the welcome line in red, and nothing else in
red. The share is about twenty times the limit.

**Crash after sign-in.** The output of the run without a baseline:

```text
✓ check crashes: No crash report of dev.tapdance.demo during the run
✗ check fault_logs: 1 fault-level log line of dev.tapdance.demo during the run
FAIL iOS demo sign-in · 1 failed, 0 unsure, 12 passed · 25.7 s
```

The line, in `report.json` and in `checks-fault-logs.txt` in the run's folder:

```text
2026-12-14 17:22:13.281 Df TapdanceDemo[3535:f5983a] (libswiftCore.dylib) TapdanceDemo/DemoApp.swift:30: Fatal error: Demo break: crash after sign-in
```

The app crashed five seconds after the welcome, inside the scenario's wait, so the checkpoint before
it passed and, with the baseline, compared as the same screen (0.000 %). The verdict was FAIL both
times. The `crashes` check passed both times, which is finding 3.

**Back to the good build.** The run after the two broken builds (good-after) passed with `crashes`
and `fault_logs` pass: the three crash reports already on the Mac were not counted, as only what a
run adds counts.

## The same build compared with itself

good-2 to good-5 and good-after were each compared with good-1:

```text
✓ checkpoint "signed in": The same UI tree as the baseline, and the same screenshot: 0.000 % of the pixels differ (0 of 310470), limit 0.020 %; the top 62 rows (the status bar) were not compared
```

310470 is 393 × 790: the screenshot without its top 62 rows. A count made outside Tapdance on the
same PNG files: good-2, good-5 and good-after differ from good-1 in 57, 281 and 265 pixels over the
threshold, all in rows 23 to 35, which is the status-bar clock. The strip that is left out covers
them, and the rest of the screen was the same pixel for pixel. No diff file was written.

## The run's files

Seen in these runs, after the changes that followed the Android run:

| | |
| --- | --- |
| First line | `Running "iOS demo sign-in" (10 steps)`, and ten step lines follow |
| Last line | Counts criteria: `FAIL iOS demo sign-in · 1 failed, 0 unsure, 13 passed · 21.9 s` |
| Fault-level lines | `checks-fault-logs.txt` is in the run's folder |
| Crash report | In the run with a longer wait (finding 3), the `.ips` file is in the run's folder |
| Comparison | The reason gives the changed pixels, the pixels compared and the rows left out |

`proof.html` of invisible-vs-good holds three pictures inside the file (the baseline's screenshot,
this run's and the difference), and `proof.md` of a passing run with a baseline reads "0 failed · 0
unsure · 14 passed" with the checkpoint's row. Neither was opened in a browser in this run.

## Found in this run

1. **A healthy run failed `fault_logs` with 191 lines.** The first run of the good build:
   `✗ check fault_logs: 191 fault-level log lines of dev.tapdance.demo during the run`, exit code 12.
   All 191 were lines XCTest writes in the app's own process, at the default level, each time the
   screen is read: "Returning faulting root node" and "… faulted in {". The filter took the word
   "fault" inside "faulting" and "faulted" for a fault. Changed during the run: those two forms no
   longer count (a unit test holds two of the lines), and the same build then passed with no
   fault-level line. `tapdance logs --level fault` and `--level error` use the same filter.
2. **A blinking text cursor failed a comparison of the same build.** The scenario left the cursor
   in the Password field at the checkpoint. Of two runs compared with the first, one was 0.000 % and
   one failed: `0.043 % of the pixels (133 of 310470, limit 0.020 %)`, with only the cursor red in
   `step-08-diff.png`. [docs/scenarios.md](../../scenarios.md) already says a blinking cursor differs
   from its baseline; the demo scenario did not follow it. Changed during the run: the iOS scenario
   presses Return after the password, which closes the keyboard and takes the cursor out of the
   field (the iPhone keyboard has no hide key, so `dismiss_keyboard` is not supported there). The
   five comparisons in the table above were made after that. The Android scenario still has a cursor
   in the Password field at its checkpoint.
3. **The `crashes` check passed for a build that crashed.** The crash report of an iOS
   simulator is written some seconds after the crash. (Times in log lines are the Mac's local time,
   one hour ahead of UTC.) In crash-plain the fatal line is at 17:22:13
   and the report file was written at 17:22:20; the scenario's wait ended two seconds after the
   crash, and the check read the reports before the file was there. The same in crash-vs-good (line
   at 17:22:48, file at 17:22:53). A copy of the scenario with a wait of 20 seconds in place of 7,
   run once with the crash build: `✗ check crashes: 1 crash report of dev.tapdance.demo during the
   run` (`EXC_BREAKPOINT (SIGTRAP)`), with the `.ips` file saved into the run's folder. So the check
   works when the report is there in time, and a crash in the last seconds of a run is caught only
   when the app also writes a fault-level line, as Swift's `fatalError` does. Changed after the run and
   run again: see "Finding 3, changed and run again".
4. Smaller: one attempt the day before failed at `launch_app` with a timeout, right after the
   simulator's first boot, while the Mac was overloaded (load average over 200). It is not in the
   table.

## Finding 3, changed and run again

The change: on iOS, when no new crash report is there and the app wrote fault-level lines during the
run, the `crashes` check reads the reports again once a second, for up to 15 seconds. A run without
fault-level lines does not wait.

Run the same day, 17:16 to 17:19 UTC, on a new lease of an iPhone 16 simulator (iOS 26.5) of the same
Mac, with the scenario as it is in the repository (a wait of seven seconds) and the baseline of the
run above:

| Run | Build | Baseline | Verdict | Exit | Time | `crashes` | `fault_logs` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fix-crash-plain | crash after sign-in | no | **FAIL** | 12 | 36 s | **fail** | **fail** |
| fix-crash-vs-good | crash after sign-in | yes | **FAIL** | 12 | 23 s | **fail** | **fail** |
| fix-good-after | good, built again | yes | PASS | 0 | 45 s | pass | pass |

```text
✗ check crashes: 1 crash report of dev.tapdance.demo during the run
✗ check fault_logs: 1 fault-level log line of dev.tapdance.demo during the run
FAIL iOS demo sign-in · 2 failed, 0 unsure, 11 passed · 36.4 s
```

In fix-crash-plain the fatal line is at 17:17:19 UTC and the report (`EXC_BREAKPOINT (SIGTRAP)`) was
written at 17:17:26; the run ended at 17:17:27 with the `.ips` file in its folder. In
fix-crash-vs-good the checkpoint compared as the same screen (0.000 %) and the report was saved the
same way. The good build passed and compared as equal with the baseline taken on the earlier lease;
its 45 seconds were a slow `launch_app` (21 s) on a busy Mac, not a wait for a report.

Still not seen by `crashes`: a crash in the last seconds of a run that writes no fault-level line.

## Not shown by this run

- MCP `run_scenario` and MCP `take_screenshot` (Y-21) on iOS: the runs above were made with the CLI.
- The proof page in a browser, and a run with a recording (the checkpoint's offset into the video).
- A screen that moves, or one with a field that has the focus: after finding 2 the demo screen is
  still.
- A crash that writes no fault-level line and whose report is written after the run's last step:
  the `crashes` check waits for a report only when there are fault-level lines.
- Another simulator model, another iOS version, or a simulator on a rented Mac or through the guard.
