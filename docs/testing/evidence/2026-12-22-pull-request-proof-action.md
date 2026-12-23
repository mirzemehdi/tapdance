# Evidence: proof on a pull request, on GitHub with a Tapdance Cloud Android emulator — 2026-12-22

The claim under test: the workflow of the
[pull request proof guide](../../guides/pull-request-proof.md), copied into another repository, builds
that repository's Android app on a GitHub-hosted runner, replays a scenario on a Tapdance Cloud Android
emulator, and keeps one comment on the pull request current with the verdict. It ran in a public test
repository, on [its pull request 1](https://github.com/mirzemehdi/tapdance-proof-demo/pull/1), with
release 0.9.0: the actions at the tag `v0.9.0` and `tapdance-cli@0.9.0` from npm. The one comment went
NO RESULT, NO RESULT, NO RESULT, FAIL, PASS over five runs of the workflow. This was the first run on
GitHub of the two actions and of `tapdance proof comment` (Y-24, E-10). A sixth run, on 2026-12-23,
was a second pull request with the app broken on purpose: see "Added on 2026-12-23".

**What this run is not.** One repository, one scenario, one Android emulator type, one pull request
from a branch of the same repository (and a second one for the sixth run). The FAIL of run 4 was not a
build broken on purpose: the scenario was wrong and the app wrote error lines (see "Found in these
runs"). Two of the first five runs were refused by the Tapdance Cloud service for a fault of the
service, and both of those five that reached a device got a machine that was made for them; a build
broken on purpose and a machine that was stopped before are in run 6 only, once each.
Several scenarios in one job, an UNSURE verdict, `fail-on` other than its default, a pull request from
a fork, Dependabot, a self-hosted runner and iOS were not run.

## Environment

| | |
| --- | --- |
| Repository under test | A public copy of an open-source Kotlin Multiplatform app template. The workflow, one scenario file and, for the last run, two one-line build changes were added on a branch |
| Workflow | `examples/workflows/pull-request-proof.yml` of release 0.9.0, plus three steps before the `verify` action: Java 17, `./gradlew :androidApp:assembleDebug`, a copy of the APK next to the scenario |
| Actions | `mirzemehdi/tapdance/actions/verify@v0.9.0` and `mirzemehdi/tapdance/actions/comment@v0.9.0`, defaults (`fail-on: fail`, `stop-machine: true`) |
| Client | `tapdance-cli@0.9.0`, installed from npm by the `verify` action |
| Runner | GitHub-hosted `ubuntu-latest` |
| Service | The deployed Tapdance Cloud service: `TAPDANCE_PROVIDER: cloud`, the API key as the repository secret `TAPDANCE_API_KEY` |
| Device | Android emulator: Pixel 8 profile, Android API 34 |
| Windows | 2026-12-15 23:30 to 2026-12-16 00:15 UTC (four runs of one commit), 2026-12-22 23:27 to 23:42 UTC (a new commit) |

## The scenario

Ten steps at first, twelve in the last run: launch the app, expect the first onboarding page, a
checkpoint, tap "Skip", tap "Get Started", expect the home screen, a second checkpoint, and seven
seconds with the app open. The app is the APK the job built, named by `app.path`.

## The runs

The first four are the same workflow run, started again by hand; the fifth is a push to the pull
request's branch.

| # | Commit | Window (UTC) | What `tapdance run` ended with | Job | The comment after it |
| --- | --- | --- | --- | --- | --- |
| 1 | `7bf007a` | 12-15 23:30 to 23:36 | `AUTH_FAILED` "Not logged in to Tapdance Cloud", exit 5 (the secret was not set yet, on purpose) | red, exit 12 | created: NO RESULT |
| 2 | `7bf007a` | 12-15 23:41 to 23:52 | "the Android machine is starting (booting, 5%)" once and "(booting, 10%)" 52 times, then `NO_CAPACITY` "No machine is free right now", exit 6 | red, exit 12 | updated: NO RESULT |
| 3 | `7bf007a` | 12-15 23:53 to 23:59 | `PROVIDER_UNAVAILABLE` "The machine is being deleted. Try again shortly.", exit 4 | red, exit 12 | updated: NO RESULT |
| 4 | `7bf007a` | 12-16 00:01 to 00:15 | FAIL: 7 steps passed, step 8 failed, 2 skipped; `fault_logs` failed; 470.8 s | red, exit 12 | updated: FAIL |
| 5 | `0b976c7` | 12-22 23:27 to 23:42 | PASS: 12 steps, `crashes`, `fault_logs` and `accessibility` passed; 497.2 s | green | updated: PASS |

It was one comment throughout: the same comment id from run 1 to run 5, written by
`github-actions[bot]`, and the pull request held no second one.

### Run 5 in detail

| Part | Time |
| --- | --- |
| The Gradle build of the debug APK | 4 min 56 s |
| From the first request for the machine to a granted device | 6 min 38 s (the service made a new machine: 17 progress lines, "creating (queued, 0%)" to "(installing, 67%)") |
| The twelve steps | about 65 s |
| `tapdance run` in all, as its last line says | 497.2 s |
| The `verify` job | 13 min 45 s |
| The `comment` job | 15 s |

The job's last lines of the release step were `Released Pixel 8 (…)` and "The Tapdance Cloud machine is
stopping." In the service's cloud project the machine was stopped at 23:42:26 UTC, under a minute
after that step; after run 4 it was stopped the same way.

The artifact `tapdance-proof` of run 5 was 205 KB: `report.json`, `report.md`, `proof.html`,
`proof.md`, the two checkpoint screenshots with their trees and audits, and the checks' files.

## What was seen for the first time

- **The actions run from another repository.** `uses: mirzemehdi/tapdance/actions/verify@v0.9.0`
  installed `tapdance-cli@0.9.0` from npm on the runner and ran the scenario file of the checked-out
  pull request.
- **A lease from a GitHub-hosted runner.** The runner had no state: it made a guard token, the service
  made the machine, and the APK built on the runner was uploaded to the machine and installed.
- **The steps after a failure.** In runs 1 to 4 the scenario step or the verdict step failed, and the
  release of the device, the upload of the artifact and the `comment` job still ran.
- **NO RESULT.** A run that left no report (runs 1 to 3) kept its folder in the artifact through the
  `no-report.txt` file, and the comment said NO RESULT with the run named `01`.
- **A re-run reads its own artifact.** Run 4 was the fourth attempt of the same workflow run, and its
  comment showed run 4's report, not an earlier attempt's.
- **A new push updates the comment.** Run 5 was a new commit; the comment changed from FAIL at
  `7bf007a8bb12` to PASS at `0b976c74c59c`.
- **The exit code.** With `fail-on: fail`, NO RESULT and FAIL made the job red (exit 12) and PASS left
  it green.
- **How GitHub shows the comment.** The heading, the code spans, the checkpoint and check tables, the
  folded steps table and the two links render as written. GitHub itself turns the commit hash into a
  link. "The runs' files" opens the workflow run's page at its artifacts.
- **The skipped job.** For a pull request from a branch of the same repository the `fork` job shows as
  skipped.

## Found in these runs

As they were in these runs. Nothing here was changed in Tapdance by this record.

1. **The Tapdance Cloud service did not start a stopped machine for a new computer (run 2).** The
   machine existed and was stopped. The service's answer stayed at "booting, 10%" for five minutes and
   then became `NO_CAPACITY`, which was not the cause: the service had sent the cloud provider the new
   guard token list and the start at the same moment, and the provider refused the start. The next
   request (run 3) found the service deleting that machine, and the one after it (run 4) got a new
   machine. Every GitHub-hosted runner is a new computer, so with the service as it was deployed on
   these dates a run that finds the account's machine stopped fails this way. A fix was written on the
   service's side and was not deployed when run 5 ran; run 5 passed because its machine was new. The
   fix was deployed on 2026-12-23, and run 6 started a stopped machine.
2. **`tapdance run` does not try again after a retryable service error.** `NO_CAPACITY` ("Wait 30 s and
   lease again") and `PROVIDER_UNAVAILABLE` ("Wait 5 s and lease again") ended the run at once, so the
   job ended with NO RESULT. Changed after these runs: `tapdance run` now tries such a lease again for
   up to 10 minutes. Tested against a stand-in provider only, not against the service.
3. **The `fault_logs` check failed on a library's own error lines (run 4).** The app's process wrote
   five error-level lines, one stack trace of Firebase Crashlytics failing to fetch its settings: the
   copied template ships a placeholder Firebase configuration. The check counts every error-level line
   of the app's process, and a scenario cannot switch it off or leave lines out. For run 5 Crashlytics
   was taken out of the test copy's build; Tapdance was not changed.
4. **The scenario was wrong in run 4.** On a first start, Android 14 shows the notification permission
   prompt over the app's home screen, and the scenario expected a text of the home screen that is not
   on it. Run 5's scenario waits for the prompt's "Allow" button by its id, taps it, and expects a text
   that is there. The failure screenshot and tree of step 8 in run 4's artifact showed both at once.
5. **The log of a waiting run is long.** Run 2 printed the same "booting, 10%" line 52 times, and
   run 5 printed 17 progress lines.
6. **A warning ran two sentences together.** After run 1's failure the release step printed "The
   Tapdance Cloud machine was not stopped: Not logged in to Tapdance Cloud Run `tapdance login` with an
   API key …", with no full stop between the error and its fix.
7. **NO RESULT names the folder, not the scenario.** The comment of runs 1 to 3 calls the run `01`.
8. **An updated comment keeps its place.** GitHub shows the comment where it was first posted, above
   the commits pushed later, marked "edited".
9. **Each run used a new guard token.** The account's limit is 5 from the last 7 days, as the guide
   says; the runs of 2026-12-15 used at most three of them.

## Added on 2026-12-23: a build broken on purpose, on a machine that was stopped

After the service's fix for finding 1 was deployed (2026-12-23, about 00:20 UTC), a second pull
request was opened in the test repository, from a branch of the first one's branch: one line taken
out of the onboarding screen, so that "Get Started" no longer opens the home screen. The app builds
as before. The account's Cloud machine was stopped when the run started, and the runner was a new
computer, which is the case that failed in run 2.

| # | Commit | Window (UTC) | What `tapdance run` ended with | Job | The comment after it |
| --- | --- | --- | --- | --- | --- |
| 6 | `26952cc` | 12-23 00:24 to 00:35 | FAIL: steps 1 to 7 passed, step 8 failed (the notification prompt of the home screen never came), 4 skipped; the three checks passed; 159.3 s | red, exit 12 | created on the second pull request: FAIL |

- **The broken build was caught.** The comment names step 8, its failure screenshot and its tree, and
  lists the four steps that did not run as not decided. The `crashes` and `fault_logs` checks passed:
  this break writes no error and crashes nothing, and the build was green (7 min 12 s).
- **The stopped machine started.** One line "the Android machine is starting (booting, 5%)", then ten
  more progress lines, and 86 seconds after the first request the machine answered with a warm spare;
  the device was granted two seconds later. In the service's cloud project the write of the guard
  token list ended before the start was sent, and the start ended without an error.
- **A new pull request gets its own comment.** The first pull request's comment was not touched.
- The machine was stopped again half a minute after the release step. The artifact was 155 KB.

## Not run

- A pull request from a fork.
- More than one scenario in a job, an UNSURE verdict, `fail-on: unsure` and `fail-on: never`.
- A self-hosted runner, a local worker, iOS.
- A second start of a stopped machine: run 6 is the only one.
