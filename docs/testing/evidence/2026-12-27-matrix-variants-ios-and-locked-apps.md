# Evidence: `landscape` on an iOS simulator, over MCP, with apps locked to one orientation, and two device commands — 2026-12-27

What [the Android record](2026-12-27-matrix-variants-android.md) left open, run on one Mac's local
worker after `landscape` was moved behind the app start:

- `tapdance matrix --variants light-default,landscape` on an iOS simulator;
- the MCP tool `run_screen_matrix` with `variants` on a device;
- an app locked to portrait on iOS;
- on Android with agent-device 0.22.15, a turn asked while the Home Screen is in front;
- on Android, an app locked to landscape under a variant that is not `landscape`;
- on Android, two device commands the earlier runs found wanting: reading the animations, and a
  long output of `tapdance device shell`.

The locked app stopped the matrix on `main`, the animations could not be read, and a long output
was cut without a word. All three are changed on the branch `fix/variants-open-points`, and their
runs are of that branch.

**What these runs are not.** One simulator model and one emulator model on one Mac, each case run
once. The MCP tool ran on the iOS simulator only, and the two device commands from the command
line only. `reduced-motion` is not part of this record.
Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from `main` at `9f6b0a2` for the iOS runs and the MCP call; for the Android runs, from the branch `fix/variants-open-points`, which differs from that commit in the matrix and, for the two device commands, in those. Simlock 0.12.0 and the patched agent-device 0.22.15 |
| Machine | A Mac with Apple silicon, its local worker on Simlock 0.12.0 |
| iOS device | iOS simulator: iPhone 16, iOS 26.5, screen 393×852 points |
| iOS app | `examples/ios-demo` with `signin.scenario.yaml` as it is in the repository; for the locked case the built app's `Info.plist` got `UISupportedInterfaceOrientations` with portrait only |
| Android device | Emulator: Pixel 8, Android 14 (API 34), screen 1080×2400 |
| Android app | `examples/android-demo` with `android:screenOrientation="landscape"` added to its activity, and `signin.scenario.yaml` as it is |

## iOS

| Run | Variants | The `landscape` screen | Status | Took |
| --- | --- | --- | --- | --- |
| `tapdance matrix … --variants light-default,landscape --keep-lease` | 2 passed | 852×393 | PASS | 91.3 s, with the lease |
| MCP `run_screen_matrix` with `variants: ["light-default", "landscape"]`, on the kept device | 2 passed | 852×393 | `status: "pass"`, `isError` false | 50.8 s |
| The same command line with the app locked to portrait | 2 passed | 393×852, with the note | PASS | 58.7 s |

- **The app turns with the new order.** In the saved tree of the `landscape` run the viewport is
  852×393 and the texts lie along the wide side: the e-mail field is 686 points wide where it is
  345 in portrait. Typing, the tap on "Sign in" and the checkpoint passed in landscape.
- **The MCP tool gives the same result.** It was called over stdio from the built `tapdance mcp`
  with a path inside the project and `keep_lease`. Its answer has both variants with `status` and
  `verdictStatus` `pass`, `leased: false` (it used the session's device), and
  `restored.orientation` `portrait`, `read`. Its tool list names the six variants.
- **An app locked to portrait gets the note and no error.** Its line:
  `✓ landscape PASS … The last screen is portrait: the app did not turn.` The simulator took the
  turn without refusing it, so the run was no slower.
- **The device was left in portrait.** After each run `tapdance device setting orientation`
  answered `The screen is portrait (393×852)`. The put-back line of the first run was
  `text size large (read), appearance light (assumed), orientation portrait (assumed)`; of the
  later ones, `orientation portrait (read)`.
- **The picture of a landscape screen lies on its side.** A screenshot of the simulator is always
  393×852 pixels, in the device's upright frame, so in `matrix.png` and in the run's own
  checkpoint picture the landscape screen is turned a quarter. The tree and the note use the
  viewport and are right.

## Android

- **A turn with the Home Screen in front is no error on agent-device 0.22.15.** On a device just
  leased, with `com.google.android.apps.nexuslauncher` in front,
  `tapdance device setting orientation landscape` answered after 20 s, one try, with exit code 0:
  "Set the rotation to landscape-left; the Home Screen (…) does not rotate, …". Right after it
  `settings get system user_rotation` was `0`: the turn was not kept. The answer said then that the
  screen "stays portrait until an app that can rotate is in front"; it now says that Android may
  drop the turn and to set the orientation again once the app has started.
- **An app locked to landscape no longer stops the matrix.** `--variants landscape,light-default`:

  ```
  ✓ landscape PASS …
  ✓ light-default PASS … The last screen is landscape: the app did not turn.
  PASS Android demo sign-in · 0 failed, 0 unsure, 2 passed · 67.5 s
  settings put back: text size large (read), appearance light (read), orientation portrait (read, not put back: the device refused)
  ```

  Both last screens are 2400×1080. The refused turn to portrait before the second run is the one
  that stopped the matrix on `main` (`DEVICE_ERROR … stays landscape`).
- **With that app in front the device is not put back.** The line says so, and
  `tapdance device setting orientation` after the matrix answered `The screen is landscape
  (2400×1080)`. With the app removed, `tapdance device setting orientation portrait` took.

## Two device commands, on Android

On the same emulator model, a device just leased:

- **`tapdance device setting animations` reads.** As leased:
  `Animations are on (the device gave no animator duration scale, so it uses its default)`, where
  the emulator's shell answers `null`. After `animations off`:
  `Animations are off (animator duration scale 0)`, and `--json` has `data.animations` `"off"` and
  `data.scale` `"0"`. After `animations on`: `Animations are on (animator duration scale 1)`. On
  `main` each of these reads was refused (`settings animations requires a state: on|off`).
- **A long output says that it was cut.** `tapdance device shell -- logcat -d` printed about
  32,000 bytes, exit code 0, and on stderr: "warning: The output was cut: stdout keeps its last 32,000
  characters and stderr its last 8,000. …". `--json` has `truncated: true` and the same `note`.
- **All of it through a file, as the warning says.**
  `tapdance device shell -- "logcat -d > /sdcard/Download/td-log.txt"`, then
  `tapdance device pull /sdcard/Download/td-log.txt -o <file>`: 4,200,066 bytes.

Not seen: these two through a worker guard (its rule for the read is unit-tested), through the MCP
tools, and a cut of stderr.

## Not seen

- `reduced-motion`, a matrix of more than two variants, and the default four variants in these runs.
- The MCP tool on an Android emulator, and through a worker guard or a remote host.
- An iOS app locked to landscape, and `landscape-right`.
- An iPad, and other iPhone models.
- A scenario with no `launch_app` step on a device with agent-device 0.22.15: its turn is asked
  before the first step, and by the Android answer above it may not be kept.
