# Evidence: the wait for a device between the two verify calls, on the runner's own emulator — 2026-12-28

Real, on GitHub: six workflow runs in the public test repository of the earlier records, started
by hand, each one job on a GitHub-hosted runner with an Android emulator of its own. The job calls
`actions/verify` twice, as a proof job that compares with the base commit does: first with
`baseline-run: true`, then without it. One run used the actions before the change (v0.15.0): its
second call waited 323 seconds for a device, behind a copy of the image that the worker had
started to boot two seconds after the first call released the device. Three runs in a row used the
actions with the change: the first call kept the device and removed the app, the second call's run
used that device and asked the worker for none, and the second call took 52, 53 and 44 seconds in
all. Two more runs used the actions with the change after the fixes of its review, which keep the
device on a GitHub-hosted runner only: the same was seen, and the second call took 56 and 51
seconds in all.

**What this is not.** The workflow was started by hand, not by a `pull_request` event, and it
posted no comment. Both calls ran the same commit of the app: it shows the device between the two
calls, not a comparison of two builds. The reason for the wait was seen once, in one run with the
actions before the change. Of what the change does, only one path ran: one scenario, one app, the
removal of the app succeeding. Three runs used the actions with the change before the fixes of
its review, which kept the device of any worker on the runner's own machine, and two used them
after those fixes, which keep it on a GitHub-hosted runner only. Every runner here was
GitHub-hosted, so the two runs show that the device is still kept there, and not that another
runner releases it. The other paths are unit-tested only ([not seen](#not-seen)).

## Environment

| Item | Value |
| --- | --- |
| Repository under test | The public test repository of the earlier records ([release-0.15.0](2026-12-28-release-0.15.0.md)). |
| Workflow | `.github/workflows/base-then-pr-check.yml` on its main branch, started by hand (`workflow_dispatch`). One job: it checks out this repository at the tag or commit given as an input and uses the actions of that copy (`actions/android-emulator`, then `actions/verify` with `baseline-run: true`, then `actions/verify`), and it checks out and builds the app of the test repository's branch `command-run` before each call. A step between the two calls starts a loop that writes the worker's status every 15 seconds, and a last step prints what each call's `report.json` says about its lease, the worker's events and those status lines. |
| Runner | GitHub-hosted `ubuntu-latest`, one per run. |
| Device | One Android emulator made by `actions/android-emulator` on the runner: Pixel 8 profile, API 34. The worker's limit for Android devices was 1. |
| Tapdance client | `tapdance-cli` 0.15.0 from npm, installed by the actions, in all six runs. Only the actions differ between the runs. |
| Scenario | `Onboarding to home` of the test repository, which installs the debug APK as its first step. |

## What ran

### The actions before the change (v0.15.0)

Run: https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52301646736 , green.

1. ✅ The first call's run waited 155 s for its device, the emulator's first boot, and passed
   (`PASS Onboarding to home · 0 failed, 0 unsure, 17 passed · 208.2 s`). The call then released
   the device.
2. ✅ The second call's run waited 323 s for its device and passed
   (`PASS Onboarding to home · 0 failed, 0 unsure, 19 passed · 358.9 s`). A lease gives up at
   330 s, so it passed with 7 s left. The run was not on the first call's lease, and the second
   call took 382 s in all, with the installation of the client and the run. While it waited the
   run printed `Queued for a device (position 1, the device limit is reached)`, twenty times,
   from 5 s to 295 s.
3. ✅ The worker's events, as the last step printed them (times UTC):

   ```text
   13:20:49.257Z lease.released reason=explicit
   13:20:51.872Z device.deleted
   13:20:51.874Z seed.settle-started trigger=background leases=1 model=Pixel 8 osVersion=34
   13:21:32.456Z lease.requested (+18 s after the second call began)
   13:21:32.461Z lease.queued queuePosition=1 (+18 s after the second call began)
   13:26:31.475Z seed.settle-ended outcome=cap durationMs=339600 (+317 s after the second call began)
   13:26:40.247Z device.provisioned (+326 s after the second call began)
   13:26:45.509Z device.ready (+332 s after the second call began)
   13:26:45.511Z lease.granted source=provisioned (+332 s after the second call began)
   ```

   So the worker began to boot a copy of the image, to save it, two milliseconds after it
   deleted the released device; the second call's request arrived 41 seconds later and was
   queued; the copy ended at its time limit (`outcome=cap`) after 340 s; and the request was
   granted 14 seconds after that, 313 s after it was made.
4. ✅ The worker's status while the request waited, the same line nineteen times, from 13:21:33
   to 13:26:18:

   ```text
   android: running 0 reserved 1 limit 1 | devices: deleted | leases: 0 | waiting (stage/reason/position): queued/device-limit/1
   ```

   No device was running and none was leased: the one place was reserved, and the request waited
   for the device limit. After the grant the line was
   `android: running 1 reserved 0 limit 1 | devices: deleted,leased | leases: 1 | waiting (stage/reason/position): none`.

### The actions with the change, three runs in a row

Runs, each green:
https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52301677359 ,
https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52301709357 ,
https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52301742511 .

| | First call's run waited | Second call's run waited | Second call in all | Second run on the first call's lease |
| --- | --- | --- | --- | --- |
| 52301677359 | 151 s | 0 s | 52 s | yes |
| 52301709357 | 150 s | 0 s | 53 s | yes |
| 52301742511 | 166 s | 0 s | 44 s | yes |

1. ✅ In each run the first call's run passed (17 passed; 200.8 s, 202.2 s and 207.7 s), and the
   first call's last step then printed `Uninstalled com.kotlinfoundation.koko`, the app its run
   had installed, and released nothing.
2. ✅ In each run the last step printed, for the second call,
   `its run leased no device, it used the one the session held: 0 s (status pass)`,
   `The second call's run was on the first call's lease: yes` and
   `The second call asked the worker for no device.` The second call's run installed the build
   again and passed (19 passed; 33.5 s, 36.7 s and 31.6 s).
3. ✅ The worker's status during the second call, in each run:
   `android: running 1 reserved 0 limit 1 | devices: leased | leases: 1 | waiting (stage/reason/position): none`.
4. ✅ No `seed.settle` event came before the end of the second call in any of the three. Two runs
   printed `The worker booted no copy of an image to save it (no seed.settle event).` In run
   52301677359 a `seed.settle-started trigger=background` came 1.4 s after the release at the end
   of the second call, which no call waited behind.
5. ✅ The second call released the device at its end (`Released Pixel 8`), 50, 52 and 43 seconds
   after it began.

### The actions with the change, after the fixes of its review, two runs

Runs, each green:
https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52313850024 ,
https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52313889673 .

| | First call's run waited | Second call's run waited | Second call in all | Second run on the first call's lease |
| --- | --- | --- | --- | --- |
| 52313850024 | 162 s | 0 s | 56 s | yes |
| 52313889673 | 181 s | 0 s | 51 s | yes |

1. ✅ The step that ran was the one after the fixes: each log prints its script, which keeps the
   device only where `RUNNER_ENVIRONMENT` is `github-hosted` and reads its patterns as ASCII
   (`LC_ALL=C`).
2. ✅ In each run the first call's run passed (17 passed; 210.0 s and 226.3 s), and the first
   call's last step then printed `Uninstalled com.kotlinfoundation.koko` and released nothing. So
   on a GitHub-hosted runner the device is kept, the report of a real run is read as before, and
   an app the run installed as its first step is removed.
3. ✅ In each run the last step printed, for the second call,
   `its run leased no device, it used the one the session held: 0 s (status pass)`,
   `The second call's run was on the first call's lease: yes` and
   `The second call asked the worker for no device.` The second call's run installed the build
   again and passed (19 passed; 37.7 s and 33.7 s).
4. ✅ The worker's status during the second call, in each run:
   `android: running 1 reserved 0 limit 1 | devices: leased | leases: 1 | waiting (stage/reason/position): none`.
5. ✅ No `seed.settle` event came before the end of the second call. Run 52313850024 printed
   `The worker booted no copy of an image to save it (no seed.settle event).` In run 52313889673
   a `seed.settle-started trigger=background` came with the deletion of the device, after the
   release at the end of the second call.
6. ✅ The second call released the device at its end (`Released Pixel 8`), 55 and 50 seconds after
   it began.

### The same wait on a pull request, release 0.15.0

The four attempts of the proof run of the [record of release 0.15.0](2026-12-28-release-0.15.0.md)
([run 52197276142](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52197276142)),
started by a pull request's push with the actions at `@v0.15.0`, are where the wait was first
seen. In each, the second call asked for a device 12 to 41 seconds after the first call released
it and was queued for the device limit. Two attempts got the device after 320 and 323 seconds. In
two the lease gave up: `No device was granted within 330 s; the request was withdrawn`. Those
attempts printed no worker events, so they show the wait and not its reason.

## Not seen

- A run where the removal of an app fails, and a first call whose runs installed more than one
  app. Unit-tested only.
- A job matrix (`leg`). Unit-tested only.
- Of what the fixes of the change's review change, unit-tested only: on a runner GitHub does not
  host, or one that does not say what it is, the first call releases the device as before; an app
  a run started before it installed one is not removed; a report whose place or app holds a
  space, a line break or the other's value is not misread; an app's id over 255 characters is not
  removed, nor one with an accented letter under a shell that counts it among a to z.
- A pull request's build that takes longer than the idle release of 30 minutes, after which the
  second call leases a device again.
- A Tapdance Cloud device and a device of another machine: the change leaves that path as it was,
  and it is unit-tested only.
- A `pull_request` event with the actions with the change, a comment posted from such a run, and
  two different builds in the two calls.
- iOS.
- The copy of the image the worker boots, with the actions before the change, more than once: one
  run printed the worker's events.

## Result

With the actions before the change, the second call waited 323 seconds for a device while no
device was running: the worker had given the released device's one place to a copy of the image
that it boots to save it, and that copy ended only at its time limit. With the actions with the
change, three runs in a row, the first call kept the device and removed the app, the second call
used the kept device and asked the worker for none, and it took 44 to 53 seconds in all where it
had taken 382. After the fixes of the change's review, on GitHub-hosted runners, two more runs
showed the same, in 56 and 51 seconds. The wait itself is the worker's behaviour and is not
changed: a call that releases its device and asks for one again within those minutes still waits.
