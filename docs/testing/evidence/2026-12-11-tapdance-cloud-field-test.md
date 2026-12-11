# Evidence: Tapdance Cloud field test from a build server — 2026-12-11

A coding agent on a Linux build server (no KVM, no emulator of its own) used the published
`tapdance-cli@0.5.0` against the deployed Tapdance Cloud service for one working session: it leased
the account's Android device, installed and drove a real app through the CLI and the MCP server, and
wrote down what worked and what did not. This is the first run of the deployed service by an agent
that is not on the maintainer's computer.

**What this run is not.** One account, one machine, one app, one Android device type, one afternoon.
iOS was not part of it. The MCP server was driven by a small stdio client written for the run, not by
an agent's built-in MCP support. The fixes listed in the last section were made after the run and
have not been run against the deployed service yet; each one says how it was checked.

## Environment

| | |
| --- | --- |
| Client | `tapdance-cli@0.5.0` from npm, on a Linux server without KVM |
| Service | The deployed Tapdance Cloud service, `provider: "cloud"`, key saved with `tapdance login` |
| Device | Pixel 8, Android API 34, on the account's Tapdance Cloud machine |
| App | A Kotlin Multiplatform Android debug APK, 47 MB |
| Window | 13:51–14:30 UTC; the device was held for about 15 minutes in two leases |

## Timing

| Step | Time |
| --- | --- |
| First lease on a new account (the machine is created) | 7 min 04 s over two calls: the first gave up after 1 min 55 s with `PROVIDER_UNAVAILABLE` ("still creating"), the second (`--wait 540`) got the device after 4 min 55 s |
| Idle stop | The machine was stopped when looked at 15 minutes after the release; the service's record shows it stopping about 10 minutes after the second release |
| Lease after the idle stop (the machine is started) | 99 s |
| `app install` of the 47 MB APK | 5.5 s |
| `app launch` | 9–19 s |
| `ui tap` | 2–9 s |

## What worked

| Command or tool | Note |
| --- | --- |
| `doctor`, `device status`, `device release` | |
| `device lease` after the idle stop | 99 s |
| `app install`, `launch`, `kill`, `clear`, `uninstall`, `list` | |
| `ui inspect`, `ui inspect --system` | The system view read the share sheet |
| `ui tap`, `type`, `swipe --until`, `wait`, `alert`, `key`, `audit` | |
| `screenshot` | 31 taken |
| `record` for 47 s | |
| `logs` | The app's own log lines were present |
| `run` | A 15-step scenario passed twice, with evidence, when the app's data was cleared by hand before each run |
| `device shell` | |
| `feedback` and the MCP tool `send_feedback` | 13 notes sent (3 by the MCP tool), none refused |
| MCP over stdio | 42 tools listed; the CLI and the MCP server shared one session and the same refs |

## What did not

| # | Finding | Cause |
| --- | --- | --- |
| 1 | `record stop` after about 6 minutes failed with `DEVICE_ERROR` and the recording was lost | In agent-device 0.21.36 a recording is split into chunks every 170 s; the final stop checks the first chunk's process again and stops with "ownership could not be confirmed" |
| 2 | After that, `record start` and `record stop` both failed for the rest of the lease | agent-device kept the recording open, and Tapdance had forgotten its own record, so a later stop never reached the device |
| 3 | `artifacts` did not list the lost recording | The stop failed before the file was pulled |
| 4 | `report` wrote the account's email address into the file | `report` removed tokens and the home directory only. The OS user name and the worker's host name were also in the text |
| 5 | The first lease gave up while the machine was being created | The wait for the machine was a fixed 120 s, and `--wait` did not reach it |
| 6 | The lease said "made ready in 53 s" after a 7-minute wait | The number is the last call's wait only |
| 7 | Once, `doctor` showed the lease as held and `device release` then said it had already ended on the worker | In cloud mode `doctor` read the local record and did not ask the machine |
| 8 | A ref copied from the change list that `ui tap` prints was refused by the next command | The change list printed refs without the suffix `ui inspect` gives them. A ref from an older view was refused, never tapped by mistake |
| 9 | `run --help` did not show the file format, the error pointed at a docs file that is not in the npm package, and there was no step to clear the app's data | `docs/scenarios.md` listed a `clear_app_data` step that the code did not have |
| 10 | There was no way to stop the machine at once; it bills until the idle stop | The service has the call; no command used it |
| 11 | `device shell` needs `--` before a command with options | Not said in `--help` |
| 12 | `device clipboard` answered `NOT_SUPPORTED` | The emulator image has no clipboard shell command |
| 13 | `view` is served on the agent's own computer only (127.0.0.1) | By design; on Cloud there is no shareable link |
| 14 | `device pull` reads only some folders | A fixed list of folders, one file each, no subfolders |
| 15 | A tap on a disabled button reports only "same screen" | The tap result did not look at whether the element was enabled |
| 16 | The MCP `inspect_screen` result is much longer than the CLI's | The MCP result is indented JSON with every field; the CLI prints one short line per element |

