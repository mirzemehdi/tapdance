# Evidence: a before and after picture and a recording on a pull request, from a comparison with the base commit — 2026-12-24

The claim under test: with release 0.11.0, one job on a GitHub-hosted runner runs a scenario on the
base commit and then on the pull request, compares the two, and the workflow's own token shows the
before and after picture in the pull request and links the screen recording, with no token of a
person and no storage outside the repository. It ran once, on
[a pull request](https://github.com/mirzemehdi/tapdance-proof-demo/pull/4) of the public test
repository of the [earlier records](2026-12-23-hosted-runner-android.md), with `tapdance-cli@0.11.0`
from npm and the three actions at `@v0.11.0`. The verdict was UNSURE, as intended: the pull request
changes one text of the first screen. The comment job then ran a second time on the same run, to see
the comments, the ref and the recording's link being replaced.

**What this run is not.** One repository, one scenario, one device, one recording, one run of the
workflow and one more run of its comment job. The repository is public. The device is the runner's
own Android emulator. Nothing here is a pull request from a fork, a private repository, iOS, or a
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

## Not run

- A second commit on the same pull request (a new run of the workflow, not of one job).
- A run with no picture and no recording after one that had them (the second comment is removed).
- More than one scenario, more than one recording, and more than five recordings.
- A checkpoint with the same UI tree and a different screenshot (the third picture of a row).
- A private repository: how a reader is shown the picture there is not known.
- The recording's link opened in a browser by a signed-in reader.
- A pull request from a fork, a self-hosted runner, a Tapdance Cloud device, iOS.

## Where the output is

- The pull request: <https://github.com/mirzemehdi/tapdance-proof-demo/pull/4>
- The run of the workflow: <https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51615613854>
- The run folders are in the run's artifact `tapdance-proof`, kept by GitHub until 2027-03-24.
