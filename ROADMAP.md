# Roadmap

Where Tapdance is going, phase by phase, and where it stands today. The detail behind every line is in
[PRODUCT.md](PRODUCT.md) (requirement IDs) and [STATUS.md](STATUS.md) (evidence). Update this file in
the same change that moves an item.

Legend: ✅ done and exercised on real devices · 🟡 partly done or not yet proven for real · ⬜ not started ·
⏸ deliberately deferred

**We are here: late Phase 1.** The device loop works for real on Android and iOS: locally on one Mac,
and across machines in device-only mode (a Linux VPS or a Mac as the agent's machine; the owner's Mac,
a Google Cloud N2 VM and a rented Mac mini as hosts; one agent reaching two hosts at once). A gateway
with a joined worker has run on one Mac only. Android also runs on a Tapdance Cloud machine through the
deployed service; scenario runs with checkpoints, the checks, a comparison with a baseline run and a
proof page have run there and on a local iOS simulator. Phase 1 closes when the items below are ✅.

Where devices run, stage by stage (your Mac → a Google Cloud N2 VM for Android → a rented Mac for iOS →
one agent across both → machines in your own cloud with one command), is planned in
[docs/hosting-plan.md](docs/hosting-plan.md).

## Phase 1 · Foundation (open-source MVP)

| Item | State | Next step | IDs |
| --- | --- | --- | --- |
| Android worker | ✅ macOS · ✅ Linux/KVM (Google Cloud N2) | The missing-KVM path is unit-tested only | D-01, D-02 |
| Local iOS worker | ✅ | — | D-03 |
| Remote hosts in device-only mode (`host up`, `connect`) | ✅ | Proven across machines over Tailscale: VPS → Mac, Mac → N2, VPS → N2, Mac → rented Mac, VPS → rented Mac | P-03, Q-05, Q-08 |
| One agent, several hosts (connect targets) | ✅ | A Linux VPS with an N2 host and a rented Mac at once, one host down | M-06 |
| Remote workers through a gateway | 🟡 | One gateway + joined worker proven on one machine; across machines not run (stage 4 chose connect targets) | M-02, Q-06 |
| Personal-Mac device-only mode | 🟡 | Guard proven over Tailscale from other machines (uploads and artifacts bound per client); the dedicated worker account is untested | H-01–H-12 |
| One-command host setup (`host-setup.sh`, `host up`) and guard login service | 🟡 | Run on the owner's Mac, fresh N2 VMs and a fresh rented Mac; not yet: `host pause`/`resume`/`down --all` on Linux, the no-KVM branch | W-07, H-03 |
| Simlock integration | ✅ | — | R-01 |
| Android CLI integration | ✅ | Targets the leased emulator (`--device`); not used as an Android UI backend | U-04, U-05 |
| AXe integration | ✅ | Local Macs only (AXe must run beside the simulator) | U-02, Q-09 |
| CLI and MCP | ✅ | — | C-*, S-* |
| Device discovery and leasing | ✅ | — | P-01 |
| Screenshots, recordings, logs | ✅ both platforms | — | F-01 |
| Excellent `doctor` | 🟡 | Report per remote worker (SDK, KVM, Xcode), mark mandatory vs optional, give verify commands | C-05, Y-02 |
| Browser viewer (watch, take over) | ✅ both platforms | Multi-session console is Phase 4 | V-01–V-05 |

**Phase 1 exit:** the two-machine proof and the Linux/KVM run are done (device-only mode). Left: a
gateway with a joined worker across two machines, and `doctor` detail per remote worker (SDK, KVM,
Xcode).

## Phase 2 · Testing (agent testing experience)

