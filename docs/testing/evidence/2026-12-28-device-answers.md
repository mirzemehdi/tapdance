# Evidence: four answers of device calls, the released client and a build with the changes — 2026-12-28

The claim under test: four changes to what a device call answers hold on a device, and not only in
unit tests with mocked clients. A fill of an Android password field that is named by its bullets
no longer fails with `The field reads ""`. `tapdance ui key app_switcher` is refused on an iOS
simulator, where it answered that the switcher was opened and the screen did not change. A failed
copy of `tapdance device pull --files <name>` and of `tapdance device push` into an app's container
on an iOS simulator names the file and the place, and no folder of the host. And
`tapdance device clipboard get --length` prints how many characters the clipboard holds and none of
them. Where the released client answers differently, the same steps were run with both clients.

**What this is not.** Single commands run from a shell on one Mac, one Android emulator and one iOS
simulator, with the two demo apps. Only the command line: no MCP tool, no SDK call and no scenario
step was run, and nothing ran through a worker guard, a gateway or Tapdance Cloud. The iOS build at
hand has a plain text field for the password, so no secure field was filled on iOS. No fill failed
by its read-back on a password field, so the error without the typed text was not seen. Of the
file errors, two were seen: a file that is not in the Files app, and a push onto the name of a
folder in an app's container. A write into the Files app that fails was never reached, and a push
for an app that is not installed answers as it did before. The lines of the briefs that changed
with the key (the iOS line of the type `interrupted`, the mark "Android only" in the key list) were
followed by no session.

## Environment

| | |
| --- | --- |
| Client with the changes ("new") | A CLI built from the branch `fix/device-answers`, before this record was added to it. The branch has no version bump: `tapdance --version` printed `0.16.0` |
| Released client ("old") | `tapdance-cli` 0.16.0 from npm. `tapdance --version` printed `0.16.0` |
| Machine | One Mac. Both devices were leased from the Mac's own worker |
| Android device | Emulator: Pixel 8, Android 34 (a `google_apis` image) |
| iOS device | Simulator: iPhone 16, iOS 26.5 |
| Android app | The Android demo app `dev.tapdance.demo`, a build without the planted bugs. Its Password field is a password field: the tree's JSON says `"secure": true` |
| iOS app | The iOS demo app `dev.tapdance.demo`, a build with the planted bugs. In this build the Password field is a plain text field: the tree's JSON says `"secure": false` |
| How | Each command run from a shell, one after the other. In the tables `tapdance` is left out of the commands |
| Window | 2026-12-28 |

## A password field named by its bullets (Android)

The new client, on a fresh install of the app:

| Step | Command | Exit | Answer |
| --- | --- | --- | --- |
| a | `ui type hunter22 --text Password` | 0 | `Filled 8 chars` |
| b | `ui inspect --all`, and with `--json` | 0 | `[text-field] "••••••••" [focused]`. JSON: `label` `••••••••`, `placeholder` `Password`, `editable` true, `secure` true, and no `value` |
| c | `ui type hunter33 --text "••••••••"` | 0 | `Filled 8 chars` |

The old client, after `app clear dev.tapdance.demo` and `app launch dev.tapdance.demo`:

| Step | Command | Exit | Answer |
| --- | --- | --- | --- |
| a | `ui type hunter22 --text Password` | 0 | `Filled 8 chars` |
| b | `ui inspect --all` | 0 | `[text-field] "••••••••" [focused]` |
| c | `ui type hunter33 --text "••••••••"` | 7 | `error [DEVICE_ERROR] The field reads "", not the 8 characters typed, even at 150 ms between keystrokes`, with the fix line that starts `Tap the field, clear it and type in shorter parts, or try a larger --delay-ms.` |

Step c fails with the old client and succeeds with the new one. The field's text is hidden: the
new client's answer says the fill was done, not that the second text was read in the field.

With the new client, a type that has no field to land in still fails:

| Command | Exit | Answer |
| --- | --- | --- |
| `ui type hello123 --text "Sign in"` (a button) | 7 | `error [DEVICE_ERROR] type failed: No editable field at the fill point` |
| `ui type hello123 --text "Tapdance Demo"` (a text the screen has twice) | 7 | `error [DEVICE_ERROR] type failed: Selector matched 2 distinct actionable elements: label="Tapdance Demo"` |

## The `app_switcher` key (iOS, then Android)

On the iPhone 16 simulator:

