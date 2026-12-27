# Evidence: four tester type briefs followed on an Android emulator — 2026-12-27

An agent in a separate session, from a shell, given only the brief and the tool, followed four
tester type briefs on the Android demo app, in two rounds on the same day and the same host. First
round: the built-in types `reads-everything` and `odd-input`. Second round, with the brief as the
first round's fixes left it: the built-in type `offline`, and a project's own type on the device
variant `high-contrast`. The brief was the text
`tapdance tester show <name> --app dev.tapdance.demo --platform android` printed.

**What these sessions are not.** One emulator model on one Mac, one small demo app, and the
shell path only: the MCP tools `list_tester_types` and `get_tester_brief` and the session's
`session.scenario.yaml` were not used. Three of the ten built-in types; `interrupted` and the
other six were not followed. iOS was not run. A session that an agent reports as finished says
that the brief could be followed, not that the app has no other faults. Nothing here is in a
release.

**Each round is a record of the brief before the fixes it led to.** In the first round the agent
had to read `--help` or guess in three places, listed under "Where the brief was not enough". The
brief was changed after it (the tools list, the scenario example, the checkpoint step, the
`odd-input` type and more), and the second round followed that changed brief. The second round
found smaller gaps, listed in its own section; the brief was changed again after it, and the brief
as it is now has not been followed on a device.

## Environment

| | |
| --- | --- |
| Tapdance | First round: the CLI built from the branch `feat/tester-types` before the fixes that followed it, and before the branch was rebased onto `main`. Second round: the CLI built from the branch after the first fixes and its rebase onto `main` |
| Machine | A Mac, its local worker |
| Device | Android emulator: Pixel 8, API 34 |
| App | `examples/android-demo` |
| Lease | First round: one lease for both sessions, released at the end. Second round: one lease for each session, one at a time, each released as its brief ends. Nothing held after either round |

## First round: `reads-everything`

- How it ended: finished, as the agent reported it; 10 steps, about 2 minutes.
- The device variant (`light-largest`): the text size read `large` before; the agent set the
  light appearance and the largest text size; after the put-back the text size read `large` again.
  The appearance has no read.
- The replay of the scenario the agent wrote: PASS ("0 failed, 0 unsure, 14 passed").
- One finding added with `tapdance finding add`: "Top bar title does not grow with the text size",
  claimed by the agent, evidence label `screenshot`, checkpoint "sign-in".

## First round: `odd-input`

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

## First round: what the agent could do as the brief was written

The lease, the launch, the device settings of the variant and their put-back, a screenshot with a
note, `tapdance run`, `tapdance finding add` and the release all worked as printed.

## First round: where the brief was not enough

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

## Second round: `offline`

- How it ended: finished, as the agent reported it; 13 device calls, about 1.5 minutes. The agent
  was told to stop at 25 steps and 10 minutes; the brief allows 50 and 20.
- The network: the brief said to read a setting before changing it where it has a read, and did
  not say that `airplane` has none. The read was refused
  (`error [USAGE] setting airplane failed: settings airplane requires a state: on|off.`). The agent
  set it on for the mission and off at the end ("airplane → off").
- The replay of the scenario the agent wrote: PASS ("0 failed, 0 unsure, 20 passed"). The replay
  ran with the network on: a device setting is no scenario step.
- No finding. The demo app has no list, no detail screen and no step that loads, so the mission's
  lines about pulling a list down, opening a detail screen and turning the network on in the
  middle of a load were not tried.

## Second round: a project's own type on `high-contrast`

- The type: a file in the project's `tapdance-testers` folder with `variant: high-contrast`.
  `tapdance tester list` showed it with "project:" and the file's path.
- How it ended: finished, as the agent reported it; 4 steps on the app and 3 setting calls, about
  1 minute.
- The device variant: "High contrast text is off" before and after the put-back, "Text size is
  large" before and after. The appearance has no read; it was set to light, as the brief says.
- The replay: PASS ("0 failed, 0 unsure, 10 passed").
- One finding added with `tapdance finding add`, claimed by the agent, evidence label
  `screenshot`, at a checkpoint. It is about how a button's fill looks against the page, judged by
  eye from the screenshot, not measured.

## Second round: where the brief was not enough

No command written in either brief failed. What the agent still had to find or guess:

- The tools list said a device setting is "read when no value is given". That is not so for every
  setting: `airplane` and `appearance` refuse a call with no value.
- The `offline` mission named "the device setting airplane, value on" with no shell form. The
  agent guessed `tapdance device setting airplane on`, which worked.
- The arguments of a swipe and of a key: `tapdance ui swipe --direction down` came from `--help`;
  `tapdance ui key home` and the scenario steps `swipe: { direction: down }` and
  `press_key: { key: home }` were guesses, and they replayed.
- With a variant, the brief showed a start of the app and then said to set the variant before the
  first step and start the app again. The agent set the variant first and started the app once.
- Whether a device setting call and an install count as steps was not said.
- What to do with a mission line the app has no screen for was not said. The agent skipped them.

The brief was changed for each of these after the round.

## Not seen

The MCP path, iOS, the type `interrupted` and the other six built-in types, a refused read of high
contrast, a session that ended stuck, and the brief as it is after the second round's fixes.
