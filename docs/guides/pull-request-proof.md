# Proof on a pull request

A GitHub Actions workflow that replays your saved [scenarios](../scenarios.md) on every pull request
and posts the verdict as one comment: PASS, FAIL or UNSURE (NO RESULT when a run left no report), the
failed and undecided criteria, the checkpoints and the checks. A later push updates the same comment.

> Run on GitHub: in one test repository, on a GitHub-hosted runner with a Tapdance Cloud Android
> emulator and one scenario; one comment went NO RESULT, FAIL and PASS over five runs, and a second
> pull request with the app broken on purpose got FAIL
> ([evidence](../testing/evidence/2026-12-22-pull-request-proof-action.md)). The files are also checked
> as text by unit tests (permissions, pinned actions, the commands and flags they call). The actions
> are in release 0.9.0 and later; the tag in the example, `v0.10.0`, is the current release.
> An emulator inside the runner, with no account: `actions/android-emulator` ran once on a pull
> request of the same test repository, named by its commit, and the scenario passed on the runner's
> own emulator and the comment was posted; its steps ran three times before that, written out in a
> workflow ([evidence](../testing/evidence/2026-12-23-hosted-runner-android.md)). The action is in
> release 0.10.0 and later.
> Not run: a pull request from a fork, several scenarios in one job, a self-hosted runner, iOS.
> Not built: pictures or video in the comment, a comparison with the base branch, a run asked for by a
> comment.

## What you get

- **One comment per pull request**, kept current. It starts with the worst verdict of the runs and
  names the commit. A run that left no report is in it as NO RESULT, and so is a first job that
  failed before any scenario ran.
- **The runs' folders as an artifact** of the workflow run: `proof.html`, the screenshots, a recording
  if the scenario makes one, `report.json`. The comment links to the run.
- **A failed check** on the pull request when a scenario fails (`fail-on`, below).

## What you need

- Scenario files in the repository that pass on your machine ([scenarios](../scenarios.md)), with a
  `device:` block and an `app:` block whose `path` is the app the workflow builds.
