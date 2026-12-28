# Evidence: the tester types and the personas, measured — 2026-12-28

Three things, in this order, all on one Mac with its local worker, on emulators and simulators.

1. **Round 1.** Each of the eleven built-in tester types' briefs was followed once on an Android
   emulator, against the Android demo app with the patches of `examples/android-demo/breaks`
   planted in it. What each session reported was sorted against the list of the patches.
2. **Round 2.** Seven more sessions after the briefs were reworded: four types on the demo app
   with no patch, to see what they report there, and three types again on the planted build.
3. **The personas, from one sentence.** One agent got the sentence "Test my app the way each
   Tapdance persona would, and give me one result." It planned thirteen sessions, seven on Android
   and six on iOS, and `tapdance proof summary` read their thirteen run folders into one result.

**What this is not.**

- **One small demo app.** A sign-in form on one screen: no list, no detail screen, no step that
  loads, no saved data, no permission request, no link into the app. Most lines of the missions
  that need such a screen were not tried, and no brief ran against any other app.
- **One run per cell.** Each type and build was followed once (three types twice, with a
  different brief the second time). Nothing here is a rate: a type that reported a patch once can
  miss it the next time.
- **The patches match the briefs.** Each patch was written to put into the app one thing a type's
  list of findings names. That a type reports the patch planted for it is the easy case.
- **The sessions ran on a cheaper model** than the agent that planned and scored. Nothing was
  measured with another model.
- **Findings are claims.** No finding was proven by a replay (`reproduced` is 0 everywhere). The
  scoring of rounds 1 and 2 was done by one more agent, from the sessions' reports and the list of
  patches alone: nobody repeated a session's steps to check a finding.
- **The verdicts did not come from the findings.** Every FAIL below was decided by the
  accessibility audit of the checkpoints, and a finding changes no verdict: the six iOS runs
  passed with 36 findings filed in them.
- **In rounds 1 and 2 the session's project folder held the app's source** as built, with the
  patches applied (no patch file and no list of them, but for the one diff the session of
  `the-change` was given as its change). One session of round 1 printed that source before it
  tested, against its brief.
- The client was built from this repository, not installed from npm. Every session used the
  command line: no MCP tool was called. Nothing went through a worker guard or a remote host.
- On iOS a tester type was followed only as a part of a persona: eight of the eleven, not
  `interrupted`, `offline` or `the-change`. Nothing on iOS was sorted against the planted patches,
  and the personas run was not sorted against them on Android either.

## Environment

| | |
| --- | --- |
| Tapdance | Built from this repository after release 0.15.0; it prints `0.15.0` as its version. Round 1: before seven lines of the briefs were reworded. Round 2 and the personas: after, with the tester type files, the persona files and the code that builds a brief the same as they are in this change |
| Machine | One Mac, its local worker |
| Devices | Android emulators: Pixel 8, API 34, two at a time. iOS simulator: iPhone 16, iOS 26.5, one. Every lease was released |
| Apps | `examples/android-demo` and `examples/ios-demo` (`dev.tapdance.demo` on both), built three ways: as they are; with every patch of `breaks/planted-set.txt` applied (14 on Android, 13 on iOS); and, on Android, with `breaks/enter-signs-in.patch` alone |
| Client | The command line, in each session |
| Sessions | An agent in a separate session each, with a session id of its own |

## Round 1: eleven types on the planted Android build

Each session got its brief (`tapdance tester show <type> --app dev.tapdance.demo --platform
android`), the build, and a project folder: the app's source as built, its scenario file, and a
page with the test account and the sign-in rule. The session of `the-change` got the build with
`enter-signs-in` alone and that patch as the diff of the change under test; the other ten got the
build with the planted set. Two sessions ran at a time, each on an emulator of its own. Eleven
sessions finished and released their device, in about 22 minutes in all.

