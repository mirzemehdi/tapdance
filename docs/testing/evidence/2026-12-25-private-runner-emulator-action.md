# Evidence: the emulator action on a private repository's runner, without the steps added by hand — 2026-12-25

The claim under test: on the smaller runner GitHub gives a private repository, `actions/android-emulator`
gives a device by itself after the change that follows 0.11.0: it sets the worker's memory count for
an emulator and frees disk for the emulator's data. In the
[record of the day before](2026-12-24-pictures-on-pull-request.md) the released action gave no device
there, and three kinds of step added to the workflow by hand got it to run. Here the action is used
at the commit of that change and the hand-added steps are taken out. It ran twice, on the pull
request of the private copy of the test repository: once with none of the steps, once with the stop
of the build's daemons put back.

**What these runs are not.** Two runs, one app, one device model, on the runner's own Android
emulator. The client is `tapdance-cli@0.11.0` from npm, so the third part of the change, the
emulator's own reason in a failed lease, is not in these runs: it is in the client, not in the action.
The first run's end is read from what the runner said, not from a memory figure. Nothing here is a
public repository's runner with the new action, a self-hosted runner, `free-disk: false`, a pull
request from a fork, or iOS.

## Environment

| | |
| --- | --- |
| Repository under test | The private copy of the test repository of the earlier records: the pull request whose commit changes one text of the first screen |
| Trigger | A new commit on that pull request's branch, changing only the workflow file. No secret in the workflow |
| Runner | GitHub-hosted `ubuntu-latest` of a private repository (image `ubuntu-26.04`, version 20261214.36.1): 2 CPUs, 7,931 MB of memory |
| Client | `tapdance-cli@0.11.0` from npm, installed by the actions |
| Actions | `mirzemehdi/tapdance/actions/android-emulator` at commit `11ef885` (not released); `actions/verify@v0.11.0` twice (first with `baseline-run: true`), `actions/comment@v0.11.0` with `pictures: true` |
| Device | Android emulator made by the worker inside the runner: Pixel 8 profile, API 34 |
| App and scenario | The debug APK the job built, once from the base commit and once from the pull request; the onboarding scenario of the earlier record |
| Window | 2026-12-25 14:34 to 15:01 UTC (first run), 15:22 to 15:43 UTC (second run) |

In this workflow the app is built before the emulator action runs, so the action's disk check sees
the disk after one build.

## The two runs

| Run | The workflow | What the action did | What happened |
| --- | --- | --- | --- |
| 1 | The emulator action at `11ef885`; no step that frees disk, no `./gradlew --stop`, no memory count set by hand and no worker restart | `Removed .NET, Haskell, Swift and CodeQL from this runner (free-disk: false keeps them): free disk 9 GB, now 24 GB.` (13 s). `Updated capacity.config.ramBudget.androidBytesPerDevice`, then the worker was started | The first lease was granted, not queued, 4 min 36 s after it was asked for (the device is made then). Base commit: `PASS … 0 failed, 0 unsure, 15 passed · 387.2 s`. After the pull request's build, its run got the device in 2 s, passed two steps, and the job ended: `Process completed with exit code 143` and `The runner has received a shutdown signal`. The job failed after 27 min 9 s |
| 2 | The same, with one step after each build: `./gradlew --stop`, then `pkill -f KotlinCompileDaemon` | The same two lines: free disk 9 GB, now 24 GB (25 s); the memory count set before the worker started | First lease granted after 3 min 16 s. Base commit: `PASS … 15 passed · 298.2 s`. Pull request: `UNSURE … 0 failed, 1 unsure, 18 passed · 57.0 s`, the result of the earlier record. Job `verify` success in 20 min 5 s |

In run 1 the runner, as it stopped, listed the processes it ended: a `java` (a daemon of the first
build, still there), three `node`, `qemu-system-x86_64-headless` and `emulator`. Read as: the builds'
daemons kept their memory beside the emulator and the machine went down. No memory figure was
printed in that run, since the step that prints it did not run.

In run 2, at the end of the job: 6,908 MB of memory available, and 17 GB of disk free of 72 GB. The
action had freed 15 GB, so without it about 2 GB would have been left, under the 7.4 GB the emulator
wants when it starts.

After run 2 the workflow's own token wrote both comments on the pull request as before: the verdict
UNSURE, and the second comment with the before and after picture and the recording's link
(artifact `02-recording.mp4`, 677,316 bytes).

## What was seen for the first time

- **The action frees the disk itself.** With 9 GB free it removed the tools and 24 GB were free, in
  13 and 25 seconds.
- **The memory count set before the worker starts is enough.** The day before it was set after the
  worker had started, with a restart. Here the action sets it first, and the lease was granted with
  no wait in the queue, in both runs.
- **A device, a base-commit run and a pull request run on that runner with no step added for the
  device.**

## Found in these runs

- **The build's daemons have to be stopped after each build on this runner.** Without the stop the
  runner went down during the second scenario run; with it the job passed. One run each. This is a
  step of the workflow, beside its build, not of the action: the build is the workflow's own. The
  guide says so.
- The base-commit run was slow in both runs (387 s and 298 s, against 57 s for the same scenario on
  the device once it was warm): it holds the making and the first boot of the device.

## Not run

- The new action on a public repository's runner (16 GB, more free disk), where neither part should
  do anything.
- `free-disk: false`, and a self-hosted runner, where nothing is removed: unit tests with fake
  commands only.
- A job that builds after the emulator action and not before it.
- A lease that fails for a full disk with the new client, to see the emulator's reason in the job's
  log: unit-tested with the text of the earlier record.
- The stop of the daemons taken out a second time, to see the first run's end again.

## Where the output is

- The private copy and its runs are not public. Runs 51800429275 and 51806468536 of its workflow.
- The earlier runs there: [2026-12-24-pictures-on-pull-request](2026-12-24-pictures-on-pull-request.md).
