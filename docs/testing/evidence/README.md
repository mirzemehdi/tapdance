# Evidence records

This folder holds one record per real run of an end-to-end procedure. A record is how a "✅" in
[STATUS.md](../../../STATUS.md) is earned: STATUS.md may only mark a requirement as done on real
hardware if it links to a record here (PRODUCT.md Q-04: never claim a real-device test passed when it
was mocked).

The procedures themselves are in [e2e-procedures.md](../e2e-procedures.md). Field testers follow
[field-testing.md](../field-testing.md) and its runbooks. This page is the one definition of a record:
the runbooks link here instead of repeating it.

## Records so far

| Date | Topic | What it shows |
| --- | --- | --- |
| 2026-11-01 | [local-ios](2026-11-01-local-ios.md) | The iOS loop on one Mac in local mode, CLI and MCP, viewer, a custom `.app`. |
| 2026-11-01 | [android](2026-11-01-android.md) | The Android loop on the same Mac: emulators, a custom APK, a Google Play image, Google's Android CLI. |
| 2026-11-01 | [axe](2026-11-01-axe.md) | AXe as the iOS UI backend, with a custom app's sign-in flow. |
| 2026-11-01 | [worker-guard](2026-11-01-worker-guard.md) | Device-only mode on one Mac: the full MCP loop through the guard. |
| 2026-11-01 | [gateway-single-host](2026-11-01-gateway-single-host.md) | A gateway and a joined worker on one Mac; CLI, MCP and the viewer through it. |
| 2026-11-01 | [device-state-and-profiles](2026-11-01-device-state-and-profiles.md) | Device-state tools (settings, files, notifications, uninstall, clear data), the guard's device channel, device profiles, `.aab` installs. |
| 2026-11-02 | [vps-field-runs](2026-11-02-vps-field-runs.md) | An agent on a Linux VPS driving the owner's Mac over Tailscale in device-only mode. |
| 2026-11-03 | [gcp-n2-android](2026-11-03-gcp-n2-android.md) | Android on a Google Cloud N2 VM, driven from a Mac: setup, CLI, MCP, viewer, installs from CI, idle stop. |
| 2026-11-03 | [selftest-through-guard](2026-11-03-selftest-through-guard.md) | The owner's self-test checklist through the guard on his Mac, with a real app and an iOS host build. |
| 2026-11-03 | [vps-n2-android](2026-11-03-vps-n2-android.md) | The N2 runbook from a Linux VPS: checklists, ephemeral Terraform, leftovers check. |
| 2026-11-04 | [vps-n2-android-rerun](2026-11-04-vps-n2-android-rerun.md) | The same with Simlock 0.5.0 and Tapdance's patch. |
| 2026-11-05 | [vps-n2-android-2d](2026-11-05-vps-n2-android-2d.md) | Field run 2d (partial): lease time right after a release. |
| 2026-11-05 | [vps-n2-android-2e](2026-11-05-vps-n2-android-2e.md) | Field run 2e: that lease time down to 16-22 s. |
| 2026-11-06 | [rented-mac-ios](2026-11-06-rented-mac-ios.md) | iOS on a rented Scaleway Mac mini, set up over ssh and driven from a Mac. |
| 2026-11-07 | [vps-rented-mac-ios](2026-11-07-vps-rented-mac-ios.md) | The same Mac mini driven from a Linux VPS: all six checklists, a host build, a `.app` upload. |
| 2026-11-07 | [two-hosts-android-ios](2026-11-07-two-hosts-android-ios.md) | One Linux VPS agent with two connect targets: an N2 host for Android and a rented Mac for iOS, with one host down. |
| 2026-11-09 | [byoc-self-run](2026-11-09-byoc-self-run.md) | `tapdance machine` on a real Google Cloud account (create, destroy, auto mode) and a Scaleway Mac mini (`--server-id`); #153 on 0.2.1 for Android and iOS; the guard fix against forged installs. |
| 2026-11-09 | [machine-auto-issues](2026-11-09-machine-auto-issues.md) | Auto mode on 0.3.0 from a Linux VPS: the output behind #167, #168 and #169 (fixed in 0.3.1). |
| 2026-12-10 | [tapdance-cloud-real-run](2026-12-10-tapdance-cloud-real-run.md) | The Tapdance Cloud client (`tapdance-cli@0.4.0`) on a real Tapdance Cloud machine, with the service's code running locally: first lease, device use over public HTTPS, idle stop, restart, stop, delete; two setup faults found and fixed on the service side. |
| 2026-12-11 | [feedback-first-note](2026-12-11-feedback-first-note.md) | `tapdance feedback` with `tapdance-cli@0.5.0` from npm: the default refusal, then one note accepted by the deployed Tapdance Cloud service; the other refusals only against a development copy. |
| 2026-12-11 | [tapdance-cloud-field-test](2026-12-11-tapdance-cloud-field-test.md) | First run of the deployed Tapdance Cloud service by a coding agent on a build VPS with `tapdance-cli@0.5.0`: what worked, and the problems that 0.6.0 answers. |
| 2026-12-11 | [tapdance-cloud-field-test-2](2026-12-11-tapdance-cloud-field-test-2.md) | The same check with `tapdance-cli@0.6.0` on a new machine: one-call first lease, `--stop-machine`, view-only share links in real browsers, a 9-minute Android recording, and what 0.6.0 still gets wrong. |
| 2026-12-12 | [tapdance-cloud-field-test-3](2026-12-12-tapdance-cloud-field-test-3.md) | Third run, with `tapdance-cli@0.6.1` on a new machine: what 0.6.1 fixed, confirmed on a device (a ref from `ui inspect` with `--settle-ms`, the disabled warning, a long recording as one recording in parts, the share link's "full" page), and three things 0.6.1 still gets wrong. |
| 2026-12-13 | [proof-broken-builds](2026-12-13-proof-broken-builds.md) | The Android demo app and its two builds broken on purpose on a Tapdance Cloud Android emulator: the unit test passes on both, `tapdance run` fails both (one by the screenshot comparison with a baseline, one by the `crashes` check), and the good build compares as equal with itself. First run on a device of checkpoints, the checks, `--out`, `--baseline`, the proof page and the smaller MCP screenshot. Six findings; iOS not run |
| 2026-12-14 | [proof-broken-builds-ios](2026-12-14-proof-broken-builds-ios.md) | The iOS demo app and its two builds broken on purpose on an iPhone 16 simulator of a local worker: the unit test passes on both, `tapdance run` fails both (one by the screenshot comparison with a baseline, one by the `fault_logs` check). The good build compared as equal with an earlier run of itself five times. Three findings: a healthy run failed `fault_logs` on XCTest's own log lines (changed), a blinking text cursor failed a comparison (the demo scenario changed), and the `crashes` check passed for the build that crashed because the crash report was written after the run's last step (changed afterwards: the check waits for the report when the app wrote fault-level lines; run again, and it failed with the report saved). |
| 2026-12-15 | [telegram-vps-agent-run](2026-12-15-telegram-vps-agent-run.md) | A Telegram message to a coding agent on a Linux VPS, with `tapdance-cli@0.8.0` and a Tapdance Cloud Android emulator: the agent installed Tapdance, sent back a video and a proof page, drove the demo app as the MCP client, replayed the `session.scenario.yaml` the MCP server had written (PASS on the first try), and failed a build that crashes after the sign-in through `run_scenario` with a baseline. First run with a real agent as the MCP client, and first loop numbers. Not from one sentence: three more messages and a 25-minute idle gap. Seven findings, changed afterwards (text, or unit-tested only); iOS and other agents not run |
| 2026-12-22 | [pull-request-proof-action](2026-12-22-pull-request-proof-action.md) | The pull request proof workflow of release 0.9.0 in a test repository, on a GitHub-hosted runner with a Tapdance Cloud Android emulator: the job builds the app, replays one scenario and keeps one comment current. Five runs: NO RESULT three times (once with no API key on purpose, twice refused by the Tapdance Cloud service), FAIL, and PASS after a new push; the same comment every time. Nine findings: the service did not start a stopped machine for a new computer, `tapdance run` does not try again after a retryable error, and `fault_logs` failed on a library's own error lines. Added on 2026-12-23: a second pull request with the app broken on purpose got FAIL, on a Cloud machine that was stopped before (the service's fault fixed). Not run: a fork's pull request, several scenarios, iOS |
| 2026-12-23 | [hosted-runner-android](2026-12-23-hosted-runner-android.md) | An Android emulator inside a GitHub-hosted Linux runner as the device of a scenario run, with `tapdance-cli@0.9.0` and no Tapdance Cloud: KVM switched on, the emulator and a system image added to the runner's SDK, a local worker started. Three runs on a push in the test repository, with the steps written out in the workflow: one stopped at the first lease (the image was asked for before the emulator package), two passed the scenario, the last through the released `verify` action. First boot 150 to 165 s, job 10 to 12 minutes. The action `actions/android-emulator` was written from those steps and ran once, on a pull request: PASS, and the comment posted. Four findings |
| 2026-12-24 | [pictures-on-pull-request](2026-12-24-pictures-on-pull-request.md) | Release 0.11.0 on a pull request of the test repository, on the runner's own Android emulator: the scenario run on the base commit and on the pull request, the changed screen UNSURE, the before and after picture shown in a second comment from a ref that is no branch, and the recording linked as an artifact of its own, all by the workflow's own token. One run and its comment job a second time; then two more commits with six scenarios and six recordings; then the first commit in a private copy, where the smaller runner gave no device until three steps were added to the workflow. |
| 2026-12-25 | [private-runner-emulator-action](2026-12-25-private-runner-emulator-action.md) | `actions/android-emulator` at the commit that follows 0.11.0, on the smaller runner of a private repository with the steps added by hand taken out: the action freed the disk itself (9 GB free became 24 GB) and set the worker's memory count before the worker started, and the lease was granted in both runs. The first run ended when the runner went down during the second scenario run; the second, with `./gradlew --stop` after each build put back, passed with the verdict of the earlier record. Two runs with `tapdance-cli@0.11.0`, then a third with the actions and the client of release 0.11.1, with the same verdict; the emulator's reason in a failed lease was not seen in any of them |
| 2026-12-26 | [pull-request-command](2026-12-26-pull-request-command.md) | Release 0.12.0 in the test repository: a comment `/tapdance verify` by the repository's owner on a pull request. The command workflow ended in 12 seconds; the workflow's own token read the commenter's permission, started the proof workflow for the pull request's commit and put a reaction on the comment; the started run, on the runner's own Android emulator, checked out the base commit it was handed and posted the proof comment. Not seen: a refusal, a commenter who is not the owner, a branch that moved on. Seen: the pull request's list of checks shows the push's cancelled run, and the proof was UNSURE with the same app in both commits. Later the same day, with the command of the next release named at a commit: a comment started the push's ended run again, the pull request's checks followed it and the proof comment was changed in place; a second comment while it ran started nothing. |
| 2026-12-26 | [screen-matrix-android](2026-12-26-screen-matrix-android.md) | `tapdance matrix` built from its branch, on the Android emulator inside a GitHub-hosted runner: the Android demo app in light and dark, at the default and the largest text size. The app as it is had no flag; with `breaks/clipped-label.patch` the welcome text was the only one. A first run flagged the status bar's clock, which was fixed. The system's Settings app showed the dark row. Each run wrote `proof-message.txt`. Not seen: a matrix that stops early, a lost device, MCP, iOS. |
| 2026-12-26 | [release-0.13.0](2026-12-26-release-0.13.0.md) | Release 0.13.0 in the test repository, the actions at `@v0.13.0` and `tapdance-cli` 0.13.0 from npm, on the Android emulator inside a GitHub-hosted runner. The screen matrix gave the results of the run from its branch: no flag for the demo app, the welcome text with the break patch, the title of the system's Settings app. The proof run on the pull request said PASS twice, and a comment `/tapdance verify` started the push's ended run again. Every run wrote `proof-message.txt`. The two screenshots of the earlier UNSURE run, compared by the release's comparison function: all 3092 changed pixels are in the bottom rows it now leaves out. Not seen: a message sent to a chat, a proof run in which the gesture bar differs, a refusal of the command, MCP, iOS. |
| 2026-12-26 | [screen-matrix-ios](2026-12-26-screen-matrix-ios.md) | `tapdance matrix` of release 0.13.0, this repository's build, on an iOS simulator (iPhone 16, iOS 26.5) of the worker on one Mac: the iOS demo app in light and dark, at the default and the largest text size. Four different screens; no flag for the app as it is; with `breaks/fixed-text-size.patch` the welcome text was the only one. The first variant on the simulator just booted failed its fault-log check on one UIKit keyboard line; the next matrix passed. Text size read and put back, appearance set to light. Not seen: MCP, a matrix that stops early, a lost device. |
| 2026-12-27 | [finding-replay](2026-12-27-finding-replay.md) | `tapdance finding replay`, built from its branch before the fixes of its second review, on an Android emulator (Pixel 8, API 34) of the worker on one Mac with the Android demo app, from the command line. A run that passed, a claim added at its checkpoint, then the three statuses: `reproduced` with an expectation the app does not meet, `not-reproduced` with one it meets, and `not-replayed` for a replay whose earlier step failed, recorded with `--record`. The replay's scenario was written beside the scenario file, no file of the run's folder held the typed password, `report.json` stayed byte for byte the same, a claim added afterwards with no run named went to the finding's run, and a replay with a changed step, an `--out` inside the run's folder, an `--out` ending in `.json` and a scenario file that had moved were refused with exit 2. Not run: the MCP tool `replay_finding`, iOS, the other expectations, a finding Tapdance decided. |
| 2026-12-27 | [findings-file](2026-12-27-findings-file.md) | `findings.json` and `tapdance finding add`, built from their branch before the review fixes, from the command line on an Android emulator (Pixel 8, API 34) and an iOS simulator (iPhone 16, iOS 26.5) of the worker on one Mac. Seen: a build that crashes wrote a `crashes` and a `fault_logs` finding decided by Tapdance on Android; a clean build wrote no file on both; claims were added at the checkpoint named and at the last one passed, a checkpoint the run does not have was refused, and the verdict stayed as it was; one checkpoint had the same fingerprint over three Android runs and over two iOS runs. Not run: the MCP tool `add_finding`, an accessibility finding, an iOS crash, a run with a baseline or a recording, two processes adding at once, and the fixes made after the review. |
| 2026-12-27 | [matrix-variant-high-contrast](2026-12-27-matrix-variant-high-contrast.md) | `tapdance matrix --variants` with `high-contrast`, built from its branch, on the worker of one Mac with the two demo apps, from the command line. On an Android emulator (Pixel 8, API 34): `light-default,high-contrast,dark-default` passed; the high-contrast picture has the app's title and its welcome line in black where the default one has them in grey; the setting was read off before and after. With the setting on beforehand, both variants of a second matrix ran with it on, their pictures are the same, and it was left on. On an iOS simulator (iPhone 16, iOS 26.5): `light-default,high-contrast` passed; the "Sign in" button is a darker blue; the setting was read off before and after. Not seen: the refusal on a device with no such setting, MCP, `high-contrast` beside `landscape` or a language variant. |
| 2026-12-27 | [matrix-variants-language](2026-12-27-matrix-variants-language.md) | `tapdance matrix --variants light-default,right-to-left,long-words`, built from its branch, on the worker of one Mac with the two demo apps, which have no Arabic and no German texts. On an Android emulator (Pixel 8, API 34), the app built with `android:supportsRtl="true"` for these runs only: passed; under `right-to-left` the app's title bar had its title at the right edge; the language set after the install was still there after the relaunch; the list of the app's own languages was empty after each run, also with the language variant first. On an iOS simulator (iPhone 16, iOS 26.5): passed; the device's language was read, put back and read the same afterwards; the three screens look the same. Not seen: an app with Arabic or German texts, Android 13 (API 33), the refusal below API 33, a scenario that does not install its app, MCP, a worker guard. |
| 2026-12-27 | [matrix-variants-other-device](2026-12-27-matrix-variants-other-device.md) | `tapdance matrix --variants` with `small-screen`, `tablet` and `oldest-os`, built from its branch, on the worker of one Mac with the two demo apps. Android emulators: `small-screen` passed on Small Phone and `tablet` on Pixel Tablet beside Pixel 8 (API 34, 274.6 s); `oldest-os` passed on Pixel 6 with API 31 beside API 34 (212.4 s), and was refused before any lease for Pixel 8, which the host starts on API 34 only; `--keep-lease`, `tablet` alone and a session that held a device were refused before any lease. iOS simulators (391.0 s): `small-screen` passed on iPhone SE (3rd generation) and `oldest-os` on iPhone 16 with iOS 18.5 beside iOS 26.5; `tablet` failed on iPad Pro 13-inch (M5) (16GB), where the iPhone-only demo app is shown in a window and `type_text` found no focused text input. No device was held after any run; the first lease of each kind of device took about 60 to 100 s more. A second set on Android, with the branch after its later changes: `tablet` passed in one matrix with `high-contrast` (76.7 s), and `oldest-os` for a scenario that writes its model `pixel 6` (65.0 s). Not seen: MCP, a host with no fitting model, a device that cannot be leased, an app built for iPad, Tapdance Cloud, and the later rules that these runs did not meet. |
| 2026-12-27 | [personas](2026-12-27-personas.md) | The brief of the built-in persona `reads-and-goes-back`, printed by a CLI built from its branch before the fixes that followed its review, followed once from a shell by an agent in a separate session on an Android emulator (Pixel 8, API 34) of the worker on one Mac, with the Android demo app. Both types in order on one lease: `reads-everything` on `light-largest` (6 steps, finished; the text size and the appearance were put back before the next type), then `back-and-forth` (17 steps, finished). One scenario file with the steps of both types and nine checkpoints, one replay (PASS, 32 steps, 22.7 s), two findings claimed by the agent with the type's name in the title and the persona in the detail, one release. The record lists what the brief did not say. Not run: the MCP tools, iOS, the other five built-in personas, a project's own persona, a type that ran out of budget or was stuck, two types in a row on one variant, and the fixes made afterwards. |
| 2026-12-27 | [runs-summary](2026-12-27-runs-summary.md) | `tapdance proof summary` and `tapdance proof comment`, built from their branch, on the folders real runs had written the same day: three screen matrix folders, the run folder of one variant and a path with no folder. No device was used. Seen: `finished` and `no-report` rows, a matrix as one row with its variants, the NO RESULT verdict (`no-result` in `summary.json`), two folders of one name told apart, a folder named twice as one row. Not seen from a real report: a failed or unsure run, `stopped`, `timed-out`, `no-device` |
| 2026-12-27 | [security-checks](2026-12-27-security-checks.md) | The three security checks of a scenario run (`log_secrets`, `password_fields`, `build_declarations`), built from their branch, on an Android emulator (Pixel 8, API 34) and an iOS simulator (iPhone 16, iOS 26.5) of the worker on one Mac. With the demo apps as they are the checks were `info` and the runs PASS on both. On Android a password field built as a plain text field was reported and the run stayed PASS; a made-up bearer token in a crash's text was named by kind and line, and was in no file of the run's folder; a line the app wrote with `Log.e` was not read. After the review fixes one more Android run: of the 17 elements of the sign-in screen only the two text fields carried `secure`. Not seen: any finding on iOS, the other secret shapes, a build with debuggable, cleartext traffic or backup declared, an iOS app with App Transport Security off, the fixed build on iOS |
| 2026-12-27 | [simlock-0.12-agent-device-0.22](2026-12-27-simlock-0.12-agent-device-0.22.md) | Simlock 0.12.0 and the patched agent-device 0.22.15, built from the branch of the version change. On the Android emulator inside a GitHub-hosted runner (Pixel 8, API 34): a first run found recordings saved in the working directory, and after the fix 50 of 50 checks passed, among them taps by ref in both forms, a 400 s recording in three parts, a scenario run and a four-variant matrix. On an iOS simulator (iPhone 16, iOS 26.5) of one Mac whose worker was moved in place from Simlock 0.6.0: lease, install, typing, a tap by a ref in the earlier form, a recording, a scenario run and the four-variant matrix passed, every element tap in landscape was refused, and with the iOS part of the patch they passed in the three landscape orientations, as did `matrix --variants landscape`. Not seen: MCP tools on a device, a worker guard, a remote host or gateway, device-only mode over a private http address, a roll-back. |
| 2026-12-27 | [tester-types](2026-12-27-tester-types.md) | Four tester type briefs, each printed by a CLI built from their branch before the fixes its round led to, followed from a shell by an agent in a separate session on an Android emulator (Pixel 8, API 34) of the worker on one Mac, with the Android demo app, in two rounds. First round: `reads-everything`: finished in 10 steps; the text size was read, set to the largest and put back; the replay passed; one finding added with the evidence label `screenshot`. `odd-input`: out of budget at 59 of 60 steps; the replay failed at the value of one space, which cannot be typed into a field named by its text; no finding added. The agent had to read `--help` for `ui inspect --all` and the syntax of tap and type, and guess the checkpoint step. Second round, with the brief after those fixes: `offline` finished in 13 device calls, with `airplane` set on and off again (its read was refused: it has none), a replay that passed with the network on, and no finding; a project's own type with `variant: high-contrast` was listed with its file and finished, with high contrast and the text size the same before and after, a replay that passed and one finding with the evidence label `screenshot`. No command in either brief failed; the agent had to find or guess which settings have a read, the airplane call for a shell, and the arguments of swipe and key. Not seen: the MCP tools, iOS, the other seven built-in types, a refused read of high contrast, and the brief after the second round's fixes. |
| 2026-12-28 | [brief-lines](2026-12-28-brief-lines.md) | Three of the lines added to a tester type's brief, checked by hand from the command line with a CLI built from the branch `fix/brief-gaps` before its review fixes, on an Android emulator (Pixel 8, API 34) of the worker on one Mac, with the Android demo app. A field filled by `--text "Email"` showed its value and no "Email"; typing into it by that label then failed with `ELEMENT_NOT_FOUND`, and by the value it showed worked. `tapdance app launch` with no relaunch brought the app back after Home with the typed text kept, and after Back on the first screen with both fields empty. `ui swipe --direction up`, `down` and `left` answered `Swiped up: Sent a scroll down. Movement was not verified.` and the like; the screen has nothing to scroll. `tapdance tester show reads-everything` printed its new first mission line. Not run: an agent following a changed brief, the screenshot before the variant, input the brief does not give, a field named by ref, iOS, the MCP tools, and the wording after the review fixes. |
| 2026-12-28 | [release-0.15.0](2026-12-28-release-0.15.0.md) | Release 0.15.0 in the test repository, the actions at `@v0.15.0` and `tapdance-cli` 0.15.0 from npm, on the Android emulator inside a GitHub-hosted runner. One workflow run: the lists of tester types and personas, two briefs printed, a scenario run with the three security checks `info`, a finding and two replays (`reproduced`, then `not-reproduced`), seven of seven named variants of the screen matrix PASS, and `proof summary` PASS for the two. The proof run on the pull request said PASS, with the three security checks in the comment's table. On one Mac, with the release's code built from source: the MCP tools `list_personas`, `get_persona_brief`, `add_finding` and `replay_finding` on an Android emulator (Pixel 8, API 34), nine of nine calls passed, and `tapdance finding replay` on an iOS simulator (iPhone 16, iOS 26.5), `reproduced`, then `not-reproduced`. Not seen: an agent following a brief with the released client, the other five built-in personas, a persona or a tester type followed on iOS, the MCP tools on iOS, `replay_finding` with `record`, with an inline scenario or without `run_now`. |
| 2026-12-28 | [security-type](2026-12-28-security-type.md) | Single calls the built-in tester type `security` names, made from a shell with a CLI built from its branch before the fixes that followed its review, and then one agent's session with the printed brief on the Android emulator, on an Android emulator (Pixel 8, API 34) and an iOS simulator (iPhone 16, iOS 26.5) of the worker on one Mac, with the demo apps. In the single calls no agent followed the brief. Android: the clipboard was empty before and after a password was typed; `content query --uri` through `tapdance device shell` printed rows for a system provider, and for a provider that does not exist it printed an error with exit code 0; `run-as` answered that the demo build is not debuggable, so no listing and no pull of an app's file were seen; a start by `--intent-component` started the exported launcher activity and was refused for an activity that does not exist; the app switcher's picture showed the app's card with its content readable. iOS: the clipboard was empty before and after a password was typed; the app switcher key answered that it opened the switcher and the picture showed the app itself, so that line is now for Android only; a pull of a preferences file the app did not write answered `INTERNAL` with a host path, fixed after these calls and unit-tested only; `device shell` was refused as Android only. The agent's session (Android, command line, about 2 minutes, 9 acting steps): the link, intent, provider and sign-out lines were not tried, since the demo app has none; the clipboard was empty at five reads; the app switcher's card showed the account's email, and the agent added one finding with that checkpoint; `run-as` and the pull were refused as not debuggable; the replay was PASS with the three security checks `info`. It met the clipboard tool's name printed as `[REDACTED]`, which is fixed, and seven more lines were changed after it. Not seen: an app with a sign-out, a deep link, a provider of its own, a stored token or a debuggable build, a session on iOS or over MCP, anything through a worker guard, and the lines as they are after the fixes. |
| 2026-12-28 | [reduce-motion-ios](2026-12-28-reduce-motion-ios.md) | `tapdance device setting animations` and `tapdance matrix --variants light-default,reduced-motion` on iOS simulators (iPhone 16 and iPhone 16 Pro, iOS 26.5) of the worker on one Mac, from the command line, in two sets of runs: with a CLI built from the branch `feat/variants-network-motion` before its review fixes, and with one built after them. On a simulator leased clean the first read said on, from a stored value; the setting was set off and read off (the simulator's Reduce Motion on), and set on and read on; the matrix passed both variants and put the animations back to on. One try of the matrix on a busy host failed `light-default` at its launch step. Not seen: a simulator with no such default, that an app draws with less motion, whether a running app takes it without a restart; nothing through a worker guard or the MCP tools. One section records what was tried and left out of the change: the Android emulator's network speed through its console, which reported its limits and slowed no fetch that was measured. |
| 2026-12-28 | [testers-at-once](2026-12-28-testers-at-once.md) | Three testers at once as the legs of a job matrix, with the actions of the branch `feat/testers-at-once`, in the public test repository, in five workflow runs started by hand. Before the branch's review fixes: three GitHub-hosted runners, each with an Android emulator of its own (Pixel 8, API 34), each replaying the Android demo's sign-in scenario under a name of its own; the legs started within two seconds of each other and all passed, each uploaded an artifact `tapdance-proof-<leg>`, the last job changed the pull request's one comment to PASS with three rows and uploaded `tapdance-summary`; 5 minutes 25 seconds in all. A second run with one leg made to fail before its verify step: the other two legs finished, the failed leg left no artifact, and the comment was NO RESULT with a row named by that leg. After the fixes: three legs green with the one result written after the comment was posted, and a run whose last job left one leg out of `legs`, which gave a warning and a comment that was NO RESULT with a row `runs of legs not named`, every job green. After a second review's fixes: three named legs green once more, no warning; what those fixes change (a leg named `base` left out of `legs`, a linked folder or report, a `legs` of only spaces) is unit-tested only. Not seen: a `pull_request` event, an agent's session in a leg, a leg whose scenario fails, findings counted (the installed client was release 0.15.0), a leg named twice, a name over 64 characters, a private repository, Tapdance Cloud. |
| 2026-12-28 | [guard-two-sessions](2026-12-28-guard-two-sessions.md) | Two sessions at once through one worker guard with `limits.maxSessions` at 2, on a Mac, from a script, with a CLI built from the branch `feat/host-sessions-at-once`: the guard started by hand on loopback, two tokens, an Android emulator (Pixel 8, API 34) for each. One token got `404` and `403` for the other's lease, its `devices` answer held its own device only, and an artifact or diagnostics request with the other's lease id in the header was refused. A third lease with `--wait 40` asked again every 5 s, ended after 35 s with `DEVICE_ERROR` (exit code 7), and was granted once one of the two was released. Not run: a refused release, a release during an allocate, a `devices` answer that is not JSON, iOS, a limit above 2, a guard reached over a network, the installed service. |
| 2026-12-28 | [proof-base-then-pr-wait](2026-12-28-proof-base-then-pr-wait.md) | The wait for a device between the two calls of `actions/verify` in one job (`baseline-run: true`, then the pull request), on the Android emulator inside a GitHub-hosted runner, in six workflow runs started by hand in the public test repository, `tapdance-cli` 0.15.0 from npm in each. With the actions before the change (v0.15.0), once: the first call released the device, the worker began to boot a copy of the image to save it two milliseconds after it deleted that device, the second call's request came 41 seconds later and was queued for the device limit with no device running, the copy ended at its time limit after 340 s, and the second call's run got its device after 323 s, 7 s before a lease gives up; the call took 382 s. With the actions with the change, before the fixes of its review, three runs in a row: the first call kept the device and removed the app its run had installed, the second call's run was on the first call's lease and asked the worker for no device, and the call took 52, 53 and 44 s. After those fixes, which keep the device on a GitHub-hosted runner only, two runs on GitHub-hosted runners: the same, in 56 and 51 s. Not seen: a runner GitHub does not host releasing the device, an app started before one is installed left on it, a failed removal, more than one app, a job matrix, a build longer than the idle release, a `pull_request` event with the change, two different builds in the two calls, Tapdance Cloud or a device of another machine, iOS. |
| 2026-12-28 | [tester-types-and-personas-measured](2026-12-28-tester-types-and-personas-measured.md) | The built-in tester types and personas measured on the two demo apps with bugs planted in them, with a CLI built from this repository, from the command line, on Android emulators (Pixel 8, API 34) and an iOS simulator (iPhone 16, iOS 26.5) of the worker on one Mac. Eleven sessions, one per built-in type, on Android: every one of the 15 planted bugs was reported by at least one, and ten of eleven types reported each bug planted for them. Seven more after the briefs were reworded: four types on the app with no planted bug reported no planted bug's effect, and three reported again each bug planted for them. Then thirteen sessions planned by one agent from one sentence, seven personas on Android and six on iOS, three at a time, and `tapdance proof summary` over their run folders: one verdict FAIL, 67 findings decided by Tapdance and 95 claimed by the agents, none reproduced. One run per cell on one small demo app; the verdicts came from the accessibility audit, not from the findings. |

## File names

```
docs/testing/evidence/YYYY-MM-DD-<scenario>.md
docs/testing/evidence/YYYY-MM-DD-<scenario>/        # optional: small files that back the record
```

Use the date the run happened, not the date you wrote it up. Reuse a scenario name from this table,
so records of the same run sort together. For a repeat of a run, add `-rerun` or a run letter (`-2d`,
`-2e`).

| Scenario name | What ran | Procedure or runbook | Requirement IDs |
| --- | --- | --- | --- |
| `local-ios` | iOS on one Mac, local mode | [Procedure 1](../e2e-procedures.md#1-ios-simulator-on-macos) | Q-03, M-01, D-03 |
| `android` | Android on one Mac, local mode | [Procedure 2](../e2e-procedures.md#2-android-emulator-on-macos) | Q-03, D-01 |
| `axe` | AXe on one Mac | [Procedure 7](../e2e-procedures.md#7-axe-on-a-real-mac-q-09) | Q-09, U-02 |
| `device-state-and-profiles` | Device-state tools and device profiles | — | U-07 to U-14, D-09, D-10 |
| `worker-guard` | Device-only mode on one Mac | — | H-02, H-11 |
| `gateway-single-host` | A gateway and a joined worker on one Mac | Procedure 4's code path, no network | M-02, S-07 |
| `selftest-through-guard` | The owner's self-test through the guard | — | H-08 |
| `vps-field-runs` | A Linux VPS agent, the owner's Mac as host | [one-command-host.md](../../deployment/one-command-host.md) | P-03, W-07, Q-06 |
| `gcp-n2-android` | An N2 host driven from a Mac | [field-test-cloud-android.md](../field-test-cloud-android.md); procedure 5, device-only | Q-05, Q-07, G-01, M-03 |
| `vps-n2-android` | An N2 host driven from a Linux VPS | [field-test-cloud-android.md](../field-test-cloud-android.md) | Q-05, Q-12, G-08 |
| `rented-mac-ios` | A rented Mac driven from a Mac | [field-test-rented-mac-ios.md](../field-test-rented-mac-ios.md) | G-05, G-06, Q-08 |
| `vps-rented-mac-ios` | A rented Mac driven from a Linux VPS | [field-test-rented-mac-ios.md](../field-test-rented-mac-ios.md); procedure 6, device-only | Q-08 |
| `two-hosts-android-ios` | One agent, two connect targets | [field-testing.md](../field-testing.md#runbooks), "Two hosts at once" | M-06, Q-06 |
| `tapdance-cloud-field-test` | The Tapdance Cloud client against the deployed service | — | M-08 |
| `proof-broken-builds` | A demo app and its builds broken on purpose, with `tapdance run` | — | Y-06, Y-18 to Y-21 |
| `telegram-vps-agent-run` | A coding agent on a Linux VPS, told over Telegram, as the MCP client | — | P-01, Y-22, Y-23 |
| `pull-request-proof-action` | The pull request proof workflow on GitHub, in a test repository | [pull-request-proof.md](../../guides/pull-request-proof.md) | Y-24, E-10 |

Names for runs that have not happened yet: `local-android-linux-kvm` (procedure 3), `laptop-worker`
(procedure 4), `gateway-n2-android` and `gateway-mac-ios` (procedures 5 and 6 through a gateway),
`android-cli-n2` (procedure 8). For anything else, pick a short, plain name in the same style
(`<agent's machine>-<host>-<platform>`) and say which PRODUCT.md IDs it covers.

The first record, [2026-11-01-local-ios.md](2026-11-01-local-ios.md), is the model to follow. For a run
across machines, [2026-11-07-two-hosts-android-ios.md](2026-11-07-two-hosts-android-ios.md) is a recent,
complete one.

## What a record contains

Use these sections, in this order. Leave a section in with "None" rather than dropping it.

### 1. Title and one-line summary

`# Evidence: <what> — YYYY-MM-DD`, then one sentence: real or partly mocked, how many machines, who
ran it (a person or an agent), and the overall result.

### 2. Environment

A table. Give exact versions; "latest" is not a version.

| Item | Example |
| --- | --- |
| Each machine, with its role | `VPS (gateway + agent): Hetzner CX22, Ubuntu 24.04, x86_64, no /dev/kvm` |
| Tapdance | `0.1.0`, plus the git commit (`git rev-parse --short HEAD`) |
| Node.js, pnpm | `node --version`, `pnpm --version` |
| Simlock, agent-device | From `tapdance report` (it prints both and the tested Simlock version) |
| Platform tools | Xcode version and iOS runtime; or Android emulator version, system image (API, tag, ABI) |
| Other tools | AXe, Android CLI, asc — with versions from `tapdance tools versions` |
| Network | `Caddy + Let's Encrypt`, `Tailscale`, or `loopback only` |
| Device | Model and OS as `tapdance device status` printed them |

Do not put public host names, IP addresses or account ids in the record. Use the worker label
(`my-laptop`, `n2-worker-1`) and the network kind instead. Tailscale `100.x` addresses are private but
still leave them out.

### 3. What ran

A numbered list of the steps, each with the exact command (or MCP tool call) and what came back.
Quote the important part of the output: the lease block, the error code, the exit code, file sizes.
Mark each step:

| Mark | Meaning |
| --- | --- |
| PASS | It ran on the real device or tool and did what the procedure expects. |
| FAIL | It ran and did not do what the procedure expects. Link the issue. |
| BLOCKED | It could not run, for a reason outside the step (missing tool, no VM, no permission). Say what blocked it. |
| SKIPPED | Deliberately not run. Say why. |
| MOCKED | It ran against a fake. Never counts as a pass for any requirement. |

### 4. Results by requirement

A short table: requirement ID → PASS / FAIL / PARTIAL / BLOCKED, with a sentence each. This is what
the person updating STATUS.md reads.

### 5. Artifacts

List each screenshot, recording and log the run produced: file name, size in bytes, and SHA-256
(`shasum -a 256 <file>` on macOS, `sha256sum <file>` on Linux). Say where each one lives:

- **Committed** next to the record, in `docs/testing/evidence/YYYY-MM-DD-<scenario>/`. Only small,
  reviewed files: PNG screenshots and short text excerpts, each under 1 MB.
- **Attached** to a GitHub issue or the summary issue. Use this for MP4 recordings and full logs.
- **Kept locally** at a path on the tester's machine. Say so; nobody else can see it.

Never commit MP4 files, full device logs, `~/.tapdance/credentials.json`, `~/.simlock/config.json`,
Terraform state or `terraform.tfvars`. The repository's `.gitignore` already excludes
`tapdance-artifacts/` and Terraform state.

### 6. Re-run

The commands someone else needs to repeat the run, from a fresh clone. Usually a copy of the
procedure's command block with your values filled in.

### 7. Not covered

What this run did not exercise, even though the procedure or the requirement mentions it. Be
specific: "installing a custom app", "the browser viewer from a second laptop", "Streamable HTTP MCP".

### 8. Issues filed

Links to every issue the run produced, with one line each. "None" if the run was clean.

### Optional sections

Add these when they apply, after "Results by requirement":

- **Measurements.** Times and sizes the runbook asks for (setup, cold and warm lease, first command,
  tap, install, build, memory, disk). The runbooks list what to measure, for example
  [field-test-cloud-android.md](../field-test-cloud-android.md#7-measurements-to-record).
- **Loop numbers.** Required in a record of a run in which an agent works towards a proof (a scenario
  run). First the table that `node scripts/field-test/loop-numbers.mjs <the runs folder>` prints from
  the runs' `report.json`: per run the lease time, the run time without it, the time of the checks,
  the slowest step, the verdict, and whether every step passed while the verdict was FAIL. Then the
  numbers no script can read, written by hand from the agent's messages: the minutes from the
  instruction to the first proof, the number of attempts, the steps a person had to take, and how
  many times the agent said the app works while the verdict was FAIL or UNSURE, or with no run.
- **What failed and why.** Each failure with its exact output, its cause if known, and the fix or
  issue.
- **Cost.** For runs on paid machines: the resource log (what was created and deleted, when), the
  running time, the estimated or billed cost, and the leftovers check's exit code.

## Before you commit a record

1. Search the record and every committed file for secrets. Simlock secrets start with `slk_`,
   pairing tokens with `tdg_`, share link secrets with `tdv_`, GitHub tokens with `github_pat_` or
   `ghp_`; Tapdance Cloud API keys contain `tdc_`:

   ```bash
   grep -rnE 'slk_[A-Za-z0-9_-]{8,}|tdg_[A-Za-z0-9_-]{8,}|tdc_[A-Za-z0-9_-]{8,}|tdv_[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{8,}|BEGIN [A-Z ]*PRIVATE KEY' docs/testing/evidence/
   ```

   The command must print nothing.
2. Look at every committed screenshot. A screenshot of a real app can show a signed-in account,
   an email address or a notification.
3. Check that every "PASS" has output or an artifact behind it, and that nothing mocked is marked PASS.
4. Update the matching rows in [STATUS.md](../../../STATUS.md) in the same change, linking this record.
