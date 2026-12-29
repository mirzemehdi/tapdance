# Proof on a pull request

A GitHub Actions workflow that replays your saved [scenarios](../scenarios.md) on every pull request
and posts the verdict as one comment: PASS, FAIL or UNSURE (NO RESULT when a run left no report), the
failed and undecided criteria, the checkpoints and the checks. A later push updates the same comment.

> Run on GitHub: in one test repository, on a GitHub-hosted runner with a Tapdance Cloud Android
> emulator and one scenario; one comment went NO RESULT, FAIL and PASS over five runs, and a second
> pull request with the app broken on purpose got FAIL
> ([evidence](../testing/evidence/2026-12-22-pull-request-proof-action.md)). The files are also checked
> as text by unit tests (permissions, pinned actions, the commands and flags they call). The actions
> are in release 0.9.0 and later; the tag in the example, `v0.17.0`, is the current release.
> An emulator inside the runner, with no account: `actions/android-emulator` ran once on a pull
> request of the same test repository, named by its commit, and the scenario passed on the runner's
> own emulator and the comment was posted; its steps ran three times before that, written out in a
> workflow ([evidence](../testing/evidence/2026-12-23-hosted-runner-android.md)). The action is in
> release 0.10.0 and later.
> Not run: a pull request from a fork, a self-hosted runner, iOS.
> Pictures and links to the recordings in a second comment by the workflow's own token (`pictures`),
> and a run on the base commit to compare with (`baseline-run`): checked by unit tests, and run on
> GitHub, on a pull request of the same test repository with release 0.11.0: the changed screen was
> UNSURE, the before and after picture was shown in the pull request, and the recording was linked
> as a download; then two more commits with six scenarios and six recordings, and once in a private
> copy of the repository ([evidence](../testing/evidence/2026-12-24-pictures-on-pull-request.md)).
> Not seen: the private repository's comment in a signed-in browser. Both are in release 0.11.0 and
> later.
> A run asked for by a comment, `/tapdance verify` (`actions/command`): the script is run by unit
> tests against a fake `gh`, and the two workflow files are checked as text. Run once on GitHub, on a
> pull request of the same test repository, by the repository's owner: the command started the proof
> workflow for the pull request's commit with the workflow's own token, and that run posted the
> comment ([evidence](../testing/evidence/2026-12-26-pull-request-command.md)). Not seen: a refusal,
> a commenter who is not the owner, a branch that moved on. It is in release 0.12.0 and later.
> Starting the push's run again, in place of a second run, is in release 0.13.0 and later, not in
> 0.12.0. It is unit-tested with a fake `gh` and ran once on GitHub with the action
> named at a commit: a comment started the push's ended run again and the pull request's checks
> followed it, and a second comment while it ran got one line back and started nothing
> ([evidence](../testing/evidence/2026-12-26-pull-request-command.md#later-the-same-day-the-pushs-run-started-again)),
> and once with the action at `@v0.13.0`
> ([evidence](../testing/evidence/2026-12-26-release-0.13.0.md#the-proof-run-and-the-command)).
> Several testers at once, as the legs of a job matrix (`leg` of the verify action, `legs` of the
> comment action): checked by unit tests, and run five times on GitHub: three legs that all
> passed, one leg made to fail, and a leg left out of `legs`
> ([evidence](../testing/evidence/2026-12-28-testers-at-once.md)). The two inputs are in release 0.16.0 and later
> ([several testers at once](#several-testers-at-once)).

## What you get

- **One comment per pull request**, kept current. It starts with the worst verdict of the runs and
  names the commit. A run that left no report is in it as NO RESULT, and so is a first job that
  failed before any scenario ran.
- **The runs' folders as an artifact** of the workflow run: `proof.html`, the screenshots, a recording
  if the scenario makes one, `report.json`. The comment links to the run.
- **A failed check** on the pull request when a scenario fails (`fail-on`, below).
- **Switched on, the pictures and recordings in the pull request itself**: a second comment that
  shows each run's `proof-pairs.png` and links its recordings
  ([pictures and recordings in the pull request](#pictures-and-recordings-in-the-pull-request)).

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
  # Started for a pull request by the command workflow, when someone comments `/tapdance verify`.
  workflow_dispatch:
    inputs:
      pr:
        description: The pull request's number
        required: true
      sha:
        description: The commit of the pull request's branch to run
        required: true
      base:
        description: The commit the pull request is compared with
        required: true

# No job gets a permission it does not name.
permissions: {}

concurrency:
  group: tapdance-proof-${{ github.event.pull_request.number || inputs.pr }}
  cancel-in-progress: true

jobs:
  # Runs the pull request's code: builds the app and replays the scenarios on a device.
  # It can read the repository and nothing else. Pull requests that get no secrets are skipped:
  # a fork's and Dependabot's.
  verify:
    if: github.event_name == 'workflow_dispatch' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]')
    runs-on: ubuntu-latest
    timeout-minutes: 45
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # A run started by a comment was asked for one commit: it stops if the branch has moved on.
      - if: github.event_name == 'workflow_dispatch'
        env:
          SHA: ${{ inputs.sha }}
        run: |
          if [ "$(git rev-parse HEAD)" != "$SHA" ]; then
            echo "::error::The branch is no longer at commit $SHA. Comment /tapdance verify again to run the new commit."
            exit 1
          fi

      # Build the app your scenarios install (their `app.path`) here. For example:
      # - run: ./gradlew assembleDebug

      - uses: mirzemehdi/tapdance/actions/verify@v0.17.0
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
      - uses: mirzemehdi/tapdance/actions/comment@v0.17.0

  # Says why nothing ran for a pull request from a fork.
  fork:
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: |
          echo "Tapdance proof did not run: this pull request comes from a fork, and a fork's code is not run by this workflow." >> "$GITHUB_STEP_SUMMARY"
```

The file is also at
[examples/workflows/pull-request-proof.yml](../../examples/workflows/pull-request-proof.yml). To pin
the two Tapdance actions to a commit instead of a tag, write the release's 40-character commit after
the `@`. Use a release's tag or its commit, not `@main`: at `main` the action can be newer than the
`tapdance-cli` release it installs.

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
| `baseline-run` | `false` | `true` in a call that runs the scenarios on the base commit first: see [compare with the base commit](#compare-with-the-base-commit). |
| `leg` | none | In release 0.16.0 and later. In a job matrix: this leg's name, of letters, digits and `-`. The leg then has a session and an artifact of its own: see [several testers at once](#several-testers-at-once). |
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
`commit`, `github-token`, `pictures` and `version`; the defaults fit the workflow above. One more,
`legs`, is for the last job of a job matrix ([several testers at once](#several-testers-at-once)); it
is in release 0.16.0 and later.

### Pictures and recordings in the pull request

Off unless you switch it on. With `pictures: true` the comment action writes a second comment, by
`github-actions`, that shows the runs' pictures and links their recordings. For the pictures the
`comment` job needs `contents: write` as well:

```yaml
  comment:
    permissions:
      pull-requests: write
      contents: write
    steps:
      - uses: mirzemehdi/tapdance/actions/comment@v0.17.0
        with:
          pictures: true
```

No other token is needed, and nothing leaves GitHub: the pictures are in your repository and the
recordings in your workflow run.

- **Pictures** are shown in the comment: each run's `proof-pairs.png`, the before, after and changed
  pixels of the checkpoints. Only a run with a baseline writes it
  ([scenarios](../scenarios.md#compare-with-a-baseline-run)), and the workflow above runs without
  one; [compare with the base commit](#compare-with-the-base-commit) adds it. The pictures are kept
  in the repository, in one commit that has no parent, under the ref
  `refs/tapdance/proof/pr-<number>`. That ref is no branch and no tag: it is not in the list of
  branches and not in a clone, and `git ls-remote` shows it. Each run makes a new commit and moves
  the ref to it.
- **Recordings** (`recording.mp4`, `recording-2.mp4`, ..., when the scenario has a `start_recording`
  step) are links, not players: GitHub plays a video in a comment only when a signed-in user
  uploaded the file, and a workflow's own token cannot. Each of the first 5 recordings is uploaded as
  an artifact of its own that is not zipped, named like the file (`02-recording.mp4`), and its link
  downloads the video for a reader who is signed in to GitHub. A later recording is named in the
  comment and is in the runs' files. The artifact goes when the repository's artifacts do (90 days
  unless set otherwise).
- **The comment** is updated by each run, and deleted by a run that has neither. It is found by its
  first line, `<!-- tapdance-proof-media -->`, and its author. The verdict comment stays as it is.
- **`contents: write`** lets this job's token write to the repository, its branches too. The job
  runs none of the pull request's code, and the step uses the token only for the calls that keep
  the pictures and write the comment. Runs with recordings and no picture write nothing to the
  repository, and the job works without it.

The files come from the job that ran the pull request's code, so
[`tapdance proof media`](../cli-reference.md#proof-media) checks them first, in a step that holds no
token: only these file names, only a plain file of at most 10 MB that starts as a PNG picture or an
MP4 video, 20 files at most. A file that does not pass is named in the text as left out; it is still
in the artifact.

In a private repository the pictures are kept and linked the same way, and their links answer only
to a reader who is signed in
([evidence](../testing/evidence/2026-12-24-pictures-on-pull-request.md)); the comment there was not
looked at in a signed-in browser. Not tried: GitHub Enterprise Server. The input is in release 0.11.0
and later.

## Why two jobs

The first job runs code from the pull request: the build, and the app on the device. So it gets no
token that can write to GitHub: `contents: read` only, and the checkout keeps no credentials.

The second job can write a comment, so it runs none of that code. It has no checkout. It downloads
the artifact and reads only the folders the verify action numbered (`01`, `02`, ...). Each
`report.json` is read as data: a file that is not a report is refused, a folder without one is shown
as no result, and every text from a report
goes into the comment as code, so it cannot add a link, a mention, a picture or markup. Nothing else
the first job says is used: the verdict in the comment is read from the reports again.

The workflow's triggers are `pull_request` and `workflow_dispatch`. It does not use
`pull_request_target`, `issue_comment` or `workflow_run`. The
[command workflow](#a-run-asked-for-by-a-comment) runs on `issue_comment` and checks nothing out.
Actions that are not Tapdance's are pinned to a full commit.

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
- **A message sent to a chat** ([the verdict in a chat](#the-verdict-in-a-chat)). The step posts a
  file that the job running the pull request's code wrote, so that code decides the text: a link, an
  `@name`, a first line that says PASS. And anyone who can push a branch can read the chat's secrets
  (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SLACK_WEBHOOK_URL`) through a change to a workflow
  file, as with any repository secret.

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

## A run asked for by a comment

A comment `/tapdance verify` on a pull request runs the proof again for the commit the branch is at,
without a push. It needs a second workflow file, `.github/workflows/tapdance-command.yml`, on the
default branch:

```yaml
name: Tapdance command

# A comment `/tapdance verify` on a pull request starts the proof workflow for it.
# GitHub reads this file from the default branch, and its token can write. So it checks nothing out
# and builds nothing: it asks GitHub who commented and what the pull request is, and starts the proof
# workflow by its name.
on:
  issue_comment:
    types: [created]

# No job gets a permission it does not name.
permissions: {}

jobs:
  command:
    # Only a pull request's comment that starts with the command reaches a runner.
    if: github.event.issue.pull_request && startsWith(github.event.comment.body, '/tapdance')
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      # To start the proof workflow.
      actions: write
      # To answer on the pull request.
      pull-requests: write
    steps:
      - uses: mirzemehdi/tapdance/actions/command@v0.17.0
        with:
          # The file name of your proof workflow in .github/workflows.
          workflow: tapdance-proof.yml
```

The file is in the repository as `examples/workflows/tapdance-command.yml`. The action
`actions/command` is in release 0.12.0 and later.

What the action does with a comment:

- **The command is the first line and nothing else**: `/tapdance verify`, with nothing before it and
  only spaces after it. The lines below it are not read. Any other first line that is
  `/tapdance` alone or starts with `/tapdance` and a space gets one line back that names the command; every other comment gets no
  answer.
- **Only someone who can write to the repository.** The action asks GitHub for the commenter's
  permission and goes on for `write` and `admin`. Everyone else gets one line back and nothing is
  started.
- **Only an open pull request from a branch of the repository.** A fork's pull request and a closed
  one get one line back. A fork's code is not run.
- **It starts the push's run again**, when a push started a proof run for the commit the branch is
  at and that run has ended. It is the run the pull request's list of checks shows, so the list
  follows it, and it builds what it built before. The comment gets a rocket reaction.
- **While that run is still going, nothing is started.** The comment gets one line back, and the
  run goes on.
- **With no such run, it starts the proof workflow** on the pull request's branch, with the pull
  request's number, the commit the branch is at and the base commit, and puts a rocket reaction on
  the comment. Release 0.12.0 always does this, 0.13.0 and later only with no such run. Such a run:
  - is for that commit: when the branch has moved on before the run checks it out, it stops at its
    second step and says so; comment again for the new commit;
  - builds the branch itself, where a run started by a push builds GitHub's merge of the branch with
    its base branch;
  - is not in the pull request's list of checks: its checks are on the commit.

The comment workflow builds nothing and checks nothing out, because it runs with a token that can
write, from a comment anyone can leave. The comment's text reaches the script as an environment
variable and is only compared with the command; it is never run.

For that last way the proof workflow needs its `workflow_dispatch` block, as in
[the workflow](#the-workflow), on the default branch and on the pull request's branch: GitHub starts
the file as it is on that branch. A
pull request opened before the block was added needs the default branch merged into it first;
without it the comment gets one line back that says the workflow could not be started.

## A device inside the runner

For Android, the GitHub-hosted Linux runner of the `verify` job can hold the device itself: no
Tapdance Cloud account, no machine of yours, and no secret in the job that runs the pull request's
code. Put `actions/android-emulator` before `actions/verify` and remove that step's `env:`:

```yaml
      - uses: mirzemehdi/tapdance/actions/android-emulator@v0.17.0

      - uses: mirzemehdi/tapdance/actions/verify@v0.17.0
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
| `free-disk` | `true` | From release 0.11.1. With less than 20 GB of free disk on a GitHub-hosted runner, remove tools of the runner's image that an Android job does not use (.NET, Haskell, Swift, CodeQL) to make room for the emulator. Set it to `false` in a job that uses one of them. |
| `version` | this release | The `tapdance-cli` version to install. |

Seen in the test repository, on the runner GitHub gives a public repository (4 CPUs, 16 GB): the
action's steps took 70 to 80 seconds, the first boot of the device 130 to 165 seconds, and the whole
workflow run, with an app build of five to six minutes, 10 to 12 minutes. The scenario itself took 28 seconds on
a device that was already booted.

**On the smaller runner of a private repository (2 CPUs, 8 GB) the action of release 0.11.0 gives no
device as it is.** The worker counts more memory for an emulator than that runner has free for one,
and after the build the disk is too small for the emulator's data partition. It ran there once, with
three steps added to the workflow by hand: one that removes tools the job does not use before the
build, `./gradlew --stop` after each build, and after this action
`tapdance simlock -- --local config set capacity.config.ramBudget.androidBytesPerDevice 2147483648`
and `tapdance worker restart`
([evidence](../testing/evidence/2026-12-24-pictures-on-pull-request.md)). The workflow run took 23
minutes there.

From release 0.11.1 the action does two of those three things itself. Before it starts
the worker, on a machine with less than 8 GiB, it sets that memory count: the emulator is given
2 GiB, and that is what the worker then counts for one. And with less than 20 GB of free disk on a
GitHub-hosted runner it removes the same tools the step added by hand removed (.NET, Haskell, Swift
and CodeQL); `free-disk: false` keeps them, and on a self-hosted runner nothing is removed. Both ran
on that runner, twice with the action at the commit of the change and once with release 0.11.1:
9 GB of free disk became 24 GB, and the lease was granted with no wait in the queue
([evidence](../testing/evidence/2026-12-25-private-runner-emulator-action.md)). `free-disk: false`
and a self-hosted runner are checked by unit tests with fake commands only.

**The third thing stays in your workflow: stop the build's daemons after each build**, with a step
beside the build:

```yaml
      - run: |
          ./gradlew --stop
          pkill -f KotlinCompileDaemon || true
```

Without it the runner went down during the second scenario run; with it the job passed in 20 minutes
(one run each).

A lease that fails because the emulator exited before it booted now ends with the emulator's own
reason, for a full disk `Not enough space to create userdata partition` with the sizes, where 0.11.0
stopped at "before it booted:" (unit-tested with the text that runner gave; not run on GitHub).

Not run: another API level, another device model than Pixel 8, a `container:` job, an ARM runner. iOS
on a GitHub-hosted macOS runner is not built.

## Self-hosted runners

With your own devices the `verify` job runs on a runner where Tapdance is set up. The `comment` job
stays on a GitHub-hosted runner.

GitHub's own warning applies: a self-hosted runner of a public repository can be made to run code from
anyone's pull request. The `if:` in this workflow does not stop that, because a fork's pull request
runs the fork's copy of the file. Set "Require approval for all external contributors" (Settings,
Actions, General), read a pull request's changes under `.github/workflows/` before you approve its
run, and use a runner that takes one job and is then thrown away.

## Compare with the base commit

The workflow above says whether the scenarios pass on the pull request. The `verify` job can also run
them on the base commit first and compare: every checkpoint of the pull request's run with the same
checkpoint of the base commit's run, its elements and then its screenshot
([scenarios](../scenarios.md#compare-with-a-baseline-run)). It costs a second build and a second run
of every scenario. It is off unless you write it: replace the steps of the `verify` job with these.

```yaml
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: ${{ github.event.pull_request.base.sha || inputs.base }}
          persist-credentials: false

      # Build the app of the base commit here.

      - uses: mirzemehdi/tapdance/actions/verify@v0.17.0
        with:
          baseline-run: true
          scenarios: |
            scenarios/signin.scenario.yaml
        env:
          TAPDANCE_PROVIDER: cloud
          TAPDANCE_API_KEY: ${{ secrets.TAPDANCE_API_KEY }}

      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # A run started by a comment was asked for one commit: it stops if the branch has moved on.
      - if: github.event_name == 'workflow_dispatch'
        env:
          SHA: ${{ inputs.sha }}
        run: |
          if [ "$(git rev-parse HEAD)" != "$SHA" ]; then
            echo "::error::The branch is no longer at commit $SHA. Comment /tapdance verify again to run the new commit."
            exit 1
          fi

      # Build the app of the pull request here, the same way.

      - uses: mirzemehdi/tapdance/actions/verify@v0.17.0
        with:
          scenarios: |
            scenarios/signin.scenario.yaml
        env:
          TAPDANCE_PROVIDER: cloud
          TAPDANCE_API_KEY: ${{ secrets.TAPDANCE_API_KEY }}
```

The first call runs the scenario files as they are on the base commit and keeps the runs' folders. It
gives no verdict and uploads nothing. It releases a Tapdance Cloud device and leaves the machine
running; on a GitHub-hosted runner, a device of a worker on the runner's own machine, such as the
runner's own emulator, it [keeps leased for the second call](#the-device-between-the-two-calls).
The second call runs the
scenarios again and compares each one with the run that has the
same place in the list, so both calls name the same files in the same order. Its artifact holds the
base commit's runs too, under `base/`. The second checkout removes what the first build left in the
workspace (`actions/checkout` cleans it by default), so the app is built again.

In [a run asked for by a comment](#a-run-asked-for-by-a-comment) there is no pull request event: the
base commit is the one the command read from GitHub (`inputs.base`), and the step after the second
checkout stops the run when the branch has moved on.

What changes in the comment:

- **A checkpoint that differs from the base commit is UNSURE, not FAIL**: the pull request may have
  changed that screen on purpose, and a person decides. The comment names it under "Not decided",
  with the elements that were added, removed or changed. With `fail-on: fail` the check stays green;
  with `fail-on: unsure` every difference fails it.
- **A checkpoint only one of the two runs took is UNSURE**: one the pull request adds to a scenario,
  or one the base commit's run did not reach.
- **A scenario with no run on the base commit is not compared**: a file the pull request adds, or an
  app that did not build there. Its run is as without this section.
- **A screen that does not hold still differs every time** (a clock, a counter, an animation): take
  checkpoints on screens that do.
- Each compared run writes `proof-pairs.png`, the before and the after of its checkpoints in one
  picture, with the changed pixels of a checkpoint whose screenshot differs while its UI tree does
  not. It is in the artifact, and with `pictures: true`
  [in the pull request](#pictures-and-recordings-in-the-pull-request).

Run once on GitHub, on the runner's own emulator, with release 0.11.0
([evidence](../testing/evidence/2026-12-24-pictures-on-pull-request.md)); not with a Tapdance Cloud
device. The input is in release 0.11.0 and later.

### The device between the two calls

With Tapdance Cloud, with a device of another machine, and on a runner that GitHub does not host,
the first call releases the device and it is free between the two calls: another job can take it,
and the second call then waits for it ([limits](#limits)).

On a GitHub-hosted runner, a device of a worker on the runner's own machine stays leased after the
first call, and the second call's runs use it. This is the device `actions/android-emulator` gives
the job. It is kept on a GitHub-hosted runner only (`RUNNER_ENVIRONMENT` is `github-hosted`),
because that machine is thrown away with its job. On a machine that stays, a lease kept for a
second call that never runs, because the build failed or the job was cancelled, would hold the
device from that machine's other jobs for up to 30 minutes; there the first call releases the
device as in release 0.15.0, and the second call can wait as described below.

Before the first call ends, the verify action removes one app per base run: the one its report
names, which is the scenario's `app.id` or, without one, the first app the run installed or
started. It removes it only where the run installed an app before it started one, since an app a
run started first may have been on the device before; a report does not say which app a step
installed. So the pull request's build is installed as on a new device when a scenario installs
its own `app.id` and nothing else. A second app a scenario
installs, and an APK whose package is not the scenario's `app.id`, stay with what the base commit's
build wrote. It undoes nothing else: the data of an app a scenario only starts, or a device setting
a scenario changed, is as the first call's runs left it. The second call uses the kept device as it
is: a pull request that changes a scenario's `device:` block (`device`, `os_version` or
`image_tag`) still runs on the device the base commit's scenario named, and one that changes the
platform is refused. A lease that nothing uses for 30 minutes is released
(`session.idleReleaseMinutes`), and the second call then leases a device again. A job that ends
before its second call leaves the lease to end with the runner.

The device is kept because of a wait. With release 0.15.0 the first call released the runner's own
emulator, and in the test repository the second call, which asked for a device 12 to 41 seconds
later, then waited more than five minutes for it: in two attempts of one run it got the device
after 320 and 323 seconds, and in two its lease gave up at 330 seconds. The reason: on a worker
with room for one device, the place of the released device goes to a copy of the image that the
worker boots to save it, and a lease that arrives while that copy runs waits for it to end. In the
run that showed it, the copy ended at its time limit, about 340 seconds after it started. That wait
is the worker's behaviour and is not changed: a job that releases its device and asks for one again
while such a copy runs still waits.

Seen on GitHub, on the runner's own emulator, in six runs started by hand
([evidence](../testing/evidence/2026-12-28-proof-base-then-pr-wait.md)). With the actions before
the change (v0.15.0), once: the worker began to boot the copy as soon as the released device was
gone, the second call's run waited 323 seconds with no device running, and the call took 382
seconds. With the actions with the change, three runs in a row: the second call's run used the
kept device, asked the worker for none, and the call took 52, 53 and 44 seconds. Those three were
made before the fixes of the change's review; two more after them, on GitHub-hosted runners,
showed the device kept, the app removed and the call at 56 and 51 seconds. All the runs had one
scenario and one app, and both calls ran the same build. Unit-tested only, with a fake `tapdance`
and reports written by hand: that a runner GitHub does not host releases the device, that an app
started before one is installed stays, a report that is not as a run writes it, a removal that
fails, more than one app, a job matrix and a workflow started by a pull request. Keeping the
device is in release 0.16.0 and later.

## Several testers at once

> The workflow below and the two inputs it uses, `leg` of the verify action and `legs` of the
> comment action, are checked by unit tests: the files as text, and the two actions' scripts with
> fake commands and with run folders written by hand. Run five times on GitHub, in the public test
> repository, in a workflow started by hand, twice with the two actions as they were before the
> fixes of their review: three legs at the same time, each on a GitHub-hosted runner with an Android
> emulator of its own, each replaying one scenario under a name of its own. The legs started within
> two seconds of each other and all passed, each uploaded an artifact `tapdance-proof-<leg>`, and
> the last job changed the pull request's one comment to PASS with three rows and uploaded
> `tapdance-summary`; the run took 5 minutes 25 seconds. In the second run one leg was made to fail
> before its verify step: the other two finished, and the comment was NO RESULT with a row named
> by that leg. And twice after the fixes: three legs green, with the one result written after the
> comment was posted; and a run whose last job left one leg out of `legs`, which gave the warning,
> a comment that was NO RESULT with the row `runs of legs not named`, and every job green
> ([evidence](../testing/evidence/2026-12-28-testers-at-once.md)). And once after the fixes of a
> second review, with all three legs named: every job green, PASS for the comment and for the one
> result in the last job's log, no warning. What those fixes change (a leg named `base` left out of
> `legs`, a linked folder or report, a `legs` of only spaces) is unit-tested only. Not seen on GitHub: a
> `pull_request` event starting it, a leg whose scenario fails, a leg named twice, a name over 64
> characters, findings counted in the result (the client installed was release 0.15.0), and a
> live session in a leg. The two inputs are in
> release 0.16.0 and later.

A job matrix runs one leg per [persona](../personas.md) or [tester type](../tester-types.md), all at
the same time, each on a runner of its own with an emulator of its own. Each leg replays the scenario
file a session of that tester saved, and a last job posts one comment for all the legs and keeps one
result with what each run found counted.

**This replays saved sessions.** Tapdance runs no agent and calls no model. A live session, your
agent following `tapdance persona show <name>` inside the leg, is a step you add yourself, with your
agent's own key, which Tapdance never sees or stores. The file marks the place with a comment; no
such step is part of it, and none was tried.

```yaml
name: Tapdance testers at once

on:
  pull_request:

# No job gets a permission it does not name.
permissions: {}

concurrency:
  group: tapdance-testers-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  # One leg per tester, all at the same time: each leg is a runner of its own with an emulator of
  # its own. The legs run the pull request's code: they can read the repository and nothing else,
  # and get no secret. A fork's pull request and Dependabot's are skipped.
  testers:
    if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'
    runs-on: ubuntu-latest
    timeout-minutes: 45
    permissions:
      contents: read
    strategy:
      # A leg that fails does not stop the others: each one is a row of the result.
      fail-fast: false
      matrix:
        tester:
          - new-and-in-a-hurry
          - reads-and-goes-back
          - on-the-move
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # Build the app your scenarios install (their `app.path`) here. For example:
      # - run: ./gradlew assembleDebug

      - uses: mirzemehdi/tapdance/actions/android-emulator@v0.17.0

      # This workflow replays saved sessions. A live session would be a step of your own, here:
      # your agent follows `tapdance persona show <name>` on this leg's device, with your agent's
      # own key, which Tapdance never sees or stores. Tapdance runs no agent and calls no model.

      # The scenario file a session of this tester saved, replayed on this leg's device.
      # The name is from a brief with no platform: with `--platform` it ends in -android or -ios.
      - uses: mirzemehdi/tapdance/actions/verify@v0.17.0
        with:
          leg: ${{ matrix.tester }}
          scenarios: |
            persona-${{ matrix.tester }}.scenario.yaml

  # Runs none of the pull request's code: reads the runs of every leg as data, posts one comment
  # for all of them and keeps one result, with what each run found counted, as an artifact.
  result:
    needs: testers
    if: ${{ !cancelled() && needs.testers.result != 'skipped' }}
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      pull-requests: write
    steps:
      - uses: mirzemehdi/tapdance/actions/comment@v0.17.0
        with:
          # The legs of the matrix above, by the same names.
          legs: |
            new-and-in-a-hurry
            reads-and-goes-back
            on-the-move
```

The file is also at
[examples/workflows/testers-at-once.yml](../../examples/workflows/testers-at-once.yml). The three
scenario files are the ones the sessions saved in the project, `persona-<name>.scenario.yaml`
([personas](../personas.md)); for tester types the names are `tester-<name>.scenario.yaml`. A
session whose brief was printed with `--platform` saved its file with the platform in the name,
`persona-<name>-android.scenario.yaml`: name the files in `scenarios` as they are in the project.

- **A leg sets `leg`** on the verify action: a name of letters, digits and `-`, different for every
  leg, 64 characters at most. Any other name is refused before Tapdance is installed. The leg's
  session is then its own, with the leg's name at the end, and so is its device; without `leg` the
  legs of a matrix have one session ([limits](#limits)). A job that sets `TAPDANCE_SESSION_ID` itself keeps that id: give
  each leg its own. The leg's runs are uploaded as the artifact `tapdance-proof-<leg>`
  (`<artifact-name>-<leg>`), in a folder of the leg's name.
- **`fail-fast: false`** lets every leg finish. By GitHub's default a leg that fails cancels the
  legs still running.
- **The last job names the same legs in `legs`**, one per line. The comment action downloads every
  artifact of the workflow run named `tapdance-proof-<something>` and reads the runs of the legs
  named: `<leg>-01`, `<leg>-02`, ... side by side, in the order of `legs`. It posts one comment,
  headed by the worst verdict of all the runs. A name with other characters, or one that is there twice, is
  refused.
- **A leg that ran and is not named in `legs` is not passed over.** Its runs are not read, but the
  comment gets one run with NO RESULT in their place, named `runs of legs not named`, and the job's
  log a warning with their number. So a leg that failed and was left out of `legs` does not leave a
  PASS. Keep the two lists the same.
- **A leg with nothing to show is a row, and never a pass.** A leg that uploaded nothing (its job
  ended before a scenario ran, or was cancelled) is one run with NO RESULT, named by the leg. When
  the download fails, every leg is. That is what the comment says: the last job itself stays green
  whatever its comment says, and a job fails where a leg's own verify step does.
- **One result.** After the comment is posted, the last job writes
  [`tapdance proof summary`](../cli-reference.md#proof-summary)
  for the same runs and uploads it as the artifact `tapdance-summary`: `summary.html`,
  `summary.json` and `summary-message.txt`. A run whose folder holds a
  [`findings.json`](../findings.md) has its findings counted in its row. In a replay those are the
  findings Tapdance decided, from a failed check of the run; what an agent claimed in a session is
  in that session's own run folder.
- **Each leg is a whole job**: it builds the app and downloads the system image itself
  ([a device inside the runner](#a-device-inside-the-runner)). With Tapdance Cloud in place of the
  runner's emulator the legs ask one machine for its one device ([limits](#limits)).
- **`pictures: true` shows nothing with `legs`.**
- **A row of the comment does not name its leg.** A run with a report is shown by its scenario's
  name, so two legs that replay scenarios of one name are two rows of that name. `summary.json`
  tells them apart by `folder` (`<leg>-01`). Give each leg's scenario a name of its own.
- **The legs' artifacts are put into one folder.** Each holds a folder of its leg's name. An
  artifact that also held a folder of another leg's name would put its files into that leg's
  runs: the verify action writes no such artifact. With `artifact-name: tapdance` the result's own
  artifact, `tapdance-summary`, fits the pattern too; its files are not read as runs.

## The verdict in a chat

> Not run: this section is text only. Neither step below was run on GitHub, and no test reads them.
> `proof-message.txt` is unit-tested with a fake provider and was written by runs on an Android
> emulator ([evidence](../testing/evidence/2026-12-26-screen-matrix-android.md#the-message-for-a-chat)).
> It is in release 0.13.0 and later: with an earlier release the steps find no file and send nothing.

Every run's folder holds `proof-message.txt`: the verdict in a few lines of plain text, under 700
characters ([scenarios](../scenarios.md#the-proof-page)). Tapdance sends nothing itself and holds no
bot token. To get the verdict on a phone, add one step of your own to the `comment` job, after the
comment action, which has already downloaded the runs' folders.

To a Telegram chat, with your own bot's token and the chat's id as the repository secrets
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Telegram answers 403 until the person has sent the bot
`/start`, or until the bot is in the group:

```yaml
      - name: Send the verdict to Telegram
        env:
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
        run: |
          # No secret, nothing to send to.
          [ -n "$TELEGRAM_BOT_TOKEN" ] || exit 0
          for file in "$RUNNER_TEMP"/tapdance-proof/runs/[0-9][0-9]/proof-message.txt; do
            [ -f "$file" ] || continue
            # curl prints nothing, so the token in the address stays out of the log.
            curl --fail --silent --output /dev/null \
              --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \
              --data-urlencode "text=$(head -c 3000 "$file")" \
              "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" ||
              echo "::warning::The verdict was not sent to Telegram (curl exit code $?)"
          done
```

Or to a Slack channel, with an incoming webhook's address as the repository secret
`SLACK_WEBHOOK_URL`. It has to be the incoming webhook of a Slack app: a webhook made in Workflow
Builder does not take `text`.

```yaml
      - name: Send the verdict to Slack
        env:
          SLACK_WEBHOOK_URL: ${{ secrets.SLACK_WEBHOOK_URL }}
        run: |
          # No secret, nothing to send to.
          [ -n "$SLACK_WEBHOOK_URL" ] || exit 0
          for file in "$RUNNER_TEMP"/tapdance-proof/runs/[0-9][0-9]/proof-message.txt; do
            [ -f "$file" ] || continue
            # Slack reads &, < and > as markup, so they are written the way it asks for.
            # curl prints nothing, so the webhook's address stays out of the log.
            head -c 3000 "$file" |
              jq --raw-input --slurp '{mrkdwn: false, text: (gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;"))}' |
              curl --fail --silent --output /dev/null \
                --header "Content-Type: application/json" --data-binary @- "$SLACK_WEBHOOK_URL" ||
              echo "::warning::The verdict was not sent to Slack (curl exit code $?)"
          done
```

- **The step posts a file that the first job wrote, and that job runs the pull request's code.** So
  the pull request's code can put any text into the chat: a link, an `@name`, a first line that says
  PASS. As a run writes it, the file has the scenario's name and the reasons of the failed criteria,
  which can quote text from your app's screens. Nothing here checks that the file is still that.
- **The text is sent as data.** With `--data-urlencode "text=..."` a text that starts with `@` is
  not taken as a file's name, and the Slack step gives the text to `curl` on its standard input,
  with `mrkdwn: false`. Telegram gets no `parse_mode`, so it shows the text as it is. At most 3000
  bytes of a file are sent; a file a run wrote is shorter.
- **The secrets** reach the script through `env:`, as variables of the shell. They are not written
  into the script as `${{ secrets.NAME }}`. Anyone who can push a branch to the repository can read
  them through a change to a workflow file, as with any repository secret
  ([what it does not protect](#why-two-jobs)).
- **Without the secret the step does nothing.** A send that fails is a warning on the run with
  `curl`'s exit code, not a failed `comment` job.
- **One message per scenario**, in the order of the `scenarios` input. A run that left no report has
  no file and sends nothing.
- **The message leaves GitHub.** Everyone in the chat can read it.
- **Pictures and recordings are not sent** by these steps.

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
- **Pictures in a comment are your app's screens**, shown to everyone who can read the pull
  request; in a public repository, to everyone.
- **Pictures kept in the repository (`pictures: true`) stay there.** Everyone who can read the
  repository can read them. Each run adds a commit of at most 20 pictures of at most 10 MB each;
  the ref holds the newest, and when GitHub removes the earlier commits is not known here. The ref
  stays when the pull request is closed: `git push origin :refs/tapdance/proof/pr-<number>` deletes
  it.
- **A report that cannot be read leaves the old comment.** A run without a report is shown as NO
  RESULT, but a `report.json` that is there and is not a report stops both jobs, and the comment is
  not updated. The comment names its commit, and the failed check is on the pull request.
- **NO RESULT names the folder, not the scenario.** The runs are `01`, `02`, ... in the order of the
  `scenarios` input. When the first job uploaded nothing, or the download of its artifact failed, the
  comment names one run, `01`. With `legs` the runs are `<leg>-01`, `<leg>-02`, ..., and a leg that
  uploaded nothing is named by the leg.
- **The legs of a job matrix each need `leg`.** Without it they share one Tapdance session and so
  one device, the first to finish releases it, and they upload under one artifact name. With it each
  leg has a session and an artifact of its own ([several testers at once](#several-testers-at-once):
  unit-tested, and run on GitHub; in release 0.16.0 and later). A `container:` job has not been tried.
- **With release 0.12.0, a run asked for by a comment does not change the pull request's list of
  checks.** The list shows the checks of the run a push started. When the comment cancelled that
  run, the list shows them as cancelled, while the proof comment under it is from the run that
  finished (seen once). From release 0.13.0 the command starts the push's run again, and does
  not start a second run while that run is going.
- **A comment that starts with `/tapdance` starts a short job**, whoever wrote it: a few seconds on
  a runner to read it, and one line back when it is not the command or the commenter may not use it.
  In a public repository anyone signed in to GitHub can leave such a comment.
- **Android only** on Tapdance Cloud and inside the runner; on your own runner, whatever its devices
  are. An iOS simulator inside a GitHub-hosted macOS runner is not built.
- **An emulator inside the runner is one device, started from nothing in every job.** The system
  image (about 4 GB on the runner's disk) is downloaded and the device is booted each time, and
  nothing is cached.

## If it fails

| What you see | Why | What to do |
| --- | --- | --- |
| The comment says NO RESULT for a run | That scenario did not run to a report: no device, an invalid scenario file, the app was not built, or the job was stopped before it ran. | Read the "Run the scenarios" step: each run prints its own error and fix. |
| With `legs`, the comment has a run `runs of legs not named` with NO RESULT | Runs were downloaded that belong to no leg the `legs` input names: a leg of the matrix is missing from `legs`. | Name every leg of the matrix in `legs`. |
| With `legs`, the comment says NO RESULT for a run named by a leg | That leg uploaded no runs: its job ended before a scenario ran, or was cancelled. When every leg is named so, the download of the artifacts failed. | Read that leg's job log, and the last job's. |
| The comment says NO RESULT and names only `01`, in a workflow with several scenarios | The first job uploaded nothing (it failed before any scenario ran), or the `comment` job could not download the artifact. | Read both jobs' logs. |
| `USAGE` "Tapdance Cloud refused the request" | The account's guard tokens ([limits](#limits)). | See [Tapdance Cloud: errors](../cloud.md#errors-and-what-to-do). |
| "Start the Tapdance worker" fails with a KVM line | The runner cannot run an emulator: not a GitHub-hosted Linux x64 runner, or a `container:` job. | Use `runs-on: ubuntu-latest` for the `verify` job, without `container:`. |
| The `verify` job fails and the comment says FAIL | A scenario failed. That is `fail-on: fail`. | Open the run's artifact and `proof.html`. |
| `pictures: true` and no second comment | The runs hold no `proof-pairs.png` (only a run with a baseline writes it) and no recording (no `start_recording` step). | [Compare with the base commit](#compare-with-the-base-commit), or add a `start_recording` step to a scenario. |
| "Show the pictures and link the recordings" fails | The runs have pictures and the `comment` job has no `contents: write`, so GitHub refused to keep them. | Add `contents: write` to that job's `permissions`. |
| No job ran but `fork`, or no job at all | The pull request comes from a fork, or from Dependabot. | [Pull requests from forks](#pull-requests-from-forks). |
