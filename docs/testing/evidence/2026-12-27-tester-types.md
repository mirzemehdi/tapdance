# Evidence: two tester type briefs followed on an Android emulator — 2026-12-27

An agent in a separate session, from a shell, given only the brief and the tool, followed the
briefs of two built-in tester types on the Android demo app: `reads-everything` and `odd-input`.
The brief was the text `tapdance tester show <name> --app dev.tapdance.demo --platform android`
printed.

**What these sessions are not.** One emulator model on one Mac, one small demo app, and the
shell path only: the MCP tools `list_tester_types` and `get_tester_brief` and the session's
`session.scenario.yaml` were not used. Two of the ten built-in types; `offline`, `interrupted` and
the other six were not followed, and neither was a project's own type. iOS was not run. A session
that an agent reports as finished says that the brief could be followed, not that the app has no
other faults. Nothing here is in a release.

**This record is of the brief before the fixes it led to.** The agent had to read `--help` or
guess in three places, listed under "Where the brief was not enough". The brief was changed after
these sessions (the tools list, the scenario example, the checkpoint step, the `odd-input` type
and more), and the changed brief has not been followed on a device.

## Environment

| | |
| --- | --- |
| Tapdance | The CLI built from the branch `feat/tester-types` before the fixes that followed these sessions, and before it was rebased onto `main` |
| Machine | A Mac, its local worker |
| Device | Android emulator: Pixel 8, API 34 |
| App | `examples/android-demo` |
| Lease | One lease for both sessions, released at the end; nothing held after |

## `reads-everything`

- How it ended: finished, as the agent reported it; 10 steps, about 2 minutes.
- The device variant (`light-largest`): the text size read `large` before; the agent set the
  light appearance and the largest text size; after the put-back the text size read `large` again.
  The appearance has no read.
- The replay of the scenario the agent wrote: PASS ("0 failed, 0 unsure, 14 passed").
- One finding added with `tapdance finding add`: "Top bar title does not grow with the text size",
  claimed by the agent, evidence label `screenshot`, checkpoint "sign-in".

## `odd-input`

- How it ended: out of budget, at 59 of 60 steps.
- Submitted: 17 values and the empty one in the email field, and two values in the password field.
- The replay: FAIL ("1 failed, 112 unsure, 8 passed"). It stopped at the value of one space, so the
  values after it were not replayed.
- No finding added. Seen and not added, because the type did not name it as a finding then:
  `ada@@example.com` and `ada@example.com.` sign in, and spaces around the address are kept in the
  welcome line.
- Two calls that type were refused: one space into a field named by its text
  (`error [USAGE] type failed: fill requires text after selector (use "" to clear the field)`;
  typing it by ref worked), and an emoji into the password field
  (`error [DEVICE_ERROR] type failed: Android fill verification could not confirm masked text value`).

## What the agent could do as the brief was written

The lease, the launch, the device settings of the variant and their put-back, a screenshot with a
note, `tapdance run`, `tapdance finding add` and the release all worked as printed.

## Where the brief was not enough

- Reading every text of a screen needs `tapdance ui inspect --all`; the brief named only
  `tapdance ui inspect`, which lists the controls. The agent found the flag in `--help`.
- The shell syntax of a tap and of typed text (`--text`, `--ref`) was not in the brief; the agent
  read `--help`.
- The arguments of a `checkpoint` step are not in `tapdance run --help`; the agent guessed
  `checkpoint: { name: … }`, which was right.
- Smaller points: numbers, amounts and dates were typed into the email field, since the type did
  not say which field they are for; the budget could not cover every value on two fields and the
  type gave no order; whether the replay counts against the budget was not said; the build's path
  was said to be inside the project, and the build was not.

## Not seen

The MCP path, iOS, the types `offline` and `interrupted` (the two whose missions change a device
setting), a variant other than `light-largest`, a project's own type, a session that ended stuck,
and the brief as it is after the fixes.
