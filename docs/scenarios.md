# Scenarios: replay a flow and get PASS, FAIL or UNSURE

A scenario file is a saved flow of device steps. `tapdance run <file>` replays it on this session's
device, one step after another, and writes a PASS, FAIL or UNSURE report with evidence for every
failed step.

> **Status:** `examples/ios-demo/signin.scenario.yaml` passed on a real iPhone 16 simulator (8 steps,
> 45 s; [evidence](testing/evidence/2026-11-01-device-state-and-profiles.md)), and
> `examples/android-demo/signin.scenario.yaml` on a real Pixel 8 emulator (8 steps, 24.6 s, after a
> first run hit adb timeouts on an overloaded test Mac). Both files have since changed their last
> step: a `checkpoint` and a wait in place of the screenshot. The Android file passed in that form on
> a Tapdance Cloud Android emulator, where the checks, `--out`, `--baseline` and the proof page also
> ran for the first time ([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)); the iOS file
> passed in that form, with one more step, on an iPhone 16 simulator
> ([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)). MCP `run_scenario` ran on a real device for the first time on 2026-12-15, three times in one agent's session on an Android emulator ([evidence](testing/evidence/2026-12-15-telegram-vps-agent-run.md)). Unit tests:
> `packages/sdk/src/scenario.test.ts`.

Every step goes through the same Tapdance calls as `tapdance ui …` and the MCP tools. It does not use
agent-device's own replay or test commands. Scenarios have run on a local worker (the real iOS
simulator and Android emulator above) and on a Tapdance Cloud Android emulator. Through a gateway they
should work the same way, because the calls are the same, but nobody has run one there yet.

A replay repeats the steps. It does not restore the app's data, a signed-in account, the network,
the location or the clock that the original run saw. If the flow depends on any of them, set them up
first or add steps for them.

## Run one

```bash
tapdance run examples/ios-demo/signin.scenario.yaml
```

```text
✓  1 install the scenario's app 670 ms
✓  2 launch_app dev.tapdance.demo 1285 ms
✓  3 expect_visible id "email" 49 ms
✓  4 type_text (15 chars) into id "email" 2155 ms
✓  5 type_text (7 chars) into id "password" 2879 ms
✓  6 press_key enter 1020 ms
✓  7 tap text "Sign in" 883 ms
✓  8 expect_visible text "Welcome, ada@example.com" 20 ms
✓  9 checkpoint "signed in" 394 ms
✓ 10 sleep 7000 ms 7000 ms

✓ check crashes: No crash report of dev.tapdance.demo during the run
✓ check fault_logs: No fault-level log line of dev.tapdance.demo during the run
✓ check accessibility: 1 checkpoint audited, no errors, 3 warnings
· check frames: Frame health is not available on iOS simulators

PASS iOS demo sign-in · 0 failed, 0 unsure, 13 passed · 20.7 s
device: iPhone 16 (ios 26.5)  app: dev.tapdance.demo
report: ./tapdance-artifacts/<session>/runs/<time>-ios-demo-sign-in/report.md
proof: ./tapdance-artifacts/<session>/runs/<time>-ios-demo-sign-in/proof.html
```

