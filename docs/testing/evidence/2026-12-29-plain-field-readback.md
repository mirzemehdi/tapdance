# Evidence: the read-back of a plain Android field, and the refused clipboard write — 2026-12-29

The claim under test: two things the
[record of four answers of device calls](2026-12-28-device-answers.md) lists as seen and not
changed hold on a device after their change. A fill into a plain Android field that shows the text
typed, with the field named by that text, no longer fails with `The field reads ""`; a fill whose
text is not what the field then shows still fails, and the error names what the field holds. And
the fix line of a refused `tapdance device clipboard set`, on an image with no shell command for
the clipboard, speaks of writing only. The same steps were run with the released client where its
answer differs.

**What this is not.** Single commands run from a shell on one Mac and one Android emulator, with
the demo app without its planted bugs. Only the command line: no MCP tool, no SDK call and no
scenario step was run, and nothing ran through a worker guard, a gateway or Tapdance Cloud. Nothing
ran on iOS. One field of one screen, with short texts.

## Environment

| | |
| --- | --- |
| Client with the changes ("new") | A CLI built from the branch `fix/plain-field-readback`, before this record was added to it. The branch has no version bump: `tapdance --version` printed `0.16.0` |
| Released client ("old") | `tapdance-cli` 0.16.0 from npm. `tapdance --version` printed `0.16.0` |
| Machine | One Mac. The device was leased from the Mac's own worker |
| Device | Emulator: Pixel 8, Android 34 (a `google_apis` image) |
| App | The Android demo app `dev.tapdance.demo`, a build without the planted bugs, installed and launched with `tapdance app install`. Its first screen has an Email field, a Password field and a Sign in button |
| How | Each command run from a shell, one after the other. In the tables `tapdance` is left out of the commands |
| Window | 2026-12-29 |

## A plain field named by the text it shows

First, with the new client, `ui type "ab cd" --text Email` answered `Filled 5 chars`, and
`ui inspect --all` then listed the field as `[text-field] "ab cd" [focused]`. Then:

| Step | Client | Command | Exit | Answer |
| --- | --- | --- | --- | --- |
| a | new | `ui type "ab cd" --text "ab cd"` | 0 | `Filled 5 chars`. The field still shows `ab cd` |
| b | old | `ui type "ab cd" --text "ab cd"`, the screen as step a left it | 7 | `error [DEVICE_ERROR] The field reads "", not the 5 characters typed, even at 150 ms between keystrokes`, with the fix line that starts `Tap the field, clear it and type in shorter parts, or try a larger --delay-ms.` The field still shows `ab cd` |
| c | new | `--json ui inspect --all` | 0 | The element of the filled field has no `value` (below) |
| d | new | `ui type $'ab\ncd' --text "ab cd"` (a line break typed into a field of one line) | 7 | `error [DEVICE_ERROR] The field reads "ab cd", not the 5 characters typed, even at 150 ms between keystrokes`, with the same fix line. The field shows `ab cd` |
| d | new | The same with `--json` | 7 | `"code": "DEVICE_ERROR"`, the same message, `"retryable": false`, the fix line as `"hint"`, and `"details": { "typed": "ab\ncd", "fieldNow": "ab cd" }` |

The element of step c, with the session's part of its ref left out:

```json
{
  "ref": "@e14",
  "role": "text-field",
  "label": "ab cd",
  "placeholder": "Email",
  "editable": true,
  "secure": false,
  "states": ["focused"],
  "rect": { "x": 64, "y": 1110, "width": 952, "height": 118 },
  "depth": 4
}
```

The old client fails the fill of step b although the field holds what was typed; the new client
answers that it was filled. In step d the field holds other text than was typed: the fill fails as
before, and the message now names that text where it said `""`.

## An empty field by its hint, and the password field

With the new client, after `app clear dev.tapdance.demo` (`Cleared the data of dev.tapdance.demo`)
and `app launch dev.tapdance.demo`, when `ui inspect --all` listed the empty field as
`[text-field] "Email"`:

| Command | Exit | Answer |
| --- | --- | --- |
| `ui type "x@y.zz" --text Email` | 0 | `Filled 6 chars`. The field then shows `x@y.zz` |
| `ui type hunter22 --text Password` | 0 | `Filled 8 chars`. `ui inspect --all` lists `[text-field] "••••••••" [focused]` |
| `ui type hunter33 --text "••••••••"` | 0 | `Filled 8 chars`. The field still shows `••••••••` |

These three answer as they did before the change.

## The refused clipboard write

| Client | Command | Exit | Answer |
| --- | --- | --- | --- |
| new | `device clipboard set hello-check` | 8 | `error [NOT_SUPPORTED] write the clipboard failed: clipboard is not supported on this device`, with the fix line `This Android build ships no shell implementation for the clipboard service, so adb cannot write the clipboard on it. Verify a copy flow by pasting into a focused field and reading that field back.` |
| new | The same with `--json` | 8 | `"code": "NOT_SUPPORTED"`, the same message, `"retryable": false`, the same fix line as `"hint"`, and `"details": { "action": "write the clipboard", "backendCode": "UNSUPPORTED_OPERATION", "reason": "owner-capability-missing" }` |
| old | `device clipboard set hello-check` | 8 | The same error line, with the fix line `This Android build ships no shell implementation for the clipboard service, so adb cannot read or write the clipboard on it. Verify a copy flow by pasting into a focused field and reading that field back.` |
| old | The same with `--json` | 8 | As the new client's, with `cannot read or write` in the `"hint"` |
| new | `device clipboard get --length` | 0 | `0`, and nothing else |
| new | `--json device clipboard get --length` | 0 | `"ok": true`, `"message": "The clipboard is empty"`, `"data": { "length": 0 }` |

The two clients differ in the fix line alone. The write was refused, so the clipboard stayed
empty, and the read on the same image answered with no error.

## Not seen

- iOS. The change to the read-back is for Android snapshots only (unit-tested: a field on iOS
  whose value repeats its label reads as before).
- The other way the screen is read on Android, the plain `uiautomator` dump Tapdance falls back to
  when agent-device's snapshot fails: the read-back there is as it was.
- A long text that the field shows clipped, and other kinds of field (a search field, a field of
  several lines, a field in a web view).
- A fill that silently does nothing while the field already shows the text typed: the read-back
  cannot tell that from a fill that landed.
- A field found again by its id (`--id`) after a fill: unit-tested only.
- A fill that lands nowhere on an empty field, so the error with `""` for it.
- A clipboard that holds text on this image (the earlier record has it), and a read that fails.
- The MCP tools, the SDK, a scenario step, a worker guard, a gateway, Tapdance Cloud.