| Client | Command | Exit | Answer |
| --- | --- | --- | --- |
| new | `ui key app_switcher` | 8 | `error [NOT_SUPPORTED] The app_switcher key does not open the app switcher on an iOS simulator`, and the fix line ``To leave the app and come back, press home, then launch_app (`tapdance ui key home`, then `tapdance app launch`).`` |
| new | `--json ui key app_switcher` | 8 | `"code": "NOT_SUPPORTED"`, the same message, `"retryable": false`, and the fix line's words as `"hint"` |
| old | `ui key app_switcher` | 0 | `Opened app switcher`. A screenshot two seconds later shows the app's sign-in screen and no switcher |
| new | `ui key home` | 0 | `Home` |
| new | `app launch dev.tapdance.demo` | 0 | `Launched dev.tapdance.demo`. `ui inspect` lists the app at 393×852, and a screenshot shows its sign-in screen |

On the Pixel 8 emulator, with the new client, the key does what it did:

| Command | Exit | Answer |
| --- | --- | --- |
| `ui key app_switcher` | 0 | `Opened app switcher` |
| `screenshot`, two seconds later | 0 | The picture shows the recent apps: the card of Tapdance Demo and `Clear all` |
| `ui inspect` | 0 | `com.google.android.apps.nexuslauncher`, with `overview_panel`, the button `Clear all` and the group `Tapdance Demo` |
| `app launch dev.tapdance.demo` | 0 | `Launched dev.tapdance.demo`. `ui inspect` lists the app's three controls again |

## File errors (iOS)

`push-me.txt` is a small text file made for the run. The new client:

| Command | Exit | Answer |
| --- | --- | --- |
| `device pull --files no-such-file-xyz.txt -o <file>` | 2 | `error [USAGE] pull file failed: no-such-file-xyz.txt does not exist in Files › On My iPhone` |
| The same with `--json` | 2 | `"code": "USAGE"`, the same message, `"retryable": false` |
| `device push push-me.txt --to files --name devcheck-note.txt` | 0 | `Put devcheck-note.txt in Files › On My iPhone` |
| `device pull --files devcheck-note.txt -o <file>` | 0 | Prints the path of the file it wrote. `cmp` finds the pulled file and the pushed one the same |
| `device push push-me.txt --to documents --app dev.tapdance.demo --name .` (a name that is a folder there) | 1 | `error [INTERNAL] push file failed: . could not be written to dev.tapdance.demo's container (EISDIR)` |
| `device push push-me.txt --to documents --app com.example.nope --name note.txt` (no such app) | 2 | `error [USAGE] find com.example.nope's container failed: An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=2): The operation couldn’t be completed. No such file or directory No such file or directory` |
| `device push push-me.txt --to files --name .` (also `..`, and `devcheck-note.txt/inner.txt`) | 2 | `error [USAGE] name must be a plain file name` |

None of the answers to the commands that failed holds a path of the Mac: a search of them for the
home folder, the simulators' folder and the temporary folder found nothing.

The old client, same simulator:

| Command | Exit | Answer |
| --- | --- | --- |
| `device pull --files no-such-file-xyz.txt -o <file>` | 1 | `error [INTERNAL] ENOENT: no such file or directory, copyfile '<host path>/no-such-file-xyz.txt' -> '<host path>'`, and the same with `--json`. Where `<host path>` stands, the answer had paths of the Mac, the simulator's folder among them |
| `device push push-me.txt --to documents --app dev.tapdance.demo --name .` | 1 | `error [INTERNAL] EISDIR: illegal operation on a directory, copyfile '<host path>' -> '<host path>'`, with paths of the Mac where `<host path>` stands |
| `device push push-me.txt --to documents --app com.example.nope --name note.txt` | 2 | Word for word the new client's answer |
| `device push push-me.txt --to files --name .` | 2 | `error [USAGE] name must be a plain file name` |

What the two tables show:

- **A file that is not in the Files app.** Old: `INTERNAL`, exit 1, with paths of the host. New:
  `USAGE`, exit 2, the file and "Files › On My iPhone" named.
- **A push onto a folder's name in an app's container.** Old: Node's own words, with paths of the
  host. New: the name given (`.`), the app's container and the code `EISDIR`. It is still
  `INTERNAL`, exit 1.
- **An app that is not installed.** The same answer from both clients: the simulator tool's own
  sentence, with no path of the host. It names the app and not the file. The search for the app's
  container fails before any copy, and that answer was not changed.
