# Evidence: the replay of a finding on an Android emulator — 2026-12-27

A run of the Android demo app with `--out`, a claim added at its checkpoint, and
`tapdance finding replay` on that finding with an expectation that fails, one that holds, and a
replay whose earlier step fails: the three statuses, the refusals, and what the run's folder holds
afterwards.

**What these runs are not.** One emulator model on one Mac, and only the command line: the MCP
tool `replay_finding` was not run. iOS was not run. Of the expectations only `--expect-visible`
with a text was used: `--expect-not-visible`, the two id forms and `--expect-app` were not. The
finding replayed is a claim; a finding Tapdance decided (an `accessibility` finding) was not
replayed, and no replay ran under a device setting. Nothing here is in a release.

**Changed after these runs, and not run on a device.** The fixes that followed the second review
are unit-tested only: the answer of a write names the file and no longer repeats the scenario, so
`--json` and the MCP reply do not hold typed text; an `--out` that reaches the run's folder by
another letter case or through a link is refused, and so is an `--out` that is the run's scenario
file itself; the command's output, the scenario file and the proof page say that the replay's
steps are compared with the run's by type and name only; the default run passes over a run in a
folder of another run's folder only when it is a replay (its scenario's name starts with
"Replay: "), not every such run; and wording in the docs.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/finding-replay` before it was rebased onto `main`. Two rounds: the first build of the branch, then the build with the first review's fixes. The facts below are from the second round; the first round showed the same three statuses |
| Machine | One Mac, its local worker on Simlock 0.12.0 with agent-device 0.22.15 |
| Device | Android emulator: Pixel 8, API 34, leased from that worker |
| App | `examples/android-demo`, its sign-in scenario copied into a scratch project as `signin.scenario.yaml` |
| Client | The command line only |

## The run and the finding

```
tapdance run signin.scenario.yaml --out runs/demo
tapdance finding add "The welcome line is wrong" --run runs/demo --checkpoint "signed in"
```

- The run: PASS, 0 failed, 0 unsure, 12 passed, 13.7 s. The run's folder held no copy of the
  scenario.
- The finding: added, claimed by the agent, evidence `screenshot`, checkpoint "signed in"
  (step 8).

## The three statuses

```
tapdance finding replay 1 --run runs/demo --expect-visible "Welcome back, Ada" --run-now
tapdance finding replay 1 --run runs/demo --expect-visible "Welcome, ada@example.com" --run-now
tapdance run demo-finding-1-replay.scenario.yaml --out runs/demo/replay-1
tapdance finding replay 1 --run runs/demo --record runs/demo/replay-1
```

- An expectation the app does not meet ("Welcome back, Ada" is a text it does not show):
  `Finding 1: reproduced by replay`, exit 0. The scenario was written beside the scenario file as
  `demo-finding-1-replay.scenario.yaml`, the replay's run is in `runs/demo/replay-1`, and
  `findings.json` holds
  `replay: {status: "reproduced", scenario: "demo-finding-1-replay.scenario.yaml", run: "replay-1"}`.
  The command printed the note that the file has the typed text of the scenario.
- An expectation the app meets (the welcome line it shows): `not reproduced`, status
  `not-reproduced`.
- A replay whose earlier step fails: the typed email in the replay's scenario was changed by hand
  to another of the same length, and the file was run with plain `tapdance run` into
  `runs/demo/replay-1` (FAIL, 1 failed, 3 unsure, 8 passed, exit 12). Recorded with `--record`:
  `not replayed`, status `not-replayed`.

## What the run's folder holds

- No file in `runs/demo`, the replay folders included, held the typed password.
- `runs/demo/report.json` was byte for byte the same before and after all of the commands on this
  page (by checksum).
- `tapdance finding add "Another claim"` with no `--run`, after the replays, went to
  `runs/demo/findings.json` (2 findings), not to a replay's folder.
- The run's `proof.html` at the end: "Finding 1" with "not replayed" and a link to
  `replay-1/proof.html`, and "Finding 2" with no replay. `proof-message.txt`:

  ```
  Claimed by the agent (screenshot, not replayed): The welcome line is wrong
  Claimed by the agent (screenshot): Another claim
  ```

## Refusals

- A copy of the replay's scenario with a tap's text changed, run into `runs/demo/replay-x`, then
  `--record runs/demo/replay-x`: refused, `USAGE`, exit 2 ("is not a replay of finding 1 ...");
  `findings.json` unchanged.
- `--out runs/demo/x.yaml`, a file inside the run's folder: refused, exit 2.
- `--out` with a file ending in `.json`: refused, exit 2.
- The scenario file moved away: exit 2, with the message that the file the report names is not
  there. With `--scenario` naming the moved file and `--out` naming a file outside the run's
  folder: written, "7 steps of the run, then expect_visible text".

The device was released at the end.

## Not seen on a device

The MCP tool `replay_finding`; iOS; `--expect-not-visible`, the id forms and `--expect-app`; a
replay of a finding Tapdance decided; a replay under a device setting; and everything changed
after these runs, listed at the top of this page.
