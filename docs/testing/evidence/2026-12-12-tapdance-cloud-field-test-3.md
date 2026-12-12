# Evidence: Tapdance Cloud, third field test — 2026-12-12

The published `tapdance-cli@0.6.1` was used against the deployed Tapdance Cloud service for a third
session. The purpose was to check, on a real machine, what 0.6.1 changed after the
[second run](2026-12-11-tapdance-cloud-field-test-2.md): a ref from `ui inspect` together with
`--settle-ms`, the warning for a tap on a disabled element, a long recording shown as one recording
in parts, the `device push` and `device pull` messages, the share link's answer to a browser past its
limit, and the `--ttl` range in `--help`. All of that worked. Three things did not; they are listed
under "Found in this run".

**What this run is not.** One machine, one Android device type, 29 minutes. iOS was not part of it.
Everything under "Found in this run" was found in 0.6.1 and is still in 0.6.1. The fixes made
afterwards are unit-tested only: none of them has run on a device.

## Environment

| | |
| --- | --- |
| Client | `tapdance-cli@0.6.1` from npm |
| Service | The deployed Tapdance Cloud service, `provider: "cloud"` |
| Machine | The account's Tapdance Cloud machine, created by the first lease of this run, after the service moved to the 0.6.1 host setup |
| Device | Android emulator: Pixel 8 profile, Android API 34 |
| Window | 2026-12-11 23:50 to 2026-12-12 00:19 UTC |

## Timing

| Step | Time |
| --- | --- |
| First lease on a new machine (the machine is created) | 6 min 38 s, one call |
| `device release --stop-machine` until the machine was stopped | 55 s |

## What was checked

| Check | Result | Evidence |
| --- | --- | --- |
| First lease in one call | Worked | One `device lease` call, 6 min 38 s |
| A ref from `ui inspect` with `--settle-ms` | Worked | `ui inspect`, then `ui tap` with a ref it printed (`@eN~s…`) and `--settle-ms`: the tap ran. In 0.6.0 it was refused as superseded |
| Warning for a tap on a disabled element | Worked | A settled tap by text that changed nothing gave `"<label>" is inside a disabled element; the tap had no effect`. On that screen the label is on a text element, and the disabled flag is on that element's parent, a button with no label of its own |
| Long Android recording | Worked, one recording in 4 parts | `record stop` on a recording of 585 s said "1 recording in 4 parts, 585 s of video". `artifacts` lists it as one entry with its parts under it. The size next to it: finding 3 below |
| Joining the parts | Worked | The ffmpeg command in the [CLI reference](../../cli-reference.md) joined the four parts into one file of 585.4 s |
| `device push` into a sandbox folder that does not exist | Refused plainly | `USAGE`, with the message that names the folder and says that push does not create folders |
| `device pull` of a file that is not there | Refused plainly | `USAGE`, with the message that the path does not exist in the app's sandbox |
| Share link: a browser past the link's viewer count | Refused, with its own text | The page says the link has "already been opened in the number of browsers it allows" |
| Share link: a wrong secret, and a stopped link | Refused | Both pages say the link is "no longer valid" |
| `--ttl` range in help | Worked | `view --help` gives the range |
| Scenario with `clear_app_data` | PASS | A scenario file that starts with a `clear_app_data` step passed |
| `device release --stop-machine` | Worked | The machine was stopped 55 s after the command |

## Found in this run

All of these are in `tapdance-cli@0.6.1`. The last column is what reading the code afterwards showed.
Each has a fix with a unit test; none of the fixes has run on a device.

| # | Finding | What the run showed | Cause |
| --- | --- | --- | --- |
| 1 | A ref printed by a tap with `--settle-ms` is refused by the next tap | `ui tap … --settle-ms <ms>` prints its list of changes with refs (`@eN~s…`); the next `ui tap --ref` with one of them: `ELEMENT_NOT_FOUND`, "minted from a superseded snapshot generation" | After the settle the tap reads the whole screen, and 0.6.1 pinned the listed refs by comparing ref numbers with that read. The list uses the numbering of the interactive elements, as `ui inspect` does; the whole screen numbers the same element differently, so no ref was ever pinned |
| 2 | A ref without its `~s…` suffix from an older screen fails with an unclear error | After a tap that printed a list of changes, `ui tap --ref @eN` with a ref read on the screen before: `DEVICE_ERROR`, "Ref @eN needs a complete snapshot — the current frame only authorizes its emitted refs", and the fix "Retry with the exact emitted ref @eN~s…". That ref is the element that has the number now, not the one the ref was read for | agent-device accepts a ref without a suffix only right after a full read of the screen. Tapdance did not know this refusal, so it was not reported as a stale ref, and agent-device's own fix was passed on |
| 3 | `artifacts` shows the size of the first part for a recording in parts | The line for the 4-part recording gave the size of its first file, next to "4 parts" | The size was taken from the recording's own entry, which is its first part |

## Not covered

- iOS.
- Physical devices.
- The fixes for the three findings above on a device.
- Anything about billing.
