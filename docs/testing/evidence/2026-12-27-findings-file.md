# Evidence: the findings file on an Android emulator and an iOS simulator — 2026-12-27

Runs of the two demo apps with `--out`, then `tapdance finding add` on their folders: a build that
crashes (findings decided by Tapdance), a clean build (no file), claims added from the command
line, and the fingerprint of one screen over several runs.

**What these runs are not.** One emulator model and one simulator model on one Mac. Only the
command line: the MCP tool `add_finding` was not run. Of the findings Tapdance decides itself,
`crashes` and `fault_logs` were seen on Android; an `accessibility` finding and an iOS crash were
not. A run with a baseline or a recording, and two processes adding at once, were not run. The
screens compared by fingerprint have no changing text. Nothing here is in a release.

**Changed after these runs, and not run on a device.** The fixes that followed the review of this
build are unit-tested only: secrets are taken out of a title or detail before it is cut to its
limit; `tapdance finding add` says in `notes` what the page it writes again is without, when the
baseline's folder or a file of the run cannot be read; it makes everything before it writes
anything, and refuses a `report.json` the page cannot be made from and a finding marked as decided
by Tapdance for a check that did not fail in the run; `findings.json` is written to a file beside
it and renamed; `check` takes only `crashes`, `fault_logs` and `accessibility`, each with its own
evidence label; and a file's name is encoded in its link on the proof page. Also after these runs:
a failed check with no summary gets a title from the check's name, a findings file that cannot be
written no longer stops a run from writing its proof page, a baseline screenshot that is gone gets
a note, `findings.json` is written after the page and the message, and a cut never leaves half of
an emoji.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/findings-file` before it was rebased onto `main` and before the review fixes, which did not run on a device |
| Machine | A Mac with Apple silicon, its local worker on Simlock 0.12.0 with agent-device 0.22.15 |
| Android device | Android emulator: Pixel 8, API 34 |
| Android app | `examples/android-demo` with `signin.scenario.yaml`; for the crash run, the app with `breaks/crash-after-sign-in.patch` applied |
| iOS device | iOS simulator: iPhone 16, iOS 26.5 |
| iOS app | `examples/ios-demo` with `signin.scenario.yaml` |

## Android, a build that crashes after sign-in

```
tapdance run examples/android-demo/signin.scenario.yaml --keep-lease --out <folder>
tapdance finding add "The welcome text is hard to read" --detail "..." --run <folder> --checkpoint "signed in"
tapdance finding add "No way to sign out" --run <folder>
tapdance finding add "Bad checkpoint" --run <folder> --checkpoint "no such"
```

- The run: FAIL, exit 12 (the `crashes` and `fault_logs` checks failed, as before this change).
  The folder has `findings.json` with two findings, both `source: "tapdance"`: one with
  `check: "crashes"`, `evidence: "crash"` and the crash text as its detail, one with
  `check: "fault_logs"`, `evidence: "log"` and `files: ["checks-fault-logs.txt"]`. Neither has a
  checkpoint.
- First add: exit 0, `Added: … · claimed by the agent · evidence screenshot · checkpoint "signed in"
  (step 8)`, count 3. The finding has `source: "agent"`, `evidence: "screenshot"` and a checkpoint
  with `name`, `step: 8`, `screenshot: "step-08-checkpoint.png"`, `tree: "step-08-tree.json"` and a
  fingerprint.
- Second add, no checkpoint named: exit 0, it points at the last checkpoint the run passed
  ("signed in"), count 4.
- Third add, a checkpoint the run does not have: `error [USAGE] The run has no checkpoint "no such";
  its checkpoints: signed in`, exit 2; nothing added.
- The verdict in `report.json` is `fail` before and after the adds.
- `proof.html` has the section `findings`. `proof-message.txt` after the adds ends with
  `Findings: 4 with evidence, 0 without`, the two lines `Decided by Tapdance (crash): …` and
  `Decided by Tapdance (log): …`, and `and 2 more findings`.

## Android, the clean build, twice

- Both runs: PASS, exit 0, no `findings.json` in the folder and no `findings` section in
  `proof.html`.
- `tapdance finding add "…" --run <folder>` on each then created the file with one claim.
- **The fingerprint of the checkpoint "signed in" is the same in all three Android runs** (the two
  clean ones and the one that crashed later).

## iOS, the clean build, twice

- Both runs: PASS, exit 0. A claim added to each points at "signed in"; **the fingerprint is the
  same in both runs** (and differs from Android's, as the trees do).

Both devices were released after their runs.
