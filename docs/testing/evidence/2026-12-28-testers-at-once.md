# Evidence: three testers at once as a job matrix on GitHub — 2026-12-28

Real, on GitHub: two workflow runs in the public test repository of the earlier records, started by
hand. In the first, three legs of a job matrix ran at the same time, each on a GitHub-hosted runner
with an Android emulator of its own, a last job read all three, and all four jobs ended green. In
the second, one leg was made to fail before its verify step: the other two finished, and the one
comment said NO RESULT with a row for the leg that left nothing.

**What this is not.** No agent ran: each leg replayed a scenario file, which is not a session. The
workflow was not started by a `pull_request` event. The leg that failed did so in a step before
the emulator and before verify: a leg whose scenario fails was not seen. The summaries of these
runs have no findings counts: the client the actions installed was the released one, which does
not count them. The actions were the ones before the fixes of their review. Between the two runs,
one more run of the same workflow was started with a wrong value for its commit input and was
cancelled within seconds, before any job did work. The comment these runs changed belongs to a
pull request whose own proof run had written it.

## Environment

| Item | Value |
| --- | --- |
| Repository under test | The public test repository of the earlier records ([pull-request-command](2026-12-26-pull-request-command.md)). |
| Workflow | Started by hand (`workflow_dispatch`), with the pull request's number and commit as inputs. Its three Tapdance steps (`actions/android-emulator`, `actions/verify`, `actions/comment`) named the actions of the branch `feat/testers-at-once` before its review fixes. |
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

The whole run took 5 minutes 18 seconds.

4. ✅ The `result` job changed the pull request's one proof comment in place at 10:08:37 UTC: one
   comment, not three. Its head, with the commit's id left out here:

   ```text
   ## Tapdance proof: PASS
   3 scenarios: 0 failed · 0 unsure · 3 passed · commit <the pull request's commit>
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
   3 scenarios: 1 no result · 0 failed · 0 unsure · 2 passed · commit <the pull request's commit>
   | `on-the-move` | NO RESULT | | | no report |
   | `Persona new-and-in-a-hurry` | PASS | `Pixel 8 (Android API 34)` | 166.2 s | finished |
   | `Persona reads-and-goes-back` | PASS | `Pixel 8 (Android API 34)` | 158.7 s | finished |
   ```

   and a section for the leg: "`on-the-move`: NO RESULT. This run left no report, so nothing is
   known about it. The log of the workflow run says why."

### The actions after their review fixes

Not recorded yet. This section is for a run with the actions of the branch after the fixes of
their review.

## Not seen

- A `pull_request` event starting the workflow.
- A live agent session in a leg.
- A leg whose verify step itself fails (a FAIL row), and a failed leg run again.
- Findings counted in the summary: the counts are in no release yet.
- The actions after the review fixes of their branch: a leg whose name is not in `legs`, a leg
  named twice, a name that is refused.
- A private repository, a Tapdance Cloud device, more than three legs.

## Result

Three legs of a job matrix ran at the same time on three runners, each with an emulator of its
own, each uploaded an artifact of its own, and the last job wrote one comment for all three and
uploaded one result. With one leg failed before its verify step, the other two finished, and the
comment was NO RESULT with a row named by the leg that left nothing, not PASS.
