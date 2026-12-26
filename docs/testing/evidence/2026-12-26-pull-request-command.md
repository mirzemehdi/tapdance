# Evidence: a proof run asked for by a comment, `/tapdance verify` — 2026-12-26

The claim under test: with release 0.12.0, a comment `/tapdance verify` on a pull request starts the
proof workflow for the commit the pull request's branch is at, by the workflow's own token, and the
run that follows posts the proof comment. Before this record the command was run only by unit tests
against a fake `gh`. Three things could not be known from them: whether the workflow's own token may
read the commenter's permission, start the workflow, and put the reaction on the comment.

**What this is not.** One comment, by the owner of the repository, on one pull request of one public
test repository, with the runner's own Android emulator. No refusal was seen: not a commenter without
write access, not a pull request from a fork, not a closed one, not a first line that is another
`/tapdance` word, not a proof workflow that cannot be started. The branch did not move between the
comment and the run, so the step that stops such a run passed and was not seen to fail. Nothing here
is a private repository, a Tapdance Cloud device, the workflow without a run on the base commit, or
iOS.

## Environment

| | |
| --- | --- |
| Repository under test | The public test repository of the earlier records. Its default branch got the two workflow files in one commit: `tapdance-command.yml`, the released example as it is, and `tapdance-proof.yml` |
| Pull request | https://github.com/mirzemehdi/tapdance-proof-demo/pull/5 : a branch made from the branch of the [record of 2026-12-24](2026-12-24-pictures-on-pull-request.md), with that branch as its base. Its one commit changes only the workflow file; the app is the same in both commits |
| Proof workflow | The example of release 0.12.0 with the steps of "Compare with the base commit" from the guide: `workflow_dispatch` with the inputs `pr`, `sha` and `base`, the first checkout at `github.event.pull_request.base.sha || inputs.base`, the commit check after the second checkout, `actions/android-emulator`, `actions/verify` twice (first with `baseline-run: true`), `actions/comment` with `pictures: true`. One scenario |
| Actions | `mirzemehdi/tapdance/actions/command@v0.12.0`, `android-emulator@v0.12.0`, `verify@v0.12.0`, `comment@v0.12.0` |
| Client | The one the actions install from npm: the version of the tag they are used at, 0.12.0. The log does not print it |
| Runner | GitHub-hosted `ubuntu-latest` of a public repository (image `ubuntu-26.04`, version 20261214.36.1) |
| Device | Android emulator made by the worker inside the runner: Pixel 8 profile, API 34 |
| Window | 2026-12-26 17:39 to 18:00 UTC |

## What happened

| Time (UTC) | What |
| --- | --- |
| 17:39:11 | The pull request was opened. The proof workflow started for it by `pull_request` ([run 51983921020](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51983921020)) |
| 17:48:31 | The owner of the repository wrote the comment `/tapdance verify`, while that run was still going |
| 17:48:35 | The command workflow started by `issue_comment`, from the default branch ([run 51985051930](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51985051930)). Its token: `actions: write`, `pull-requests: write`, and read of the metadata |
| 17:48:44 | The proof workflow was started by `workflow_dispatch` on the pull request's branch, at commit `18bd4cb`, the commit the pull request was at ([run 51985069614](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51985069614)). Its actor is `github-actions[bot]` |
| 17:48:47 | The command workflow ended, green, 12 seconds after it started. The comment has a rocket reaction by `github-actions[bot]`. The command wrote no comment of its own |
| 17:48:48 | The run started by the push was cancelled: the workflow's `concurrency` group lets one proof run per pull request go on |
| 17:48:53 to 17:59:37 | The `verify` job of the started run. First checkout: commit `bbd0c43`, the base commit, which this run got from `inputs.base`. Build, emulator, the scenario on the base commit: PASS. Second checkout: the pull request's branch. The commit check passed (`SHA` was `18bd4cb`). Build, the scenario again, compared with the base commit's run |
| 17:59:51 | The `comment` job posted the proof comment on the pull request, naming commit `18bd4cb909b3`, and six seconds later the comment with the pictures and the recording |
| 18:00:00 | The started run ended, green: 11 minutes 16 seconds |

So the workflow's own token could do the three things: read the permission of the commenter (the
answer let the command go on, for an owner), start the proof workflow, and add the reaction.

## What the proof said

UNSURE, and not because of the command. The two commits hold the same app, and the checkpoint `home`
was still not the same picture in the two runs:

```
The UI tree is the same as the baseline but the screenshot differs: 0.123 % of the pixels
(3092 of 2523960, limit 0.020 %)
```

The other checkpoint, `onboarding`, was the same; no step failed (14 of 14), no crash, no fault-level
log line. This is two runs of one app that differ in a screenshot, on a screen that is not still. It
is a limit of the comparison with a base commit, seen here because nothing else changed.

## What the pull request shows

- The proof comment and the comment with the pictures, both by `github-actions[bot]`, for commit
  `18bd4cb909b3`. They are the first on this pull request, because the run started by the push was
  cancelled before its `comment` job posted anything: that a run asked for by a comment updates the
  comment of an earlier run was not seen.
- **The pull request's own list of checks shows the cancelled run.** The commit has the check runs of
  both runs: `verify` and `comment` cancelled (the push's run) and `verify` and `comment` green (the
  run the comment started). The pull request lists the ones of the push's run. A reader of the checks
  sees "cancelled" while the proof comment under it is from a run that finished.

## Not seen

- A refusal of any kind, and the line the command answers with.
- A comment by someone who is not the owner: a collaborator with write access, one with read access,
  someone with none.
- The commit check stopping a run whose branch moved on.
- A comment after the push's run had finished, and the proof comment updated in place by the started
  run.
- A private repository, where the workflow's token and the runner differ.
- The proof workflow without the run on the base commit, and with a Tapdance Cloud device.
