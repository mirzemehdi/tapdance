# Evidence: three testers at once as a job matrix on GitHub — 2026-12-28

Real, on GitHub: five workflow runs in the public test repository of the earlier records, started by
hand: two with the actions before the fixes of their first review, two with the actions after
them, and one with the actions after the fixes of a second review.
In the first, three legs of a job matrix ran at the same time, each on a GitHub-hosted runner
with an Android emulator of its own, a last job read all three, and all four jobs ended green. In
the second, one leg was made to fail before its verify step: the other two finished, and the one
comment said NO RESULT with a row for the leg that left nothing. After the fixes: three legs green
again, with the one result written after the comment was posted; and a run whose last job left one
leg out of `legs`, where the comment said NO RESULT with a row for the runs of legs not named.
After the second review's fixes: three legs, all named, green once more.

**What this is not.** No agent ran: each leg replayed a scenario file, which is not a session. The
workflow was not started by a `pull_request` event. The leg that failed did so in a step before
the emulator and before verify: a leg whose scenario fails was not seen. The summaries of these
runs have no findings counts: the client the actions installed was the released one, which does
not count them. Of the first review's fixes, only two were seen on GitHub: the one result written after
the comment is posted, and a leg left out of `legs`. The run after the second review's fixes named
every leg, so what those fixes change was not seen. Between the first two runs,
one more run of the same workflow was started with a wrong value for its commit input and was
cancelled within seconds, before any job did work. The comment these runs changed belongs to a
pull request whose own proof run had written it.

## Environment

| Item | Value |
| --- | --- |
| Repository under test | The public test repository of the earlier records ([pull-request-command](2026-12-26-pull-request-command.md)). |
| Workflow | Started by hand (`workflow_dispatch`), with the pull request's number and commit as inputs. Its three Tapdance steps (`actions/android-emulator`, `actions/verify`, `actions/comment`) named the actions of the branch `feat/testers-at-once`: before its review fixes in the first two runs, after the first review's fixes in the next two, after the second review's in the fifth. The pull request and its commit were the same in the first four. |
| Runners | GitHub-hosted `ubuntu-latest`, one per leg and one for the last job. |
| Devices | One Android emulator per leg, made by `actions/android-emulator` on the leg's own runner: Pixel 8 profile, API 34. |
| Tapdance client | `tapdance-cli` 0.15.0 from npm, installed by the actions. |
| Scenarios | The Android demo's sign-in scenario, once per leg, each under a name of its own ("Persona <leg>"). |

## What ran

### Three legs, all green

Run: https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52271867841

1. ✅ A job matrix of three legs, named `new-and-in-a-hurry`, `reads-and-goes-back` and
   `on-the-move`. The three started within two seconds of each other (10:03:23, 10:03:23 and
   10:03:25 UTC) and ended at 10:07:29, 10:07:36 and 10:08:17, all green.
2. ✅ The last job, `result`, ran from 10:08:24 to 10:08:41, green.
3. ✅ The artifacts of the run: `tapdance-proof-new-and-in-a-hurry`, `tapdance-proof-on-the-move`
   and `tapdance-proof-reads-and-goes-back`, about 86 kB each, and `tapdance-summary`, about 5 kB.

The whole run took 5 minutes 25 seconds from its start to its end, and 5 minutes 18 seconds from
the first leg's start.

4. ✅ The `result` job changed the pull request's one proof comment in place at 10:08:37 UTC: one
   comment, not three. Its head:

   ```text
   ## Tapdance proof: PASS
   3 scenarios: 0 failed · 0 unsure · 3 passed · commit 39e847fd1bcc
   | `Persona new-and-in-a-hurry` | PASS | `Pixel 8 (Android API 34)` | 148.0 s | finished |
   | `Persona reads-and-goes-back` | PASS | `Pixel 8 (Android API 34)` | 175.7 s | finished |
   | `Persona on-the-move` | PASS | `Pixel 8 (Android API 34)` | 151.8 s | finished |
   ```

   Under it, one section per run with its checkpoint (`signed in`, step 8) and its checks table:
   `crashes`, `fault_logs` and `accessibility` PASS; `frames`, `log_secrets`, `password_fields` and
   `build_declarations` INFO. The three rows were told apart only because each leg's scenario had
   a name of its own: a row does not name its leg.

### One leg made to fail before its verify step

Run: https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52273947058 , the same
workflow, with an input that names the leg `on-the-move`: that leg then runs a step that exits 1
before the emulator and before verify.

1. ✅ The three legs started at 10:16:05 UTC. `on-the-move` failed at 10:16:17. The other two went
   on and ended green at 10:20:16 and 10:20:33: the failed leg did not stop them
   (`fail-fast: false`).
2. ✅ The `result` job ran from 10:20:54 to 10:21:19, green. The workflow run as a whole is red,
   because of the failed leg's job.