## Changed after the run

None of these has run against the deployed service or a real device yet. "Unit" means tests with a
mock API, a fake guard or a fake provider.

| Finding | Change | Checked by |
| --- | --- | --- |
| 2 | A failed `record stop` keeps the recording on record, so a later stop reaches the device again; `record start` that the device refuses with "already in progress" stops the device's recording once and starts once more | Unit (`packages/sdk/src/tapdance.test.ts`) |
| 4 | `report` also removes email addresses, this computer's user and host name and the worker's label, and on Tapdance Cloud its `doctor` rows leave out the account, the balance and the machine's address; IP addresses and the names of other computers are not removed | Unit (`packages/cli/src/report.test.ts`) |
| 5 | `device lease` waits for the machine for 10 minutes, or `--wait` when that is longer; the MCP tool and the SDK keep 2 minutes | Unit (`packages/sdk/src/cloud/cloud.test.ts`) |
| 6 | The line now reads "this call waited N s for the Android machine" | Unit |
| 7 | In cloud mode `doctor` asks a running machine about the recorded lease and warns when it has ended or is not listed | Unit (`packages/cli/src/cloud-login.test.ts`) |
| 8 | New and still-on-screen elements in an action's change list carry the same ref suffix as `ui inspect`; removed elements keep the bare ref, because they belong to the screen that was replaced | Unit (`packages/provider-simlock/src/provider.test.ts`) |
| 9 | `run --help` shows an example file and the step types and links the format on GitHub; a `clear_app_data` step exists | Unit (`packages/sdk/src/scenario.test.ts`, `packages/cli/src/cli.test.ts`) |
| 10 | `device release --stop-machine` | Unit (`packages/cli/src/cloud-login.test.ts`) |
| 14 | `device pull` (and `push`) accept one subfolder under the allowed folders, such as `files/exports/a.json`; deeper paths are still refused | Unit (`packages/provider-simlock/src/provider.test.ts`, `packages/cli/src/guard/guard.test.ts`) |
| 15 | With `--settle-ms`, a tap on a disabled element named by text or id that changes nothing adds the warning "is disabled; the tap had no effect" | Unit (`packages/sdk/src/tapdance.test.ts`) |
| 16 | `inspect_screen` answers single-line JSON with the same fields (about a third shorter on a 40-element screen) | Unit (`packages/mcp/src/mcp.test.ts`) |
| 5 | `tapdance run` gives its own lease the same 10-minute wait | Unit (`packages/sdk/src/scenario.test.ts`, `packages/cli/src/lease-notices.test.ts`) |
| 11, 12, 13 | Help text only: `device shell` shows the `--` form, the MCP `clipboard` tool says some emulator images have no clipboard command, and `view` on Cloud says the page is served on this computer only | Unit for `device shell` |

Not changed: 1 and 3 (the stop itself still fails on a recording longer than about 170 s, and its
file is still lost; the cause is in agent-device, and a fix needs one real recording of that length to
check). 13 stays as designed: there is no shareable link.
