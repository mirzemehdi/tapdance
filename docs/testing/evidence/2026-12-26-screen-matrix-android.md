# Evidence: a screen matrix on an Android emulator — 2026-12-26

The claim under test: `tapdance matrix <file>` runs one scenario four times on one device, in light
and dark, each at the default and the largest text size, writes the four last screens side by side,
and notes a text that may be cut off without noting anything on an app that is fine. The check was
the Android demo app as it is and with `breaks/clipped-label.patch`: the patched welcome text flagged,
and nothing else.

It ran three times, each time with Tapdance built from the branch at that commit, because the first
two runs and two reviews changed the code. The last run is the code that was merged, but for one
line changed after it: a failed read of the session's lease at the end does not skip the release.
That line did not run on a device.

**What these runs are not.** One device model and one Android version, on the emulator inside a
GitHub-hosted runner. The command line only: MCP `run_screen_matrix` was not run on a device. No
variant failed and no device was lost, so a matrix that stops early was not seen, and neither was a
setting that could not be read. The demo app has five texts; the one larger screen is the system's
Settings app, looked at once. Nothing here is iOS: `examples/ios-demo/breaks/fixed-text-size.patch`
was checked to apply and was not built or run. It is not in a release.

## Environment

| | |
| --- | --- |
| Where | A workflow started by hand in the public test repository of the [earlier records](2026-12-23-hosted-runner-android.md). It checks out this repository at the commit, builds it (`pnpm install --frozen-lockfile`, `pnpm build`) and runs `node packages/cli/dist/main.js matrix` |
| Runner | GitHub-hosted `ubuntu-latest` of a public repository (image `ubuntu-26.04`, version 20261214.36.1) |
| Device | The emulator and the worker of `actions/android-emulator@v0.12.0`, installed from npm at 0.12.0: Pixel 8 profile, system image `android-34;google_apis;x86_64` (Android 14). Only the command under test came from the branch |
| App | `examples/android-demo`, built on the runner with `build.sh`; the scenario is `signin.scenario.yaml` as it is in the repository |
| Runs | [52000183884](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52000183884) at commit `06b0cd1` and [52002006638](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/52002006638) at commit `d2bf3a5`, 7 minutes each; before them [51997384229](https://github.com/mirzemehdi/tapdance-proof-demo/actions/runs/51997384229) at commit `4678a2f` |

## The last run, at commit `d2bf3a5`

Three matrices on one lease (`--keep-lease`), one after another.

| Matrix | Variants | Flags | Status | Took |
| --- | --- | --- | --- | --- |
| The demo app as it is | 4 passed | none | PASS | 213.5 s, with the first lease, which boots the emulator |
| The demo app with `breaks/clipped-label.patch` | 4 passed | `"Welcome, ada@example.com"`, seen in `light-largest` and `dark-largest` | PASS | 61.6 s |
| The system's Settings app (a scenario of two steps: launch, wait) | 4 unsure | `"Settings"` (`com.android.settings:id/homepage_title`), seen in `light-largest` and `dark-largest` | UNSURE | 27.5 s |

The flag's line, as the command printed it:

```
· may be clipped: "Welcome, ada@example.com": Its height did not grow at the largest text size: it may be cut off, or it does not follow the text size. Seen in light-largest, dark-largest.
```

- **The patched text was the only flag, and the app as it is had none.** In the saved trees the
  welcome text is 63 pixels high at both text sizes in the patched build, and grows from 63 to 78 in
  the app as it is; the other texts grew in both (the heading from 98 to 102 pixels, the two text
  fields from 118 to 133).
- **`matrix.png` shows it.** In the two pictures with the largest text the welcome is cut off at its
  lower edge.
- **The settings were read and put back.** Each matrix ended with
  `settings put back: text size large (read), appearance light (read)`. The text size came from the
  device's own answer, the appearance from `cmd uimode night`.
- **The device was kept.** The first matrix leased it (`leased: true`, `released: false` with
  `--keep-lease`), the next two used the lease the session held (`leased: false`).
- **Dark is dark, where the app has a dark look.** The demo app has a light theme only, so its dark
  row looks like its light row. The Settings app's dark row is dark and its columns with the largest
  text have visibly larger text.
- **The flag on Settings is true to the rule.** Its title is the same height at both sizes, and in
  the pictures it is the one text that did not get larger. Whether that is a fault of the app is not
  for the note to say: it says the text may be cut off or does not follow the text size.
- **UNSURE on Settings is the scenario's.** It has no checkpoint, so each run's own verdict is
  unsure ("No checkpoint passed in this run"); the matrix took its own picture of the last screen
  all the same.

## The message for a chat

Every one of the twelve scenario runs of the last workflow run wrote `proof-message.txt` in its run
folder, the first time that file came from a run on an emulator. A run of the demo app (119 bytes):

```
PASS
Android demo sign-in
Pixel 8 (Android API 34)
0 failed, 0 unsure, 12 passed
git d2bf3a54c2f2 (feat/screen-matrix)
```

A run of the Settings scenario (194 bytes):

```
UNSURE
Android settings
Pixel 8 (Android API 34)
0 failed, 1 unsure, 4 passed
Not decided: Check accessibility: No checkpoint passed in this run, so no screen was audited; add a checkpoint step
```

The second has no commit line: its scenario file was outside a git checkout. Not seen: a FAIL, a
message with more than three criteria, a text that had to be cut or had a secret taken out, and the
message sent to a chat.

## What the earlier runs changed

- **The first run flagged the status bar's clock**, in both builds: `com.android.systemui:id/clock`
  is a text of the system's own interface and is 63 pixels high at both sizes. Texts of the system's
  interface are left out since; the second and third run have no such flag.
- **The action bar's title kept its height too** (71 pixels) and its text did not get larger. It was
  not flagged only because the screen has a second text with the same label, and a label has to be
  unique to be matched. So "its height did not grow" also covers a text that does not follow the text
  size; the note's sentence says both since.
- After the second run, with no change in what it showed: only the top and bottom edges of the screen
  leave a text out of the height rule, and a lost device is noticed before the next variant sets
  anything. Both are unit-tested with fake providers; the third run did not meet either case.

## Not seen

- A failed variant, a throw in a later variant, a lost device, and the matrix files such a stop
  leaves.
- A text size or an appearance that could not be read; a device in automatic night mode; a custom
  font scale.
- A text flagged because it reaches outside its parent.
- A false flag on a real app's screen with many texts (rows, tabs, a toolbar). The docs name the
  cases to expect.
- MCP `run_screen_matrix`, the SDK called from a program, Tapdance Cloud, a self-hosted host.
- iOS.