3. ✅ The artifacts of the run: `tapdance-proof-new-and-in-a-hurry`,
   `tapdance-proof-reads-and-goes-back` and `tapdance-summary`. The failed leg left no artifact.
4. ✅ The comment, changed in place at 10:21:15:

   ```text
   ## Tapdance proof: NO RESULT
   3 scenarios: 1 no result · 0 failed · 0 unsure · 2 passed · commit 39e847fd1bcc
   | `on-the-move` | NO RESULT | | | no report |
   | `Persona new-and-in-a-hurry` | PASS | `Pixel 8 (Android API 34)` | 166.2 s | finished |
   | `Persona reads-and-goes-back` | PASS | `Pixel 8 (Android API 34)` | 158.7 s | finished |
   ```

   and a section for the leg: "`on-the-move`: NO RESULT. This run left no report, so nothing is
   known about it. The log of the workflow run says why."

### The actions after their review fixes

Two runs of the same workflow, with the three actions as they were after the fixes of their first
review, and after them one run with the actions after the fixes of a second review.

All three legs named: [run 52277159615](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52277159615).

1. ✅ The three legs started within 13 seconds of each other (10:36:09, 10:36:09 and 10:36:22 UTC)
   and ended between 10:40:36 and 10:41:19, all green.
2. ✅ The `result` job ran from 10:41:26 to 10:41:41, green. Its log: `Wrote .../comment.md: PASS,
   3 scenarios`; then, after the step that posts the comment, a step named `Write the one result`
   with `Wrote .../summary/summary.html: PASS, 3 runs`; then the upload of the summary's artifact.
   No warning.

One leg left out of `legs`: [run 52278102676](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52278102676).
All three legs ran and uploaded, and the `legs` input of the last job did not name `on-the-move`.

1. ✅ Every job was green, the `result` job too: a comment that says NO RESULT does not fail that
   job. A job fails where a leg's own verify step does.
2. ✅ The `result` job's log has the warning: `1 run folders were downloaded that belong to no leg
   the legs input names: they are not in the comment, which has one run with no result in their
   place`.
3. ✅ The comment, changed in place:

   ```text
   ## Tapdance proof: NO RESULT
   3 scenarios: 1 no result · 0 failed · 0 unsure · 2 passed · commit 39e847fd1bcc
   | `runs of legs not named` | NO RESULT | | | no report |
   | `Persona new-and-in-a-hurry` | PASS | `Pixel 8 (Android API 34)` | 147.4 s | finished |
   | `Persona reads-and-goes-back` | PASS | `Pixel 8 (Android API 34)` | 175.6 s | finished |
   ```

4. ✅ The step `Write the one result` wrote `summary.html: NO RESULT, 3 runs, 1 with no report`.
5. ⚠️ The log line of the step that writes the comment says `Wrote .../comment.md: UNSURE, 3
   scenarios, 1 with no result`, where the comment's own heading says NO RESULT. That line is
   `tapdance proof comment`'s, for every comment with a run that left no report; the actions do
   not change it.

After the fixes of the second review, all three legs named: [run 52284857117](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52284857117).
Every job was green. The `result` job's log has `Wrote .../comment.md: PASS, 3 scenarios` and, in
the step `Write the one result`, `Wrote .../summary/summary.html: PASS, 3 runs`; no warning. So the
four fixes of the second review ran once on GitHub, on the path where every leg is named; what
each of them changes was not seen there ([not seen](#not-seen)).

## Not seen

- A `pull_request` event starting the workflow.
- A live agent session in a leg.
- A leg whose verify step itself fails (a FAIL row), and a failed leg run again.
- Findings counted in the summary: the counts are in no release yet.
- Of the first review's fixes: a leg named twice, a leg's name over 64 characters, a file over the
  size cap and a link in a leg's folder. These are unit-tested only.
- What the second review's fixes change, unit-tested only, since the one run after them named
  every leg: runs of a leg named
  `base` that `legs` leaves out are counted like any other leg's; the count of a run's findings
  follows no link at the run's folder, at its `report.json` or at a replay's folder; a link named
  as a run's folder in a leg's folder is not read; and a `legs` of only spaces and empty lines
  does not fail the step that writes the one result.
- A private repository, a Tapdance Cloud device, more than three legs.

## Result

Three legs of a job matrix ran at the same time on three runners, each with an emulator of its
own, each uploaded an artifact of its own, and the last job wrote one comment for all three and
uploaded one result. With one leg failed before its verify step, the other two finished, and the
comment was NO RESULT with a row named by the leg that left nothing, not PASS. After the review
fixes, the one result was written after the comment was posted, and a leg that ran and was left
out of `legs` gave a warning and a comment that was NO RESULT, not PASS, with every job green.
After the second review's fixes, three named legs were green once more, with no warning.