| Item | State | IDs |
| --- | --- | --- |
| Structured UI inspection | ✅ basic · ⬜ paging, summaries | Y-04 |
| Semantic interactions (`tap`, `type`, `wait_for`, alerts) | ✅ | U-01 |
| Human takeover and hand-back | ✅ | V-03, Y-11 |
| Maestro / XCTest integrations | ⬜ (Maestro reachable only as a raw pass-through) | Y-07 |
| Test evidence bundles | 🟡 per-session artifacts + manifest; per-run evidence folder from `tapdance run` (written by passing runs on a real iOS simulator and Android emulator) | Y-08 |
| Test replay | 🟡 scenario files with `tapdance run` (passed on a real iOS simulator and Android emulator; no Maestro export) | Y-09 |
| Scenario checkpoints: a passing step saves a screenshot, the UI tree and an accessibility audit | ✅ run on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)) | Y-18 |
| Verification run: checks every scenario run makes (crashes, fault-level log lines, accessibility, frame data), comparison with a baseline run, a compact verdict | 🟡 the checks, the comparison of checkpoints with a baseline run (UI tree, then screenshot) and the verdict are built; run on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)), where two demo builds broken on purpose were caught on each; run through MCP once, on an Android emulator ([evidence](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)), not on iOS | Y-19 |
| Proof bundle: every scenario run writes `proof.html` (the verdict, before and after per checkpoint, the recording with its step list, the checks; one file, nothing loaded from a network) and `proof.md` for a pull request | 🟡 written by runs on an Android emulator and opened in a browser ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)); written by runs on an iOS simulator, not opened in a browser there ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)) | Y-20 |
| Smaller screenshots for agents: MCP `take_screenshot` returns the image scaled down by default, `full_size` for the original | 🟡 run once on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)); not yet on iOS | Y-21 |
| Agent-run setup: one instruction takes an agent from installing Tapdance to a first proof | 🟡 a prompt for Tapdance Cloud and the MCP server's instructions; one agent got from an instruction over Telegram to a first proof on an Android emulator without a question, but with more than one message and a second start of the agent ([evidence](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)) | Y-22 |
| Flows saved from an agent's session: the session's MCP tool calls written as a scenario file | 🟡 the MCP server keeps each session's actions as `session.scenario.yaml` in the session's artifacts folder, refs written as id or text where one of them names the element; one agent's session on an Android emulator was written down and its copy replayed with a PASS ([evidence](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)); iOS not run | Y-23 |
| Where a run's time went: the report has the time of the run's own lease and of each check | 🟡 a script prints the numbers of a folder of runs for evidence records; the numbers of one real session of four runs on a kept Android emulator are recorded ([evidence](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)); no run there leased its own device, so `leaseMs` has not been seen in a real report | Y-23 |
| Proof on a pull request: the verdict of the scenario runs as one comment, kept current by a GitHub Action | 🟡 `tapdance proof comment` writes the comment from run folders and reads their reports as data (unit-tested); two actions and a workflow to copy run the scenarios and post the comment (checked as text by unit tests, and run on GitHub in one test repository with a Tapdance Cloud Android emulator: [evidence](docs/testing/evidence/2026-12-22-pull-request-proof-action.md); [guide](docs/guides/pull-request-proof.md)); a third action makes the GitHub-hosted runner itself the Android device, with no account (run once on GitHub, on a pull request of the test repository: [evidence](docs/testing/evidence/2026-12-23-hosted-runner-android.md)); the comment action can write a second comment with the runs' pictures (kept in the repository under a ref that is no branch) and a link to each recording's own artifact (unit-tested); the verify action can run the scenarios on the base commit first and compare the pull request's run with it (unit-tested); both run once on GitHub, on a pull request of the test repository: [evidence](docs/testing/evidence/2026-12-24-pictures-on-pull-request.md); a comment `/tapdance verify` by someone who can write to the repository starts the proof again for the pull request's commit (an action and a second workflow, unit-tested with a fake `gh`; run once on GitHub, by the repository's owner: [evidence](docs/testing/evidence/2026-12-26-pull-request-command.md)) | Y-24 |
| A message for a phone: every scenario run writes `proof-message.txt`, its verdict as a few lines of plain text to paste or post into a chat | 🟡 written by every run and named in the report (unit-tested with a fake provider; written by runs on an Android emulator: [evidence](docs/testing/evidence/2026-12-26-screen-matrix-android.md#the-message-for-a-chat)); the step that posts it to a chat was not run; in release 0.13.0 | Y-25 |
| A screen matrix: `tapdance matrix` runs a scenario in light and dark, each at the default and the largest text size, on one device and writes the four last screens side by side, with a note for texts that may be clipped | 🟡 ran on an Android emulator inside a GitHub-hosted runner (Android 14, the Android demo app as it is and with its break patch: [evidence](docs/testing/evidence/2026-12-26-screen-matrix-android.md)) and on an iOS simulator (iPhone 16, iOS 26.5, the iOS demo app as it is and with its break patch: [evidence](docs/testing/evidence/2026-12-26-screen-matrix-ios.md)); in release 0.13.0 | Y-26 |
| Device variants by name: `tapdance matrix --variants` runs a scenario on the device variants named; beside the four of the screen matrix there are `landscape` and `reduced-motion` (animations off; on the iOS simulator Reduce Motion on), `right-to-left` and `long-words` (the app in Arabic and in German), `high-contrast` (the device's high-contrast setting on), and `small-screen`, `tablet` and `oldest-os` on a device of their own | 🟡 ran on an Android emulator inside a GitHub-hosted runner (Android 14: [evidence](docs/testing/evidence/2026-12-27-matrix-variants-android.md)); `landscape` also on an iOS simulator, from the command line and through the MCP tool ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-ios-and-locked-apps.md)); `right-to-left` and `long-words` on an Android emulator (API 34) and an iOS simulator, with demo apps that have no Arabic or German texts ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-language.md)); `high-contrast` on an Android emulator (API 34) and an iOS simulator, with the demo apps ([evidence](docs/testing/evidence/2026-12-27-matrix-variant-high-contrast.md)); `small-screen`, `tablet` and `oldest-os` ran from the command line on Android emulators and iOS simulators of one Mac's worker, where `tablet` failed on an iPad with the iPhone-only demo app ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-other-device.md)); in release 0.14.0; `reduced-motion` on an iOS simulator ran from the command line ([evidence](docs/testing/evidence/2026-12-28-reduce-motion-ios.md)) and is in no release yet | Y-27 |
| Tester types: `tapdance tester list` and `tapdance tester show <name>` (MCP `list_tester_types`, `get_tester_brief`) list the tester types and print one as a brief an agent follows: eleven built-in types, and a project's own in its `tapdance-testers` folder. Personas: `tapdance persona list` and `tapdance persona show <name>` (MCP `list_personas`, `get_persona_brief`) list the personas, each a name, one line and the tester types it is made of, and print one as a single brief made of its types' briefs: seven built-in personas, and a project's own in its `tapdance-personas` folder | 🟡 unit-tested; four briefs (`reads-everything`, `odd-input`, `offline` and a project's own type on the variant `high-contrast`) were followed from a shell on an Android emulator, each before the last fixes those sessions led to ([evidence](docs/testing/evidence/2026-12-27-tester-types.md)); the MCP tools, iOS and the other eight built-in types not seen on a device ([format](docs/tester-types.md)); in release 0.14.0; personas are unit-tested, and one brief (`reads-and-goes-back`) was followed once from a shell on an Android emulator, before the fixes that followed its review ([evidence](docs/testing/evidence/2026-12-27-personas.md)); the released client printed the list and that brief on GitHub and the MCP tools `list_personas` and `get_persona_brief` answered a script, with no agent following a brief ([evidence](docs/testing/evidence/2026-12-28-release-0.15.0.md)); a persona followed on iOS and the other six built-in personas followed by an agent not seen ([format](docs/personas.md)); personas are in release 0.15.0 | Y-30 |
| Security checks with no model: every scenario run reports secret-shaped text in the app's log lines it read, a password field at a checkpoint that is not marked as one in the UI tree, and what the installed build file declares; they are never part of the verdict, and a run with no finding is not proof of a secure app | 🟡 unit-tested with fake providers; ran on an Android emulator and an iOS simulator before the last changes, with findings seen on Android only: a password field that was not marked, and a made-up bearer token in a crash's text, and once more on the Android emulator after them ([evidence](docs/testing/evidence/2026-12-27-security-checks.md)); in release 0.15.0's proof run on a pull request `build_declarations` named two settings of a debug APK ([evidence](docs/testing/evidence/2026-12-28-release-0.15.0.md#the-proof-run-on-a-pull-request)); the other secret shapes and a finding on iOS were not seen; in release 0.14.0. A built-in tester type `security` and a built-in persona `tries-to-get-in` that holds it give an agent a mission on the user's own app (it is not a penetration test): unit-tested; some of its calls were made one by one on an Android emulator and an iOS simulator, and one agent followed its brief once on an Android emulator, before the lines that session led to; not followed on iOS ([evidence](docs/testing/evidence/2026-12-28-security-type.md)); not in a release yet ([what it covers and leaves out](docs/tester-types.md#the-security-type)) | Y-31 |
| One result for several runs: `tapdance proof summary` reads the folders of finished runs and screen matrices into one page and one verdict, a row per run with how it ended | 🟡 `tapdance proof summary` writes the page, a JSON file and a message for a chat, and `tapdance proof comment` takes a matrix folder and says how each run ended (unit-tested with reports written by hand; read the folders of real runs, all passed and finished: [evidence](docs/testing/evidence/2026-12-27-runs-summary.md); a failed run and a run that ended early not seen from a real report); in release 0.14.0. After 0.15.0, not released: the summary counts each run's `findings.json`, and a job matrix of testers on GitHub is read into one comment and one result (`leg` of `actions/verify`, `legs` of `actions/comment`); unit-tested, and run five times on GitHub, three legs at once that all passed, one leg made to fail and one leg left out of `legs`: [evidence](docs/testing/evidence/2026-12-28-testers-at-once.md); the counts were not seen from a real run | Y-32 |
| A findings file tied to checkpoints: `findings.json` in a run's folder holds what a failed check decided and what an agent claims with `tapdance finding add`, each with who says so, an evidence label and a checkpoint; the proof page lists them; the SDK merges the findings of several runs by screen | 🟡 unit-tested; run from the command line on an Android emulator and an iOS simulator ([evidence](docs/testing/evidence/2026-12-27-findings-file.md)); the MCP tool `add_finding` called once on an Android emulator ([evidence](docs/testing/evidence/2026-12-28-release-0.15.0.md#the-mcp-tools-for-personas-and-for-a-replay-on-an-android-emulator)); an accessibility finding and an iOS crash not seen on a device ([format](docs/findings.md)); in release 0.14.0 | Y-33 |
| A finding that proves itself by replay: `tapdance finding replay` writes the run's steps up to a finding's checkpoint and one expectation as a scenario beside the scenario file the run came from, and with `--run-now` runs it and writes on the finding whether it was reproduced, not reproduced or not replayed; the proof page shows that beside the evidence label; the run's verdict never changes | 🟡 unit-tested; run from the command line on an Android emulator, where the three statuses were seen ([evidence](docs/testing/evidence/2026-12-27-finding-replay.md)); `reproduced`, then `not-reproduced` with the released client on GitHub, through the MCP tool on an Android emulator and from the command line on an iOS simulator ([evidence](docs/testing/evidence/2026-12-28-release-0.15.0.md)); the MCP tool on iOS, the other expectations and what the fixes made after the first runs changed not seen on a device ([how](docs/findings.md#replay-a-finding)); in release 0.15.0 | Y-34 |
| Visual comparisons | 🟡 a checkpoint's screenshot is compared with the baseline's when the UI trees are equal, with a picture of the changed pixels; run on one still screen of an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and of an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)) | Y-06 |
| Device state: settings, permissions, files, notifications, reset, intents, perf (local and through the guard) | ✅ Android · ✅ iOS locally | U-07–U-12, Y-10 |
| Device profiles (a prepared, signed-in emulator per lease) and asking a person (`request_human`) | ✅ Android and iOS, local only by decision (remote agents use `request_human`) | D-10, U-13, Y-12 |
| In-app purchase testing (Play Billing on a profile, StoreKit on the simulator) | 🟡 documented ([guide](docs/guides/purchase-testing.md)), not yet run with a real Play account | issue #15 |
| Audio capture / microphone, virtual MIDI keyboard | ⬜ (must not capture the host or need macOS Screen Recording) | U-12, issues #8, #16 |

## Phase 3 · Developer productivity (full lifecycle)

| Item | State | IDs |
| --- | --- | --- |
| `asc` pass-through (App Store Connect, iOS) | ✅ on the control machine · ⬜ remote Mac targets | E-05 |
| Android and iOS build orchestration | ⬜ (xcodebuild / Gradle only as raw pass-through) | Y-14 |
| Google Play publishing | ⬜ evaluate gradle-play-publisher or the Play Developer API first; fastlane `supply` only for teams already on fastlane | E-06 |
| Release preflight checks | ⬜ | Y-14 |
| CI integration | 🟡 a GitHub Actions workflow for scenario runs on a pull request (run on GitHub in one test repository; Y-24) · otherwise docs only | E-10 |

fastlane is ⏸ for iOS: `asc` already covers App Store Connect.

## Phase 4 · Infrastructure (scale and hosted service)

| Item | State | IDs |
| --- | --- | --- |
| Multiple device pools, scheduling | 🟡 Simlock's queue and warm pool per gateway | Y-17 |
| BYOI provisioning (GCP N2, Android) | ✅ Terraform, `host-setup.sh`, `host up` and `connect` run on a real N2 VM ([evidence](docs/testing/evidence/2026-11-03-gcp-n2-android.md), [hosting plan](docs/hosting-plan.md) stage 2); `tapdance machine create --cloud gcp` also made such a host in one command ([evidence](docs/testing/evidence/2026-11-09-byoc-self-run.md), M-07) | G-01, G-02 |
| Rented Mac for iOS (Scaleway first) | 🟡 run twice on a Scaleway M1-M (8 GB), from a Mac and from a Linux VPS ([evidence](docs/testing/evidence/2026-11-07-vps-rented-mac-ios.md), [hosting plan](docs/hosting-plan.md) stage 3); a 16 GB M2-L ran on 2026-11-09 ([evidence](docs/testing/evidence/2026-11-09-byoc-self-run.md)); MacStadium and AWS EC2 Mac not run | G-05, G-06 |
| One agent across a Linux and a Mac host | ✅ several connect targets ([evidence](docs/testing/evidence/2026-11-07-two-hosts-android-ios.md), [hosting plan](docs/hosting-plan.md) stage 4); a gateway pool across machines not run | M-06, Y-17 |
| Browser console (many sessions) | ⬜ | V-* |
| Tapdance Cloud: Android devices on a machine the hosted service runs for an account (the client is in this repository under the MIT License; the service is not) | 🟡 the client ran against the deployed service in five recorded sessions ([evidence](docs/testing/evidence/2026-12-12-tapdance-cloud-field-test-3.md), [fourth](docs/testing/evidence/2026-12-13-proof-broken-builds.md), [fifth](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md), [cloud.md](docs/cloud.md)); iOS not offered | M-04, M-08, P-04 |
| Usage metering | 🟡 done by the hosted service, which is not in this repository; the client prints the account's balance (`tapdance login`, `tapdance doctor`) | P-04 |

## Not planned for now

Kubernetes, a custom streaming stack, Windows workers (Simlock runs on macOS and Linux only).
Subscriptions, billing and a hosted dashboard are part of the Tapdance Cloud service, not of this
repository.
