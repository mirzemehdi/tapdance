# Evidence: three of the lines added to a brief, checked by hand on an Android emulator — 2026-12-28

A check from the command line of what three lines of a tester type's brief say: how a field that
has content is named, what `tapdance app launch` with no relaunch does after Home and after Back,
and what a swipe by direction answers. The lines were added after the session of
[2026-12-27-personas.md](2026-12-27-personas.md), for what that session had to work out.

**What this check is not.** No agent followed a changed brief: the commands were run one by one.
Two of the five lines were not exercised: the screenshot `reads-everything` takes before its device
variant is set, and input the brief does not give. Nothing ran on iOS. One emulator model and one
app. The build is the one before the review fixes of the branch, which changed the wording of the
first mission line of `reads-everything`, one word of the `launch_app` line, and what the report at
the end of a brief lists; those are unit-tested only. Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `fix/brief-gaps` before its review fixes |
| Machine | One Mac, its own worker |
| Device | Android emulator: Pixel 8, API 34, leased from that worker |
| App | `examples/android-demo` (`dev.tapdance.demo`) |
| Client | The command line, one command at a time |

## A field that has content

| Command | Answer |
| --- | --- |
| `tapdance ui type "ada@example.com" --text "Email"`, the field empty | `Filled 15 chars` |
| `tapdance ui inspect` | The field is `[text-field] "ada@example.com"`; "Email" is nowhere on the screen |
| `tapdance ui type "x@example.com" --text "Email"` | `ELEMENT_NOT_FOUND`, exit code 7: `Selector did not match: label="Email" \|\| text="Email" \|\| value="Email". On screen: "ada@example.com", "Password", "Sign in"` |
| `tapdance ui type "z@example.com" --text "ada@example.com"`, the value the field shows | `Filled 13 chars` |

Naming the filled field by its ref was not tried in this check.

## The way back into the app

- After `tapdance ui key home`, `tapdance app launch dev.tapdance.demo` (no relaunch) brought the
  app back, and the email field still showed the typed text.
- After `tapdance ui key back` on the app's first screen the launcher was on screen.
  `tapdance app launch dev.tapdance.demo` (no relaunch) brought the app back with both fields
  empty, the first one with its label "Email" again.
- Both launches answered `Launched dev.tapdance.demo`.

## What a swipe answers

| Command | Answer |
| --- | --- |
| `tapdance ui swipe --direction up` | `Swiped up: Sent a scroll down. Movement was not verified.` |
| `tapdance ui swipe --direction down` | `Swiped down: Sent a scroll up. Movement was not verified.` |
| `tapdance ui swipe --direction left` | `Swiped left: Sent a scroll right. Movement was not verified.` |

The demo app's first screen has nothing to scroll, so no movement was seen: this shows the words of
the answer, not which way content moves.

## The brief

`tapdance tester show reads-everything --app dev.tapdance.demo --platform android` printed the new
line as the first line of the mission, in the wording it had before the review fixes.

The device was released at the end.

## Not seen on a device

An agent following a changed brief; the screenshot before the device variant is set and the
comparison it is for; input the brief does not give, and a report that names it; a filled field
named by its ref; a password field; a swipe on a screen that scrolls; `swipe` to the right; the
MCP tools; iOS; and the wording changed by the review fixes.