- **A failed write into the Files app.** Not reached: every name tried that cannot be written
  there is refused earlier with `name must be a plain file name`, by both clients. The sentence
  that ends `could not be written to Files › On My iPhone` was not seen on a device.

## The clipboard's length (both platforms)

On the iPhone 16 simulator, with the new client:

| Command | Exit | Answer |
| --- | --- | --- |
| `device clipboard set tapdance-check-123` | 0 | `Copied 18 character(s) to the clipboard` |
| `device clipboard get --length` | 0 | `18`, and nothing else |
| `--json device clipboard get --length` | 0 | `"ok": true`, `"message": "The clipboard holds 18 character(s)"`, `"data": { "length": 18 }`. The text is not in it |
| `device clipboard set tapdance-check-123 --length` | 2 | `error [USAGE] --length goes with clipboard get, not with set` |
| The same with `--json` | 2 | `"code": "USAGE"`, the same message, `"retryable": false` |
| `device clipboard get` | 0 | The text that was set |

On the Pixel 8 emulator, with the new client. `device clipboard set` is refused on this image (see
the next section), so the text was typed into the app's Email field with `ui type`, then selected
and copied with two key presses inside the emulator (`device shell -- input keycombination 113 29`,
then `device shell -- input keycombination 113 31`).

| Command | Exit | Answer |
| --- | --- | --- |
| `device clipboard get --length`, before the copy | 0 | `0` |
| `--json device clipboard get --length`, before the copy | 0 | `"ok": true`, `"message": "The clipboard is empty"`, `"data": { "length": 0 }` |
| `device clipboard get --length`, after the copy | 0 | `18`, and nothing else |
| `--json device clipboard get --length`, after the copy | 0 | `"ok": true`, `"message": "The clipboard holds 18 character(s)"`, `"data": { "length": 18 }`. The text is not in it |
| `device clipboard get` | 0 | The text that was copied |
| `device clipboard set tapdance-check-123 --length` | 2 | `error [USAGE] --length goes with clipboard get, not with set` |
| The same with `--json` | 2 | `"code": "USAGE"`, the same message, `"retryable": false` |

## Also seen, and not changed here

Three things on the Android emulator that the changes under test do not touch.

- **A plain field named by its own text.** The Email field showed `ab cd`.
  `ui type "ab cd" --text "ab cd"` answered `error [DEVICE_ERROR] The field reads "", not the 5
  characters typed, even at 150 ms between keystrokes` (exit 7), with the new client and with the
  old one, while `ui inspect` listed the field as `[text-field] "ab cd"`. On this tree a plain
  field's text is its label and it has no value, as with the password field above; the change
  covers the password field only.
- **A field named by its hint.** With the new client, `ui type $'ab\ncd' --text Email` (a line
  break typed into a field of one line) answered `Filled 5 chars`, and the field then showed
  `ab cd`. After the fill no field is called `Email` any more, so the fill was not read back. The
  old client was not given this command.
- **`device clipboard set` on this image.** It answered `error [NOT_SUPPORTED] write the clipboard
  failed: clipboard is not supported on this device` (exit 8), with a fix line that says the image
  has no clipboard command, "so adb cannot read or write the clipboard on it". `device clipboard
  get` on the same emulator read the clipboard: `0` before the copy, and the copied text after it.

The first and the third were changed afterwards: the
[record of 2026-12-29](2026-12-29-plain-field-readback.md) shows the fill of a field named by its
own text, and the fix line of the refused `device clipboard set`.

## Not seen

- A secure field on iOS: the iOS build at hand has a plain text field for the password
  (`ui type hunter22 --text Password` answered `Filled 8 chars`, and the tree showed the text).
- A fill that lands nowhere and fails by its read-back, on a password field or on any other: so
  neither the error without the typed text nor an empty password field that is still read back.
- A failed write into the Files app, and a failed pull from an app's container.
- The error an SDK caller gets (its `path` and `dest`): only the command line's answers were read.
- The worker guard's answer for a photo the simulator refuses. It is unit-tested with a stand-in
  for the simulator tool and was never run.
- The MCP tools (`type_text`, `press_key`, `push_file`, `pull_file`, `clipboard` with
  `length_only`) and the scenario step `press_key`.
- A Tapdance Cloud device, a gateway, a worker guard.
- A session that followed the iOS line of the type `interrupted`, or a brief with the key list's
  "Android only".