(The lines above are from a run on an iPhone 16 simulator, [evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md);
the two paths are shortened. A scenario without a `checkpoint` step ends with UNSURE, not
PASS: no screen was audited; see [The verdict](#the-verdict). The last line counts what the verdict
counts: the steps, the checks that are judged and the checkpoints compared with a baseline.)

- `--json` prints the whole report (below) on stdout; the step lines go to stderr.
- `--continue-on-failure` runs every step even after one fails.
- `--keep-lease` keeps a device the scenario leased, renewed in the background, instead of releasing
  it at the end. Release it later with `tapdance device release`.
- `--out <folder>` writes the report and the evidence to a folder you name.
- `--baseline <folder>` compares each checkpoint with the same checkpoint of an earlier run; see
  [Compare with a baseline run](#compare-with-a-baseline-run).

The last line says PASS, FAIL or UNSURE. Exit codes: `0` for PASS and for UNSURE (nothing failed),
`12` (`SCENARIO_FAILED`) when the scenario ran and a step, a check or a checkpoint's comparison
failed, `2` for an invalid scenario file or a baseline folder that holds no run, and the usual codes
when the run cannot start (for example `3` when the session holds no device and the scenario names
none to lease).

## The device

- If the session already holds a device, the scenario runs on it. `platform` (or `device.platform`)
  must match it, or the run stops before the first step.
- If the session holds none and the scenario has a `device` block, `tapdance run` leases that device,
  runs the steps, and releases it at the end (unless `--keep-lease`). A lease refused because no device
  is free right now (`NO_CAPACITY`, or a retryable `PROVIDER_UNAVAILABLE`) is tried again for up to 10
  minutes; `run_scenario` and the SDK's `runScenario` (unless `leaseRetry` is given) try once.
- If the session holds none and the scenario has no `device` block, the run fails with
  `NO_ACTIVE_LEASE`. Lease one first with `tapdance device lease --platform ios`.

## Format

YAML (`.yaml`, `.yml`) or JSON (`.json`). Unknown keys are refused, so a typo fails loudly.

| Key | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Shown in the report. |
| `description` | no | Free text. |
| `platform` | no | `android` or `ios`; the run refuses a device of the other platform. |
| `device` | no | What to lease when the session holds no device: `platform` (required), `device` (model, e.g. `iPhone 16`), `os_version`, `image_tag`. The same fields as `lease_device`. |
| `app` | no | `path`: an `.apk` or simulator `.app` installed before the first step (relative to the scenario file). `id`: the package or bundle id, recorded in the report. |
| `steps` | yes | 1 to 500 steps, run in order. |

### Steps

A step is an object with one step type as its key and that type's arguments as its value. A step type
without arguments may be written as a bare name (`- stop_recording`). Step types are the MCP tool
names, and a step takes a subset of the arguments of the MCP tool of the same name.

Any step may also have:

| Option | Meaning |
| --- | --- |
| `name` | The name shown in the output and the report. Default: a description of the step (typed text is shown only as its length). |
| `continue_on_failure` | `true` keeps going after this step fails. The scenario still ends as FAIL. |
| `timeout_ms` | For `wait_for` and `expect_*`, the wait (when the step's own `timeout_ms` is not set; at most 30000). For other steps, the step fails with `TIMEOUT` after this long. The device call itself is not cancelled. |

| Step | Arguments | Passes when |
| --- | --- | --- |
| `install_app` | `path`, `app_id?` | The app installed. Relative paths are relative to the scenario file. |
| `launch_app` | `app_id`, `relaunch?`, `url?` | The app launched. |
| `stop_app` | `app_id` | The app stopped. |
| `clear_app_data` | `app_id` | The app's data was cleared (first-launch state). Launch the app again afterwards. |
| `tap` | exactly one of `text`, `id`, `ref`, `selector`, or `x` and `y` | The tap went through. |
| `type_text` | `text`, at most one of `into_text`, `into_id`, `into_ref` | The text was typed, and the field read it back when the backend can tell. |
| `swipe` | `direction` (`up`, `down`, `left`, `right`) with `amount?`, `until_text?`; or all of `from_x`, `from_y`, `to_x`, `to_y` | The swipe went through. |
| `press_key` | `key`: `back`, `home`, `enter`, `dismiss_keyboard`, `app_switcher` | The key was pressed. `app_switcher` is for Android: on iOS the step fails (`NOT_SUPPORTED`). |
| `wait_for` | exactly one of `text`, `absent`, `stable: true`; `timeout_ms?` (default 10000) | The text appeared, went away, or the screen settled in time. A timeout fails the step. |
| `handle_alert` | `action`: `get`, `accept`, `dismiss` | For `accept` and `dismiss`, an alert was showing and was answered. |
| `take_screenshot` | `note?` | The PNG was saved into the evidence folder. |
| `start_recording` | none | Recording started into the evidence folder. A recording still running at the end is stopped and kept. |
| `stop_recording` | none | The MP4 was saved. |
| `sleep` | `ms` (0 to 60000) | Always, after the pause. Prefer `wait_for`. |
| `expect_visible` | exactly one of `text`, `id`; `timeout_ms?` (default 10000) | The text (through the device backend's wait) or an element with that accessibility id or resource id is on screen in time. |
| `expect_not_visible` | exactly one of `text`, `id`; `timeout_ms?` | The text or element is gone in time. |
| `expect_app` | `app_id` | The foreground app the backend reports is `app_id`. When the backend does not report it, the step fails with `NOT_SUPPORTED`. |
| `checkpoint` | `name` (used once per scenario) | The screenshot, the UI tree and the accessibility audit of the screen were saved into the evidence folder. Run on an Android emulator ([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator ([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)). |

`ref` targets (`@e7`) belong to one screen and will usually not match on replay. Use `text` or `id`.

## Full example: the demo sign-in flow

The demo apps in [examples/ios-demo](../examples/ios-demo/) and
[examples/android-demo](../examples/android-demo/) show one sign-in form: fields labelled Email and
Password, a "Sign in" button, and a result text that reads `Welcome, <email>` after a valid sign-in.
Both have the app id `dev.tapdance.demo`.

iOS ([examples/ios-demo/signin.scenario.yaml](../examples/ios-demo/signin.scenario.yaml)); the fields
have the accessibility ids `email` and `password`:

```yaml
name: iOS demo sign-in
platform: ios
device:
  platform: ios
  device: iPhone 16
app:
  path: build/TapdanceDemo.app # relative to this file
  id: dev.tapdance.demo
steps:
  - launch_app: { app_id: dev.tapdance.demo, relaunch: true }
  - expect_visible: { id: email }
  - type_text: { text: ada@example.com, into_id: email }
  - type_text: { text: secret1, into_id: password }
  # Return closes the keyboard and takes the cursor out of the field: a blinking cursor would differ
  # between two screenshots of the same screen.
  - press_key: { key: enter }
  - tap: { text: Sign in }
  - expect_visible: { text: "Welcome, ada@example.com", timeout_ms: 10000 }
  - checkpoint: { name: signed in }
  # The app stays open a few seconds, so a crash right after the sign-in is still inside the run.
  - sleep: { ms: 7000 }
```

Android ([examples/android-demo/signin.scenario.yaml](../examples/android-demo/signin.scenario.yaml));
the fields are found by their labels:

```yaml
name: Android demo sign-in
platform: android
device:
  platform: android
  device: Pixel 8
app:
  path: build/TapdanceDemo.apk # relative to this file
  id: dev.tapdance.demo
steps:
  - launch_app: { app_id: dev.tapdance.demo, relaunch: true }
  - type_text: { text: ada@example.com, into_text: Email }
  - type_text: { text: secret1, into_text: Password }
  - press_key: { key: dismiss_keyboard }
    continue_on_failure: true
  - tap: { text: Sign in }
  - expect_visible: { text: "Welcome, ada@example.com", timeout_ms: 10000 }
  - checkpoint: { name: signed in }
  # The app stays open a few seconds, so a crash right after the sign-in is still inside the run.
  - sleep: { ms: 7000 }
```

The same flow in JSON:

```json
{
  "name": "Android demo sign-in",
  "device": { "platform": "android", "device": "Pixel 8" },
  "steps": [
    { "launch_app": { "app_id": "dev.tapdance.demo", "relaunch": true } },
    { "type_text": { "text": "ada@example.com", "into_text": "Email" } },
    { "type_text": { "text": "secret1", "into_text": "Password" } },
    { "tap": { "text": "Sign in" } },
    { "expect_visible": { "text": "Welcome, ada@example.com" } }
  ]
}
```

Build the apps first with `examples/ios-demo/build.sh` or `examples/android-demo/build.sh`.

Scenario files are plain text in your repository. Do not put real passwords in them; use a test
account.


Scenario files have no variables or `${…}` substitution: what is in the file is what is typed. Use a
test-only account, or have your script write the file just before it runs. To start signed out, begin
with `clear_app_data`. On iOS the keychain is shared by every app and there is no step for it: run
`tapdance device setting reset-keychain` before the scenario.

## The report and evidence

Each run writes an evidence folder in the session's artifacts folder (`artifacts.directory`, by default
`./tapdance-artifacts`), at `<session>/runs/<time>-<scenario name>/`, or the folder `--out` names:

| File | What |
| --- | --- |
| `report.json` | The full report (below). |
| `report.md` | A short summary: device, app, environment, one table row per step, and the failures. |
| `proof.html` | The run as one page to open in a browser: the verdict, the checkpoints' screenshots, the recording with its steps, the checks. See [The proof page](#the-proof-page). |
| `proof.md` | The verdict as Markdown for a pull request. |
| `proof-message.txt` | The verdict in a few lines of plain text, to paste or post into a chat. See [The proof page](#the-proof-page). |
| `findings.json` | Only when the run has findings: what a failed check decided, and what was added with `tapdance finding add`. See [Findings](findings.md). |
| `proof-pairs.png` | Only with `--baseline`: one picture with a row per checkpoint, the baseline's screenshot, this run's and the changed pixels. See [Compare with a baseline run](#compare-with-a-baseline-run). |
| `step-NN-failure.png` | The screen when step NN failed. |
| `step-NN-tree.json` | The full UI tree (all elements, not only interactive ones) when step NN failed. |
| `step-NN-screenshot.png` | A `take_screenshot` step's image. |
| `step-NN-checkpoint.png` | The screen at a `checkpoint` step. |
| `step-NN-tree.json` | At a `checkpoint` step: the UI tree without unlabelled containers. |
| `step-NN-audit.json` | At a `checkpoint` step: the accessibility audit of that screen (the report of `tapdance ui audit`). |
| `step-NN-diff.json` | With `--baseline`, at a `checkpoint` step whose UI tree differs from the baseline's: the added, removed and changed elements. |
| `step-NN-diff.png` | With `--baseline`, at a `checkpoint` step whose UI tree is the same and whose screenshot differs: this run's screenshot in grey with the changed pixels in red. |
| `recording.mp4` | A `start_recording` step's video. |
| `checks-crashes.txt` | Android, when the `crashes` check failed: the crash buffer it read. A secret-shaped text the `log_secrets` check found in the app's lines is masked in it. |
| `checks-fault-logs.txt` | The fault-level log lines the `fault_logs` check read after the last step. A secret-shaped text the `log_secrets` check found in the app's lines is masked in it. |
| `checks-frames.json` | Android: the frame data of the `frames` check. |

Every file is also recorded in the session's artifact manifest, so `tapdance artifacts` (MCP:
`get_test_artifacts`) lists them.

`report.json`:

```json
{
  "scenario": "Android demo sign-in",
  "file": "/work/examples/android-demo/signin.scenario.yaml",
  "status": "fail",
  "startedAt": "2026-11-01T10:00:00.000Z",
  "finishedAt": "2026-11-01T10:00:21.400Z",
  "durationMs": 21400,
  "sessionId": "…",
  "device": { "platform": "android", "model": "Pixel 8", "osVersion": "34", "leaseId": "…", "location": "local" },
  "app": { "id": "dev.tapdance.demo" },
  "leased": true,
  "released": true,
  "leaseMs": 3100,
  "environment": { "tapdance": "0.8.0", "node": "v22.13.0", "host": "darwin 25.5.0", "git": { "commit": "…", "branch": "main" } },
  "summary": { "passed": 6, "failed": 1, "skipped": 1 },
  "steps": [
    { "index": 7, "name": "expect_visible text \"Welcome, ada@example.com\"", "action": "expect_visible", "status": "fail", "durationMs": 10040,
      "error": { "code": "ASSERTION_FAILED", "message": "\"Welcome, ada@example.com\" is not on screen (waited 10000 ms)", "hint": "…" },
      "evidence": { "screenshot": "…/step-07-failure.png", "tree": "…/step-07-tree.json" } },
    { "index": 8, "name": "take_screenshot \"signed in\"", "action": "take_screenshot", "status": "skipped", "durationMs": 0 }
  ],
  "checks": [ … ],
  "verdict": { "status": "fail", "criteria": [ … ] },
  "evidenceDir": "…", "reportPath": "…/report.json", "summaryPath": "…/report.md",
  "proofPath": "…/proof.html", "proofMarkdownPath": "…/proof.md",
  "proofMessagePath": "…/proof-message.txt"
}
```

(Shortened: `steps` lists every step; `checks` and `verdict` are described below.) `index` counts from 1, and an `app.path` install is step 1.
A step that failed has `error.code`: `ASSERTION_FAILED` when an expectation did not hold, or the
Tapdance error code of the call that failed (`ELEMENT_NOT_FOUND`, `TIMEOUT`, `LEASE_LOST`, …). After
`LEASE_LOST` the remaining steps are skipped even with `continue_on_failure`. `git` is present when
the scenario file is inside a git work tree. The app version is not read from the device yet.

Where the time went: `durationMs` is the whole run. `leaseMs` is how long the run's own lease took, a
part of `durationMs`; it is absent when the run leased nothing, for example on a device the session
kept. Each step has its `durationMs`, and so has each check. `scripts/field-test/loop-numbers.mjs`
(in the repository, not in the package) prints these numbers for a folder of runs as one table.

A passed `checkpoint` step has `evidence` with `screenshot`, `tree` and `audit`, and
`"checkpoint": { "name": "…", "recordingOffsetMs": 4200 }`. `recordingOffsetMs` is there while a
recording runs: the time since the recording started. A long Android recording is saved in parts;
the offset counts from the start of the first part. A checkpoint saves the audit and does not judge
it: findings do not fail the step. The `accessibility` check below reads them after the last step.

Typed text is never written into step names. Secrets Tapdance recognises are redacted from the report.

## Checks every run makes

After the last step, and before a device the run leased is released, every run makes four checks
(and after them three that report without judging:
[Security checks with no model](#security-checks-with-no-model)). A
scenario cannot switch them off, and `continue_on_failure` does not apply to them: a failed check
makes the run FAIL even when every step passed. Run on an Android emulator
([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)) and an iOS simulator
([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)).

| Check | What fails it | On iOS | On Android |
| --- | --- | --- | --- |
| `crashes` | The app crashed during the run. | A new crash report (`.ips`) of the app; the newest is saved into the evidence folder. The simulator writes the report some seconds after the crash (five to seven in the recorded run): when none is there and the app wrote fault-level lines, the check waits for one, up to 15 seconds. A crash in the last seconds of a run that wrote no fault-level line is not seen. | New lines in the crash buffer that name the app's package. |
| `fault_logs` | The app wrote fault-level log lines during the run. | The simulator log of the app's process, last 3 minutes. One line that UIKit wrote there on a simulator that had just booted is left out and counted in the check's summary: the keyboard's time-out (`com.apple.UIKit:KeyboardTaskQueue`, "Keyboard queue task timeout"). It stays in `checks-fault-logs.txt`. | The log of the app's running process. After a crash that ended the process: the lines of the process the crash lines name. |
| `accessibility` | An error finding of the accessibility audit at a `checkpoint` step (a control with nothing to announce). Warnings are counted, not failed. | yes | yes |
| `frames` | Nothing: the frame data is saved as `checks-frames.json` and reported, not judged. | Not available on simulators. | yes |

Only what the run added counts: the crashes and the fault lines are read once before the first step
and once after the last, and what was there before is left out. The app is the scenario's `app.id`
(or the app a step installed or launched).

A check has one of four results: `pass`, `fail`, `unsure` (it could not decide) or `info` (reported,
not judged). `unsure` does not fail the run. A check is unsure when:

- the scenario names no app (`crashes`, `fault_logs`, `frames`): add `app: { id: … }`;
- the app is only known from a step, not from `app.id` (`fault_logs`): its log was not read before the
  first step;
- no `checkpoint` step passed (`accessibility`);
- the app was not running after the last step on Android and did not crash (`fault_logs`): its lines
  cannot be told from other processes';
- the scenario's own install (`app.path`) failed (`crashes`, `fault_logs`): the app did not run;
- the read itself failed, for example after the lease was lost.

The results are the `checks` list of `report.json`, a table in `report.md`, and one line each at the
end of `tapdance run`:

```json
"checks": [
  { "id": "crashes", "status": "fail", "summary": "dev.tapdance.demo crashed during the run", "details": ["…"], "files": ["…"] },
  { "id": "fault_logs", "status": "pass", "summary": "No fault-level log line of dev.tapdance.demo during the run" },
  { "id": "accessibility", "status": "pass", "summary": "2 checkpoints audited, no errors", "files": ["…/step-04-audit.json", "…/step-07-audit.json"] },
  { "id": "frames", "status": "info", "summary": "…", "files": ["…/checks-frames.json"] }
]
```

`details` holds at most 30 lines; `files` has the full data. The two reads before the first step and
the reads after the last add device calls to every run; on iOS each log read can take seconds.

## Security checks with no model

After the four checks every run makes three more, which Tapdance decides by itself from what the run
has already captured. They read nothing more from the device. Each one is `info`: it reports and is
never part of the verdict, so a run that passed before these checks existed still passes, and no
option makes them fail a run. **A run with no finding is not proof of a secure app:** these checks
read a few things a run happens to hold, and a check that looked and found nothing says so in its
summary. What these checks cannot read, an agent can try: the built-in tester type `security` is a
mission for it ([the security type](tester-types.md#the-security-type); its brief was followed
once on an Android emulator, before the lines that session led to), and it has the agent read
these three results and say whether each is meant.

Run on an Android emulator and an iOS simulator, in the build before the last changes to these
checks ([evidence](testing/evidence/2026-12-27-security-checks.md)): the three checks reported
`info` on both and the verdicts stayed as they were; on Android a password field that was not marked
was reported, and a made-up bearer token in a crash's text was named, masked, and in no file of the
run's folder. The build after those changes ran once more on the Android emulator: of the 17
elements of the demo app's sign-in screen only the two text fields carried `secure`, and the run
was PASS with the three checks `info`. In release 0.15.0
([evidence](testing/evidence/2026-12-28-release-0.15.0.md)) the demo apps' runs were PASS with the
three checks `info` on the Android emulator of a GitHub-hosted runner, with `tapdance-cli` from npm,
and on an iOS simulator, with the release's code built from source; and in the proof run on a pull
request `build_declarations` named two settings of the debug APK of the pull request's app and
stayed `info`. Not seen on a device: any finding on iOS, the other secret shapes, a build with
debuggable, cleartext traffic or backup declared other than those two settings, and an iOS app with
App Transport Security off. Those, and the other changes made after the first runs (the wording of
the results, a log file that still holds a value, an `Info.plist` that cannot be read), are
unit-tested with fake providers.

| Check | What it reports | What it reads | OWASP MASVS group |
| --- | --- | --- | --- |
| `log_secrets` | Secret-shaped text in the app's log lines: a private-key header, a bearer token, a JSON Web Token, an AWS access key id, a GitHub token, a Stripe live secret key. | Only the lines the `crashes` and `fault_logs` checks read and count as the app's own and new in the run: its fault-level lines on iOS and Android, and on Android the crash lines of its process. A secret logged at a lower level is not seen. On Android the fault-level lines are the app's logcat lines of level `F`, and its `E` lines that say fatal or crash: a line the app writes at the error level (`Log.e`) is not read, as a run on an emulator showed, where only the text of a crash was. | MASVS-STORAGE |
| `password_fields` | A text field whose label or hint ends in "password" or "passcode" and that is not marked as a password field in the UI tree. The mark is what is read, not the screen. | The UI tree of each `checkpoint` step, on iOS and Android. A field counts only when the tree says whether it is one (`secure` on the element: Android's own flag of the field, and on iOS whether the element is a secure text field; an element that is no text field has the key only when it is true); a field it says nothing about is counted as not judged. English words only. A field that shows its text on purpose, after a "show password" switch, is reported too. | MASVS-PLATFORM |
| `build_declarations` | What the build declares about itself. Android: debuggable (as a debug build is), cleartext traffic allowed, backup allowed (also when `android:allowBackup` is not declared, since Android's default is to allow it). When `android:usesCleartextTraffic` is not declared the summary says so and nothing is reported: Android then allows cleartext traffic for a build that targets API 27 or lower, and the target is not read. When the build names a network security configuration the result says that it decides in place of the attribute from Android 7 (API 24) on. iOS: `NSAllowsArbitraryLoads` set, which switches App Transport Security off except for a domain the file gives its own settings; when the file also has `NSAllowsArbitraryLoadsInWebContent`, `NSAllowsArbitraryLoadsForMedia` or `NSAllowsLocalNetworking`, iOS does not apply the key, and the result says that instead. The other App Transport Security keys are not judged. | The file the scenario installed (`app.path` or an `install_app` step), on the machine that runs the scenario: an `.apk`'s manifest, or a simulator `.app`'s `Info.plist` (a binary one on macOS only, through `plutil`; a file that is not a property list with a dictionary is reported as not read). Not read: an `.aab`, an archive, a network security configuration the manifest names, a value that names a resource, a build the scenario did not install. | MASVS-RESILIENCE (debuggable), MASVS-NETWORK (cleartext traffic, App Transport Security), MASVS-STORAGE (backup) |

A finding is a line in the check's `details`, and the check's `summary` counts them:

```json
{ "id": "log_secrets", "status": "info", "summary": "1 secret-shaped text in the 3 fault-level or crash log lines of dev.tapdance.demo this run read (bearer token), shown masked. Reported, not part of the verdict.", "details": ["checks-fault-logs.txt line 4: bearer token, Bearer [masked, 27 characters]"], "files": ["…/checks-fault-logs.txt"] }
```

`log_secrets` never repeats what it found. A finding names the kind, the line of the kept log file
and a masked form: the part every secret of that kind starts with, at most, and its length. The
value is also taken out of the lines the `crashes` and `fault_logs` checks list and out of
`checks-fault-logs.txt` and `checks-crashes.txt` in the run's folder, where `[masked]` stands in its
place. The log the session saved outside the run's folder, as `tapdance logs` does, is left as it is.
When a log could not be copied into the run's folder, or its copy could not be rewritten, the first
detail line names the file that still holds what was found, and the summary reads "shown masked here
and still in" with the file's name.

The three results are in the `checks` list of `report.json`, in the tables of `report.md`, `proof.md`
and the pull request comment, on the proof page with their detail lines, and one line each at the end
of `tapdance run`. When `log_secrets` or `password_fields` found something, `proof-message.txt` has
one more line, `Security, not judged:` and the names of those checks.

## Compare with a baseline run

A checkpoint says "the run reached this screen". A baseline says what that screen held last time.
Run on one still screen of an Android emulator
([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)) and of an iOS simulator
([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)).

```bash
tapdance run signin.scenario.yaml --out runs/before          # the build you trust
tapdance run signin.scenario.yaml --out runs/after --baseline runs/before
```

With `--baseline <folder>`, each `checkpoint` step that passed is compared with the checkpoint of the
same name in that folder (its `report.json`, `step-NN-tree.json` and `step-NN-checkpoint.png` files).
The folder can be moved or committed: the files are looked up by name inside it.

The comparison has two parts.

1. **The UI tree.** Each element's role, label, value, id and states. Where an element sits, its size
   and the order of the elements are not compared. Android's status bar (clock, battery, notification
   icons) is left out.
2. **The screenshot,** only when the trees are equal. A pixel counts as changed when one of its
   colour channels differs by more than 32 of 255, and the checkpoint fails when more than 0.020 % of
   the compared pixels changed. The status bar is not compared: on Android the rows above the bottom
   of the status-bar elements, on iOS the top 62 points of the screen. On Android as many rows are
   left out at the bottom edge too: the gesture bar is not in the UI tree, and its handle changes
   shade from one run to the next. This catches what the tree
   cannot see: a colour, a layout that moved, text drawn in its background colour.

| Result | When |
| --- | --- |
| `pass` | The same elements as the baseline, and the same screenshot. |
| `fail` | Elements were added, removed or changed, or the elements are the same and the screenshot differs. The run is FAIL even when every step and check passed. |
| `unsure` | The baseline has no checkpoint with this name, a tree file could not be read, the baseline has a checkpoint this run did not take, or the trees are equal and the screenshots could not be compared (one is missing or unreadable, or their sizes differ). |

With `--baseline-changes unsure` (SDK `baselineChanges: "unsure"`) a checkpoint that differs is
`unsure` instead of `fail`: for a baseline that is an earlier state and not the expected result, such
as a pull request's base commit, where a person decides whether the change was meant. The reason, the
listed differences, `step-NN-diff.json`, `step-NN-diff.png` and `proof-pairs.png` are the same.
Unit-tested, and run on an Android emulator by the verify action, in runs on GitHub
([evidence](testing/evidence/2026-12-24-pictures-on-pull-request.md)).

A failed comparison lists the differences in the output and in `report.md`. Changed elements are also
in `step-NN-diff.json`:

```text
✗ checkpoint "signed in": The UI tree differs from the baseline: 1 changed
     changed: text (id result): label "Welcome, ada@example.com" → "Welcome, bob@example.com"
```

A changed screenshot is drawn in `step-NN-diff.png`, this run's screenshot in grey with the changed
pixels in red:

```text
✗ checkpoint "signed in": The UI tree is the same as the baseline but the screenshot differs: 0.298 % of the pixels (6867 of 2306880, limit 0.020 %); the changed pixels are red in the last file; the top 132 rows (the status bar) and the bottom 132 rows (the gesture bar) were not compared
```

The run also writes `proof-pairs.png`, one picture to show what changed: a row per checkpoint that
has a screenshot in both runs, with the baseline's screenshot on the left, this run's in the middle
and, where the comparison wrote a `step-NN-diff.png`, that picture on the right (a checkpoint whose UI
tree differs has no third picture). Failed checkpoints come first, then undecided ones, then passed
ones, 12 rows at most; each picture is scaled down to 480 pixels on its longer side. The picture
holds no text: `report.json` names the rows in order under `pairs.rows`, and the path under
`pairs.path`. Unit-tested with pictures drawn by the tests; not yet made from a device's screenshots.

The reason gives the number of changed pixels, the number compared and the rows left out, for a
passing comparison too. The two numbers (32 of 255, 0.020 %) and the iOS strip are fixed. They held
on one still screen of an Android emulator ([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)):
0.000 % for the same build, 0.272 % for a line of text that had become invisible; and of an iPhone 16
simulator ([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)): 0.000 % for the same
build with the clock inside the strip, 0.395 % for the invisible line, and 0.043 % for a text cursor
that was drawn in one run and not in the other. Take both runs on the same device model: screenshots of different sizes are not compared.

An element that is gone and one that is new count as one changed element when they have the same
role and id, or the same role and label. A screen that shows the time, a counter, an animation, a
blinking text cursor or other content that differs on every run will differ from its baseline; take
the checkpoint on a screen that holds still.
The run's own folder cannot be its baseline.

To see a comparison fail, the demo apps come with builds broken on purpose (the welcome text made
invisible, a crash after the sign-in), as patch files: see
[examples/android-demo](../examples/android-demo/README.md#builds-broken-on-purpose) and
[examples/ios-demo](../examples/ios-demo/README.md#builds-broken-on-purpose). Both were caught on an
Android emulator and on an iOS simulator (the two evidence files above).

## The verdict

`report.json` has a `verdict`: the run in one list, with file paths and no images.

```json
"verdict": {
  "status": "fail",
  "criteria": [
    { "kind": "step", "name": "6. tap text \"Sign in\"", "status": "pass", "reason": "Passed" },
    { "kind": "step", "name": "7. checkpoint \"signed in\"", "status": "pass", "reason": "Passed", "files": ["…/step-07-checkpoint.png", "…/step-07-tree.json", "…/step-07-audit.json"] },
    { "kind": "check", "name": "crashes", "status": "pass", "reason": "No crash of dev.tapdance.demo during the run" },
    { "kind": "checkpoint", "name": "signed in", "status": "fail", "reason": "The UI tree differs from the baseline: 1 changed", "details": ["changed: …"], "files": ["…/step-07-tree.json", "…/before/step-07-tree.json", "…/step-07-diff.json"] }
  ]
}
```

There is one criterion per step, one per check (a check that is only reported, `info`, is left out)
and, with a baseline, one per checkpoint. Each is `pass`, `fail` or `unsure`. A skipped step is
`unsure`. `verdict.status` is `fail` if any criterion fails, otherwise `unsure` if any is unsure,
otherwise `pass`.

UNSURE means nothing failed and something could not be decided, so the run is not proof: the scenario
names no app, no `checkpoint` step passed, or the baseline lacks a checkpoint. The report's `status`
stays `pass` or `fail` and matches the exit code; `verdict.status` is the one that also says
`unsure`. `report.md` is headed by the verdict.

## The proof page

Every run writes `proof.html` and `proof.md` beside `report.json`. Unit-tested, and the page was
opened from disk in headless Chrome with sample data. Written by runs on an Android emulator and
opened in a browser there ([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)), and by
runs on an iOS simulator, not opened in a browser there
([evidence](testing/evidence/2026-12-14-proof-broken-builds-ios.md)).

`proof.html` is one file to open in a browser. It loads nothing from a network and links to nothing
outside the run's folder, so the folder can be zipped, moved or attached as it is.

- **The verdict:** PASS, FAIL or UNSURE, how many criteria failed, are unsure and passed, and each
  failed or undecided criterion with its reason. Then the device, the app, the start time, the
  duration and the git commit.
- **Checkpoints:** the screenshot of each checkpoint. With `--baseline`: the baseline's screenshot
  (before) beside this run's (after), the picture of the changed pixels when the screenshots differ,
  the result and the changed elements. The screenshots are inside the page, scaled down so their
  longer side is at most 1000 px; a click opens the full-size file of this run. The baseline's
  full-size files stay in the baseline's folder.
- **Steps:** every step with its result and duration, a failed step with its error and the screen at
  the failure. When the scenario recorded a video (`start_recording`), the page plays `recording.mp4`
  from the file beside it, and a click on a step moves the video to where that step started.
- **Checks:** the four checks and the three security checks with their summaries and detail lines.
- **Findings:** only in a run that has a `findings.json`, under the verdict: the findings with
  evidence, then the ones without, each with who says so ([Findings](findings.md)).

A step's place in the video is `recordingOffsetMs` in `report.json`: the time from when Tapdance
started the recording to when the step started. It is this machine's clock, not the video's, so it can
be off by the time the device took to start recording.

`proof.md` is the same verdict as Markdown: the failed and undecided criteria first, then the
checkpoints, the checks and the steps. Paste it into a pull request, or commit the run's folder and
link it. Its file links are relative, so they open where the folder is: in a repository that holds the
folder, not in a comment on its own.

For a comment on a pull request there is `tapdance proof comment`: it writes one comment for one or
more run folders, with no relative links. It reads each `report.json` as data, so text from a report
(a step's name, an error message) is shown as code and cannot add a link, a mention or markup to the
comment. That matters when the run executed code from the pull request. `--files-url` adds a link to
where the folders can be downloaded, a CI artifact for example
([reference](cli-reference.md#proof-comment)).

```bash
tapdance run signin.scenario.yaml --out runs/after --baseline runs/before
open runs/after/proof.html          # macOS; any browser opens the file
tapdance proof comment runs/after --out comment.md
gh pr comment --body-file comment.md
```

For several runs there is one result: `tapdance proof summary <run-folder>... --out <folder>` reads
run folders and [screen matrix](#a-screen-matrix) folders and writes `summary.html`, `summary.json`
and `summary-message.txt`. The page has one verdict and a row per run, the worst verdict first:
the scenario's name and the folder's, the device, the variants a screen matrix finished, the
verdict and how the run ended. A folder with no report is a row that says so, and the verdict is
then never a pass ([reference](cli-reference.md#proof-summary)). A run whose folder holds a
[`findings.json`](findings.md) has its findings counted in its row: the ones Tapdance decided and
the ones the agent claims, with evidence and without, and how many a replay in the folder
reproduced; a count changes no verdict (unit-tested with folders written by hand; in release
0.16.0 and later). `tapdance proof comment` takes a
matrix folder too, as one run. Both have read the folders of real runs, all of them passed and
finished ([evidence](testing/evidence/2026-12-27-runs-summary.md)), and `tapdance proof summary`
has read seven failed runs among thirteen
([evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)); an unsure run and a run
that ended early are unit-tested only, with reports written by hand ([STATUS](../STATUS.md) Y-32).

```bash
tapdance proof summary runs/signin runs/checkout runs/android-matrix --out runs/summary
open runs/summary/summary.html      # macOS; any browser opens the file
```

`proof-message.txt` is the same verdict as a few lines of plain text, made to paste or post into a
chat on a phone. Its first line is the verdict word. Then come the scenario's name, the device, how
many criteria failed, are unsure and passed, the first three failed or undecided criteria with their
reasons, a line `Security, not judged:` with the names of `log_secrets` and `password_fields` when
they found something ([Security checks with no model](#security-checks-with-no-model)), and the git
commit when the run was inside a repository:

```text
FAIL
Android demo sign-in
Pixel 8 (Android API 34)
1 failed, 1 unsure, 9 passed
Failed: Step 7. expect_visible text "Welcome, ada@example.com": ASSERTION_FAILED: "Welcome, ada@example.com" is not on screen (wa…
Not decided: Step 8. take_screenshot "signed in": Not run: an earlier step failed
git 0123456789ab (main)
```

A run with findings has up to five lines more before the git line
([Findings](findings.md#on-the-proof-page-and-in-the-message)).

It stays under 700 characters (under 1100 with findings): a long name or reason is cut, and each text from the report has its
secrets taken out first. From those texts the characters `#`, `*`, the backtick, `|` and `~` are
removed, and a link's `](` is split. Underscores (step names such as `expect_visible`), bare URLs
and an `@name` stay as they are, so send the file as plain text, with no Markdown parse mode.
`report.json` names the file as `proofMessagePath`. With `proof-pairs.png` (only a run with a
baseline has one) and the recording (only when the scenario made one), it is what to send to a chat:
the text, the picture and the video. Tapdance sends nothing itself and holds no bot token: the agent
or a workflow step of your own sends them
([a step for a pull request workflow](guides/pull-request-proof.md#the-verdict-in-a-chat)).
Unit-tested with a fake provider, and written by runs on an Android emulator
([evidence](testing/evidence/2026-12-26-screen-matrix-android.md#the-message-for-a-chat)); in release 0.13.0 and later.

Not built: a link that serves the page to someone without the folder, posting the comment for you,
and pictures or video in the comment.

## A screen matrix

```bash
tapdance matrix examples/android-demo/signin.scenario.yaml --out runs/android-matrix
```

`tapdance matrix <file>` (SDK `runMatrix`, MCP `run_screen_matrix`) runs one scenario once per
variant on one device and puts the last screen of each run side by side. It ran on an Android
emulator inside a GitHub-hosted runner (Android 14, the Android demo app as it is and with
`breaks/clipped-label.patch`: [evidence](testing/evidence/2026-12-26-screen-matrix-android.md)). A
matrix that stops early was not seen there. Only the command line ran there: MCP `run_screen_matrix`
was not run on a device. It also ran on an iOS simulator (iPhone 16, iOS 26.5, the iOS demo app as it
is and with `breaks/fixed-text-size.patch`:
[evidence](testing/evidence/2026-12-26-screen-matrix-ios.md)); there the first variant on a simulator
that had just booted failed its fault-log check once, through a time-out line of the system's
keyboard; in release 0.14.0 and later that line is left out
([the checks](#checks-every-run-makes)). The matrix is in release 0.13.0 and later.

With no `--variants`, four runs in this order:

| Variant | Appearance | Text size |
| --- | --- | --- |
| `light-default` | light | `large`, the default on both platforms |
| `light-largest` | light | `extra-extra-extra-large`, the largest of the standard range |
| `dark-default` | dark | `large` |
| `dark-largest` | dark | `extra-extra-extra-large` |

**Variants by name.** `--variants <names>` (SDK `variants`, MCP `variants`) runs the variants you
name, each once, in your order (the three that run on another device run last):

```bash
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,landscape,reduced-motion
```

The names are the four above, five more that set one more thing on the scenario's device, and
three that run on another device (they have their own part below). Each of the five is light at
the default text size with one more setting:

| Variant | The one more setting | Devices |
| --- | --- | --- |
| `landscape` | the orientation `landscape` | Android, iOS |
| `reduced-motion` | animations `off`: by the code, Android's three animation scales set to 0, and the iOS simulator's Reduce Motion switched on | Android, iOS |
| `right-to-left` | the app in Arabic (`ar`) | Android 13 or later, iOS |
| `long-words` | the app in German (`de`) | Android 13 or later, iOS |
| `high-contrast` | the device's `high-contrast` setting `on`: high contrast text on Android, Increase Contrast on the iOS simulator | Android, iOS |

`landscape` and `reduced-motion` are unit-tested with a fake provider, and both ran on an Android
emulator ([evidence](testing/evidence/2026-12-27-matrix-variants-android.md)). `landscape` also ran
on an iOS simulator, from the command line and through the MCP tool
([evidence](testing/evidence/2026-12-27-matrix-variants-ios-and-locked-apps.md); [STATUS](../STATUS.md)
Y-27). They are in release 0.14.0 and later. `reduced-motion` also ran on an iOS simulator, from the
command line, with the code as it is: `--variants light-default,reduced-motion` passed, and the
animations were read `on` before and after ([evidence](testing/evidence/2026-12-28-reduce-motion-ios.md)). Not seen there: that an app
draws with less motion, and whether an app that is running takes Reduce Motion without a restart;
`reduced-motion` on iOS is in release 0.16.0 and later. `right-to-left` and `long-words` are unit-tested with a fake
provider, and both ran from the command line on an Android emulator (API 34) and on an iOS
simulator, with the demo apps
([evidence](testing/evidence/2026-12-27-matrix-variants-language.md)). The demo apps have no Arabic
or German texts, so no translated screen has been seen: on Android the app's title bar was
mirrored under `right-to-left` (the app built with `android:supportsRtl="true"` for the run), and
on iOS the three screens looked the same. Not run on a device: an app with Arabic or German texts,
Android 13 (API 33), the refusal below API 33, a scenario that does not install its app, the MCP
tool with these variants, and a worker guard in front of the worker. `high-contrast` is
unit-tested with a fake provider, and ran from the command line on an Android emulator (Pixel 8,
API 34) and on an iOS simulator (iPhone 16, iOS 26.5), with the demo apps
([evidence](testing/evidence/2026-12-27-matrix-variant-high-contrast.md)). On Android the app's title
and its welcome line were drawn in black where the default picture has them in grey; on iOS the
"Sign in" button was a darker blue; on both the setting was read the same before and after. Not
run on a device: the refusal on a device that has no such setting, the MCP tool with this variant,
and `high-contrast` in one matrix with `landscape` or a language variant.

- A name that is no variant and a name given twice are refused before a device is leased.
- The orientation and the animations are touched only when `landscape` or `reduced-motion` is among
  the variants. The other variants then run with what the device had before the first change:
  the orientation as the screen's shape says it, and on Android the animations as the emulator's
  shell answers them (`settings get global animator_duration_scale`; through a worker guard that
  read needs `allow.deviceShell`). On an iOS simulator the animations are what
  `tapdance device setting animations` reads: `off` when Reduce Motion is on (through a worker
  guard that read is inspection, and the change needs `allow.settings`).
  `portrait` and `on` are assumed when the device does not answer.
- On Android the animations are read from one of the three animation scales, the animator duration: any
  value but 0 counts as `on`, and all three are set to 1 or to 0. A device with other scales (half
  speed, or only one scale at 0) is therefore not left as it was.
- `landscape` is set after each `launch_app` step that passed, not before the first step: Android
  takes a turn back once the Home Screen has been in front, and an install or a relaunch shows it.
  A scenario with no `launch_app` step gets the turn before its first step. A scenario that goes to
  the Home Screen in the middle of its run loses the turn again.
- A variant whose last screen has the other shape than the orientation it ran with has a `note`:
  "The last screen is portrait: the app did not turn.", or "… is landscape …" for a variant that
  is not `landscape`. A note never changes `status`. An app locked to one orientation gets this
  note and the status its run had. On Android the device refuses the turn, which takes about 15 s
  and is passed over; with such an app in front at the end it also refuses the put-back, and
  `restored.orientation` says so. On an iOS simulator an app locked to portrait ran, and the
  simulator did not refuse; an app locked to landscape has not run there, and a refusal there would
  be an error.
- On an iOS simulator a screenshot is always in the device's upright frame: the picture of a
  landscape screen lies on its side in `matrix.png` and in the run's own pictures. The tree and
  the note use the viewport and are right.
- Any other refusal of the turn is an error (`DEVICE_ERROR`): before the first step it is an error
  of the command in the first run and stops the matrix in a later one; after a `launch_app` step it
  fails that step, and the matrix goes on with the next variant.
- `landscape` is `landscape-left`. A device that was in landscape before the matrix is put back to
  `landscape-left`, whichever way it was turned. On Android, setting an orientation also turns
  auto-rotate off, and the matrix does not turn it on again.

**The two language variants.** `right-to-left` and `long-words` run the app in Arabic and in German.
The two language codes are fixed.

- The scenario needs a `launch_app` step with `relaunch: true`: an app takes a new language when it
  starts.
- Steps that find an element by its visible text (`tap: { text: Sign in }`, `into_text`, a text to
  wait for) stop matching once the app shows its Arabic or German texts, and the variant fails.
  A scenario for these variants needs ids for its targets (`tap: { id: … }`, `into_id`). An app
  with no Arabic or German texts shows its usual texts, and its scenario runs as it is.
- On iOS the language is the device's: the `language` device setting, which sets the region to
  match. It is read before the first change, set before each run's first step and put back at the
  end (`restored.language`; `en` is assumed when it cannot be read). The other variants of the
  matrix run with the language that was read. The region is not read: after the put-back it
  follows the language, as it does after `tapdance device setting language <code>`.
- On Android the language is the app's own (Android 13, API 33, or later), so the scenario needs
  `app.id`. It is set before each run's first step. A scenario that installs its app (`app.path`
  or an `install_app` step) gets it after each install that passed instead, because Android keeps
  the language per installed app. The other variants run with the app's own language cleared, and
  it is cleared at the end: `restored.language` is `system` and always `assumed`, because what the
  app had before is not read. A language the app was given before the matrix is therefore not kept.
- Refused before a device is leased (`USAGE`): a scenario with no `launch_app` step that has
  `relaunch: true`, and on Android a scenario with no `app.id`, or one whose `launch_app` step
  with `relaunch: true` starts another app than `app.id` (the language would go to an app that is
  not the one shown). Refused before a setting is read or
  changed (`NOT_SUPPORTED`): an Android device whose lease says an API level below 33; a device the
  run leased is released. A lease that does not say its API level is not refused there, and the
  device's own refusal is then the error.
- What the screens show depends on the app. On iOS an app with no Arabic or German localization
  keeps its own language and direction, so the variant shows nothing new. On Android an app that
  supports right-to-left mirrors its layout even with no Arabic texts.

**The high-contrast variant.** `high-contrast` runs with the device's `high-contrast` setting `on`,
the one `tapdance device setting high-contrast` changes: high contrast text on Android, Increase
Contrast on the iOS simulator.

- The setting is touched only when `high-contrast` is among the variants. It is read before the
  first change, set before each run's first step (`on` for this variant, what was read for the
  others) and put back at the end (`restored.highContrast`; `off` is assumed when the device does
  not answer). Through a worker guard the read is inspection and the change needs `allow.settings`.
- On a device that already has high contrast on, the other variants run with it on too, so their
  pictures do not differ from the `high-contrast` one.
- A device that has no such setting (a simulator with no Increase Contrast) is refused
  (`NOT_SUPPORTED`) in the first run, before a setting is changed: nothing is put back, and a
  device the run leased is released. Any other refusal of the switch is an error as for every
  setting: of the command in the first run, and it stops the matrix in a later one.
- What the screens show depends on the app. The setting changes what the system and the apps that
  honour it draw. An app that ignores it shows the same screen as `light-default`, and the matrix
  does not compare the two.

**The three variants on another device.** `small-screen`, `tablet` and `oldest-os` run the scenario
on a device of their own, in light at the default text size. They are unit-tested with a fake
provider, and all three ran from the command line on one Mac's local worker, on Android emulators
and iOS simulators with the demo apps
([evidence](testing/evidence/2026-12-27-matrix-variants-other-device.md)). They are in release
0.14.0 and later.

- **What was seen.** Android: `small-screen` on Small Phone and `tablet` on Pixel Tablet passed
  beside Pixel 8, and `oldest-os` passed on Pixel 6 with API 31 beside API 34. iOS: `small-screen`
  on iPhone SE (3rd generation) and `oldest-os` on iPhone 16 with iOS 18.5 passed beside iPhone 16
  with iOS 26.5. In a second set of runs on Android, `tablet` passed in one matrix with
  `high-contrast` (high contrast was put back on Pixel 8 and not touched on the tablet), and
  `oldest-os` passed for a scenario that writes its model `pixel 6`.
- **`tablet` failed on the iPad.** The iOS demo app is built for iPhone only, and iPadOS shows
  such an app in a window. Its install, launch and first `expect_visible` passed; the `type_text`
  step failed with `ELEMENT_NOT_FOUND` ("No focused text input was available for typing"), and
  the later steps were not run. Whether typing works on an iPad with an app built for iPad is not
  known. Expect the same from an iPhone-only app until that is.
- **Each lease of another device took about 60 to 100 s more** on that host than a variant on the
  kept device: 274.6 s for three variants on three Android devices, 391.0 s for four on four iOS
  devices. That was the first lease of each kind of device. With the devices already made on the
  host, three variants on two Android devices took 76.7 s.
- **Not seen on a device:** the MCP tool with these variants, a host with no model that fits, a
  device that cannot be leased, `oldest-os` held back by an iOS app's `MinimumOSVersion`, Tapdance
  Cloud, and rules that were not met in these runs: a model passed over for the scenario's OS
  version or put behind one that starts the host's default, the own-device check for a model that
  starts one version only or for a major version alone, the note of a host that lists nothing, and
  the list of variants not run after an early stop.

| Variant | Its device |
| --- | --- |
| `small-screen` | a small phone, with the OS version the scenario names |
| `tablet` | a tablet, with the OS version the scenario names |
| `oldest-os` | the scenario's model, on the oldest OS version the host offers that the app runs on |

```bash
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,small-screen,tablet,oldest-os
```

- **Each is a lease of its own, and the devices are used one after another.** These variants run
  after the others, in the order you named them. The scenario's device is put back and released
  first; then each one leases its device, runs, puts its text size and appearance back and
  releases the device. So the matrix takes one more lease per such variant, with the start of a
  device that is not running yet. Nothing else is set on that device: the orientation, the
  animations, high contrast and the language of the other variants stay on the scenario's device.
- **The device is chosen by name, from what the host lists** (`tapdance devices`: its models and
  OS versions). There is no flag for it. The first rule that a model of the host fits is taken:

  | | Android | iOS |
  | --- | --- | --- |
  | `small-screen` | `Small Phone`, else `Nexus S`, else `Nexus One` | an `iPhone SE`, else an iPhone whose name says `mini` |
  | `tablet` | `Pixel Tablet`, else `Medium Tablet`, else another model whose name says `Tablet`, else `Nexus 10`, else `Nexus 9`, else `Pixel C` | an iPad that is no `iPad mini`, else an `iPad mini` |

  When several models fit one rule, the one whose name sorts last is taken (`iPhone SE (3rd
  generation)` before the 2nd, `iPad Pro 13-inch` before `iPad Air`). The choice reads names only:
  it does not know a screen's size. Device profiles of this machine are not looked at. When the
  scenario names an `os_version`, a model the host says cannot start that version is passed over
  (`modelOsVersions` in `tapdance devices --json`; a major version alone, such as `18`, fits
  `18.5`). With no `os_version`, a model that starts the host's default version goes first; when
  none does, the name alone decides.
- **`oldest-os`** takes the lowest OS version the host offers for the scenario's model (what the
  host says that model can start, else the host's whole list) that is not below the lowest
  version the app runs on. That one is read from the build file the scenario installs (`app.path`,
  else its first `install_app` step): the `minSdkVersion` of a local `.apk`, or the
  `MinimumOSVersion` of a simulator `.app` (a binary `Info.plist` is read with `plutil`, which a
  Mac has). With no build file, or one that cannot be read, it is the lowest version the host
  offers, and an app that does not run there fails its install in that variant. A scenario that
  names no model leaves the model to the host. The scenario's model is found in the host's list
  whatever its letter case; another spelling of it (`small_phone` for `Small Phone`) is not, and
  the host's whole list of versions is then used. The choice does not know which system image a
  version has: with no `image_tag` in the scenario, the lease gets the image the host gives that
  version.
- **The lease asks for that model and version.** `small-screen` and `tablet` keep the scenario's
  `os_version` and `image_tag`, `oldest-os` its model and `image_tag`. A host that cannot start
  that model with that version refuses the lease.
- **Refused before a device is leased or a setting is changed:** a host that offers no model the
  rule accepts, or no OS version the app runs on (`NOT_SUPPORTED`; the error names the models or
  versions the host does offer); a choice that is the scenario's own device (`USAGE`): the same
  model, or for `oldest-os` the version the scenario's device gets, which is the one it names (for
  a major version alone, the one version it fits), else
  the only one its model starts, else the host's default when the model starts it;
  `--keep-lease`, a scenario with no `device` block, and a list with no variant on the scenario's
  device (`USAGE`); and a session that already holds a device (`LEASE_ALREADY_HELD`: the matrix
  would have to release it, so release it first). With Tapdance Cloud the list of models is empty
  while the machine is not running, so these variants are refused until it runs; the error of a
  host that lists nothing carries what the host says of itself (the notes of `tapdance devices`).
- **A device that cannot be leased is a failed variant, not the end of the matrix.** The variant
  has `error` (the code, the message, the hint) and no picture; `runDir` still names its folder,
  which then holds no report. The next one still runs. The same holds when its run cannot start (a
  setting its device refuses): what was changed is put back and the device is released. A matrix
  that stopped early on the scenario's device (see below) runs none of them and names them in
  `notRun`.
- **A device that could not be given back.** When a put-back is refused, `restored` of that
  variant has `done: false` and the device is still released. When the release itself fails,
  `device.released` is `false`, and the command line and the page say so on that variant. If the
  session still holds that device then (the host did not answer), the next such variant is not
  leased and fails with `LEASE_ALREADY_HELD`: release the device with `tapdance device release`.
- **`tapdance proof comment` and `tapdance proof summary` name one device for a matrix,** the
  scenario's. They list these variants by name and verdict, without their devices.
- **In `matrix.json`** such a variant has `ownDevice` (its name), `device` (`model`, `osVersion`,
  `leased`, `released`: as its lease said them, or what was asked for when it could not be
  leased) and `restored` (its device's text size and appearance as they were put back). `device`
  and `restored` of the matrix itself stay the scenario's device's.
- **Screens of different devices are shown side by side and are not compared.** The "may be
  clipped" rule that compares two text sizes never takes such a variant. `matrix.html` names the
  device under each of these pictures. `matrix.png` holds no text: the screens of the scenario's
  device come first, two to a row, and each other device has a row of its own, in the order of
  `variants` in `matrix.json`.

The device is leased once (or the one the session holds is used) and kept between the runs.
Appearance and text size are set before each run's first step. Each run is a normal run folder
inside the matrix folder (`<matrix>/light-default/` and so on, with its own `report.json` and
`proof.html`). After each run the matrix takes its own screenshot and the full UI tree of the last
screen (`matrix-screen.png`, `matrix-tree.json` in the variant's folder), so the scenario needs no
checkpoint for the matrix. The matrix folder is the one `--out` names, else
`<artifacts>/<session>/runs/<time>-<name>-matrix/`. It holds:

- `matrix.png`: the last screens in one picture, two to a row in the order the variants ran. With
  the four default variants: rows light and dark, columns the default and the largest text size. A
  screenshot that cannot be read leaves its place empty. A variant on another device has a row of
  its own, after the others.
- `matrix.html`: the same as one page to open in a browser, with the status, each variant's verdict
  and a link to its `proof.html`, the texts that may be clipped, and what the settings were put back
  to. The screenshots are inside the file and it loads nothing from a network.
- `matrix.json`: the scenario's name, the device, `status`, `variants` (name, appearance, text size,
  `orientation`, `animations`, `highContrast` or `language` on the variant that sets one, the run's status and verdict, its
  folder, the screenshot and the tree, a `note` when there is one; `ownDevice`, `device`, `restored`
  and, when it has no run, `error` on a variant on another device), `flags`, `restored`, `notRun`
  after an early stop and the paths of the three files.

`status` is `fail` when a variant's run failed, `unsure` when none failed and one is unsure, else
`pass`. `tapdance matrix` exits with 12 on `fail`, as `tapdance run` does.

**A matrix that stops early.** The runs are only comparable on one device. When a run after the
first cannot start (an error before its first step, such as a setting the device
refuses), or holds another lease than the first (the device was lost and the run leased a new one),
the matrix stops there, before a setting is changed or a step is made on the new device. It still
writes the three files, from the variants finished before that one,
with `status` `fail` and `error`: the error's `code` and `message`, a `hint` when there is one, and
the `variant` it happened in. The settings are put back and the device is released as usual; when
the device at the end is not the first one, nothing is put back on it (`done` is `false` in
`restored`), and a device that a later run leased is released. `leased` says whether the first run
leased its device. `tapdance matrix` prints the error and exits with 12. An error in the first run is an error of the
command, as with `tapdance run`: nothing is written. No variant on another device runs after either.
`notRun` lists the variants after the one that stopped the matrix, by name: the rest of the
scenario's device's, then the ones on another device. The command line and the page name them too.

**May be clipped.** `flags` lists texts to look at. A flag is a note and never changes `status`. It
is read from the full UI trees, by two rules:

- a text whose rectangle is no higher at the largest text size than at the default one, in the same
  appearance. It needs both variants of that appearance among the ones that ran; `landscape`,
  `reduced-motion`, `right-to-left`, `long-words` and `high-contrast` are never one of the two, and neither is a
  variant on another device. The two are matched by their id, else by a label that only one text has on both
  screens. The reason reads "Its height did not grow at the largest text size: it may be cut off, or
  it does not follow the text size." The note covers both cases: a text with a fixed font size is
  flagged on purpose;
- a text whose rectangle reaches outside its parent's rectangle by more than 1 unit (pixels on
  Android, points on iOS).

There is one flag per id, else per label, with the label, the id when there is one, the reason and
the variants it was seen in. Not flagged: the system's own texts (ids that start with
`com.android.systemui:`, such as the status bar clock), a text with no rectangle or not found on the
other screen, and by the first rule a rectangle with no width or height or one that touches the top
or bottom of the screen at the largest size (the tree reports only the visible part of a text pushed
off screen; a text as wide as the screen is still checked).

Known false flags of the first rule: a text whose box has room and keeps its height, such as a
minimum height, a row that fills its parent, or a tab or toolbar label.

Known misses:

- a one-line text that ends in an ellipsis grows in height with the font, so it is not flagged;
- a tree from the fallback reader, whose roles are class names, has no `text` role and gives no flag;
- a text inside a scrolling area that moved between the two screens.

**Settings put back.** At the end, also after a failed variant or an error, the text size is set
back to the value read before the first change (`large` when it could not be read), and the
appearance to what was read. Only Android answers what the appearance is (through
`cmd uimode night` in the emulator's shell; an answer other than yes or no counts as not known). On
iOS the appearance cannot be read, so it is set to `light`. `restored` says for each of the two what
it was set to, whether that value was `read` or `assumed`, and whether the device took it (`done`).
On Android the text size that is read is the nearest category, so a custom font scale is put back to
that category, and a device in automatic night mode is put back to `light`.
When a variant changed the orientation or the animations, they are put back the same way, to what
was read before the first change (`portrait` or `landscape`, `on` or `off`), else to `portrait` and
`on`; `restored` then also has `orientation` or `animations`. On an iOS simulator that had no
Reduce Motion default at all, the put-back of `on` writes the default as `false`, which the
simulator keeps until the lease ends (by the code; not seen, since the simulators that ran had one).
Then a device the first run leased is released, unless `--keep-lease`.

Two things to know when you write the scenario:

- Start it with a fresh launch (`launch_app` with `relaunch: true`). A running app can keep its old
  text size, so without a relaunch a run can show the old size.
- With `app.path`, the app is installed once per variant: installing it is the first step of every
  run.

`examples/android-demo/breaks/clipped-label.patch` gives the Android demo app's welcome text a fixed
height: on an Android 14 emulator the matrix flagged that text in both variants with the largest
text size. The Android demo app has one look, a light theme only, so its dark row looks like its
light row. `examples/ios-demo/breaks/fixed-text-size.patch` gives the iOS demo app's welcome text a
fixed font size; it was checked to apply, not built or run.

## From the SDK

```ts
import { Tapdance, loadScenario, runScenario } from "@tapdance/sdk";

const tapdance = await Tapdance.create();
const scenario = await loadScenario("examples/android-demo/signin.scenario.yaml");
const report = await runScenario(tapdance, scenario, { file: "examples/android-demo/signin.scenario.yaml", onStep: (s) => console.log(s.status, s.name) });
console.log(report.verdict.status, report.proofPath);
```

`runScenario` takes `artifactsDir` (the folder `--out` names) and `baseline` (the folder
`--baseline` names). `beforeSteps` is called once the session holds the device and before the first
step, with `{ leased }` (whether this run leased it); what it throws stops the run there, and a
device this run leased stays leased. `afterStep` is called after each step that passed, with the
step; what it throws fails that step.
`runMatrix(tapdance, scenario, { artifactsDir, keepLease, onVariant, variants })` runs
[a screen matrix](#a-screen-matrix) and returns what `matrix.json` holds; `MATRIX_VARIANT_NAMES`
lists the names `variants` takes.

`parseScenario(text, { filename })` and `validateScenario(object)` check a scenario without running
it. `scenarioFromToolCalls(calls)` turns a list of MCP tool calls (`{ tool, arguments, isError? }`) into
a scenario: `lease_device` becomes the `device` block, the first `launch_app` gives `app.id`, device
actions become steps, each `take_screenshot` becomes a `checkpoint` (named by its note, or `screen-N`;
a session without a screenshot gets one checkpoint at the end), reads such as `inspect_screen` are
dropped, and failed calls are left out. `install_app` with `launch` becomes an install step and a
`launch_app` step with `relaunch`. It also returns `notes` about what will not replay faithfully:
taps on a `ref`, `execute_tool` calls, a tool argument that a step does not take (it is left out), a
call that cannot be a step at all (`install_app` from a CI build has no path; it is left out), and a
`wait_for` longer than a step allows (cut to 30 s). `stringifyScenario(scenario)` writes a scenario as
the YAML of a scenario file. The MCP server calls both after each tool call and keeps the result as
`session.scenario.yaml`: see [the session as a scenario](mcp.md#the-session-as-a-scenario). Run once
on a real device, in an agent's session on an Android emulator
([evidence](testing/evidence/2026-12-15-telegram-vps-agent-run.md); [STATUS](../STATUS.md) Y-23).
