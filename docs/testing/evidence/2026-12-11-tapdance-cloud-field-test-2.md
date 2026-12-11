# Evidence: Tapdance Cloud, second field test from a build server — 2026-12-11

A coding agent on a Linux build VPS used the published `tapdance-cli@0.6.0` against the deployed
Tapdance Cloud service for a second session on the same day. The purpose was to check, on a real
machine, what 0.6.0 changed after the [first run](2026-12-11-tapdance-cloud-field-test.md): the first
lease in one call, `device release --stop-machine`, the `doctor` lease check, the `clear_app_data`
scenario step, `device pull` from a subfolder, the `report` clean-up, view-only share links and the
patch for long Android recordings. Most of it worked. Nine things did not, or were unclear; they are
listed under "Found in this run".

**What this run is not.** One account, one machine, one app, one Android device type, 43 minutes. iOS
was not part of it. The MCP server was driven by a small stdio client written for the run, not by an
agent's built-in MCP support. The share link was opened in a script-driven browser on the VPS and in
one person's own browser; the audit log on the machine was not read. Everything under "Found in this
run" was found in 0.6.0 and is still in 0.6.0: this record does not claim that any of it is fixed.

## Environment

| | |
| --- | --- |
| Client | `tapdance-cli@0.6.0` from npm (Simlock 0.6.0 and agent-device 0.21.36 inside it), Node.js 22, Linux x64 |
| Service | The deployed Tapdance Cloud service, `provider: "cloud"`, key saved with `tapdance login` |
| Machine | The account's Tapdance Cloud machine, created by the first lease of this run, after the service pinned its machine setup to `v0.6.0`. Reached over public HTTPS |
| Device | Android emulator: Pixel 8, Android API 34 |
| App | An Android debug build of a third-party app |
| Who ran it | An agent on a build VPS, through the CLI; the MCP server over stdio through a hand-written client (42 tools listed) |
| Window | 19:37–20:20 UTC; three leases |

## Timing

| Step | Time |
| --- | --- |
| First lease on a new machine (the machine is created) | 6 min 19 s, one call |
| Lease on the running machine, after a plain `device release` | 33 s |
| `device release --stop-machine` until `doctor` said "Stopped" | 57 s |
| Lease after `--stop-machine` (the machine is started) | 1 min 38 s, one call |
| `record stop` on a recording of about 9 minutes | 22 s |
| A 16-step scenario | 29.8 s and 27.9 s |

## What was checked

| Check | Result | Evidence |
| --- | --- | --- |
| First lease in one call | Worked | One `device lease` call, 6 min 19 s. Its progress lines went from "the Android machine is creating (queued, 0%)" to "(installing, 63%)", then 180 s of "Starting a device for this lease", then "Granted Pixel 8 (android 34)". The call ended with "this call waited 166 s for the Android machine". The first run needed two calls and 7 min 04 s |
| `device release --stop-machine` | Worked | "The Tapdance Cloud machine is stopping. The next lease starts it again in about a minute." `doctor`, asked about every 10 s, said "Stopping. The next Android lease starts it again." and, 57 s after the command, "Stopped. The next Android lease starts it." Used a second time to end the run; `doctor` then showed the machine stopped and no lease held |
| Lease after `--stop-machine` | Worked | One call, 1 min 38 s: "the Android machine is starting (booting, 5%)" up to "(booting, 95%)", "a warm spare is ready", "this call waited 78 s for the Android machine" |
| `doctor` right after a release | Worked | "Device lease — none held by this session", "All checks passed". In the first run `doctor` once showed a lease that had already ended |
| `doctor` while leased | Worked | "Device lease — holding Pixel 8 (android) lease" followed by the lease's id |
| Scenario with `clear_app_data` | PASS twice | A 16-step file whose first two steps are `clear_app_data` and `launch_app`: "16 passed, 0 failed, 0 skipped" in 29.8 s and again in 27.9 s. Both runs began at the app's first-launch screen. `run --help` showed an example file and the step types |
| `device pull` from one subfolder | Worked | A file under `files/datastore/` and `files/fieldtest/note.txt` were pulled. `files/a/b/deep.txt`, `files/fieldtest/my note.txt` and `../x` were refused with `USAGE`: "is not under files/, cache/, databases/, shared_prefs/ or no_backup/, at most one folder deep, with a name of letters, digits and _ . + - only" |
| `report` privacy | Worked | One report written while the device was leased, then checked: no email address, no user or host name of the VPS, `<account>` in place of the account and `<machine>` in place of the machine's address, and no other account row. The footer says "IP addresses and the names of other computers are not removed". Still in the report: the session id, the lease id and the VPS's kernel version |
| Share link: making one | Worked | `view --share --ttl 20 --viewers 2` printed one `https://<machine>/view/#s=<secret>` link and "View only: whoever opens it can watch this device, not control it. It works in 2 browsers, until <time> or until the lease ends, and it must be opened within 10 minutes." Nothing had to be switched on by hand on the machine |
| Share link: the page | Worked | A banner ("This is a test device. Do not type real passwords unless you own it."), then "Open live view" and "Leave". After "Open live view": "Live, view only: you can watch this device, not control it." and the device's screen as live video (324×720 H.264, 0 to 11.5 fps depending on how much the screen moved). No control for tapping or typing on the page. Opened in two browsers: a script-driven one on the VPS and a person's own on another device |
| Share link: a third browser | Refused | A fresh browser profile got "This link is no longer valid. Ask for a new one." and no video |
| Share link: `view --list` | Worked | "opened 2 of 2", with the time and address of each open |
| Share link: `view --stop` | Worked | "Stopped 1 share link; their viewers are closed." The open page ended within 1 s: "The live view ended: the device was released, or the link expired or was stopped." |
| Share link: a release ends it | Worked | A second link (`--ttl 5`, one browser), then `device release`: the open page ended within 2 s with the same text |
| Share link: ranges | Refused | `--ttl 500` and `--ttl 0`: `error [USAGE] --ttl must be a whole number from 1 to 240`; `--viewers 9`: `error [USAGE] --viewers must be a whole number from 1 to 3`; exit 2 each |
| Long Android recording | Worked, in 4 files | `record start`, the app in use for about 7 minutes and idle for about 2, `record stop`: no error, 22 s. It returned 4 MP4 files of 171 s, 173 s, 175 s and 0.9 s: 520 s and 21.3 MB in all. All four play; frames from the start, the middle and the end show the app moving. In 0.5.0 this stop failed with `DEVICE_ERROR` and the recording was lost |
| A short recording right after | Worked | 14 s, one file. In the first run every recording after the failed stop failed too |
| Refs printed by `ui tap` | Worked without `--settle-ms` | The change list prints refs with their suffix (`@e5~s…`), and such a ref taps in the next `ui tap --ref` (5 of 5). A suffixed ref from an older screen is refused: "Ref @e5 was minted from a superseded snapshot generation" with the fix "The screen changed since that inspect_screen; inspect again and use the new ref." With `--settle-ms`: finding 1 below |
| MCP `inspect_screen` | Worked | The result is single-line JSON; the changes in an MCP `tap` reply carry the same `~s` refs as the CLI's |
| `feedback` | Worked | 4 notes sent, none refused |

