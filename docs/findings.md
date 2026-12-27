# Findings: what a run found, tied to its checkpoints

A scenario run can carry findings in `findings.json`, a file in the run's folder beside
`report.json`. Each finding has a short title, says who says so, and points at what the run captured
for it. The run's proof page and its message for a chat list them.

Unit-tested with a fake provider. Run from the command line on an Android emulator and on an iOS
simulator ([evidence](testing/evidence/2026-12-27-findings-file.md)): a crash and fault lines as
findings Tapdance decided on Android, no file from a clean run on both, claims added to those runs,
and the same fingerprint for the same screen over several runs. Not seen on a device: the MCP tool
`add_finding`, an accessibility finding, an iOS crash, a run with a baseline or a recording, and
everything this page says about notes, about texts cut after their secrets are taken out and about
files that are refused, which was changed after those runs and is unit-tested only.

## Who says so

Every finding has a `source`, and the two kinds are never mixed:

| `source` | Meaning |
| --- | --- |
| `tapdance` | Tapdance decided it: one of the run's own [checks](scenarios.md#checks-every-run-makes) failed. The finding names that check in `check`. |
| `agent` | Claimed by the agent: someone added it with `tapdance finding add` or the MCP tool `add_finding`. It is a claim. Tapdance did not check it. |

A finding never changes the run's verdict. A finding Tapdance decided has the effect its check has:
the failed check already failed the run. A claimed finding has none: the run is PASS, FAIL or UNSURE
as it was before the claim. To make a claim count, write it into the scenario as a step such as
`expect_visible`, which fails the run when it does not hold.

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

## On the proof page and in the message

`proof.html` of a run with findings has a Findings section under the verdict: first the findings
with evidence, then the ones without, each with "Decided by Tapdance" or "Claimed by the agent",
its evidence label, its check, its checkpoint with links to the screenshot and the UI tree, and its
files.

`proof-message.txt` gets up to five lines more, before the git line: how many findings have
evidence and how many have none, the first two with evidence and the first one without, and how
many more there are. With findings the message stays under 1100 characters (700 without):

```text
Findings: 2 with evidence, 1 without
Decided by Tapdance (crash): dev.tapdance.demo crashed during the run
Claimed by the agent (screenshot): The total is wrong
Claimed by the agent (no evidence): The app feels slow
```

`proof.md`, `report.md` and the comment of `tapdance proof comment` do not show findings.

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
holds every finding at that screen with the run it came from, and each keeps its `source`. Findings
with no checkpoint, or a checkpoint with no fingerprint (a crash, fault lines, a claim with no
checkpoint), cannot be placed at a screen and are listed apart in `unplaced`.

Not built: a command for the merge. The same finding seen in two runs stays two findings in its
screen's entry.
