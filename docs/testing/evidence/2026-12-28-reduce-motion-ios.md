# Evidence: Reduce Motion on an iOS simulator, as the `animations` setting and the `reduced-motion` variant — 2026-12-28

`tapdance device setting animations` read, switched off, read, switched on and read again on iOS
simulators, and `tapdance matrix --variants light-default,reduced-motion` run there. On an iOS
simulator `animations off` is the simulator's Reduce Motion switched on. There were two sets of
runs: one with the code before its review fixes, one with the code after them.

**What these runs are not.** Two simulator models on one Mac, from the command line only (not
through the MCP tools `set_device_setting` and `run_screen_matrix`). The worker had no worker guard
in front of it: the two guard rules are unit-tested only. No simulator that ran was without a
Reduce Motion default, so the branch of the read for a default that was never set, and the sentence
of `defaults` it matches, were not seen: they are by the code. After the second set of runs one
thing changed in that branch: a second sentence that counted as "never set" was taken out; no run
reached either sentence. No tester type's brief on the variant `reduced-motion` was followed on
iOS. Nothing here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/variants-network-motion`: the first set of runs before its review fixes, the second set after them |
| Machine | A Mac with Apple silicon, its local worker |
| iOS devices | iOS simulators: iPhone 16 and iPhone 16 Pro, iOS 26.5 |
| App | The iOS demo app of this repository (`examples/ios-demo`), for the matrix |

## What ran

Each simulator leased first and released at the end:

```
tapdance device setting animations
tapdance --json device setting animations
tapdance device setting animations off
tapdance device setting animations
tapdance device setting animations on
tapdance device setting animations
tapdance matrix <the iOS demo's sign-in scenario> --variants light-default,reduced-motion
tapdance device setting animations
```

The first set of runs had no `--json` read and ran the matrix with `--keep-lease`.

## What they showed, with the code after its review fixes

The setting, on an iPhone 16 Pro leased clean, on which this setting had never been used. Every
command exited 0.

| Command | Answer |
| --- | --- |
| `device setting animations` | `Animations are on (the simulator's Reduce Motion is off)` |
| `--json device setting animations` | `{"ok":true,"message":"Animations are on (the simulator's Reduce Motion is off)","data":{"animations":"on"}}` |
| `device setting animations off` | `animations → off (the simulator's Reduce Motion is on)` |
| `device setting animations` | `Animations are off (the simulator's Reduce Motion is on)` |
| `device setting animations on` | `animations → on (the simulator's Reduce Motion is off)` |
| `device setting animations` | `Animations are on (the simulator's Reduce Motion is off)` |

The words `(the simulator's Reduce Motion is off)` are printed only for a stored value of 0. So the
first read on a clean simulator was a stored value, not a default that was never set.

The matrix, on an iPhone 16:

| Command | Answer |
| --- | --- |
| `device setting animations` | on |
| `matrix … --variants light-default,reduced-motion` | `light-default` PASS, `reduced-motion` PASS; 0 failed, 0 unsure, 2 passed; 67.0 s; exit code 0. `settings put back: text size large (read), appearance light (assumed), animations on (read)` |
| `device setting animations` after the matrix | on |

One earlier try of the same matrix did not pass. It ran while a second simulator was held at the
same time, on a machine under very heavy load: `light-default` failed at its launch step with
`DEVICE_UNAVAILABLE: launch ... failed: Another request on this session was still running after
this request waited 59752ms for it`, and its other steps did not run; `reduced-motion` passed in the
same matrix, and the animations were put back to on (read). That was a busy host, not this setting.

## What they showed, with the code before its review fixes

On an iPhone 16:

| Command | Answer |
| --- | --- |
| `device setting animations` | `Animations are on (the simulator's Reduce Motion is off)` |
| `device setting animations off` | `animations → off (the simulator's Reduce Motion is on)` |
| `device setting animations` | `Animations are off (the simulator's Reduce Motion is on)` |
| `device setting animations on`, then the read | on |
| `matrix … --variants light-default,reduced-motion --keep-lease` | Both variants PASS, 62 s. `settings put back: text size large (read), appearance light (assumed), animations on (read)` |
| `device setting animations` after the matrix | on |

## Not seen

- A simulator with no Reduce Motion default: the read's branch for it, and the sentence of
  `defaults` that the read matches.
- That an app draws with less motion when the setting is on: the demo app has no animation to look
  at.
- Whether an app that is running takes the change without a restart.
- A tester type's brief followed on the variant `reduced-motion` on iOS.
- Anything through a worker guard, and anything through the MCP tools.

## Tried and left out: the Android emulator's network speed

The same branch also had a device setting `network-speed` (the Android emulator's network speed and
network delay by name, set through the emulator's console) and a matrix variant `slow-network` that
ran a scenario with it at `edge`. Neither is in this change, and the worker guard refuses every
command of the emulator's console as before. The reason is the measurement at the end of this
section: the console took the commands and reported the limits, and no slower traffic was seen.

On an Android emulator (Pixel 8, API 34), the same Mac and day, from the command line, with no
worker guard in front of the worker:

| Command | Answer |
| --- | --- |
| `device setting network-speed` | `The network is at full speed, with no delay`; with `--json`, `networkSpeed: "full"` and four numbers, all 0 |
| `device setting network-speed edge`, then the read | `network-speed → edge (the emulator's network speed edge, delay edge)`; `The network is limited: download 473600 bits/s, upload 473600 bits/s, delay 80 to 400 ms` |
| `device setting network-speed gprs`, then the read | `download 57600 bits/s, upload 28800 bits/s, delay 35 to 200 ms` |
| `device setting network-speed lte` | `error [USAGE] network-speed takes full, gprs, edge or umts`, exit code 2 |
| `device setting network-speed full`, then the read | `at full speed, with no delay` |
| `matrix <the Android demo's sign-in scenario> --variants light-default,slow-network --keep-lease` | Both variants PASS, 27 s; `network speed full (read)` among the settings put back; `restored.networkSpeed` in `matrix.json` was `{value: "full", source: "read", done: true}`; the read after it said full |
| `device setting network-speed edge` on the iOS simulator above | `error [NOT_SUPPORTED] network-speed needs an Android emulator: the iOS simulator uses the Mac's network`, exit code 8 |

The numbers are what the emulator's own status reports. `umts` was not set.

**The measurement.** The emulator fetched a 1 MB file from a throwaway server on the host's
loopback (reached from inside the emulator through the emulator's fixed alias for the host's
loopback) with the device shell's own netcat, timed from outside:

| | At `full` | After `network-speed edge` |
| --- | --- | --- |
| Wi-Fi on | 0.5 s | 0.4 s |
| Wi-Fi off (`svc wifi disable`; the fetch still worked) | 0.4 s, 0.4 s, and 0.4 s again after going back to `full` | 0.4 s, 0.4 s |

At 473600 bits/s the file would take about 18 s. The emulator's shell reached no server outside the
host at any speed, also at `full`: a ping and a fetch of a public file both got nothing in 90 to
120 s, so traffic to the outside could not be measured. A variant named `slow-network` that is not
seen to slow anything is not shipped, and the emulator's console is not opened in the worker guard
for it.