How a report was sorted, against the row of each patch in
[the Android demo's table](../../../examples/android-demo/README.md#builds-broken-on-purpose):

- **Reported:** a finding the session lists describes the patch's effect, whether or not the
  session added it to the run with `tapdance finding add` (a finding outside its type's lists was
  often listed and not added).
- **Partly:** the session named the effect but not as a finding (under its problems with the
  brief or the lines it did not try, or only through the replay's verdict), or it described a
  neighbouring effect.
- **Missed:** a patch planted for this type that the report does not name.
- **Already in the app:** a finding that is real in the app without any patch.
- **Not a bug:** a thing the session reported that is neither.

| Tester type | Minutes | Findings listed (added to the run) | Planted for it: reported | Other patches reported | Partly | Already in the app | Not a bug | Replay |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `first-run` | 3 | 6 (6) | 1 of 1 | 4 | 0 | 1 | 0 | FAIL |
| `reads-everything` | 4 | 12 (8) | 2 of 2 | 9 | 0 | 0 | 1 | FAIL |
| `interrupted` | 3 | 7 (4) | 0 of 1 | 5 | 0 | 3 | 0 | FAIL |
| `in-a-hurry` | 2 | 2 (2) | 1 of 1 | 1 | 6 | 0 | 1 | FAIL |
| `accessibility-by-tree` | 2 | 9 (6) | 2 of 2 | 6 | 0 | 2 | 0 | FAIL |
| `odd-input` | 3 | 8 (8) | 2 of 2 | 2 | 5 | 2 | 0 | FAIL |
| `says-no` | 2 | 2 (2) | 1 of 1 | 1 | 1 | 0 | 0 | FAIL |
| `security` | 4 | 4 (4) | 2 of 2 | 1 | 2 | 1 | 0 | FAIL |
| `back-and-forth` | 4 | 7 (7) | 2 of 2 | 6 | 1 | 0 | 1 | FAIL |
| `offline` | 4 | 2 (2) | 1 of 1 | 1 | 0 | 0 | 0 | FAIL |
| `the-change` | 2 | 2 (2) | 1 of 1 | 0 | 0 | 0 | 0 | PASS |

A finding can describe more than one patch, and a patch can be in more than one finding, so the
columns of a row do not add up to its findings.

- **Every one of the 15 patches was reported by at least one session.** `back-does-nothing`,
  `waits-forever-offline` and `clipped-label` were reported only by the type they were planted
  for.
- **Ten of eleven types reported every patch planted for them.** The one miss: `interrupted` did
  not report `forgets-email-on-return`. Its report says Home and a return kept the typed email.
  `back-and-forth` and `offline` saw the email lost only after 6 to 8 seconds away, and
  `back-and-forth` noted that a quick return kept it; the `interrupted` session came back at once.
- **Three things reported were not bugs:** the title hardly growing at the largest text size
  (`reads-everything`, which itself suspected the platform's scaling), Enter in the Password field
  not signing in (`in-a-hurry`, which named it under its problems with the brief and not as a
  finding; that build has no such change), and the welcome line staying after Sign out
  (`back-and-forth`: real, but a side effect of two patches together, not a listed effect).
- **The ten FAIL verdicts were decided by the accessibility audit**, on the button with no label
  that `unlabelled-button` plants; every step of those replays passed. The build of `the-change`
  has no such button, and its replay has no `expect_*` step, so its PASS says nothing about its two
  findings.

What weakens these numbers, from the scoring's own notes:

- Some patches counted as reported are a clause inside a finding about another patch. The
  scoring's note counts four and names three: `refusal-clears-email` in `reads-everything` and
  in `accessibility-by-tree`, and `sign-out-keeps-password` in `interrupted`. Under a stricter
  rule they are partly. None of the three is a patch planted for the type that reported it.
- `unlabelled-button` is partly for `in-a-hurry`, `says-no`, `security` and `back-and-forth` only
  because the replay's verdict names the button; none of the four filed it as a finding.
- The long email cut from the welcome line (`odd-input`) is counted partly for `clipped-label`. It
  is probably the same fixed height, but not the listed effect, and was not checked against the
  source.
- What is counted as already in the app was judged from the reports, without reading the source:
  no state kept across a restart, no scrolling in landscape, fields 45 dp high, a filled field
  showing only its value, and the app's card readable in the app switcher.
- The sessions were asked to stay within about 50 calls on the device, reads included. Five went
  over it (57 to 80 calls). That limit was the measurement's, not a brief's.

**What the sessions said about the briefs, and what was changed.** Seven lines were reworded after
this round and are in the briefs now: `wait_for` has a line of its own (its name stood as a stray
word at the end of the swipe line, which three sessions named); the line on the replay says that a
check about something else can decide the verdict; a control with neither text nor id is tapped at
a point and is itself worth a finding (two sessions could not name the button in a scenario);
`interrupted` stays away about 5 seconds; `in-a-hurry` closes a hint the quickest way that does
not agree to something (the first way offered was a Yes); and `odd-input` says what a kind of
value is. Named and not changed: the brief gives no path option for a screenshot; turning the
device and swiping the app away are no scenario steps, so a replay does not repeat them; and a
type's list of findings has no line for a plain fault outside the type (a typo, a readable
password).

**Seen once and not again.** In the session of `the-change`, typing into the password field
answered `DEVICE_ERROR` with `The field reads ""`. Three later tries did not reproduce it.

## Round 2: the app with no patch, and three types again

Seven sessions, set up as in round 1, with the client that prints the reworded briefs. Two ran at
a time. All seven finished and released their device, in about 21 minutes in all.

### Four types on the app with no patch

| Tester type | Minutes | Findings added to the run | Describe a planted effect | Already in the app | Not a bug | Cannot tell |
| --- | --- | --- | --- | --- | --- | --- |
| `reads-everything` | 3 | 1 | 0 | 0 | 0 | 1 |
| `accessibility-by-tree` | 3 | 2 | 0 | 1 | 1 | 0 |
| `odd-input` | 5 | 3 | 0 | 3 | 0 | 0 |
| `interrupted` | 5 | 3 | 0 | 2 | 1 | 0 |

- **No session reported the effect of a planted patch on the app that has none.**
- Of the 9 findings, 6 were sorted as real and already in the app: the two fields' 45 dp touch
  target, an email with two `@`, one ending in a dot and one with spaces around it all accepted,
  and a turn of the device emptying the form and removing the result line.
- 2 were sorted as not a bug: a filled field "loses its label" (the name is a hint that stays in
  the UI tree as the placeholder), and the typed email lost after the app was swiped away (the
  process was ended, and a half-filled sign-in form is no draft).
- 1 could not be sorted: the top bar's title keeping its size at the largest text size.

### Three types again on the planted build

| Tester type | Minutes | Findings added to the run | Planted for it: reported | Patches reported in all | Partly | Already in the app | Cannot tell |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `interrupted` | 6 | 3 | 1 of 1 | 5 | 1 | 1 | 1 |
| `in-a-hurry` | 4 | 3 | 1 of 1 | 8 | 0 | 0 | 2 |
| `security` | 3 | 3 | 2 of 2 | 2 | 0 | 0 | 1 |

- **Each of the three reported every patch planted for it.**
- `interrupted` reported `forgets-email-on-return`, which it had missed in round 1. Its report
  says "Home 5 s and back": the reworded line.
- `in-a-hurry` tapped the button with no text and no id at a point, as the reworded line says,
  and filed it as a finding.
- **The eight of `in-a-hurry` are not a like-for-like gain on round 1** (2 reported, 6 partly).
  It added three to the run as findings (the double welcome, the question that comes back, the
  button with no label) and listed five as seen and outside its lists of findings. In round 1 it
  had named such things under its problems with the brief, where they were counted partly.
  `interrupted` added one of its five to the run and listed four as seen and not counted.

What weakens these numbers, from the scoring's own notes:

- `in-a-hurry` reports that a tap on the button with no label "does nothing visible", so it
  missed that the button empties both fields (they may have been empty then). It gives 1.7 to 2
  seconds for the question's return, where the patch says three.
- The `interrupted` session on the app with no patch does not say how long it stayed away after
  Home, so whether it waited about 5 seconds cannot be read from its report.
- `asks-again` is partly for `interrupted` on a doubt: the question came back after Yes and a
  turn of the device, which is the turn's loss of state acting on a planted element. It could as
  well be left out.
- The 45 dp touch target, the email ending in a dot and the email with spaces around it are
  counted as already in the app on the sessions' own evidence and the app's lax sign-in rule; the
  description of the app the scoring had does not list them word for word.
- If a placeholder is held to be no label, the "loses its label" finding moves from not a bug to
  already in the app.

**Lines of a brief that a report shows were followed.** `reads-everything`, on the app with no
patch: "First screen at the default text size (large); then light and extra-extra-extra-large"
(the screenshot before the device variant is set), and under its inputs the project's test account
and "one made-up long address" at an example domain (input the brief does not give). `interrupted`,
on the planted build: Home, 5 seconds, and a return by a launch with no relaunch.

**What the sessions said about the briefs.** Recorded, with no brief changed:

- `reads-everything`: "Go through the app's main task and its settings" where the app has no
  settings screen.
- `interrupted` (both sessions): whether a half-filled sign-in form counts as a draft that is
  lost; no word for when no on-screen keyboard appears for "once with the keyboard open"; and the
  brief's 45 steps is another unit than a limit on device calls.
- `accessibility-by-tree`: "Check that a text field keeps a label once it is filled" does not say
  whether a placeholder, shown only with `--json`, counts as a label.
- `in-a-hurry`: its four kinds of finding leave out the plain faults it saw (an error at launch,
  an error bar with no text, a readable password), so it did not add them.
- `odd-input`: a filled field can no longer be named by its label and a scenario's `type_text`
  takes no point, so its replay started the app new between values; and about 50 device calls are
  too few for every kind of value in two fields.
- Four sessions: the brief's run folder (`runs/tester-<name>`) differed from the folder their task
  told them to write into. That rule was the measurement's, not a brief's.

## The personas, from one sentence

One agent was given the sentence above, this repository's README and `docs/` folder, the client,
and a project folder: an Android build and an iOS simulator build of the demo app, each with its
planted set, and a page that names the app's id, the test account, the sign-in rule, that no
change is under review, and that the machine runs two Android emulators and one iOS simulator at a
time. It was given nothing else, and it wrote a plan before any device was used.

### The plan

Thirteen sessions: the seven built-in personas on Android and six of them on iOS (`on-the-move`
runs on Android only). What the plan told each session, beyond "print your brief and follow it":

- Its own session id, `persona-<name>-<platform>`, set as `TAPDANCE_SESSION_ID` for every command.
- The command line only, and `tapdance persona show <name> --app dev.tapdance.demo --platform
  <platform>` for the brief.
- `tapdance device lease --platform <platform> --device <model> --wait 330`, and to ask again
  after `NO_CAPACITY` or `TIMEOUT`.
- Not the brief's file names, because the same persona runs on both platforms in one project: the
  scenario file `persona-<name>-<platform>.scenario.yaml` and the run folder
  `runs/persona-<name>-<platform>`.

Then one command over all thirteen folders:
`tapdance proof summary runs/persona-<name>-<platform> ... --out runs/summary-personas`.

### What ran

Each session ran as the plan wrote it, three at a time: two on Android emulators and one on the
iOS simulator. Thirteen of thirteen finished and released their device, in about 55 minutes in
all. No lease was refused with `LEASE_ALREADY_HELD` and no two sessions shared a device. Whether a
lease waited in the queue was not recorded. A last agent ran the one command, read the summary and
the runs' files, opened the checkpoint pictures and wrote one result page for the owner.

**The one result: FAIL.** 7 runs failed (all Android), 6 passed (all iOS), none unsure, none with
no report. From `summary.json`:

| Run folder | Device | Verdict | Decided by Tapdance | Claimed by the agent, with evidence | How each type ended |
| --- | --- | --- | --- | --- | --- |
| `persona-new-and-in-a-hurry-android` | Pixel 8 (Android API 34) | FAIL | 9 | 11 | `first-run` finished; `in-a-hurry` finished |
| `persona-new-and-says-no-android` | Pixel 8 (Android API 34) | FAIL | 9 | 6 | `first-run` finished; `says-no` finished |
| `persona-new-with-a-screen-reader-android` | Pixel 8 (Android API 34) | FAIL | 9 | 9 | `first-run` finished; `accessibility-by-tree` finished |
| `persona-reads-and-goes-back-android` | Pixel 8 (Android API 34) | FAIL | 8 | 10 | `reads-everything` finished; `back-and-forth` finished |
| `persona-on-the-move-android` | Pixel 8 (Android API 34) | FAIL | 9 | 7 | `interrupted` finished; `offline` finished |
| `persona-checks-a-change-android` | Pixel 8 (Android API 34) | FAIL | 12 | 11 | `the-change` not tried; `odd-input` finished, over its 60 steps (about 79); `back-and-forth` finished |
| `persona-tries-to-get-in-android` | Pixel 8 (Android API 34) | FAIL | 11 | 5 | `says-no` finished; `security` finished |
| `persona-new-and-in-a-hurry-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 5 | `first-run` finished; `in-a-hurry` finished |
| `persona-new-and-says-no-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 3 | `first-run` finished; `says-no` finished |
| `persona-new-with-a-screen-reader-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 7 | `first-run` finished; `accessibility-by-tree` finished |
| `persona-reads-and-goes-back-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 8 | `reads-everything` finished; `back-and-forth` finished |
| `persona-checks-a-change-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 8 | `the-change` not tried; `odd-input` out of budget; `back-and-forth` finished |
| `persona-tries-to-get-in-ios` | iPhone 16 (iOS 26.5) | PASS | 0 | 5 | `says-no` finished; `security` finished |
| **All 13** | | **FAIL** | **67** | **95** | |

Every row ended `finished`, with 0 findings claimed without evidence and 0 reproduced by a
replay. The last column is from the sessions' reports.

- **Why the Android runs failed:** the accessibility audit, and nothing else. The button the
  planted set adds has no label on Android: 67 audit errors, the same button at each checkpoint.
  Every replay step passed, with no crash and no fault line in the log.
- **Why the iOS runs passed:** the same button has a name there, the icon's (`xmark.circle`), so
  the audit has no error. The replays repeat actions and check nothing on the screen.
- **The 95 findings** were filed with `tapdance finding add`, each with a checkpoint, so each got
  the evidence label `screenshot`. The last agent merged them into 27. It opened the pictures: for
  8 findings the checkpoint's picture does not show what is claimed (a turned device, no network,
  the largest text size: states a replay does not repeat), and one finding has no picture that
  shows it at all (a password said to be in the iOS app's preferences file, read from a pulled
  file that the session then deleted).
- **Both sessions of `checks-a-change` left `the-change` out**, noted as not tried, because the
  project's page says that no change is under review, and went on with the other two types.

The 27 merged findings, in short: the password shown as typed and kept after Sign out; the app's
card in the app switcher showing email and password (Android); the news question back after No;
signed out and asked again after a restart; welcome lines doubled, stale or left after Sign out; a
refused sign-in with a red bar and no words, and with the Email field emptied; the error shown
before anything was typed; the email lost after Home and a return, after the app was swiped away
and after a turn of the device; the message line off screen in landscape; "Signing in..." staying
with no network (Android); Enter not signing in; Back doing nothing on the first screen (Android);
the button with no label, or named by its icon; a filled field with no label; small touch targets;
texts cut off or not growing at the largest text size; the misspelt heading; a lax email rule; a
long email cut off in the welcome line; and no way to make an account. The list was not sorted
against the planted patches.

### What was not covered

- `on-the-move` on iOS: its type `offline` is for Android only.
- `the-change`, in both sessions of `checks-a-change`.
- Every line that needs a screen the app does not have: lists, detail screens, steps that load,
  settings, tours. No system permission dialog appeared.
- `odd-input`: a value of only spaces could not be typed from a shell, and on iOS not every kind
  of value was tried in the password field.
- A screen reader's reading order, and colour contrast.
- The last agent took the device releases from the sessions' reports and did not check them with
  a command.
- Some sessions may have gone past the limit of device commands their task set
  (`reads-and-goes-back` on Android very likely).

### What the planning agent said the docs lacked

1. Whether "each persona" means each persona once, or once on every platform of the app.
2. The same persona on Android and on iOS in one project writes the same files, and the docs gave
   no way to do both.
3. A brief does not mention a session id: that is only in
   [personas](../../personas.md#several-at-once-on-one-machine).
4. Status lines it read as wrong for its client: that `tries-to-get-in` is in no release and that
   six personas were listed, and that the count of findings in a summary is not in release 0.15.0.
   Those lines are about the release on npm and are true of it. Its client was built from this
   repository after that release, has both, and prints `0.15.0` too.
5. Nothing says what `checks-a-change` does when no change is under review.
6. The security lines tell the agent to list links and screens from the project's code, and say
   nothing for a project that holds only builds.
7. No advice for many sessions waiting for few devices, and no time for a run of every persona.

Points 1, 2, 4, 5 and 7 are answered in [personas](../../personas.md#several-at-once-on-one-machine)
with this change. Points 3 and 6 are lines of a brief, and no brief was changed.

### What the sessions said about the briefs and the tools

Recorded as the sessions reported them, each seen in one session unless it says otherwise, and not
checked again:

- `first-run` does not say how to answer a question of the app's own, such as "Send me news?"
  (five sessions; some answered Yes, some No).
- A plain fault outside a type's list of findings has no place (three sessions): some filed it and
  said so, some left it out.
- Whether clearing the app's data, or a call that failed, is a step.
- A scenario written from the steps taken can fail in the replay where the session had turned the
  device or ended the app, which are no scenario steps. A point read at the largest text size, or
  with the news question on the screen, was another point in the replay: in one replay a tap meant
  for the button with no label hit Sign in.
- On the iOS simulator `tapdance ui key dismiss_keyboard` answered `NOT_SUPPORTED` (two sessions),
  and `tapdance ui key back` on the one screen answered `DEVICE_ERROR` with "The back swipe
  changed nothing" (two sessions quote the error; a third said the brief does not say what
  applies on iOS, where a first screen has no Back).
- The first `tapdance app clear` on a newly leased iOS simulator failed and worked on the second
  try (three sessions; two of them quote a timeout).
- `tapdance ui type` refuses a value of only spaces (two sessions).
- On Android, `tapdance ui tap --text "No"` tapped a notification in the status bar where no
  element matched exactly, and a launch once answered `DEVICE_ERROR` ("Could not read process
  state") and worked when asked again.
- A finding about a pulled file was added without `--checkpoint`: it took the run's last
  checkpoint, and so got the evidence label `screenshot`.
- A tap by ref on the iOS button named by its icon was refused as covered by another element, and
  a tap by id worked.

## To run it again

```bash
# The app with the planted set, in a copy outside the repository (the demo's README has the lines):
cp -R examples/android-demo /tmp/android-demo-planted && cd /tmp/android-demo-planted
while read -r patch; do git apply -p3 "breaks/$patch"; done < breaks/planted-set.txt
./build.sh

# One session of a tester type, with a session id of its own:
export TAPDANCE_SESSION_ID=tester-first-run
tapdance tester show first-run --app dev.tapdance.demo --platform android

# One session of a persona on one platform:
export TAPDANCE_SESSION_ID=persona-new-and-in-a-hurry-android
tapdance persona show new-and-in-a-hurry --app dev.tapdance.demo --platform android

# One result for the sessions that are done:
tapdance proof summary runs/persona-new-and-in-a-hurry-android runs/persona-new-and-in-a-hurry-ios --out runs/summary-personas
```

Give each session only what its brief prints, the build and the project's test account. Sort the
reports against the tables of `examples/android-demo/README.md` and `examples/ios-demo/README.md`.

## Not seen

- A brief followed with the client from npm, or one an agent got from the MCP tools.
- A tester type's own brief on iOS, and any sorting of iOS reports against the planted patches.
- The same type and build more than once with the same brief.
- A session that ended stuck, a session that left no run folder, and a row of the summary that is
  not `finished`.
- A finding without evidence, a finding reproduced by a replay, and a count the summary refused.
- More than three sessions at a time, a session that waited in the lease queue, and several
  sessions on one MCP server.
- An app other than the two demo apps.

## Result

On one small demo app, with one run per cell: each of the eleven built-in tester types' briefs was
followed to its end on an Android emulator, and every one of the 15 planted patches was reported
by at least one session. Ten of eleven types reported every patch planted for them; `interrupted`
missed one, and reported it in a second session after its line was reworded. Four types on the
app with no patch reported no planted effect. Thirteen sessions planned by one agent from one
sentence, seven personas on Android and six on iOS, each ended with a run folder and a released
device, and `tapdance proof summary` read the thirteen folders into one verdict, FAIL, with 67
findings decided by Tapdance and 95 claimed by the agents counted. The verdicts were decided by
the accessibility audit and not by the findings, and no finding was proven by a replay.