- A device for the job, one of:
  - **Tapdance Cloud** (Android): the repository secret `TAPDANCE_API_KEY`
    ([Tapdance Cloud](../cloud.md)). The job runs on a GitHub-hosted runner.
  - **An emulator inside the runner** (Android): nothing to set up, no account and no secret. See
    [a device inside the runner](#a-device-inside-the-runner).
  - **Your own devices**: a self-hosted runner where `tapdance doctor` passes. See
    [self-hosted runners](#self-hosted-runners).

## Steps

1. Copy [the workflow](#the-workflow) to `.github/workflows/tapdance-proof.yml`.
2. Put the step that builds your app where the comment says so, and name your scenario files under
   `scenarios:`, one per line.
3. With Tapdance Cloud: add the secret `TAPDANCE_API_KEY` (Settings, Secrets and variables, Actions).
   With your own runner: change `runs-on` of the `verify` job and remove the step's `env:`.
   With an emulator inside the runner: change the `verify` job as in
   [a device inside the runner](#a-device-inside-the-runner).
4. Open a pull request from a branch of the repository.

## The workflow

```yaml
name: Tapdance proof

on:
  pull_request:

# No job gets a permission it does not name.
permissions: {}

concurrency:
  group: tapdance-proof-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  # Runs the pull request's code: builds the app and replays the scenarios on a device.
  # It can read the repository and nothing else. Pull requests that get no secrets are skipped:
  # a fork's and Dependabot's.
  verify:
    if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'
    runs-on: ubuntu-latest
    timeout-minutes: 45
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # Build the app your scenarios install (their `app.path`) here. For example:
      # - run: ./gradlew assembleDebug

      - uses: mirzemehdi/tapdance/actions/verify@v0.10.0
        with:
          scenarios: |
            scenarios/signin.scenario.yaml
        env:
          TAPDANCE_PROVIDER: cloud
          TAPDANCE_API_KEY: ${{ secrets.TAPDANCE_API_KEY }}

  # Runs none of the pull request's code: reads the runs' reports as data and posts one comment.
  comment:
    needs: verify
    if: ${{ !cancelled() && needs.verify.result != 'skipped' }}
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      pull-requests: write
    steps:
      - uses: mirzemehdi/tapdance/actions/comment@v0.10.0

  # Says why nothing ran for a pull request from a fork.
  fork:
    if: github.event.pull_request.head.repo.full_name != github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: |
          echo "Tapdance proof did not run: this pull request comes from a fork, and a fork's code is not run by this workflow." >> "$GITHUB_STEP_SUMMARY"
```

The file is also at
[examples/workflows/pull-request-proof.yml](../../examples/workflows/pull-request-proof.yml). To pin
the two Tapdance actions to a commit instead of a tag, write the release's 40-character commit after
the `@`.

### The verify action

`mirzemehdi/tapdance/actions/verify` installs `tapdance-cli` in the version of its own release, runs
each scenario with `tapdance run --keep-lease --out`, so all of them use one device, and then, also
when a step before failed, releases the device and uploads the runs' folders.

| Input | Default | What |
| --- | --- | --- |
| `scenarios` | (required) | Scenario files, one per line, relative to the repository. |
| `fail-on` | `fail` | When the step fails: `fail` (a run failed), `unsure` (a run failed or could not be decided) or `never`. |
| `stop-machine` | `true` | With `TAPDANCE_PROVIDER=cloud`: stop the Tapdance Cloud machine when the device is released. `false` leaves it running for the next job. |
| `artifact-name` | `tapdance-proof` | The artifact with the runs' folders. |
| `version` | this release | The `tapdance-cli` version to install. |

Outputs: `verdict` (`fail`, `unsure` or `pass`; empty when a report cannot be read) and
`artifact-url`. A scenario that leaves no report (no device, an invalid file) is a run with no
result: the verdict is then `unsure` at best, and the step fails with `fail-on: fail` too. Only
`fail-on: never` lets it pass. Its folder in the artifact holds a file `no-report.txt`. At most 99
scenarios.

### The comment action

`mirzemehdi/tapdance/actions/comment` downloads that artifact, writes the comment with
[`tapdance proof comment`](../cli-reference.md#proof-comment), adds it to the job's summary, and
creates the comment or updates the one it wrote before. Inputs: `artifact-name`, `pull-request`,
`commit`, `github-token` and `version`; the defaults fit the workflow above.

## Why two jobs

The first job runs code from the pull request: the build, and the app on the device. So it gets no
token that can write to GitHub: `contents: read` only, and the checkout keeps no credentials.

The second job can write a comment, so it runs none of that code. It has no checkout. It downloads
the artifact and reads only the folders the verify action numbered (`01`, `02`, ...). Each
`report.json` is read as data: a file that is not a report is refused, a folder without one is shown
as no result, and every text from a report
goes into the comment as code, so it cannot add a link, a mention, a picture or markup. Nothing else
the first job says is used: the verdict in the comment is read from the reports again.

The workflow has no trigger but `pull_request`. It does not use `pull_request_target`,
`issue_comment` or `workflow_run`. Actions that are not Tapdance's are pinned to a full commit.

What this protects against is code that does not control the workflow file: a dependency, a build
script or the app under test gets no token that can write, and no text in a report can change what
the comment does.

What it does not protect:

- **The verdict.** It comes from the job that runs the pull request's code, so that code can make it
  say PASS.
- **Anything from someone who can push a branch.** A pull request runs its own copy of the workflow
  file. Its author can change the jobs and their permissions, read `TAPDANCE_API_KEY`, or post a
  comment that looks like this one. GitHub's own answers to that are a ruleset or a required review
  for changes under `.github/workflows/`, and keeping the key as a secret of an
  [environment](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
  with required reviewers.

## Pull requests from forks

A fork's pull request is skipped: the `verify` and `comment` jobs do not run, and the `fork` job says
so in the run's summary. Dependabot's pull requests are skipped the same way, without the note.

The `if:` that skips them is there to save a run that could not work, not to keep anyone out: a
fork's pull request runs the fork's copy of this file, and its author can take the `if:` out. What
keeps a fork away from your secrets is GitHub: by default a fork's pull request gets no secrets and a
token that can only read. (A private repository can change that in its settings; do not.) So a fork
cannot use your Tapdance Cloud key. On a self-hosted runner there is no such wall: see below.

To get a proof for a fork's change, a maintainer reads the change and pushes its branch to the
repository. The pull request from that branch runs like any other.

## A device inside the runner

For Android, the GitHub-hosted Linux runner of the `verify` job can hold the device itself: no
Tapdance Cloud account, no machine of yours, and no secret in the job that runs the pull request's
code. Put `actions/android-emulator` before `actions/verify` and remove that step's `env:`:

```yaml
      - uses: mirzemehdi/tapdance/actions/android-emulator@v0.10.0

      - uses: mirzemehdi/tapdance/actions/verify@v0.10.0
        with:
          scenarios: |
            scenarios/signin.scenario.yaml
```

`mirzemehdi/tapdance/actions/android-emulator` installs `tapdance-cli`, switches KVM on for the
runner's user (GitHub's own udev rule, with `sudo`), installs the libraries the emulator needs with
`apt-get`, adds the emulator and one system image to the runner's Android SDK, and starts a Tapdance
worker as a plain process of the job. The first scenario's lease then makes and boots the device.
Nothing is kept between jobs: the image is downloaded every time.

| Input | Default | What |
| --- | --- | --- |
| `api-level` | `34` | The Android API level of the system image (a `google_apis` image). Only 34 has run. |
| `version` | this release | The `tapdance-cli` version to install. |

Seen in the test repository, on the runner GitHub gives a public repository (4 CPUs, 16 GB): the
action's steps took 70 to 80 seconds, the first boot of the device 130 to 165 seconds, and the whole
workflow run, with an app build of five to six minutes, 10 to 12 minutes. The scenario itself took 28 seconds on
a device that was already booted.

Not run: the smaller runner of a private repository (2 CPUs, 8 GB), another API level, another device
model than Pixel 8, several scenarios, a `container:` job, an ARM runner. iOS on a GitHub-hosted macOS
runner is not built.

## Self-hosted runners

With your own devices the `verify` job runs on a runner where Tapdance is set up. The `comment` job
stays on a GitHub-hosted runner.

GitHub's own warning applies: a self-hosted runner of a public repository can be made to run code from
anyone's pull request. The `if:` in this workflow does not stop that, because a fork's pull request
runs the fork's copy of the file. Set "Require approval for all external contributors" (Settings,
Actions, General), read a pull request's changes under `.github/workflows/` before you approve its
run, and use a runner that takes one job and is then thrown away.

## Limits

- **`TAPDANCE_API_KEY` is in the job that runs the pull request's code.** Everyone who can push a
  branch to the repository can use it. A fork does not get it, by GitHub's default.
- **Tapdance Cloud on a runner that starts empty: five guard tokens while the machine runs.** Each
  job makes a new guard token, and an account holds 5 from the last 7 days; the next lease is refused
  ([Tapdance Cloud](../cloud.md#set-it-up)). A stopped machine lets the earlier ones go when it is
  leased again, so with `stop-machine: true` (the default) the limit is not reached. The service does
  this since 2026-12-23; it has not yet been seen over six jobs on GitHub. With `stop-machine: false`
  and jobs close together the limit is still there. Keeping `~/.tapdance/credentials.json` between
  jobs avoids it, but the file holds secrets and GitHub's Actions cache is not private: pull requests,
  also from forks, can read the caches of the default branch. A self-hosted runner keeps the file by
  itself.
- **One device at a time.** The jobs of two pull requests share one Tapdance Cloud machine; the second
  lease is refused while the first job holds the device. `tapdance run` tries it again for up to 10
  minutes, then the job ends with that refusal (not yet seen on GitHub).
- **The artifact holds your app's screens**: screenshots, UI trees and any recording. In a public
  repository everyone signed in to GitHub can download it.
- **A report that cannot be read leaves the old comment.** A run without a report is shown as NO
  RESULT, but a `report.json` that is there and is not a report stops both jobs, and the comment is
  not updated. The comment names its commit, and the failed check is on the pull request.
- **NO RESULT names the folder, not the scenario.** The runs are `01`, `02`, ... in the order of the
  `scenarios` input. When the first job uploaded nothing, or the download of its artifact failed, the
  comment names one run, `01`.
- **One `verify` job per workflow run.** The legs of a job matrix would share one Tapdance session and
  so one device, and the first to finish would release it. A `container:` job has not been tried.
- **Android only** on Tapdance Cloud and inside the runner; on your own runner, whatever its devices
  are. An iOS simulator inside a GitHub-hosted macOS runner is not built.
- **An emulator inside the runner is one device, started from nothing in every job.** The system
  image (about 4 GB on the runner's disk) is downloaded and the device is booted each time, and
  nothing is cached.

## If it fails

| What you see | Why | What to do |
| --- | --- | --- |
| The comment says NO RESULT for a run | That scenario did not run to a report: no device, an invalid scenario file, the app was not built, or the job was stopped before it ran. | Read the "Run the scenarios" step: each run prints its own error and fix. |
| The comment says NO RESULT and names only `01`, in a workflow with several scenarios | The first job uploaded nothing (it failed before any scenario ran), or the `comment` job could not download the artifact. | Read both jobs' logs. |
| `USAGE` "Tapdance Cloud refused the request" | The account's guard tokens ([limits](#limits)). | See [Tapdance Cloud: errors](../cloud.md#errors-and-what-to-do). |
| "Start the Tapdance worker" fails with a KVM line | The runner cannot run an emulator: not a GitHub-hosted Linux x64 runner, or a `container:` job. | Use `runs-on: ubuntu-latest` for the `verify` job, without `container:`. |
| The `verify` job fails and the comment says FAIL | A scenario failed. That is `fail-on: fail`. | Open the run's artifact and `proof.html`. |
| No job ran but `fork`, or no job at all | The pull request comes from a fork, or from Dependabot. | [Pull requests from forks](#pull-requests-from-forks). |
