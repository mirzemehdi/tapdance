# Findings: what a run found, tied to its checkpoints

A scenario run can carry findings in `findings.json`, a file in the run's folder beside
`report.json`. Each finding has a short title, says who says so, and points at what the run captured
for it. The run's proof page and its message for a chat list them.

Unit-tested with a fake provider. Run from the command line on an Android emulator and on an iOS
simulator ([evidence](testing/evidence/2026-12-27-findings-file.md)): a crash and fault lines as
findings Tapdance decided on Android, no file from a clean run on both, claims added to those runs,
and the same fingerprint for the same screen over several runs. Findings Tapdance decided from
the accessibility audit were in the run folders of seven later sessions on an Android emulator, 67
in all ([evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). Not seen
on a device: an iOS crash, a run with a baseline or a recording, and
everything this page says about notes, about texts cut after their secrets are taken out and about
files that are refused, which was changed after those runs and is unit-tested only. The MCP tool
`add_finding` was called once on an Android emulator, with a checkpoint and the run's folder, and
added one finding marked `agent`
([evidence](testing/evidence/2026-12-28-release-0.15.0.md#the-mcp-tools-for-personas-and-for-a-replay-on-an-android-emulator)). The
[replay of a finding](#replay-a-finding) and its `replay` key are unit-tested with a fake provider
and ran from the command line on an Android emulator with the demo app, where the three statuses
and the refusals were seen ([evidence](testing/evidence/2026-12-27-finding-replay.md)). In release
0.15.0 the command gave `reproduced` and then `not-reproduced` with `tapdance-cli` from npm on the
Android emulator of a GitHub-hosted runner and, built from source, on an iOS simulator, and the MCP
tool `replay_finding` gave the same on an Android emulator with `expect_visible` and `run_now`
([evidence](testing/evidence/2026-12-28-release-0.15.0.md)). Not seen on a device: `replay_finding`
on iOS, with `record`, with an inline scenario or without `run_now`, the expectations other than
`--expect-visible` with a text, and what the fixes made after the first runs changed.

## Who says so

Every finding has a `source`, and the two kinds are never mixed:

| `source` | Meaning |
| --- | --- |
| `tapdance` | Tapdance decided it: one of the run's own [checks](scenarios.md#checks-every-run-makes) failed. The finding names that check in `check`. |
| `agent` | Claimed by the agent: someone added it with `tapdance finding add` or the MCP tool `add_finding`. It is a claim. Tapdance did not check it. |

A finding never changes the run's verdict. A finding Tapdance decided has the effect its check has:
the failed check already failed the run. A claimed finding has none: the run is PASS, FAIL or UNSURE
as it was before the claim. To make a claim count, write it into the scenario as a step such as
`expect_visible`, which fails the run when it does not hold. A [replay](#replay-a-finding) does
that in a run of its own, and leaves this run's verdict as it is.

## The evidence label

`evidence` says what the run captured for the finding. It is set from the files of the run, never
from the words of whoever wrote the finding, and a caller cannot choose it.

| `evidence` | Set when |
| --- | --- |
| `crash` | The `crashes` check failed: a crash report or crash lines of the app. |
| `log` | The `fault_logs` check failed: fault-level log lines of the app. |
| `audit` | The `accessibility` check failed: the accessibility audit of a checkpoint's UI tree has errors. |
| `screenshot` | A claimed finding points at a checkpoint, and that checkpoint's screenshot is in the run's folder. |
| `none` | A claimed finding with no checkpoint, or whose checkpoint has no screenshot in the folder. |

`crash`, `log` and `audit` belong to findings Tapdance decided, each to its own check and to no
other; a claimed finding has `screenshot` or `none`. A finding with `none` is kept. The proof page and the message list it after the findings
that have evidence.

## The file

```json
{
  "version": 1,
  "findings": [
    {
      "title": "dev.tapdance.demo crashed during the run",
      "detail": "… E AndroidRuntime: FATAL EXCEPTION: main\n… E AndroidRuntime: Process: dev.tapdance.demo, PID: 4242",
      "source": "tapdance",
      "check": "crashes",
      "evidence": "crash",
      "files": ["checks-crashes.txt"]
    },
    {
      "title": "1 accessibility error at checkpoint \"cart\"",
      "detail": "A button with nothing to announce: give it an accessibility label. (@e2)",
      "source": "tapdance",
      "check": "accessibility",
      "evidence": "audit",
      "checkpoint": {
        "name": "cart",
        "step": 3,
        "screenshot": "step-03-checkpoint.png",
        "tree": "step-03-tree.json",
        "fingerprint": "3abcb399da12d7858bf6fb51ea2b7665b5787813a7387a096b447cf10d84bb4e"
      },
      "files": ["step-03-audit.json"]
    },
    {
      "title": "The total is wrong",
      "detail": "The cart shows 12.00 where two items of 10.50 make 21.00.",
      "source": "agent",
      "evidence": "screenshot",
      "checkpoint": {
        "name": "cart",
        "step": 3,
        "screenshot": "step-03-checkpoint.png",
        "tree": "step-03-tree.json",
        "fingerprint": "3abcb399da12d7858bf6fb51ea2b7665b5787813a7387a096b447cf10d84bb4e"
      },
      "replay": {
        "status": "reproduced",
        "scenario": "shop-finding-3-replay.scenario.yaml",
        "run": "replay-3",
        "at": "2026-12-27T10:05:00.000Z"
      }
    }
  ]
}
```

| Key | What |
| --- | --- |
| `version` | `1`. A file with another version is refused. |
| `findings` | The list, in the order the findings were written: the run's own first, then each claim as it was added. |
| `title` | One line, 1 to 200 characters. |
| `detail` | Optional, up to 2000 characters. For a finding Tapdance decided: the lines of the check behind it. |
| `source` | `tapdance` or `agent` ([who says so](#who-says-so)). |
| `check` | On a `tapdance` finding only, and always there: the check that decided it, `crashes`, `fault_logs` or `accessibility`; no other name is read. |
| `evidence` | `crash`, `log`, `audit`, `screenshot` or `none` ([the evidence label](#the-evidence-label)). |
| `checkpoint` | Optional: the checkpoint of this run the finding points at. |
| `checkpoint.name` | The checkpoint's name in the scenario, as in `report.json` (`steps[].checkpoint.name`). |
| `checkpoint.step` | The index of the step that took it (`steps[].index`). |
| `checkpoint.screenshot`, `checkpoint.tree` | The checkpoint's screenshot and UI tree, as file names in the run's folder; each is absent when the file is not there. |
| `checkpoint.fingerprint` | The screen at the checkpoint, as 64 hex characters: the SHA-256 of the saved UI tree's content without positions. Absent when the tree could not be read. |
| `files` | Optional: other files of the run's folder with the data behind the finding (the crash lines, the log, the audit), as file names. |
| `replay` | Optional: what the latest [replay](#replay-a-finding) of the finding showed. A finding that was not replayed has no such key. |
| `replay.status` | `reproduced`, `not-reproduced` or `not-replayed` ([the three outcomes](#the-three-outcomes)). No other word is read. |
| `replay.scenario` | Optional: the name of the replay's scenario file, as text. The file is not in the run's folder: it has typed text, so it lives beside the scenario it was made from. |
| `replay.run` | The folder of the replay's own run, as a folder's name in the run's folder. Absent only with `not-replayed`, when the replay could not start. |
| `replay.at` | When the replay ended, or when a replay that could not start was recorded: an ISO 8601 time in UTC. |

`version` is still `1` with the `replay` key. A file with no such key reads as it did. A Tapdance
from before the key refuses a file that has it, as it refuses any key it does not know, and does
not misread it.

Every file is named without a path: a name with `/`, `\` or `:` in it is refused, so a finding
points only into its own run's folder, and the folder can be moved as it is. A file that is not
JSON, has another `version`, has a key this list does not name, or breaks one of the rules above is
refused with exit code 2 (`USAGE`) and what is wrong in it. Secrets Tapdance recognises are taken
out of every text before the file is written. A title or detail that is over its limit after that
(the word that replaces a secret can be longer than the secret) is cut to the limit and ends with
`…`, so the file Tapdance writes is always one it reads. The proof page links a file by its name
written as one part of an address, so a name such as `%2e%2e` or `a#b` stays a file of the folder.

The fingerprint is the one Tapdance already uses to tell whether a screen changed: for each element
its role, label, value, id and states, in the order of the tree, with the Android status bar left
out. Two checkpoints have the same fingerprint when their screens hold the same elements with the
same texts and states, wherever those sit. A screen that shows a clock, a counter or typed text has
another fingerprint each time that text differs.

## What the run writes itself

Every scenario run (`tapdance run`, SDK `runScenario`, MCP `run_scenario`) turns its failed checks
into findings, with `source: tapdance`:

- a failed `crashes` check: one finding, `evidence: crash`, no checkpoint;
- a failed `fault_logs` check: one finding, `evidence: log`, no checkpoint;
- a failed `accessibility` check: one finding per checkpoint whose audit has errors,
  `evidence: audit`, pointing at that checkpoint.

A finding's title is the check's summary, or "The check `<name>` failed" for a check that gave
none; its detail is the check's lines, left out when there are none. When the file cannot be
written, the run still writes its proof page and its message, without findings.

A check that passed, is unsure or is only reported gives no finding: `frames`, and the three
security checks (`log_secrets`, `password_fields`, `build_declarations`), which report as `info`
and write no finding into `findings.json` whatever they find. Neither does a
failed step or a checkpoint that differs from a baseline: those are in the verdict. A run with no
such finding writes no `findings.json`, and its `proof.html` and `proof-message.txt` are what they
are without findings. A run written into a folder that holds an earlier run's `findings.json`
replaces it, or removes it when the new run has none.

## Add a finding

After a run, add what you found to it:

```bash
tapdance run shop.scenario.yaml --out runs/shop
tapdance finding add "The total is wrong" --run runs/shop --checkpoint cart \
  --detail "The cart shows 12.00 where two items of 10.50 make 21.00."
```

`--checkpoint` names a checkpoint the run passed; without it the finding points at the last
checkpoint the run passed. A name the run does not have is refused, with the names it has. In a
run that passed no checkpoint the finding is kept with no checkpoint and `evidence: none`. Without
`--run` the command takes the latest run of this [session](cli-reference.md#session-identity).
Agents use the MCP tool `add_finding` with the same arguments (`title`, `detail`, `checkpoint`,
`run`); there `run` has to be a folder inside the project directory
([reference](mcp.md#evidence)).

The command adds the finding to `findings.json` (and writes the file when the run had none), then
writes `proof.html` and `proof-message.txt` again from `report.json` and the findings.
`report.json`, `report.md` and `proof.md` are not touched. It needs no device.

The page is made again from the files, not changed in place, so it has what can still be read. The
run's own files are read from the folder you name, by their names, so a copy of the folder that has
them all gives the same page. The baseline's screenshots are read from the baseline's folder, the
one `report.json` names. When that folder is gone, or over MCP is not inside the project directory,
the page is written without the baseline's screenshots (the words of the comparison stay); when a
screenshot of the baseline is not in that folder, or a screenshot, a picture of the changed pixels
or a recording of the run is not in the run's folder, the page is written without it. For each of
these the command prints a `note:` line, and the result has them as `notes` (absent when none of
them is missing).

Everything is checked and made before anything is written, so a refused call leaves the folder as
it was. Refused with exit code 2 (`USAGE`): a `report.json` the page cannot be made from, a
`findings.json` that cannot be read, and a `findings.json` that marks a finding as decided by
Tapdance for a check that did not fail in this run's `report.json`. The three files are written in
this order: `proof.html`, `proof-message.txt`, then `findings.json`, which is written to a file
beside it and renamed, so no reader sees half a file. A write that fails (a full disk, a file that
may not be written) ends the call with an error and leaves `findings.json` as it was, so making
the call again adds the finding once; the page or the message may by then list the finding, and
the next call that succeeds writes both again from the file. Calls in one process are taken one
after the other. Two processes that add to one folder at the same moment are not: each reads the
file, adds its finding and writes, and the one that writes last can drop the other's finding. Add
to one run from one process at a time.

A claim always points at a checkpoint when the run passed one. Not built: adding a claim with no
checkpoint to such a run, and a command that removes or edits a finding (edit the file; the next
`tapdance finding add` writes the page again, or refuses a file it cannot read).

## Replay a finding

A finding can carry its own proof: a scenario that is the run's steps up to the finding's
checkpoint, then one expectation that says what the screen shows once the finding is fixed.
Replayed, it fails at its last step while the bug is there and passes after the fix. Tapdance asks
no model and judges no screenshot: the expectation is yours. It is in release 0.15.0 and later.

```bash
tapdance run flows/shop.scenario.yaml --out runs/shop
tapdance finding add "The total is wrong" --run runs/shop --checkpoint cart \
  --detail "The cart shows 12.00 where two items of 10.50 make 21.00."
tapdance finding replay 1 --run runs/shop --expect-visible "Total 21.00"
```

`<finding>` is the finding's number in `findings.json`, `1` for the first, which the proof page
shows beside each finding, or its exact title. Digits alone are always a number: a finding with
the title "2" is named by its number. A number the file does not have, a title no finding has and
a title two findings share are refused with exit code 2 (`USAGE`) and the list of the run's
findings. The expectation is one of the expectation steps of a [scenario](scenarios.md#steps),
each with its own flag, and exactly one is given:

| Flag | The step the replay ends with |
| --- | --- |
| `--expect-visible <text>` | `expect_visible: { text }` |
| `--expect-visible-id <id>` | `expect_visible: { id }` |
| `--expect-not-visible <text>` | `expect_not_visible: { text }` |
| `--expect-not-visible-id <id>` | `expect_not_visible: { id }` |
| `--expect-app <app-id>` | `expect_app: { app_id }` |

### Where the steps come from, and where the file goes

A run's folder holds no copy of its scenario: `report.json` has each step's name, with typed text
as a count of characters. The steps come from the scenario file the run came from, the one
`report.json` names in `file`. When that file has moved, or the run got its scenario inline from
an agent, name the file with `--scenario <file>`. The file has to be the scenario as the run ran
it: it is compared with the report step for step, by the number of steps and by each step's name
as the report has it, and a file that no longer fits is refused with the step that differs.

The command writes `shop-finding-1-replay.scenario.yaml` beside `flows/shop.scenario.yaml`: the
name of the run's folder, the finding's number, and `-replay.scenario.yaml`. `--out <file>` names
another file, ending in `.yaml` or `.yml`. It leases and runs nothing. With this
`flows/shop.scenario.yaml`:

```yaml
name: Shop
device: { platform: android, device: Pixel 8 }
app: { path: ../build/shop.apk, id: com.example.shop }
steps:
  - launch_app: { app_id: com.example.shop, relaunch: true }
  - tap: { text: Cart }
  - checkpoint: { name: cart }
  - tap: { text: Pay }
  - checkpoint: { name: paid }
```

the file it writes is:

```yaml
# Replay of finding 1 of the run "Shop" (folder shop, started 2026-12-27T10:00:00.000Z): The total is wrong
# The steps of shop.scenario.yaml up to the checkpoint "cart" (step 4 of the run), then one expectation that holds once the finding is fixed.
# The last step fails: the finding is reproduced. Every step passes: it is not reproduced. An earlier step fails: it was not replayed.
# A replay shows the steps and the expectation, not the cause.
# reproduced depends on the expectation that was written for the finding: a wrong expectation gives a false reproduced.
# Device settings and calls that are not scenario steps are not replayed: a finding seen only under such a setting may come out not-reproduced.
# The replay's steps are compared with the run's by type and name only: other changes to the scenario file (a device, an app, a typed text of the same length, a timeout) are not seen.
# This file has the typed text of shop.scenario.yaml, passwords too: keep it where that file lives, not in a run's folder, which is shared whole.
name: "Replay: The total is wrong"
device:
  platform: android
  device: Pixel 8
app:
  path: ../build/shop.apk
  id: com.example.shop
steps:
  - launch_app:
      app_id: com.example.shop
      relaunch: true
  - tap:
      text: Cart
  - checkpoint:
      name: cart
  - expect_visible:
      text: Total 21.00
```

It has the `platform`, `device` and `app` blocks of the scenario, its steps up to and including
the step that took the finding's checkpoint (step 4 of the run, whose first step is the install of
`app.path`), and the expectation. `app.path` is as the original has it: the file is beside the
original, so a relative path names the same build. With `--out` in another folder a relative path
is rewritten to name that build from there.

The replay's scenario is a scenario like the one you already have, with the same typed text,
passwords too. It belongs where that scenario lives. It is never written into the run's folder,
which goes whole into a CI artifact or to whoever asks for the proof: an `--out` inside the run's
folder is refused for that reason, by whatever spelling or link it gets there. An `--out` that is
the run's scenario file itself is refused too, so the original is never written over. The
command's answer names the file and does not repeat its content.

### Run it

Run it and record what it showed in one go, on this session's device:

```bash
tapdance finding replay 1 --run runs/shop --expect-visible "Total 21.00" --run-now
```

`--run-now` writes the same file, runs it with the scenario runner into `runs/shop/replay-1` (a
run folder like any other, with its own `proof.html`, and with typed text as a count of
characters like any report), and writes the outcome on the finding as `replay`. The scenario's
`device` block is leased when the session holds no device, and released at the end, as in
`tapdance run`. Or run the file yourself and record that run:

```bash
tapdance run flows/shop-finding-1-replay.scenario.yaml --out runs/shop/replay-1
tapdance finding replay 1 --run runs/shop --record runs/shop/replay-1
```

`--record` reads the `report.json` of that folder and applies the same rules; it takes no
expectation, no `--scenario`, no `--out` and no `--run-now`. The folder has to be a folder of the
run's folder, since the proof page links the replay by its folder's name. Its run has to be the
replay of that finding: the scenario's name as the file has it, and the run's steps up to the
finding's checkpoint, by type and by name, and then one expectation. The replay of another
finding, a scenario made by hand and a file whose steps were renamed are refused.

### The three outcomes

| `replay.status` | When | What it says |
| --- | --- | --- |
| `reproduced` | Every step before the expectation passed, and the expectation failed with `ASSERTION_FAILED`. | The screen was reached and does not show what it should: the bug is there. |
| `not-reproduced` | Every step passed, the expectation too. | It is fixed, or the claim was wrong. |
| `not-replayed` | A step before the expectation failed or was skipped, also a step with `continue_on_failure` that failed in the run too; or the expectation failed for another reason than what the screen shows (the device was lost, the backend could not answer); or the replay could not start (no device, a lease that was refused, a device of the other platform). | The screen was never judged, so nothing is known. |

A replay that could not start is recorded too, with no `replay.run`; the command prints the
reason and exits with that error's code, and with `--json` the result has it as `error`. In every
other case the exit code is 0, whatever the status: the status is the answer.

A run made with `tapdance run --continue-on-failure`, or with a step marked
`continue_on_failure`, in which a step before the checkpoint failed can only come out
`not-replayed` while that step fails. The command says so in a `note:` line when it writes the
file.

### What a replay changes, and what it does not

The finding gets its `replay` key, and the run's `proof.html` and `proof-message.txt` are written
again, as after `tapdance finding add`. A later replay of the same finding replaces the key. The
finding's `evidence` label stays what it was, `report.json` is not touched, and the run's verdict
never changes. The replay's own run has its own verdict, in its own folder. Besides that folder,
nothing is added to the run's folder.

The status the page and the message show is read from `report.json` in the replay's folder each
time they are written, by the three rules above, not from the `replay` key. When that folder is
not there, or its run is not the replay of that finding, they say "replay not found" and show no
link. That `report.json` is a file like the run's own: the status is only as true as that file,
and one written by hand with fitting step names is read like any other.

A finding Tapdance decided is replayed the same way when it points at a checkpoint (an
`accessibility` finding). Refused with exit code 2 (`USAGE`), with nothing written: a finding with
no checkpoint (a crash, fault lines, a claim on a run that passed no checkpoint), since there is no
screen to replay up to; a run whose scenario file is not there and is not named, or no longer fits
the report; an `--out` inside the run's folder, with another ending than `.yaml` or `.yml`, or
that is the run's scenario file; a
`findings.json` that cannot be read; and an expectation that is not one expectation step.

### What a replay cannot say

- A replay shows the steps and the expectation, not the cause.
- `reproduced` depends on the expectation that was written for the finding: a wrong expectation
  gives a false `reproduced`. An expectation that fails on a correct app "reproduces" a bug that is
  not there.
- Device settings and calls that are not scenario steps are not replayed. A finding seen only
  under such a setting (a text size, an appearance, a language of a
  [screen matrix](scenarios.md#a-screen-matrix), a device setting changed by hand) may come out
  `not-reproduced`.
- A replay repeats the steps. It does not restore app data, accounts, network, location or time.
- The replay's steps are compared with the run's by type and name only, both when the scenario
  file is read and when a replay's run is recorded. Other changes to the file are not seen: another
  `device` or `app` block, a typed text of the same length, a URL added to `launch_app`, a changed
  timeout.

The command prints the first three and the last of these each time, and the scenario file carries
them as comments.

Agents use the MCP tool `replay_finding` with the same content: `finding`, `expect` (the
expectation as one scenario step), `run`, `scenario`, `out`, `run_now` and `record`
([reference](mcp.md#evidence)).

Without `--run` the command takes the latest run of this session. A replay's run is never that
run: a run in a folder of another run's folder whose scenario's name starts with "Replay: " is
passed over, here and in `tapdance finding add`, so after a replay the default is still the run
the finding belongs to.

## On the proof page and in the message

`proof.html` of a run with findings has a Findings section under the verdict: first the findings
with evidence, then the ones without, each with "Decided by Tapdance" or "Claimed by the agent",
its number in the file ("Finding 3"), its evidence label, its check, its checkpoint with links to
the screenshot and the UI tree, and its files. A finding that was replayed has its replay status
beside the evidence label, in these words: "reproduced by replay", "not reproduced" or "not
replayed", with a link to the replay's own proof page (`replay-3/proof.html`) and the name of its
scenario file as text; or "replay not found" when the replay's folder is not there.

`proof-message.txt` gets up to five lines more, before the git line: how many findings have
evidence and how many have none, the first two with evidence and the first one without, and how
many more there are. With findings the message stays under 1100 characters (700 without):

```text
Findings: 2 with evidence, 1 without
Decided by Tapdance (crash): dev.tapdance.demo crashed during the run
Claimed by the agent (screenshot): The total is wrong
Claimed by the agent (no evidence): The app feels slow
```

A finding that was replayed has the same words after its evidence label, and no link:
`Claimed by the agent (screenshot, reproduced by replay): The total is wrong`.

`proof.md`, `report.md` and the comment of `tapdance proof comment` do not show findings.
[`tapdance proof summary`](cli-reference.md#proof-summary) counts them for each run it is given:
decided by Tapdance, claimed by the agent with evidence and without, and reproduced by a replay
(unit-tested with folders written by hand; in release 0.16.0 and later).

## Merge the findings of several runs

The SDK's `mergeFindings` puts the findings of several runs together by screen:

```ts
import { mergeFindings, readFindings } from "@tapdance/sdk";

const merged = mergeFindings([
  { run: "runs/shop-a", findings: (await readFindings("runs/shop-a")) ?? [] },
  { run: "runs/shop-b", findings: (await readFindings("runs/shop-b")) ?? [] },
]);
// merged.screens:  [{ fingerprint, findings: [{ run, ...finding }, …] }, …]
// merged.unplaced: [{ run, ...finding }, …]
```

Two findings are in one entry of `screens` when their checkpoints have the same `fingerprint`,
whatever their titles say; two findings with the same title at different screens are two entries.
Nothing is merged by title, no model is asked, and no finding is dropped or rewritten: an entry
holds every finding at that screen with the run it came from, and each keeps its `source` and its
`replay`. Findings
with no checkpoint, or a checkpoint with no fingerprint (a crash, fault lines, a claim with no
checkpoint), cannot be placed at a screen and are listed apart in `unplaced`.

Not built: a command for the merge. The same finding seen in two runs stays two findings in its
screen's entry.
