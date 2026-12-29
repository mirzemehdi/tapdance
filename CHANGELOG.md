# Changelog

All notable changes to Tapdance are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Until 1.0, minor versions may change command flags,
config keys and MCP tool inputs.

What has been proven on real devices is tracked in [STATUS.md](STATUS.md), not here. An entry in this
file means the code exists, not that it has been tested on every platform.

## [Unreleased]

### Changed

- Docs: the record of release 0.17.0 from npm and at its tag
  ([evidence](docs/testing/evidence/2026-12-29-release-0.17.0.md)). With `tapdance-cli` 0.17.0
  from npm, single commands run from a shell on an Android emulator: a plain field named by the
  text it shows and a password field named by its bullets were filled (`Filled 5 chars`,
  `Filled 8 chars`), `tapdance ui key app_switcher` opened the switcher, and
  `tapdance device clipboard get --length` printed the number alone; the briefs were printed with
  the platform in their file names and with the iOS line of `interrupted`. On GitHub, with the
  three actions at `v0.17.0`, three legs of a job matrix passed into one comment and one result.
  STATUS.md says that, and what was still not seen with the released client: anything on iOS, a
  session that followed a brief with the new file names, the MCP tools, the worker guard, and a
  workflow started by a pull request.

## [0.17.0] - 2026-12-29

### Added

- `tapdance device clipboard get --length` (MCP `clipboard` with `length_only: true`; SDK
  `lengthOnly: true` on the clipboard read) answers how many characters the device clipboard holds
  and none of them: the message says the count and the data is `{length}`, with no `text`. An
  agent can check that something is on the clipboard without its content entering the answer. With
  `set` it is a usage error. The built-in `security` type still reads the content, as before. Seen
  from the command line on an Android emulator and an iOS simulator
  ([evidence](docs/testing/evidence/2026-12-28-device-answers.md)); the MCP tool and the SDK
  option are unit-tested with mocked clients only.

### Changed

- Docs: the record of release 0.16.0 from npm and at its tag
  ([evidence](docs/testing/evidence/2026-12-28-release-0.16.0.md)). With `tapdance-cli` 0.16.0
  from npm an agent followed the brief of the persona `tries-to-get-in` once on an Android
  emulator, and `tapdance proof summary` counted that run's findings; on GitHub, with the actions
  of `v0.16.0`, the second verify call of a job used the device the first had kept, and three legs
  of a job matrix passed into one comment and one result. STATUS.md (rows E-10, Y-24, Y-30 and
  Y-32), [personas](docs/personas.md), [tester types](docs/tester-types.md) and ROADMAP.md say
  that, and what was still not seen with the released client: the other six personas and a single
  tester type followed by an agent, iOS, the MCP tools, a finding's replay, and the worker guard's
  session limit on a host. The pull request guide's note on `leg` no longer says the input was
  not run on GitHub.

- A brief printed for a platform names its files by that platform. `tapdance tester show` and
  `tapdance persona show` with `--platform` (MCP `get_tester_brief` and `get_persona_brief` with
  `platform`; SDK `testerBrief` and `personaBrief`) put the platform at the end of the scenario
  file's name and of the run folder's, in every line of the brief that has them:
  `persona-<name>-android.scenario.yaml` and `runs/persona-<name>-android`, and the same with
  `tester-<name>`. One persona or tester type followed on Android and on iOS in one project folder
  therefore writes two files and two run folders, where both sessions were told the same names.
  With no platform given a brief is what it was, also for a type or a persona that runs on one
  platform only; the scenario's own `name` is unchanged. Unit-tested: no session has followed a
  brief with these names ([personas](docs/personas.md#several-at-once-on-one-machine)).

### Fixed

- `tapdance proof comment --out`: the line it prints, `Wrote <file>: <verdict>, ...`, says
  NO RESULT when a run left no report and none failed, as the comment's heading does. It said
  UNSURE. The `--json` output is unchanged: `verdict` is `unsure` there and `noResult` counts the
  runs (unit-tested).
- `tapdance ui type` with a target (MCP `type_text`), the read-back after the fill: a field the
  screen marks as a password field, whose label is made of bullets and which gives no value,
  counts as not readable, like a field whose value is bullets; it was read as `""`, and the type
  failed with `The field reads ""`. That is how agent-device's Android snapshot describes a filled
  password field (read in its code). An empty password field, and a field that is not marked as
  one, are read back as before. When the read-back of a field marked as a password field fails,
  the error's `details` no longer carry the typed text (`details.typed`); other fields keep it. On
  an Android emulator the released client (0.16.0) failed such a fill with `The field reads ""`
  and a client with this change answered `Filled 8 chars`
  ([evidence](docs/testing/evidence/2026-12-28-device-answers.md)). The rest is unit-tested with a
  mocked client only: no device run has shown a read-back that fails on a password field, an empty
  password field, or a secure field on iOS.
- `tapdance ui type` with a target (MCP `type_text`) on Android, the read-back after the fill: a
  field whose text is its label is read as that text. agent-device's Android snapshot gives a
  filled field its text as its label and as its value, `inspect` leaves out a value that repeats
  the label, and the read-back then read the field as `""`: a fill into a field that is found
  again after the fill, by the text it shows or by an id, failed with `The field reads ""`
  although the field held what was typed ([seen on an emulator, with the released client (0.16.0)
  too](docs/testing/evidence/2026-12-28-device-answers.md)). An empty field that shows its hint
  has `""` as its value and still reads `""`, so a fill that did not land still fails, and a
  failed read-back of a field that holds other text says that text. What `tapdance ui inspect`
  (MCP `inspect_screen`) answers is unchanged, and so is iOS. Seen on an Android emulator, the
  released client beside a build with the change: the fill of a field named by the text it shows
  (`Filled 5 chars`, where the released client failed), a fill whose text the field does not show
  failing with `The field reads "ab cd"`, and the element of `ui inspect` still without a `value`
  ([evidence](docs/testing/evidence/2026-12-29-plain-field-readback.md)). A field found again by
  its id, the empty field's `""` and iOS are unit-tested with a mocked client only.
- `tapdance device clipboard set` (MCP `clipboard` with `set`) on an Android image with no shell
  command for the clipboard: the refusal's fix line says that adb cannot write the clipboard
  there, where it said "cannot read or write". The sentence is agent-device's and comes with the
  refused write only: its write goes through adb's shell command, and its read through the input
  helper it sets up on an emulator, so `tapdance device clipboard get` can answer on the same
  image ([seen on an emulator](docs/testing/evidence/2026-12-28-device-answers.md)). A read that
  fails has its own words, as before. Seen on an Android emulator: the fix line of release 0.16.0
  and the new one, and `tapdance device clipboard get --length` answering on the same image
  ([evidence](docs/testing/evidence/2026-12-29-plain-field-readback.md)). The MCP tool is
  unit-tested only.
- `tapdance ui key app_switcher` (MCP `press_key`, and the scenario step) on iOS answers
  `NOT_SUPPORTED` with a hint to press `home` and then launch the app again. It answered "Opened
  app switcher" while the simulator still showed the app
  ([evidence](docs/testing/evidence/2026-12-28-security-type.md)). Android is unchanged. Seen from
  the command line: the refusal on an iPhone 16 simulator, Home and then a launch bringing the app
  back, and the key still opening the switcher on an Android emulator
  ([evidence](docs/testing/evidence/2026-12-28-device-answers.md)); the MCP tool and the scenario
  step are unit-tested. The briefs follow: the key list of every brief marks `app_switcher` as
  Android only, and the built-in type `interrupted` has its app switcher line for Android only
  and, for iOS, a line that presses Home, stays away and starts the app again without a relaunch.
  A brief with no platform prints both, each under its heading (unit-tested: no session has
  followed them).
- On a local iOS simulator, a failed copy of `tapdance device push` to the Files app or into an
  app's container (MCP `push_file`), and of `tapdance device pull --files <name>` (MCP
  `pull_file`), no longer answers with the copy's own words, which name the simulator's folders on
  the host. The answer names the file and the place ("Files › On My iPhone" or the app's
  container) and keeps the error's code, and a file that is not in the Files app is a usage error
  ("… does not exist in Files › On My iPhone"), as a pull from an app's container already was. The
  error an SDK caller gets no longer has Node's `path` and `dest`, which held the same paths; that
  holds for a pull from an app's container too. A push for an app that is not installed fails
  before the copy and answers as before, with the simulator tool's own sentence: in the record's
  run it named the app and not the file, and held no path of the host. On a worker guard, a photo
  the simulator refuses is named by its file name where simctl's words name the guard's staging
  folder, as a path, as a file URL or alone. Seen from the command line on an iPhone 16 simulator,
  where the released client (0.16.0) answered with paths of the host: the pull of a file that is
  not in the Files app, and a push onto a folder's name in an app's container
  ([evidence](docs/testing/evidence/2026-12-28-device-answers.md)). Unit-tested only: a failed
  write into the Files app, the error's `path` and `dest`, and the guard's answer (a mocked
  simctl: simctl's real words for a refused photo were not seen).
- Worker guard: lines of the audit log (`~/.tapdance/worker/audit.log`) are written in the order
  they were issued, each with a time not earlier than the line before it. Two lines issued close
  together could be written the other way round, with their times swapped as well: for example
  `share.stream close` before `share.stream open` when a viewer left at once. No line was lost.
  Each line is now written before the next one is started (unit-tested).

## [0.16.0] - 2026-12-28

### Added

- A built-in tester type `security` (Y-31): a mission your agent follows on your own app, on an
  emulator or a simulator. With nobody signed in it opens each link that opens the app from
  outside it; it reads the clipboard before the sign-in, after it and after a secret was used;
  it signs out and then presses Back, presses Home and returns to the app, and ends the app and
  starts it again; and it reads what the three security checks of the replay reported. On Android
  it also starts each exported activity from outside the app, asks each exported provider for its
  data, reads the files a debuggable build keeps and looks at the app's card in the app switcher
  while a screen shows a secret; on iOS it opens the URL schemes the project declares and reads the app's
  preferences file. It is not a penetration test, it does not test traffic (no proxy, no
  certificate check) or root and jailbreak detection, and a session with no finding is no proof
  that the app is secure. [Tester types](docs/tester-types.md#the-security-type) has the table of
  its lines with their OWASP MASVS groups, and what it leaves out because no call does it.
  Unit-tested. Some of the calls it names were made one by one on an Android emulator and an iOS
  simulator, and one agent followed its brief once on an Android emulator, each before the lines
  it led to; no brief of it was followed on iOS
  ([evidence](docs/testing/evidence/2026-12-28-security-type.md)). Later its brief was followed
  twice more on an Android emulator, and the type was done once on Android and once on iOS as a
  part of the persona `tries-to-get-in`
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)).
- A built-in persona `tries-to-get-in`, made of `says-no` and `security`.
- A tester type's file can hold lines for one platform only: a block `android` or `ios` with
  `mission` lines, `finding` lines or both. `tapdance tester show` and `tapdance persona show`
  (MCP `get_tester_brief`, `get_persona_brief`) print the type's own lines and those of the
  platform asked for, and with no platform both, each under a heading. A project's own type can
  use the blocks; a block for a platform that the type's `platforms` leaves out is refused when
  the file is read. The other ten built-in types print what they printed.
- **`tapdance proof summary` counts what each run found.** A run folder's `findings.json` is
  counted in its row: the findings Tapdance decided, the ones the agent claims with evidence and
  without, and how many a replay in the folder reproduced (by the replay run's own report, as on
  the proof page). `summary.json` has `findings` in a row and the sums beside `verdict`, the page
  shows them, and `summary-message.txt` gets one line. A run with no `findings.json` has no count,
  a file that cannot be counted is said in its row (`findingsRefused`), and no verdict changes.
  For the count, the findings file and a report are read only when they are a file in a folder:
  no link at the run's folder, at a replay's folder or at one of these files is followed, and a
  report over 2 MB is not read.
  SDK: `proofFindings`. Unit-tested with folders written by hand, and read once from the run
  folders of thirteen sessions: 67 findings decided by Tapdance and 95 claimed by the agents with
  evidence, none without and none reproduced
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)).
- **Several testers at once on GitHub, as a job matrix.** `actions/verify` takes `leg`: the leg
  then has a Tapdance session of its own, and so a device of its own, and uploads its runs as the
  artifact `<artifact-name>-<leg>`. `actions/comment` takes `legs`, the names of the legs: it
  downloads every leg's artifact, posts one comment for all of them, where a leg that uploaded
  nothing is NO RESULT and never a pass, and then uploads one result of all the runs
  (`tapdance proof summary`) as the artifact `tapdance-summary`. Runs of a leg that `legs` does
  not name are one run with NO RESULT in the comment and a warning in the log, and a leg named
  twice is refused. With neither input both actions do
  what they did. A new example, `examples/workflows/testers-at-once.yml`, replays three saved
  persona sessions, each on its runner's own emulator
  ([guide](docs/guides/pull-request-proof.md#several-testers-at-once)). It runs no agent: a live
  session is a step of your own. Unit-tested (the files as text, the scripts with fake
  commands), and run five times on GitHub: three legs at once on three runners, all passed; one
  leg made to fail, which was a NO RESULT row of the one comment; after the fixes of its
  review, three legs green again and a leg left out of `legs`, which gave a warning and NO RESULT;
  and, after a second review's fixes, three named legs green once more
  ([evidence](docs/testing/evidence/2026-12-28-testers-at-once.md)).

- `tapdance device setting animations` (MCP `set_device_setting`) on the iOS simulator: `off` turns
  the simulator's Reduce Motion on and `on` turns it off, through the accessibility default
  `ReduceMotionEnabled`; with no value it reads `on` or `off`. The matrix variant `reduced-motion`
  therefore runs on an iOS simulator too, where it was refused, and a tester type or a persona on
  that variant is no longer refused for iOS. With the code as it is, from the command line on an
  iOS simulator ([evidence](docs/testing/evidence/2026-12-28-reduce-motion-ios.md)): the setting was read,
  set `off`, read, set `on` and read, and `tapdance matrix --variants light-default,reduced-motion`
  passed and put the animations back; a first set of runs was made with the code before its review
  fixes. Not seen: that an app draws with less motion, whether an app that is running takes the
  change without a restart, and a simulator that has no such default. The MCP tools and a tester
  type's brief on iOS were not run.

- The demo apps (`examples/android-demo`, `examples/ios-demo`) have more builds broken on purpose as
  patch files under `breaks/`: fourteen for the Android app and thirteen for the iOS app, each putting
  into the app one thing that a tester type's list of findings names, and `breaks/planted-set.txt`,
  the list of those that apply together. Each was built and passes the unit test. The Android app
  with the set, and with `enter-signs-in` alone, ran on an Android emulator, where an agent
  followed the brief of each of the eleven built-in types once: each of the fifteen patches was
  reported by at least one session, and ten of the eleven types reported each patch planted for
  them. The iOS app with the set ran on an iOS simulator in six persona sessions, whose reports
  were not sorted against the patches. One run for each, sorted from the sessions' reports
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)).