## Found in this run

All of these are in `tapdance-cli@0.6.0`. The last column is what reading the code afterwards showed;
"not confirmed" means the run did not keep enough to be sure.

| # | Finding | What the run showed | Cause |
| --- | --- | --- | --- |
| 1 | A pinned ref with `--settle-ms` is refused as superseded | `ui inspect`, then at once `ui tap --ref @e13~s… --settle-ms 1500`: `error [ELEMENT_NOT_FOUND] … Ref @e13 was minted from a superseded snapshot generation`, with the screen unchanged and the element in the error's own "On screen" list. The same for a ref printed by an earlier `ui tap --settle-ms`. Without `--settle-ms` the same refs work | With `--settle-ms` the tap reads the screen once before it taps, and that read moves the generation the ref was pinned to; the refs in such a tap's change list are older than the reads that follow the tap |
| 2 | A bare old ref taps whatever has that number now | `ui tap --ref @e3`, a ref from two screens earlier, typed without its suffix: "Tapped @e3 (540, 1989)", no warning | A bare ref carries no generation, so nothing can tell that it is old |
| 3 | No warning for a tap on a disabled element | `ui tap --text "<label>" --settle-ms 1500` on a button that `ui inspect` shows as disabled: "Tapped label=…", "same screen", exit 0, and no "is disabled; the tap had no effect" | Not confirmed: the run kept no full element list of that screen |
| 4 | A long recording comes back as 4 files, listed as 4 recordings | `record stop` printed 4 paths (`….mp4`, `….part-002.mp4`, `….part-003.mp4`, `….part-004.mp4`) and `artifacts` lists 4 recordings. The parts add up to 520 s for about 553 s on the clock; where the rest went was not established | agent-device 0.21.36 starts a new file every 170 s and does not join them, and Tapdance records each file on its own |
| 5 | `push_file` into a sandbox folder that does not exist fails with a raw shell message | MCP `push_file` to `files/fieldtest/note.txt` in the app's sandbox: "push file failed: sh: can't create files/fieldtest/note.txt: No such file or directory" (code `USAGE`) | A push does not create the folder |
| 6 | A missing file on pull gives a raw `base64:` message | `device pull --path files/datastore/<missing file>`: `error [USAGE] pull file failed: base64: files/datastore/…: No such file or directory` | The device's own error text is passed on as it is |
| 7 | A browser past a link's limit gets the same text as an expired link | The third browser on a 2-browser link: "This link is no longer valid. Ask for a new one." | The page has one text for both cases |
| 8 | `view --list` is empty after `--stop` | Right after `view --stop`: "This session has no share links." The record of who opened the link, and when, is gone | A link that has ended is dropped from the list together with its opens |
| 9 | The `--ttl` range is not in `--help` | `view --help` says only "default 30"; the range 1 to 240 appears only in the error | Help text |

Seen once and not followed up: an MCP `tap` by text took 14 s and reported that it had swiped up twice
to find a button the CLI tapped directly.

## Not covered

- iOS.
- Physical devices.
- A share link on a self-hosted host: only the Tapdance Cloud machine's HTTPS front was used. A link
  that runs out by time, a host where share links are switched off and the audit log on the machine
  were not looked at either.
- Anything about billing.
- The `doctor` warning for a lease that has ended on the machine: `doctor` was run with no lease and
  with a live one only.
- `tapdance run` waiting for a machine that is being created or started: the scenario ran on a
  machine that was already up.
- An agent's built-in MCP support: the MCP server was driven by a hand-written stdio client.
