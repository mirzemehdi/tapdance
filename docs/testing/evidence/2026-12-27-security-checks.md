# Evidence: the three security checks on an Android emulator and an iOS simulator — 2026-12-27

Runs of the two demo apps with `--out`: the apps as they are, an Android build with a password
field that is not marked as one, and an Android build that crashes with a made-up token in the
crash text. Then one more run of the Android demo app as it is, after the checks were changed.

**What these runs are not.** One emulator model and one simulator model on one Mac, each case once.
The two changed builds are Android only: on iOS only the app as it is ran, so no finding of any of
the three checks was seen on iOS. The token is a made-up string in the shape of a bearer token; the
other shapes the check knows (a private key, a JSON Web Token, an AWS access key id, a GitHub token,
a Stripe live key) were not seen on a device. No build with `debuggable`, cleartext traffic or
backup allowed, and no iOS app that switches App Transport Security off, was run. Nothing here is
in a release.

**Two builds ran.** Every section but the last is of the build before the fixes that followed its
review, on both platforms. The last section is one more run of the build after them, on the Android
emulator only. Of those fixes that run checked one on a device: an element that is no text field no
longer carries `secure` (in the first build every Android element did, as recorded below). The
others were not checked on a device: the changed wording of the results (a `password_fields` line
now ends "is not marked as a password field in the UI tree"; an iOS build that does not set the key
now reads "does not set NSAllowsArbitraryLoads, which would switch App Transport Security off; its
other keys are not judged"; an Android build that does not declare `android:usesCleartextTraffic`
gets one more sentence on Android's default, and one that names a network security configuration
another), the reading of an `Info.plist` that is not a property list with a dictionary, and the
detail line that names a log file which still holds what was found. The build after the fixes did
not run on iOS.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/security-checks` before it was rebased onto `main`, the first runs before the review fixes and the second after them |
| Machine | A Mac with Apple silicon, its local worker on Simlock 0.12.0 with agent-device 0.22.15 |
| Android device | Android emulator: Pixel 8, API 34 |
| iOS device | iOS simulator: iPhone 16, iOS 26.5 |
| Apps | `examples/android-demo` and `examples/ios-demo` with their `signin.scenario.yaml` |

## The apps as they are

`tapdance run <scenario> --keep-lease --out <folder>` on each platform: PASS, exit 0. In
`report.json` the three checks are `info` and the verdict's criteria are the steps and the checks
`crashes`, `fault_logs` and `accessibility`, as before:

| Check | Android | iOS |
| --- | --- | --- |
| `log_secrets` | "The run added no fault-level or crash log line … nothing to look through" | the same |
| `password_fields` | "1 password field at the 1 checkpoint marked as a password field" | the same |
| `build_declarations` | "TapdanceDemo.apk declares none of: debuggable, cleartext traffic allowed, backup allowed" | "TapdanceDemo.app does not switch App Transport Security off for every connection" |

`tapdance --json ui inspect --all` on the sign-in screen:

- iOS: the two text fields carry `secure`: the email field `false`, the password field `true`. No
  other element has the key.
- Android: every element of the tree carries `secure: false` (texts, images, groups), and the
  password field `true`.

## Android, a password field that is not marked as one

The demo app built with its password field as a plain text field, and the scenario with one more
checkpoint on the sign-in screen.

- PASS, exit 0: the verdict is not changed.
- `password_fields`: `info`, "2 text fields that say password and are not marked as a password
  field at the 2 checkpoints. Reported, not part of the verdict.", with one line per checkpoint
  naming the field "Password".
- `proof-message.txt` has the line `Security, not judged: password_fields`.

In that same build the app wrote a line with the made-up token at the error level (`Log.e`).
`fault_logs` passed ("No fault-level log line") and `log_secrets` had nothing to read: **on Android
a line the app writes at the error level is not among the lines these checks read.**

## Android, a crash with a made-up token in its text

The demo app with `breaks/crash-after-sign-in.patch`, the exception's message changed to hold
`Authorization: Bearer` and a made-up token of 29 characters.

- FAIL, exit 12, from `crashes` and `fault_logs` as for any crash.
- `log_secrets`: `info`, "1 secret-shaped text in the 14 fault-level or crash log lines … (bearer
  token), shown masked", detail `checks-crashes.txt line 5: bearer token, Bearer [masked, 29
  characters]`.
- **The token is in no file of the run folder and in no line the command printed** (searched for the
  string in every file of the folder and in the command's output: 0). The crash text in the
  `crashes` check and in `checks-crashes.txt` reads `Authorization: Bearer [masked]`.
- `proof-message.txt` has the line `Security, not judged: log_secrets`.

All devices were released after their runs; the demo app's source was restored.

## Android, the build after the fixes

One more run on the Android emulator, of the build after the review fixes, with the demo app as it
is.

- `tapdance --json ui inspect --all` on the sign-in screen: 17 elements, and only the two text
  fields carry `secure`, the email field `false` and the password field `true`. No other element
  has the key.
- The sign-in scenario: PASS, with the three checks `info`.
