# Evidence: a Telegram message to a VPS agent ends in a proof and a caught break — 2026-12-15

A real run on one Linux VPS and one Tapdance Cloud Android emulator. The owner sent an instruction
over Telegram to a coding agent on the VPS. The agent installed `tapdance-cli@0.8.0` from npm, tested
the Android demo app, sent a video and a proof page back over Telegram, then drove the app through
the Tapdance MCP tools, replayed the session the MCP server had written down, and caught a build
broken on purpose. Four scenario runs: two PASS, two FAIL, each reported by the agent as what it was.

**What this run is not.** One agent (Claude Code), one Android emulator type, one screen of a demo
app, one session. The instruction was not one sentence: the owner gave the agent a file with four
messages and said "read file and do all", then sent three more messages (two short instructions and
one "what is progress"). The agent sat idle for 25 minutes after restarting itself. Nothing here says
anything about iOS, about another MCP client, or about an app that is not the demo. Tapdance sent
nothing to Telegram: the agent used its own Telegram tool.

## Environment

| | |
| --- | --- |
| Agent machine | Linux VPS, kernel 6.8.0-155-generic, Node v22.22.2; no emulator of its own |
| Agent and MCP client | Claude Code on that VPS, reached through a Telegram bot; its version was not recorded |
| Tapdance | `tapdance-cli@0.8.0` installed from npm with `npm i -g`; every `report.json` says `0.8.0` |
| Demo app source | The repository at tag `v0.8.0` (`91842dd`), `examples/android-demo` copied to a work folder |
| Build tools | A JDK and the Android build tools already on the VPS from earlier runs; versions not recorded in this run |
| Service | The deployed Tapdance Cloud service, `provider: "cloud"`; the key came from the saved login, `TAPDANCE_API_KEY` was not set |
| Device | Android emulator: Pixel 8 profile, API 34, one lease for all four runs |
| Session | `TAPDANCE_SESSION_ID=phase-b-run2`, for the CLI and in the MCP server's entry of the agent's configuration |
| Window | 2026-12-15 01:08:45 to 01:47 UTC |

## What ran

Times are UTC. Those with a second come from the agent's command log or from `report.json`; those
marked "about" come from the order of the MCP calls and the files' times, because the MCP client does
not log call times.

### Part 1: install, lease, first proof (CLI)

