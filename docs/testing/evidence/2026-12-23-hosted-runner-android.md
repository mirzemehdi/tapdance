# Evidence: an Android emulator inside a GitHub-hosted runner as the device of a scenario run — 2026-12-23

The claim under test: a GitHub-hosted Linux runner, with nothing but what GitHub puts on it, can be
the Tapdance host and the device of one job. The job switches KVM on, adds an emulator and a system
image to the runner's Android SDK, starts a Tapdance worker (`provider: local`, the default), builds
an app and replays a scenario on the runner's own emulator: no Tapdance Cloud account, no secret, no
other machine. It ran three times in the public test repository of the
[pull request proof record](2026-12-22-pull-request-proof-action.md), with `tapdance-cli@0.9.0` from
npm: the first run stopped at the first lease, the second and third passed the scenario. In the third,
the scenario was run by the released action `mirzemehdi/tapdance/actions/verify@v0.9.0` with no
provider named. The composite action `actions/android-emulator` was written from those steps, and a
fourth run used it on [a pull request](https://github.com/mirzemehdi/tapdance-proof-demo/pull/3) of the test repository: PASS, and the comment posted.

**What this run is not.** In the first three runs the steps were written out in the test repository's
workflow, on a push to a branch, with no pull request and no comment. The action file ran once, in
the fourth run, named by its commit: it is in no release. One repository, one scenario, one device
type (Pixel 8, API 34), the runner of a public repository, four runs on one day, every scenario run
that reached a device a pass. A build broken on purpose, several scenarios, the smaller runner of a
private repository, another API level and iOS were not run.

This is also the first time an agent's side (`tapdance run`) and the device ran on the same Linux
machine with a local worker (Q-03, procedure 3, as far as a scenario run goes: no MCP client).

## Environment

| | |
| --- | --- |
| Repository under test | The public copy of an open-source Kotlin Multiplatform app template used for the pull request proof record, on a new branch with one more workflow file |
| Trigger | Runs 1 to 3: a push to that branch, no pull request, no comment job. Run 4: a pull request from that branch. No secret in the workflow in any of them |
| Runner | GitHub-hosted `ubuntu-latest` (image `ubuntu-26.04`): 4 CPUs, 15 GiB of memory, about 85 GB of free disk, no display. `ANDROID_HOME` set, with command-line tools and platform-tools; no emulator package and no system image |
| Client | `tapdance-cli@0.9.0` from npm, installed with `npm install --global` |
| Worker | The bundled Simlock worker as a plain process (`tapdance worker install`, no `--service`), on the runner's loopback address |
| Device | Android emulator made by the worker: Pixel 8 profile, API 34, `google_apis`, x86_64, headless, `swiftshader_indirect` |
| App and scenario | The debug APK the job built; the twelve-step onboarding scenario of the earlier record, unchanged |
| Window | 2026-12-23 12:09 to 13:29 UTC (runs 1 to 3), 15:49 to 16:01 UTC (run 4) |

## The steps

In this order, each a step of the job:

1. Java 17 and Node.js 22 (the runner's own).
2. KVM for the runner's user, with the rule GitHub documents for its Linux runners:
   a udev rule that sets `/dev/kvm` to mode 0666, then `udevadm control --reload-rules` and
   `udevadm trigger --name-match=kvm`, all with `sudo`.
3. `sudo apt-get install libpulse0 libxkbfile1 libxi6 libsm6 libice6 libnss3`.
4. `npm install --global tapdance-cli@0.9.0`.
5. `sdkmanager --install emulator`, then `tapdance devices install android 34`.
6. `tapdance worker check --android-only`, then `tapdance worker install`.
7. The app build (`./gradlew :androidApp:assembleDebug`) and a copy of the APK next to the scenario.
8. The scenario: `tapdance run <file> --keep-lease --out <folder>` (run 2), or the `verify` action
   (run 3).

## The runs

| Run | What differed | Outcome |
| --- | --- | --- |
| 1 | `tapdance devices install android 34` before the emulator package | Stopped at the first lease: "No installed system image fits Pixel 8". The image's installer had answered `NO_DRIVER` "No driver registered for platform: android" |
| 2 | The emulator package first. A lease and a release before the build, then `tapdance run` | **PASS**, 0 failed, 0 unsure, 15 passed, 28.0 s. Job: 10 min 13 s |
| 3 | No lease before the build. The scenario run by `actions/verify@v0.9.0` | **PASS**, 0 failed, 0 unsure, 15 passed, 226.4 s with the device's first boot in it. Verdict `pass`, device released, artifact uploaded (12 files). Job: 11 min 42 s |

Times, from the job logs:

| | Run 2 | Run 3 |
| --- | --- | --- |
| Emulator libraries (`apt-get`) | 15 s | 9 s |
| Install of the CLI | 5 s | 5 s |
| Emulator package and system image | 47 s (12 s and 35 s) | 55 s |
| Worker check and start | 6 s | 8 s |
| First lease of a device (made and booted from nothing) | 150 s, on a quiet runner | about 165 s to "Granted", right after the app build |
| App build | 5 min 19 s | 6 min 4 s |
| Scenario | 28.0 s, on a device that was booted before | 226.4 s, with the first boot in it |

## Run 4: the action file, on a pull request

The test repository's own proof workflow (the guide's, as in the earlier record) was changed on the
branch: the `verify` step lost its `env:` and got
`mirzemehdi/tapdance/actions/android-emulator@<commit>` before it, after the app build. The trial
workflow was removed, and the branch became [pull request 3](https://github.com/mirzemehdi/tapdance-proof-demo/pull/3).

| | |
| --- | --- |
| Action | `actions/android-emulator` at the commit that added it; `actions/verify@v0.9.0` and `actions/comment@v0.9.0` |
| The action's steps | 68 s: Node.js 1 s, the CLI 5 s, KVM under 1 s, the libraries 8 s, the emulator package and the system image 47 s, the worker check and start 7 s |
| First lease | 160 s to "Granted", inside the first scenario's run |
| Scenario | **PASS**, 0 failed, 0 unsure, 15 passed, 207.2 s |
| After it | Verdict `pass`, the device released, the artifact uploaded |
| Comment | One comment by the workflow's token: "Tapdance proof: PASS", the commit, both checkpoints and the checks |
| Workflow run | 11 min 23 s, the `verify` and `comment` jobs green, the `fork` job skipped |

## What was seen for the first time

- **KVM on a GitHub-hosted runner.** Before the rule `/dev/kvm` was `crw-rw----` and the runner's
  user is not in its group; after it, `tapdance worker check` reported "/dev/kvm: present and
  writable by this user" and "Android Emulator acceleration: KVM (version 12) is installed and
  usable".
- **A worker with no service on Linux, across the steps of a job.** `tapdance worker install`
  started the daemon as a plain process. It was still running, with its warm device, after a
  five-minute app build that used all four CPUs, and it answered the steps after it.
- **`provider: local` on Linux, with the CLI and the device on one machine.** No config file, no
  `tapdance init`, no login: the CLI found the worker and leased from it.
- **The released `verify` action with no provider named.** It installed the CLI a second time
  (`npm` reported "changed 6 packages") while the worker, started from the first install, was
  running; the worker went on answering. It set the session, ran the scenario, wrote the verdict,
  released the device and uploaded the runs' folder.
- **The worker's own settings fit the runner.** With no display it chose a headless emulator and
  `swiftshader_indirect`, and it counted one Android device for 4 CPUs and 15 GiB.
- **The runner's SDK folder can be written by the runner's user.** `sdkmanager` and the image's
  installer added to it without a change of owner.

## Found in these runs

1. **`tapdance devices install android <level>` fails with `NO_DRIVER` when the emulator package is
   missing.** The message, "No driver registered for platform: android", names neither the package
   nor a fix; `tapdance worker check` on the same machine does name it ("emulator package: missing,
   fix: sdkmanager --install emulator"). The action installs the package first. Changed after these
   runs: the command now stops with `PROVIDER_UNAVAILABLE` and that fix; tested with the built CLI
   against an empty SDK folder, not run on a runner.
2. **A second `npm install --global` of the same version rewrites files of a running worker.** Seen
   to do no harm once. Not changed.
3. **The device was handed out busy.** After the first boot the lease said the guest was still at 96 %
   CPU and that commands may be slower; the scenario's first steps took 4.5 s and 14.4 s instead of
   0.7 s and 5.7 s, and it passed. Its longest wait for an element is 30 s.
4. **The first boot is close to three minutes on this runner**, 150 s and about 165 s. A lease waits
   up to 330 s by default. A slower runner was not tried.

## Not run

- The action from a release tag: it ran named by its commit, once.
- A pull request from a fork with this device.
- A failing scenario, several scenarios in one job, a recording.
- The runner of a private repository (2 CPUs, 8 GB), a larger runner, an ARM runner, a `container:`
  job.
- An API level other than 34, an image other than `google_apis`, a device model other than Pixel 8.
- An MCP client on the runner. iOS.

## Where the output is

The job logs and the artifact of run 3 (the run's folder with `proof.html`, `report.json` and the
screenshots) are on the test repository's workflow runs
[51330433662](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51330433662) and
[51341697412](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51341697412); the first
run is [51328630009](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51328630009), and
run 4 is [51373515489](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51373515489),
with its comment on the pull request.
GitHub keeps logs and artifacts for a limited time. Nothing from them is committed here.
