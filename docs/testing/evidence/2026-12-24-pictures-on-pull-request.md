# Evidence: a before and after picture and a recording on a pull request, from a comparison with the base commit — 2026-12-24

The claim under test: with release 0.11.0, one job on a GitHub-hosted runner runs a scenario on the
base commit and then on the pull request, compares the two, and the workflow's own token shows the
before and after picture in the pull request and links the screen recording, with no token of a
person and no storage outside the repository. It ran once, on
[a pull request](https://github.com/mirzemehdi/tapdance-proof-demo/pull/4) of the public test
repository of the [earlier records](2026-12-23-hosted-runner-android.md), with `tapdance-cli@0.11.0`
from npm and the three actions at `@v0.11.0`. The verdict was UNSURE, as intended: the pull request
changes one text of the first screen. The comment job then ran a second time on the same run, to see
the comments, the ref and the recording's link being replaced. Later the same day two more commits
went onto that pull request, with six scenarios and six recordings, and the first commit was run as a
pull request of a private copy of the repository, where the runner is smaller.

**What these runs are not.** One app and one device model, on the runner's own Android emulator.
The six scenarios of the later commits are one scenario and five copies of it. In the private
repository the device started only after three steps were added to the workflow by hand: the
released action does not start one there. Nothing here is a pull request from a fork, iOS, or a
Tapdance Cloud device.

## Environment

| | |
| --- | --- |
| Repository under test | The public copy of an open-source Kotlin Multiplatform app template used for the earlier records, on a new branch: the workflow file of the guide for the runner's own emulator with `baseline-run` and `pictures: true`, the scenario with `start_recording` first and `stop_recording` last, and one changed text of the first onboarding screen |
| Trigger | A pull request from that branch. No secret in the workflow |
| Runner | GitHub-hosted `ubuntu-latest` (image `ubuntu-26.04`, version 20261214.36.1) |
| Client | `tapdance-cli@0.11.0` from npm, installed by the actions |
| Actions | `mirzemehdi/tapdance/actions/android-emulator@v0.11.0`, `actions/verify@v0.11.0` (twice: first with `baseline-run: true`, then without), `actions/comment@v0.11.0` with `pictures: true` |
| Permissions | Job `verify`: `contents: read`. Job `comment`: `pull-requests: write` and `contents: write` |
| Device | Android emulator made by the worker inside the runner: Pixel 8 profile, API 34 |
| App and scenario | The debug APK the job built, once from the base commit and once from the pull request; the onboarding scenario of the earlier records with the two recording steps added: 14 steps, 2 checkpoints |
| Window | 2026-12-24 15:32 to 15:47 UTC; the second run of the comment job at 15:50 UTC |

## The run

| Job | Result | Time |
| --- | --- | --- |
| `verify` | success | 13 min 55 s: checkout of the base commit, build, emulator, the scenario on the base commit, checkout of the pull request, build, the scenario again |
| `comment` | success | 29 s |
| `fork` | skipped | |

The verdict comment, by `github-actions`:

```
## Tapdance proof: UNSURE

### `Onboarding to home`: UNSURE

`Pixel 8 (Android API 34)`, app `com.kotlinfoundation.koko` · 58.7 s · 0 failed · 1 unsure · 18 passed

**Not decided**

- Checkpoint `onboarding`: `The UI tree differs from the baseline: 1 added, 1 removed`
  - `added: text "A new description, changed in this pull request"`
  - `removed: text "Amazing Description Text will be here"`

| Checkpoint | Compared with the baseline | Screenshot |
| --- | --- | --- |
| `onboarding` | UNSURE | `step-05-checkpoint.png` |
| `home` | PASS | `step-12-checkpoint.png` |
```

All 14 steps passed, and the checks `crashes`, `fault_logs` and `accessibility` passed. The job
passed: `fail-on` is `fail` by default, and a difference from the base commit is UNSURE.

The second comment, by `github-actions`:

```
### Tapdance proof: pictures and recordings

commit 12f9ae6e0479 · The files under this text, in this order:

1. `Onboarding to home`: before, after and changed pixels of each compared checkpoint
2. `Onboarding to home`: screen recording

![01-proof-pairs.png](…/blob/bf771bf5e8e5f9191a95ce75c6fec8cef924a712/01-proof-pairs.png?raw=true)

[02-recording.mp4](…/actions/runs/51615613854/artifacts/17781133441): a download, for a reader signed in to GitHub
```

- **The picture is shown in the comment.** Opened in a browser, the comment shows the picture under
  its text. The picture's link, fetched with no sign-in, answers `200` with `image/png`. The picture
  is 480 by 1008 pixels: two rows, `onboarding` first (undecided) and `home` second (passed), each
  with the base commit's screenshot on the left and the pull request's on the right. The changed
  text is readable in the first row.
- **The picture is kept under a ref that is no branch.** `refs/tapdance/proof/pr-4` points at a
  commit with no parent, written by `github-actions[bot]`, message "Tapdance proof pictures of pull
  request 4", holding that one file. The repository's branch list does not have it.
- **The recording is an artifact of its own.** `02-recording.mp4`, 1,394,229 bytes, not zipped,
  uploaded by a step of the comment action. Fetched through GitHub's API with a sign-in, the file
  is an MP4 with H.264 video, 1080 by 2400, 26.5 s long. GitHub keeps it until 2027-03-24.

## The comment job a second time

The comment job was run again on the same run of the workflow, with the same files.

- The two comments were updated, not posted again: the pull request still has two comments by
  `github-actions`, with their first ids.
- `refs/tapdance/proof/pr-4` now points at a new commit with no parent, and the comment's picture
  link names that commit and answers `200` with `image/png`.
- The recording was uploaded again as a new artifact, and the comment's link names the new one. The
  first attempt's artifact is still listed with the run.

## Two more commits on the same pull request

A second commit added five copies of the scenario under other names and listed all six in both calls
of the verify action; a third made each copy start with `clear_app_data`.

| Commit | Run | Verdict | Job `verify` |
| --- | --- | --- | --- |
| second | [51620971154](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51620971154) | FAIL: the first scenario UNSURE as before, the five copies FAIL at `expect_visible text "Amazing Title"` | failure, 16 min |
| third | [51625556480](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51625556480) | UNSURE: the first scenario UNSURE as before, the five copies PASS | success, 16 min |

The copies failed in the second commit because of the test, not the product: each started with the
app data the scenario before it left, so the onboarding was not shown again. A replay does not
restore app data, as the comment says.

Seen in both runs:

- **The same two comments were updated** by each new run of the workflow, and
  `refs/tapdance/proof/pr-4` was moved to a new commit with no parent each time. The picture's new
  link answers `200` with `image/png`.
- **Several scenarios in one job.** The verdict comment has one row and one part per scenario. The
  five copies do not exist on the base commit, so they were not compared and have no picture: the
  pairs picture is of the first scenario only.
- **Six recordings.** The second comment names seven files in order. The first five recordings are
  artifacts of their own with a link each (699,425 to 1,406,580 bytes over the two runs); the sixth is named as
  `` `07-recording.mp4`: in the runs' files ``, and is in the artifact `tapdance-proof`.
- **Recordings of failed runs are handed out too:** in the second commit's run the failed copies
  had recordings, and those among the first five were linked.

## The same pull request in a private repository

A private copy of the test repository, with the base branch and the first commit of the pull request,
and a pull request between them. The runner GitHub gives a private repository is smaller: 2 CPUs,
7,931 MB of memory, 14 GB of free disk at the start of the job (a public repository's: 4 CPUs, about
15 GiB).

| Run | Change to the workflow | What happened |
| --- | --- | --- |
| 1 | none | No device: `Queued for a device (position 1, the memory budget is used up)` for 330 s in each call, then `TIMEOUT`. The verdict comment said NO RESULT; no second comment. The job failed |
| 2 | one step after the emulator action: `tapdance simlock -- --local config set capacity.config.ramBudget.androidBytesPerDevice 2147483648`, then `tapdance worker restart` | The lease was no longer queued. The emulator exited before it booted, with no reason in the job's log. NO RESULT |
| 3 | also `./gradlew --stop` after each build, and the worker's log printed at the end | Memory was free (6,765 MB available before the lease). The worker's log gave the emulator's reason: `Not enough space to create userdata partition. Available: 4763.76 MB …, need 7372.80 MB`. NO RESULT |
| 4 | also a first step that removes tools the job does not use (`/usr/share/dotnet`, `/opt/ghc`, `/usr/local/.ghcup`, `/opt/hostedtoolcache/CodeQL`, `/usr/share/swift`): 14 GB free became 28 GB | UNSURE, as in the public repository: 14 steps passed, `onboarding` undecided with the added and the removed text, `home` passed. Job `verify` success in 22 min 43 s, the scenario 62.1 s |

Why no device in run 1: the worker keeps 4 GiB of the machine's memory for the system and counts
4 GiB for each Android emulator, so it wants 8 GiB before it starts one, and this runner reports a
little less. The emulator itself is given 2 GiB.

Why the disk: the Android emulator gives a device a data partition of 6 GB and does not start with
less than 1.2 times that free. After the build and the system image the runner had 4.8 GB.

Whether the `./gradlew --stop` steps are needed is not known: they were not taken out again.

In run 4, in the private repository:

- **The workflow's own token made the ref there too:** `refs/tapdance/proof/pr-1`, a commit with no
  parent holding the picture.
- **The picture is not public.** Its link answers `404` with no sign-in, and GitHub's API hands the
  file out with a sign-in. In the comment's HTML the picture's address is the same `github.com` link,
  not a copy on another host.
- **The recording** is an artifact of its own, 583,877 bytes, linked in the second comment.
- Not seen: the comment in a browser signed in to GitHub, so whether the picture is drawn for a
  reader of the private repository.

## What was seen for the first time

- **`baseline-run` on GitHub.** The first call ran the scenario on the base commit, gave no verdict
  and uploaded nothing; the second call compared the pull request's run with it. One `actions/checkout`
  between the two calls did not remove the base commit's runs.
- **A difference from the base commit as UNSURE.** The checkpoint whose text the pull request
  changed is undecided with the added and the removed text named; the checkpoint it did not touch
  passed.
- **`proof-pairs.png` from a device's screenshots.** Until now the picture was made only from
  pictures the unit tests draw.
- **The workflow's own token makes the ref.** With `contents: write` it wrote the blob, the tree,
  the commit and a ref outside `refs/heads/`, and moved that ref in the second run of the job.
- **The upload steps run from inside the comment action,** with `archive: false`, and give the link
  the comment uses.
- **A recording made in the action.** `start_recording` and `stop_recording` in the scenario, on the
  runner's own emulator.

## Found in this run

- **The second comment says "before, after and changed pixels" for a picture that has no third
  column here.** The picture of the changed pixels is written only for a checkpoint whose UI tree is
  the same as the baseline's while its screenshot differs. In this run one checkpoint differs in its
  tree and the other passed, so each row has two pictures. The line is the same for every pairs
  picture. Not changed.
- **A second run of the job leaves the first attempt's recording artifact in place.** The comment
  links the new one. Not changed.
- **`actions/android-emulator` gives no device on the runner of a private repository.** The memory
  the worker counts for an emulator does not fit, and after that the disk is too small for the
  emulator's data partition. Three steps in the workflow got it to run (above). Not changed in the
  action.
- **When the emulator exits before it boots, the job's log does not say why.** The line ends after
  "before it booted:"; the emulator's own words are only in the worker's log.

## Not run

- A run with no picture and no recording after one that had them (the second comment is removed).
- Several scenarios that are compared with the base commit, so several pairs pictures.
- A checkpoint with the same UI tree and a different screenshot (the third picture of a row).
- The comment of the private repository, and a recording's link, opened in a browser by a signed-in
  reader.
- A pull request from a fork, a self-hosted runner, a Tapdance Cloud device, iOS.

## Where the output is

- The pull request: <https://github.com/mirzemehdi/tapdance-proof-demo/pull/4>
- The run of the workflow: <https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51615613854>
- The run folders are in each run's artifact `tapdance-proof`, kept by GitHub until 2027-03-24.
- The private copy and its runs are not public.
