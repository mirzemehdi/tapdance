# Evidence: the `high-contrast` device setting on an Android emulator and an iOS simulator — 2026-12-27

`tapdance device setting high-contrast` read, switched on, read, switched off and read again, on one
Android emulator and one iOS simulator, with a system app in front to see whether a running app
changes.

**What these runs are not.** One emulator model and one simulator model on one Mac, each run once,
from the command line only (not through the MCP tool `set_device_setting`). The worker had no
worker guard in front of it: the four guard rules are unit-tested only. The apps in front were the
systems' own Settings apps; no other app was looked at. Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/device-settings-contrast-motion-network` at the commit that is `c88ccfb` in the branch now (the run was made before that commit was rebased onto `main`; the change is the same) |
| Machine | A Mac with Apple silicon, its local worker on Simlock 0.12.0 with agent-device 0.22.15 |
| Android device | Android emulator: Pixel 8, API 34 |
| iOS device | iOS simulator: iPhone 16, iOS 26.5 |

## What ran

The same commands on each device, the device leased first and released at the end:

```
tapdance device setting high-contrast
tapdance --json device setting high-contrast
tapdance app launch <the system's Settings app>
tapdance screenshot -o off.png
tapdance device setting high-contrast on
tapdance device setting high-contrast
tapdance screenshot -o on.png
tapdance device setting high-contrast off
tapdance device setting high-contrast
tapdance device setting high-contrast maybe
```

## What they showed

| | Android emulator | iOS simulator |
| --- | --- | --- |
| Read, as leased | `High contrast text is off`, exit 0 | `Increase Contrast is off`, exit 0 |
| `--json` | `data.highContrast` is `"off"` | `data.highContrast` is `"off"` |
| `on` | `high-contrast → on (Android's high contrast text)`, exit 0 | `high-contrast → on (the simulator's Increase Contrast)`, exit 0 |
| Read after `on` | `High contrast text is on` | `Increase Contrast is on` |
| `off`, then read | `High contrast text is off` | `Increase Contrast is off` |
| A value that is neither | `error [USAGE] high-contrast takes on or off`, exit 2 | the same |

**The app in front changed at once, with no relaunch, on both.** In the screenshot taken three
seconds after `on`:

- Android (Settings): the grey second line under each entry ("Mobile, Wi-Fi, hotspot" and the
  others) is black, and the search field's hint is darker.
- iOS (Settings): the grey second line under "Apple Account" and the arrows at the end of each row
  are darker.

Both devices were released by the script; the setting was `off` again before the release.

## Not shown by these runs

- The setting through a worker guard (the reads as inspection, the changes under `allow.settings`).
- The MCP tool `set_device_setting` with `high-contrast`.
- What a freshly created emulator answers before the switch was ever touched: the code reads an
  empty or `null` answer as off; the emulator here answered off as leased.
- An app that draws its own colours and does not follow the system's contrast setting: it shows no
  difference, and the setting cannot tell.