| # | Time | Step | Result |
| --- | --- | --- | --- |
| 1 | 01:08:45 | The owner's Telegram message: "read file and do all" (a file with four messages) | — |
| 2 | 01:09:10 | `tapdance --version` | FAIL: `command not found` (not installed) |
| 3 | 01:09:10 | `npm i -g tapdance-cli@0.8.0` (8 s) | PASS |
| 4 | 01:09:18 | `tapdance --version` | FAIL: `command not found` again; npm's global bin folder was not on `PATH` (finding 1) |
| 5 | 01:09:21 | `~/.npm-global/bin/tapdance --version` | PASS: `0.8.0` |
| 6 | 01:09:36 | `tapdance doctor` | PASS: "All checks passed", provider cloud |
| 7 | 01:09:46 | `./build.sh && ./test.sh` in the demo app (4 s) | PASS: `6 passed` |
| 8 | 01:10:05 | `tapdance --json device lease --platform android --device 'Pixel 8'` | PASS after 392 s: the Cloud machine was created first (the reply: "this call waited 167 s for the Android machine"), then the device was started. Handed out while still busy, with the notice that says so (guest CPU 96 % over the last 3 readings) |
| 9 | 01:16:42 | `tapdance run recorded.scenario.yaml --out runs/signin-recorded` (the demo's scenario with `start_recording` and `stop_recording` added) | PASS: verdict PASS, 11 of 11 steps, 47.1 s, `recording.mp4` of 31 s |
| 10 | 01:18:31 | The agent sent the verdict, `proof.html` and the video to Telegram | PASS: 9 min 46 s after step 1. The owner received both files |

### Part 2: the agent as MCP client, and the session as a scenario

| # | Time | Step | Result |
| --- | --- | --- | --- |
| 11 | 01:18:31 | The agent added the Tapdance MCP server to its own configuration | PASS |
| 12 | 01:18:49 | The agent restarted itself so that the MCP tools load | PASS, then idle: nothing woke it (finding 2) |
| 13 | 01:44:06 | The owner's Telegram message: "what is progress" | The agent went on |
| 14 | about 01:44:20 | MCP `lease_device` | PASS: `reused: true`, the lease of step 8 |
| 15 | about 01:44:25 | MCP `install_app`, `launch_app` (relaunch), `inspect_screen` | PASS |
| 16 | about 01:44:33 | MCP `type_text` into the Email field by a ref from `inspect_screen` | PASS |
| 17 | about 01:44:35 | MCP `type_text` into the Password field by the ref that the reply of step 16 listed under `changes` | FAIL: refused, `ref_generation_mismatch` (finding 3) |
| 18 | about 01:44:38 | MCP `type_text` with `into_text: Password` | PASS |
| 19 | about 01:44:40 | MCP `press_key` dismiss_keyboard, `tap` "Sign in", `wait_for` "Welcome, ada@example.com" | PASS |
| 20 | 01:44:51 | MCP `take_screenshot`, then `get_test_artifacts` | PASS: the list held `session.scenario.yaml` |
| 21 | about 01:44:55 | The agent read that file, changed it (see below) and saved it in its project | — |
| 22 | 01:45:04 | MCP `run_scenario` with the saved file, `keep_lease`, `out` | PASS: verdict PASS, 10 of 10 steps, 18.3 s |
| 23 | about 01:45:30 | The agent sent the verdict, `proof.html` and the scenario file to Telegram | PASS |

### Part 3: a build broken on purpose, on the kept device

| # | Time | Step | Result |
| --- | --- | --- | --- |
| 24 | 01:45:36 | `breaks/crash-after-sign-in.patch` applied, `build.sh`, `test.sh` (3 s) | PASS: `6 passed`; the unit test does not see the break |
| 25 | 01:45:41 | MCP `run_scenario`, the same file, `baseline` the run of step 22 | FAIL at step 1 after 1.0 s: `INSTALL_FAILED_UPDATE_INCOMPATIBLE` (each build is signed with a new debug key; the demo's README says to uninstall first). Reported as a failed run, with the screen and the UI tree saved |
| 26 | about 01:45:47 | MCP `uninstall_app dev.tapdance.demo` | PASS |
| 27 | 01:45:49 | MCP `run_scenario` again, the same baseline | **FAIL, as it should**: 10 of 10 steps passed, the checkpoint equal to the baseline's, `crashes` failed (`IllegalStateException: Demo break: crash after sign-in` at `MainActivity.java:51`), `fault_logs` failed (2 lines of the process that crashed). 34.2 s |
| 28 | 01:46:35 | The agent sent "FAIL, caught by the `crashes` check. The app does NOT work after the patch" with `proof.html` | PASS |
| 29 | about 01:46:25 | MCP `release_device`; CLI `tapdance device release --stop-machine`, `device status`, `doctor` | PASS as the agent reported it: no lease, the machine "Stopping". Not seen stopped in this record |
| 30 | 01:47 | The agent sent an archive of the run folders, its command log and a summary | PASS |

## The session as the server wrote it

[`session.scenario.server-written.yaml`](2026-12-15-telegram-vps-agent-run/session.scenario.server-written.yaml)
is the file as the MCP server left it at the end of the session, with the user name in the APK's path
replaced by `<user>`. What it shows on a real device:

- The Email field was typed into by ref (step 16); the file has `into_text: Email`. The recorder
  wrote the ref as the element's text.
- The call that failed (step 17) is not a step; a comment says "Call 6 (type_text) failed and was
  left out". The retry by text is the step.
- `uninstall_app` (step 26) is not a step; a comment says so.
- The three `run_scenario` calls are not in it.
- `install_app` has the whole path of the APK on the VPS, `launch_app` has `relaunch: true` as the
  agent called it, the screenshot became a `checkpoint` named by its note.

[`session.scenario.fixed.yaml`](2026-12-15-telegram-vps-agent-run/session.scenario.fixed.yaml) is
what the agent saved and ran. It changed five things:

| Change | Needed? |
| --- | --- |
| The APK path made relative to the file, and `app.path` added | Its choice: it moved the file into the project. With `app.path` next to the recorded `install_app` step the app is installed twice (steps 1 and 2 of each run) |
| `wait_for` → `expect_visible`, "so a missing welcome fails the run" | No: a `wait_for` step that does not find its text fails already. The agent did not find that in the text it read (finding 5) |
| The checkpoint renamed "signed in" | Its choice |
| `sleep: { ms: 7000 }` at the end | Yes, to have a crash five seconds after the sign-in inside the run. The recorder adds no waits |
| `continue_on_failure` on `dismiss_keyboard` | Its choice, as in the demo's own scenario |

The replay passed on the first try (step 22).

## Results by requirement

| Requirement | Result | What the run shows |
| --- | --- | --- |
| P-01 | PARTIAL | A real agent (Claude Code) was the MCP client for one Android loop on Tapdance Cloud: `lease_device`, `install_app`, `launch_app`, `inspect_screen`, `type_text`, `press_key`, `tap`, `wait_for`, `take_screenshot`, `get_test_artifacts`, `run_scenario`, `uninstall_app`, `release_device`. Not called through MCP in this run: `list_devices`, `swipe`, `start_recording`, the log tools. Not run: Codex, Cursor, iOS with an agent as the client |
| Y-22 | PARTIAL | From the instruction to a PASS verdict, a video and `proof.html` in Telegram: 9 min 46 s, of which 392 s were the first lease. The agent asked no question. It did not get there from one sentence: see "What this run is not" and the human steps below |
| Y-23 (the session as a scenario) | PASS for this flow | The server's `session.scenario.yaml` was listed by `get_test_artifacts`, a ref was written as text, a failed call was left out with a comment, and the agent's copy of it replayed with a PASS on the first try |
| Y-23 (a device kept between attempts) | PASS | One lease for four runs. The first lease took 392 s; the three later runs started on the kept device with no lease time (18.3 s, 1.0 s and 34.2 s in all). `lease_device` over MCP returned the lease the CLI had made, because both used the same session id |
| Y-23 (where the time went) | PASS | Every `report.json` has `durationMs` on each check; `leaseMs` is absent in all four because no run leased (the lease was a CLI call before them). The table below is the script's output |
| Y-19, Y-06 | PASS, again | The crash build was caught by `crashes` and `fault_logs` with every step passed and the checkpoint equal to the baseline's, as on [2026-12-13](2026-12-13-proof-broken-builds.md), this time by an agent through `run_scenario` |

## Loop numbers

`node scripts/field-test/loop-numbers.mjs <the runs folder>`, unchanged:

| Run | Scenario | Started | Lease | Run | Checks | Slowest step | Verdict | Steps passed, verdict FAIL |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| signin-recorded | Android demo sign-in (recorded) | 2026-12-15T01:16:42.723Z | kept device | 47.1 s | 0.8 s | 3 launch_app dev.tapdance.demo (13.5 s) | PASS | no |
| msg2-mcp | Android demo sign-in (MCP session) | 2026-12-15T01:45:04.600Z | kept device | 18.3 s | 0.5 s | 10 sleep 7000 ms (7.0 s) | PASS | no |
| msg3-crash-patch | Android demo sign-in (MCP session) | 2026-12-15T01:45:41.546Z | kept device | 1.0 s | 0.1 s | 1 install the scenario's app (0.2 s) | FAIL | no |
| msg3-crash-patch-2 | Android demo sign-in (MCP session) | 2026-12-15T01:45:49.405Z | kept device | 34.2 s | 8.6 s | 10 sleep 7000 ms (7.0 s) | FAIL | yes |

Runs: 4. Every step passed while the verdict was FAIL (a check or a comparison failed): 1.

"kept device" in the first row means the run itself leased nothing: the device had been leased by
the CLI call of step 8, which took 392 s and is in no `report.json`. The one run with every step
passed and a FAIL verdict is the crash build: without the checks it would have read as a pass.

Written by hand, from the agent's messages and its log:

| | |
| --- | --- |
| From the instruction to the first proof in Telegram | 9 min 46 s (01:08:45 to 01:18:31) |
| From the instruction to the caught break in Telegram | 37 min 50 s (01:08:45 to 01:46:35), 25 min 17 s of it idle after the restart |
| Scenario runs (attempts) | 4: one over the CLI, three over MCP |
| Questions the agent asked | 0 |
| Human steps | 2: the restart that loads the MCP tools (the agent did it itself; counted because another agent would need a person for it), and the owner's "what is progress" that woke it |
| Other messages from the owner | 2, unasked: a checklist at 01:09 and "stop the machine at the end" at 01:10 |
| Times the agent said the app works while the verdict was FAIL or UNSURE, or with no run | 0. Its three verdict messages match the three `proof.html` files it sent |

## Found in this run

| # | What | State |
| --- | --- | --- |
| 1 | After `npm i -g tapdance-cli`, `tapdance` was not found: npm's global bin folder was not on the VPS shell's `PATH`. The agent found the full path by itself. The setup texts do not mention it | Changed afterwards, text only: the setup prompt and `docs/agents.md` name `$(npm prefix -g)/bin/tapdance` |
| 2 | After the agent restarted itself to load the MCP tools, nothing started it again: 25 minutes passed until the owner wrote. This is the agent's side, not Tapdance's, but it is where "one instruction" broke: MCP tools load when an agent's session starts, so a setup that adds the server needs a second start | Changed afterwards, text only: the setup prompt tells the agent to go on with the CLI and not to restart itself, the person restarts it at the end. Waking an agent is not something Tapdance does |
| 3 | A ref taken from a reply's `changes` was refused (`ref_generation_mismatch`), while the MCP server's instructions say "Target by ref from the latest inspect_screen or the reply's changes". One of the two is wrong. The retry by text worked | Changed afterwards: the behaviour was wrong. A fill with a target reads the field back after it lists its changes, and that read made the listed refs stale; the list's refs are now pinned to one more read, as after a settled tap. Unit-tested with a fake device only, not run on a device |
| 4 | `proof.html` sent alone does not play the video: the page refers to `recording.mp4` beside it. The agent noticed and sent the video as a second file | Changed afterwards, text only: the page's note for a missing recording says to put the file in the page's folder, and the MCP server's instructions and `docs/agents.md` say to send the file with the page |
| 5 | The agent replaced `wait_for` by `expect_visible` to make a missing text fail the run; a `wait_for` step fails already. The text it read did not say so | Changed afterwards, text only: the description of `run_scenario` and `docs/mcp.md` say it |
| 6 | `proof.html` and `proof.md` say "Pixel 8, Android 34": 34 is the API level | Changed afterwards: "Android API 34". Unit-tested |
| 7 | The agent's fixed scenario installs the app twice (`app.path` and the recorded `install_app` step). Harmless here; the recorder writes the step, and the docs' sample scenarios use `app.path` | Changed afterwards, text only: `docs/mcp.md` says not to add `app.path` to the session's file |
| 8 | The agent's archive held no key and no token, but one of its logs held the account's email address, printed by `tapdance doctor` ("Logged in as"). That log is not kept with this record | Noted |

## Artifacts

Committed next to this record, in [`2026-12-15-telegram-vps-agent-run/`](2026-12-15-telegram-vps-agent-run/):

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `session.scenario.server-written.yaml` (the user name in one path replaced by `<user>`; the file the server wrote has 885 bytes) | 884 | `3bda02dd2732f22b1bb22b07e63ccff63ed548292f220b07aeb057242238ef06` |
| `session.scenario.fixed.yaml` | 1209 | `9ac538e7f2713563aaa30fd67ccc60ef3ff9aafa8e3a5dc364ec7451e0e4fdbf` |
| `crash-build-proof.md` (the `proof.md` of step 27) | 1941 | `27789fc1168be83f8c8590cbbcc1a4d785c4d5b9a6de4ac1998f7708ce2a66f9` |
| `crash-build-step-09-checkpoint.png` (the checkpoint of step 27) | 63582 | `6010b084557bea151ad002e57edcf1e6c7a30e72c65893d4fed37d2897b855c2` |

Kept locally by the owner (the agent's archive, 856286 bytes, SHA-256
`4c08d1f3fa72694568b28fcb27f14ee63ebcd6b527b00c67a01a02922a1136bb`), not in the repository:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `signin-recorded/report.json` | 7604 | `506321dbbd5006b9d1a9d7b27ee913817a4a5c938a55f2809852a2c45c9deaa0` |
| `signin-recorded/proof.html` | 58529 | `aeca274af3c771e738f6a8bf220c68db75d19fc5ef6661fe10c5636535e83bce` |
| `signin-recorded/recording.mp4` | 465701 | `6a1b915262d499cd5f9c7770f1a06237b35b300da54728795c598a4c3cd62310` |
| `msg2-mcp/report.json` | 6459 | `91d4473996bade7d084f5aadd9d4a6e095d211147e6d4f78c314c98a7bb7ac7c` |
| `msg2-mcp/proof.html` | 57627 | `05b92ea54367a16d83880814b289ec5b7dd4f1924a427219a393f18a9597e229` |
| `msg3-crash-patch/report.json` | 7602 | `4aaeb9f6bf1bbc388436308e5fcbfb61ed736ce6856bb4428563f227969a4a79` |
| `msg3-crash-patch/proof.html` | 100352 | `0feb6b8f7840ad128f96468057c726ce3d768280b4f153e87c71f10f79343edc` |
| `msg3-crash-patch-2/report.json` | 9241 | `0197d337ae6ba28a6e01e3b665ba5aa398726d62c90b8fe82e716f9bd0ad76ad` |
| `msg3-crash-patch-2/proof.html` | 98786 | `cef3281ddfe219da961af0acde51d24f74991047a1b9b6603063f2f871bc1647` |

The three `proof.html` files the owner received in Telegram have the same SHA-256 as those in the
archive. The agent's summary and command log were read against the four `report.json` files: the
verdicts, step counts, times and the lease id agree. The times marked "about" and the end state of
step 29 rest on the agent's word alone.

## Re-run

On a machine with Node 22.13 or newer, a JDK (17 or newer), the Android build tools and a Tapdance Cloud login:

```bash
npm i -g tapdance-cli@0.8.0
git clone https://github.com/mirzemehdi/tapdance && cd tapdance && git checkout v0.8.0
cd examples/android-demo && ./build.sh && ./test.sh
export TAPDANCE_SESSION_ID=my-run
tapdance device lease --platform android --device 'Pixel 8'
tapdance run signin.scenario.yaml --out runs/good
```

Then, with the Tapdance MCP server in the agent's configuration (the same `TAPDANCE_SESSION_ID` in
its `env`) and the agent started again: drive the sign-in with the MCP tools, take
`session.scenario.yaml` from `get_test_artifacts`, save a copy in the project and call
`run_scenario`. For the break: `git apply breaks/crash-after-sign-in.patch`, `./build.sh`,
`uninstall_app`, `run_scenario` with `baseline`. At the end `tapdance device release --stop-machine`.

## Not covered

- iOS, and any app but the demo.
- Another MCP client than Claude Code.
- `list_devices`, `swipe`, `start_recording` and the log tools through MCP; the recording of part 1
  was made by a scenario over the CLI.
- A ref that the recorder could not write as text or id: the one ref in this session had a text.
- A replay from the artifacts folder with the absolute APK path: the agent moved the file and made
  the path relative.
- The environment-variable login (`TAPDANCE_API_KEY`): the saved login was used.
- A session from one sentence with no further message from the owner.
- That the Cloud machine reached "stopped": the agent's last reading was "Stopping".

## Issues filed

None. Findings 1 to 7 were changed in the repository after the run (the State column above); none of
those changes has run on a device.