- `tapdance worker guard policy --max-sessions <n>` sets the worker guard's `limits.maxSessions`, how
  many leases remote clients may hold through the guard at once: a whole number from 1 to 16 (the
  default stays 1). It runs on the host, writes the policy file and prints the old and the new value
  (`--json`: `maxSessions.from`, `maxSessions.to`, `appliesAt: "guard-start"`, and with the limit
  above 1 `sharedHost`, a line that says the devices of every session share the host and its
  account). It starts and restarts nothing: a guard reads its policy when it starts, so a running
  guard keeps its limit until it is restarted. No guard route changes the limit. With the limit above 1 each token still reaches only
  the leases it allocated, on every guard route and device command that names a lease. Unit-tested
  with a guard that runs inside the test and a fake Simlock, and run once through a real guard on a
  Mac with the limit at 2: two tokens each held an Android emulator at the same time, and one got
  `404` or `403` for the other's lease
  ([evidence](docs/testing/evidence/2026-12-28-guard-two-sessions.md)). What the guard does not separate between sessions on one host is in
  [device-only mode](docs/security/device-only-mode.md#several-sessions-at-once).

### Changed

- A lease through a worker guard whose session limit is reached waits instead of failing at once:
  `tapdance device lease` (and the MCP tool `lease_device`, and the self-test of `tapdance host up`)
  asks again every 5 s for as long as the lease may wait in the queue (`--wait`, default
  `session.leaseWaitSeconds`, at most 330 s) and prints "Waiting for a free session on the host".
  When the wait ends, or with `--wait 0`, it fails with the guard's refusal, as before. The guard
  keeps no queue: the order among waiting clients is not kept. Only the session limit is waited
  for. The guard marks that refusal with `error.data.details.reason: "SESSION_LIMIT"`; a client
  from before this change ignores the mark, and against a guard from before this change a lease
  asks once, as before. Tapdance Cloud is unchanged: a second lease on its machine is refused at
  once. Unit-tested, and seen once through a real guard at limit 2: a third `tapdance device lease`
  asked again every 5 s, ended with `DEVICE_ERROR` (exit code 7) and the guard's message when its
  wait was over, and was granted once another lease was released
  ([evidence](docs/testing/evidence/2026-12-28-guard-two-sessions.md)). The MCP tool and the self-test of
  `tapdance host up` were not run there.

- A tester type's brief and a persona's brief say five things a session that followed one had to
  work out for itself (Y-30;
  [evidence](docs/testing/evidence/2026-12-27-personas.md#what-the-brief-did-not-say)). The mission
  of `reads-everything` starts with a line the agent does after the lease and before it sets the
  device variant: start the app new and take a screenshot of its first screen, at the device's own
  text size, to compare with when a text seems to keep its size. The tools list gives `launch_app` with no relaunch
  (`tapdance app launch <appId>`) in both forms and says what it does: it brings the app to the
  front and does not end it, which is a way back after Back or Home left the app. It says how to
  name a field that has content: by its ref, or by the value it shows. The mission part says what
  to type where the brief gives no input: the test values the user or the project gives, else
  plain test values, never a real account's or a real person's, named in the report (the report's
  list has them), since typed text is written into the scenario file as typed. The swipe line says
  that a swipe up brings what is below onto the screen and is the scroll down a reply may name.
  Unit-tested, and sessions have since followed briefs that hold these lines
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). Before the review fixes, three things were
  checked by hand on an Android emulator
  ([evidence](docs/testing/evidence/2026-12-28-brief-lines.md)): a filled field was no longer
  found by its label and was found by the value it showed; a launch with no relaunch brought the
  app back after Home with the typed text kept, and after Back with the fields empty; and a swipe
  by direction answered as below. The screenshot before the variant, input the brief does not
  give and iOS were not run.
- Seven lines of a tester type's brief and a persona's brief are worded more exactly (Y-30). The
  tools list gives `wait_for` (`tapdance ui wait`) a line of its own, in both forms, with what it
  waits for; its name stood as a stray word at the end of the swipe line. The line on the replay
  says that a check about something else than what was tested can decide the verdict (a crash, a
  fault line in the app's log, the accessibility audit of a checkpoint), and that the report names
  the step or check that decided it. The line on the scenario file says how to name a control with
  neither text nor id: by a point, as a `tap` step with `x` and `y` takes it, from the bounds
  `inspect_screen` gives (`tapdance ui inspect --bounds`), and that such a control is itself worth a
  finding. `interrupted` stays away about 5 seconds after Home before it starts the app again, and
  as long in the app switcher before it comes back. `in-a-hurry` closes a hint, a tour and a dialog
  the quickest way that does not agree to something, where "the first way it offers" could be a Yes.
  `odd-input` says what a kind of value is: one of its three lines of values. Unit-tested, and
  seven sessions then followed briefs with these lines: `interrupted` stayed away 5 seconds and
  reported the planted bug it had missed before, and `in-a-hurry` tapped a control with neither
  text nor id at a point
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)).

- Docs: the README has four sentences to say to your agent for testing as a tester type or a
  persona, and [personas](docs/personas.md#several-at-once-on-one-machine) says how several run at
  the same time on one machine: one session each, with a session id of its own. One such run was
  recorded: thirteen sessions, seven personas on Android and six on iOS, three at a time on one
  Mac, read into one result
  ([evidence](docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). STATUS.md row Y-30 counts eleven built-in tester types and seven personas.
- Docs: [personas](docs/personas.md#several-at-once-on-one-machine) says what the agent that
  planned that run did not find there. For an app with an Android and an iOS build, "each
  persona" is one session for each persona on each platform; the two sessions of one persona in
  one project are told a scenario file and a run folder of their own, with the platform as a
  suffix; with no change under review `checks-a-change` leaves `the-change` out, noted as not
  tried; and more sessions than the machine runs devices wait their turn. The status lines there
  say that the client built from this repository for those sessions printed the version `0.15.0`
  too, and had what release 0.15.0 does not. The docs and STATUS.md say what the measured sessions showed and what they
  did not: one run for each type and build on one small demo app, findings that are the agents'
  claims, and verdicts that came from the accessibility audit.

### Fixed

- A lease that waits at a full worker guard ends as the guard's refusal (`DEVICE_ERROR`) when its wait runs out between two asks or the refusal comes after the wait ended; both could end as `TIMEOUT`. An ask still open when the wait ends is `TIMEOUT`, as before (unit-tested only).

- `tapdance ui swipe --direction <dir>` (MCP `swipe`) with no `--until` answers with the finger's
  direction first, for example `Swiped up: Sent a scroll down. Movement was not verified.`. It
  answered with agent-device's sentence about the scroll alone, which names the content's
  direction, the other word than the one the caller gave. What a swipe does is unchanged.
  Unit-tested with a mocked client, and the answers for `up`, `down` and `left` were seen on an
  Android emulator, on a screen with nothing to scroll
  ([evidence](docs/testing/evidence/2026-12-28-brief-lines.md)).
- `tapdance device pull --app <id> --path <file>` (MCP `pull_file`) of a file that is not in an
  iOS app's container answered `INTERNAL` with the container's path on the host. It now answers a
  usage error that names the path asked for, and another failure of that copy (a path that names
  a folder) keeps its code and names that path and the app, not the host's path.
- `actions/verify` with `baseline-run: true` on the runner's own emulator: the call released the
  device, and the call after it, on the pull request, then waited more than five minutes for one.
  In the test repository, with release 0.15.0, two attempts of one run got the device after 320
  and 323 seconds and two gave up at 330 seconds, the longest a lease waits. On a GitHub-hosted
  runner, a device of a worker on the runner's own machine now stays leased after the runs on the
  base commit, and the call after it uses it. The app each of those runs' reports names (the
  scenario's `app.id`, or without one the first app the run installed or started) is removed
  first, where the run installed an app before it started one; so the pull request's build is
  installed as on a new device when a scenario installs its own `app.id` and nothing else, and
  what else those runs did to the device stays. On a runner GitHub does not host the device is
  released as before: that machine stays after its job, and a lease kept for a call that never
  runs would hold the device from its other jobs. A Tapdance Cloud device and a device of
  another machine are released as before. The reason for the wait: with room for one device, the worker gives
  the released device's place to a copy of the image that it boots to save it, which in the run
  that showed it ended at its time limit, about 340 seconds after it started
  ([the device between the two calls](docs/guides/pull-request-proof.md#the-device-between-the-two-calls)).
  That wait is the worker's behaviour and is not changed. Run on GitHub, on the runner's own
  emulator, in six runs started by hand
  ([evidence](docs/testing/evidence/2026-12-28-proof-base-then-pr-wait.md)): with the actions
  before the change (v0.15.0), once, the second call's run waited 323 seconds behind such a copy
  and the call took 382 seconds; with the actions with the change, three runs in a row, the
  second call's run used the kept device and the call took 52, 53 and 44 seconds. Those three
  were made before the fixes of the change's review; two more after them, on GitHub-hosted
  runners, showed the device kept, the app removed and the call at 56 and 51 seconds.
  Unit-tested only, with a fake `tapdance` and reports written by hand: that a runner GitHub
  does not host releases the device, that an app started before one is installed stays, a
  report that is not as a run writes it, a removal that fails, more than one app, a job matrix
  and a workflow started by a pull request.

### Security

- Worker guard: the answer to the `devices` command held the device (id and name) of every lease on
  the host, whichever token asked, because Simlock lists the devices of all leases of its one local
  principal and the guard passed the answer on. With `limits.maxSessions` above 1 a token saw the
  other sessions' devices. The guard now passes on only the device of the caller's own lease, and an
  answer it cannot read as a device list, JSON or not, becomes an empty list. With one session the
  answer is what it was.
- Worker guard: a `lease.release` that Simlock answered with an error still freed the guard's
  session, while the lease went on running on Simlock. This applied at every limit before this
  change, at 1 too: a client could hold more live leases than `limits.maxSessions` allows, by
  releasing each one in a way Simlock refuses and leasing again. The guard now frees the session
  only for a release Simlock did not refuse (an answer with no error), as it takes one only when
  Simlock granted the lease. A lease that ended on Simlock without that (its TTL ran out, or the
  session was closed) is dropped when the next lease finds the guard full, as before.
- Worker guard: a `lease.release`, or a `DELETE` of the lease, sent while the `lease.allocate` of the
  same lease id was still running freed the session the guard had reserved for it. When the lease
  was then granted, the guard had no owner for it and did not count it: a client could hold more
  live leases than `limits.maxSessions` allows by releasing each lease id while its lease call was
  still running. This applied at every limit before this change, at 1 too. Such a release is still
  passed on and answered as Simlock answers it (a client that stopped waiting for a lease withdraws
  it this way), but it frees nothing on the guard: the session stays reserved until the allocate has
  answered, and a lease it gets is counted and belongs to the token that asked for it.
- Worker guard: a request for an artifact or for a failed request's diagnostics passed the client's
  `x-agent-device-lease-id` header on unchecked, and the device daemon behind the guard reads from
  it which lease the request is about. The guard now refuses such a request when the header names a lease that is
  not the caller's (`403`), as it already did for uploads.
- The four fixes above are unit-tested with a guard that runs inside the test and a fake Simlock
  (`packages/cli/src/guard/guard.test.ts` 23, 27, 28, 30, 31). Two of them were seen once through
  a real guard with two Android emulators
  ([evidence](docs/testing/evidence/2026-12-28-guard-two-sessions.md)): the answer to `devices` held the
  caller's own device and not the other session's, and an artifact or diagnostics request with the
  other session's lease id in the header was refused. A release that Simlock refuses, a release
  sent while the allocate still runs and an answer to `devices` that is not JSON are unit-tested
  only.
- A worker guard passes two more exact argument lists: the read and the boolean write of the iOS
  simulator's `ReduceMotionEnabled` default (`simctl spawn … defaults read|write
  com.apple.Accessibility ReduceMotionEnabled`, the write with `-bool true` or `-bool false`), and no
  other domain, key, type or value. The read is under `allow.inspection` and the write under
  `allow.settings`. Both switches are on by default: after the upgrade a guarded host lets these two
  lists through, where it refused them before, for every policy that leaves the switches on, the
  write for every token scoped `settings` and the read for every token scoped `inspection`.
  Turning the `settings` switch off refuses the write again.

## [0.15.0] - 2026-12-28

### Added

- A finding that proves itself by replay (Y-34): `tapdance finding replay <finding>` (SDK
  `writeFindingReplay`, `replayFinding` and `recordFindingReplay`; MCP `replay_finding`) writes a
  scenario for a finding of a run: the device and app of the run's scenario, its steps up to and
  including the finding's checkpoint, and one expectation that holds once the finding is fixed
  (`--expect-visible`, `--expect-visible-id`, `--expect-not-visible`, `--expect-not-visible-id` or
  `--expect-app`). `<finding>` is the finding's number in `findings.json` or its exact title. The
  steps come from the scenario file the run came from (the one `report.json` names, or
  `--scenario <file>`), which is checked against the report step for step. The file is written
  beside that scenario file, or to `--out`, and never into the run's folder: it has the scenario's
  typed text, and a run's folder holds none. `--run-now` runs it into the folder `replay-<number>`
  of the run's folder and writes the outcome on the finding as `replay` (`status`, `scenario`,
  `run`, `at`); `--record <folder>` records a replay that `tapdance run` wrote. `status` is
  `reproduced` (every step before the expectation passed and the expectation failed),
  `not-reproduced` (every step passed) or `not-replayed` (an earlier step failed, or the replay
  could not start). The proof page and the message show it beside the finding's evidence label,
  taken from the replay's own report each time they are written, the page with a link to the
  replay's own proof page; the evidence label and the run's verdict do not change. Tapdance calls
  no model: the expectation is the caller's, and a wrong one gives a false `reproduced`. A finding
  with no checkpoint (a crash) is refused. `findings.json` stays `version` 1
  ([findings](docs/findings.md#replay-a-finding)). Unit-tested, and run from the command line on
  an Android emulator before the last fixes, where the three statuses were seen
  ([evidence](docs/testing/evidence/2026-12-27-finding-replay.md)); the MCP tool and iOS were not
  run.
- The proof page shows each finding's number in `findings.json` ("Finding 2").
- `tapdance finding add` and the MCP tool `add_finding` with no run named pass over the replay of a
  finding (a run in a folder of another run's folder whose scenario's name starts with
  "Replay: "), so the default stays the run the finding belongs to.
- Personas (Y-30): a persona is a small YAML file with a `name`, a `title` (one line that says who
  this is), `types` (the tester types it is made of, built-in ones or the project's own, each
  once, in the order they are done) and optionally a `task` (what this person came to do in the
  app). It has nothing else: a mission, a finding line, a budget, a variant and platforms come
  from its types, and those keys are refused in a persona file, as are an empty list, more than 8
  types, a type named twice, a name that is no tester type, a persona named in `types` and types
  that share no platform. A built-in persona that a tester type of the project leaves with no
  platform is still listed, with the reason (`noPlatform`), and only its own brief is refused. `tapdance persona list` lists the personas and `tapdance persona show <name>` prints
  one as a single brief with the six parts of a tester type's brief, put together from the lines
  of its types' briefs: each type's mission and finding lines in order, each type's device variant
  set before it and put back after it, each type's own budget and their sum, one call to record a
  finding with the type's name in its title and the persona in its detail, and one ending for the
  session (one scenario file, one replay, one run folder, one release). `--app` and `--platform`
  fill the brief's calls; a platform one of the types cannot be done on is refused. MCP:
  `list_personas` and `get_persona_brief`. SDK: `listPersonas`, `getPersona`, `personaBrief`,
  `parsePersona`, `personasDir`. Six personas are built in (`new-and-in-a-hurry`,
  `new-and-says-no`, `new-with-a-screen-reader`, `reads-and-goes-back`, `on-the-move`,
  `checks-a-change`); a project's own go into its `tapdance-personas` folder, read by the rules of
  `tapdance-testers`, where a persona with a built-in persona's name replaces it. A persona is
  only its types in a row, nothing has shown that its name or wording changes what an agent finds,
  and it costs the sum of its types' budgets; the brief and the docs say so. Tapdance runs no
  tester and calls no model. Unit-tested, and one brief was followed once from a shell on an
  Android emulator, before the fixes that followed its review
  ([evidence](docs/testing/evidence/2026-12-27-personas.md)); the MCP tools, iOS and the other
  five built-in personas were not run ([personas](docs/personas.md)).

## [0.14.0] - 2026-12-27

### Added

- Tester types (Y-30): a tester type is a small YAML file that says how one kind of person uses an
  app (`name`, `title`, `mission`, `finding`, `budget` with `steps` and/or `minutes`, and
  optionally `variant`, a device variant of the screen matrix's table that is a setting of the
  device the agent holds (not one that runs on a device of its own), and `platforms`).
  `tapdance tester list` lists the types and `tapdance tester show <name>` prints one as a brief an
  agent follows with no other document: the mission, what counts as a finding, the calls that set
  the device variant and put it back, the budget, how to record a finding and how to end;
  `--app` and `--platform` fill the brief's calls. MCP: `list_tester_types` and `get_tester_brief`.
  SDK: `listTesterTypes`, `getTesterType`, `testerBrief`, `parseTesterType`, `testerTypesDir`.
  Ten types are built in (`first-run`, `in-a-hurry`, `interrupted`, `odd-input`, `says-no`,
  `reads-everything`, `back-and-forth`, `accessibility-by-tree`, `offline` for Android, and
  `the-change`); a project's own go into its `tapdance-testers` folder, where a type with a
  built-in type's name replaces it and the list says so. Tapdance runs no tester and calls no
  model: the user's own agent does the testing, and nothing of a brief is enforced but the device
  settings its calls set. A project file's text cannot hold a control character or a character
  that reorders or hides text, and only regular files of the folder with plain names are read. Unit-tested;
  four briefs (three built-in types and a project's own on the variant `high-contrast`) were
  followed from a shell on an Android emulator, each before the last fixes those sessions led to
  ([evidence](docs/testing/evidence/2026-12-27-tester-types.md)); the MCP tools, iOS and the other
  built-in types have not run on a device ([tester types](docs/tester-types.md)).
- A findings file in a run's folder (Y-33): `findings.json`, with `version` 1 and a list of
  findings, each with a `title`, an optional `detail`, who says so (`source`: `tapdance` for a
  finding one of the run's checks decided, `agent` for a claim; never mixed), an `evidence` label
  set from what the run captured (`crash`, `log`, `audit`, `screenshot` or `none`) and a pointer to
  a checkpoint of the run. Every scenario run writes its failed `crashes`, `fault_logs` and
  `accessibility` checks as findings; a run with none writes no file and its proof page and message
  are unchanged. `tapdance finding add <title>` (MCP `add_finding`, SDK `addFinding`) adds a claimed
  finding to a finished run, at the checkpoint named or the last one the run passed, and writes
  `proof.html` and `proof-message.txt` again; a claim never changes the verdict. The proof page and
  the message list the findings with evidence, then the ones without. SDK `mergeFindings` merges
  the findings of several runs by screen (the fingerprint of the checkpoint's UI tree), never by
  title. SDK also exports `parseFindings`, `readFindings` and the types. When the baseline's folder
  or a file of the run cannot be read, `finding add` writes the page without it and says so in
  `notes`; a call that is refused writes nothing ([findings](docs/findings.md)). Unit-tested with
  fake providers. Run from the command line on an Android emulator and an iOS simulator
  ([evidence](docs/testing/evidence/2026-12-27-findings-file.md)): a crash and fault lines became
  findings decided by Tapdance on Android, a clean run wrote no file on both, claims were added at
  a checkpoint, a checkpoint the run does not have was refused, the verdict stayed as it was, and
  one screen had the same fingerprint over several runs. Not seen on a device: the MCP tool, an
  accessibility finding, an iOS crash, a run with a baseline or a recording, two processes adding
  at once, and the notes, the cut after secrets are taken out and the refusals, which were added
  after those runs.
- `tapdance matrix <file> --variants <names>` (SDK `runMatrix` option `variants`, MCP
  `run_screen_matrix` argument `variants`): the screen matrix runs the variants named, each once, in
  that order. Two new variants, each light at the default text size with one more setting:
  `landscape` (the orientation) and `reduced-motion` (animations off; Android only, refused on iOS
  before a device is leased). When one of them is named, the other variants run with the
  orientation and the animations the device had before the first change, and both are put back at
  the end as `portrait` or `landscape` and as `on` or `off` (`restored.orientation`,
  `restored.animations`). A variant whose last screen has the other shape than the orientation it ran with has a `note`.
  With no `--variants` the matrix runs its four variants as before. `matrix.png` and `matrix.html`
  hold any number of variants, two to a row. The "may be clipped" rule that compares two text sizes
  now pairs the two variants of an appearance by their text size and never takes `landscape` or
  `reduced-motion`. `landscape` is set after each `launch_app` step that passed, because Android
  takes a turn back once the Home Screen has been in front, and on Android an app locked to portrait
  gets the note with the status its run had (on iOS too). agent-device 0.22.15's own refusal of a turn ("did not
  take effect") is read as the earlier ones: the Home Screen in front is no error, and an app that
  keeps its orientation is told apart. Unit-tested with fake providers. Both new variants ran
  on an Android emulator ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-android.md)), and
  `landscape` on an iOS simulator, from the command line and through the MCP tool
  ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-ios-and-locked-apps.md);
  [a screen matrix](docs/scenarios.md#a-screen-matrix)). An app locked to landscape no longer stops
  the matrix at a variant that is not `landscape`: that variant gets the note "The last screen is
  landscape: the app did not turn." On an iOS simulator the picture of a landscape screen lies on
  its side.
- Screen matrix: two more variants by name, `right-to-left` (the app in Arabic, `ar`) and
  `long-words` (the app in German, `de`), each light at the default text size in that language
  (`tapdance matrix --variants`, SDK `variants`, MCP `variants`). On iOS the device's language is
  read before the first change, set before each run's first step and put back at the end. On
  Android 13 or later the app's own language is set, before each run's first step or after each
  install in a scenario that installs its app, and cleared at the end. `matrix.json` has
  `language` on these variants and `restored.language` (on Android `system`). Refused before a
  device is leased: a scenario with no `launch_app` step that has `relaunch: true`, and on Android
  one with no `app.id` or whose such step starts another app than `app.id`; an Android device below
  API 33 is refused before a setting is changed. Steps that find an element by its visible text
  stop matching once the app shows its Arabic or German texts: such a scenario needs ids. On
  iOS an app with no Arabic or German localization keeps its own language and direction; on
  Android an app that supports right-to-left mirrors its layout even with no Arabic texts. The
  "may be clipped" rule that compares two text sizes never takes these variants. Unit-tested with
  fake providers. Both ran from the command line on an Android emulator (API 34) and on an iOS
  simulator, with demo apps that have no Arabic or German texts: on Android the app's title bar
  was mirrored under `right-to-left` (the app built with `android:supportsRtl="true"` for the run),
  the language set after the install was still there after the relaunch, and the app's own
  language was cleared after each run; on iOS the device's language was put back and the three
  screens looked the same ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-language.md)). Not run on a device: an app with Arabic or German
  texts, Android 13 (API 33), the refusal below API 33, a scenario that does not install its app,
  the MCP tool with these variants, and a worker guard in front of the worker
  ([a screen matrix](docs/scenarios.md#a-screen-matrix)).
- Screen matrix: one more variant by name, `high-contrast`, light at the default text size with the
  device's `high-contrast` setting `on`: high contrast text on Android, Increase Contrast on the iOS
  simulator (`tapdance matrix --variants`, SDK `variants`, MCP `variants`). The setting is touched
  only when the variant is named: it is read before the first change, set before each run's first
  step (the other variants run with what the device had) and put back at the end. `matrix.json` has
  `highContrast` on the variant and `restored.highContrast`. A device that has no such setting is
  refused (`NOT_SUPPORTED`) before a setting is changed. The setting changes what the system and
  the apps that honour it draw: an app that ignores it shows the same screen. The "may be clipped"
  rule that compares two text sizes never takes this variant. On a device that already has high
  contrast on, the other variants run with it on too, so their pictures do not differ from the
  `high-contrast` one. Unit-tested with fake providers. Ran from the command line on an Android
  emulator (API 34) and on an iOS simulator, with the demo apps: on Android the app's title and its
  welcome line were drawn in black where the default picture has them in grey, on iOS the "Sign in"
  button was a darker blue, and on both the setting was read the same before and after
  ([evidence](docs/testing/evidence/2026-12-27-matrix-variant-high-contrast.md)). Not run on a
  device: the refusal on a device that has no such setting, the MCP tool with this variant, and
  `high-contrast` in one matrix with `landscape` or a language variant
  ([a screen matrix](docs/scenarios.md#a-screen-matrix)).
- Screen matrix: three more variants by name that run on a device of their own, each light at the
  default text size (`tapdance matrix --variants`, SDK `variants`, MCP `variants`): `small-screen`
  (a small phone), `tablet` (a tablet) and `oldest-os` (the scenario's model on the oldest OS
  version the host offers that the app runs on). Each is a lease of its own: they run after the
  other variants, once the scenario's device is put back and released, one after another; each
  leases its device, runs, puts its text size and appearance back and releases it. The device is
  chosen by name from the models and OS versions the host lists, with no flag. Android: `Small
  Phone`, else `Nexus S`, else `Nexus One`; `Pixel Tablet`, else `Medium Tablet`, else another model
  whose name says `Tablet`, else `Nexus 10`, `Nexus 9`, `Pixel C`. iOS: an `iPhone SE`, else an
  iPhone `mini`; an iPad that is no `iPad mini`, else an `iPad mini`. `oldest-os` reads the lowest
  version the app runs on from the build file the scenario installs (an `.apk`'s `minSdkVersion`, a
  simulator `.app`'s `MinimumOSVersion`), and takes the lowest the host offers when there is none
  to read. Refused before a device is leased: a host with no such model or version (the error
  names what it offers), a choice that is the scenario's own device, `--keep-lease`, a device the
  session already holds, a scenario with no `device` block, and a list with no variant on the
  scenario's device. A variant whose device cannot be leased is a failed variant with `error`, and
  the next one still runs; a matrix that stopped early runs none of them. A model the host says
  cannot start the scenario's `os_version` is passed over (with none named, one that starts the
  host's default goes first), the scenario's model is found whatever
  its letter case, and the refusal of a host that lists nothing carries what the host says of
  itself. `matrix.json` has
  `ownDevice`, `device` (`model`, `osVersion`, `leased`, `released`) and `restored` on these
  variants; `matrix.html` names the device under each of their pictures, and `matrix.png` gives
  each a row of its own. Screens of different devices are shown side by side and are not compared:
  the "may be clipped" rule that compares two text sizes never takes these variants. With none of
  the three named, the matrix makes the same calls as before. Also: `tapdance devices --json` has
  `modelOsVersions` on a catalog entry when the host says which OS versions each model can start
  (MCP `list_devices` leaves it out). Unit-tested with fake providers, and run from the command
  line on one Mac's local worker with the demo apps
  ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-other-device.md)): on Android
  `small-screen` passed on Small Phone and `tablet` on Pixel Tablet beside Pixel 8, and `oldest-os`
  on Pixel 6 with API 31 beside API 34; on iOS `small-screen` passed on iPhone SE (3rd generation)
  and `oldest-os` on iPhone 16 with iOS 18.5 beside iOS 26.5, and `tablet` failed on an iPad, where
  the iPhone-only demo app runs in a window and its `type_text` step found no focused text input.
  The first lease of each kind of device took about 60 to 100 s more than a variant on the kept
  device, later ones far less. In a second set of runs on Android, `tablet` passed in one matrix
  with `high-contrast`, and `oldest-os` for a scenario that writes its model `pixel 6`. Not run on
  a device: the MCP tool with these variants, a host with no fitting model, a device that cannot
  be leased, Tapdance Cloud, a model passed over for the scenario's `os_version` or put behind one
  that starts the host's default, and the note of a host that lists nothing
  ([a screen matrix](docs/scenarios.md#a-screen-matrix)).
- Screen matrix: a matrix that stopped early names the variants it did not run, in `notRun` of
  `matrix.json`, on the command line ("not run: …") and on the page. Unit-tested.
- SDK: the `app-locale` device operation with no `locale` clears an app's own language on Android,
  so the app follows the device's language again. Through a worker guard that is one more exact
  command (`adb shell cmd locale set-app-locales <package>`). Unit-tested; the clear ran on an
  Android emulator (API 34), where the list of the app's own languages was empty afterwards
  ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-language.md)); the guard's rule did not run on a real worker guard.
- SDK: `runScenario` option `afterStep`, called after each step that passed, with the step; what it
  throws fails that step.
- `tapdance device setting high-contrast <on|off>` (MCP `set_device_setting`, name `high-contrast`):
  on Android it writes the secure setting `high_text_contrast_enabled` (high contrast text), on an iOS
  simulator it sets Increase Contrast with `simctl ui … increase_contrast`. Without a value it reads
  the setting: `data.highContrast` is `on` or `off` (on Android a device that never had the switch
  touched answers `null`, which is off). Through a worker guard the four commands are fixed shapes:
  the reads are allowed as inspection, the changes under `allow.settings`. Ran from the command line on an
  Android emulator and an iOS simulator, where the app in front changed at once
  ([evidence](docs/testing/evidence/2026-12-27-high-contrast-setting.md)); through a worker guard
  and over MCP unit-tested only.
- `tapdance proof summary <run-folder>... --out <folder>` (SDK `proofSummary`, `renderSummaryHtml`,
  `renderSummaryMessage`): one result for several finished runs. It reads `tapdance run` folders
  and `tapdance matrix` folders and writes `summary.html` (one page, a row per run), `summary.json`
  (the same data) and `summary-message.txt` (a few lines of plain text for a chat). A row has the
  run's name and folder, the device, the variants of a screen matrix, the verdict and how the run
  ended (`finished`, `stopped`, `timed-out`, `no-device`, each with the step or the variant, or
  `no-report`), the worst verdict first. A folder with no report is a row that says so, and the
  one verdict (`fail`, `no-result`, `unsure` or `pass`, by the rule of the pull request comment) is
  then never a pass. Folders of one name are shown with as much of their paths as tells them
  apart, and a folder named twice is one row. Unit-tested with reports written by hand. It read
  the folders of real runs, all passed and finished, and a path with no folder
  ([evidence](docs/testing/evidence/2026-12-27-runs-summary.md)): `finished` and `no-report` rows,
  the NO RESULT verdict and `no-result` in `summary.json`, two folders of one name told apart and
  a folder named twice as one row were seen; a failed or unsure run, `stopped`, `timed-out` and
  `no-device` were not.
- `tapdance proof comment`: the table of the runs has a "How it ended" column, and a
  `tapdance matrix` folder (its `matrix.json`) is taken as one run: a row, the verdict of each
  variant, and the variant it stopped at (SDK `parseProofMatrix`; `renderProofComment` takes
  matrices among the reports). Unit-tested, and run once on real matrix folders that had finished
  (the same record); a matrix that stopped early was not seen there.
- Security checks with no model: every scenario run makes three more checks after the four, from
  what the run has already captured, and reads nothing more from the device. `log_secrets`:
  secret-shaped text (a private-key header, a bearer token, a JSON Web Token, an AWS access key id,
  a GitHub token, a Stripe live secret key) in the app's fault-level log lines and, on Android, the
  crash lines of its process; a finding names the kind, the line and a masked form, and the value is
  taken out of the run's folder. On Android a line the app writes at the error level (`Log.e`) is
  not among those lines. `password_fields`: a text field at a checkpoint whose label or hint ends in
  "password" or "passcode" and that is not marked as a password field in the UI tree.
  `build_declarations`: what the build file the scenario installed declares (an `.apk`: debuggable,
  cleartext traffic allowed, backup allowed; a simulator `.app`: `NSAllowsArbitraryLoads`, which
  switches App Transport Security off). Each is always `info` and never part of the verdict, so a
  run that passed before still passes; a run with no finding is not proof of a secure app. Each maps
  to an OWASP MASVS control group ([scenarios.md](docs/scenarios.md#security-checks-with-no-model)).
  A text field of a UI tree has `secure` where the device says whether it is a password field (SDK
  `UiElement`, MCP `inspect_screen`). An earlier build ran on an Android emulator and an iOS
  simulator ([evidence](docs/testing/evidence/2026-12-27-security-checks.md)): the three checks were `info` on both
  and no verdict changed; on Android a password field that was not marked was reported, and a
  made-up bearer token in a crash's text was named and masked, in no file of the run's folder. The
  build after the last changes ran once more on the Android emulator (the same record): only the
  two text fields of the demo app's sign-in screen, of its 17 elements, carried `secure`, and the
  run was PASS with the three checks `info`. Not seen on a device: any finding on iOS, the other
  secret shapes, a build with debuggable, cleartext traffic or backup declared, an iOS app with App
  Transport Security off, the build after the last changes on iOS, and the other changes made after
  the first runs (the wording of the results, a log file that still holds a value, an `Info.plist`
  that cannot be read), which are unit-tested with fake providers.

### Changed

- Dependencies moved to versions that fix published advisories. `ws` is 8.23.4 (was 8.22.1), the
  exact pin of the CLI and of the Simlock provider, for GHSA-37g9-w4hg-h9qr (memory use through
  automatic pongs, fixed in 8.23.0). For an install from source, `pnpm-workspace.yaml` has overrides
  for three transitive dependencies, each inside the range its parents ask for: `cross-spawn` 7.1.2
  (was 7.0.6), `hono` 4.13.28 (was 4.13.16) and `vite` 8.3.8 (was 8.3.5, used by the test runner
  only). The copies of `ws` 8.22.0 and `@hono/node-server` 2.1.5 that Simlock 0.6.0 pinned for itself
  had their advisories (GHSA-37g9-w4hg-h9qr, GHSA-jpvv-r467-5p4w, GHSA-qv5m-9pm6-hqp3); Simlock
  0.12.0 (below) pins versions past them. Unit-tested; the Android emulator runs of the Simlock
  and agent-device entry below were made with `ws` 8.23.4 installed
  ([evidence](docs/testing/evidence/2026-12-27-simlock-0.12-agent-device-0.22.md)), and the browser
  viewer was not among their checks.
- Preparation for newer versions of Simlock and agent-device, made before the pins moved (next
  entry); nothing changes on a host that still runs Simlock 0.6.0. Three inputs
  are now read as well. A launchd service file whose `ProgramArguments`
  begin with `/usr/bin/env` is read as Node and the daemon main after it, so the worker's login
  service is not called out of date for that. A JSON answer to the file read of a worker guard
  (`GET /v1/leases/{id}/files`) is reported as `NOT_SUPPORTED`, the same as an endpoint without that
  route, where it was returned as the file's content. A lease request that Simlock reports in the
  stage `installing` says "Installing a missing runtime on a worker for this lease". Unit-tested.
- Simlock is 0.12.0 (was 0.6.0) and agent-device is 0.22.15 (was 0.21.36), exact pins, moved
  together. Simlock 0.12.0 speaks protocol 130 (0.6.0: 75), so a gateway and its workers move
  together: update Tapdance on every machine, then `tapdance worker restart` on each host;
  `tapdance doctor` warns about an endpoint on another Simlock version. Simlock moves its
  `state.db` forward when it starts and an older Simlock then refuses that file, so going back
  needs it moved away (read from Simlock's code). A ref's snapshot suffix is now printed as `-s`
  (`@e7-s4`, was `@e7~s4`), the form agent-device 0.22.15 takes; the old form is still accepted by
  `tapdance ui tap`, the MCP tools `tap` and `type_text` and scenario steps, and is turned into the
  new one before it is matched or sent. A host reached over plain http on a private address
  (a tailnet name, a LAN address) works as before: agent-device 0.22.15 by itself sends a token
  over plain http to loopback only, so Tapdance allows it for the client of such an endpoint, and
  a public host stays refused. Patches: `patches/simlock@0.6.0.patch` is gone (0.12.0 confirms a
  `ready` Android device before it grants it, #94; the log line "Saving the Android boot
  snapshot", #103, is no longer written). Of the agent-device patch, the landscape-tap part (#56)
  is gone because 0.22.15 has the fix, and the part for Android recordings longer than 170 s is
  carried over as `patches/agent-device@0.22.15.patch`. That patch has a new part for iOS:
  agent-device 0.22.15 refuses a tap on an element while the screen is in landscape
  (`target_receiver_unconfirmed`), because its check of what the tap would reach asks about the
  app's point on the portrait screen. The patched iOS runner turns that point with the app (the
  change of agent-device's pull request 5970, which is in no release yet); a host builds the
  patched runner at its next `tapdance worker restart`. On an iPhone 16 simulator (iOS 26.5) every
  element tap in the three landscape orientations was refused without that part and passed with
  it. The npm package now bundles only the
  patched agent-device; Simlock is installed from npm at its exact version. Simlock 0.12.0's own
  `ws` 8.23.0 and `@hono/node-server` 2.1.11 are past the advisories named above; in an install
  from source the MCP SDK's `@hono/node-server` is still 2.1.5. Simlock's own defaults that a host
  sees after the update (read from its code): no warm spare is kept unless `tapdance host warm` or
  `host up --warm` sets a count (the warm pool is off by default and Simlock calls it deprecated;
  0.6.0 kept one booted spare of each device kind a lease used), and `host up`, `host warm` and
  their help now say so; an Android emulator starts without a window unless
  `android.emulator.headless` is false; a worker holds back new devices while the host is short of
  memory (`memoryPressure`); and on a Mac a worker that serves iOS builds agent-device's iOS runner
  when it starts, not at the first use. A ref target that SDK code builds by hand in the old form,
  and `ui tap` with the same ref as argument and as `--ref` in two forms, are taken too. The
  example of `tapdance worker logs --contains` is now "Discovered driver". A recording's files are
  now readable by their owner only (mode 0600; they had the default mode, 0644 under the usual
  umask), the mode agent-device 0.22.15 saves a recording with. An Android emulator on a
  GitHub-hosted runner ran these versions (Pixel 8, API 34: lease, install, launch, inspect, taps by
  the new and the old ref form, typing, screenshot, recordings of 28 s, 63 s and 400 s in three
  parts, logs, appearance, text size, perf, a second lease, a scenario run and a four-variant
  matrix; [run](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52040869138) at
  commit c02ea59), and so did an iOS simulator on one Mac whose worker was moved in place from
  Simlock 0.6.0 (iPhone 16, iOS 26.5: lease, install, launch, typing, a tap by a ref in the old
  form, screenshot, a recording at its path, logs, appearance, text size, perf, a scenario run, a
  four-variant matrix and, with the iOS part of the patch, element taps in landscape and
  `matrix --variants landscape`)
  ([evidence](docs/testing/evidence/2026-12-27-simlock-0.12-agent-device-0.22.md)). Not run on
  them: MCP tools on a device, a worker guard, a remote host or gateway, device-only mode over a
  private http address, a recording over 340 s on iOS, a roll-back to 0.6.0.

### Fixed

- A scenario run on an iOS simulator that had just booted failed its `fault_logs` check with every
  step passing, through one line that UIKit's keyboard wrote in the app's process
  (`[com.apple.UIKit:KeyboardTaskQueue]`, "Keyboard queue task timeout
  detected"). That line no longer counts; the check's summary says how many such lines were left
  out, and they stay in `checks-fault-logs.txt`. Other fault lines of Apple's frameworks count as
  before, and `tapdance logs --level fault` still shows the line. Unit-tested with the line of that
  run; not seen again on a device.
- `tapdance device setting animations` with no value (MCP `set_device_setting`) was refused with
  "requires a state" on Android. It now answers `on` or `off` from the animator duration scale (`0`
  is off; a device that gave no value is on, and the answer says so). iOS has no animations setting
  and refuses as before. Through a worker guard the read is one fixed command, allowed as
  inspection. Ran on an Android emulator
  ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-ios-and-locked-apps.md#two-device-commands-on-android)); the guard's rule is unit-tested.
- `tapdance device shell` (MCP `device_shell`) returned only the end of a long output without
  saying so in text. The limit is unchanged (the last 32,000 characters of stdout, the last 8,000 of
  stderr); the CLI now warns on stderr when the output was cut, the result has a `note` beside
  `truncated`, and the reference shows how to get the whole output through a file. Ran on an Android
  emulator ([evidence](docs/testing/evidence/2026-12-27-matrix-variants-ios-and-locked-apps.md#two-device-commands-on-android)).

## [0.13.0] - 2026-12-26

### Added

- `tapdance matrix <file>` (SDK `runMatrix`, MCP `run_screen_matrix`): a screen matrix. It runs one
  scenario four times on one kept device, in light and dark, each at the default text size and the
  largest of the standard range, and writes `matrix.png` (the four last screens in one picture),
  `matrix.html` (the same as one page, with each variant's verdict and a link to its `proof.html`)
  and `matrix.json`, beside a run folder per variant. Texts that may be clipped are listed as a
  note that never changes the status: a text whose height did not grow at the largest text size (it
  may be cut off, or it does not follow the text size), or that reaches outside its parent. The
  system's own texts are left out. When a later run cannot start or the device is lost, the matrix
  stops there and writes its files from the variants finished before it, with status fail and the
  error. Appearance and text size are put back at the end, also after a
  failure; on iOS the appearance cannot be read and is set to light. `runScenario` has a new option
  `beforeSteps`, called once the session holds the device and before the first step. The Android
  demo app has `breaks/clipped-label.patch` and the iOS demo app `breaks/fixed-text-size.patch`. It
  ran on an Android emulator inside a GitHub-hosted runner (Android 14, the Android demo app as it
  is and with the patch, whose welcome text was the only flag:
  [evidence](docs/testing/evidence/2026-12-26-screen-matrix-android.md)); a matrix that stops early
  is unit-tested only, and iOS was not run ([a screen matrix](docs/scenarios.md#a-screen-matrix)).
- Every scenario run also writes `proof-message.txt` beside `proof.md`: the verdict in a few lines of
  plain text, made to paste or post into a chat on a phone. Its first line is the verdict word; then
  the scenario's name, the device, how many criteria failed, are unsure and passed, the first three
  failed or undecided criteria and the git commit when one is known. It stays under 700 characters.
  From the report's texts the characters `#`, `*`, the backtick, `|` and `~` are removed and a
  link's `](` is split; underscores of step names, bare URLs and an `@name` stay, so it is to be
  sent as plain text, with no Markdown parse mode. `report.json` has `proofMessagePath`, and the MCP
  server's instructions say what to send to a chat: this text, with `proof-pairs.png` and the
  recording when the run has them. Tapdance sends nothing itself and holds no bot token; the
  [guide](docs/guides/pull-request-proof.md#the-verdict-in-a-chat) has a workflow step that posts
  the text to Telegram or Slack, as text that was not run. Unit-tested with a fake provider, and
  written by runs on an Android emulator
  ([evidence](docs/testing/evidence/2026-12-26-screen-matrix-android.md#the-message-for-a-chat)); not sent to a
  chat.

### Fixed

- `actions/command`: a comment `/tapdance verify` started a second proof run, which the pull
  request's list of checks did not show, and cancelled a run that was going. It now starts the run
  a push started for that commit again, the one the list shows; while that run is going it starts
  nothing and says so; with no such run it starts the workflow as before.
- A scenario run compared with a baseline on Android: the gesture bar's handle at the bottom edge
  changes shade from one run to the next, and a checkpoint of the same app was "the screenshot
  differs". As many rows as the status bar has are now left out at the bottom edge too.

## [0.12.0] - 2026-12-26

### Added

- `actions/command` and the workflow `examples/workflows/tapdance-command.yml`: a comment
  `/tapdance verify` on a pull request starts its proof workflow again, for the commit the branch is
  at. The command is taken only as the first line of a comment, on an open pull request from a branch
  of the repository, from someone GitHub says can write to it; a fork is refused. The comment
  workflow checks nothing out and builds nothing. Unit-tested with a fake `gh`; not yet run on GitHub.

### Changed

- The example workflow `examples/workflows/pull-request-proof.yml` can be started by
  `workflow_dispatch` with the inputs `pr`, `sha` and `base`, stops such a run when the branch is no longer
  at that commit, and runs one proof per pull request at a time (`concurrency`). `actions/comment`
  reads the pull request's number and commit from those inputs when the run was started that way.

## [0.11.1] - 2026-12-25

### Fixed

- `actions/android-emulator` gave no device on a runner with less than 8 GiB of memory (a private
  repository's): the worker keeps 4 GiB for the machine and counted 4 GiB for an emulator, so the
  lease waited until it timed out. On such a machine the action now has the worker count the 2 GiB
  the emulator is given.
- `actions/android-emulator` left too little disk for the emulator's data on that runner once the app
  was built. With less than 20 GB free on a GitHub-hosted runner it now removes tools of the runner's
  image that an Android job does not use (.NET, Haskell, Swift, CodeQL). The new input
  `free-disk: false` keeps them; on a self-hosted runner nothing is removed.
- A lease refused because the emulator exited before it booted ended at "before it booted:". The
  message now carries the emulator's own reason (the last line that names an error), and a hint when
  the reason is a disk too small for the emulator's data.
- The comment with the pictures said "before, after and changed pixels" for every `proof-pairs.png`.
  The picture has the changed pixels only for a checkpoint whose screenshot differs while its UI
  tree does not, so the line now says so.

## [0.11.0] - 2026-12-24

### Added

- A scenario run with a baseline (`tapdance run --baseline`, SDK `runScenario`, MCP `run_scenario`)
  writes `proof-pairs.png` in the run's folder: one picture with a row per checkpoint that has a
  screenshot in both runs, the baseline's screenshot, this run's and the picture of the changed
  pixels. Failed checkpoints first, 12 rows at most. The report names it under `pairs` (`path`, and
  `rows`, the checkpoints' names in order), `proof.md` links it and `tapdance run` prints its path.
  Made with the repository's own PNG code.
- Pictures and links to the recordings in the pull request, as a second comment. The comment action
  has a new input, `pictures`: with `true`, the workflow's own token writes that comment and updates
  it on every run
  ([guide](docs/guides/pull-request-proof.md#pictures-and-recordings-in-the-pull-request)). Each
  run's `proof-pairs.png` is shown in it; the pictures are kept in the repository, in one commit
  under the ref `refs/tapdance/proof/pr-<number>` (no branch, no tag), which needs `contents: write`
  in the comment job. Each of the first 5 recordings is uploaded as an artifact of its own that is
  not zipped, and its link downloads the video: GitHub plays a video in a comment only when a
  signed-in user uploaded it. No other token is needed. Off by default. The steps have not run on
  GitHub.
- A comparison with the base commit on a pull request. The verify action has a new input,
  `baseline-run`: a call with `baseline-run: true` runs the scenarios on the base commit and keeps
  the runs, and the call after it compares each scenario with the run of the same place in the list
  (`tapdance run --baseline`), so the comment says what changed and the runs write `proof-pairs.png`
  ([guide](docs/guides/pull-request-proof.md#compare-with-the-base-commit)). Off unless the workflow
  is written that way. A checkpoint that differs from the base commit is UNSURE, not FAIL: the pull
  request may have meant the change. Not yet run on GitHub.
- `tapdance run --baseline <folder> --baseline-changes unsure` (SDK `runScenario`,
  `baselineChanges: "unsure"`): a checkpoint that differs from the baseline is undecided instead of
  failed, for a baseline that is an earlier state and not the expected result. The differences are
  written and shown the same way. The default is unchanged: `fail`.
- `tapdance proof media <run-folder>... --out <folder>` (SDK `renderProofMedia`): copies the runs'
  `proof-pairs.png` and recordings into a new folder, numbered in the order to show them, with the
  text that names them. It reads the files as data: these names only, a plain file of at most 10 MB
  that starts as a PNG picture or an MP4 video, 20 files at most; the rest is named as left out.

## [0.10.0] - 2026-12-23

### Added

- A third GitHub composite action, `actions/android-emulator`, for proof on a pull request with no
  account and no machine of your own ([guide](docs/guides/pull-request-proof.md#a-device-inside-the-runner)):
  on a GitHub-hosted Linux runner it switches KVM on, adds the emulator and one system image
  (`api-level`, default 34) to the runner's Android SDK and starts a Tapdance worker, so
  `actions/verify` after it runs the scenarios on the runner's own emulator, with no
  `TAPDANCE_PROVIDER` and no secret. Run once on GitHub, on a pull request of a test repository
  ([evidence](docs/testing/evidence/2026-12-23-hosted-runner-android.md)).

### Changed

- `tapdance run` tries its scenario's own lease again when it is refused for a reason that passes by
  itself (`NO_CAPACITY`, or a `PROVIDER_UNAVAILABLE` marked retryable): after the wait the refusal
  names (30 s when it names none, 60 s at most), for up to 10 minutes from the first try, with a line
  on stderr each time. Until now the run stopped at the first refusal. MCP `run_scenario` and the
  SDK's `runScenario` still try once; the SDK takes the new option `leaseRetry`.

### Fixed

- `tapdance devices install android <version>` on a machine whose Android SDK has no emulator package
  failed with Simlock's `NO_DRIVER` "No driver registered for platform: android". It now stops before
  the installer with `PROVIDER_UNAVAILABLE` and the `sdkmanager --install emulator` line to run first.

## [0.9.0] - 2026-12-15

### Added

- `tapdance proof comment <run-folder>...`: the verdict of one or more scenario runs as one pull
  request comment in Markdown, printed or written to `--out <file>`. Each run's `report.json` is read
  as data: a file that is not a report is refused with exit code 2, and text from a report goes into
  the comment as code, so it cannot add a link, a mention or markup. `--files-url` and `--run-url`
  are the comment's only links, and `--commit` names the commit. It posts nothing. In the SDK:
  `renderProofComment` and `parseProofReport`. Unit-tested only.
- `tapdance proof comment --fail-on <fail|unsure|never>`: exit code 12 when the worst verdict is that
  bad, after the comment is written. The default is `never`.
- `tapdance proof comment --allow-missing`: a run folder with no `report.json` is shown as NO RESULT
  instead of being refused. The comment is then never a pass, and `--fail-on fail` exits with code 12
  too. The two actions use it, so a scenario that left no report, or a first job that uploaded
  nothing, updates the comment instead of leaving the one of an earlier commit.
- Two GitHub composite actions and a workflow to copy, for proof on a pull request
  ([guide](docs/guides/pull-request-proof.md)). `actions/verify` runs scenario files on one device
  in the job that has the pull request's code, and uploads the runs' folders. `actions/comment` runs
  in a second job with no checkout, reads the reports as data and creates or updates one comment.
  The workflow (`examples/workflows/pull-request-proof.yml`) runs on `pull_request` only and skips
  forks. The files are checked as text by unit tests; no workflow has run on GitHub.

### Fixed

- A ref from the `changes` of a `type_text` reply (CLI: `tapdance ui type` with a target) was refused by the next
  action as superseded: a fill with a target reads the field back after it lists its changes, and
  that read started a new snapshot. The SDK now pins the refs of a fill's change list to one more
  read of the screen, as it does after a settled tap. Unit-tested with a fake device.
- The proof page and `proof.md` say "Android API 34" where they said "Android 34".

### Changed

- The Tapdance Cloud setup prompt (README, `docs/agents.md`) asks for 0.8.0 or newer, names
  `$(npm prefix -g)/bin/tapdance` for a shell that does not find `tapdance` after the install, and
  tells the agent not to restart itself to load the MCP tools.
- The proof page's note for a recording that is not beside it says to put the file in the page's
  folder; the MCP server's instructions say to send the recording with the page.
- The description of MCP `run_scenario` says that a `wait_for` step whose text does not appear in
  time fails. `docs/mcp.md` says the same of the session's scenario file, and not to add `app.path`
  to it.
- Descriptions that had fallen behind: MCP `get_test_artifacts` names the session's scenario file, the
  `ref` argument of the MCP tools names a reply's `changes` as a second source of refs, and
  `tapdance device setting --app` no longer mentions a locale.

### Removed

- Two functions of `tapdance machine` that nothing called (`gcpShape`, `scalewayStock`). No command
  or output changes.

## [0.8.0] - 2026-12-15

### Added

- A scenario run's report says where its time went (Y-23): `leaseMs`, the time of the run's own
  lease (absent when it leased nothing), and `durationMs` on each check. Unit-tested with a fake
  device.
- `scripts/field-test/loop-numbers.mjs` (dev tooling, not in the package): one Markdown table from
  the `report.json` of a folder of runs, with the lease time, the run time, the slowest step, the
  verdict, and the runs whose steps all passed while the verdict was FAIL. Evidence records of an
  agent's run carry it in a "Loop numbers" section.

- A path from nothing to a first proof, as text for agents (Y-22): a prompt for Tapdance Cloud in the
  README and in `docs/agents.md` that ends in a scenario run with a checkpoint and its `proof.html`;
  a section "A first proof" in `docs/agents.md` with a scenario that does not end UNSURE; the MCP
  server's instructions say to save the flow as a scenario (the app's id, targets by text or id, a
  checkpoint), to call `run_scenario` before `release_device` and to report the verdict and
  `proofPath`; `tapdance init --mode cloud` names `tapdance run` in its next steps. Unit-tested as
  text only: no agent has followed it in a recorded run yet.

- The MCP server keeps each session's actions as a scenario (Y-23): after each tool call it rewrites
  `session.scenario.yaml` in the session's artifacts folder, and `get_test_artifacts` lists it.
  `run_scenario` and `tapdance run` replay the file. A `tap` or `type_text` on a ref is written with
  the element's id or exact text from the latest `inspect_screen` when that names one element;
  otherwise the ref stays. Comments at the top name what was left out and what will not replay. The
  server's instructions tell the agent to start from this file. Typed text is written as typed. Not
  in it: waits the session did not make, a fresh start of the app, refs from a reply's `changes`.
  Tested with a fake device only.
- SDK `stringifyScenario(scenario)`: a scenario as the YAML of a scenario file.

### Changed

- SDK `scenarioFromToolCalls` writes a scenario that replays as more than UNSURE, from the calls a
  real MCP session makes (Y-23): the first `launch_app` gives `app.id`; a `take_screenshot` becomes a
  `checkpoint` named by its note (or `screen-N`), and a session without one gets a checkpoint at the
  end; a tool argument that a step does not take (`settle_ms`, `delay_ms`, `locale` and others) is
  left out with a note, where the conversion used to fail with "Invalid scenario"; a `wait_for`
  longer than 30 s is cut to 30 s with a note; a call that cannot be a step (`install_app` from a CI
  build) is left out with a note, where it too failed the whole conversion; `install_app` with
  `launch` also gives a `launch_app` step with `relaunch`. Unit-tested only.

## [0.7.0] - 2026-12-14

### Added

- Scenario files have a `checkpoint` step (`checkpoint: { name: signed in }`). When it passes it saves
  the screenshot, the UI tree without unlabelled containers and the accessibility audit of that screen
  into the run's evidence folder, and the report says how far into the running recording it was
  taken. A name is used once per scenario. Run on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- Every scenario run ends with four checks: `crashes` and `fault_logs` of the app, `accessibility`
  (error findings of the audit at the checkpoints) and `frames` (Android frame data, reported and not
  judged). They are in `report.json` (`checks`), `report.md` and the output of `tapdance run`. Only
  what the run added counts: crashes and fault lines are read before the first step and after the
  last. A check that cannot decide is `unsure`. Run on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- `tapdance run --out <folder>` writes the report and the evidence to a folder you name, and
  `tapdance run --baseline <folder>` compares the UI tree of each checkpoint with the checkpoint of
  the same name in an earlier run's folder: role, label, value, id and states of each element, not
  positions or order. Added, removed or changed elements fail the run and are listed in the
  output, in `report.md` and in `step-NN-diff.json`. MCP `run_scenario` takes `out` and `baseline`;
  SDK `runScenario` takes `baseline`. Run on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- With `--baseline`, a checkpoint whose UI tree is the same as the baseline's also has its screenshot
  compared. A pixel counts as changed when one colour channel differs by more than 32 of 255; more
  than 0.020 % changed pixels fail the run, and `step-NN-diff.png` shows them in red. The status bar
  is left out (iOS: the top 62 points). Screenshots of different sizes are `unsure`. Run on one
  still screen of an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)) and of an
  iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- Every scenario run writes `proof.html` and `proof.md` beside `report.json`. `proof.html` is the run
  as one page to open in a browser: the verdict, each checkpoint's screenshot (with `--baseline`:
  before, after and the picture of the changed pixels), every step, the checks, and the recording
  with a step list that moves the video to each step. It is one file with the screenshots inside it;
  it loads nothing from a network. `proof.md` is the verdict as Markdown for a pull request.
  `report.json` has `proofPath`, `proofMarkdownPath` and, for steps that ran during a recording,
  `recordingOffsetMs`; `tapdance run` prints the page's path. Written by runs on an Android
  emulator and opened in a browser ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)), and by
  runs on an iOS simulator, not opened in a browser there ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- The demo apps (`examples/android-demo`, `examples/ios-demo`) have a unit test of the sign-in rule
  (`test.sh`, no device) and two builds broken on purpose as patch files under `breaks/` (the welcome
  text made invisible, a crash after the sign-in). Their scenarios end with a `checkpoint` and a wait
  in place of the screenshot. Both broken builds of the Android demo were caught on an Android emulator
  ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)); both of the iOS demo's were caught on an
  iOS simulator ([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).
- `report.json` has a `verdict`: one criterion per step, per check and per compared checkpoint with
  `pass`, `fail` or `unsure`, a reason and file paths. `verdict.status` is `fail` if any criterion
  fails, otherwise `unsure` if any is unsure, otherwise `pass`.
- MCP `take_screenshot` takes `full_size: true` to send the image at the file's full size.

### Changed

- A scenario run whose steps all pass now ends as FAIL when one of the checks above fails. No option
  switches the checks off, and `continue_on_failure` does not apply to them. Every run makes a few
  more device reads, before the first step and after the last.
- `tapdance run` ends with PASS, FAIL or UNSURE, and `report.md` is headed by the same word. A run
  where nothing failed and something could not be decided now says UNSURE where it said PASS: a
  scenario without a `checkpoint` step, or one that names no app. The exit code is still 0, and
  `status` in `report.json` is still `pass`.
- MCP `take_screenshot` sends the inline image scaled down so its longer side is at most 1000 px (a
  1080 × 2400 screen comes as 450 × 1000) and reports both sizes in `image`. The file on disk keeps
  its full size. A PNG that cannot be scaled is sent at full size with a note. No new dependency: the
  PNG code is Tapdance's own. Run once on an Android emulator ([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)); not yet on an iOS simulator.

### Fixed

Found in the first runs of the features above on a device: the first six on Android
([evidence](docs/testing/evidence/2026-12-13-proof-broken-builds.md)), the last two on iOS
([evidence](docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)). The Android ones are unit-tested; the
folder, the last line, the pixel numbers and the step count then ran on an iOS simulator.

- The folder of a run is complete on its own: the crash buffer and the fault-level log lines the
  checks read are saved in it as `checks-crashes.txt` and `checks-fault-logs.txt`, and `proof.md`
  links them by name. They were listed by their path in the session's artifacts folder.
- The last line of `tapdance run` counts what the verdict counts (steps, checks, compared
  checkpoints): `FAIL … · 1 failed, 0 unsure, 12 passed`. It counted steps only, so a run that failed
  on a check said "FAIL … 9 passed, 0 failed".
- `fault_logs` gives the same answer for the same Android crash: when the crash ended the app's
  process, the fault-level lines of the process the crash lines name are counted. It was `unsure`
  when the process was already gone and `fail` when it was not.
- When the scenario's own install (`app.path`) fails, `crashes` and `fault_logs` are `unsure`. They
  said "pass … during the run" for an app that did not run.
- A screenshot comparison gives the number of changed pixels, the number compared and the rows left
  out for the status bar, not the share alone.
- `Running "<name>" (N steps)` counts the install of `app.path`, as the step lines after it do.
- `fault_logs`, `tapdance logs --level fault` and `--level error` no longer take "faulted in" and
  "faulting" for a fault. XCTest writes such lines in the app's own process each time the screen is
  read, so a healthy iOS run failed `fault_logs` with 191 lines.
- The iOS demo scenario presses Return after the password, so no text cursor is in a field at its
  checkpoint. A cursor drawn in one run and not in the other failed the comparison of the same build.
- On iOS the `crashes` check waits for the crash report, up to 15 seconds, when none is there and the
  app wrote fault-level lines during the run. A simulator writes the report some seconds after the
  crash, so the check passed for a build that crashed two seconds before the run's last step. Run
  again on an iOS simulator: the check failed with the report saved.

## [0.6.2] - 2026-12-12

Fixes from the third run of the deployed Tapdance Cloud service. Unit-tested only; none has run on a
device yet. Simlock (0.6.0), agent-device (0.21.36 with its patches), the worker guard and
`scripts/host-setup.sh` are unchanged.

### Changed

- The warning of `tapdance ui tap` with a ref that has no `~s…` suffix now says that such a ref is
  accepted only right after an inspect and is not checked against the screen it came from.

### Fixed

- The refs in the list of changes of a tap with `--settle-ms` were still refused by the next tap
  ("minted from a superseded snapshot generation"). They were compared with a read of the whole
  screen, which numbers the elements differently from the list. After the settle, the tap now reads
  the interactive elements once more, as `ui inspect` does, and pins the refs to that read. The rule
  is the same: a ref is pinned when that read has exactly one element with that role and label and it
  has that ref.
- A ref without its `~s…` suffix, used after a tap that listed changes, failed with `DEVICE_ERROR`
  and a fix that named the ref of another element. It now fails with `ELEMENT_NOT_FOUND` and the fix
  to inspect again, like any other stale ref.
- `tapdance artifacts` showed the size of the first part next to a recording in several parts. It now
  shows the size of all its parts together.

## [0.6.1] - 2026-12-11

Fixes from the second run of the deployed Tapdance Cloud service. Unit-tested only; none has run on a
device yet. Simlock (0.6.0), agent-device (0.21.36 with its patches) and `scripts/host-setup.sh` are
unchanged; the share-link change is in the worker guard, so it reaches a host when the host is set up
from this version.

### Changed

- A long Android recording that comes back as several MP4 parts is one recording. `tapdance record
  stop` prints the paths on stdout as before, one per line, and says on stderr that they are one
  recording (`1 recording in 4 parts, 520 s of video`), with agent-device's warning when it gave one.
  `tapdance artifacts` lists the parts under their recording. The parts are not joined. In JSON and in
  the MCP tools, a part carries `partOf` (the recording's id) and `stop_recording` also returns
  `capturedDurationMs` and `warning`.
- `tapdance ui tap` with a ref that has no `~s…` suffix adds a warning: the ref was matched on the
  screen as it is now (agent-device backend).
- `tapdance device push` into a folder that does not exist says so: "the folder <folder> does not
  exist in <app id>'s sandbox; push does not create folders". `tapdance device pull` of a file that is
  not there says "<path> does not exist in <app id>'s sandbox". Both stay `USAGE`.
- Share links: a browser past the number of browsers a link allows is told "This link has already
  been opened in the number of browsers it allows. Ask for a new one." The guard says so only to a
  request that presented that link's own secret; an unknown or wrong secret gets the answer it got
  before.
- `tapdance view --help` says that `--ttl` is in minutes, 1 to 240.
- Docs: an Android recording longer than about 170 s comes back as several MP4 parts, and
  `tapdance view --list` shows only links that still work.

### Fixed

- `tapdance ui tap --ref <ref> --settle-ms <ms>` refused a ref that `ui inspect` had just printed
  ("minted from a superseded snapshot generation"): the screen was read before the tap, which made the
  ref stale. With a ref that has its `~s…` suffix, the screen is now first read after the tap (not
  with `--no-settle` or `--inject`).
- The refs in the list of changes of a tap with `--settle-ms` were stale when the command returned.
  A ref is now pinned to the last read of the screen when that read has exactly one element with that
  role and label and it has that ref.
- The warning of a tap with `--settle-ms` that changes nothing is given also when the element sits
  inside a disabled element: `"<label>" is inside a disabled element; the tap had no effect`.

## [0.6.0] - 2026-12-11

Fixes from the first run of the deployed Tapdance Cloud service, view-only share links for the live
viewer, and a patch for long Android recordings. Simlock (0.6.0) is unchanged. agent-device stays at
0.21.36 with one more patch. `scripts/host-setup.sh` gains one step for `--public-https` hosts.

### Added

- `tapdance view --share [--ttl <minutes>] [--viewers <n>]` prints a view-only link to the leased
  device's live screen, served by the worker guard on the device's host; `tapdance view --list` and
  `tapdance view --stop` show and revoke links. The guard serves it only when `allow.shareLinks` is
  `true` in the worker policy (default `false`). `scripts/host-setup.sh --public-https` turns it on for
  a host with no policy file yet and never changes an existing value. Unit-tested only; not yet opened
  in a browser through a real host ([threat model](docs/security/threat-model.md)).
- `tapdance device release --stop-machine` (Tapdance Cloud): stops the account's machine after the
  release. It is not stopped while another lease is visible from this computer (warning, exit 4).
- Scenario step `clear_app_data`. `tapdance run --help` lists the step types and shows an example.
- `tapdance device pull` and `push` accept one subfolder under the shared and sandbox folders.
- `tapdance doctor` on Tapdance Cloud asks a running machine about the recorded lease, and warns when
  the host's agent-device version differs from this computer's.

### Changed

- Tapdance Cloud: `tapdance device lease` and `tapdance run` wait up to 10 minutes for a new machine
  in one call. The MCP tool and the SDK keep 120 seconds by default (`machineWaitSeconds`). The
  notice now says how long this call waited.
- `tapdance ui tap` prints the refs of added and still-on-screen elements pinned to the snapshot they
  came from (`@e7~s4`).
- `tapdance report` removes more: emails, the home path, the user and host names in any case, and
  the worker label. The Tapdance Cloud account, balance and machine address are left out. The footer
  says that IP addresses and other computers' names are not removed.
- File names for the app sandbox in `device pull` and `push` are limited to `[A-Za-z0-9_.+-]`.
- The MCP tool `inspect_screen` returns single-line JSON. Clearer wording for `install_app` and the
  clipboard tools.
- `tapdance view` prints this computer's real `user@host` in its ssh hint.

### Fixed

- A recording whose stop failed is no longer forgotten: a later `tapdance record stop` reaches the
  device, and `tapdance record start` stops the old recording once and tries again.
- agent-device patch: an Android recording longer than one chunk could fail at the chunk change or
  at the stop, because the wait for the on-device recorder treated a process that was already gone
  as an error. Tested against a mocked device only; until it has run on a device, keep Android
  recordings under about 2.5 minutes ([troubleshooting](docs/troubleshooting.md)).
- A tap with `--settle-ms` on a disabled element returns a warning instead of only "same screen".

## [0.5.0] - 2026-12-11

Opt-in feedback: a new command, a new MCP tool and a new config key, all off until the user turns them
on. Simlock (0.6.0), agent-device (0.21.36) and `scripts/host-setup.sh` are unchanged.

### Added

- Opt-in feedback, off by default. `tapdance feedback --sentiment <sentiment> --message <text>
  [--feature <name>] [--context <text>]` and the MCP tool `send_feedback` send one short note to
  Tapdance Cloud for the logged-in account: the sentiment, the message, the feature and context when
  given, and the Tapdance version. Nothing is sent until `feedback.enabled` is `true` in the user config
  (`tapdance config set --global feedback.enabled true`); a project file cannot turn it on, and until
  then the MCP server does not list the tool. A note that looks like it holds a secret or an email
  address is refused, not cleaned and sent. Unit-tested against a mock of the service only
  ([Tapdance Cloud](docs/cloud.md#feedback)).

## [0.4.2] - 2026-12-10

One fix to `scripts/host-setup.sh`, found when a new Tapdance Cloud machine's setup ended on a dropped
download. The CLI, Simlock (0.6.0) and agent-device (0.21.36) are unchanged.

### Fixed

- `scripts/host-setup.sh`: a download that fails (Node, the JDK, the Android tools, Caddy's key) is tried
  three times. One connection reset during the JDK download ended the whole setup of a new machine;
  `curl --retry` does not retry that error.

## [0.4.1] - 2026-12-10

Two message fixes for the Tapdance Cloud client, found when 0.4.0 ran against a real machine. Simlock
(0.6.0), agent-device (0.21.36) and `scripts/host-setup.sh` are unchanged.

### Fixed

- Tapdance Cloud: a lease refused because another lease still runs on the machine is told the Tapdance
  Cloud way and is retryable (`NO_CAPACITY`). On a real machine 0.4.0 showed the self-hosted advice
  about `policy.json` as a `DEVICE_ERROR` that was not retryable.
- Tapdance Cloud: the hint for a wrong or revoked API key no longer says to copy the key again (a key
  is shown only once) and names `TAPDANCE_API_KEY`, which is used before a saved key.

## [0.4.0] - 2026-12-10

**New: the client for Tapdance Cloud** (`tapdance login`, `provider: "cloud"`), where your agent leases
Android emulators on a machine that Tapdance Cloud runs for your account. The service is not open yet,
and this client is unit-tested against a mock of the service only: it has never run against the real
service or a real Tapdance Cloud machine. Tapdance is under the MIT License again. Simlock (0.6.0) and
agent-device (0.21.36) are unchanged, so hosts on 0.2.x and 0.3.x keep working with it.

### Added

- `tapdance login` and `tapdance logout` (C-08). `login` checks an API key with the service and saves
  it in `~/.tapdance/credentials.json` (mode 600); it prompts with hidden input or reads
  `--key-stdin`. A key in `TAPDANCE_API_KEY` is checked and used as it is, never saved. `logout`
  releases this session's lease, then removes the saved key and this computer's guard token for the
  machine.
- `provider: "cloud"` for Android (M-08), set with `tapdance init --mode cloud` in the per-user
  config; a project config cannot choose it. A lease asks the Tapdance Cloud API to create or start
  the account's machine and reports the wait as a retryable `PROVIDER_UNAVAILABLE`. Device calls go
  from your computer straight to the worker guard on that machine over HTTPS, never through the API.
  The guard token is made on your computer; the service only ever gets its SHA-256.
- `tapdance doctor` reports the cloud login, the balance and the machine; `devices` and `workers` list
  the machine and say when the first lease will start it.
- `tapdance worker guard trust --hash-stdin`: trust a token made on another machine by its SHA-256,
  so the host never sees the secret.
- `scripts/host-setup.sh --public-https HOSTNAME` (Linux): serve the guard at `https://HOSTNAME` with
  Caddy instead of Tailscale.
- [docs/cloud.md](docs/cloud.md): setup, what each refusal means and what to do, and what is verified.

### Licence

- Changed: Tapdance is licensed under the MIT License again (was GNU AGPL-3.0-only). The npm versions
  0.1.0 to 0.3.1 were published under AGPL-3.0-only, and copies obtained under it keep those terms.
  Every dependency Tapdance ships with is under MIT, ISC or a BSD licence.

## [0.3.1] - 2026-11-09

Fixes from the first field check of 0.3.0's auto mode (#167-#169), and a README that starts with the
prompts that let your agent do the setup. Simlock and agent-device are unchanged. The fixes are
unit-tested, including the field run's own reproduction tests; the field check of 0.3.1 is still to run.

### Fixed

- Auto mode starts its own stopped machine even when another connect target is offline (#167); a lease
  that names auto mode's own machine with `--target` uses auto mode too.
- A lease for a model no host has reports the refusal of the host that answered, not the silence of an
  offline one (#168).
- `tapdance machine auto` shows each machine's real state (running, stopped); "Started machine …" is
  printed as information, not as a warning (#169).

### Changed

- README: the prompts that let your agent do the setup come first; the manual steps follow.

## [0.3.0] - 2026-11-09

**New: `tapdance machine`** makes the machines that run the phones in your own Google Cloud (Android)
or Scaleway (iOS) account, with your own logged-in `gcloud` or `scw`, and removes them again; auto
mode brings one up when your agent needs a phone. Simlock (0.6.0) and agent-device (0.21.36) are
unchanged, so hosts on 0.2.x keep working with it. Google Cloud and a Scaleway Mac set up with
`--server-id` ran for real; renting a Mac with `create` has not. The review fixes listed under
Changed are unit-tested only.

### Changed

- `tapdance machine destroy` always asks you at a terminal: it takes no `--yes`, refuses with no
  terminal, and stops a create of that machine that is still running before it removes anything.
- Auto mode creates or rents a machine only when no host serves the platform; other lease errors
  reach the agent unchanged. One create per machine at a time (a lock), and a failed background create
  is tried again at most every 10 minutes. `--delete-after-days` only reminds you; nothing is deleted
  automatically. `machine auto on` and `machine create` refuse while this computer leases from its own
  local worker.
- Google Cloud resources are reused or deleted only when their exact name and label or description
  mark them as this machine's; the leftovers check matches exact names. A create resumes by starting a
  stopped VM. A Scaleway Mac rented by an earlier, interrupted run is adopted instead of rented again.
- Safer setup: the Mac's temporary passwordless sudo rule is also removed after the auto-login step;
  Scaleway's IP and ssh user are checked before use; the project ssh key is deleted once it is on the
  Mac; child processes are killed with their whole process group on timeout; the endpoint read from a
  machine must be on `*.ts.net`; Tailscale auth keys are redacted from errors and logs.

### Added

- `tapdance machine create / list / stop / start / destroy` (stage 5.1, "bring your own cloud,
  self-run"): from the agent's machine, one command creates an Android host on a Google Cloud N2 VM
  (`--cloud gcp`) or an iOS host on a Scaleway Mac mini (`--cloud scaleway`) in your own account, with
  your own logged-in `gcloud` or `scw`, sets it up with `host-setup.sh` → `host up`, joins it to your
  tailnet and runs `tapdance connect`; one command removes it with everything made for it and checks
  that nothing billable is left. Resumable create steps, idle stop for Google Cloud by default,
  Scaleway's 24-hour minimum confirmed before renting and automatic deletion at the 24-hour mark
  (`--keep` turns it off), cost estimates in `list`. Tapdance never asks for, reads, prints or stores
  cloud credentials. `--cloud gcp` ran for real, and `--cloud scaleway --server-id` on a Mac the owner
  had rented (docs/testing/evidence/2026-11-09-byoc-self-run.md); renting a Mac with `create` is
  unit-tested only.
- `examples/ios-compat-demo`: a UIKit app on the legacy compatibility screen with an 80-level view tree,
  for the agent-device checks in #153.
- `machine create --cloud scaleway --server-id <id|name>` sets up a Mac mini you rented yourself. Without
  it, `create` first looks for a Mac already in your project and asks to use it (in a script it stops
  and names it); `--new` rents another anyway. Auto mode never rents a Mac while the project has one of
  yours. When it does rent, it picks the cheapest Mac mini in stock in any Mac zone unless `--type`/`--zone`
  say otherwise.
- `tapdance machine auto on|off` (auto mode): a lease (CLI or MCP) that finds no host for the platform
  starts the stopped machine, or creates one in the background and answers with a retryable error that
  carries the Tailscale approval link; `--delete-after-days` reminds you to destroy a long-stopped
  Android machine;
  Macs only with `--accept-mac-day`. The SDK gains a generic `machineAuto` option for it
  (`TapdanceOptions`); it holds no cloud code. Ran for real on Google Cloud (create on a lease, idle
  stop, start on a lease).
- `machine create` checks that billing is on for the Google Cloud project, and connects with
  `--platform`, so leases route to the right machine.
- `host-setup.sh --tapdance-version X.Y.Z` installs `tapdance-cli` from npm instead of building from
  source; `machine create` passes its own version (`--setup-ref` builds a git ref instead).
- `host-setup.sh --tailscale-auth-key-stdin` (a pre-approved Tailscale auth key on stdin, handed to
  `tailscale up` through a mode-600 file deleted right after) and `--tailscale-hostname`.
- `macos-auto-login.sh --password-stdin`.
- The npm package carries `host-setup.sh` and `macos-auto-login.sh` in `dist/assets`, so `machine
  create` copies the scripts that match the CLI.

### Fixed

- Scaleway: `scw ... list zone=all` does not list Macs in `fr-par-1`, so `scaleway-leftovers.sh` and
  `machine destroy`'s check could report nothing left while a Mac there billed. Every Mac zone is now
  asked by name; the script also prints `scheduled_deletion=false` instead of `?`.
- `worker restart --force` ends running leases in Simlock first, so `device status` no longer says Ready for
  a lease the restart took away (#163).
- `host warm` reads back the spares it set ("android 1, ios 0") instead of Simlock's held-back slots.
- `host-setup.sh` on Ubuntu 24.04's cloud image (found by `machine create` on Google Cloud): the
  emulator needs `libnss3` (also named by `doctor`); the systemd user manager is restarted after the
  user joins `kvm` when `setfacl` is missing, so the worker can open `/dev/kvm`; and `host up` runs under
  `sg kvm` when the setup's own login predates the group.

## [0.2.1] - 2026-11-09

A fix for the worker guard; update every host (`npm install -g tapdance-cli@latest`, then `tapdance
host up` or `tapdance worker restart`). Simlock is unchanged (0.6.0), so machines on 0.2.0 and 0.2.1 work together.

### Changed

- Worker guard: an app install or reinstall must name an upload this client made through the guard;
  requests without one, or with an install source, are refused. Only `diff snapshot` passes the guard.
  The guard also remembers the upload id a finalize reply names. On a real host on 2026-11-09, seven
  forged install requests were all refused ([evidence](docs/testing/evidence/2026-11-09-byoc-self-run.md)).

## [0.2.0] - 2026-11-08

**Upgrade every machine together.** Tapdance 0.2.0 runs Simlock 0.6.0, which cannot talk to the
Simlock 0.5.0 in Tapdance 0.1.x. Update the agent's machine and every host (`npm install -g
tapdance-cli@latest`, then `tapdance worker restart` or `tapdance host up` on each host). Not yet run
on a real device: the run is tracked in #153 (since run: [evidence](docs/testing/evidence/2026-11-09-byoc-self-run.md)).

### Changed

- The README, local guide and gateway guide say Tapdance is on npm.

- Simlock 0.6.0 (was 0.5.0) and agent-device 0.21.36 (was 0.21.35), exact pins (#143). Unit-tested
  only: no real device has run on these versions yet. Simlock 0.6.0 makes every emulator and
  simulator a copy of a seed that serves one lease and is deleted at its release, takes a per-user
  lock for a worker, and speaks protocol 75, so a gateway and its workers must all move to 0.6.0
  together. Simlock 0.6.0 still pins `@agent-device/proxy` 0.21.35; it is not overridden.
- Tapdance's patches are re-keyed: `patches/agent-device@0.21.36.patch` (landscape taps on iOS, #56)
  and `patches/simlock@0.6.0.patch` (stale `ready` Android records fixed on every reconcile, #94; the
  guest CPU logged when an Android boot snapshot is saved, #103). The #103 line is now "Saving the
  Android boot snapshot" with `sourceId` and `busy`, logged once per device kind when Simlock makes its
  seed, instead of "Capturing the Android clean baseline" per device;
  `tapdance worker logs --contains "boot snapshot"` finds it.
- `doctor` expects Simlock 0.6.0. The lease request line no longer says a released device "is being
  restored from its snapshot": it is removed, and a fresh copy of its kind starts.

## [0.1.1] - 2026-11-08

### Fixed

- The MCP server reports this package's version to clients; it always said `0.1.0`.
- Unit tests allow 60 s each on CI (30 s locally), so the release workflow's slower macOS runner no
  longer fails them on time limits.

### Changed

- The README, installation guide and walkthrough install from npm: `npm install -g tapdance-cli`.

## [0.1.0] - 2026-11-08

First release on npm, as `tapdance-cli`.


First slice. Tested end to end on one Mac: iOS simulators against the local worker
([evidence](docs/testing/evidence/2026-11-01-local-ios.md)), through a gateway with a joined worker
([evidence](docs/testing/evidence/2026-11-01-gateway-single-host.md)) and through device-only mode
([evidence](docs/testing/evidence/2026-11-01-worker-guard.md)); Android emulators
([evidence](docs/testing/evidence/2026-11-01-android.md)); AXe as the iOS UI backend
([evidence](docs/testing/evidence/2026-11-01-axe.md)). Since then also across machines in device-only
mode, including Android on a Linux/KVM host (a Google Cloud N2 VM), iOS on a rented Mac mini, and one
agent reaching both at once (sections below and [STATUS.md](STATUS.md)). A gateway with a joined worker
has run on one Mac only.

### Added

- Five packages: `@tapdance/core` (contracts, config, errors, sessions, artifacts),
  `@tapdance/provider-simlock`, `@tapdance/sdk`, `@tapdance/mcp`, and the `tapdance` CLI.
- A `DeviceProvider` contract with one implementation backed by
  [Simlock](https://github.com/callstackincubator/simlock) 0.5.0 (patched, see below) and
  [agent-device](https://github.com/callstack/agent-device) 0.21.35, serving both local workers and
  self-hosted gateways. `provider: "cloud"` is reserved and fails with `NOT_SUPPORTED`.
- CLI commands: `init`, `doctor`, `config`, `devices`, `workers`, `device lease/status/renew/release`,
  `app install/launch/stop/list`, `ui inspect/tap/swipe/type/wait/alert/key`, `screenshot`,
  `record start/stop`, `logs`, `artifacts`, `view`, `report`, `gateway setup/token/status`,
  `worker check/install/login/logout/start/stop/status/logs/restart`, `simlock`,
  `tools list/doctor/versions`, `tool`, `asc`, `android`, and `mcp`.
- `--json` output, results on stdout and progress on stderr, and stable exit codes (2 to 12).
- Scenario files ([docs/scenarios.md](docs/scenarios.md)): `tapdance run <file>` replays a YAML or JSON
  flow on the session's device and writes a PASS/FAIL report with an evidence folder; exit code 12
  (`SCENARIO_FAILED`) on a failed step. SDK: `runScenario`, `loadScenario`, `scenarioFromToolCalls`.
  `tapdance run` passed on a real iOS simulator and Android emulator
  ([evidence](docs/testing/evidence/2026-11-01-device-state-and-profiles.md)); MCP `run_scenario` and
  the failure report are tested against FakeProvider only.
- Device-only mode for personal Macs (`tapdance worker guard`); `worker login` requires
  `--accept-gateway-exec`.
- `devices install`, MCP `list_apps`, and `config set-token --endpoint` (a token bound to its endpoint).
- Google's Android CLI targets the leased emulator with `--device=<serial>`; AXe finds SwiftUI text
  fields by placeholder and waits for a just-launched app's accessibility tree.
- An MCP server over stdio and Streamable HTTP (bearer token) with 41 tools; the full list is in
  [docs/mcp.md](docs/mcp.md).
- Session-scoped leases with a detached keepalive, `--hold`, idle release and a per-session lock.
- Local artifact storage with a per-session manifest.
- A loopback browser viewer (`tapdance view`) with live H.264 video, input, and human take-over and
  hand-back (`HUMAN_HELD`).
- Host checks for Xcode, the Android SDK and KVM, with no software-emulation fallback.
- Guided self-hosting: `gateway setup`, `gateway token`, `worker login` (outbound `wss://` uplink).
- An external tool registry (metadata only) for `asc`, `android`, `axe`, `maestro`, `fastlane` and
  `xcodebuild`, with argument forwarding, approved environment, timeouts and `asc` read-only by
  default for agents.
- An optional AXe backend for iOS simulators (`ios.uiBackend: "axe"`), run on a real Mac
  ([evidence](docs/testing/evidence/2026-11-01-axe.md)).
- `tapdance report` for redacted, issue-ready bug reports, and GitHub issue templates.
- Reference Terraform and install scripts for a Google Cloud N2 Android worker, applied on real VMs
  ([evidence](docs/testing/evidence/2026-11-03-gcp-n2-android.md)).
- `worker guard install` / `uninstall`: the worker guard as a LaunchAgent (`dev.tapdance.guard`) or
  systemd user unit, with `--keep-awake` (`caffeinate -i`) on macOS.
- One-command host setup: `host up` / `status` / `down` on the device machine, `connect` on the
  agent's machine, and `scripts/host-setup.sh` / `scripts/host-setup.ps1`.

### npm package (2026-11-08)

- `scripts/pack-npm.mjs` builds one npm package, `tapdance-cli` (command `tapdance`), with the workspace
  packages and the patched Simlock and agent-device bundled. `.github/workflows/release.yml` tests,
  packs, smoke-tests and publishes it on a version tag through npm trusted publishing
  ([releasing](docs/releasing.md)). 0.1.0 is on npm. Unit tests allow 60 s each on CI, where the
  release workflow's macOS runner is slower than a developer's Mac.

### Worker guard (2026-11-08)

- Screenshot and recording outputs are accepted only in the temporary-file form agent-device's own
  client sends a remote daemon, and options that name files on the host are refused for every
  command.

### Changed

- Docs reorganised for readers: a shorter README, a docs index (`docs/README.md`), a glossary, and
  merged and renamed pages.
- `tapdance init --mode local` now names `tapdance worker install` as the first next step (it said
  `worker start`, which skips the first-time setup), and the session-id note `tapdance connect` prints
  points at `docs/agents.md`.

### Code review fixes (2026-11-08)

- Config and credentials files with a `__proto__`, `constructor` or `prototype` key are refused with
  `CONFIG_INVALID`; `viewer.host` is now read only from the user config or `view --host`.
- In local mode the operator token is sent only to the origin it is bound to.
- Redaction also covers per-origin token maps, credentials in URLs and `Basic` authorization.
- Simlock's nested exec error event keeps its code (a command past its time limit is `TIMEOUT`, not
  `DEVICE_ERROR`); time limits and dropped connections while a response streams in are `TIMEOUT` or
  `PROVIDER_UNREACHABLE` instead of an internal error; a restarting Simlock daemon is a retryable
  `PROVIDER_UNREACHABLE`.
- Long device calls (host builds, installs from CI, recordings) no longer get idle-released while
  they run. A lease on a removed connect target is not reused, and `device release` says that host
  keeps the device until its time limit.
- Host builds refuse a scheme, configuration or Gradle task starting with `-`; the build cache keys
  Xcode settings by list, so builds that used them rebuild once.
- Worker guard: the lease id is checked where Simlock reads it; audit lines are bounded and the log
  rotates at 10 MB (`audit.log.1`); upload and artifact ids expire an hour after last use.
- `worker guard revoke` with an unknown id exits 2; `mcp --http` on a taken port reports `USAGE`;
  `tapdance view` closes promptly with a page open and stops when the lease ends; numeric options are
  range-checked; `gateway token` fails without a secret; `gateway setup` keeps the rest of
  `~/.tapdance/config.json`; the pairing token file is written mode 600 through a temp file;
  `host-setup.sh` runs nothing if its download is cut off; a missing AXe binary no longer crashes the
  process.
- Removed: the unused `stream-framing` module and `androidInstallHint` export, and `@tapdance/core` as a
  dependency of `@tapdance/mcp`.

### Stage 4: one agent, several hosts

Proven on 2026-11-07 from a Linux VPS with a Google Cloud N2 host (Android) and a rented Mac mini (iOS)
([evidence](docs/testing/evidence/2026-11-07-two-hosts-android-ios.md), [guide](docs/guides/android-and-ios.md)).


- `tapdance connect <endpoint>` adds the host as a named connect target (`--name`, `--platform`)
  instead of replacing the endpoint; its token is saved per origin in `credentials.json` (`tokens`,
  mode 600) and sent only there. An older single `endpoint` and its token keep working and become the
  first target on the next `connect`. `tapdance connect --list` and `tapdance disconnect <name|endpoint>`.
- New user-only config key `targets`. A project file's `targets` is ignored with a warning;
  `TAPDANCE_ENDPOINT` or a project `endpoint` still selects one host.
- Leases go to the first target that answers and serves the platform (and model or OS version);
  `device lease --target <name>` and `lease_device` `target` pick one. Every later call about a lease
  goes to the host that granted it. A host that does not answer fails its platform's leases within
  seconds with retryable `PROVIDER_UNREACHABLE` naming it and the targets that are up; another platform
  is never used instead. One lease per session, as before.
- `doctor` prints one section per host and is OK while one host is usable; `devices` prints one
  section per host and `--json` / `list_devices` add `hosts`.
- `doctor` on a gateway with only an agent token reads each worker's capabilities and capacity from the
  gateway's `/v1/status`, with a row per worker, instead of failing "capability not reported".
- Field-test drivers: `cli-checklist.sh` suites `two-hosts` and `host-down`; MCP checklists
  `mcp-two-hosts.json` and `mcp-host-down.json`, and `expectError` steps.
- From the field run: `connect <endpoint> --name <existing>` moves that target to the new endpoint (keeps
  its place and platforms, drops the old address's token) instead of refusing; `doctor` reports a target
  that does not answer within the 5 s lease probe as down at once, instead of after its own two 15 s tries
  (about 30 s with a hung host).
- After the run (#137, #138): iOS "Runner command deadline exceeded" (agent-device's test runner still
  starting, the first command after a cold lease on a slow host) is retryable `PROVIDER_UNREACHABLE`; a
  read is retried once at once, an action goes back to the agent with "read the screen first". `devices`
  no longer prints capacity for a platform a host cannot run (iOS on Linux, Android without an SDK);
  `--json` / `list_devices` mark it `served: false`, and the merged capacity counts only hosts that can
  run the platform. Unit-tested.
- After a review of the stage 4 change: a session whose lease sits on a target that was removed or
  re-pointed could neither release nor lease again (the router threw before the SDK could catch it); it
  now releases the record. `connect` with a wrong token for a second host failed only as a warning and
  reported "Connected" (exit 0); a refused token now fails. Leases prefer a target with a free slot or a
  warm spare, and skip one with no capacity for the platform, instead of queueing on the first that
  lists it. The 5 s target probe also bounds the device list, not only healthz. `config.json` and
  `credentials.json` are written to a temp file and renamed. `lease_device` `reuse` with another
  `target` no longer returns the lease from the first. `connect --platform any` clears a limit. The
  saved per-origin token wins over an older token bound elsewhere. Unit-tested.

### Added in the field-test round (issues #1–#19)

- Device-state tools through one allowlisted device-command channel that also works through the worker
  guard: `set_device_setting`, `push_file`/`pull_file`, `notifications`, `uninstall_app`,
  `clear_app_data`, `measure_performance`, `launch_app` arguments and Android intents; CLI `device
  setting|push|pull|notifications|perf`, `app uninstall|clear`.
- Worker guard: uploads and artifacts bound to the client that created them; policy switches
  `allow.settings`, `allow.files`, `allow.notifications` (off by default), `allow.perf`.
- `.aab` installs via bundletool.
- Android device profiles (`device profile create|edit|list|delete`, `device lease --profile`), booted
  read-only so every lease starts from the prepared state.
- `request_human` (MCP), `device done` (CLI) and the viewer's Hand back answering it.
- Scenario files and `tapdance run` / `run_scenario` with a PASS/FAIL report (exit code 12).
- `host up|status|down`, `connect`, `worker guard install|uninstall`, `scripts/host-setup.sh`.
- Docs: Android proven locally; repository URL `github.com/mirzemehdi/tapdance`; purchase-testing guide.

### Added after the first field run (issues #20–#25)

- Guard forwards agent-device's upload headers: app installs through the guard work for large apps.
- `tapdance host pause` / `host resume`, `host down --all`, `host token` (clipboard, fingerprint),
  `host up --warm android=N,ios=M`; `worker stop` also shuts down the worker's devices, and `worker start`
  resets stale device records when nothing is leased.
- Viewer: Tailscale names allowed, screenshot mode where browsers forbid the video decoder, errors in
  the banner.
- `host-setup.sh` installs prerequisites (one confirmation, checksummed official downloads); pnpm
  without sudo; Tailscale without HTTPS certificates served over HTTP inside the tailnet.

### After field runs 2 and 3 (issues #30–#38)

- `device request-human` (the CLI form of `request_human`), `worker cleanup` (release device claims of
  dead agent-device processes), `view --tailscale` (the viewer over https through `tailscale serve`),
  `ui inspect --bounds`, `ui tap --inject` and MCP `tap` `inject` (Android raw input taps).
- Fixed: leases failing with "owned by session …" while emulators were recycled in a loop (one
  agent-device session per lease; stale claims released before each lease through the guard, at
  `worker start` and for local leases); `ui tap` ignored by the Android file picker and share sheet (a
  tap that changed nothing there is repeated as a raw input event); `ui swipe --until` missing rows
  whose label merges several texts; `doctor` calling a slow-to-connect https guard unreachable;
  `connect` saving an address that does not answer or an `http://` one the guard no longer serves;
  `device release` printing "Released" when the worker could not be reached; `host-setup.sh`
  downloading the emulator and a 1.5 GB image on Linux without KVM.
- Changed: an emulator's notification list is readable through a worker guard by default
  (`allow.inspection`); posting, and reading a physical phone's, still need `allow.notifications`.

### After field run 3 (issues #39–#44)

- `host warm`, `app kill` (MCP `kill_app`), `ui sequence` (MCP `tap_sequence`), `ui inspect --system`
  (MCP `inspect_screen` `system`), `device setting browser-first-run off`, `device request-human
  --no-wait` / `--cancel` (exit 13 `CANCELLED`), `devices install --image-tag` (Play Store and ATD images).
- Changed: `ui wait` / `wait_for` up to 10 minutes; `orientation landscape` means `landscape-left`;
  the viewer accepts its allowed names on any port; `view --tailscale` tries `sudo -n tailscale serve`.
- Fixed: Android missing when a stray adb server sat on Simlock's port (`worker start/restart` stop it;
  `doctor` and `devices` say so); `host up`'s run-again hint dropping `--warm`.

### After the iOS field run (issues #45–#50)

- Builds on the host from allow-listed git repositories: `host builds enable|disable|status|key`,
  `app build`, MCP `build_app` (off by default; protected refs; credentials stay on the host).
- Scoped guard tokens (`worker guard pair --scope`, `host up --scope`); `docs/security/threat-model.md`.
- iOS: `device push --to files` / `pull --files` (Files app), `device clipboard`, `app launch --locale`,
  Notification Center open/close, `app list` from simctl, alert get from the screen, status-bar time read.
- Changed: iOS wifi/airplane are refused (the simulator cannot go offline) instead of faking the status
  bar; posting a notification to a simulator or emulator needs `interaction`, not `notifications`.
- Fixed: `perf memory` refused by the guard.

### After verifying #42–#44 (issues #51, #52)

- Fixed: `ui sequence` firing early after gaps of 2.15 s or more (32-bit shell arithmetic); `ui inspect
  --system` failing (UiAutomation held by agent-device's helper, no /dev/tty); `record stop` losing a long
  recording to agent-device's 90 s download limit; the CLI crashing on EPIPE when piped to `head`.
- Added: reading `device setting orientation`; `browser-first-run off` also skips Chrome's notifications
  promo; builds tolerate a submodule the host cannot fetch; the guard service PATH includes Homebrew and
  `JAVA_HOME`.

### Field run 4 (issue #53)

- Fixed: iOS builds compiled x86_64 as well and failed for Kotlin Multiplatform apps that declare only
  `iosSimulatorArm64`; builds now use the host's simulator arch only. A failed build's error names its
  cause (compiler errors, Gradle's "What went wrong", the failed build commands) instead of a raw tail.
- Added: `app build --xcode-setting KEY=VALUE` (MCP `xcode_settings`, a short allow-list of keys) and
  `--verbose`; by default the CLI shows only steps, errors and the outcome.
- Fixed: a guard restart (an update) cut a running agent off its lease ("not this token's lease"); the
  guard now keeps lease ownership in `~/.tapdance/worker/leases.json`. agent-device's diagnostics for a
  failed request were refused by the guard; they now reach the session's owner.
- Fixed (#57): iOS builds were unsigned, so the app had no entitlements and Keychain failed (-34018);
  they are now signed ad-hoc like Xcode's Run (checked on Pianolune: `application-identifier` embedded).
- Fixed (#59): `logs --app` on iOS matched the bundle id's last word instead of the app's executable
  (`Pianolune`); asking for more than 5000 log lines now says it was capped.
- Fixed (#50, #49): `ui alert get` missed a system alert that agent-device answered "no alert" for
  without an error; reading the screen with the app killed gives the "launch it again" hint;
  Notification Center no longer needs a snapshot to find the screen size.
- Added (#58): `ui type --delay-ms` (MCP `delay_ms`), with one automatic retry at 80 ms when a fill
  drops characters; iOS switch rows are tapped at the toggle when a tap on the row changed nothing;
  `dismiss_keyboard` on iOS says why it cannot work (the iPhone keyboard has no hide key) and what to do.
- Fixed (#56): iOS taps did nothing in landscape. agent-device 0.21.35's runner rotated taps against
  its own screen, which runs in a 320 pt legacy compatibility size, so a landscape tap at (437, 342)
  went to (-22, 437). Tapdance ships a pnpm patch (`patches/agent-device@0.21.35.patch`) that rotates
  against the app's window instead. The cause and a corrected tap were checked on an iPhone 17
  simulator; the patched runner itself waits for the host update.
- Added (#59): `device crashes [--app] [--pull <name|latest>]` / MCP `crash_reports`: the leased iOS
  simulator's crash reports (.ips) since the lease began, pulled as artifacts with a summary of the
  exception and the crashed thread. Through a worker guard only reports naming the lease's simulator
  are served.
- Fixed: after a `pnpm install` that moved agent-device (a new version or patch), the worker kept
  running the old copy, because `worker install` stored its absolute path in Simlock's config.
  `worker start` and `worker restart` now point Simlock at the agent-device this Tapdance ships.
- Added (self-test, #58/#49/#50): `ui inspect --app <id>` (MCP `inspect_screen app_id`) switches to that
  app as it is and reads it: Safari after a link-out (any plain read brings the session's app back to
  the front), or `com.apple.springboard` for the Home Screen. `notifications open/close` on iOS with the
  app killed switch to SpringBoard on their own, so Notification Center can be read. A setting read
  prints its value ("Text size is large").
- Added: a Gradle build that stops on an Android SDK package the host lacks (CMake, an NDK, a platform)
  now ends with the exact `sdkmanager` command to run on the host (seen in the self-test: Pianolune's
  audio engine needs CMake 3.31.6). The hint says only the host's owner can do it, and how to ask.
- Fixed (self-test C1): a worker restart during a lease left the lease alive but its device gone, and
  every command failed with "refused: simlock picks the device" (USAGE). That is now LEASE_LOST with
  the fix, and the client clears its session. `worker restart` refuses while leases run unless `--force`.
- Fixed (self-test C5): a release whose calls both failed (the guard restarting mid-release) printed
  "Released" and forgot the lease while the guard still held it, so the next lease hit the session
  limit. It is now kept for another release. A token whose scopes refuse an area that the policy allows
  is told so, with the `worker guard pair --scope` that would allow it, instead of being sent to a
  policy switch that is already on; an upload refused by the guard arrives as FORBIDDEN, not DEVICE_ERROR.
- Fixed (self-test B2): on Android, `ui tap --settle-ms` summarised the status bar first and counted a
  clock tick as "screen changed"; the status bar is left out of both.
- Added (#59): `app launch <id> --console` (MCP `launch_app console`) on iOS relaunches the app with its
  stdout and stderr captured on the Mac, and `logs --app` adds them: `print`/`println` lines (for
  Pianolune: its `Api: REQUEST/RESPONSE` lines) that the system log never has. Through a worker guard,
  `POST/GET /v1/leases/<id>/console`, files chosen by the guard.
- Added (#58): `ui sequence` / MCP `tap_sequence` on iOS. Touches go through the simulator's input
  channel (the live viewer's, not XCTest, whose taps take 300–450 ms each), scheduled on the Mac by the
  worker guard (`POST /v1/leases/<id>/touches`) or by Tapdance in local mode. Measured on an iPhone 17
  simulator: 14 taps at 250 ms, largest start drift 4 ms; timed taps on Pianolune's buttons landed in
  portrait and landscape. `--orientation` for apps that force landscape-right.
- Added (#60): `ui audit` / MCP `audit_screen`, an accessibility check from the accessibility tree
  (unlabelled controls, small touch targets, controls announced alike, unlabelled images), for what a
  manual test would do with VoiceOver, which the iOS simulator does not have.
- Fixed (#58): `ui tap --text` on a row below the fold or under a toolbar failed; it now scrolls the
  text into view (and matches text that is part of a label) and taps it there.
- Added (#60): `device links` / MCP `opened_links`: the links apps asked the system to open, whether
  anything opened them and in which app, and `mailto:` address and subject. Checked on Pianolune:
  "Contact us" → `mailto:<the app's contact address> (nothing handles it)`, Terms → `https (opened in com.apple.mobilesafari)`.
- Added (#49): `device setting language <locale>` on iOS, the device-wide language (checked: Settings
  came up as "Einstellungen" with de-DE). `device notifications tap --text <text>` (MCP `notifications`
  action `tap`) opens a notification the way a person does: on iOS a real swipe right in Notification
  Center, which opened Pianolune after it was killed; a banner tap through `ui sequence --orientation
  portrait` opened it from the Home Screen. Timed iOS steps can drag (`toX`/`toY`), and with
  `--orientation` nothing is read from the app first.

### Self-test run 5 (issues #61–#65)

- Fixed (#61): a build whose `git fetch` failed said only "git fetch failed (exit 128)"; the message now
  ends with git's `fatal:` line and says the host's network is at fault (details.reason HOST_NETWORK). A
  full commit id the host already has builds from its cache when the fetch fails, and builds are kept
  per commit and settings, so the same request reinstalls the earlier build in seconds.
- Fixed (#62): `device setting time|clock|date|voiceover|talkback|locale` and `device storekit` answer
  NOT_SUPPORTED with why and what to use instead, not "Unknown setting".
- Fixed (#63): `record stop` exited 7 ("terminated") although the video was saved complete. A cut
  download is fetched again with Tapdance's long download, and a complete MP4 already on disk is kept.
- Fixed (#64): `ui audit` flagged Android targets of exactly 48 dp, iOS controls inside a bigger row,
  and their "0" values as duplicates; sizes are compared in whole dp and nested controls are left out.
- Fixed (#65): rotating an Android emulator right after `app kill` failed with "adb timed out after
  1ms"; it now tries three times with longer pauses and trusts the screen's shape in the end.

### Self-test run 5b (issues #58, #66–#68)

- Fixed (#58): a Compose field could report "Filled 25 chars" while holding other text; the field is now
  read back after a fill, refilled at 80 ms and 150 ms between keystrokes, and the fill fails with what
  the field shows if it still differs. On iOS a settled tap that opened a link in Safari no longer leaves
  your app in front: Safari is brought back and the reply says so.
- Fixed (#66): an Android build that Gradle found up to date failed with "no new .apk was found"; the
  APK on disk is installed.
- Fixed (#67): "Remote daemon is unavailable" for one call is retried once after a short pause, and the
  hint no longer names agent-device internals.
- Fixed (#68): `device links` showed web links as a bare `https:`: the log filter missed Launch
  Services' "url scheme" lines (case); the app that took the link shows again.

### Phase 2b cloud field test, round 2: builds and installs (issues #85–#90)

- `host up` warns, and `host status` shows a `gh` row, when builds with `--git-auth gh` or installs from
  CI are on and `gh auth status` fails (#77). `host-setup.sh` picks the command-line tools archive for the
  machine's CPU (an Apple silicon Mac got the x86_64 one); its `~/.androidrc` metrics opt-out is verified
  with command-line tools 23.0.
- Simlock 0.5.0, the latest release (was 0.4.0).
- Tapdance patches Simlock 0.5.0 (`patches/simlock@0.5.0.patch`, applied by `pnpm install`; MIT, listed
  in NOTICE.md). Fixed (#94): after the host restarts, Simlock's startup pass, and `simlock doctor`
  without `--fix`, move an Android record that still says `ready` but has no emulator to `shutdown`
  before the daemon reports `running`, so `doctor` no longer counts a dead emulator and the warm pool
  boots the spare again instead of a lease meeting "No Android device with serial …". Tapdance's
  10 s retry of that error stays as a safety net. A host whose Simlock login service was installed
  before this change still starts the copy it was installed from (the patched copy lives in another
  `node_modules/.pnpm` folder): run `tapdance worker install --service` once to install it again.
- Fixed (#79, Simlock patch): Simlock captures an Android device's clean baseline snapshot only from a
  settled guest: before the capture (once, on the device's first boot) it waits, at most 120 s, until the
  guest CPU was busy at most 50 % for two 1 s intervals. A baseline saved mid-dexopt made every warm
  spare and reclaim restored from it start busy. Other boots and reclaims do not wait; Tapdance's own
  90 s settle wait on lease covers them. Existing baselines are kept. Tested with mocks only.

- Changing the host policy (`host builds`, `host artifacts`) restarts the guard only when the installed guard
  serves the same `TAPDANCE_HOME`; a run with a scratch home no longer restarts the machine's real guard.

- A host build that cannot sign in to git fails with `AUTH_FAILED` (`details.reason: GIT_AUTH`) instead
  of `DEVICE_ERROR`. The error and the CLI's quiet log show git's own line (`Permission denied
  (publickey)`, `Repository not found`), and the hint fits the auth the host used: its deploy key with
  the key's fingerprint and whether the organization allows deploy keys, `gh`, or an https URL next to
  a deploy key (#85).
- `host builds enable` checks that the host can read each `--repo` with that auth (`git ls-remote`) and
  `host artifacts enable` that `gh` can read each repository's Actions artifacts; both warn with the fix
  (`--no-check` skips). `host builds status --check` and `host artifacts status --check` run the check
  again. In `--git-auth gh` mode, github.com submodules listed with ssh URLs are fetched over https
  (#86).
- `host builds key --repo <url> --remove` deletes a repository's key and prints its fingerprint;
  `host builds disable --repo <url>` and `host artifacts disable --repo <owner/repo>` remove one entry
  and leave the rest on. Output keeps the repository's case; `host builds status` says `not used
  (https)` for an https URL next to a deploy key, and an https clone no longer gets the ssh key (#87).
- MCP `build_app` and `install_app` take `launch` (relaunch after install). `build_app` replies always
  carry `reused` (with `builtAt`) and `ref`; build and install-from-CI replies name the installed
  Android package (`appId`, `versionCode`), read from the APK's manifest on the host (#88, #89).
- Install refusals (`INSTALL_FAILED_VERSION_DOWNGRADE`, another signing key) name the package and use
  MCP syntax in MCP replies and `tapdance` commands in the CLI (#89).
- Host Android builds let idle Gradle and Kotlin daemons go after 10 minutes instead of Gradle's 3
  hours; `host builds enable --gradle-idle-minutes <n>` (policy `builds.gradleDaemonIdleMinutes`; 0
  builds with `--no-daemon`) (#90).

### Licence

- Changed: Tapdance is now licensed under the GNU AGPL-3.0-only (was MIT). Self-hosting and changes
  stay free; a modified Tapdance offered to others as a network service must share its source.
  Copies obtained under MIT up to commit b3ec7e3 keep the MIT terms.

### Self-test run 7 (issue #69)

- Fixed (#69): `ui audit` still flagged rows hidden behind a tab bar, rows cut at the top of a scrolled
  list, and slivers at a list's bottom edge (size and, on iOS, a missing label). A control is now left
  unjudged when it touches the screen's top or bottom, is covered by a tab, navigation or tool bar (also
  a Compose or SwiftUI tab row with no bar element), touches its list's or a bar's edge and looks cut,
  or is the first or last of several rows alike and clearly shorter. The report lists them as
  `partlyHidden`; the CLI names them.

### Self-test run 6 (issues #65, #69, #70)

- Fixed (#65): rotating an Android emulator on the Home Screen failed with "adb timed out after 1ms":
  the Pixel launcher does not rotate, so there is nothing to confirm. Tapdance now says the rotation is
  set and the Home Screen stays portrait; an app locked to one orientation gets that reason instead.
- Fixed (#69): `ui audit` judged the size of rows cut off by the top or bottom edge by their visible
  part only; those are no longer measured.
- Fixed (#70): after a `mailto:` tap, the link check could report an earlier web link from the same few
  seconds and bring Safari forward; only the latest link request counts now.
- Fixed: `ui alert accept`/`dismiss` with no alert on screen answered "main thread execution timed out";
  it now answers "No alert".

### Phase 2: Android host on a Google Cloud N2 VM

Run on a real `n2-standard-4` VM driven from a Mac over Tailscale
([evidence](docs/testing/evidence/2026-11-03-gcp-n2-android.md)).

- Added: a cost guard for cloud device hosts. The worker guard powers a Linux cloud VM off after
  `host up --idle-stop <minutes>` with no lease, request or build (30 by default on a detected cloud VM),
  and `--max-uptime <hours>` stops new leases past a cap; `host-setup.sh` adds the one sudoers rule for
  `systemctl poweroff`; the Terraform module sets `max_run_hours` (8), and optionally `stop_schedule` and
  a budget alert. The idle stop powered the N2 VM off for real; the uptime cap is unit-tested.
- Added: cloud cost guardrails, not yet run on a cloud. On a detected cloud VM, `host up`'s ready block
  and `host status` say that the VM bills while running and its disk even when stopped, and link the
  tear-down steps. The Terraform module's `on_run_limit = "DELETE"` (ephemeral mode) deletes the VM and
  its disk at `max_run_hours`, and new outputs print the destroy command, the leftovers check and every
  tear-down step. `infrastructure/scripts/gcp-leftovers.sh <project>` lists what can still bill in a
  project (VMs in any state, disks, snapshots, images, addresses, routers and NATs) and exits non-zero
  while anything is left; `--delete-project` only prints the command.
- Added: a field-test kit for cloud Android hosts:
  [field-test-cloud-android.md](docs/testing/field-test-cloud-android.md) (checkpoints, costs, the VPS
  variant, an evidence template and a mandatory teardown) and `scripts/field-test/` (CLI and MCP
  checklist drivers with timed PASS/FAIL tables). AGENTS.md and CLAUDE.md tell agents to leave no
  billable resources behind.
- Added: install from CI. `app install --from-ci <owner/repo> --artifact <name>` and MCP `install_app`
  `from_ci` have the device's host download a GitHub Actions artifact with its own `gh` and install the
  APK; the owner allows repositories with `host artifacts enable`. Ran with the CLI and MCP on the N2 VM.
- Added: private-repository builds on the host: a deploy key per repository (`host builds key --repo`),
  owner-only build files (`host builds files add/list/remove`), and a sign-in failure hint naming the
  three ways out. With a fine-grained token, an Android build of a private repository ran on the N2 VM
  (CLI and MCP); deploy keys and build files are unit-tested.
- Added: Linux host support in `host up` and `host-setup.sh`: headless emulators with
  `swiftshader_indirect` when there is no display, linger or a boot unit for the user manager, `tailscale
  up --operator`, kvm access without logging out, the emulator's system libraries.
- Added: docs: one path for a Google Cloud N2 host with measured numbers and a "parking the VM" table,
  [build in CI, test with Tapdance](docs/guides/ci-builds.md),
  [private repositories](docs/guides/private-repositories.md), and troubleshooting rows from the run.
- Fixed: `host up` over non-interactive SSH failed with "Failed to connect to bus: No medium found"; it
  turns on linger, waits for the user manager's bus and points `systemctl --user` at it.
- Fixed: Google Cloud OS Login accounts cannot linger ("No such file or directory");
  `host-setup.sh` installs `tapdance-user-manager.service` to start the user manager at boot.
- Fixed: the emulator did not start on Ubuntu's cloud image (missing `libpulse0 libxkbfile1 libxi6
  libsm6 libice6`); new host check `host.kvm.emulator-libs`, and `host-setup.sh` installs them and no
  longer hides the check under `pipefail`.
- Fixed: `host-setup.sh` detected a terminal that was not there; it now opens `/dev/tty`, and through
  `curl | bash` `host up` gets the terminal so the pairing can be approved.
- Fixed: restarting the guard over SSH (after `host builds` or `host artifacts enable`) failed silently,
  and `host status` over SSH said "Failed to connect to bus".
- Fixed: `doctor` failed (exit 10) on a Linux worker because iOS was missing; it is skipped with "needs
  a Mac".
- Fixed: rotation with the launcher in front made three attempts (50 s on a nested emulator); now one
  (17 s).
- Fixed: the first inspect after a fresh lease failed with `INSTRUMENTATION_FAILED`; it is retried once.
- Fixed: `host builds enable` reset `--git-auth` and `--timeout-minutes`; the build JDK check ignored
  `JAVA_HOME`; `env.sh` did not put the JDK on `PATH`; the MCP outside-the-project hint now covers
  `push_file`.
- Fixed: Android install refusals (`INSTALL_FAILED_UPDATE_INCOMPATIBLE` from a CI build or a host build
  with another debug key, `INSTALL_FAILED_VERSION_DOWNGRADE`, `INSTALL_FAILED_INSUFFICIENT_STORAGE`) name
  the fix, for uploads, installs from CI and builds on the host.
- Fixed: on a VM without a GPU the emulator's `-gpu auto` kept it at 136–165 % CPU when idle and
  screen-changing taps took 3.4–7.9 s; headless Linux hosts now use `swiftshader_indirect` (about 0 %
  idle, taps 2.2–2.6 s on the N2 VM).
- Fixed (#72): on Android, `ui type` and MCP `type_text` without a target answered "Typed N chars" when
  no text field had focus and nothing was typed. When the screen shows no focused field, they now fail
  with `ELEMENT_NOT_FOUND` and a hint to pass the field (`--text`/`--ref`/`--id`, MCP
  `into_text`/`into_ref`/`into_id`); when the screen does not say, they type as before.
- Fixed (#73): on Android, `ui inspect` and MCP `inspect_screen` named the session's app while the
  launcher was in front. When no element on screen belongs to the session's app, the app most elements
  belong to is named instead, with a note that the session's app is not in front.

### After the VPS + N2 field run (issues #72, #82)

- Fixed (#72, reopened): the no-focus check never fired on a real emulator, because agent-device's
  Android snapshot sets `focused` only on the element that has focus and leaves the key out elsewhere.
  A screen with a text field and no focused element now counts as "no focus". Before refusing, Tapdance
  asks agent-device for the keyboard status (`dumpsys input_method`): when the keyboard is up, some
  view takes text, so it types as before.
- `tapdance logs` gains `--contains <text>` (case-insensitive) and `--level error|fault`, like MCP
  `get_logs`. A filtered search on Android reads the whole logcat buffer instead of the last N lines,
  and the reply says how many lines matched and how far back the buffer goes; MCP `get_logs` and
  `get_crash_logs` search the same way. `-n` goes up to 20000 lines (was 5000).
- Fixed (#82): MCP `type_text` with a field passed on agent-device's warning that the target "resolved
  to android.widget.TextView" although Tapdance had read the text back from the field; the warning is
  dropped when the read-back matches.
- Fixed (#82): `doctor` said "15 s each" when the 10 s connect timeout had fired; it names the limit
  that fired.
### Field run 2b on the N2 VM: leases on a slow or just-started host (#79, #80, #91, #92, #94)

Found on a Google Cloud N2 host with nested-virtualization emulators; the fixes are unit-tested with
mocked devices and not yet re-run on a host.

- Fixed (#79): a lease taken right after a release, or from a spare restored from Simlock's snapshot,
  was handed out while the guest was still starting (commands took 12-25 s, and a "System UI isn't
  responding" dialog covered the app). An Android emulator lease now waits up to 90 s for boot
  completion, no "isn't responding" dialog (answered with Wait) and a calm guest CPU; past that it is
  handed out with a notice (CLI warning, `notices` in MCP `lease_device` and the SDK's `lease()`).
- Fixed (#80): an "isn't responding" or crash dialog in front is named by `ui inspect` /
  `inspect_screen` (app `android`, with what to tap), `app launch` / `launch_app` (a warning) and a tap
  whose target is not found, instead of a generic miss.
- Added (#91): `tapdance host warm default` goes back to Simlock's default spares (it removes the keys
  `host warm` wrote), and `tapdance host warm` with no counts shows the setting and the spares.
- Fixed (#91): `worker restart`, `worker start` and `host warm` reset Simlock's device records with
  `nuke`, which also forgot the learned spare, so the next lease was cold. They now run Simlock's
  `doctor --fix`, which corrects stale records and keeps what the warm pool learned.
- Fixed (#92): a lease printed nothing between "Requesting" and "Granted", and always said "a new device
  can take a few minutes". The request line now says whether a warm spare is ready, and while Simlock
  queues or starts a device a progress line names the stage.
- Fixed (#94): right after a host started, the first lease failed with `DEVICE_UNAVAILABLE` "No Android
  device with serial …" (Simlock still listed the emulator from before the restart). The lease now asks
  again every 10 s for up to 2 min while the host boots a new one, and a final failure says the host
  just started instead of "check selectors".
### Phase 2b field run: cloud host setup and teardown (issues #76, #77, #78, #81, #83, #84, #93, #95)

Unit-tested or checked against a stand-in `gcloud`; not yet re-run on a cloud VM.

- Fixed (#77): `host-setup.sh` sources `~/.tapdance/env.sh` at the top of `~/.bashrc` (before Ubuntu's
  "not interactive" guard) and exports `ANDROID_SDK_ROOT`, so commands over ssh find `java`,
  `sdkmanager`, `adb` and `tapdance`. It turns off the Android CLI's usage metrics with `--no-metrics`
  in `~/.androidrc` (the new `sdkmanager` wrapper rejects the flag itself) and takes the line out again
  if `sdkmanager` stops working with it. New options: `--with-gh` installs the GitHub CLI, and
  `--sdk-packages "cmake;3.31.6"` installs extra SDK packages for builds on the host; without them it
  notes what installs from CI and host builds need. `sdkmanager` no longer reads the script's stdin
  under `curl | bash`.
- Fixed (#84): `host-setup.sh` offers the Tailscale login after installing Tapdance, so the clone and
  build no longer wait for someone to approve the machine. `check-kvm.sh` looks for the SDK in
  `~/Android/Sdk` (then `~/android-sdk`), says that "cannot open /dev/kvm" is expected before
  `host-setup.sh`, and the Terraform motd, `next_steps` and docs run it after the setup script.
- Fixed (#78): `host up` on Linux without a display or clipboard tool no longer offers the clipboard
  (it names the token file and `host token --show`); the security note mentions iOS simulators only on
  macOS, and the Tailscale ACL hint says "this machine" on Linux; the linger line prints once.
- Fixed (#81): `host status` reads Simlock's RAM budget from `capacity.ramBudget` (it showed "? of ? GB")
  and leaves it out when Simlock keeps none; iOS on Linux "needs a Mac"; the Android SDK is also found in
  `~/Android/Sdk` (it said "android not available" over ssh while an emulator ran), and the row says
  when the SDK cannot be found from this shell.
- Fixed (#93): `host up --idle-stop N` without `--label` keeps the host's only pairing instead of
  pairing the hostname; several pairings and no `--label` are refused; a run that would need pairing
  approval without a terminal is refused before any step changes anything, naming the existing pairing.
- Fixed (#95): the Linux guard service also logs to `~/.tapdance/worker/guard.log` (the user journal is
  not kept for OS Login accounts); installing the service moves a log over 5 MB to `guard.log.1`.
  Existing services are rewritten, and so restarted, at the next `host up`. `host status` says when an
  idle host will power off. The guard lets a token fetch the diagnostics of its own failed
  `lease.allocate` for 10 minutes (it refused them, so the client lost why the lease failed), until the
  lease id is granted to anyone.
- Fixed (#83): `gcp-leftovers.sh` keeps gcloud's warnings out of the rows (two warning lines were
  reported as "2 LEFT"), treats "Some requests did not succeed" as could-not-check, and says so when the
  project is already `DELETE_REQUESTED`. The runbook names the emulator process
  (`qemu-system-x86_64-headless`), uses `adb -P 5038` on the VM, and runs the leftovers check before the
  project is deleted; the Terraform README writes the script's path from the repository root.
- Added (#76): `infrastructure/scripts/revoke-run-credentials.sh`, which after a teardown asks before
  revoking the `gcloud` logins and application-default credentials and deleting the run's scratch
  `TAPDANCE_HOME`, then prints what is still credentialed and what only the owner can remove (the GitHub
  token, the Tailscale machine). The runbook and the tear-down docs gained that step and a note on the
  scope and lifetime of `gcloud` logins.

### Ideas from phone-harness

- A tap or a targeted `type` whose target is not found fails naming what is on screen (`On screen: "…"`,
  the full list in `details.visible`), so an agent can retarget without another inspect.
- Android `inspect` backs off (0.5, 1, 2 s) when agent-device's snapshot helper fails to start or to see
  an idle UI, then reads a plain uiautomator dump, marked `source: "uiautomator"` with a warning that
  its refs cannot be tapped. Was: one retry after 1.5 s, then an error.
- Not ported: an element-tree cache. A Tapdance tap reads nothing before it acts (agent-device resolves
  the target on the host in one call), so there is no repeated read to cache; `settle_ms` / `--no-settle`
  already trade the after-tap diff for speed.

### Phase 2c field run on the N2 VM (issues #100-#103)

Found on a Google Cloud N2 host (nested virtualization, Play image) with the agent on a Linux VPS; the
fixes are unit-tested with mocked devices, a scripted Simlock driver and a stand-in `dpkg-query`, and
not yet re-run on a host.

- Fixed (#101): the lease's settle wait ended on one calm 1.5 s reading, so devices went out at 91-96 %
  guest CPU without a notice. It now needs 3 calm intervals in a row, or a clearly falling load (handed
  out with a short notice). The bound stays at 90 s on purpose (the busy phase was 65-145 s after a
  release and about 5 min after a fresh boot, while commands still took 2-10 s); past it the notice
  gives the last and recent CPU and says commands can take 2-10 s each for a few more minutes. A wait
  that reported progress ends with a "Settled" line.
- Changed (#101, Simlock patch): before saving a device's clean baseline, Simlock runs Android's
  background app optimisation (`cmd package bg-dexopt-job`, at most 90 s) so restored copies do not
  redo it, then waits for a calm guest; both share the existing 120 s bound, which is not raised to the
  measured ~5 min because a new host's first lease would then pass the 330 s lease wait. Existing
  baselines are kept.
- Changed (#101): `scripts/host-setup.sh` installs the `google_apis` system image by default;
  `--play-store` (or `ANDROID_TAG=google_apis_playstore`) installs the Play image instead. Play images
  update Play services in the background after a boot, likely the main source of the extra guest CPU
  (not proven). A host set up earlier keeps its Play image; running the script again adds `google_apis`.
- Fixed (#102): the first `ui inspect` after every warm lease failed once inside the worker
  (`INSTRUMENTATION_FAILED`) and the retry added 2-3 s. The lease now reads the screen once after the
  settle wait and discards it (errors swallowed, bounded), so the agent's first inspect works at once.
- Fixed (#103): the Simlock patch logs the baseline settle every time: "Android guest settled before
  the clean baseline" (info) or the "still busy" warning, with the wait, the last CPU reading and the
  dexopt result, in `tapdance worker logs`.
- Changed (#101, #79): the lease's settle wait is short by default and configurable. An Android
  emulator lease still waits up to 90 s for boot complete and no "isn't responding" or crash dialog in
  front (a System UI ANR answered with Wait), and still warms the snapshot helper (#102); the CPU check
  after that now lasts at most `session.settleSeconds` (new, default 15, 0–300; `0` skips it;
  `TAPDANCE_SETTLE_SECONDS`, `device lease --settle <seconds>`, MCP `lease_device` `settle_seconds`,
  SDK `settleSeconds`), still ending early on 3 calm readings or a falling load. Was: up to 90 s of
  CPU checking, which on the N2 VM most leases would have spent in full although commands on the busy
  guest already took only 2-10 s. A device still busy goes out with a notice that says so and that
  commands may be slower for a few minutes.
- Fixed (#100): `host-setup.sh` installed the emulator's system libraries with `sudo` after the
  question without listing them (on a fresh machine the check needed the emulator first). It now checks
  the packages directly (`dpkg-query`, `rpm`, `pacman`), names them in the list and the sudo line, and
  installs them in the same package-manager call as git and unzip; a library still missing after the
  SDK install is named and asked for again.

### Field run 3 on the N2 VM (issues #104, #106-#109)

Found with a Linux VPS agent (CLI and MCP) and a Google Cloud N2 Android host; the fixes are
unit-tested with mocked clients and adb, and not yet re-run on a host.

- Fixed (#104): a host build from the CLI and one from MCP `build_app` of the same commit did not reuse
  each other. The build key hashed the request as sent: the CLI sent its defaults (`configuration`
  Debug, `gradleTask` assembleDebug, also on Android), MCP sent only what it was given. The key now
  holds the effective settings (the defaults filled in, only the platform's own options, `dir` in one
  spelling), and `app build` sends only options that differ from the defaults. Builds kept before this
  change get a new key once, so the first build of each commit after the update builds again.
- Fixed (#106): `logs --level fault` (MCP `get_logs level`) matched "fault" inside "default", which
  Android logs at every level (86 % of its matches on the N2 host). A logcat line's own level now
  decides: `error` keeps E and F lines, `fault` keeps F lines and E lines that say fatal or crash; an I
  line that mentions an exception is no longer an error. iOS lines keep the word match (NSLog writes
  errors at the default level), without "default".
- Fixed (#107): `launch_app` right after `clear_app_data` failed now and then with "Android helper could
  not launch the application" or "snapshot helper session request timed out" although the app
  started. On such a helper failure Tapdance looks at the focused window (0.5, 1.5, 3 s); when the app
  is in front the launch succeeds with a warning, otherwise it opens once more before it fails. A
  failed launch's hint says to check the screen instead of "Retry with --debug".
- Fixed (#108): hints passed on agent-device's own fixes, which name its CLI (`snapshot -i`,
  `find <text>`, `--debug`, its diagnostics log). Every sentence of an agent-device hint that names its
  syntax is now dropped (also from the hints of successful taps and waits); plain advice ("Narrow the
  query") is kept. `cli.test.ts` checks that code hints name only MCP tools that exist and no
  agent-device syntax, and runs agent-device's real hints through the error mapping.
- Fixed (#109): a refused upload install (`app install <path>`, MCP `install_app {path}`) still said
  `<appId>`. The package now comes from the caller's id, adb's "Existing package …" text or the
  uploaded APK's manifest, and is in `details.appId`; when nothing names it, the CLI hint says
  `tapdance app list` shows it instead of a placeholder. Other hints that printed a placeholder for a
  value they had (the repository URL in build-file hints, the app id for `logs --app`) now print it.

### Field run 4 on the N2 VM (issues #101, #110-#112)

From a re-run on the Google Cloud N2 host with the #105 Simlock patch; the changes are unit-tested
with fakes and not yet re-run on a host.

- Removed (#101, #79, Simlock patch): the wait for a calm guest before Simlock saves a device's clean
  baseline (at most 120 s) and the `cmd package bg-dexopt-job` step before it (at most 90 s). Measured
  on N2: the dexopt job timed out at 90 s both times, the wait gave up at 120 s every time with the
  guest still ~95 % busy, cold leases grew to 269-348 s (past the 330 s lease wait), and restores
  still replayed 61-90 s of busy guest. They cost time and gained nothing, so baseline capture is
  upstream 0.5.0's again. The #94 reconcile fix stays. The patch now only logs one info line at the
  capture, "Capturing the Android clean baseline", with the guest CPU then (one `/proc/stat` sample
  pair, about a second) (#103). Tapdance's own lease settle check is unchanged.
- Fixed (#110): after `git pull && pnpm install` with a new Simlock patch, the worker's systemd unit
  (or launchd plist) still started the old `simlock@…_patch_hash=…` folder, through `worker restart`
  and `host up` too; only `worker install --service` rewrote it. `worker start`/`restart`, `host up`
  (a running worker, when no lease runs; it warns otherwise) and `host resume` now compare the service
  with this Tapdance's Simlock and Node and, when it is stale, start the worker with Simlock's
  `daemon install` (rewrite and reload) instead, saying so. Warm-spare settings are untouched and the
  device records are checked with `doctor --fix` only, so learned spares are kept. `worker install
  --service` skips its second `daemon install` when the service is already current.
- Fixed (#111): `worker logs` printed Simlock's last 100 lines only, so the documented "clean
  baseline" check found nothing after one lease. It now reads `daemon.log` (and `daemon.log.1`)
  itself and takes `-n/--lines` (up to 5000), `--contains` and `--since`.
- Fixed (#112): on a host with both the Play image and `google_apis`, a lease without `--image-tag`
  got the old Play device, `--image-tag google_apis` alone got Pixel 9 / API 35 instead of the host's
  default, and "a warm spare is ready" was said for a spare of another kind. A lease without a tag now
  asks for `google_apis` when the host also has a Play image (and says so), a tag without `--os` asks
  for the host's default API level when the tag is installed there, the spare line counts only spares
  of the requested tag, and `host warm` shows each Android spare's tag.

### Field run 2d on the N2 VM: faster lease after a release (issues #101, #102)

A lease right after a release took 35-43 s on the N2 VM (restore 3.5 s, attaching automation on the
busy guest 8.5-15 s, the CPU check 15-16 s, the snapshot-helper warm-up 6-9 s). Unit-tested with mocked
devices, a mocked provider and a fake clock; not yet re-run on a host.

- Changed (#101): early busy exit. With `session.settleSeconds` at 15 or less (the default), a guest
  whose first 3 CPU readings are all 80 % or more and not falling is handed out at once, after about
  5 s, with the "still busy" notice; on the VM such a guest stayed busy for another 55-60 s, so the rest
  of the check only delayed the same notice. A larger value (`--settle`, `settle_seconds`) still waits.
  Boot-complete and dialog checks still run first.
- Changed (#102): the snapshot-helper warm-up runs alongside the CPU check, from the first probe that
  reads the guest booted with nothing in front, instead of after it; the whole warm-up is bounded at
  15 s (was 20 s per read) and a dialog is answered only after it. Its first read still fails on a
  restored spare and the retry stays.
- Fixed: the lease's notices are printed as soon as the settle wait ends (they came 6-9 s late, after
  the warm-up), `host up`'s self-test prints them instead of dropping them, and attaching automation or
  the warm-up print a "Still …" line every 5 s. SDK `lease` takes `onNotice`.
- Expected for a lease right after a release: about 3.5 + 8.5-15 + 6-9 s, roughly 18-28 s (not yet
  measured).

### Field run 2e on the N2 VM (issues #117, #118)

Unit-tested with a fake Simlock status, a fake runner and fake files; not yet re-run on a host.

- Fixed (#117): a lease right after a release said "no spare is ready, so a device has to start: this
  can take a few minutes" while the emulator was restored from its snapshot (Granted in about 4 s,
  Ready in about 21 s). The request line now reads the host's devices in Simlock's status: a released
  device being reclaimed says it is being restored from its snapshot (usually seconds on Android, under
  a minute for an iOS erase and boot), a free device of that kind counts as a ready spare, a stopped
  one says "usually under a minute, longer on a first boot", and only a host with no device of the
  requested kind says a first boot can take a few minutes. Without device information (Simlock's
  status cannot be read, or a worker guard, which lists only the client's own devices) the line says
  "usually under a minute, longer on a first boot". A queued request waiting on a reclaim says so.
- Fixed (#118): over a non-interactive ssh command, `worker restart` with a stale login service (#110)
  failed in Simlock's `daemon install` ("Failed to connect to bus: No medium found"), which had
  already removed the old unit; a second `worker restart` then said "Restarted" with no login service
  and no warning. Every Tapdance call to Simlock (start, stop, install, uninstall) and to
  `systemctl --user` for the guard now points at the user manager's bus first. Before a stale service
  is installed again, `worker start`/`restart`, `host up` and `host resume` set up the user manager
  and check that `systemctl --user` answers, and refuse with nothing changed when it does not. If the
  install still fails, the worker is started without the service, the command says the login service
  is now missing and prints `tapdance worker install --service`, and exits non-zero (10,
  `HOST_CHECK_FAILED`); later `worker start`, `worker restart` and `host status` warn until a service
  is installed again.

### Stage 3: iOS on a rented Scaleway Mac mini (issues #121, #122)

Run on a Scaleway Mac mini M1-M (8 GB, macOS 27.2, Xcode 27.0) set up over ssh, driven from a Mac
over Tailscale ([evidence](docs/testing/evidence/2026-11-06-rented-mac-ios.md)).

- Added: `host-setup.sh --ios-only` (no Android SDK, emulator or image; checks and fixes the Xcode
  licence, first launch and an iOS runtime) and `--android-build-sdk` (command-line tools and
  platform-tools only, for Kotlin Multiplatform builds of the iOS app).
- Added: `infrastructure/scripts/macos-auto-login.sh`, automatic login over ssh (writes `/etc/kcpassword`
  and `autoLoginUser`; `sysadminctl -autologin` failed on macOS 27.2 with error 22), so the worker and
  guard LaunchAgents start after a reboot with nobody at the screen.
- Added: `infrastructure/scripts/scaleway-leftovers.sh`, a read-only check for Mac minis and Private
  Networks left in a Scaleway account; `docs/testing/field-test-rented-mac-ios.md`; iOS field-test
  checklists (`PLATFORM=ios` in `cli-checklist.sh`, `mcp-ios-base/app/build.json`).
- Changed: on macOS `host-setup.sh` installs Tailscale as the open-source `tailscaled` system daemon
  (MacPorts, else Homebrew) instead of the Tailscale app, which needs someone logged in; `gh` from
  MacPorts when there is no Homebrew; `~/.tapdance/env.sh` is sourced from `~/.zshenv` and puts
  MacPorts and Homebrew on `PATH`, so `ssh mac 'tapdance …'` works, and it is rewritten on every run.
- Fixed: `connect` and `doctor` exited 10 against an iOS-only Mac (Android without an SDK is a warning
  there; a host with an SDK that offers no Android still fails, #39). `devices` says the same.
- Fixed: a lease refused with Simlock's internal error ("simctl list … timed out" on an overloaded 8 GB
  Mac) was `USAGE`; it is `PROVIDER_UNAVAILABLE`, retryable, with a hint for small Macs. agent-device's
  "Daemon request timed out" is `PROVIDER_UNREACHABLE`, retryable.
- Fixed: `host up` over ssh no longer offers to copy the token to the clipboard (the host's).
- Added: a build that fails with Gradle's "SDK location not found" names `--android-build-sdk`.
- Docs: `docs/ios/scaleway-mac.md` rewritten around `host-setup.sh` → `host up` → `connect` (offers,
  the 24-hour minimum, automatic deletion, auto-login, 8 GB: no warm spare); troubleshooting for
  rented Macs.

### After stage 3 (issues #121, #122)

Unit-tested with a stand-in `gh` and `plutil`; not yet run on a host.

- Added (#121): installs from CI on iOS leases. `app install --from-ci` and MCP `install_app` `from_ci`
  take an artifact holding a simulator `.app` (the folder, the `.app`'s own contents, or one zipped
  `.app`); the host unpacks it without a zip tool (no links, no paths outside the folder), restores the
  execute bit on Mach-O files, refuses an `.ipa` or a device build (`CFBundleSupportedPlatforms` read
  with `plutil`), installs it with `simctl install` and names its bundle id.
- Added (#122): `tapdance host gh-login`, which logs the host's `gh` in with a token read with echo off
  (or from stdin) and never printed; `gh auth login --with-token` echoed a pasted token over `ssh -t`.
  Hints and guides name it.
- Changed: a lease that times out asks the host to drop its request (a release of the lease id the
  client chose) and says "the request was withdrawn" instead of "nothing was leased"; on the rented Mac
  a request granted after the client gave up held the device until its TTL.

### Stage 3 from a Linux VPS (2026-11-07)

A Linux VPS drove the rented Mac mini through the CLI and MCP: all six checklists passed
([evidence](docs/testing/evidence/2026-11-07-vps-rented-mac-ios.md)).

- Fixed: the "no lease" hint (`device status`, device commands, `tapdance run`) named
  `--platform android` even on an iOS-only setup; it now names the platforms the configuration enables
  (`--platform ios` when only iOS is on, otherwise `--platform android|ios`). Unit-tested.
- Docs: the VPS variant of the rented-Mac runbook has a path for owners without a second machine (ssh
  key at rent time, the console's VNC terminal, a one-time password `ssh-copy-id` through
  `SSH_ASKPASS`; #126, #127), `host warm android=0,ios=0` before the checklists, and the newest kept
  build for the app zip.

### After the VPS run (#126, #127, #128, #130, #131)

- `ui tap @e3` takes a ref from `ui inspect` as its argument (it said "too many arguments"); other text
  there is refused with a pointer to `--text` (#131). Unit-tested.
- `HUMAN_HELD` says when the person pressed **Take over**: that hold lasts 10 minutes and does not lapse
  when they stop touching, so the hint now says to retry after "Hand back" (#131). Unit-tested.
- A screen read that runs past 15 s sends progress ("Still reading the screen (15 s): the host is slow
  to answer"), and one that took 30 s or more says so in its warnings (#128). Unit-tested; the read
  itself is not shortened (agent-device's own 90 s request timeout still applies).
- The viewer shows what the host sends under the screen (size, fps, kbit/s), and the docs name the
  host's encoder settings (`capabilities.stream.maxDimension`, default 720 px; `bitrateKbps`, default
  1500; `fps`) (#130). Not checked in a browser against a host.
- Docs: with no second machine, host builds use a deploy key made on the Mac
  (`host builds key --repo`, public key only; the owner adds it from any browser), so no GitHub token
  passes through the agent (#127; the deploy-key path itself is not yet run on a rented Mac); the VPS's
  ssh key goes in when renting (#126).

### Tailscale SSH from host up (#126)

- `tapdance host up --tailscale-ssh` (and `host-setup.sh --tailscale-ssh`, which passes it on) also
  runs `tailscale set --ssh`, so a VPS in the tailnet reaches the host with `ssh <user>@<host>.ts.net`
  without copying an ssh key. A refusal only warns and names the fix (`sudo tailscale set --ssh`, or the
  open-source `tailscaled` instead of the macOS app). Who may connect stays the tailnet policy's call.
  Unit-tested; not yet run on a host.
- Not built: a GitHub device-code login (`gh auth login --web`). It would give the host read and write
  access to every repository of the account; the deploy key (one repository, read-only) stays the way.

### Review after stage 3

A review of the code, scripts and docs after stage 3. Unit-tested unless it says otherwise; nothing
here was run on a host.

- Security: the worker guard no longer relays Simlock's direct-upload ticket in upload preflight
  replies. The ticket carried the guard's own upstream credentials (the host's `slk_` token) and a
  loopback URL to any client allowed to install; without it agent-device uploads through the guard, the
  path the field runs already used.
- Security: GitHub tokens (`ghp_`, `gho_`, `ghs_`, `ghu_`, `ghr_`, `github_pat_`) are redacted like
  Simlock and guard tokens. Builds through the guard need the `install` scope too (a build installs).
  The guard's input relay holds at most 256 messages while its upstream socket opens. MCP's path check
  also applies to files that do not exist yet.
- `host up --tailscale-ssh` warns that a shell over Tailscale SSH is outside the worker guard and that
  the tailnet policy should not let the agent's own machine in; it names the Tailscale app by where
  its CLI link points, and says when Tailscale SSH could not be turned on.
- `host artifacts` help and consent text name iOS simulator apps, and that they run as host processes
  when launched (an APK stays in the emulator).
- Installs from CI: a zipped `.app` (`Demo.app.zip`) was unpacked but then looked for under the wrong
  name, so it failed and was downloaded again each time; an artifact that is the app's own contents now
  wins over an app nested in it (an App Clip); APK and `.app` copies of one artifact keep separate
  caches; downloads a crashed host left behind are cleaned up; the platform check reads two keys with
  `plutil -extract` (plists with dates or data no longer fail).
- MCP progress messages are bound to the call they come from: overlapping calls, or a call without a
  progress token, no longer send them to another call.
- The viewer stops showing "you have control" once a take-over's 10 minutes lapse, and says it lasts at
  most 10 minutes.
- Errors from a worker guard keep its own code and hint (`APP_NOT_INSTALLED`, `USAGE`, the "turn on
  artifacts" fix) instead of a guess from the HTTP status. A build or CI download past its time limit is
  `TIMEOUT` (and a child that ignores SIGTERM gets SIGKILL). "try again" refusals are retryable; a timed-
  out tap, type or install says to read the screen before repeating it. Fallback taps map their errors.
- `doctor` and `devices` no longer read a gateway machine's own facts as a worker's (a Linux gateway
  with a Mac worker skipped iOS). Gateway mode is still not run across machines.
- `gh` is found in MacPorts or Homebrew wherever `host` checks it, not only in `host gh-login`; hints say
  `tapdance host gh-login` instead of `gh auth login --with-token`. `tapdance view --tailscale` finds
  the macOS Tailscale CLI as `host up` does. `host token` refuses to copy to the host's clipboard over
  ssh. `opened_links` is not blocked while a person holds the device. `ui tap` explains system-view
  refs. Ctrl-C at a hidden token prompt exits at once.
- Stale and misplaced comments fixed.

### Not yet proven

A gateway across two machines over a real network, Google's Android CLI on a remote host, a full
device loop over Streamable HTTP MCP, installing a custom app through a gateway, MacStadium and AWS EC2
Mac, a 16 GB rented Mac, and a coding agent as the MCP client.
See [STATUS.md](STATUS.md).

[0.1.0]: https://github.com/mirzemehdi/tapdance
