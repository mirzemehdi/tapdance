# CLI reference

Every `tapdance` command, taken from the real `--help` output and the code in
`packages/cli/src`. Run `tapdance <command> --help` for the same text on your machine.

Commands that act on a device (`device`, `app`, `ui`, `screenshot`, `record`, `logs`, `artifacts`,
`view`) always act on **this session's** leased device. None of them takes a device or lease id.

## Global options

These go before the command (`tapdance --json device status`). Commander also accepts most of them
after the command, but put them first for pass-through commands (`asc`, `android`, `tool`, `simlock`).

| Option | Meaning |
| --- | --- |
| `-v, --version` | Print the version. |
| `--json` | Print machine-readable JSON on stdout. See [JSON output](#json-output). |
| `-c, --config <path>` | Use this config file instead of the nearest `tapdance.config.json`. |
| `--session <id>` | Act as this session. See [Session identity](#session-identity). |
| `-q, --quiet` | No progress messages on stderr. |
| `-h, --help` | Help for any command. |

## Command overview

Global flags for every command: `--json`, `-c, --config <path>`, `--session <id>`, `-q, --quiet`
([global options](#global-options)).

| Area | Commands |
| --- | --- |
| Setup | [`init`](#init), [`doctor`](#doctor), [`config`](#config), [`login`, `logout`](#login-logout) |
| Devices | [`devices`](#devices), [`devices install`](#devices), [`workers`](#workers) |
| Lease | [`device lease / status / renew / release`](#device), [`device profile`](#device-profiles) |
| Device state | [`device setting / push / pull / notifications / perf / shell`](#device-state), [`device clipboard / crashes / links`](#device) |
| People | [`device request-human`](#device), [`device done`](#device), [`view`](#view) |
| Apps | [`app install / launch / stop / kill / build / uninstall / clear / list`](#app) |
| UI | [`ui inspect / audit / tap / type / swipe / wait / sequence / alert / key`](#ui) |
| Evidence | [`screenshot`](#screenshot), [`record start / stop`](#record), [`logs`](#logs), [`artifacts`](#artifacts) |
| Scenarios | [`run`](#run), [`matrix`](#matrix), [`finding add`](#finding-add), [`finding replay`](#finding-replay), [`proof comment`](#proof-comment), [`proof summary`](#proof-summary), [`proof media`](#proof-media) |
| Tester types | [`tester list / show`](#tester) |
| Personas | [`persona list / show`](#persona) |
| Hosting (on the host) | [`host up`](#host-up), [`host status / pause / resume / warm / builds / artifacts / token / gh-login / down`](#host) |
| Hosting (on the agent's machine) | [`connect`](#connect), [`connect --list`](#connect), [`disconnect`](#connect) |
| Machines in your own cloud (on the agent's machine) | [`machine create / list / stop / start / destroy`](#machine), [`machine auto / auto on / auto off`](#machine-auto) |
| Self-hosting | [`worker …`](#worker), [`worker guard …`](#worker), [`gateway …`](#gateway), [`simlock`](#simlock) |
| External tools | [`tools`](#tools), [`tool`](#tool-asc-android), [`asc`](#tool-asc-android), [`android`](#tool-asc-android) |
| Agents | [`mcp`](#mcp) (stdio), [`mcp --http`](#mcp) (Streamable HTTP) |
| Reporting | [`report`](#report), [`feedback`](#feedback) |

Exit codes: [exit codes](#exit-codes). Who owns a lease: [session identity](#session-identity).

## Setup

### `init`

```text
tapdance init [--mode <mode>] [--endpoint <url>] [--artifacts <dir>] [--ttl <minutes>] [--global] [--force] [-y]
```

Creates `tapdance.config.json` in the current directory, or `~/.tapdance/config.json` with `--global`.
`--mode cloud` always writes `~/.tapdance/config.json`: a project file may not choose Tapdance Cloud
([why](cloud.md#only-your-own-config-can-choose-it)).

| Option | Default | Meaning |
| --- | --- | --- |
| `--mode <mode>` | asks, else `local` | `local`, `self-hosted` or `cloud`. `cloud` writes `provider: "cloud"` to `~/.tapdance/config.json` and points at `tapdance login` next ([Tapdance Cloud](cloud.md)). When that file exists, set only the provider with `tapdance config set --global provider cloud`, or pass `--force`. |
| `--endpoint <url>` | | Self-hosted: Simlock gateway or worker URL, e.g. `https://gateway.example.com`. Required with `--mode self-hosted` when not prompting. |
| `--artifacts <dir>` | `./tapdance-artifacts` | Where screenshots, recordings and logs go. |
| `--ttl <minutes>` | `30` | Default lease TTL. |
| `--global` | | Write the per-user config instead of the project one. |
| `--force` | | Overwrite an existing file. Without it, an existing file is a `USAGE` error. |
| `-y, --yes` | | Accept defaults and never prompt. |

In an interactive terminal without `--mode`, `init` offers: 1) local device, 2) self-hosted worker,
3) Tapdance Cloud. For self-hosted it also asks for the agent token (hidden input) and
stores it in `~/.tapdance/credentials.json` with mode 600. The interactive prompts have not been
exercised in an automated TTY test yet.

### `doctor`

```text
tapdance doctor [--no-host]
```

Checks configuration and its sources, the session identity, this machine (Node.js version, Android SDK
and its packages, system images, KVM on Linux, Xcode and simulator runtimes; Windows is reported as not
a worker), whether the Simlock worker or gateway answers `/v1/healthz` (two tries of up to 15 s each, of which at most 10 s to connect; a first
connection through `tailscale serve` can be slow; the time is shown, a failure names the limit that fired, and an `http://` endpoint that now
serves HTTPS is named as such), the token's role, whether
agent-device, streaming and input are available, capacity per platform (a platform with room but no device on offer fails: the worker skipped that
driver, so leases would be refused), the Simlock version (warns if
it is not 0.12.0), AXe when `ios.uiBackend` is `axe`, workers online (when an operator token is stored,
or through a gateway, whose status lists its workers for an agent token too), and this session's lease.
Through a gateway, capabilities come from its workers (from the gateway's status, so an agent token is
enough), with one row per worker: connection, capacity per platform, capabilities and OS; a worker that
is still starting shows as unknown, not as a failure.

Host checks run by default in local mode only. `--no-host` skips them. Exit code 10 when any check
fails, 0 otherwise (warnings do not fail). `doctor` and `workers list` load the operator token when one
is stored; no other command, and never the MCP server, loads it.

KVM state of *remote* workers is not reported: Simlock does not expose it.

With `provider: "cloud"`, `doctor` checks the [Tapdance Cloud](cloud.md) login instead of a worker: whether
a key is saved or set (and how to log in when not), the account and the balance from `GET /me` (a warning
with where to top up when the balance is low), and the Android machine's state from
`GET /machines/current` (none yet, being created, starting, ready, stopped, being deleted). It sends GET
requests only and never creates or starts the machine. A refused key or another API error fails the
login check with the same message and hint a lease would give.

With several [connect targets](#connect), `doctor` checks each host and prints one section per target
(endpoint, reachable, the token's role and label, capabilities, capacity per platform, Simlock version),
after a `Connect targets` line that says which host each platform's leases go to. Each host gets the same
quick check as a lease first: one that does not answer within 5 s is reported down at once, without its
own longer checks. The run is OK when at
least one target is usable: a host that is down only warns (its checks are shown as warnings), and fails
only when no target is usable.

### `config`

| Command | Meaning |
| --- | --- |
| `tapdance config` / `config show` | Print the merged configuration, the files it came from, the resolved artifacts directory, and which credential sources exist (token values are redacted). |
| `tapdance config path` | Print the project config, user config and credentials file locations, marking absent ones. |
| `tapdance config set <key> <value> [--global]` | Set a dotted key in the nearest `tapdance.config.json` (or the user config with `--global`). The value is parsed as JSON when it can be (`45`, `false`, `["asc"]`), otherwise taken as a string. The result is validated before it is written. Keys containing `token` or `secret` are refused. |
| `tapdance config set-token [--operator] [--endpoint <url>]` | Store the agent token (or, with `--operator`, an operator token) in `~/.tapdance/credentials.json`, mode 600, bound to the origin of `--endpoint` (default: the endpoint currently configured for self-hosted mode). Tapdance sends the token only to that origin; see [token binding](configuration.md#token-binding). Plain `http://` to a public host is refused. Reads the token from stdin when piped, otherwise prompts with hidden input. Never pass it as an argument. |

```bash
tapdance config set session.defaultTtlMinutes 45
tapdance config set --global tools.allowMutation '["asc"]'
printf '%s' "$AGENT_TOKEN" | tapdance config set-token --endpoint https://gateway.example.com
```

`config set` writes the project file unless you pass `--global`. The security keys `tools.paths`,
`tools.mcpEnabled`, `tools.allowMutation`, `ios.axePath` and `simlock.profilePath` take effect only in
the user file (`--global`) or the environment; in a project file they are ignored with a warning
([why](configuration.md#security-settings-are-user-only)); so is `feedback.enabled`. See
[configuration.md](configuration.md) for every key.

### `login`, `logout`

Tapdance Cloud API key on this computer. Unit-tested against a mock of the service; `login --key-stdin` and
`logout` ran once against the service's code running locally with a real machine
([evidence](testing/evidence/2026-12-10-tapdance-cloud-real-run.md)). The deployed service is open
([what is verified](cloud.md#what-is-verified)).

| Command | Meaning |
| --- | --- |
| `tapdance login [--key-stdin]` | Check a Tapdance Cloud API key with the service (`GET /me`) and save it in `~/.tapdance/credentials.json` under `"cloud"`, mode 600, with the API URL it was checked against. Prints the account and its balance. The key comes from stdin with `--key-stdin`, else from `TAPDANCE_API_KEY` when set, else from a prompt with hidden input. A key from `TAPDANCE_API_KEY` is checked and not saved: commands use it from the environment, `login` says that nothing was saved, and `--json` reports `"saved": false`. With both `--key-stdin` and `TAPDANCE_API_KEY`, the piped key is the one checked and saved. With none of these and no terminal it fails with `USAGE` instead of waiting. A refused key fails with `AUTH_FAILED` (exit 5) and saves nothing. Never pass the key as an argument. |
| `tapdance logout` | First release this session's lease on the Tapdance Cloud machine, if it holds one (and stop its background keepalive); when the machine cannot be reached, the lease is forgotten on this computer and ends on its own at its time limit. Then remove the saved key from `credentials.json`, and the guard token and `cloudMachines` record that Tapdance Cloud leases made on this computer; tokens of other hosts stay. The key still works until you revoke it in your Tapdance Cloud account. `TAPDANCE_API_KEY`, when set, is not affected (a warning says so). |

The API URL is `https://kappmaker.com/api/tapdance/v1` unless `TAPDANCE_CLOUD_URL` is set; plain
`http://` is refused except to a private address. The key is redacted from all output, logs and errors.
With `provider: "cloud"`, `device lease --platform android` (MCP: `lease_device`) uses the saved key to
make the Tapdance Cloud machine ready, then leases from it ([Tapdance Cloud](configuration.md#tapdance-cloud)).

```bash
tapdance login
printf '%s' "$TAPDANCE_API_KEY" | tapdance login --key-stdin
tapdance logout
```

## Devices and workers

### `devices`

```text
tapdance devices [-p, --platform <android|ios>]
tapdance devices list [-p, --platform <android|ios>]
tapdance devices install <platform> <version> [--image-tag <tag>]
```

`devices` (or `devices list`) shows, per platform, capacity (running, limit, warm, leased), the models
and OS versions that can be leased, Android image tags, running devices and the queue depth. With
several [connect targets](#connect) it prints one section per host, a host that is down with its reason;
`--json` keeps the merged lists and adds `hosts` (`target`, `endpoint`, `reachable`, `error?`,
`inventory?`). With `provider: "cloud"`, before the machine is ready for this computer, it lists no
devices and its note says what the first Android lease does (creates or starts the machine); it only
reads the machine's state and starts nothing.

`devices install ios 18.5` or `devices install android 35` installs an iOS runtime or Android system
image **on this machine's worker** by running the bundled `simlock --local component install`. Downloads
are several GB. Android images need their SDK licences accepted first (see
[Android requirements](platforms/android.md#requirements)). Simlock's installer fetches only `google_apis`; with
`--image-tag google_apis_playstore`, `google_atd` or `aosp_atd`, Tapdance runs the SDK's `sdkmanager`
for `system-images;android-<version>;<tag>;<host ABI>` instead (it may ask you to accept a licence).
See [platforms/android.md](platforms/android.md) for which tier to use. When the SDK has no emulator
package, `devices install android` stops before the installer with `PROVIDER_UNAVAILABLE` and the
`sdkmanager --install emulator` line to run first.

### `workers`

```text
tapdance workers [list]
```

Lists the machines that run devices: id or label, connection (`connected`, `disconnected`,
`incompatible`, or `self` for a local worker), Android and iOS running/limit, leases, host, and whether
agent-device and streaming are available. In local mode it shows this machine. Through a gateway it
needs an operator token (`tapdance config set-token --operator`), otherwise it fails with `FORBIDDEN`.
With `provider: "cloud"`, before the machine is ready for this computer, it lists none and says that
the first Android lease starts it (`--json`: `{"workers": []}`); once it is ready, it lists that machine
as the one worker, from its guard's status, without an operator token.

## Lease

### `device`

```text
tapdance device lease -p <android|ios> [-d <model>] [--os <version>] [--image-tag <tag>] [--physical]
                      [--profile <name>] [--target <name>] [--ttl <minutes>] [--wait <seconds>] [--settle <seconds>]
                      [--no-keepalive] [--hold]
tapdance device status
tapdance device renew [--ttl <minutes>]
tapdance device release [--stop-machine]
tapdance device request-human --reason <text> [--wait <seconds> | --no-wait]
tapdance device request-human --cancel
tapdance device clipboard <get [--length] | set <text>>
tapdance device crashes [--app <id>] [--pull <name|latest>] [-o <file>]
tapdance device links [--minutes <n>]
tapdance device done
```

| `device lease` option | Meaning |
| --- | --- |
| `-p, --platform` | Required. `android` or `ios`. |
| `-d, --device <model>` | Model, e.g. `"Pixel 8"` or `"iPhone 16"`. See `tapdance devices`. |
| `--os <version>` | OS version or range; for Android, the API level. |
| `--image-tag <tag>` | Android system image tag, e.g. `google_apis_playstore`. Leave it out for normal testing: on a host that has both a Play image and `google_apis` (a host set up before `host-setup.sh` installed `google_apis`, then set up again), Tapdance asks for `google_apis` and says so; on a host with one kind, Simlock picks it. With a tag (given or chosen) and no `--os`, Tapdance asks for the host's default API level (the one `tapdance devices` shows as default) when that tag is installed there, instead of the newest level that has it. The "a warm spare is ready" line counts only a spare of the requested tag. |
| `--physical` | Lease an enrolled physical device instead. Untested. |
| `--profile <name>` | Boot a [device profile](#device-profiles) from this machine instead of a Simlock device. |
| `--target <name>` | With several [connect targets](#connect): lease from this one (name or endpoint). See [routing](#routing) for what happens without it. `USAGE` when no targets are configured. |
| `--ttl <minutes>` | Lease TTL, 1–240. Default `session.defaultTtlMinutes` (30). |
| `--wait <seconds>` | How long to wait in the queue, 0–3600. Default `session.leaseWaitSeconds` (330). The Simlock provider waits at most 330 s. Through a worker guard whose session limit (`limits.maxSessions`) is reached, the lease asks again every 5 s for the same time and prints "Waiting for a free session on the host"; the guard keeps no queue, so the order among waiting clients is not kept, and when the wait ends the lease fails with the guard's refusal ([several sessions at once](security/device-only-mode.md#several-sessions-at-once); unit-tested, and seen once through a real guard: [evidence](testing/evidence/2026-12-28-guard-two-sessions.md)). On Tapdance Cloud the command also waits for the machine to be created or started: 600 s, or this value when it is larger. |
| `--settle <seconds>` | Android emulators: how long to check the guest's CPU after it has booted with no dialog in front, 0–300. Default `session.settleSeconds` (15). `0` skips the CPU check. |
| `--no-keepalive` | Do not renew in the background. The lease ends after its TTL unless you run `device renew`. |
| `--hold` | Stay in the foreground, renew, and release on Ctrl-C. |

`device links` lists the links apps asked the system to open in the last minutes (default 5, at most
30): `mailto:`, App Store, Settings and web links, whether anything opened them and in which app, and for
`mailto:` the address and subject. It checks a link-out where nothing handles it, such as "Contact us"
on a simulator, which has no Mail app. On iOS the log has the whole URL when the open fails (the app
logs it); for a web page that opened, iOS logs only the scheme and the app that took it, and Safari has
the address: `ui inspect --app com.apple.mobilesafari`. Android
masks most of a link's data in logcat.

`device crashes` (iOS) lists the crash reports (`.ips`) the leased simulator wrote since the lease
began, newest first, with app, exception and time; `--pull <name>` (or `latest`) saves one as an
artifact and prints the exception and the crashed thread's top frames, with their symbols (a debug
build's own frames are named). Only reports that name the lease's simulator are shown, never the
host's own apps' crashes or another lease's; remotely they come through a worker guard (`allow.logs`).

Without `--hold` or `--no-keepalive` (and with `session.keepalive` true), `lease` starts a detached
keepalive process and returns. The keepalive checks every TTL/6 (between 5 and 60 s), renews when a
third of the TTL has passed, and stops when the session releases, the lease is lost, the lease has not
been used for `session.idleReleaseMinutes` (it then releases it), or `session.maxSessionMinutes` passes
(the lease then expires on its own).

A session that already holds a lease gets `LEASE_ALREADY_HELD` (exit 3) from `device lease`.

While it waits, `device lease` prints progress on stderr: what the request waits for, read from the
host's devices of the requested kind (a warm spare is ready; a released device is being removed and a
fresh copy of its kind starts from its snapshot, usually under a minute; a stopped one starts, usually
under a minute; only with no
device of that kind on the host, a first boot that can take a few minutes; through a worker guard,
which shows only your own devices, "usually under a minute, longer on a first boot"), the request's
place in the queue or that a device is being started, and, for an Android emulator, how long it waits
for the device to settle. An emulator handed out while still starting waits up to 90 s for boot to
complete and for no "isn't responding" or crash dialog to be in front (an "isn't responding" dialog is
answered with Wait); then its CPU is checked for up to `--settle` seconds (default
`session.settleSeconds`, 15), ending early on 3 calm readings in a row or a clearly falling load. With
15 s or less, a guest whose first 3 readings are all 80 % or more and not falling is handed out after
about 5 s instead of waiting the check out; a larger `--settle` waits for it. A device still busy is
handed out with a warning (in `--json`, `notices`), printed as soon as the check ends: commands work but
can take 2-10 s each for a few more minutes. Meanwhile the lease reads the screen once and discards
it, so the first `ui inspect` is quick; that runs alongside the CPU check (at most 15 s), and a step
that takes more than about 5 s prints a "Still …" line. When a host that just started still lists its old emulator ("No Android device with
serial …"), the lease asks again every 10 s for up to 2 minutes while the host boots a new one.

`device status` shows the device, platform and OS, provider and worker, endpoint and whether it is TLS,
loopback or a private network, state, lease id and minutes left, a running recording, and a human hold
from the viewer. If the lease has ended it fails with `LEASE_LOST` and clears the session record.

`device renew` extends the lease now (optionally with a new TTL). `device release` releases this
session's device; it is wiped. Releasing when nothing is held is not an error. When the worker cannot
be reached, `release` says so, exits 4 and keeps the lease record: run it again once the worker answers
(otherwise the worker frees the device when the lease expires).

`device release --stop-machine` is for [Tapdance Cloud](cloud.md) only (`USAGE`, exit 2, with any
other provider). After the release it asks the service to stop the account's machine now, instead of
leaving it to stop when idle, and prints "The Tapdance Cloud machine is stopping"; with `--json` the
result has `machine: "stopping"`. It also works when the session holds no device. The machine is not
stopped when the lease could not be released. The machine belongs to the account, so stopping it ends
every session's device on it. The command does not stop it when it can see another lease from this
computer; leases from other computers are not visible to it, so stop only when nothing else uses the
machine. When the stop is refused or fails, the release has still happened: the release result is
printed (with `--json`, `machine: "not-stopped"`), the reason is a warning, and the exit code is 4. The
next lease starts the machine again.

`device request-human` is the CLI form of the MCP tool `request_human`: it shows `--reason` in the
viewer's banner (and on stderr), then waits until the person presses **Hand back** in `tapdance view` or
runs `tapdance device done`. Default wait 600 s (10–1800). It prints the reason once, then a short
counter once a minute. Exit 0 when handed back, 9 (`TIMEOUT`) when nobody did, 13 (`CANCELLED`) when
the request was cancelled; Ctrl-C (or SIGTERM) stops waiting and withdraws the request. `--no-wait`
opens the request and returns at once: `device status` then shows "waiting for a person" or "handed
back at …", so an agent can keep working. `--cancel` withdraws the open request (plans changed); a
waiting `request-human` in another process then exits 13. Use it for a Google sign-in, a password sheet
or a CAPTCHA: the person types secrets on the device, never in chat.

`device clipboard get` prints what is on the device clipboard (what a Copy button or the share sheet
copied); `device clipboard set <text>` puts text there before a paste test. `device clipboard get
--length` prints how many characters the clipboard holds and none of them (`--json`:
`data.length`, and no `text`), to check that something is there without its content entering the
answer; with `set` it is a usage error ([seen on an Android emulator and an iOS
simulator](testing/evidence/2026-12-28-device-answers.md)).

`device done` tells the agent you finished what it asked for with `request_human` (for example
signing in); the viewer's **Hand back** does the same.

### Device profiles

```text
tapdance device profile create <name> [-p <android|ios>] [--image-tag <tag>] [--os <version>] [--device <model>] [--no-edit]
tapdance device profile edit <name>
tapdance device profile list
tapdance device profile delete <name>
```

A profile is an Android emulator you set up once and that leases boot from: for example signed in to a
Google Play license-tester account for Play Billing tests, with settings and Play Store updates done.
`create` makes an AVD from an installed system image (`google_apis_playstore` and the highest
installed API by default; `sdkmanager` installs more) in Tapdance's own AVD home
(`~/.tapdance/profiles/android/avd`, never next to your own AVDs), then opens it with a window: set it
up and close the window to save. `edit` opens it again the same way. `device lease -p android
--profile <name>` boots it **read-only**: everything a lease changes (installs, purchases, data) is
thrown away at release, so every lease starts from the saved state.

**iOS profiles** (`-p ios`) are a template simulator `tapdance-profile-<name>` (Xcode's default device
set, `iPhone 16` and the newest runtime by default). `create` then `edit` boots it in Simulator; set it
up and press Enter in the terminal. Each lease clones the template, boots the clone and deletes it at
release, so nothing a lease does reaches the template.

Profiles run on the machine where Tapdance runs, outside Simlock (Simlock enrols only USB phones and
wipes its own emulators), and are driven by agent-device directly. They have no browser stream: watch
the emulator's window. They are **local only** by design: an agent on another machine (a VPS through a
gateway or the worker guard) cannot lease them; there it uses a fresh device and `request_human` for a
sign-in. Your
credentials never pass through Tapdance: you type them in the emulator. Use a dedicated test account:
anyone who can lease the profile acts as that account.

`TAPDANCE_PROFILE_HEADLESS=1` boots profiles without a window (scripts, CI).

### Device state

```text
tapdance device setting <name> [value] [--app <id>] [--permission <p>] [--lat <n> --lon <n>]
tapdance device push <path> --to <downloads|pictures|documents|app_sandbox|files> [--app <id>] [--name <n>]
tapdance device pull [devicePath] [--app <id> --path <relative>] [--files <name>] [-o <file>]
tapdance device notifications <list|open|close|post|tap> [--app <id>] [--title <t>] [--text <t>] [--payload <json>]
tapdance device perf <frames|memory> [--app <id>]
tapdance device shell [--stdin <file>] [--timeout <seconds>] -- <command…>
```

These act on the leased device through Simlock's lease exec or agent-device, so they work for a device
on a remote worker too; a worker in device-only mode decides with its policy (`allow.settings`,
`allow.files`, `allow.inspection` (reading an emulator's notifications), `allow.notifications` (posting
them, and reading a physical phone's; off by default), `allow.perf`). Every change ends with the lease:
the device is wiped on release.

- `setting`: `wifi`, `bluetooth`, `airplane`, `mobile-data`, `animations` (`on`/`off`; on the iOS
  simulator `wifi`/`airplane` are refused, because it uses the Mac's network and cannot go offline, and
  `animations` is the simulator's Reduce Motion, which is on when the animations are off), `location`
  (`on`/`off`, or `--lat`/`--lon`), `appearance` (`light`/`dark`/`toggle`), `text-size`,
  `high-contrast` (`on`/`off`; Android: high contrast text, the secure setting
  `high_text_contrast_enabled`; iOS simulator: Increase Contrast; without a value it reads it, and
  `--json` has `data.highContrast`), `faceid`/`touchid`
  (iOS), `fingerprint` (Android), `permission <grant|deny|reset> --permission <p> --app <id>`,
  `reset-keychain` (iOS), `orientation` (`portrait`, `landscape` = `landscape-left`, `landscape-right`,
`portrait-upside-down`; without a value it reads portrait or landscape from the screen size),
`status-bar-time <HH:MM|clear>` (iOS), `language <locale>` (iOS: the device-wide language and region,
e.g. `de-DE`, what Settings › General › Language sets; apps take it when they start, so relaunch them;
without a value it reads it; on Android use `app launch --locale`), `browser-first-run off` (Android: Chrome opens links without its
welcome, sign-in, default-browser and notifications screens; through Chrome's command-line file and the
notification permission, so on emulator images, which allow it). Other Android settings
  (density, locale, time zone, …) go through `device shell`. Without a value it
  reads the setting where the platform can. `animations` without a value answers `on` or `off` on
  Android, from the animator duration scale (`0` is off; a device that gave no value is on, and the
  answer says so); `--json` has `data.animations` and `data.scale`. On an iOS simulator it answers
  from the simulator's accessibility default `ReduceMotionEnabled` (`1` is animations `off`);
  `--json` has `data.animations`. By the code, a simulator that has no such default reads `on`,
  and the answer says that Reduce Motion was never set; this was not seen on a device: a simulator
  leased clean answered from a stored value. Read, set `off`, read, set `on` and read on an iOS
  simulator from the command line with the code as it is, after a first set of runs with the code
  before its review fixes ([evidence](testing/evidence/2026-12-28-reduce-motion-ios.md)); not seen: that
  an app draws with less motion, and whether an app that is running takes the change without a
  restart. The iOS simulator's clock is the Mac's and cannot be
  changed per lease (test "next day" rules on Android with root, or with a debug date in the app). iOS
  notification permission is not in `simctl privacy`: to deny it, drive Settings › Apps › <app> ›
  Notifications (the switch row is tapped at its toggle); for a fresh prompt, `app uninstall` and install
  again (`app build` reinstalls from the host's cache in seconds). A combination a platform cannot do fails with
  `NOT_SUPPORTED` and says what to do instead. Common Android settings through `device shell` (standard
  Android shell commands, not each one run with Tapdance yet):

  | Want | Command |
  | --- | --- |
  | Font scale 2.0 | `device shell -- settings put system font_scale 2.0` |
  | Density | `device shell -- wm density 420` (`wm density reset` to undo) |
  | TalkBack on (when the image has the Android Accessibility Suite) | `device shell -- settings put secure enabled_accessibility_services com.google.android.marvin.talkback/com.google.android.marvin.talkback.TalkBackService`, then `-- settings put secure accessibility_enabled 1` |
  | Move the clock (needs root: `google_apis` images, not `google_apis_playstore`) | `device shell -- settings put global auto_time 0`, then `-- su 0 date 1103190026` (MMDDhhmmYY) |

- `push`: Android shared storage (media-scanned) or a debuggable app's sandbox, up to 24 MB; iOS Photos,
  `--to files` (the Files app's On My iPhone, which every app's document picker sees: use it for import
  tests), or an app's Documents (a remote simulator needs a worker guard). On Android `push` does not
  create folders: a subfolder must exist already (launch the app so that it creates it), or the push
  fails with `USAGE` "the folder <folder> does not exist in <app id>'s sandbox".
- `pull`: Android shared storage (`/sdcard/Download/…` and the other media folders) or `--app` with
  `--path`, the file in the folder itself or one subfolder down (`/sdcard/Download/reports/a.json`,
  `files/exports/a.json`), no deeper (with `--app`, a name has only letters, digits and `_`, `.`, `+`,
  `-`: no space or parentheses); iOS `--app` with `--path` inside its container, or
  `--files <name>` from On My iPhone (remote: through a worker guard). Saved as an artifact. On
  Android a file that is not there fails with `USAGE` "<path> does not exist in <app id>'s sandbox"
  (shared storage: "… does not exist on the device").
- `notifications`: `list` (Android), `open`/`close` the shade (Android) or Notification Center (iOS: a
  swipe from the top-left edge; with the app killed the session switches to SpringBoard, which draws
  it, so `ui inspect --all` reads the notifications), `post` a shell notification (Android) or, with
  `--app` and `--payload`, a push payload (the way to test pushes on the iOS simulator). `tap --text
  <text>` opens the notification whose text contains it, the way a person does: on iOS a real swipe
  right across it in Notification Center (a tap there only selects it), which opens the app even when
  it was killed; on Android a tap in the shade. A banner can also be tapped while it shows: `ui sequence`
  with `--orientation portrait` and a tap at the top of the screen.
- `shell` (Android emulators only): runs the command with `adb shell` **inside the leased emulator**
  (its own VM, wiped at release; never this machine), e.g. `tapdance device shell -- dumpsys
  media.audio_flinger` or `-- wm density 320`. Exit code 1 when the command fails. Refused on iOS and on
  physical phones. A long output comes back cut: stdout keeps its last 32,000 characters and stderr
  its last 8,000. A warning on stderr says so, and `--json` has `data.truncated: true` and a
  `data.note`. For all of it, send the output to a file on the device and pull the file:
  `tapdance device shell -- "logcat -d > /sdcard/Download/log.txt"`, then
  `tapdance device pull /sdcard/Download/log.txt`.
- `perf frames`: frame health of the foreground app since the last reading; `perf memory`: a memory
  sample. Launch the app with `app launch` first.
- There is no audio command: agent-device's audio probe records the host's system audio with
  ScreenCaptureKit (macOS Screen Recording permission), which Tapdance does not use.

## Apps

### `app`

```text
tapdance app install <path> [--app-id <id>] [--launch <appId>]
tapdance app install --from-ci <owner/repo> --artifact <name> [--run <id> | --branch <name>] [--launch <appId>]
tapdance app launch <appId> [--relaunch] [--url <url>] [--arg <arg>]... [--locale <l>] [--console]
                     [--intent-action <a>] [--intent-data <uri>] [--intent-component <c>] [--intent-extra <k=v>]...
tapdance app stop <appId>
tapdance app kill <appId>
tapdance app build --git <url> --ref <ref> [--project <path>] [--scheme <s>] [--configuration <c>] [--xcode-setting <K=V>]...
                  [--gradle-task <t>] [--dir <path>] [--launch <appId>] [--verbose]
tapdance app uninstall <appId>
tapdance app clear <appId>
tapdance app list
```

`install` uploads and installs an `.apk` or `.aab` (Android) or a simulator `.app` bundle (iOS) from
this machine. An `.aab` is first turned into a universal APK with
[bundletool](https://github.com/google/bundletool) (`tools.paths.bundletool`, `TAPDANCE_BUNDLETOOL`, or
`bundletool` on `PATH`), signed with the Android debug keystore; without bundletool it is refused with
`APP_PATH_INVALID` and an install hint. An `.ipa` on a simulator is refused. `--app-id` gives the
package or bundle id when the backend needs it.

`install --from-ci` installs an app that your CI built instead of a local file: the device's host
downloads the GitHub Actions artifact `--artifact` with its own `gh` login and installs its newest
`.apk` (Android) or its simulator `.app` (iOS: the `.app` folder, an artifact that is the `.app`'s
own contents, or one zipped `.app` inside it; a device build or an `.ipa` is refused; unit-tested only). `--run` names the workflow run; otherwise the host takes the newest
successful run on `--branch` (default: the repository's default branch) that has the artifact. Give a
path or `--from-ci`, not both. It needs a worker guard whose owner allowed the repository with
`tapdance host artifacts enable`. The Android path ran on a Google Cloud N2
host ([evidence](testing/evidence/2026-11-03-gcp-n2-android.md)). For example:

```bash
tapdance app install --from-ci acme/app --artifact app-debug --launch com.acme.app
```

The reply names the installed package and its `versionCode`, which the host reads from the APK's
manifest (unit-tested only). When the device refuses the APK (`INSTALL_FAILED_VERSION_DOWNGRADE`, or a
build signed with another key), the hint names that package: `tapdance app uninstall <package>`, then
install again. An upload from a path names it too (from `--app-id`, adb's message or the APK's
manifest); when nothing names it, the hint says `tapdance app list` shows it. `--launch` warns when it names another app than the one installed.

`launch` starts or brings an installed app to the front; `--relaunch` kills and restarts it; `--url`
opens a deep link; `--arg` passes launch arguments (and relaunches). The `--intent-*` options start an
explicit Android intent instead. `stop` force-stops it (on Android that also cancels its alarms and
jobs). `kill` ends it the way a user does by swiping it away: Home, then `am stop-app` (Android 14+) or
a memory trim and `am kill`, keeping its alarms and jobs; it then checks the process is gone and exits 7
with the surviving pid when something (a foreground service) keeps it alive. On iOS both use the
simulator's terminate.

`launch --locale de-DE` runs the app in that language: on iOS through the launch arguments
`-AppleLanguages (de)` and `-AppleLocale de_DE`, on Android 13+ by setting the app's own locale (`cmd
locale set-app-locales`) and relaunching it.

`launch --console` (iOS) relaunches the app with its stdout and stderr written to files on the Mac:
`print` and Kotlin's `println` go to stdout, which the simulator's system log does not keep.
`tapdance logs --app <id>` then adds the captured lines after the system log (stdout, then stderr). Each
launch starts a fresh capture; through a worker guard the guard chooses the files (one pair per lease,
under `~/.tapdance/worker/console`) and only the lease's token can read them. On Android, `println`
and `Log` lines are already in logcat.

`build` (through a worker guard whose owner turned builds on) builds the app on the machine that runs
the leased device, from an allow-listed git repository and ref, and installs it on the lease; the log
streams as progress and the reply names the exact commit. This is how an agent without Xcode gets an
iOS app onto a remote simulator. See [host builds](guides/host-builds.md).
The reply says whether the host built it or reused its earlier build of the same commit and settings
(`reused`, with `builtAt`; a build from MCP `build_app` counts, and an option left out equals its default), the ref you asked for next to the exact commit, and on Android the installed
package (`appId`). When the host cannot sign in to the repository the error is `AUTH_FAILED` (exit 5),
not `DEVICE_ERROR`: it prints git's own line (`Permission denied (publickey)`, `Repository not found`)
and a hint for the auth the host used (its deploy key and fingerprint, or `gh`); only the host's owner
can fix it. Unit-tested only. `uninstall` removes it. `clear` clears its data
(first-launch state); on iOS the keychain is shared, see `device setting reset-keychain`. `list` lists
the apps the automation backend sees.

## UI

### `ui`

```text
tapdance ui inspect [--all] [--compact] [--bounds] [--system] [--app <id>]
tapdance ui audit [--app <id>]
tapdance ui tap  (<ref> | --text <t> | --id <id> | --ref <ref> | --selector <s> | --x <x> --y <y>) [--no-settle] [--settle-ms <ms>] [--inject]
tapdance ui type <text> [--text <t> | --id <id> | --ref <ref> | --selector <s> | --x <x> --y <y>] [--delay-ms <ms>]
tapdance ui swipe (--direction <up|down|left|right> [--amount <0.1-0.8>] [--until <text>] | --from <x,y> --to <x,y>)
tapdance ui wait  (--text <text> | --absent <text> | --stable) [--timeout <ms>]
tapdance ui sequence <file.json> [--start-on-text <text>] [--offset-ms <ms>] [--wait <seconds>] [--orientation <o>]
tapdance ui alert <get|accept|dismiss>
tapdance ui key   <back|home|enter|dismiss_keyboard|app_switcher>
```

**Targets.** `tap` and `type` take exactly one target: `--text` (visible text or accessibility label),
`--id` (accessibility identifier or Android resource id), `--ref` (from `ui inspect`, e.g. `@e7-s4`),
`--selector` (an [agent-device](https://github.com/callstack/agent-device) selector such as
`role="button" label="Next"`), or `--x` and `--y` together as a fallback. Zero or two targets is a
`USAGE` error. With the AXe iOS backend, selectors are `NOT_SUPPORTED`.

| Command | Notes |
| --- | --- |
| `ui inspect` | `--app <id>` switches to that app as it is (no relaunch) and reads it: on iOS every read brings the session's app to the front, so after a link-out use `--app com.apple.mobilesafari`, and for the Home Screen `--app com.apple.springboard`; later reads stay on it until you launch your app. Elements with ref, role, label, value, identifier and state (`[checked]`, `[unchecked]`, `[selected]`, `[focused]`, `[expanded]`), in the default view and with `--all`. `--all` includes non-interactive elements; `--compact` leaves out unlabelled containers (the bulk of a Compose or SwiftUI tree); `--bounds` prints each element's `(x,y w×h)` in pixels, for coordinate taps on canvases (`--json` always includes them as `rect`). `--system` (Android) reads every window with `uiautomator dump` (it stops agent-device's snapshot helper first, which holds the one UiAutomation connection; the next normal inspect starts it again) instead: what the normal view misses, such as a Chrome Custom Tab (a `browser: <url>` note shows its address bar) or a system picker. Its refs are `@u<n>` and cannot be tapped; tap `--x`/`--y` at the centre of the bounds, or `--text … --inject`. On Android the header names the app whose elements are on screen: when none belong to the session's app (the launcher after Back), it names that app instead and a note says the session's app is not in front. On Android, when the automation helper cannot read the screen, Tapdance retries (0.5, 1, 2 s) and then reads a uiautomator dump, with a warning that its refs cannot be tapped. |
| `ui tap` | A ref from `ui inspect` may be the argument (`ui tap @e3`, the same as `--ref @e3`); other text there is refused with a pointer to `--text`. Pass a ref as `ui inspect` or the last tap printed it, with its `-s…` suffix (written `~s…` before, which is still taken): such a ref is refused once the screen has changed. A ref without the suffix (`@e3`) is accepted only right after `ui inspect`: it is matched on the screen as it is now, whatever has that number, and the tap adds the warning `@e3 has no snapshot suffix, so it was matched on the current screen. A ref without the suffix is accepted only right after an inspect, and is not checked against the screen it came from. Use the ref as inspect prints it (@e3-s…).` At other times, for example after a `ui tap` without `--settle-ms`, it is refused with `ELEMENT_NOT_FOUND`: inspect again (agent-device backend). Waits for the UI to settle and lists what changed. `--no-settle` skips that. With `--settle-ms`, a tap that leaves the screen unchanged on a disabled element (the one element named by `--text` or `--id`) adds the warning `"<label>" is disabled; the tap had no effect`, and also when the element sits inside a disabled element: `"<label>" is inside a disabled element; the tap had no effect`. With `--settle-ms` and a ref that has its `~s…` suffix, the screen is first read after the tap, so a ref from the latest `ui inspect` is still good (not with `--no-settle` or `--inject`, where the screen is read before the tap as for every other target). With `--settle-ms`, a ref in the list of changes is pinned to the last read of the screen, ready for the next tap, when that read has exactly one element with that role and label and it has that ref; otherwise the line keeps the ref it came with. `--settle-ms <ms>` also waits up to that long for the UI to come to rest (a tap that auto-advances to the next screen after an animation) and prints `screen changed: <its first labels>` or `same screen`. On Android system screens that ignore the automation helper's touches (the file picker `DocumentsUI`, the share sheet), a settled tap that changed nothing is repeated once as a raw `input tap` and says so. `--inject` (Android) taps with a raw input event at the element's centre from the start. On iOS, a tap on a switch row that changed nothing is repeated at the row's toggle (the row's centre is its label). A `--text` target that is not on screen, or not tappable where it is (under a toolbar), is scrolled into view first (down the list, then up) and tapped where it then is; text that is only part of a label matches too, and the reply says so. On iOS, a settled tap that changed nothing and opened a link in another app (Safari) puts that app back in front (the settle read had brought your app back) and says so. A target that is not found fails naming the labels on screen (`On screen: …`); `ui type` with a target does the same. |
| `ui audit` | Accessibility check of the screen, from the accessibility tree: controls with nothing to announce (error, exit 1), touch targets under 44 pt (iOS) or 48 dp (Android), several controls announced alike, unlabelled images (info: fine if decorative). The iOS simulator has no VoiceOver, so this is how an agent checks "every control is announced"; it cannot judge colour contrast or clipped text. Controls cut off by a screen or list edge or under a tab/navigation bar are not judged; the summary line names them so you can scroll them into view. |
| `ui type <text>` | With a target, focuses the field and replaces its content; without one, appends to the focused field. On Android, typing without a target fails (`ELEMENT_NOT_FOUND`) when the screen shows a text field but no focused element and the keyboard is down, instead of reporting characters that went nowhere; pass `--text`, `--ref` or `--id`. `--delay-ms` pauses between keystrokes, for fields that drop fast input (Compose Multiplatform on iOS). After a fill, Tapdance reads the field back: if it does not hold exactly the typed text, it fills again at 80 ms and then 150 ms between keystrokes, and fails with what the field shows if it still differs (secure fields are not read back). |
| `ui swipe` | `--direction` is the finger's direction: `up` scrolls content down. The answer to a swipe by `--direction` with no `--until` names that direction first, then what agent-device said of the scroll it sent, which names the content's direction (`Swiped up: Sent a scroll down. Movement was not verified.`); the iOS AXe backend answers `Swiped up` alone, and with `--until` the answer is `Found "…" after N swipe(s) up`. `--until <text>` scrolls one swipe at a time (at most 10) until an element whose label or value contains the text (any case) is on screen; a list row whose label merges several texts still matches. It stops with `ELEMENT_NOT_FOUND` at the end of the list. `--from`/`--to` take points like `120,640`. |
| `ui wait` | Exactly one condition. `--timeout` defaults to 10000, at most 600000 (10 minutes; long waits run as 30 s waits in a row). Exits 1 on timeout. `--stable` reads the screen repeatedly and succeeds once its content (roles, labels, ids, values, states) has not changed for one second; positions are ignored, so a moving background does not count. On timeout it says the UI is still changing. |
| `ui sequence` | Timed taps next to the device, so the network adds no delay between them (rhythm games, timing-graded input). The file is a JSON list `[{"t":0,"x":120,"y":900},{"t":480,"x":240,"y":900,"hold":200}]`: `t` in ms from the start, ascending; `hold` makes a long press (at most 500 taps, 10 minutes). **Android:** one shell script inside the emulator; each tap starts in the background at its time (Android's `input` then takes a few tens of ms to deliver it); through a worker guard it needs `allow.deviceShell`. **iOS:** touches through the simulator's input channel (what the live viewer uses, not XCTest, whose taps take 300–450 ms each), scheduled on the Mac: by the worker guard (`allow.interaction` and `allow.input`) or by Tapdance itself in local mode; x and y are the points `ui inspect --bounds` shows. In landscape the device is taken as turned `landscape-left` (Tapdance's "landscape", and what most apps that force landscape use); `--orientation landscape-right` for the other way. With `--orientation` given, nothing is read from the app first (a read brings the session's app to the front), so use `--orientation portrait` for taps outside your app: a banner, Notification Center, the Home Screen. On iOS a step with `toX`/`toY` is a drag to that point over `hold` ms (default 250): a swipe at a set time. The reply gives every tap's `actualMs` and `driftMs`. `--start-on-text` waits for that text first (one round trip) and starts `--offset-ms` after. |
| `ui alert` | `get` shows a system alert's title, message and buttons; `accept` presses the allowing button, `dismiss` the declining one. Not available with the AXe backend. |
| `ui key` | `back` is Android back or iOS in-app back. `dismiss_keyboard` presses the keyboard's own hide key; the iPhone keyboard has none, so on iOS it is refused with a hint (tap the app's Done control or an empty spot above the keyboard). `app_switcher` is for Android: on iOS it is refused (`NOT_SUPPORTED`) with a hint to press `home` and then launch the app again, because the key answered there and the switcher did not appear ([the refusal on a simulator](testing/evidence/2026-12-28-device-answers.md)). |

## Evidence

### `screenshot`

```text
tapdance screenshot [-o, --output <path>] [--note <text>]
```

Saves a PNG to the session's artifact folder, or to `--output`. Prints the path.

### `record`

```text
tapdance record start [-o, --output <path>]
tapdance record stop
```

Records the screen to MP4. The path is chosen at `start`; `record stop -o` is accepted but ignored.
Starting twice, or stopping with no recording running, is a `USAGE` error. Releasing the device stops a
running recording. On a remote worker, agent-device downloads the video within 90 s; a longer download
(a long recording over a slow link) is retried by Tapdance with up to 30 minutes, so the file is not
lost. `record stop` gives up after 32 minutes.

When a stop fails on the device, the recording stays on record, and `device status` shows it with
"(stop failed)". A later `record stop`, or a `record start` (which stops the device's recording once
and starts a new one), is passed to the device again and may work; if not, release the lease (the video
is lost). `device release` does not try that stop again.

On Android, agent-device 0.22.15 records in chunks of about 170 s, so a recording longer than that
comes back as several MP4 parts (`recording.mp4`, `recording.part-002.mp4`, …). `record stop` prints
the paths on stdout, one per line and nothing else: the recording first, then its further parts in
order. On stderr it says that they are one recording (`1 recording in 4 parts, 520 s of video`) and
prints agent-device's warning when it gave one. `tapdance artifacts` lists the parts under their
recording, with the size of all its parts together. Tapdance does not join the parts. To join them,
write a list file with one line per part and give it to ffmpeg:

```text
file 'recording.mp4'
file 'recording.part-002.mp4'
```

```bash
ffmpeg -f concat -safe 0 -i parts.txt -c copy joined.mp4
```

Android encodes a frame only when the screen changes, so a recording that ends on a still screen is
shorter than the time it ran; agent-device's warning then says how much of that time the video covers.
With the bundled agent-device patch, a 9-minute recording on a Tapdance Cloud device stopped cleanly
(2026-12-11).

### `logs`

```text
tapdance logs [-n, --lines <n>] [--app <id>] [--crash] [--contains <text>] [--level error|fault]
```

Recent device logs (Android logcat, iOS simulator unified log), default 200 lines, at most 20000.
`--app` filters to one app (iOS: its subsystem or its process, the app's executable name). On iOS the
system log has the app's `os_log`/`NSLog` lines, not `print`/`println` output, which goes to stdout.
`--crash` shows Android's crash buffer or iOS faults and crash messages from the last 10 minutes; for
the full iOS crash report use `device crashes`. The output is also saved as an artifact.

`--contains` keeps lines that contain the text (case-insensitive, 1–200 characters; it matches the
tag and level as well as the message). `--level error` keeps Android `E` and `F` lines (the logcat line's
own level decides, so an `I` line that mentions an exception is left out) and, on iOS, error and fault
lines plus lines with the words error, fault, fatal or exception; `--level fault` keeps Android `F`
lines and `E` lines that say fatal or crash, and iOS fault lines plus lines with fault, fatal or crash.
"default" does not count as "fault". With either filter,
`-n` counts matching lines, and on Android Tapdance reads the whole logcat buffer rather than the last
N lines, so a search reaches as far back as the device keeps logs; the footer says how many lines
matched and the time of the oldest line in the buffer. On iOS the window stays the last 3 minutes (10
with `--crash`). Logcat's separate `events` buffer is not read; use
`tapdance device shell -- logcat -d -b events` for it. These match MCP `get_logs` `contains` and
`level`.

### `artifacts`

```text
tapdance artifacts
```

Lists this session's screenshots, recordings and logs with their paths, from the session folder's
`manifest.json`. The further parts of a long Android recording are listed under their recording; with
`--json` each part is an entry of its own, and its `partOf` is the recording's id.

## Scenarios

### `run`

```text
tapdance run <file> [--keep-lease] [--continue-on-failure] [--out <folder>] [--baseline <folder>]
                    [--baseline-changes <fail|unsure>]
```

Replays a scenario file (YAML or JSON; format in [scenarios.md](scenarios.md), and a short example
and the step types in `tapdance run --help`) on this session's
device and prints one line per step (✓/✗, name, milliseconds), then PASS, FAIL or UNSURE and the paths
of `report.md` and of `proof.html`, the run as one page to open in a browser (with `proof.md`, the
verdict as Markdown for a pull request, and `proof-message.txt`, the verdict as plain text for a
chat, beside it). With `--baseline` it also prints the path of `proof-pairs.png`, the checkpoints' before and after in one picture. If the session holds no device and the scenario has a `device:` block, that device is
leased for the run and released at the end; `--keep-lease` keeps it and renews it in the background.
On Tapdance Cloud that lease waits up to 10 minutes for the machine to be created or started.
A lease that is refused for a reason that passes by itself (`NO_CAPACITY`, or a `PROVIDER_UNAVAILABLE` marked retryable: no free device or machine, another run holding the device) is tried again after the wait the refusal names (30 s when it names none, 60 s at most), with a line on stderr each time; 10 minutes after the first try the command stops with that refusal.
A failed step gets a screenshot and the full UI tree in the run's evidence folder
(`<artifacts>/<session>/runs/<time>-<name>/`, or the folder `--out` names; listed by
`tapdance artifacts`) and stops the run;
`--continue-on-failure` runs every step anyway. A `checkpoint` step saves the screenshot, the UI tree
and the accessibility audit of a screen the run reached. After the last step every run makes four
checks (`crashes`, `fault_logs`, `accessibility`, `frames`; see [scenarios.md](scenarios.md)) and
prints one line for each; a failed check makes the run FAIL even when every step passed, and
`--continue-on-failure` does not change that. Three more lines are the security checks
(`log_secrets`, `password_fields`, `build_declarations`), which report and are never part of the
verdict ([Security checks with no model](scenarios.md#security-checks-with-no-model)). `--baseline <folder>` compares the UI tree of each
checkpoint, and when the trees are equal its screenshot, with the checkpoint of the same name in an
earlier run's folder and prints one line per checkpoint; added, removed or changed elements, or a
screenshot that differs, make the run FAIL. `--baseline-changes unsure` makes such a checkpoint
undecided instead (the run is then UNSURE at worst because of it, and the differences are written and
shown the same way): for a baseline that is an earlier state and not the expected result, such as a
pull request's base commit, where the change may be meant. It is refused without `--baseline`.
UNSURE means nothing failed and
something could not be decided (no app named, no checkpoint, a checkpoint the baseline lacks). With
`--json` the full report goes to stdout (its `verdict` lists every step, check and compared
checkpoint) and the step lines to stderr. Exit code 0 on PASS and on UNSURE, 12 on FAIL, 2 for an
invalid scenario file or a baseline folder without a run, and the usual codes when the run cannot
start (3 when there is no device and nothing to lease).

### `matrix`

```text
tapdance matrix <file> [--keep-lease] [--out <folder>] [--variants <names>]
```

Runs a scenario file once per variant on one device: light and dark, each at the default text size
(`large`) and the largest of the standard range (`extra-extra-extra-large`), four runs in that order.
`--variants <names>` runs the variants named, separated by commas, each once and in that order
(`small-screen`, `tablet` and `oldest-os` run last, each on a device of its own):
`light-default`, `light-largest`, `dark-default`, `dark-largest`, `landscape` and `reduced-motion`
(animations off: Android's animation scales, the iOS simulator's Reduce Motion). The last two are
light at the default text size with that one setting more; both ran on an Android emulator and on
an iOS simulator (`reduced-motion` on iOS: [evidence](testing/evidence/2026-12-28-reduce-motion-ios.md)). When one of
them is named, the other variants run with the orientation and the animations the device had, and
both are put back at the end. `landscape` is set after each `launch_app` step, and an app locked to
one orientation gets a note, not a failure (on iOS seen for an app locked to portrait only). A name that is no variant and a name given twice are refused
before a device is leased.
`right-to-left` (the app in Arabic) and `long-words` (the app in German) are light at the default
text size in that language; both ran on an Android emulator (API 34) and on an iOS simulator, with
demo apps that have no Arabic or German texts
([evidence](testing/evidence/2026-12-27-matrix-variants-language.md)). Both need a `launch_app` step with
`relaunch: true` in the scenario. On iOS the device's language is set, read first and put back at
the end; an app with no Arabic or German localization keeps its own language and direction. On
Android 13 or later the app's own language is set, which needs `app.id` in the scenario, and
cleared at the end; an app that supports right-to-left mirrors its layout even with no Arabic
texts. A scenario without that step, on Android one without `app.id` or whose step starts another
app than `app.id`, and an Android device below API 33 are refused before anything is changed on
the device. Steps that find an element by its visible text stop matching once the app shows its
Arabic or German texts: such a scenario needs ids.
`high-contrast` is light at the default text size with the device's `high-contrast` setting `on`
(high contrast text on Android, Increase Contrast on the iOS simulator); it ran on an Android
emulator (API 34) and on an iOS simulator, with the demo apps
([evidence](testing/evidence/2026-12-27-matrix-variant-high-contrast.md)). When it is named, the setting is read first, the other variants
run with what the device had, and it is put back at the end. A device that has no such setting is
refused before a setting is changed. The setting changes what the system and the apps that honour
it draw: an app that ignores it shows the same screen. On a device that already has high contrast
on, the other variants run with it on too, so their pictures do not differ from the
`high-contrast` one.
`small-screen`, `tablet` and `oldest-os` each run on a device of their own, light at the default
text size: a small phone, a tablet, and the scenario's model on the oldest OS version the host
offers that the app runs on (read from the `.apk` or simulator `.app` the scenario installs, when
it can be). All three ran on Android emulators and iOS simulators of one Mac's worker with the demo
apps ([evidence](testing/evidence/2026-12-27-matrix-variants-other-device.md)); `tablet` failed on
the iPad, where the iPhone-only demo app runs in a window and its `type_text` step found no focused
text input. The device is
chosen by name from the models and OS versions the host lists (`tapdance devices`), by fixed rules
([a screen matrix](scenarios.md#a-screen-matrix) has them), so a host with no such model refuses
the matrix before a device is leased. So do `--keep-lease`, a device the session already holds, a
scenario with no `device` block and a list with no variant on the scenario's device. These variants
run after the others, each on one more lease, one after another (about 60 to 100 s more for the
first lease of a kind of device on that Mac, far less after), and a device that cannot be leased is a failed variant with the reason on its
line. A matrix that stopped early names the variants it did not run. Screens of different devices are shown side
by side and are not compared.
It prints one line per variant (its verdict and the path of its `proof.html`), the texts that may be
clipped, the error when the matrix stopped early, then PASS, FAIL or UNSURE, what appearance and
text size were put back to, and the paths of `matrix.html` and `matrix.png`. The matrix folder
(`<artifacts>/<session>/runs/<time>-<name>-matrix/`, or the folder `--out` names) holds
`matrix.png`, `matrix.html`, `matrix.json` and one run folder per variant; see
[a screen matrix](scenarios.md#a-screen-matrix) for the files, the "may be clipped" note and its
limits. The device is leased and released as `run` does it, with the same waits;
`--keep-lease` keeps it and renews it in the background. Appearance and text size are put back at the
end, also after a failure. With `--json` the content of `matrix.json` goes to stdout and the variant
lines to stderr. Exit code 0 on PASS and on UNSURE, 12 on FAIL (a variant's run failed, or the matrix
stopped early; a "may be clipped" note never changes it), 2 for an invalid scenario file, and the
usual codes when the first run cannot start. When a later run cannot start, or the device was lost
and a run holds another lease, the matrix stops there: it writes the three files from the variants
finished before it, prints `stopped at <variant>` with the error, and exits with 12. A "may be
clipped" note can be wrong: a text whose box keeps its height with room to spare (a toolbar or tab
label) is noted, the system's own texts are left out, and a one-line text that ends in an ellipsis is
missed. On Android a custom font scale is put back to the nearest text size, and automatic night
mode to light. It ran on an Android emulator inside a GitHub-hosted runner (Android 14, the Android
demo app as it is and with `breaks/clipped-label.patch`:
[evidence](testing/evidence/2026-12-26-screen-matrix-android.md)) and on an iOS simulator
(iPhone 16, iOS 26.5: [evidence](testing/evidence/2026-12-26-screen-matrix-ios.md)).

### `finding add`

```text
tapdance finding add <title> [--detail <text>] [--checkpoint <name>] [--run <folder>]
```

Adds a finding to a finished run: a line in the run's `findings.json` (written when the run had
none), marked as claimed by the agent, and pointing at a checkpoint of that run. `<title>` is 1 to
200 characters and `--detail` up to 2000. `--checkpoint` names a checkpoint the run passed; without
it the finding points at the last one the run passed, and in a run that passed none it is kept
with no checkpoint. `--run` is the folder `tapdance run` wrote (its `--out`); without it the command
takes the latest run of this session. The evidence label is set by the command, not by the caller:
`screenshot` when the checkpoint's screenshot is in the folder, `none` otherwise.

The command then writes the run's `proof.html` and `proof-message.txt` again, with the findings
listed. It never changes the run's verdict, and it leaves `report.json`, `report.md` and `proof.md`
as they are. It needs no device. The page is made again from the run's files and the baseline's
folder: when one of them cannot be read (the baseline's folder is gone, a screenshot is not in the
run's folder) the page is written without it and the command prints a `note:` line that names it.
With `--json` stdout is `{ finding, findingsPath, count, proofPath, proofMessagePath, notes? }`;
`notes` is there only when the page was written with less. Exit code 2 for a folder with no
`report.json` or one the page cannot be made from, a session with no run when `--run` is not
given, a checkpoint the run does not have, a title or detail that is too long, a `findings.json`
that cannot be read, and one that marks a finding as decided by Tapdance for a check that did not
fail in the run; a refused call writes nothing. `findings.json` is written last: a write that
fails leaves it as it was, and the call can be made again. Two processes adding to one folder at the same
moment can lose one of the two findings: add to one run from one process at a time. The file's
format, the findings a run writes itself and the SDK's merge are in [Findings](findings.md).
Unit-tested; run on folders that runs on an Android emulator and an iOS simulator wrote
([evidence](testing/evidence/2026-12-27-findings-file.md)). The notes, and the refusals of a
report the page cannot be made from and of a finding no failed check stands behind, were added
after those runs and are unit-tested only.

### `finding replay`

```text
tapdance finding replay <finding> [--run <folder>] [--scenario <file>]
    (--expect-visible <text> | --expect-visible-id <id> | --expect-not-visible <text> |
     --expect-not-visible-id <id> | --expect-app <app-id>) [--out <file>] [--run-now]
tapdance finding replay <finding> [--run <folder>] --record <folder>
```

Writes the scenario that proves a finding of a finished run: the `platform`, `device` and `app`
blocks of the run's scenario, its steps up to and including the finding's checkpoint, and one
expectation step that holds once the finding is fixed. `<finding>` is the finding's number in the
run's `findings.json` (`1` is the first; the proof page shows it) or its exact title; digits alone
are always a number. Exactly one of the five expectation flags is given. `--run` is the folder of
the finding's run; without it the command takes the latest run of this session that is not a
replay.

The steps come from the scenario file the run came from: the one `report.json` names, or
`--scenario <file>` when it has moved or the run got its scenario inline. The file is compared
with the report step for step and refused when it no longer fits, with the step that differs. The
replay's scenario is written beside that file as
`<run folder>-finding-<number>-replay.scenario.yaml`, or to the `.yaml` or `.yml` file `--out`
names. It has the typed text of the original, passwords too, so it belongs where the original
lives: an `--out` inside the run's folder is refused, and a run's folder gets no copy of a
scenario. Nothing is leased or run, and `tapdance run` replays the file like any other.

`--run-now` also runs the scenario on this session's device, into the folder `replay-<number>` of
the run's folder, and records the outcome on the finding in `findings.json` as `replay`:
`{ status, scenario?, run?, at }`. `status` is `reproduced` (every step before the expectation
passed and the expectation failed), `not-reproduced` (every step passed, the expectation too) or
`not-replayed` (a step before the expectation failed, the expectation failed for another reason
than what the screen shows, or the replay could not start). `--record <folder>` writes no scenario
and records the outcome of a replay that `tapdance run` wrote into `<folder>`, which has to be a
folder of the run's folder and has to hold the run's steps up to the checkpoint and then one
expectation; it takes no expectation, no `--scenario`, no `--out` and no `--run-now`.

After an outcome is recorded the run's `proof.html` and `proof-message.txt` are written again
with the status beside the finding's evidence label, taken from the replay's own `report.json`;
a replay whose folder is not there is shown as "replay not found". The evidence label,
`report.json` and the run's verdict are never changed. With `--json` stdout is
`{ finding, number, scenarioPath, steps, expectation, limits, notes }` when the file is only
written (`steps` counts the run's steps in the file; the file's content, which has typed text, is
not in the output), and `{ finding, number, status, scenarioPath?, replayDir?, replayProofPath?, error?, findingsPath, proofPath, proofMessagePath, limits, notes? }`
when an outcome is recorded. Exit code 0 for each of the three statuses, except a replay that
could not start: it is recorded as `not-replayed` and the command exits with the code of the
error that stopped it (3 with no device), with the error in `error`. Exit code 2 for an unknown
or ambiguous finding (the message lists the run's findings), a finding with no checkpoint, a
scenario file that is not there, is not named or no longer fits the report, no expectation or
more than one, an `--out` inside the run's folder (by any spelling or through a link), with
another ending or that is the run's scenario file itself, a `--record` folder
that is not inside the run's folder or is not the replay of that finding, and a `findings.json`
that cannot be read; a refused call writes nothing.

A replay shows the steps and the expectation, not the cause; `reproduced` depends on the
expectation that was written, so a wrong expectation gives a false `reproduced`; device settings
and calls that are not scenario steps are not replayed, so a finding seen only under such a
setting may come out `not-reproduced`; the replay's steps are compared with the run's by type and
name only, so other changes to the scenario file are not seen. The command prints these limits
each time. The whole
example, the three outcomes and the refusals are in [Findings](findings.md#replay-a-finding).
Unit-tested with a fake provider and with reports written by hand, and run on an Android
emulator before the last fixes ([evidence](testing/evidence/2026-12-27-finding-replay.md)). The
released command, `tapdance-cli` 0.15.0 from npm, gave `reproduced` and then `not-reproduced` on
the Android emulator of a GitHub-hosted runner, and the release's code built from source gave the
same on an iOS simulator ([evidence](testing/evidence/2026-12-28-release-0.15.0.md)).

### `tester`

```text
tapdance tester list
tapdance tester show <name> [--app <appId>] [-p, --platform <platform>]
```

Tester types: one kind of person using an app (someone who opens it for the first time, someone in
a hurry, someone who says no to everything it asks for), as a brief your own agent follows. Both
commands read files and print text. They need no device and no login, and Tapdance runs no tester
and calls no model. The file format, the built-in types and a whole brief are in
[Tester types](tester-types.md).

`tester list` prints one line per type: its name, its title, its device variant (`–` when it names
none), its platforms (`both`, `android` or `ios`) and where it comes from: `built in`, or `project:` with the file's path, and
`(replaces the built-in type)` when it has a built-in type's name. The last line names the
project's own folder, `tapdance-testers` beside the project's `tapdance.config.json` (the working
directory when the project has none; with `--config <path>`, beside that file). With `--json`
stdout is `{ folder, testerTypes: [{ name, title, variant?, platforms?, budget, source, path?, replacesBuiltIn? }] }`.

`tester show <name>` prints the type's brief: the mission, what counts as a finding, the device
(how to lease and start the app, the calls that set the type's device variant and the ones that put
it back), the budget, how to record a finding and how to end. Each call is written as the MCP tool
with its arguments and as the same `tapdance` command. `--app` writes the app's id (Android
package or iOS bundle id) into those calls and `--platform` the platform; with a platform the
brief shows that platform's way to set the variant, and the scenario file and the run folder it
names end in the platform (`tester-<name>-android.scenario.yaml`, `runs/tester-<name>-android`;
with none `tester-<name>.scenario.yaml` and `runs/tester-<name>`).
A type can have mission and finding lines for
one platform only (the built-in `security` does): with a platform the brief prints that
platform's lines after the type's own and none of the other's, and with none it prints both, each
under a heading (`On Android only:`, `On iOS only:`). With `--json` stdout is
`{ testerType, app?, platform?, brief }`, where `testerType` has every field of the file and
`source`.

Tapdance enforces nothing of a brief but what the device calls in it set, and those only when the
agent makes them: it counts no steps and no minutes, and it does not check that an agent did what
the brief says.

Exit code 2 for a name that is no tester type (the message lists the names), a `--platform` that
is not `android` or `ios`, an `--app` that is not an app id, and a file of the project's folder
that is not a valid tester type or has the name of another file's type (the message names the
file and what is wrong in it), that is over 64 KB or cannot be read, or whose name has other
characters than letters, digits, dots, dashes and underscores. A folder and a link in that folder
are not read. Exit code 8 (`NOT_SUPPORTED`) for a platform the type is not
written for (`offline` with `--platform ios`). A file with a block of lines (`android`, `ios`) for a platform that its `platforms` leaves out is refused with exit code 2 when it is read. A line break, another control character or a character that reorders or hides text in the path of the project's folder is printed as `?`; `--json` keeps the path as it is. Unit-tested; four briefs (`reads-everything`, `odd-input`, `offline` and a project's own type on the variant `high-contrast`) were followed from a shell on an Android emulator, each before the last fixes those sessions led to ([evidence](testing/evidence/2026-12-27-tester-types.md)); then the brief of each of the eleven built-in types was followed once against the Android demo app with bugs planted in it ([evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)); the MCP tools and a type's own brief on iOS have not run on a device. The built-in type `security` ([what it covers and leaves out](tester-types.md#the-security-type)) and the lines for one platform are unit-tested; the brief of `security` was followed on an Android emulator, the first time before the lines that session led to ([evidence](testing/evidence/2026-12-28-security-type.md)), and its own brief not on iOS.

### `persona`

```text
tapdance persona list
tapdance persona show <name> [--app <appId>] [-p, --platform <platform>]
```

Personas: a name, one line that says who this is, and the tester types it is made of, in the order
they are done, with an optional task. A persona has no mission, no finding line, no budget, no
variant and no platforms of its own: each comes from one of its types. Both commands read files and
print text. They need no device and no login, and Tapdance runs no tester and calls no model. The
file format, the built-in personas and a whole brief are in [Personas](personas.md).

`persona list` prints one line per persona: its name, its title, its tester types in order, the
platforms every one of them runs on (`both`, `android` or `ios`; `none` for a built-in persona that
a tester type of the project leaves with no platform, with a line below the list that names the
type and its file) and where it comes from:
`built in`, or `project:` with the file's path, and `(replaces the built-in persona)` when it has a
built-in persona's name. The last line names the project's own folder, `tapdance-personas` beside
the project's `tapdance.config.json` (the working directory when the project has none; with
`--config <path>`, beside that file). With `--json` stdout is
`{ folder, personas: [{ name, title, types, platforms?, noPlatform?, budget, source, path?, replacesBuiltIn? }] }`:
`platforms` is there when only one platform runs every type, `noPlatform` is that line (beside an
empty `platforms`), and `budget` is the sum of the types' budgets. None of them is in a persona's
file.

`persona show <name>` prints one brief for one session: the persona's name and its line, its types,
the task when it has one, then the six parts of a tester type's brief, each put together from the
lines of its types' briefs. Each type keeps its mission, its finding lines and its budget, and the
brief says the sum of the budgets. A type's device variant is set before that type and put back
after it. A finding's call has the type's name in the title and the persona and the type in the
detail. The session ends once: one scenario file (`persona-<name>.scenario.yaml`), one replay, one
run folder (`runs/persona-<name>`) and one release. `--app` and `--platform` fill the calls, as for
`tester show`, and with `--platform` both names end in the platform
(`persona-<name>-android.scenario.yaml`, `runs/persona-<name>-android`). With `--json` stdout is
`{ persona, app?, platform?, brief }`, where `persona` is
the list's entry with `task` when the file has one.

A persona is only its tester types in a row. Nothing has shown that a persona's name or wording
changes what an agent finds, and a long persona costs the sum of its types' budgets. Tapdance
enforces nothing of the brief but what the device calls in it set.

Exit code 2 for a name that is no persona (the message lists the names), a `--platform` that is not
`android` or `ios`, an `--app` that is not an app id, and a file of the project's folder that is
not a valid persona: an unknown key (`mission`, `finding`, `budget`, `variant` and `platforms`
among them), an empty `types`, more than 8 types, a type named twice, a name that is no tester
type, a persona named in `types`, or types that share no platform. The message names the file and
the key. `persona show` of a built-in persona that the list gives with `none` is refused with exit
code 2 and the list's line; the other personas are shown. The files of
the folder are read by the rules of the `tapdance-testers` folder: regular files only, at most
64 KB, a name of letters, digits, dots, dashes and underscores, one file per `name`. A file of
`tapdance-testers` that is not a valid tester type stops these commands too. Exit code 8
(`NOT_SUPPORTED`) for a platform one of the persona's types cannot be done on (`on-the-move` with
`--platform ios`); the message names the type. Unit-tested, and one brief was followed once from a
shell on an Android emulator, before the fixes that followed its review
([evidence](testing/evidence/2026-12-27-personas.md)). `tapdance-cli` 0.15.0 from npm printed the
list and one brief on a GitHub-hosted runner, and no agent followed it
([evidence](testing/evidence/2026-12-28-release-0.15.0.md#one-workflow-run-for-what-the-two-releases-added)). The built-in persona `tries-to-get-in`,
made of `says-no` and `security`, is in release 0.16.0 and later. With a client built from this repository
the brief of each of the seven built-in personas was followed once on an Android emulator and six
once on an iOS simulator, `tries-to-get-in` among them
([evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)).

### `proof comment`

```text
tapdance proof comment <run-folder...> [--files-url <url>] [--run-url <url>] [--commit <sha>] [--out <file>]
                       [--fail-on <fail|unsure|never>] [--allow-missing]
```

Writes the verdict of one or more finished runs as one pull request comment in Markdown: the worst
verdict of the runs as the heading (FAIL, then UNSURE, then PASS), a table of the runs when there are
several, and for each run the failed and undecided criteria, the checkpoints, the checks and, folded,
the steps. Each `<run-folder>` is a folder `tapdance run` wrote (its `--out`) and must hold a
`report.json`, or a folder `tapdance matrix` wrote, which holds a `matrix.json`. A matrix folder is
one run: a row in the table, and under it the verdict of each variant and, when the matrix stopped
early, the variant it stopped at with the error. The table's last column says how each run ended,
in the words of [`proof summary`](#proof-summary). With `--allow-missing` a folder with neither file
(or a folder that is not there)
is not refused: it is a run with no result, shown by the folder's name as NO RESULT. The comment is
then never a pass: its heading is NO RESULT, or FAIL when another run failed, and the verdict is
`unsure` at best. The command needs no device and no session, and it posts nothing: it prints the
comment, or writes it to `--out <file>` and prints one line, which names the verdict with the
heading's word.

The reports are read as data, because a report can hold text that came from the code under test.
A file that is not a report (not JSON, a missing field, a verdict other than `pass`, `fail` or
`unsure`, a number that is negative or too large, a file over 2 MB) is refused with exit code 2 and
the fields that did not fit. Every text taken from a report
(scenario, step and check names, reasons, details, the device and the app id) is put in the comment as
code on one line, at most 300 characters, with tokens taken out, so it cannot add a link, a mention,
a picture or markup; `##[`, which a GitHub Actions runner reads as a command when the comment is
printed in a job's log, is broken up. Files are named without their folders. The comment's only links are `--files-url`
(where the runs' files can be downloaded) and `--run-url` (the workflow run); both must be `https://`
URLs. `--commit` is 7 to 40 hex characters and is shown as its first 12.

The comment's first line is `<!-- tapdance-proof -->`, there once, so a later run can find the comment
it wrote. A comment over 60,000 characters (GitHub refuses one over 65,536) loses the steps and the
detail lines first, then everything but the table of the runs, and says that it was shortened. With
`--json` stdout is `{ verdict, body, scenarios, noResult, cut }`, or
`{ verdict, scenarios, noResult, cut, file }` with `--out`; `scenarios` counts all the runs and
`noResult` those with no report. Exit code 0 whatever the verdict, unless `--fail-on` says otherwise: with `--fail-on fail`
the exit code is 12 when the worst verdict is FAIL or a run has no result, with `--fail-on unsure`
also when it is UNSURE (the comment is written first; the default is `never`). Exit code 2 for a
folder without a readable report (without `--allow-missing`: also for one with no report) or a
refused option. The GitHub actions that use this command are in
[proof on a pull request](guides/pull-request-proof.md).

### `proof summary`

```text
tapdance proof summary <run-folder...> --out <folder>
```

Writes one result for several finished runs into `--out <folder>` (made when it is not there):
`summary.html`, `summary.json` and `summary-message.txt`. Each `<run-folder>` is a folder
`tapdance run` wrote (it holds a `report.json`) or a folder `tapdance matrix` wrote (it holds a
`matrix.json`). A folder named twice is one run and one row. The command needs no device and no
session, and it posts nothing. It has read the folders of real runs, all of them passed and
finished, with one path that held no folder
([evidence](testing/evidence/2026-12-27-runs-summary.md)), and the run folders of thirteen
sessions, seven of them failed
([evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)); an unsure run and a run that
ended early are unit-tested only, with reports written by hand ([STATUS](../STATUS.md) Y-32).

There is a row per folder, the worst verdict first: the failed runs, then the folders with no
report, then the unsure runs, then the passed ones, each group in the order the folders were named.
A row has:

| In `summary.json` | What |
| --- | --- |
| `folder` | the folder by the last part of its path, with as many of the folders above it as tell it from the other folders named: `run`, or `a/run` and `b/run` when two are named `run`. It tells two runs of one scenario apart |
| `name` | the scenario's name; for a folder with no report, the folder's name |
| `verdict` | `pass`, `fail` or `unsure`; a screen matrix has its `status`; absent for a folder with no report |
| `device`, `durationMs` | the device as the proof names it ("Pixel 8 (Android API 34)") and how long the run took; absent for a folder with no report |
| `variants` | a screen matrix only: the names of the variants it finished, in the order they ran. A run's report records no device settings, so the page says "not recorded" for a run |
| `ended` | how the run ended: `finished`, `stopped`, `timed-out`, `no-device` or `no-report` |
| `step`, `variant` | where it ended when that was before its end: the number of a run's step, the name of a matrix's variant |
| `findings` | a run whose folder holds a `findings.json`: `{ tapdance, agentWithEvidence, agentWithoutEvidence, reproduced }`, see below. Absent for a run with no such file, for a screen matrix and for a folder with no report |
| `findingsRefused` | in place of `findings`, when the file was not counted: why, in one line |

How a run ended is read from what its report holds, and nothing else is known about it. A run that
skipped steps ended at the step before the first skipped one: `timed-out` when that step's error
code is `TIMEOUT`, `no-device` when it is `LEASE_LOST`, `NO_ACTIVE_LEASE`, `NO_CAPACITY` or
`DEVICE_UNAVAILABLE`, else `stopped`. A run that lost its device at its last step ended there too.
Every other run is `finished`, also one with a failed step it went on after. A screen matrix ended
at the variant its `error` names, by the same codes. A folder that holds neither file, or is not
there, is `no-report`: it is a row that says so, never left out, and nothing says whether that run
had no device, timed out or was stopped.

**Findings.** A run folder's [`findings.json`](findings.md) is counted in its row (in release
0.16.0 and later; unit-tested with folders written by hand, and read once from the run folders of thirteen
sessions, where no finding was without evidence and none was reproduced:
[evidence](testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). `tapdance` is
how many findings Tapdance decided, `agentWithEvidence` and `agentWithoutEvidence` how many the
agent claims with a screenshot and with no evidence, and `reproduced` how many of all of them a
[replay](findings.md#replay-a-finding) reproduced. As on the proof page, a replay counts by the
report of its own run in the folder (`replay-3/report.json`), never by the status written in the
file: a replay whose folder is not there or is a link, or whose report is a link or over 2 MB, is
not counted. A run with no `findings.json` has no count, which is not a count of zero. A file
that cannot be counted is refused for that row only, and the row says why: it is not a findings
file, it is a link, it is over 2 MB, the run's folder or its `report.json` is a link, or it holds
a finding decided by
Tapdance for a check that did not fail in the run's `report.json`. The other rows and the verdict
are as without it. A count changes no verdict: a finding the agent claims is a claim.

`summary.json` is `{ verdict, runs }`, and `findings` beside them, the sums of the rows' counts,
when at least one run's file was counted. `verdict` is one verdict for all the runs, the worst of
them by the rule of [`proof comment`](#proof-comment): `fail` when a run failed, else `no-result`
when a run left no report, else `unsure` when a run is unsure, else `pass`. The page, the message
and the command's line show the same verdict, as FAIL, NO RESULT, UNSURE or PASS. (`proof comment
--json` gives `unsure` with `noResult` above 0 where this file says `no-result`.) `summary.html` is one page in the style of the
proof page, with the verdict, the counts and the table; it loads nothing from a network.
`summary-message.txt` is plain text under 700 characters, by the rules of a run's
`proof-message.txt`: the verdict word, the counts, then the first four runs that did not pass with
their device and how they ended. With findings counted, or a file refused, it has one line more and
stays under 900 characters:

```text
Findings: 1 decided by Tapdance, 3 claimed by the agent (2 with evidence, 1 without), 1 reproduced by replay; 1 findings.json not counted
```

The reports are read as data, as `proof comment` reads them: a file that is not a report is refused
with exit code 2, and every text from a report is on one line, with tokens taken out, at most 300
characters, and escaped on the page. With `--json` stdout is the content of `summary.json` with
`pagePath`, `reportPath` and `messagePath`; without it, one line. Exit code 0 whatever the verdict,
and 2 for an `--out` that names a file.

### `proof media`

```text
tapdance proof media <run-folder...> --out <folder> [--commit <sha>] [--allow-missing]
```

Copies the pictures and recordings of one or more finished runs into `--out <folder>`, ready to be
attached to a pull request comment, and writes the text that names them, `media.md`. It takes each
run's `proof-pairs.png` (a run with a baseline writes it) and its recordings (`recording.mp4`,
`recording-2.mp4`, ...), in the order of the folders, the picture before the recordings. The copies
are named `01-proof-pairs.png`, `02-recording.mp4`, ...: the order to attach them in, which is the
order `media.md` names them in. The command needs no device and no session, and it posts nothing.
`--out` must be a new folder or an empty one.

The files are read as data, because a run's folder can hold what the code under test put there. Only
those file names are looked at. A file is copied only when it is a plain file (not a link) of at
most 10 MB whose first bytes are those of a PNG picture or of an MP4 video, and only the first 20
are. Every other one is left out and named in `media.md` with the reason; the first 10 are named, the
rest counted. `media.md` starts with `<!-- tapdance-proof-media -->`; the scenario's name goes into it
as code, like every text in [`proof comment`](#proof-comment), and `--commit` is 7 to 40 hex
characters. Each `<run-folder>` must hold a `report.json` (the scenario's name is read from it);
`--allow-missing` passes over a folder that has none.

When no file is copied, `media.md` is not written and the exit code is still 0. With `--json` stdout
is `{ body, files, leftOut }`: `body` is the path of `media.md` (absent when nothing was copied),
`files` has `file`, `scenario`, `kind` (`pairs` or `recording`) and `bytes` for each copy, and
`leftOut` has `scenario`, `file` and `reason`. Exit code 2 for a folder without a readable report, an
`--out` folder that is not empty or a refused option. The comment action uses this command when it
is called with `pictures: true`: [pictures and recordings in the pull request](guides/pull-request-proof.md#pictures-and-recordings-in-the-pull-request).

## People

### `view`

```text
tapdance view [--host <host>] [--port <port>] [--allow-host <name>]...
tapdance view --tailscale [--port <port>]
tapdance view --share [--ttl <minutes>] [--viewers <n>]
tapdance view --list
tapdance view --stop
```

Serves a live view of this session's device on `127.0.0.1:4710` (from `viewer.host` and `viewer.port`)
and prints a link with a one-time key. The page shows the live screen and accepts tap, swipe, scroll,
keys, Home/Back, screenshots and recordings. A touch takes control from the agent for
`viewer.humanHoldMs` (agent calls get `HUMAN_HELD`); **Take over** holds it for 10 minutes whether or
not the person touches the screen (the error then says "took over"); "Hand back" returns it.

Public addresses are refused. `--host 0.0.0.0` is allowed with a warning: anyone who can reach the
port and has the link can control the device. Prefer loopback plus `ssh -L` or a private network. Stops
on Ctrl-C. Needs Simlock's `stream` and `input` capabilities (on after `tapdance worker install`).

Bound to a tailnet address, the page also answers to this machine's Tailscale names (its MagicDNS name,
short name and 100.x addresses, from `tailscale status`) and prints the link with the MagicDNS name;
`--allow-host` adds other names. The key in the link works while the viewer runs (it is not single-use);
anyone with the link can control the device.

Browsers allow the live video decoder (WebCodecs) only on `https://` or `localhost`. Opened over plain
`http://` on another address (a tailnet IP or name), the page switches to **screenshot mode**: about two
refreshed screenshots per second, with a banner saying why; tap, type, Take over and Hand back still
work. For live video, open it through `ssh -L` (localhost) or behind HTTPS. Startup errors show in the
banner instead of leaving the page on "loading…".

`--tailscale` does the HTTPS part: the viewer listens on loopback, `tailscale serve --bg --https=<port>`
exposes it on this machine's tailnet name, and the printed link is `https://<name>.ts.net:<port>/#k=…`
(live video). It fetches the page once first, so the certificate is issued before you open it, and
removes the serve entry on Ctrl-C. It needs MagicDNS and **HTTPS Certificates** on the tailnet
(<https://login.tailscale.com/admin/dns>); without them it says so. If `tailscale serve` is refused for
your user, it tries `sudo -n tailscale serve` (passwordless sudo) and prints the command it ran;
otherwise run `sudo tailscale set --operator=$USER` once.

Behind a `tailscale serve` (or another proxy) you set up yourself on another port, the page answers
to this machine's tailnet names on any port; `--allow-host` names are compared without a port too. A
refused name gets `403` with the `Host` it saw and the `--allow-host` to add.

#### Share links: `view --share`, `--list`, `--stop`

**Ran on a Tapdance Cloud machine, in real browsers** ([STATUS.md](../STATUS.md) V-06). Not run on a
self-hosted host.

`--share` starts no local viewer. It prints a link, `https://<host>/view/#s=tdv_…`, to a page the
device's host serves itself, and returns at once. Whoever opens the link and presses **Open live view**
watches this session's device. The page is view only: no tap, no typing, no take over. Above the screen
it says "This is a test device. Do not type real passwords unless you own it."

| Flag | Meaning |
| --- | --- |
| `--share` | Make a link. Its secret is made on this computer and the host gets only its SHA-256. It is printed once and is not redacted, like the viewer link. |
| `--ttl <minutes>` | How long the link works, 1 to 240. Default 30. |
| `--viewers <n>` | How many browsers may open it, 1 to 3. Default 1: a second open is refused. A browser past the limit is told "This link has already been opened in the number of browsers it allows. Ask for a new one." |
| `--list` | This session's links that still work: id, expiry, how many browsers opened each, and each open's time and address. Never the secret. A stopped, expired or ended link leaves the list: run `--list` before `--stop` to see who opened it. |
| `--stop` | Revoke every link of this session's device. Open pages close at once. |

A link also ends when the lease is released or ends, when nobody opened it within 10 minutes, when this
computer's token for the host is revoked or expires, when the host's guard restarts, and when the
host's Simlock does not answer ten checks of the lease in a row. A lease holds at most 3 links that
still have a free place (a link every browser has opened does not count), and at most 3 browsers watch
one device at once. A link plays in one tab per browser, the one loaded last: a reload or a second tab takes
the stream over, and the older tab says "This link is already open in another tab." A second link to
the same host opened in the same browser replaces the first one's session, and the first tab stops
with "This tab stopped: another live view was opened in this browser." Links are for emulators and simulators, not for a physical phone's lease.

`--share`, `--list` and `--stop` do not go with each other or with `--host`, `--port`, `--allow-host`
and `--tailscale`. With `--json`, `--share` prints `url` and `share` (id, expiry, viewers).

It needs a host that serves its guard over `https://` under its own name, such as one set up with
`scripts/host-setup.sh --public-https`, and the owner's switch `allow.shareLinks`, which that mode
turns on unless the policy file already sets it ([policy file](security/device-only-mode.md#the-policy-file),
[what a link can and cannot do](security/threat-model.md#share-links-tapdance-view---share)).

| What you see | What happened | What to do |
| --- | --- | --- |
| `USAGE` "A share link is served by the device's host over https, and this session's device is reached at …" | The device is on this computer, or its host is reached over plain HTTP, a loopback name or address, or a private address (`10.x`, `192.168.x`, `100.64.x` and the like). A host name is accepted. Nothing was sent. | Run `tapdance view` and open its link yourself. |
| `NOT_SUPPORTED` "This host's guard does not have share links yet" | The host runs a Tapdance from before share links. | The host's owner updates Tapdance there and restarts the guard. |
| `NOT_SUPPORTED` "This host does not serve share links" | The address answered `404`, and not as a Tapdance guard does. | Check that this session's device is on a Tapdance host reached under its own `https://` name. |
| `FORBIDDEN` "Share links are for emulators and simulators, not for physical phones" | This session's device is a physical phone. | Run `tapdance view` and open its link yourself. |
| `FORBIDDEN` "Share links are off on this host (allow.shareLinks)" | The owner's switch is off. | The owner sets `allow.shareLinks` to `true` in `~/.tapdance/worker/policy.json` on the host and restarts the guard. |
| `FORBIDDEN` "… disabled by the local policy (streaming) …" or "Refused: this token is limited to …" | The host's policy, or this token's scopes, do not allow the live stream. | The owner allows `streaming`, or pairs a token that includes it. |
| `NO_CAPACITY` "This lease already has 3 share links that can still be opened …" or "This token has made 10 share links in the last hour …" | A limit was reached. | Run `tapdance view --stop`, or wait. |
| `PROVIDER_UNAVAILABLE` "The device's host sent an answer this Tapdance cannot read" or "… an answer that is too large" | The host's answer was not what a guard sends. Nothing from it was printed. | Check the host's Tapdance version; try again. |
| `NO_ACTIVE_LEASE` | This session holds no device. | Lease one first. |

## Self-hosting

These commands manage the bundled Simlock daemons on this machine: the [worker](glossary.md), the
guard and, for gateway mode, the gateway. For a remote agent, `host up` runs the worker and guard steps
for you ([`host up`](#host-up)). Gateway mode is advanced and has run on one Mac only, not across
machines ([gateway mode](deployment/gateway-mode.md)).

### `worker`

| Command | Meaning |
| --- | --- |
| `worker check [--android-only]` | Check this machine can run emulators/simulators: Node, Android SDK, images, AVDs, KVM, Xcode. Exit 10 if a KVM check fails. Changes nothing. |
| `worker install [--no-stream] [--ios-backend <agent-device\|axe>] [--service]` | Configure the bundled Simlock worker (agent-device on, pointing at the bundled agent-device; stream and input on unless `--no-stream`), restart it, and print the host checks. `--ios-backend axe` also sets Simlock's `drivers.ios.deviceSet` to `default` and `ios.uiBackend: "axe"` in `~/.tapdance/config.json`. `--service` installs a launchd / systemd `--user` login service. Refused on Windows. |
| `worker login --accept-gateway-exec --gateway <url> [--label <name>] [--token-stdin] [--no-viewer]` | Join a gateway. `--accept-gateway-exec` is required: without it the command refuses with `FORBIDDEN`, because a joined gateway, and every agent token it issues, can run programs on this machine (Simlock's exec; `simctl spawn` starts any program). Pass it only on a machine you dedicate to being a worker. The worker dials out over an authenticated WebSocket; no inbound port is opened. The URL must be `wss://`, or `ws://` to a private address (loopback, RFC 1918, Tailscale 100.64/10 or `*.ts.net`); `http(s)://` is converted. The join token comes from `TAPDANCE_WORKER_TOKEN`, else stdin when piped (`--token-stdin` documents that), else a hidden prompt. `--no-viewer` leaves stream and input off. |
| `worker logout` | Leave the gateway, turn the worker's own HTTP API back on, restart. Revoke the join token on the gateway afterwards. |
| `worker guard start [--allow-admin-account]` / `pair --label <name> [--days <n>] [--scope <areas>]` / `tokens` / `revoke <id\|all>` / `policy` / `audit [-n, --lines <n>]` | Device-only mode (verified on one Mac with a real simulator, and over Tailscale in the field runs with a Mac, a Google Cloud N2 VM and a rented Mac mini as hosts; the dedicated-account script is untested). A local server in front of the Simlock worker that the agent's machine reaches instead of the worker, enforcing a policy file on the host. `pair` must run in a terminal on the host (unless `TAPDANCE_GUARD_PAIR_NONINTERACTIVE` is set) and prints a token once. See [device-only mode](security/device-only-mode.md). |
| `worker guard policy --max-sessions <n>` | Set `limits.maxSessions`, how many leases remote clients may hold through the guard at once: a whole number from 1 to 16 (default 1; anything else exits 2). Writes the policy file (its mode is kept as it was; Tapdance makes the file with mode 600) and prints the old and the new value; `--json` adds `maxSessions` (`from`, `to`) and `appliesAt: "guard-start"` to the `path` and `policy` that `worker guard policy` prints, and with the limit above 1 `sharedHost`, the line the text output also prints: the devices of every session share the host and its account, where the guard does not keep them apart. It starts and restarts nothing: a guard reads its policy when it starts, so a running guard keeps its limit until it is restarted (`worker guard uninstall`, then `worker guard install`), when no lease is running. Run on the host; no guard route changes the limit. See [several sessions at once](security/device-only-mode.md#several-sessions-at-once). Unit-tested, and run once on a Mac before a guard was started there with the limit at 2 ([evidence](testing/evidence/2026-12-28-guard-two-sessions.md)). |
| `worker guard trust --hash-stdin --label <name> [--days <n>]` | Trust a token made on another machine by its hash, so the secret never reaches this one. Reads the SHA-256 of the whole secret (`tdg_` prefix included, 64 hex characters) from standard input, never from the command line. The lifetime defaults to and is capped at the policy's `limits.tokenDays`, as with `pair`. Trusting a hash that is already active changes nothing and exits 0 (`--json` prints `"added": false`); a malformed hash exits 2; a hash of a revoked or expired token stays refused (exit 5). `tokens` and `revoke` list and revoke it like a paired token. `scripts/host-setup.sh --public-https` runs it from instance metadata ([one-command host](deployment/one-command-host.md#public-https-instead-of-tailscale)). Unit-tested only. |
| `worker guard install [--allow-admin-account] [--keep-awake]` / `worker guard uninstall` | Keep the guard running as a login service of this account: a LaunchAgent `dev.tapdance.guard` (`~/Library/LaunchAgents/dev.tapdance.guard.plist`, RunAtLoad + KeepAlive, log `~/Library/Logs/tapdance-guard.log`) on macOS, or `~/.config/systemd/user/tapdance-guard.service` (`Restart=on-failure`, log `~/.tapdance/worker/guard.log`, moved to `guard.log.1` at 5 MB when the service is installed; the user journal is not always kept on cloud VMs) on Linux. Same refusals as `guard start`, and refused while a `guard start` in a terminal holds the port; an unchanged running service is left alone. `--allow-admin-account` is passed on to `guard start`; `--keep-awake` runs it under `caffeinate -i` on macOS (no effect on Linux). Exit 4 if the guard does not answer within 20 s. `uninstall` stops it and removes the file; tokens and policy stay. Refused on Windows (`NOT_SUPPORTED`). `host up` installs the guard this way: it ran on a Google Cloud N2 VM (systemd) and a rented Mac mini (LaunchAgent), and the guard came back after a restart of each. See [device-only mode](security/device-only-mode.md#keep-the-guard-running). |
| `worker cleanup` | Release device claims left behind by agent-device processes that have gone (a worker restart, the machine going offline mid-lease). Such a claim blocks the next lease of that emulator with "owned by session …". Only claims whose owner process is provably dead are touched; an unfinished screen recording of such a session is set aside (renamed `*.abandoned-<time>`) so its claim can go. `worker start`/`restart` and the worker guard (before each lease) do this on their own. |
| `worker start` / `stop` / `status` / `restart [--force]` | Start, stop, show, or restart the worker daemon. `status --json` returns Simlock's JSON. `restart` ends agent-device sessions on the worker. While a lease runs it is refused (`DEVICE_UNAVAILABLE`); `--force` ends the running leases first, then restarts. `start` and `restart` check the worker's login service first: when it starts another Simlock than this Tapdance ships (after `git pull && pnpm install` with a new Simlock patch, pnpm puts it in a new `simlock@…_patch_hash=…` folder, and the unit or plist still names the old one) or a Node or Simlock that is gone, they install it again (Simlock's `daemon install`: rewrites `~/.config/systemd/user/com.callstack.simlock.worker.service` or `~/Library/LaunchAgents/com.callstack.simlock.worker.plist` and reloads systemd/launchd) instead of starting the old one, and say so. Simlock's config, including the warm-spare settings, is not touched, and its device records are checked with `doctor --fix`, never reset, so learned spares are kept. On Linux, before that install, they set up the user manager (linger, its bus; this works over a non-interactive `ssh … --command`) and check that `systemctl --user` answers; when it does not they stop with exit 10 and change nothing. If the install still fails, the worker is started without the service, the error says the login service is now missing and to run `tapdance worker install --service`, and the exit code is 10 (`HOST_CHECK_FAILED`); `start`, `restart` and `host status` then warn until a login service is installed again. |
| `worker logs [-n, --lines <n>] [--contains <text>] [--since <when>]` | Print the worker daemon's log, read from Simlock's `daemon.log` (and `daemon.log.1`, where Simlock moves it at 5 MB): the last 100 lines by default, up to 5000 with `-n`; with a filter, the last `n` matching lines. `--contains` keeps lines containing the text (case-insensitive, like `tapdance logs`); `--since` keeps lines from the last `30s`, `10m`, `2h` or `1d`, or since an ISO time. For example `tapdance worker logs --contains "Discovered driver"` finds the lines Simlock logs at its start for the platforms it serves, however many lines came after them. `--json` returns `{ path, lines }`. |

**Security.** Joining gives the gateway operator rights on this machine's devices: whoever controls the
gateway or holds an operator token for it can lease any device here, install runtimes and read the
worker's configuration. Agents with gateway tokens can run commands on this machine as the user who runs
the worker daemon. While joined, this machine's own HTTP API is off, so local agents must use the
gateway too (`tapdance init --mode self-hosted --endpoint …`). On a Mac laptop, keep it awake while
agents work (`caffeinate -is`); sleep takes the worker offline.

### `gateway`

| Command | Meaning |
| --- | --- |
| `gateway setup [--worker-label <name>] [--agent-label <name>] [--public-url <url>] [--no-configure-here]` | Start a Simlock gateway on this machine (listening on `127.0.0.1:4700`), enable agent-device, stream and input, and mint a worker join token, an agent token and an operator token. Unless `--no-configure-here`, it writes `provider: "self-hosted"`, `endpoint: "http://127.0.0.1:4700"` to `~/.tapdance/config.json` and saves the agent and operator tokens to `~/.tapdance/credentials.json`. Prints the worker join token once and the next steps (Caddy or `tailscale serve` for TLS). Defaults: `worker-1`, `tapdance-agent`. |
| `gateway token --role <worker\|agent\|operator> --label <name>` | Mint one more token on this machine's gateway and print it once. |
| `gateway status` | Show the gateway's workers (`simlock --gateway worker list`). |

A gateway needs no KVM, so an ordinary VPS works. It has no TLS of its own: put a TLS proxy in front of
it or keep it on a private network such as Tailscale. Never commit tokens.

### `simlock`

```text
tapdance simlock -- <simlock arguments>
```

Runs the Simlock 0.12.0 CLI bundled with Tapdance, for operators. Put `--` before Simlock's own options
(`tapdance simlock -- --version`), or Tapdance parses them itself. Agents should not need it.

## Hosting

One command per side for [device-only mode](glossary.md): `host up` on the Mac or Linux machine that
runs the devices (the host), `connect` on the machine where the agent runs. Full guide:
[one-command host](deployment/one-command-host.md).

Proven, each pair over Tailscale (agent's machine → host): a Linux VPS → the owner's Mac
([evidence](testing/evidence/2026-11-02-vps-field-runs.md)); a Mac and a Linux VPS → a Google Cloud N2
VM ([Mac](testing/evidence/2026-11-03-gcp-n2-android.md), [VPS](testing/evidence/2026-11-03-vps-n2-android.md));
a Mac and a Linux VPS → a rented Scaleway Mac mini set up over ssh
([Mac](testing/evidence/2026-11-06-rented-mac-ios.md), [VPS](testing/evidence/2026-11-07-vps-rented-mac-ios.md));
one Linux VPS → two connect targets at once, an N2 host for Android and a rented Mac for iOS
([evidence](testing/evidence/2026-11-07-two-hosts-android-ios.md)). Unit-tested only: `host pause`,
`host resume` and `host down --all`.

### `host`

| Command | Meaning |
| --- | --- |
| `host up [options]` | Set this machine up as a host, in eight steps. See [`host up`](#host-up) below. |
| `host status` | Each step's state on this machine (prerequisites, account, worker, guard service, cost guard, pairings, Tailscale) and the endpoint. The prerequisites row says `ios needs a Mac` on Linux, and when the Android SDK is not found from this shell it says so (it also looks in `~/Android/Sdk`, so a command over ssh without a login profile still finds what `host-setup.sh` installed). The worker row reads Simlock's RAM budget from `capacity.ramBudget`. The cost guard row shows the idle stop and uptime cap, how long the host has been idle and when it will power off (`idle 1 min, powers off in about 9 min (around 15:43 UTC)`; the guard checks once a minute and the shutdown takes a minute or two more), and fails when sudo does not allow the stop command. On a detected cloud VM a `cloud VM` row says what still bills and links the tear-down steps. When builds with `--git-auth gh` or installs from CI are on, a `gh` row says whether `gh auth status` works (`host up` warns when it does not). |
| `host pause` | Stop hosting for now and keep the pairing: removes the guard's login service (and its `caffeinate`), turns off `tailscale serve`, ends the worker's leases, shuts down the emulators and simulators it created, stops the worker and removes its login service, so nothing starts at your next login. Records how the guard ran in `~/.tapdance/worker/paused.json`. The VPS cannot reach this machine until `resume`. |
| `host resume [--allow-admin-account] [--keep-awake]` | Start hosting again the way it ran before `pause` (the flags are remembered from `pause`; pass them when no pause was recorded, or use `host up` after `host down`). It checks the account before starting anything: reinstalls the worker's and the guard's login services (with `--allow-admin-account` / `--keep-awake` as before), resets stale device records, serves the guard on Tailscale again, and says whether the pairing token is still valid (if not: `host up --repair`, then `host token`). |
| `host warm <android=N,ios=M> [--now]` | Set how many booted spare devices the worker keeps, without re-running `host up`. Simlock reads this at start and a restart ends running leases, so it saves the setting and restarts the worker only when nothing is leased; otherwise it says it applies at the next `worker restart`. `--now` restarts anyway (ending running leases). |
| `host warm default [--now]` | Back to Simlock's default: no warm spare (Simlock 0.12.0 ships its warm pool off and calls it deprecated; 0.6.0 kept one booted spare of each device kind a lease used). Removes the `warmPool.enabled` and `warmPool.reserveRunning.*` keys `host warm` wrote to `~/.simlock/config.json` and restarts like `host warm`. |
| `host warm` | Show the warm-spare setting (Simlock's default, set by `host warm`, or off) and the spares the worker keeps now, with how many are ready. |
| `host builds enable --repo <url>… [--git-auth gh\|deploy-key\|none] [--protected-ref <branch>]… [--timeout-minutes <n>] [--gradle-idle-minutes <n>] [--no-check] [--allow-admin-account]` / `host builds disable [--repo <url>]…` / `host builds status [--check]` / `host builds key [--repo <url>] [--remove]` | Let the agent build apps on this machine from allow-listed git repositories ([host builds](guides/host-builds.md)). Off by default. `enable` adds to the allow-list and sets `--git-auth` for every repository on it, then checks that this machine can read each `--repo` with that auth (`git ls-remote <url> HEAD` with the same key or `gh`) and prints a warning with the fix when it cannot; `--no-check` skips that, for offline setup. `--gradle-idle-minutes` sets how long an idle Gradle and Kotlin daemon of an Android build stays alive (default 10; 0 builds with `--no-daemon`). `disable` turns builds off and keeps the list; `disable --repo <url>` removes that URL from the list and leaves builds on (the ssh and https URLs of a repository are separate entries). `key` creates a read-only deploy key and prints its public half and fingerprint; with `--repo` the key is for that repository only and its ssh builds use it whatever `--git-auth` says (GitHub accepts a deploy key on one repository). `key --remove` deletes the key (with `--repo`, that repository's; without, the shared one) and prints its fingerprint so you delete it on GitHub too. `status` lists each repository with its deploy key (`not used (https)` next to an https URL) and number of build files; `--check` adds whether this machine can read it. Output keeps the repository's case as you typed it. `enable` and `disable` restart the guard when no lease is running. See [private repositories](guides/private-repositories.md). |
| `host builds files add --repo <url> <path-in-repo> [--from <file>]` / `host builds files list [--repo <url>]` / `host builds files remove --repo <url> <path-in-repo>` | Build files: config a repository keeps out of git (`google-services.json`, `local.properties`, `.env`), copied into the checkout before each build of that repository and removed after it. `add` reads `--from` or stdin (at most 1 MB, 50 files per repository) and refuses absolute paths, `..`, `.git` and `.gitmodules`; `list` shows path, size and the start of the sha256, never the content. Owner-only: no guard route or MCP tool reads or writes them. |
| `host artifacts enable --repo <owner/repo>… [--branch <name>]… [--max-mb <n>] [--no-check]` / `host artifacts disable [--repo <owner/repo>]…` / `host artifacts status [--check]` | Let the agent install apps your CI built (`app install --from-ci`: Android APKs, iOS simulator `.app`s): this machine downloads the GitHub Actions artifact with its own `gh` login (use a fine-grained, read-only token: Actions: read, Contents: read) and installs it on the agent's lease (an APK on Android, a simulator `.app` on iOS). Off by default (`allow.artifacts` and `artifacts` in the guard policy). `--branch` limits installs to runs on those branches (it replaces the list); forks' runs are never used. `--max-mb` caps the artifact and APK size (default 512). `enable` then checks that `gh` can read each `--repo` and list its Actions artifacts and warns with the fix when it cannot (`--no-check` skips it). `disable --repo` removes repositories from the list and leaves installs from CI on. `status` shows the allow-list, the download cache (newest 3 per repository) and whether `gh` is signed in; `--check` also tries each repository. `enable` and `disable` restart the guard when no lease is running. Ran for Android on a Google Cloud N2 host ([evidence](testing/evidence/2026-11-03-gcp-n2-android.md)); iOS is unit-tested only. |
| `host gh-login` | Logs this machine's `gh` in to github.com with a token it reads with echo off at the terminal (or from stdin: `tapdance host gh-login < token-file`), for builds with `--git-auth gh` and installs from CI. The token goes to `gh auth login --with-token` on stdin and is never printed; `gh auth login --with-token` alone echoes a pasted token over `ssh -t`. Then it runs `gh auth status`. Ran on a rented Mac mini with the token piped over ssh stdin; `host status` then showed `gh` ok ([evidence](testing/evidence/2026-11-07-vps-rented-mac-ios.md)). |
| `host token [--label <name>] [--copy \| --show]` | Hand the pairing token over: copies it to the clipboard (`pbcopy`, `wl-copy`/`xclip`/`xsel`) by default (over ssh it refuses with `USAGE`, since the clipboard would be the host's: `scp` the file or use `--show`); `--show` prints it once with a warning. Prints a 6-character fingerprint (SHA-256) that `connect` prints too, so both sides can check they hold the same token without showing it. `host up` also offers to copy it at the end. |
| `host down [--revoke] [--all] [-y, --yes]` | Remove the guard service and `tailscale serve` for the guard's port, after a confirmation (`--yes` skips it; required without a terminal). `--revoke` also revokes every guard token and deletes the pairing token files. `--all` is everything: `--revoke`, plus end the worker's leases, shut down the devices it created, stop it and remove its login service. Without `--all` the worker keeps running. To come back later without re-pairing, use `host pause` / `host resume` instead. |

### `host up`

```text
tapdance host up [--label <name>] [--allow-admin-account] [--no-tailscale] [--keep-awake] [--tailscale-ssh]
                 [--repair] [--skip-self-test] [--warm android=N,ios=M] [--scope <areas>]
                 [--idle-stop <minutes|off>] [--max-uptime <hours|off>] [-y, --yes]
```

Sets this Mac or Linux machine up as a host for an agent on another machine. Name the pairing after the
agent's machine: `tapdance host up --label my-vps`. Refused on Windows (`NOT_SUPPORTED`).

It runs eight steps and prints each one's name. A failed step prints the step, the command, the tail of
its output and a fix, and exits with the error's code.

1. **Prerequisites.** The `worker check` checks, a JDK check and, on Linux, cloud-VM detection. It
   installs nothing; it prints the install commands.
2. **Account.** Refuses root, a worker that joined a gateway, and an administrator account. On an admin
   account it stops and prints the exact command to run again with `--allow-admin-account`.
3. **Worker.** Runs `worker install --service`. On Linux without a display it also sets headless
   emulators with the `swiftshader_indirect` GPU mode. On a re-run a worker that already runs with the
   guard service is left alone, with one exception: a login service that still starts another Simlock
   than this Tapdance's (after an update) is installed again, with a worker restart, when no lease runs;
   while a lease runs it only warns.
4. **Guard service.** Runs `worker guard install`.
5. **Pairing.** Issues a [pairing token](glossary.md) named with `--label`. Without `--label`, the
   host's only active pairing is kept (so `host up --idle-stop 10` never pairs a new machine); with no
   pairing, the label is this machine's hostname; with several pairings, `--label` is required. You
   approve the pairing at the terminal, or with `--yes`. A run that would need approval without a
   terminal is refused before any step changes anything, and names the pairing the host already has.
   The token is written to `~/.tapdance/worker/pairing-<label>.token` (mode 600) and never printed. A
   valid token file is kept; `--repair` revokes it and issues a new one.
6. **Tailscale.** Runs `tailscale serve --bg --https=4720 http://127.0.0.1:4720` and prints the
   MagicDNS endpoint. When the tailnet has no HTTPS Certificates, the guard is served over plain
   `http://` inside the tailnet instead, with a warning that recommends turning them on. When
   Tailscale is missing or logged out, or with `--no-tailscale`, the endpoint stays on loopback and
   it prints what to do.
7. **Self-test.** Through the guard with the new token: list devices, lease Android (or else iOS),
   take a screenshot, release. `--skip-self-test` keeps only the device list.
8. **Summary.** The `TAPDANCE HOST READY` block with the `tapdance connect` line to run on the agent's
   machine, a security note on what the token allows (the iOS simulator sentence on macOS only), and on
   Tailscale a suggested ACL. Then it offers to copy the token to the clipboard. On Linux without a
   display or a clipboard tool, and over ssh, it points at the token file and `host token --show`
   instead: copy the file with `scp`.

| Option | Meaning |
| --- | --- |
| `--label <name>` | The pairing's name: the agent's machine, for example `my-vps`. |
| `--allow-admin-account` | Run the guard from an administrator account (not recommended). |
| `--no-tailscale` | Do not expose the guard with `tailscale serve`; the endpoint stays on loopback. |
| `--keep-awake` | macOS: run the guard under `caffeinate -i` so idle sleep does not take it offline. |
| `--tailscale-ssh` | Also run `tailscale set --ssh`, so tailnet machines can `ssh <user>@<name>` without copying keys. Who may connect is the tailnet policy's `ssh` section; a shell this way is outside the guard. A refusal only warns, naming `sudo tailscale set --ssh` or, with the Tailscale app on macOS, that it needs the open-source `tailscaled`. Ran on an N2 host: it turned Tailscale SSH on and printed the policy warning; a login through it was not completed ([evidence](testing/evidence/2026-11-07-two-hosts-android-ios.md)). |
| `--repair` | Revoke the pairing with this label and issue a new token. |
| `--skip-self-test` | Do not lease a device through the guard at the end. |
| `--warm android=N,ios=M` | Booted spare devices to keep ready (0 frees the memory). Default: Simlock keeps none. Later, change it with [`host warm`](#host). |
| `--scope <areas>` | Limit a newly issued pairing token to these policy areas, for example `interaction,inspection,screenshots` (see [threat model](security/threat-model.md)). |
| `--idle-stop <minutes\|off>` | Linux cloud VMs: power the machine off after this many minutes with no lease, guard request or build. Default 30 on a detected cloud VM, off elsewhere. Refused on macOS. |
| `--max-uptime <hours\|off>` | Linux cloud VMs: after this many hours up, take no new leases and power off when the last one ends. Default off. Refused on macOS. |
| `-y, --yes` | Approve the pairing without a prompt (you are at this machine). |

**Cost guard.** `--idle-stop` and `--max-uptime` are stored as `hostStop` in the guard policy. The stop
command is fixed (`sudo -n /usr/bin/systemctl poweroff`); when sudo does not allow it, `host up` prints
the one sudoers rule to add. A changed setting restarts an idle guard, and the ready block shows it on a
`cost guard:` line ([cost guardrails](deployment/google-cloud-n2.md#cost-guardrails)). On a detected
cloud VM the block adds a `cloud VM:` line: the VM bills while running, its disk bills even when
stopped, and it says where to read how to delete it ([tear down](deployment/google-cloud-n2.md#tear-down)
on Google Cloud, otherwise [the overview](deployment/self-hosted-overview.md#when-you-are-done-with-a-rented-machine)).
For a short-lived test host, pass `--idle-stop off` with Terraform's ephemeral mode
([field test](testing/field-test-cloud-android.md)).

### `connect`

```text
tapdance connect <endpoint> [--name <name>] [--platform <android|ios>...] < pairing-<label>.token
tapdance connect --list
tapdance disconnect <name|endpoint>
```

On the agent's machine (macOS or Linux; Windows expected to work, not tested): first checks that `<endpoint>/v1/healthz` answers
(two tries, 15 s each) and saves nothing if it does not; an `http://` address that the guard now serves
over HTTPS fails with the `https://` command to use. Then it reads the guard token from stdin (or a hidden
prompt; never from argv), adds the host as a **connect target** in `~/.tapdance/config.json` (`provider:
"self-hosted"`, `targets`; other keys kept), saves the token to `~/.tapdance/credentials.json` (mode 600)
under the endpoint's origin, runs `doctor` without host checks, and prints MCP setup for Claude Code, Codex
and Cursor (`tapdance mcp`, or absolute Node.js and CLI paths when `tapdance` is not on `PATH`). Warns when
the current directory's `tapdance.config.json` or `TAPDANCE_ENDPOINT` overrides the endpoint. Exit 10 when
a check fails. Plain `http://` is accepted only for private addresses.

Run it once per host, for example an Android host and a Mac: each becomes a target. See
[Android and iOS from one agent](guides/android-and-ios.md).

#### Routing

A lease goes to the first connect target, in the order they were added, that serves the platform and
answers. A host that is down is skipped fast with `PROVIDER_UNREACHABLE`. `device lease --target <name>`
(MCP: `lease_device` `target`) picks one.

The details:

- "Serves the platform" also means the `--device` model and a plain `--os` version, when given. A target
  set with `connect --platform`, or with no capacity for the platform, is skipped. Another platform is
  never leased instead.
- A target that does not answer within 5 s is skipped for another host of the same platform. When none
  is left, the lease fails at once with `PROVIDER_UNREACHABLE` (retryable), naming that host and the
  targets that are up.
- Among the targets that fit, one with a free slot or a warm spare is preferred; when all are full, the
  request waits on the first. (Unit-tested only.)
- Every later call about a lease (install, UI, screenshots, logs, release …) goes to the host that
  granted it, with that host's token only.

Proven with an N2 host and a rented Mac: routing by platform and by `--target`, and a stopped host
reported in under 1 s ([evidence](testing/evidence/2026-11-07-two-hosts-android-ios.md)).

#### Options and updates

| Option | Meaning |
| --- | --- |
| `--name <name>` | The target's name (lower-case letters, digits, dashes; at most 32). Default: the host's first DNS label (`n2-host` for `https://n2-host.tail1234.ts.net`), with `-2`, `-3` … when taken. |
| `--platform <platform...>` | Route only these platforms to this host (`--platform android`, or `android,ios`). Default: whatever the host serves, read from it at lease time. `--platform any` clears an earlier limit. |
| `--list` | Print the targets in routing order with their platforms and whether a token is saved (its fingerprint, never the token). Changes nothing. |

Connecting an endpoint that is already a target (same origin) updates it: its address, its token, and
its name or platforms when given. `--name` with the name of an existing target and a new endpoint moves
that target to the new address (for example from an SSH tunnel to its tailnet name): it keeps its place in
the routing order and its platforms, gets the new token, and the token saved for its old address is
removed. When the endpoint is already a different target, `connect` refuses and names
`tapdance disconnect` for the one to remove. An older configuration with a single `endpoint` keeps working as it
is; the next `connect` turns it into the first target and moves its token to the per-origin map.

`tapdance disconnect <name|endpoint>` removes a target and its saved token. A lease still held on that
host ends there at its time limit; `tapdance device release` in that session drops the record on this
machine (the release cannot reach the host any more). The host revokes this machine's pairing with
`tapdance worker guard revoke <id>` (`tapdance worker guard tokens` lists the ids and labels).

When the pairing token expires or is revoked, calls fail with `AUTH_FAILED`. The host's owner issues a
new one (`tapdance host up --label <name> --repair`), and you run `tapdance connect` again with the new
token file.

### `machine`

```text
tapdance machine create --cloud gcp|scaleway [--name <name>] [--project <id>] [--zone <zone>] [--type <type>]
                        [--disk-gb <gb>] [--idle-stop <minutes|off>] [--max-hours <hours|off>] [--keep]
                        [--label <name>] [--tailscale-key] [--setup-ref <ref>] [--server-id <id|name>] [--new]
                        [--verbose] [-y, --yes] [-- <host-setup.sh options>]
tapdance machine list [--project <id>]
tapdance machine stop <name>
tapdance machine start <name>
tapdance machine destroy <name>
tapdance machine auto
tapdance machine auto on --platform android [--cloud gcp] [--name <name>] [--project <id>] [--zone <zone>] [--type <type>]
                         [--idle-stop <minutes|off>] [--max-hours <hours|off>] [--delete-after-days <days>] [-y, --yes]
tapdance machine auto on --platform ios --accept-mac-day [--cloud scaleway] [--name <name>] [--project <id>] [--zone <zone>]
                         [--type <type>] [-y, --yes]
tapdance machine auto off [--platform android|ios]
```

On the agent's machine: makes a host in **your own** cloud account, with your own logged-in cloud CLI,
and connects this computer to it. Android runs on a Google Cloud N2 VM (`--cloud gcp`, with
[gcloud](https://cloud.google.com/sdk/docs/install)); iOS runs on a Scaleway Mac mini
(`--cloud scaleway`, with the [scw CLI](https://www.scaleway.com/en/docs/scaleway-cli/quickstart/)).
There is no Tapdance account and no server of ours: you pay Google or Scaleway directly. Tapdance never
asks for, reads, prints or stores your cloud credentials; it runs `gcloud` and `scw` as you. This
computer must already be in a [Tailscale](https://tailscale.com) network (tailnet).

**`create`** checks that the cloud CLI is installed and logged in (and says how to log in if not), on Google Cloud
that billing is on for the project (and how to link a billing account if not), shows
what it will create and what it costs, and asks for confirmation (`--yes` skips it, for scripts). Then it
runs these steps, printing each one and the time it took:

| `--cloud gcp` (Android) | `--cloud scaleway` (iOS) |
| --- | --- |
| 1. Turn on the Compute Engine, IAP and OS Login APIs | 1. Make an ssh key for this Mac (in `~/.tapdance/machines/<name>/`) and add it to your Scaleway project |
| 2. A network `tapdance-<name>` with one subnet and one firewall rule that lets only Google's IAP SSH range (`35.235.240.0/20`) in | 2. Rent the Mac mini `tapdance-<name>` (no commitment) and schedule it for automatic deletion at the 24-hour mark |
| 3. The VM `tapdance-<name>`: `n2-standard-4`, nested virtualization, Ubuntu 24.04, 64 GB `pd-balanced`, no service account, OS Login, Shielded VM, a stop after `--max-hours` per start | 3. Wait for Scaleway to install macOS |
| 4. Wait until it answers over IAP SSH | 4. Automatic login (`macos-auto-login.sh --password-stdin`), a restart, and a check that the login session is there |
| 5. Copy `host-setup.sh` to it and run it with `--yes --tapdance-version <this CLI's version>`: Android SDK, emulator, image, Tailscale, `tapdance-cli` from npm, `host up` (pairing, `tailscale serve`, self-test) | 5. Copy `host-setup.sh` to it and run it with `--ios-only --yes --allow-admin-account --tapdance-version <version>`: Xcode's first launch, an iOS runtime, Tailscale, Tapdance, `host up`; on the 8 GB M1-M also `--warm android=0,ios=0` |
| 6. Read the endpoint (`host status --json`) and the pairing token over ssh, and run `tapdance connect --name <name> --platform android` with the token on stdin | 6. The same over ssh, with `--platform ios` |

If a step fails, it says which one and why, and the same command run again continues at that step
(the record in `~/.tapdance/machines/<name>/machine.json` says which steps are done). `tapdance machine
destroy <name>` removes whatever was created so far. The machine's setup output goes to
`~/.tapdance/machines/<name>/setup.log`; `--verbose` also shows every line of it.

| Option | Meaning |
| --- | --- |
| `--cloud <gcp\|scaleway>` | Required. `gcp`: Android on a Google Cloud N2 VM. `scaleway`: iOS on a Scaleway Mac mini. |
| `--name <name>` | The machine's name (1-20 lower-case letters, digits, dashes), also its connect target. Default `android` for gcp, `ios` for scaleway. Refused when this computer already has a connect target of that name that `machine` did not make. |
| `--project <id>` | The Google Cloud project (default: `gcloud config get-value project`) or Scaleway project id (default: scw's). Use a project of its own for Tapdance if you can. |
| `--zone <zone>` | gcp: default gcloud's `compute/zone`, else `us-central1-a`. scaleway: default the first Mac zone (`fr-par-1`, `fr-par-3`) with the offer in stock. Every Mac zone is asked by name: `scw`'s `zone=all` does not list Macs in `fr-par-1`. |
| `--type <type>` | gcp: the machine type (default `n2-standard-4`; N2 only, since nested virtualization needs Intel). scaleway: the Mac mini offer; default the cheapest offer in stock in any Mac zone (M1-M has 8 GB and holds one simulator at a time; M2-M and up have 16 GB or more). Out of stock everywhere: `NO_CAPACITY`, naming what is in stock. |
| `--server-id <id\|name>` | scaleway: set up a Mac mini you already rented (its id or name from the console, any Mac zone) instead of renting one. Nothing is rented, no key is added to your project and the deletion schedule is left as it is; if the Mac does not accept Tapdance's ssh key, it is added with one password login (the password from Scaleway's API reaches ssh through a throwaway `SSH_ASKPASS` helper, never on a command line or in a file). `destroy` later deletes that Mac, or schedules its deletion inside its first 24 hours. Without `--server-id`, `create` looks for a Mac already in your project first: in a terminal it asks whether to use it; in a script, or with several, it stops and names them instead of renting another day. |
| `--new` | scaleway: rent a new Mac mini even when your project already has one. |
| `--disk-gb <gb>` | gcp: boot disk size, 32-500 (default 64). |
| `--idle-stop <minutes\|off>` | gcp: the host powers the VM off after this many minutes without a lease, request or build (default 30). Passed to `host up --idle-stop`. |
| `--max-hours <hours\|off>` | gcp: Compute Engine stops the VM at the latest this many hours after each start, even if Tapdance cannot (default 8; `--max-run-duration` with `STOP`). |
| `--keep` | scaleway: do not schedule automatic deletion; the Mac bills until `machine destroy`. |
| `--label <name>` | The pairing's name on the machine (default: this computer's host name). |
| `--tailscale-key` | Join the tailnet with a pre-approved [auth key](https://tailscale.com/kb/1085/auth-keys) instead of a login link. Read with echo off at the terminal, or from stdin (`--yes --tailscale-key < key-file`). It goes to the machine on ssh's stdin and from there to `tailscale up --auth-key=file:` through a mode-600 file deleted right after; never in an argument, a log or a file of Tapdance's. For gcp do not use an ephemeral key: Tailscale removes an ephemeral node while the VM is stopped. Without this option the machine prints a login link, which `create` shows: open it and approve the machine. |
| `--setup-ref <ref>` | Build Tapdance on the machine from this git ref (for a branch under test). Default: install `tapdance-cli` from npm at this CLI's version (`host-setup.sh --tapdance-version`). |
| `--verbose` | Show every line of the machine's setup. |
| `-y, --yes` | Do not ask for confirmation. |
| `-- <options>` | Extra options for `host-setup.sh` on the machine, e.g. `-- --with-gh --android-build-sdk` or `-- --play-store`. |

**What it creates, and how it is found again.** Every resource is named `tapdance-<name>`. On Google
Cloud the VM carries the labels `tapdance-machine=<name>` and `created-by=tapdance`, and the network,
subnet and firewall rule say `tapdance-machine=<name>` in their description (they take no labels).
Scaleway's Apple silicon servers take no tags: Tapdance's Mac is the one named `tapdance-<name>` whose
id this computer recorded. `list` and `destroy` act on nothing else in your account. The Compute
Engine, IAP and OS Login APIs stay on after destroy (they cost nothing).

**The Scaleway Mac's password.** The rented Mac's only account is an administrator whose password
Scaleway's API returns. `create` reads it with your scw login into memory and sends it to the Mac over
ssh's stdin, twice: for automatic login, and for a `NOPASSWD` sudo rule
(`/etc/sudoers.d/tapdance-setup`, checked with `visudo`) that lets the unattended setup use sudo and is
removed at the end of the setup step, also when it fails. The password is never printed, logged,
put in an argument or stored by Tapdance; `/etc/kcpassword` (automatic login) holds it obfuscated, as
on any Mac with automatic login.

**`list`** shows the machines this computer made, with their cloud, type, state from the cloud, age,
the rate now and an estimated cost so far from list prices (excluding VAT): for Google Cloud an upper
bound that counts the whole age as running time plus the disk, since Compute Engine does not report
earlier stops; for Scaleway the hours since creation, at least 24. `--project` also looks in a Google
Cloud project for Tapdance's VMs made from another computer. Your cloud's billing page is the final
word.

**`stop` / `start`** (gcp): stop the VM, which then bills only its disk, or start it; Tailscale, the
worker and the guard come back by themselves in about a minute. The VM also stops itself when idle
(`--idle-stop`). A Scaleway Mac mini cannot be stopped to save money: it bills by the hour until it is
deleted, also while switched off, and cannot be deleted in its first 24 hours, so both commands refuse
with `NOT_SUPPORTED` and say so.

**`destroy`** always asks you at a terminal first: it takes no `--yes`, and with no terminal (an agent, a script) it refuses. If a create of that machine is still running, it stops it first (and refuses, destroying nothing, if it does not stop within 30 s). Then it logs the machine out of Tailscale (Tailscale
still lists it as offline: delete it under **Machines** in the admin console; when the VM is stopped
it cannot log out, and `destroy` names the node to delete), removes the connect target and its token, deletes the VM with its disk, the firewall rule,
subnet and network (gcp) or the Mac mini and its ssh key (scaleway), and then checks for leftovers:
the same kinds as `infrastructure/scripts/gcp-leftovers.sh` and `scaleway-leftovers.sh`, split into
**this machine's** (must be none: it says "Nothing billable left from this machine") and **other billable
resources** in the project or account (another machine, or things Tapdance did not make), which it lists and never touches. Exit 1
when something of the machine is left or could not be checked. A Scaleway Mac in its first 24 hours
cannot be deleted: `destroy` schedules its deletion, says when, and keeps the record so `list` shows
it until it is gone.

#### `machine auto`

Auto mode: when your agent asks for a phone (`device lease`, MCP `lease_device`) and no machine for
that platform answers, this computer brings one up with your own `gcloud` or `scw`, the same code as
`create` and `start`. Nothing of ours runs anywhere: it happens in the CLI or MCP server on this
computer. The setting is in `~/.tapdance/machines/auto.json` (mode 600), never in a project's
`tapdance.config.json`, so a repository cannot make you spend money.

- **It creates only when no host serves the platform:** no connect target for it and no local worker.
  Any other failure reaches the agent unchanged and creates nothing: an unknown model, a missing
  runtime, a device in use, or another host for the platform being down.
- **No host serves the platform:** it starts `tapdance machine create … --yes` in the background
  (output in `~/.tapdance/machines/<name>/auto-create.log`) and the lease fails at once with
  `PROVIDER_UNAVAILABLE`, retryable, saying how far the create got and, once the setup prints it, the
  Tailscale link a person must open to approve the machine. A lease while it runs gets the same answer.
  Only one create of a machine runs at a time (a lock in `~/.tapdance/machines/<name>/create.lock`),
  also against a `machine create` you start by hand. A background create that failed is tried again at
  most once every 10 minutes; meanwhile the lease says why it stopped and when the next try is.
- **The machine is stopped** (it stopped itself when idle): it runs `gcloud compute instances start`,
  waits until the guard answers (up to 4 minutes), and leases; the lease carries a notice such as
  "Started machine android for this lease in 58 s".
- **The machine runs but does not answer yet:** it waits up to 3 minutes, then fails with
  `PROVIDER_UNREACHABLE` and how to check the host.
- **The VM is gone from Google Cloud:** it creates a new VM in the same network; nothing is deleted.
  The old Tailscale entry stays listed as offline.
- **iOS:** only with `--accept-mac-day`, since each new Mac bills at least 24 hours. A Mac is kept for
  its paid day and deleted by Scaleway at the 24-hour mark (create schedules that); the next iOS lease
  after that rents a new Mac, the cheapest in stock unless `--type` says otherwise (EUR 2.64 to 11.76 a
  day before VAT at list prices read on 2026-11-09). At most one Mac per auto setting.
- **Idle:** the Android machine stops itself after `--idle-stop` minutes (default 30) and at the latest
  `--max-hours` after each start, as with `create`. Auto mode never deletes a machine.
  `--delete-after-days <days>` reminds you to destroy it once it has been stopped that long (its disk
  bills about USD 6.40 a month while stopped). That check runs on
  this computer when Tapdance does: `tapdance machine auto`, `tapdance machine list` and the start of
  `tapdance mcp`.

`tapdance machine auto on` checks the cloud CLI, shows what it will do and what it costs, and asks
(`--yes` skips it). `tapdance machine auto` shows the setting and each machine's state; `tapdance
machine auto off` turns it off and leaves the machines (remove them with `tapdance machine destroy`).
A lease that names a `--target`, and device profiles, never trigger auto mode.

A connect target replaces the local worker, so `machine auto on`, and `machine create` for a new
machine, refuse while this computer leases from its own local worker (provider `local` with a worker
set up). Switch with `tapdance config set provider self-hosted --global` (and back with `... local
--global`).

Status: `--cloud gcp` ran for real: create, stop, destroy, the leftovers check and auto mode (create on a
lease, idle stop, start on a lease). `--cloud scaleway --server-id` ran for real on a Mac mini M2-L in
`fr-par-1`: set up and connected in 8 min 37 s, the iOS checklists passed
([evidence](testing/evidence/2026-11-09-byoc-self-run.md)). Renting a Mac with `create` (no
`--server-id`) has not run; the arguments it sends were checked against `scw` 2.65.2's `--help`. Scaleway's `destroy`, `--tailscale-key` and `--delete-after-days` are unit-tested only, with mocked
`gcloud`, `scw` and ssh (`machine.test.ts`); the lease hook with a mocked provider (`tapdance.test.ts`).
`destroy` logs the machine out of Tailscale, but Tailscale keeps listing it as offline until you delete
it in the admin console (STATUS M-07).

## External tools

See [tools.md](tools.md) for how pass-through, discovery and read-only policy work.

### `tools`

| Command | Meaning |
| --- | --- |
| `tools` / `tools list` | Table of registered tools: installed or missing, version, where it runs, homepage. |
| `tools doctor` | Per tool: description, where it runs, license, discovery commands, install command when missing, notes. |
| `tools versions` | Same table as `tools list`. |

### `tool`, `asc`, `android`

```text
tapdance tool <name> [--target <target>] [--timeout <seconds>] -- <tool arguments>
tapdance asc     [--target <target>] [--timeout <seconds>] -- <asc arguments>
tapdance android [--target <target>] [--timeout <seconds>] -- <android arguments>
```

Runs the installed executable with the arguments after `--` unchanged (an argument array, never a
shell). Output streams to your terminal; with `--json` it is captured and returned as JSON instead.
Tapdance exits with the tool's own exit code. `--target` accepts only `control` (this machine) today;
anything else is `NOT_SUPPORTED`. `--timeout` defaults to 600 s.

```bash
tapdance asc -- --help
tapdance --json asc -- apps list --output json
tapdance tool maestro -- test flows/login.yaml
```

From the CLI, a human is in charge: `asc` runs without Tapdance forcing read-only mode. The read-only
policy applies to agents calling `execute_tool` over MCP.

## Agents

### `mcp`

```text
tapdance mcp [--http] [--host <host>] [--port <port>]
```

Runs the MCP server. stdio by default. `--http` serves Streamable HTTP on `--host` (default
`127.0.0.1`) and `--port` (default `4711`) at `/mcp`, behind a bearer token: `TAPDANCE_MCP_TOKEN` if set,
otherwise a random token printed once on stderr. Global `--config` and `--session` apply to stdio. See
[mcp.md](mcp.md).

## Reporting

### `report`

```text
tapdance report [--title <text>] [--kind <bug|missing-feature|docs|field-test>] [--steps <text>]
                [--expected <text>] [--actual <text>] [--evidence <paths>] [-o, --output <file>]
```

Writes a redacted, issue-ready Markdown report: your text, Tapdance/Simlock/agent-device/Node versions,
OS, provider, endpoint host, session source, the current lease, and the `doctor` results. With
`--output` it writes a file for `gh issue create --body-file`. Tokens, email addresses, your home
directory, this computer's user and host name and the worker's label are removed, and on Tapdance
Cloud the `doctor` rows leave out the account, the balance and the machine's address. IP addresses and
the names of other computers are not removed. Still read the text before posting it anywhere: your own
`--title`, `--steps` and `--actual` text is checked only for tokens, email addresses, the home
directory and those names.

### `feedback`

```text
tapdance feedback --sentiment <sentiment> --message <text> [--feature <name>] [--context <text>]
```

Sends one short note about Tapdance to its makers, through your Tapdance Cloud account
(`POST /feedback` on the Tapdance Cloud API, with the key `tapdance login` saved). It is **off by
default**: until `feedback.enabled` is `true` in your user config, the command fails with `FORBIDDEN`
(exit 5) and sends nothing. Turn it on with:

```bash
tapdance config set --global feedback.enabled true
```

A project `tapdance.config.json` cannot turn it on ([why](configuration.md#security-settings-are-user-only)).
Ran against the deployed Tapdance Cloud service ([STATUS.md](../STATUS.md) C-09); the refusals are
unit-tested against a mock of the service only.

| Option | Meaning |
| --- | --- |
| `--sentiment <sentiment>` | Required: `positive`, `neutral` or `negative`. |
| `--message <text>` | Required: the note, 1 to 2000 characters. One or two sentences: what worked, or what failed or confused you. |
| `--feature <name>` | The command or MCP tool the note is about, at most 100 characters. |
| `--context <text>` | What you were doing, at most 1000 characters. |

What is sent: the sentiment, the message, the feature and the context when given, and the Tapdance
version. Nothing else: no logs, screenshots, `doctor` output, host name or device details. Leave out
secrets, personal data, app data, customer details and URLs. A message, feature or context that looks
like it holds a secret (anything Tapdance would redact: a token, key or password) or an email address
is refused with `USAGE` (exit 2), and nothing is sent; the refusal names the field, never the text.
Not logged in: `AUTH_FAILED` (exit 5) with the `tapdance login` hint. With `--json` a sent note prints
`{"sent": true}`. Every error: [Tapdance Cloud](cloud.md#feedback).

```bash
tapdance feedback --sentiment positive --message "The lease was ready in one call."
tapdance feedback --sentiment negative --feature wait_for --message "wait_for timed out twice on a slow screen."
```

Without a Tapdance Cloud account, use [`report`](#report): it writes a report you can post as an issue.

## JSON output

With `--json`:

- The result is one JSON document on **stdout**. Secrets in it are redacted.
- Progress messages and warnings still go to **stderr** (silence them with `--quiet`).
- A Tapdance error is printed on **stdout** as
  `{"error": {"code", "message", "retryable", "retryAfterMs"?, "hint"?, "details"?}}`, and the exit code
  is set as in the table below.
- Argument errors caught by the parser itself (an unknown option, a missing required option) are plain
  text on stderr with exit code 2, even with `--json`.
- `gateway token --json` prints Simlock's token JSON, including the secret, on purpose.

Without `--json`, results are human-readable text on stdout, and errors are printed on stderr as
`error [CODE] message` plus a `fix:` line. Set `TAPDANCE_DEBUG=1` to also print the underlying stack, and
`NO_COLOR=1` to turn colours off.

## Exit codes

From `packages/core/src/errors.ts`:

| Exit | Codes | Typical cause |
| --- | --- | --- |
| 0 | | Success. |
| 1 | `INTERNAL` | Unexpected failure. Also: `ui wait` timed out (not an error code). |
| 2 | `USAGE`, `CONFIG_INVALID`, `APP_PATH_INVALID` | Bad arguments, invalid config, wrong app file type. Also parser errors. |
| 3 | `NO_ACTIVE_LEASE`, `LEASE_ALREADY_HELD`, `LEASE_LOST` | No lease yet, one already held, or the lease ended. |
| 4 | `PROVIDER_UNREACHABLE`, `PROVIDER_UNAVAILABLE`, `WORKER_OFFLINE` | Worker or gateway not answering, a missing capability or tool, the worker holding the device is offline. |
| 5 | `AUTH_FAILED`, `FORBIDDEN` | Missing, revoked or wrong token; an action this caller may not do. |
| 6 | `NO_CAPACITY`, `DEVICE_UNAVAILABLE` | No free device, unknown model, missing runtime or image. |
| 7 | `DEVICE_ERROR`, `ELEMENT_NOT_FOUND`, `APP_NOT_INSTALLED` | The device command failed; the target element is not on screen; the app is not installed (or, on iOS, has no data container on the simulator). |
| 8 | `NOT_SUPPORTED` | Not available in this setup (Tapdance Cloud, remote tool targets, AXe through a gateway). |
| 9 | `TIMEOUT` | No device granted in time, another Tapdance process busy with the session. |
| 10 | `HOST_CHECK_FAILED` | `doctor` found a failing check, or `worker check` found a KVM failure. (The code itself is defined; these commands set exit 10 directly.) |
| 11 | `HUMAN_HELD` | A person is controlling the device in the viewer. Retry after `retryAfterMs`. |
| 12 | `SCENARIO_FAILED`, `ASSERTION_FAILED` | `run`: the scenario ran and a step failed. (`ASSERTION_FAILED` appears on a failed expectation inside the report, not as a command error.) |
| 13 | `CANCELLED` | `device request-human` was cancelled (`--cancel` from another call, or Ctrl-C). |

Pass-through commands (`tool`, `asc`, `android`, `simlock`, `devices install`) exit with the wrapped
program's exit code.

These codes are **retryable by default** (the same call may succeed later without changes):
`PROVIDER_UNREACHABLE`, `WORKER_OFFLINE`, `NO_CAPACITY`, `HUMAN_HELD`, `TIMEOUT`. A lease the host
refuses with an internal error (Simlock's `INTERNAL`, for example `simctl` timing out on an overloaded
8 GB Mac) is `PROVIDER_UNAVAILABLE` and retryable too, and agent-device's "Daemon request timed out" (the
first iOS command after a cold lease on a small Mac) is a retryable `PROVIDER_UNREACHABLE`. Fixes for
each are in [troubleshooting.md](troubleshooting.md).

## Session identity

A session owns at most one lease, and its device calls run one at a time: a `ui tap` sent from a
second shell while `ui wait` or `ui sequence` runs starts when that call ends. To act during a long wait,
use `ui sequence` (it runs on the device) or `device shell` with an on-device `nohup` command.

Every CLI call and MCP server works out which session it belongs to, in this order:

| Order | Source | Session id |
| --- | --- | --- |
| 1 | `--session <id>` (CLI and stdio `mcp`) | `<id>` |
| 2 | `TAPDANCE_SESSION_ID` | its value |
| 3 | `CLAUDE_CODE_SESSION_ID` | `claude-code:<value>` |
| 4 | `CODEX_SESSION_ID` | `codex:<value>` |
| 5 | `PI_SESSION_ID` | `pi:<value>` |
| 6a | CLI fallback | a per-user id stored in `~/.tapdance/identity.json` (`cli:<user>-<random>`) |
| 6b | stdio MCP fallback | one id per server process (`mcp:<pid>-<random>`) |
| — | Streamable HTTP MCP | always one id per MCP client session (`mcp-http:<random>`); the rules above do not apply |

Ids outside `[A-Za-z0-9._:-]{1,128}` are replaced by a hash. The order of 3–5 matches Simlock's.

Consequences:

- Inside one Claude Code session, every `tapdance` call, sub-agents included, is the same session, and a
  CLI lease and the MCP tools see the same device.
- A person typing in several terminals is **one** session (one lease) unless each terminal sets
  `TAPDANCE_SESSION_ID` or passes `--session`.
- Codex and pi do not pass their session ids to MCP servers they start. Under them, the MCP server has
  its own per-process identity, separate from the CLI's. Use either the CLI or the MCP server within one
  agent session, or set the same `TAPDANCE_SESSION_ID` in both the shell and the MCP server config.
- When the MCP server shuts down, it releases only a lease that its own process created. A lease made
  by the CLI in the same session stays.
- `tapdance doctor` prints the session id and where it came from.

Session records live in `~/.tapdance/sessions/` (or `$TAPDANCE_HOME/sessions/`), one file per session
plus a lock file, so parallel processes of one session cannot lease twice.

<!-- BEGIN GENERATED COMMAND INDEX (pnpm docs:cli) -->

## Command index

Every command, with its exact `--help` output. Generated from the CLI; do not edit by hand.

### `tapdance init`

```text
Usage: tapdance init [options]

Create tapdance.config.json for this project (or ~/.tapdance/config.json with
--global, and always for --mode cloud)

Options:
  --mode <mode>      device infrastructure: local | self-hosted | cloud
  --endpoint <url>   self-hosted: Simlock gateway or worker URL, e.g.
                     https://gateway.example.com
  --artifacts <dir>  where screenshots, recordings and logs go (default:
                     "./tapdance-artifacts")
  --ttl <minutes>    default lease TTL (default: "30")
  --global           write the per-user config instead of the project one
  --force            overwrite an existing file
  -y, --yes          accept defaults, never prompt
  -h, --help         display help for command
```

### `tapdance doctor`

```text
Usage: tapdance doctor [options]

Check configuration, this machine, the worker/gateway, tokens and the current
lease

Options:
  --no-host   skip checks of this machine's SDKs and KVM
  -h, --help  display help for command
```

### `tapdance config`

```text
Usage: tapdance config [options] [command]

Show or change configuration and credentials

Options:
  -h, --help                   display help for command

Commands:
  show                         Print the merged configuration and where it came
                               from
  path                         Print config and credential file locations
  set [options] <key> <value>  Set a key in the nearest tapdance.config.json (or
                               --global), e.g. session.defaultTtlMinutes 45
  set-token [options]          Store the agent token (or --operator token) in
                               ~/.tapdance/credentials.json, mode 600. Reads
                               stdin or prompts.
  help [command]               display help for command
```

### `tapdance config show`

```text
Usage: tapdance config show [options]

Print the merged configuration and where it came from

Options:
  -h, --help  display help for command
```

### `tapdance config path`

```text
Usage: tapdance config path [options]

Print config and credential file locations

Options:
  -h, --help  display help for command
```

### `tapdance config set`

```text
Usage: tapdance config set [options] <key> <value>

Set a key in the nearest tapdance.config.json (or --global), e.g.
session.defaultTtlMinutes 45

Options:
  --global    edit the per-user config
  -h, --help  display help for command
```

### `tapdance config set-token`

```text
Usage: tapdance config set-token [options]

Store the agent token (or --operator token) in ~/.tapdance/credentials.json,
mode 600. Reads stdin or prompts.

Options:
  --operator        store an operator token (only needed for `workers list` on a
                    gateway)
  --endpoint <url>  the gateway or worker the token is for; Tapdance sends it
                    nowhere else (default: the configured self-hosted endpoint)
  -h, --help        display help for command
```

### `tapdance devices`

```text
Usage: tapdance devices [options] [command]

List device models you can lease and what is running

Options:
  -p, --platform <platform>               android or ios
  -h, --help                              display help for command

Commands:
  install [options] <platform> <version>  Install an iOS runtime or Android system image on this worker (several GB; Simlock never downloads on its own)
  list [options]                          Same as `tapdance devices`
```

### `tapdance devices install`

```text
Usage: tapdance devices install [options] <platform> <version>

Install an iOS runtime or Android system image on this worker (several GB;
Simlock never downloads on its own)

Options:
  --image-tag <tag>  Android: another image than google_apis
                     (google_apis_playstore, google_atd, aosp_atd); installed
                     with the SDK's sdkmanager
  -h, --help         display help for command
```

### `tapdance devices list`

```text
Usage: tapdance devices list [options]

Same as `tapdance devices`

Options:
  -p, --platform <platform>  android or ios
  -h, --help                 display help for command
```

### `tapdance workers`

```text
Usage: tapdance workers [options] [command]

Machines that run devices (this machine, laptops, cloud VMs) and whether they
are online

Options:
  -h, --help      display help for command

Commands:
  list            List workers
  help [command]  display help for command
```

### `tapdance workers list`

```text
Usage: tapdance workers list [options]

List workers

Options:
  -h, --help  display help for command
```

### `tapdance device`

```text
Usage: tapdance device [options] [command]

Lease, inspect and release this session's device

Options:
  -h, --help                           display help for command

Commands:
  lease [options]                      Lease one emulator or simulator for this
                                       session
  request-human [options]              Ask a person to do something on the
                                       device (sign in, approve a purchase,
                                       solve a check); waits until they hand
                                       back, or returns at once with --no-wait
  clipboard [options] <action> [text]  Read (get) or write (set <text>) the
                                       device clipboard: paste flows, checking
                                       what a Copy button copied
  storekit [action] [file]             Not available: StoreKit configuration
                                       files need Xcode's scheme; says what to
                                       use instead
  links [options]                      Links apps asked the system to open
                                       lately (mailto:, App Store, Settings,
                                       web): scheme, URL and whether anything
                                       opened it; checks a link-out on a
                                       simulator without Mail
  crashes [options]                    iOS: list the leased simulator's crash
                                       reports (.ips) since the lease began, or
                                       pull one with a summary of the crashed
                                       thread
  done                                 Tell the agent you finished what it asked
                                       for (request_human), e.g. after signing
                                       in
  profile                              Device profiles: an emulator you set up
                                       once (signed in, configured) that leases
                                       boot from
  status                               Show this session's device and lease
  renew [options]                      Extend this session's lease now
  release [options]                    Release this session's device (it is
                                       wiped)
  setting [options] <name> [value]     Change (or, without a value, read) a
                                       device setting: wifi, bluetooth,
                                       airplane, mobile-data, location,
                                       animations, appearance, text-size,
                                       faceid, touchid, fingerprint, permission,
                                       reset-keychain, orientation,
                                       status-bar-time, browser-first-run,
                                       language, high-contrast. Values: on|off
                                       for the switches; appearance
                                       light|dark|toggle; orientation
                                       portrait|landscape|landscape-left|landscape-right|portrait-upside-down;
                                       browser-first-run off. The iOS
                                       simulator's clock is the Mac's and cannot
                                       be set
  push [options] <path>                Copy a file onto the device (Android
                                       shared storage or a debuggable app's
                                       sandbox; iOS Photos, the Files app, or an
                                       app's Documents)
  pull [options] [devicePath]          Copy a file from the device into this
                                       session's artifacts
  notifications [options] <action>     list | open | close | post | tap
                                       notifications on the device (tap --text
                                       opens one the way a person does)
  shell [options] <command...>         Android emulators: run a command with
                                       `adb shell` inside the leased emulator
                                       (not on this machine). Put `--` before a
                                       command that has options: `tapdance
                                       device shell -- ls -la /sdcard`
  perf [options] <metric>              Measure frames (frame health since the
                                       last reading) or memory
  help [command]                       display help for command
```

### `tapdance device lease`

```text
Usage: tapdance device lease [options]

Lease one emulator or simulator for this session

Options:
  -p, --platform <platform>  android or ios
  -d, --device <model>       model, e.g. "Pixel 8" or "iPhone 16"
  --os <version>             OS version or range (Android: API level)
  --image-tag <tag>          Android system image tag; leave it out for normal
                             testing (google_apis, lighter).
                             google_apis_playstore only when the test needs the
                             Play Store (billing, Play sign-in)
  --physical                 lease an enrolled physical device instead
  --profile <name>           boot a device profile from this machine (read-only:
                             the lease's changes are discarded)
  --target <name>            with several hosts connected: lease from this
                             connect target (`tapdance connect --list`) instead
                             of the first that serves the platform
  --ttl <minutes>            lease time to live in minutes
  --wait <seconds>           how long to wait in the queue; on Tapdance Cloud
                             also for the machine to be created or started (at
                             least 600 there)
  --settle <seconds>         Android emulator: how long to check the guest's CPU
                             after boot before handing it out, 0-300 (0 skips
                             the check)
  --no-keepalive             do not renew in the background (the lease expires
                             after its TTL)
  --hold                     stay in the foreground, renew, and release on
                             Ctrl-C
  -h, --help                 display help for command
```

### `tapdance device request-human`

```text
Usage: tapdance device request-human [options]

Ask a person to do something on the device (sign in, approve a purchase, solve a
check); waits until they hand back, or returns at once with --no-wait

Options:
  --reason <text>   what the person should do; shown in the viewer
  --wait <seconds>  how long to wait (10-1800) (default: "600")
  --no-wait         open the request and return; `device status` shows whether
                    it was handed back
  --cancel          withdraw the open request (a waiting request-human exits 13)
  -h, --help        display help for command
```

### `tapdance device clipboard`

```text
Usage: tapdance device clipboard [options] <action> [text]

Read (get) or write (set <text>) the device clipboard: paste flows, checking
what a Copy button copied

Options:
  --length    with get: print how many characters the clipboard holds, and none
              of its content
  -h, --help  display help for command
```

### `tapdance device storekit`

```text
Usage: tapdance device storekit [options] [action] [file]

Not available: StoreKit configuration files need Xcode's scheme; says what to
use instead

Options:
  -h, --help  display help for command
```

### `tapdance device links`

```text
Usage: tapdance device links [options]

Links apps asked the system to open lately (mailto:, App Store, Settings, web):
scheme, URL and whether anything opened it; checks a link-out on a simulator
without Mail

Options:
  --minutes <n>  how far back to look (1-30) (default: "5")
  -h, --help     display help for command
```

### `tapdance device crashes`

```text
Usage: tapdance device crashes [options]

iOS: list the leased simulator's crash reports (.ips) since the lease began, or
pull one with a summary of the crashed thread

Options:
  --app <appId>        only this app's reports
  --pull <name>        save this report (a name from the list, or latest)
  -o, --output <path>  where to save the pulled report
  -h, --help           display help for command
```

### `tapdance device done`

```text
Usage: tapdance device done [options]

Tell the agent you finished what it asked for (request_human), e.g. after
signing in

Options:
  -h, --help  display help for command
```

### `tapdance device profile`

```text
Usage: tapdance device profile [options] [command]

Device profiles: an emulator you set up once (signed in, configured) that leases
boot from

Options:
  -h, --help               display help for command

Commands:
  create [options] <name>  Create a profile (Android emulator or iOS simulator),
                           then open it to set up (sign in, settings) and save
  edit <name>              Open the profile writable with a window; what you do
                           is kept when you close it
  list                     List device profiles on this machine
  delete <name>            Delete a profile and its emulator data
  help [command]           display help for command
```

### `tapdance device profile create`

```text
Usage: tapdance device profile create [options] <name>

Create a profile (Android emulator or iOS simulator), then open it to set up
(sign in, settings) and save

Options:
  -p, --platform <platform>  android or ios (default: "android")
  --image-tag <tag>          Android system image tag (default:
                             "google_apis_playstore")
  --os <version>             Android API level or iOS version (default: the
                             newest installed)
  --device <model>           avdmanager device id (Android, default pixel_8) or
                             simulator model (iOS, default "iPhone 16")
  --no-edit                  only create it; set it up later with `device
                             profile edit`
  -h, --help                 display help for command
```

### `tapdance device profile edit`

```text
Usage: tapdance device profile edit [options] <name>

Open the profile writable with a window; what you do is kept when you close it

Options:
  -h, --help  display help for command
```

### `tapdance device profile list`

```text
Usage: tapdance device profile list [options]

List device profiles on this machine

Options:
  -h, --help  display help for command
```

### `tapdance device profile delete`

```text
Usage: tapdance device profile delete [options] <name>

Delete a profile and its emulator data

Options:
  -h, --help  display help for command
```

### `tapdance device status`

```text
Usage: tapdance device status [options]

Show this session's device and lease

Options:
  -h, --help  display help for command
```

### `tapdance device renew`

```text
Usage: tapdance device renew [options]

Extend this session's lease now

Options:
  --ttl <minutes>  new time to live in minutes
  -h, --help       display help for command
```

### `tapdance device release`

```text
Usage: tapdance device release [options]

Release this session's device (it is wiped)

Options:
  --stop-machine  Tapdance Cloud: also stop the machine now instead of leaving
                  it to stop when idle; the next lease starts it again
  -h, --help      display help for command
```

### `tapdance device setting`

```text
Usage: tapdance device setting [options] <name> [value]

Change (or, without a value, read) a device setting: wifi, bluetooth, airplane,
mobile-data, location, animations, appearance, text-size, faceid, touchid,
fingerprint, permission, reset-keychain, orientation, status-bar-time,
browser-first-run, language, high-contrast. Values: on|off for the switches;
appearance light|dark|toggle; orientation
portrait|landscape|landscape-left|landscape-right|portrait-upside-down;
browser-first-run off. The iOS simulator's clock is the Mac's and cannot be set

Options:
  --app <appId>              the app a permission applies to
  --permission <permission>  for `setting permission <grant|deny|reset>`:
                             camera, microphone, photos, notifications,
                             location…
  --lat <latitude>           for `setting location`: move the device here
  --lon <longitude>          for `setting location`
  -h, --help                 display help for command
```

### `tapdance device push`

```text
Usage: tapdance device push [options] <path>

Copy a file onto the device (Android shared storage or a debuggable app's
sandbox; iOS Photos, the Files app, or an app's Documents)

Options:
  --to <destination>  downloads, pictures, documents, app_sandbox, or files
                      (iOS: Files › On My iPhone, seen by document pickers)
  --app <appId>       app for app_sandbox (and iOS documents)
  --name <name>       file name on the device
  -h, --help          display help for command
```

### `tapdance device pull`

```text
Usage: tapdance device pull [options] [devicePath]

Copy a file from the device into this session's artifacts

Options:
  --app <appId>          read from this app's sandbox/container
  --path <relativePath>  with --app: path inside it, e.g. files/export.json or
                         Documents/export.json
  --files <name>         iOS: a file in Files › On My iPhone
  -o, --out <file>       write here instead of the artifacts directory
  -h, --help             display help for command
```

### `tapdance device notifications`

```text
Usage: tapdance device notifications [options] <action>

list | open | close | post | tap notifications on the device (tap --text opens
one the way a person does)

Options:
  --app <appId>     filter (list) or the app a push payload goes to (post)
  --title <title>   post: title
  --text <text>     post: body; tap: text of the notification to open
  --payload <json>  post: a push payload (APNs-style JSON) delivered to --app
  -h, --help        display help for command
```

### `tapdance device shell`

```text
Usage: tapdance device shell [options] <command...>

Android emulators: run a command with `adb shell` inside the leased emulator
(not on this machine). Put `--` before a command that has options: `tapdance
device shell -- ls -la /sdcard`

Options:
  --stdin <file>       pass this text file on stdin (binary: base64 it and
                       decode on the device with `base64 -d`)
  --timeout <seconds>  default 120, at most 600
  -h, --help           display help for command
```

### `tapdance device perf`

```text
Usage: tapdance device perf [options] <metric>

Measure frames (frame health since the last reading) or memory

Options:
  --app <appId>  app to measure (default: the foreground app)
  -h, --help     display help for command
```

### `tapdance app`

```text
Usage: tapdance app [options] [command]

Install, launch and stop apps on the leased device

Options:
  -h, --help                display help for command

Commands:
  install [options] [path]  Upload and install an app: Android .apk or .aab (an
                            .aab becomes a universal APK with bundletool on this
                            machine); iOS simulator .app bundle, or a .zip or
                            .tar holding one (.ipa on a physical iPhone only).
                            With --from-ci instead of a path: the device's host
                            downloads the app from a GitHub Actions artifact
                            with its own credentials and installs it (an Android
                            APK, or an iOS simulator .app)
  launch [options] <appId>  Launch an installed app
  uninstall <appId>         Remove an installed app
  clear <appId>             Clear an app's data (first-launch state); iOS also:
                            device setting reset-keychain
  build [options]           Build the app on the machine that runs the leased
                            device, from a git repository its owner
                            allow-listed, and install it there (an agent without
                            Xcode can test iOS)
  kill <appId>              End an app the way a user does (Home, then gone;
                            alarms and jobs kept, unlike stop) and check its
                            process is gone
  stop <appId>              Force-stop an app (also cancels its alarms and jobs
                            on Android; `app kill` ends it like a user)
  list                      List apps the automation backend sees
  help [command]            display help for command
```

### `tapdance app install`

```text
Usage: tapdance app install [options] [path]

Upload and install an app: Android .apk or .aab (an .aab becomes a universal APK
with bundletool on this machine); iOS simulator .app bundle, or a .zip or .tar
holding one (.ipa on a physical iPhone only). With --from-ci instead of a path:
the device's host downloads the app from a GitHub Actions artifact with its own
credentials and installs it (an Android APK, or an iOS simulator .app)

Options:
  --app-id <id>      package / bundle id, when the backend needs it
  --from-ci <repo>   install from the user's CI instead of a path (an APK, or an
                     iOS simulator .app): a GitHub repository (owner/repo or
                     URL) on the host's allow-list (`tapdance host artifacts
                     enable`)
  --artifact <name>  with --from-ci: the artifact's name
                     (actions/upload-artifact name)
  --run <id>         with --from-ci: the workflow run id (default: the newest
                     successful run on --branch)
  --branch <name>    with --from-ci: take the newest successful run on this
                     branch (default: the repository's default branch)
  --launch <appId>   launch this app once it is installed
  -h, --help         display help for command
```

### `tapdance app launch`

```text
Usage: tapdance app launch [options] <appId>

Launch an installed app

Options:
  --relaunch                      kill and restart it
  --url <url>                     deep link to open
  --arg <arg>                     launch argument passed to the app (repeatable;
                                  implies --relaunch)
  --intent-action <action>        Android: start an explicit intent with this
                                  action
  --intent-data <uri>             Android: intent data URI
  --intent-component <component>  Android: component, e.g.
                                  com.example/.MainActivity
  --intent-extra <key=value>      Android: string extra (repeatable)
  --locale <locale>               run the app in this language, e.g. de-DE (iOS:
                                  launch arguments; Android 13+: the app's own
                                  locale)
  --console                       iOS: relaunch with the app's stdout/stderr
                                  (print, println) captured; `logs --app` then
                                  includes them
  -h, --help                      display help for command
```

### `tapdance app uninstall`

```text
Usage: tapdance app uninstall [options] <appId>

Remove an installed app

Options:
  -h, --help  display help for command
```

### `tapdance app clear`

```text
Usage: tapdance app clear [options] <appId>

Clear an app's data (first-launch state); iOS also: device setting
reset-keychain

Options:
  -h, --help  display help for command
```

### `tapdance app build`

```text
Usage: tapdance app build [options]

Build the app on the machine that runs the leased device, from a git repository
its owner allow-listed, and install it there (an agent without Xcode can test
iOS)

Options:
  --git <url>                  repository URL (must be on the host's build
                               allow-list)
  --ref <ref>                  branch, tag or commit sha; the reply names the
                               exact commit built
  --project <path>             iOS: .xcodeproj or .xcworkspace inside the
                               repository (found when there is only one)
  --scheme <name>              iOS: Xcode scheme (default: the project's name)
  --configuration <name>       iOS: build configuration (default: "Debug")
  --gradle-task <task>         Android: Gradle task (default: "assembleDebug")
  --dir <path>                 Android: folder with gradlew inside the
                               repository
  --xcode-setting <KEY=VALUE>  iOS: extra build setting, repeatable (ARCHS,
                               EXCLUDED_ARCHS, ONLY_ACTIVE_ARCH,
                               SWIFT_ACTIVE_COMPILATION_CONDITIONS,
                               KOTLIN_FRAMEWORK_BUILD_TYPE and a few more)
                               (default: [])
  --launch <appId>             launch this app once it is installed
  --verbose                    show every build log line (default: steps, errors
                               and the outcome)
  -h, --help                   display help for command
```

### `tapdance app kill`

```text
Usage: tapdance app kill [options] <appId>

End an app the way a user does (Home, then gone; alarms and jobs kept, unlike
stop) and check its process is gone

Options:
  -h, --help  display help for command
```

### `tapdance app stop`

```text
Usage: tapdance app stop [options] <appId>

Force-stop an app (also cancels its alarms and jobs on Android; `app kill` ends
it like a user)

Options:
  -h, --help  display help for command
```

### `tapdance app list`

```text
Usage: tapdance app list [options]

List apps the automation backend sees

Options:
  -h, --help  display help for command
```

### `tapdance ui`

```text
Usage: tapdance ui [options] [command]

Inspect and drive the leased device's UI

Options:
  -h, --help                 display help for command

Commands:
  audit [options]            Accessibility audit of the screen: unlabelled
                             controls, small touch targets, controls announced
                             alike, unlabelled images (what VoiceOver or
                             TalkBack would trip over)
  inspect [options]          List on-screen elements with refs, roles and labels
  tap [options] [ref]        Tap one element (a ref from `ui inspect` may be
                             given as the argument: `ui tap @e7`)
  swipe [options]            Swipe by finger direction (up scrolls content down)
                             or between two points
  type [options] <text>      Type text; with a target, replace that field's
                             content
  wait [options]             Wait for text to appear (--text), disappear
                             (--absent), or the UI to settle (--stable)
  alert <action>             Read (get) or answer (accept, dismiss) a system
                             alert
  sequence [options] <file>  Run timed taps (rhythm and timing games): a JSON
                             list of {t, x, y, hold?} with t in ms from the
                             start; Android inside the emulator, iOS through the
                             simulator's touch input on the host
  key <key>                  Press back, home, enter, dismiss_keyboard or
                             app_switcher
  help [command]             display help for command
```

### `tapdance ui audit`

```text
Usage: tapdance ui audit [options]

Accessibility audit of the screen: unlabelled controls, small touch targets,
controls announced alike, unlabelled images (what VoiceOver or TalkBack would
trip over)

Options:
  --app <appId>  audit this app instead of the session's (switches to it as it
                 is)
  -h, --help     display help for command
```

### `tapdance ui inspect`

```text
Usage: tapdance ui inspect [options]

List on-screen elements with refs, roles and labels

Options:
  --all          include non-interactive elements
  --compact      leave out unlabelled containers (useful with --all on Compose
                 or SwiftUI screens)
  --bounds       show each element's position and size in pixels (x,y w×h);
                 --json always includes them as rect
  --system       Android: every window as the system sees it (uiautomator), e.g.
                 a Chrome Custom Tab and its URL, or a system picker; refs are
                 not tappable
  --app <appId>  switch to this app as it is (no relaunch) and read it, e.g.
                 com.apple.mobilesafari after a link-out; later reads stay on it
                 until you launch yours
  -h, --help     display help for command
```

### `tapdance ui tap`

```text
Usage: tapdance ui tap [options] [ref]

Tap one element (a ref from `ui inspect` may be given as the argument: `ui tap
@e7`)

Options:
  --text <text>          visible text or accessibility label
  --id <id>              accessibility identifier / resource id
  --ref <ref>            ref from `ui inspect`, e.g. @e7
  --selector <selector>  agent-device selector
  --x <x>                x coordinate (fallback)
  --y <y>                y coordinate (fallback)
  --no-settle            do not wait for the UI to settle
  --settle-ms <ms>       also wait up to this long (100-30000) for the UI to
                         come to rest and report whether the screen changed (a
                         tap that auto-advances)
  --inject               Android: tap with a raw input event (`input tap`) at
                         the element's centre, for system screens that ignore
                         normal taps
  -h, --help             display help for command
```

### `tapdance ui swipe`

```text
Usage: tapdance ui swipe [options]

Swipe by finger direction (up scrolls content down) or between two points

Options:
  --direction <dir>    up, down, left or right
  --amount <fraction>  0.1–0.8 of the screen
  --until <text>       with --direction: keep scrolling until this text is
                       visible
  --from <x,y>         start point
  --to <x,y>           end point
  -h, --help           display help for command
```

### `tapdance ui type`

```text
Usage: tapdance ui type [options] <text>

Type text; with a target, replace that field's content

Options:
  --text <text>          visible text or accessibility label
  --id <id>              accessibility identifier / resource id
  --ref <ref>            ref from `ui inspect`, e.g. @e7
  --selector <selector>  agent-device selector
  --x <x>                x coordinate (fallback)
  --y <y>                y coordinate (fallback)
  --delay-ms <ms>        pause between keystrokes, for fields that drop fast
                         input (a fill that drops characters is retried once at
                         80 ms on its own)
  -h, --help             display help for command
```

### `tapdance ui wait`

```text
Usage: tapdance ui wait [options]

Wait for text to appear (--text), disappear (--absent), or the UI to settle
(--stable)

Options:
  --text <text>
  --absent <text>
  --stable
  --timeout <ms>   milliseconds, at most 600000 (10 minutes) (default: "10000")
  -h, --help       display help for command
```

### `tapdance ui alert`

```text
Usage: tapdance ui alert [options] <action>

Read (get) or answer (accept, dismiss) a system alert

Options:
  -h, --help  display help for command
```

### `tapdance ui sequence`

```text
Usage: tapdance ui sequence [options] <file>

Run timed taps (rhythm and timing games): a JSON list of {t, x, y, hold?} with t
in ms from the start; Android inside the emulator, iOS through the simulator's
touch input on the host

Options:
  --start-on-text <text>  wait for this text first, then start
  --offset-ms <ms>        start this long after the text appeared (or after now)
                          (default: "0")
  --wait <seconds>        how long to wait for --start-on-text (default: "60")
  --orientation <o>       iOS: which way the device is turned when the app
                          forces landscape (landscape-left, the default for a
                          landscape screen, or landscape-right)
  -h, --help              display help for command
```

### `tapdance ui key`

```text
Usage: tapdance ui key [options] <key>

Press back, home, enter, dismiss_keyboard or app_switcher

Options:
  -h, --help  display help for command
```

### `tapdance screenshot`

```text
Usage: tapdance screenshot [options]

Save a PNG of the screen (artifacts dir by default)

Options:
  -o, --output <path>  where to write the PNG
  --note <text>        what it shows
  -h, --help           display help for command
```

### `tapdance record`

```text
Usage: tapdance record [options] [command]

Record the screen to MP4

Options:
  -h, --help       display help for command

Commands:
  start [options]
  stop [options]
  help [command]   display help for command
```

### `tapdance record start`

```text
Usage: tapdance record start [options]

Options:
  -o, --output <path>  where to write the MP4
  -h, --help           display help for command
```

### `tapdance record stop`

```text
Usage: tapdance record stop [options]

Options:
  -o, --output <path>  ignored: the path is chosen at start
  -h, --help           display help for command
```

### `tapdance logs`

```text
Usage: tapdance logs [options]

Recent device logs (logcat / simulator log), saved as an artifact

Options:
  -n, --lines <n>    how many lines (at most 20000); with a filter, how many
                     matching lines (default: "200")
  --app <id>         only this app
  --crash            crash buffer / faults only
  --contains <text>  only lines containing this text (case-insensitive); on
                     Android searches the whole logcat buffer
  --level <level>    only error lines (error) or faults and crashes (fault)
  -h, --help         display help for command
```

### `tapdance artifacts`

```text
Usage: tapdance artifacts [options]

Screenshots, recordings and logs from this session

Options:
  -h, --help  display help for command
```

### `tapdance run`

```text
Usage: tapdance run [options] <file>

Replay a scenario file (.yaml or .json) on this session's device and report
PASS, FAIL or UNSURE with evidence

Options:
  --keep-lease                  keep a device the scenario leased instead of
                                releasing it at the end
  --continue-on-failure         run every step even after one fails
  --out <folder>                write the report and the evidence to this folder
                                instead of the session's artifacts
  --baseline <folder>           compare each checkpoint's UI tree and screenshot
                                with the same checkpoint of an earlier run (its
                                --out folder)
  --baseline-changes <verdict>  with --baseline, what a checkpoint that differs
                                is: `fail` (the default), or `unsure` when the
                                baseline is an earlier state, such as a pull
                                request's base commit, and the change may be
                                meant
  -h, --help                    display help for command

A scenario file is YAML or JSON, for example:

  name: Sign in
  device: { platform: android }   # leased when this session holds no device
  app: { path: build/app.apk, id: com.example.app }   # path: installed first, relative to this file
  steps:
    - clear_app_data: { app_id: com.example.app }
    - launch_app: { app_id: com.example.app }
    - type_text: { text: ada@example.com, into_text: Email }
    - tap: { text: Sign in }
    - expect_visible: { text: Welcome, timeout_ms: 10000 }

Step types: install_app, launch_app, stop_app, clear_app_data, tap, type_text, swipe, press_key, wait_for, handle_alert, take_screenshot, start_recording, stop_recording, sleep, expect_visible, expect_not_visible, expect_app, checkpoint
Their arguments and the report: https://github.com/mirzemehdi/tapdance/blob/main/docs/scenarios.md
```

### `tapdance matrix`

```text
Usage: tapdance matrix [options] <file>

Run a scenario file once per variant (by default light and dark, each at the
default and the largest text size) on one device and put the last screens side
by side

Options:
  --keep-lease        keep a device the scenario leased instead of releasing it
                      at the end
  --out <folder>      write the matrix to this folder instead of the session's
                      artifacts
  --variants <names>  the variants to run, separated by commas, in the order
                      given (small-screen, tablet and oldest-os run last); the
                      names: light-default, light-largest, dark-default,
                      dark-largest, landscape, reduced-motion, right-to-left,
                      long-words, high-contrast, small-screen, tablet, oldest-os
                      (default: the first 4)
  -h, --help          display help for command

Writes matrix.png (the last screens), matrix.html (the same as a page, with each run's verdict
and the texts that may be clipped) and matrix.json, and a run folder per variant. Appearance and text
size are put back at the end. The scenario should start with a fresh launch of the app
(launch_app with relaunch: true): a running app can keep its old text size.
landscape and reduced-motion (animations off: Android's animation scales, the iOS simulator's
Reduce Motion) are light at the default text size with that one setting more. When one is named,
the other variants run with the orientation and the animations the device had, and both are put
back at the end.
right-to-left (the app in Arabic) and long-words (the app in German) are light at the default text
size in that language, and need a launch_app step with relaunch: true: an app takes a new language
when it starts. iOS: the device's language is set, and put back at the end; an app with no Arabic
or German texts keeps its own language and direction. Android 13 or later: the app's own language
is set, which needs app.id in the scenario, and cleared at the end; an app that supports
right-to-left mirrors its layout even with no Arabic texts.
high-contrast is light at the default text size with the device's high-contrast setting on:
high contrast text on Android, Increase Contrast on the iOS simulator. When it is named, the
other variants run with the setting the device had, and it is put back at the end. It changes
what the system and the apps that honour it draw: an app that ignores it shows the same screen.
small-screen, tablet and oldest-os each run on a device of their own, light at the default text
size: a small phone, a tablet, and the scenario's model on the oldest OS version the host offers
that the app runs on (read from the .apk or simulator .app the scenario installs, when it can be).
The device is chosen by name from the models and OS versions the host lists (tapdance devices); a
host with no such model is refused before a device is leased, and so are --keep-lease, a device
the session already holds, a scenario with no device block and a list with no variant on the
scenario's device. They run after the other variants, each on one more lease, one after another;
one whose device cannot be leased is a failed variant. Screens of different devices are shown
side by side and are not compared.
The scenario format: tapdance run --help
```

### `tapdance proof`

```text
Usage: tapdance proof [options] [command]

Put the proof of finished runs where a person reads it

Options:
  -h, --help                         display help for command

Commands:
  comment [options] <run-folder...>  Write the verdict of one or more `tapdance
                                     run` folders as one pull request comment,
                                     in Markdown, with how each run ended. A
                                     `tapdance matrix` folder is one run with
                                     its variants. Reads each folder's
                                     report.json, or a matrix folder's
                                     matrix.json, as data: text from a report
                                     cannot add a link, a mention or markup to
                                     the comment. Needs no device and posts
                                     nothing
  summary [options] <run-folder...>  Write one result for several finished runs:
                                     a row per `tapdance run` folder and per
                                     `tapdance matrix` folder, the worst verdict
                                     first, with the device, the variants of a
                                     matrix and how the run ended, and one
                                     verdict for all of them. A folder with no
                                     report is a row that says so, and the
                                     verdict is then never a pass. A run
                                     folder's findings.json is counted in its
                                     row: the findings Tapdance decided and the
                                     ones the agent claims, with evidence and
                                     without, and how many a replay reproduced;
                                     a finding changes no verdict. Writes
                                     summary.html (one page), summary.json (the
                                     same data) and summary-message.txt (a few
                                     lines of plain text for a chat). Reads each
                                     report as data. Needs no device and posts
                                     nothing
  media [options] <run-folder...>    Copy the pictures and recordings of one or
                                     more `tapdance run` folders into a new
                                     folder, numbered in the order to attach
                                     them to a pull request comment, with the
                                     text that names them (media.md). Takes each
                                     run's proof-pairs.png and recordings by
                                     these names only, and only a plain file of
                                     at most 10 MB that starts as a PNG picture
                                     or an MP4 video; at most 20 files. Needs no
                                     device and posts nothing
  help [command]                     display help for command
```

### `tapdance proof comment`

```text
Usage: tapdance proof comment [options] <run-folder...>

Write the verdict of one or more `tapdance run` folders as one pull request
comment, in Markdown, with how each run ended. A `tapdance matrix` folder is one
run with its variants. Reads each folder's report.json, or a matrix folder's
matrix.json, as data: text from a report cannot add a link, a mention or markup
to the comment. Needs no device and posts nothing

Arguments:
  run-folder           folders `tapdance run` wrote, each holding a report.json,
                       or `tapdance matrix` wrote, each holding a matrix.json

Options:
  --files-url <url>    an https link to where the runs' files can be downloaded;
                       the comment's only link to them
  --run-url <url>      an https link to the workflow run that made the reports
  --commit <sha>       the commit the scenarios ran on
  --out <file>         write the comment to this file instead of printing it
  --fail-on <verdict>  exit with code 12 when the worst verdict is this bad:
                       `fail`, `unsure` (unsure or fail) or `never` (default:
                       "never")
  --allow-missing      show a run folder that has no report.json and no
                       matrix.json as `no result` instead of refusing it. The
                       comment is then never a pass, and `--fail-on fail` exits
                       with code 12 too
  -h, --help           display help for command
```

### `tapdance proof summary`

```text
Usage: tapdance proof summary [options] <run-folder...>

Write one result for several finished runs: a row per `tapdance run` folder and
per `tapdance matrix` folder, the worst verdict first, with the device, the
variants of a matrix and how the run ended, and one verdict for all of them. A
folder with no report is a row that says so, and the verdict is then never a
pass. A run folder's findings.json is counted in its row: the findings Tapdance
decided and the ones the agent claims, with evidence and without, and how many a
replay reproduced; a finding changes no verdict. Writes summary.html (one page),
summary.json (the same data) and summary-message.txt (a few lines of plain text
for a chat). Reads each report as data. Needs no device and posts nothing

Arguments:
  run-folder      folders `tapdance run` wrote, each holding a report.json, or
                  `tapdance matrix` wrote, each holding a matrix.json

Options:
  --out <folder>  the folder to write the three files into
  -h, --help      display help for command
```

### `tapdance proof media`

```text
Usage: tapdance proof media [options] <run-folder...>

Copy the pictures and recordings of one or more `tapdance run` folders into a
new folder, numbered in the order to attach them to a pull request comment, with
the text that names them (media.md). Takes each run's proof-pairs.png and
recordings by these names only, and only a plain file of at most 10 MB that
starts as a PNG picture or an MP4 video; at most 20 files. Needs no device and
posts nothing

Arguments:
  run-folder       folders `tapdance run` wrote, each holding a report.json

Options:
  --out <folder>   the folder to write into: a new one, or an empty one
  --commit <sha>   the commit the scenarios ran on
  --allow-missing  pass over a run folder that has no report.json instead of
                   refusing it
  -h, --help       display help for command
```

### `tapdance finding`

```text
Usage: tapdance finding [options] [command]

The findings of a scenario run (findings.json in the run's folder)

Options:
  -h, --help                  display help for command

Commands:
  add [options] <title>       Add a finding to a scenario run, marked as claimed
                              by the agent and pointing at a checkpoint of that
                              run, and write the run's proof.html and
                              proof-message.txt again with it. Never changes the
                              run's verdict. Needs no device
  replay [options] <finding>  Write the scenario that proves a finding of a run,
                              beside the scenario file the run came from: that
                              file's steps up to the finding's checkpoint, then
                              one expectation that holds once the finding is
                              fixed. With --run-now, run it on this session's
                              device and record on the finding whether it was
                              reproduced. Never changes the run's verdict
  help [command]              display help for command
```

### `tapdance finding add`

```text
Usage: tapdance finding add [options] <title>

Add a finding to a scenario run, marked as claimed by the agent and pointing at
a checkpoint of that run, and write the run's proof.html and proof-message.txt
again with it. Never changes the run's verdict. Needs no device

Options:
  --detail <text>      what was seen and what was expected
  --checkpoint <name>  the checkpoint of the run that shows it (default: the
                       last checkpoint the run passed)
  --run <folder>       the folder of the run (default: this session's latest
                       run)
  -h, --help           display help for command
```

### `tapdance finding replay`

```text
Usage: tapdance finding replay [options] <finding>

Write the scenario that proves a finding of a run, beside the scenario file the
run came from: that file's steps up to the finding's checkpoint, then one
expectation that holds once the finding is fixed. With --run-now, run it on this
session's device and record on the finding whether it was reproduced. Never
changes the run's verdict

Options:
  --run <folder>                the folder of the run (default: this session's
                                latest run that is not a replay)
  --scenario <file>             the scenario file the run came from (default:
                                the one the run's report names)
  --expect-visible <text>       the expectation: this text is on screen
  --expect-visible-id <id>      the expectation: an element with this id is on
                                screen
  --expect-not-visible <text>   the expectation: this text is not on screen
  --expect-not-visible-id <id>  the expectation: no element with this id is on
                                screen
  --expect-app <app-id>         the expectation: this app is in the foreground
  --out <file>                  where to write the scenario file, a .yaml or
                                .yml file outside the run's folder (default:
                                <run
                                folder>-finding-<number>-replay.scenario.yaml
                                beside the run's scenario file)
  --run-now                     run the scenario on this session's device, into
                                the folder replay-<number> of the run's folder,
                                and record the outcome on the finding
  --record <folder>             write no scenario: record on the finding the
                                outcome of a replay that `tapdance run` wrote
                                into this folder, a folder of the run's folder
  -h, --help                    display help for command

<finding> is the finding's number in the run's findings.json (1 is the first; the proof page shows
it), or its exact title. Digits alone are always a number: a finding with the title "2" is named by
its number. Give exactly one expectation: what the screen shows once the finding is fixed.
Without --run-now nothing is leased or run: the scenario file is written, and `tapdance run`
replays it like any other.

The steps come from the scenario file the run came from, which has to be as the run ran it. The
file that is written has that file's typed text, passwords too: it is written beside it, never
into the run's folder, which is shared whole.

The outcome, recorded on the finding as replay.status:
  reproduced      every step before the expectation passed and the expectation failed
  not-reproduced  every step passed, the expectation too: it is fixed, or the claim was wrong
  not-replayed    a step before the expectation failed, or the replay could not start

A replay shows the steps and the expectation, not the cause.
reproduced depends on the expectation that was written for the finding: a wrong expectation gives a false reproduced.
Device settings and calls that are not scenario steps are not replayed: a finding seen only under such a setting may come out not-reproduced.
The replay's steps are compared with the run's by type and name only: other changes to the scenario file (a device, an app, a typed text of the same length, a timeout) are not seen.
```

### `tapdance tester`

```text
Usage: tapdance tester [options] [command]

Tester types: one kind of person using an app, as a brief your agent follows.
Tapdance runs no tester and calls no model

Options:
  -h, --help             display help for command

Commands:
  list                   List the tester types: the built-in ones and the ones
                         in the project's tapdance-testers folder, each with its
                         title, its device variant, its platforms and where it
                         comes from. Needs no device
  show [options] <name>  Print a tester type as a brief an agent follows: the
                         mission, what counts as a finding, the device variant
                         to set and to put back, the budget, how to record a
                         finding and how to end. Tapdance enforces nothing of it
                         but what the device commands in it set. Needs no device
  help [command]         display help for command
```

### `tapdance tester list`

```text
Usage: tapdance tester list [options]

List the tester types: the built-in ones and the ones in the project's
tapdance-testers folder, each with its title, its device variant, its platforms
and where it comes from. Needs no device

Options:
  -h, --help  display help for command
```

### `tapdance tester show`

```text
Usage: tapdance tester show [options] <name>

Print a tester type as a brief an agent follows: the mission, what counts as a
finding, the device variant to set and to put back, the budget, how to record a
finding and how to end. Tapdance enforces nothing of it but what the device
commands in it set. Needs no device

Options:
  --app <appId>              the app under test (Android package or iOS bundle
                             id), written into the brief's commands
  -p, --platform <platform>  android or ios: written into the brief's commands,
                             and picks that platform's way to set the device
                             variant
  -h, --help                 display help for command
```

### `tapdance persona`

```text
Usage: tapdance persona [options] [command]

Personas: a name, one line that says who this is, and the tester types it is
made of, as one brief your agent follows. Tapdance runs no tester and calls no
model

Options:
  -h, --help             display help for command

Commands:
  list                   List the personas: the built-in ones and the ones in
                         the project's tapdance-personas folder, each with its
                         title, the tester types it is made of in their order,
                         the platforms all of them run on and where it comes
                         from. Needs no device
  show [options] <name>  Print a persona as one brief an agent follows: who this
                         is, the task when the persona has one, then each of its
                         tester types in order with its mission, what counts as
                         a finding, its device variant to set before it and to
                         put back after it and its budget, and one way to record
                         a finding and to end for the whole session. A persona
                         is only its types in a row: the session's budget is the
                         sum of theirs. Needs no device
  help [command]         display help for command
```

### `tapdance persona list`

```text
Usage: tapdance persona list [options]

List the personas: the built-in ones and the ones in the project's
tapdance-personas folder, each with its title, the tester types it is made of in
their order, the platforms all of them run on and where it comes from. Needs no
device

Options:
  -h, --help  display help for command
```

### `tapdance persona show`

```text
Usage: tapdance persona show [options] <name>

Print a persona as one brief an agent follows: who this is, the task when the
persona has one, then each of its tester types in order with its mission, what
counts as a finding, its device variant to set before it and to put back after
it and its budget, and one way to record a finding and to end for the whole
session. A persona is only its types in a row: the session's budget is the sum
of theirs. Needs no device

Options:
  --app <appId>              the app under test (Android package or iOS bundle
                             id), written into the brief's commands
  -p, --platform <platform>  android or ios: written into the brief's commands,
                             and picks that platform's way to set a device
                             variant
  -h, --help                 display help for command
```

### `tapdance worker`

```text
Usage: tapdance worker [options] [command]

Run this machine as a device worker (your laptop, a Mac, a KVM server)

Options:
  -h, --help         display help for command

Commands:
  guard              Device-only access for remote agents: the only endpoint
                     they reach on this machine, enforcing a local policy
  check [options]    Check this machine can run emulators/simulators: SDKs,
                     images, KVM, Xcode
  install [options]  Configure the bundled Simlock worker: agent-device, live
                     streaming and input on; then start it
  login [options]    Join a gateway: the worker dials out over an authenticated
                     WebSocket; no inbound port is opened
  logout             Leave the gateway and serve local agents only
  start              Start the worker daemon
  stop               Stop the worker: end its leases, stop the daemon and shut
                     down the emulators and simulators it created
  status             Show the worker's devices, leases and capabilities
  logs [options]     Print the worker daemon log (the last 100 lines unless -n
                     says otherwise), optionally filtered
  cleanup            Release device claims left by agent-device processes that
                     have gone (a worker restart, the machine going offline
                     mid-lease); live owners are never touched
  restart [options]  Restart the worker daemon (ends agent-device sessions on
                     it; a login service left from an older Tapdance is
                     installed again); refuses while leases run unless --force
  help [command]     display help for command
```

### `tapdance worker guard`

```text
Usage: tapdance worker guard [options] [command]

Device-only access for remote agents: the only endpoint they reach on this
machine, enforcing a local policy

Options:
  -h, --help         display help for command

Commands:
  start [options]    Serve the device-only API (loopback by default; expose it
                     with Tailscale, never publicly)
  install [options]  Keep the guard running: a LaunchAgent (macOS) or systemd
                     user unit (Linux) that starts it at login and restarts it
  uninstall          Stop the guard service and remove its LaunchAgent / systemd
                     user unit (tokens and policy are kept)
  pair [options]     Approve a control machine locally: prints a revocable
                     device-only token once
  trust [options]    Trust a token made on another machine by its SHA-256, read
                     from standard input (this machine never sees the secret)
  tokens             List paired control machines
  revoke <id>        Revoke a paired control machine immediately (or `all`)
  policy [options]   Show the local policy and its file; --max-sessions sets how
                     many leases remote clients may hold at once
  audit [options]    Show recent remote requests and decisions
  help [command]     display help for command
```

### `tapdance worker guard start`

```text
Usage: tapdance worker guard start [options]

Serve the device-only API (loopback by default; expose it with Tailscale, never
publicly)

Options:
  --allow-admin-account  run even though this account is an administrator (not
                         recommended)
  -h, --help             display help for command
```

### `tapdance worker guard install`

```text
Usage: tapdance worker guard install [options]

Keep the guard running: a LaunchAgent (macOS) or systemd user unit (Linux) that
starts it at login and restarts it

Options:
  --allow-admin-account  run even though this account is an administrator (not
                         recommended)
  --keep-awake           macOS: run the guard under `caffeinate -i` so idle
                         sleep does not take it offline
  -h, --help             display help for command
```

### `tapdance worker guard uninstall`

```text
Usage: tapdance worker guard uninstall [options]

Stop the guard service and remove its LaunchAgent / systemd user unit (tokens
and policy are kept)

Options:
  -h, --help  display help for command
```

### `tapdance worker guard pair`

```text
Usage: tapdance worker guard pair [options]

Approve a control machine locally: prints a revocable device-only token once

Options:
  --label <name>   who it is for, e.g. hetzner-vps
  --days <n>       lifetime in days (policy maximum applies)
  --scope <areas>  limit this token to these policy areas, e.g.
                   interaction,inspection,screenshots (default: everything the
                   policy allows)
  -h, --help       display help for command
```

### `tapdance worker guard trust`

```text
Usage: tapdance worker guard trust [options]

Trust a token made on another machine by its SHA-256, read from standard input
(this machine never sees the secret)

Options:
  --hash-stdin    read the hash from standard input: the SHA-256 of the whole
                  secret, tdg_ prefix included, as 64 hex characters
  --label <name>  who it is for, e.g. my-laptop
  --days <n>      lifetime in days (policy maximum applies)
  -h, --help      display help for command
```

### `tapdance worker guard tokens`

```text
Usage: tapdance worker guard tokens [options]

List paired control machines

Options:
  -h, --help  display help for command
```

### `tapdance worker guard revoke`

```text
Usage: tapdance worker guard revoke [options] <id>

Revoke a paired control machine immediately (or `all`)

Options:
  -h, --help  display help for command
```

### `tapdance worker guard policy`

```text
Usage: tapdance worker guard policy [options]

Show the local policy and its file; --max-sessions sets how many leases remote
clients may hold at once

Options:
  --max-sessions <n>  set limits.maxSessions (1-16) in the policy file; starts
                      and restarts nothing: a guard reads it when it starts
  -h, --help          display help for command
```

### `tapdance worker guard audit`

```text
Usage: tapdance worker guard audit [options]

Show recent remote requests and decisions

Options:
  -n, --lines <n>  how many (default: "50")
  -h, --help       display help for command
```

### `tapdance worker check`

```text
Usage: tapdance worker check [options]

Check this machine can run emulators/simulators: SDKs, images, KVM, Xcode

Options:
  --android-only  skip iOS checks
  -h, --help      display help for command
```

### `tapdance worker install`

```text
Usage: tapdance worker install [options]

Configure the bundled Simlock worker: agent-device, live streaming and input on;
then start it

Options:
  --no-stream              leave screen streaming and input off
  --ios-backend <backend>  agent-device (default; works through gateways) or axe
                           (Tapdance on this Mac only) (default: "agent-device")
  --service                also install it as a login service (launchd / systemd
                           --user)
  -h, --help               display help for command
```

### `tapdance worker login`

```text
Usage: tapdance worker login [options]

Join a gateway: the worker dials out over an authenticated WebSocket; no inbound
port is opened

Options:
  --gateway <url>        gateway address, e.g. wss://gateway.example.com
  --label <name>         name shown in `tapdance workers list`
  --token-stdin          read the join token from stdin (default when stdin is
                         piped)
  --no-viewer            leave live streaming and remote input off
  --accept-gateway-exec  acknowledge that a joined gateway (and its agent
                         tokens) can run programs on this machine
  -h, --help             display help for command
```

### `tapdance worker logout`

```text
Usage: tapdance worker logout [options]

Leave the gateway and serve local agents only

Options:
  -h, --help  display help for command
```

### `tapdance worker start`

```text
Usage: tapdance worker start [options]

Start the worker daemon

Options:
  -h, --help  display help for command
```

### `tapdance worker stop`

```text
Usage: tapdance worker stop [options]

Stop the worker: end its leases, stop the daemon and shut down the emulators and
simulators it created

Options:
  -h, --help  display help for command
```

### `tapdance worker status`

```text
Usage: tapdance worker status [options]

Show the worker's devices, leases and capabilities

Options:
  -h, --help  display help for command
```

### `tapdance worker logs`

```text
Usage: tapdance worker logs [options]

Print the worker daemon log (the last 100 lines unless -n says otherwise),
optionally filtered

Options:
  -n, --lines <n>    how many lines (at most 5000); with a filter, how many
                     matching lines (default: "100")
  --contains <text>  only lines containing this text (case-insensitive), e.g.
                     "Discovered driver"
  --since <when>     only lines from the last 30s, 10m, 2h or 1d, or since an
                     ISO time such as 2026-11-04T21:54:00Z
  -h, --help         display help for command
```

### `tapdance worker cleanup`

```text
Usage: tapdance worker cleanup [options]

Release device claims left by agent-device processes that have gone (a worker
restart, the machine going offline mid-lease); live owners are never touched

Options:
  -h, --help  display help for command
```

### `tapdance worker restart`

```text
Usage: tapdance worker restart [options]

Restart the worker daemon (ends agent-device sessions on it; a login service
left from an older Tapdance is installed again); refuses while leases run unless
--force

Options:
  --force     restart even while devices are leased: their leases are ended
              first, so their agents see them as ended
  -h, --help  display help for command
```

### `tapdance simlock`

```text
Usage: tapdance simlock [options] [args...]

Run the Simlock CLI bundled with Tapdance (for operators; agents should not need
it)

Options:
  -h, --help  display help for command
```

### `tapdance gateway`

```text
Usage: tapdance gateway [options] [command]

Run a gateway on this machine (an ordinary VPS is fine: it needs no KVM)

Options:
  -h, --help       display help for command

Commands:
  setup [options]  Start a Simlock gateway, enable agent-device + streaming,
                   mint tokens, and point this machine's Tapdance at it
  token [options]  Mint a token on this machine's gateway (printed once)
  status           Show the gateway's workers, devices and queue
  help [command]   display help for command
```

### `tapdance gateway setup`

```text
Usage: tapdance gateway setup [options]

Start a Simlock gateway, enable agent-device + streaming, mint tokens, and point
this machine's Tapdance at it

Options:
  --worker-label <name>  label for the first worker's join token (default:
                         "worker-1")
  --agent-label <name>   label for this machine's agent token (default:
                         "tapdance-agent")
  --public-url <url>     the https:// address workers and remote agents will use
                         (after you add TLS)
  --no-configure-here    do not write ~/.tapdance config/credentials for this
                         machine
  -h, --help             display help for command
```

### `tapdance gateway token`

```text
Usage: tapdance gateway token [options]

Mint a token on this machine's gateway (printed once)

Options:
  --role <role>   worker (to join a worker), agent (one per agent), or operator
  --label <name>  who it is for
  -h, --help      display help for command
```

### `tapdance gateway status`

```text
Usage: tapdance gateway status [options]

Show the gateway's workers, devices and queue

Options:
  -h, --help  display help for command
```

### `tapdance host`

```text
Usage: tapdance host [options] [command]

Set up this Mac or Linux machine as a device host for a remote agent, in one
command

Options:
  -h, --help               display help for command

Commands:
  up [options]             Worker, guard service, pairing, Tailscale and a
                           self-test, step by step; prints a block to paste to
                           the agent's machine
  pause                    Stop hosting for now, keeping the pairing: the guard
                           (and caffeinate), Tailscale exposure, the worker and
                           its devices stop, and nothing restarts at login
  resume [options]         Start hosting again after `host pause`, the same way
                           as before (guard flags, Tailscale, login services)
  warm [options] [counts]  Set how many booted spare devices the worker keeps
                           (e.g. android=0,ios=0), or `default` for Simlock's
                           own (no spare), without re-running host up; restarts
                           the worker only when nothing is leased. With no
                           counts, shows the current setting and spares
  builds                   Let the agent build apps on this machine from
                           allow-listed git repositories (off by default)
  gh-login                 Log this machine's gh in with a GitHub token read
                           with echo off (or from stdin), for builds with
                           --git-auth gh and installs from CI; never prints the
                           token
  artifacts                Let the agent install the APKs and iOS simulator apps
                           your CI built (GitHub Actions artifacts), downloaded
                           by this machine with its own gh (off by default)
  token [options]          Hand a pairing token to the agent: copy it to the
                           clipboard (default) or show it once
  status                   Show the state of each `host up` step on this machine
  down [options]           Stop hosting: remove the guard service and `tailscale
                           serve` for its port (tokens are kept unless --revoke)
  help [command]           display help for command
```

### `tapdance host up`

```text
Usage: tapdance host up [options]

Worker, guard service, pairing, Tailscale and a self-test, step by step; prints
a block to paste to the agent's machine

Options:
  --label <name>             name the pairing after the agent's machine that
                             will use it, e.g. --label my-vps (default: the
                             pairing this host already has, if only one; else
                             this machine's hostname)
  --allow-admin-account      run the guard from an administrator account (not
                             recommended)
  --no-tailscale             do not expose the guard with `tailscale serve`; the
                             endpoint stays on loopback
  --keep-awake               macOS: run the guard under `caffeinate -i` so idle
                             sleep does not take it offline
  --tailscale-ssh            also turn on Tailscale SSH (`tailscale set --ssh`),
                             so machines in the tailnet can ssh in without
                             copying keys; the tailnet policy decides who may
  --repair                   revoke the existing pairing with this label and
                             issue a new token
  --skip-self-test           do not lease a device through the guard at the end
  --scope <areas>            limit the pairing token to these policy areas, e.g.
                             interaction,inspection,screenshots,streaming,input
                             (no install: it cannot put apps on the devices)
  --warm <counts>            booted spare devices kept ready for fast leases,
                             per platform, e.g. android=1,ios=0 (0 frees the
                             memory; default: Simlock keeps none)
  --idle-stop <minutes|off>  Linux cloud VMs: power the machine off after this
                             many minutes with no lease, request or build
                             (default on a detected cloud VM: 30; elsewhere off;
                             refused on macOS)
  --max-uptime <hours|off>   Linux cloud VMs: after this many hours up, take no
                             new leases and power off when the last one ends
                             (default off; refused on macOS)
  -y, --yes                  approve pairing without a prompt (you are at this
                             machine)
  -h, --help                 display help for command
```

### `tapdance host pause`

```text
Usage: tapdance host pause [options]

Stop hosting for now, keeping the pairing: the guard (and caffeinate), Tailscale
exposure, the worker and its devices stop, and nothing restarts at login

Options:
  -h, --help  display help for command
```

### `tapdance host resume`

```text
Usage: tapdance host resume [options]

Start hosting again after `host pause`, the same way as before (guard flags,
Tailscale, login services)

Options:
  --allow-admin-account  run the guard from an administrator account (remembered
                         from `host pause` when it was used)
  --keep-awake           macOS: run the guard under `caffeinate -i` (remembered
                         from `host pause` when it was used)
  -h, --help             display help for command
```

### `tapdance host warm`

```text
Usage: tapdance host warm [options] [counts]

Set how many booted spare devices the worker keeps (e.g. android=0,ios=0), or
`default` for Simlock's own (no spare), without re-running host up; restarts the
worker only when nothing is leased. With no counts, shows the current setting
and spares

Options:
  --now       restart the worker even if a lease is running (that ends the
              lease)
  -h, --help  display help for command
```

### `tapdance host builds`

```text
Usage: tapdance host builds [options] [command]

Let the agent build apps on this machine from allow-listed git repositories (off
by default)

Options:
  -h, --help         display help for command

Commands:
  enable [options]   Allow builds from these repositories (git mode): the agent
                     sends a repo and ref, this machine fetches and builds it
  disable [options]  Turn builds off (the allow-list is kept); with --repo,
                     remove only those repositories from the allow-list and
                     leave builds on
  status [options]   Show whether builds are on, the allowed repositories (with
                     their deploy key and build files) and the build cache;
                     --check also tries each repository with its auth
  key [options]      Create a read-only deploy key and print its public half to
                     add to the repository; --repo makes one for that repository
                     only (GitHub accepts a deploy key on one repository);
                     --remove deletes it
  files              Files this machine copies into the checkout before each
                     build of a repository: config kept out of git
                     (google-services.json, local.properties, .env). Only you
                     add or read them; agents cannot
  help [command]     display help for command
```

### `tapdance host builds enable`

```text
Usage: tapdance host builds enable [options]

Allow builds from these repositories (git mode): the agent sends a repo and ref,
this machine fetches and builds it

Options:
  --repo <url>               repository allowed to be built (repeatable)
  --git-auth <mode>          how git reaches private repositories: gh (this
                             machine's `gh auth`, e.g. a fine-grained read-only
                             token), deploy-key (`host builds key`), or none; a
                             repository's own key from `host builds key --repo`
                             is used whenever it exists (default: keep the
                             current setting, else none)
  --protected-ref <branch>   only build commits already on this branch of the
                             remote, e.g. main (repeatable)
  --timeout-minutes <n>      longest build (default: keep the current setting,
                             else 45)
  --gradle-idle-minutes <n>  Android: minutes an idle Gradle and Kotlin daemon
                             of a host build stays alive, 0 for none (default:
                             keep the current setting, else 10)
  --no-check                 skip checking that this machine can read each
                             --repo with that auth (git ls-remote)
  --allow-admin-account      accept the risk of building on an administrator
                             account
  -h, --help                 display help for command
```

### `tapdance host builds disable`

```text
Usage: tapdance host builds disable [options]

Turn builds off (the allow-list is kept); with --repo, remove only those
repositories from the allow-list and leave builds on

Options:
  --repo <url>  remove this URL from the allow-list, exactly as `host builds
                status` lists it (repeatable; the ssh and https URLs are
                separate entries)
  -h, --help    display help for command
```

### `tapdance host builds status`

```text
Usage: tapdance host builds status [options]

Show whether builds are on, the allowed repositories (with their deploy key and
build files) and the build cache; --check also tries each repository with its
auth

Options:
  --check     check that this machine can read each repository with the auth its
              builds use (git ls-remote; needs the network)
  -h, --help  display help for command
```

### `tapdance host builds key`

```text
Usage: tapdance host builds key [options]

Create a read-only deploy key and print its public half to add to the
repository; --repo makes one for that repository only (GitHub accepts a deploy
key on one repository); --remove deletes it

Options:
  --repo <url>  the repository this key is for; its ssh builds use it whatever
                --git-auth says
  --remove      delete the key (with --repo: that repository's own key; without:
                the shared deploy_key) and print its fingerprint, to delete it
                on the git server too
  -h, --help    display help for command
```

### `tapdance host builds files`

```text
Usage: tapdance host builds files [options] [command]

Files this machine copies into the checkout before each build of a repository:
config kept out of git (google-services.json, local.properties, .env). Only you
add or read them; agents cannot

Options:
  -h, --help                       display help for command

Commands:
  add [options] <path-in-repo>     Add or replace a build file: its content
                                   comes from --from or stdin (at most 1 MB, 50
                                   files per repository)
  list [options]                   List build files: path, size and the start of
                                   the sha256, never their content
  remove [options] <path-in-repo>  Remove a build file; the next build runs
                                   without it
  help [command]                   display help for command
```

### `tapdance host gh-login`

```text
Usage: tapdance host gh-login [options]

Log this machine's gh in with a GitHub token read with echo off (or from stdin),
for builds with --git-auth gh and installs from CI; never prints the token

Options:
  -h, --help  display help for command
```

### `tapdance host artifacts`

```text
Usage: tapdance host artifacts [options] [command]

Let the agent install the APKs and iOS simulator apps your CI built (GitHub
Actions artifacts), downloaded by this machine with its own gh (off by default)

Options:
  -h, --help         display help for command

Commands:
  enable [options]   Allow installs from these repositories' GitHub Actions
                     artifacts: this machine downloads them with its `gh auth`
                     and installs the APK or simulator .app on the agent's lease
  disable [options]  Turn installs from CI off (the allow-list is kept); with
                     --repo, remove only those repositories from the list and
                     leave installs from CI on
  status [options]   Show whether installs from CI are on, the allowed
                     repositories and branches, the download cache and whether
                     this machine's gh is signed in; --check also tries each
                     repository's artifacts
  help [command]     display help for command
```

### `tapdance host artifacts enable`

```text
Usage: tapdance host artifacts enable [options]

Allow installs from these repositories' GitHub Actions artifacts: this machine
downloads them with its `gh auth` and installs the APK or simulator .app on the
agent's lease

Options:
  --repo <owner/repo>  GitHub repository (owner/repo or its https://github.com
                       URL), repeatable
  --branch <name>      only artifacts of runs on this branch, e.g. main
                       (repeatable; replaces the list)
  --max-mb <n>         largest artifact, and APK or unpacked .app, in MB
                       (default 512)
  --no-check           skip checking that this machine's gh can read each --repo
                       and its Actions artifacts
  -h, --help           display help for command
```

### `tapdance host artifacts disable`

```text
Usage: tapdance host artifacts disable [options]

Turn installs from CI off (the allow-list is kept); with --repo, remove only
those repositories from the list and leave installs from CI on

Options:
  --repo <owner/repo>  remove this repository from the list (repeatable)
  -h, --help           display help for command
```

### `tapdance host artifacts status`

```text
Usage: tapdance host artifacts status [options]

Show whether installs from CI are on, the allowed repositories and branches, the
download cache and whether this machine's gh is signed in; --check also tries
each repository's artifacts

Options:
  --check     check that this machine's gh can read each repository and its
              Actions artifacts (needs the network)
  -h, --help  display help for command
```

### `tapdance host token`

```text
Usage: tapdance host token [options]

Hand a pairing token to the agent: copy it to the clipboard (default) or show it
once

Options:
  --label <name>  which pairing (default: the only one, or this machine's
                  hostname)
  --copy          copy it to the clipboard (the default)
  --show          print it once (it stays in your terminal's scrollback)
  -h, --help      display help for command
```

### `tapdance host status`

```text
Usage: tapdance host status [options]

Show the state of each `host up` step on this machine

Options:
  -h, --help  display help for command
```

### `tapdance host down`

```text
Usage: tapdance host down [options]

Stop hosting: remove the guard service and `tailscale serve` for its port
(tokens are kept unless --revoke)

Options:
  --revoke    also revoke every paired control machine and delete the pairing
              token files
  --all       everything: --revoke, plus end the worker's leases, shut down the
              emulators and simulators it created, stop it and remove its login
              service
  -y, --yes   do not ask for confirmation
  -h, --help  display help for command
```

### `tapdance connect`

```text
Usage: tapdance connect [options] [endpoint]

On the agent's machine: add a host's guard as a connect target (reads the token
from stdin), check it, and print MCP setup for Claude Code, Codex and Cursor.
Connect each host once; leases go to the host that serves the platform

Options:
  --name <name>             the target's name for `--target` and `tapdance
                            disconnect` (default: the host's first DNS label)
  --platform <platform...>  route only these platforms to this host (android,
                            ios; `any` clears an earlier limit); default:
                            whatever it serves
  --list                    list the connect targets and whether a token is
                            saved for each; changes nothing
  -h, --help                display help for command
```

### `tapdance disconnect`

```text
Usage: tapdance disconnect [options] <target>

On the agent's machine: remove a connect target (by name or endpoint) and its
saved token

Options:
  -h, --help  display help for command
```

### `tapdance machine`

```text
Usage: tapdance machine [options] [command]

On the agent's machine: create, list, stop, start and destroy phone machines in
your own Google Cloud (Android) or Scaleway (iOS) account, with your own
logged-in gcloud or scw

Options:
  -h, --help                             display help for command

Commands:
  create [options] [host-setup-args...]  Create a machine in your cloud account, set it up as a Tapdance host, join it to your tailnet and connect this computer to it. Run it again after a failure: it continues where it stopped
  list [options]                         List the machines this computer created, with cloud, type, state, age and an estimated cost so far
  stop <name>                            gcp: stop the VM (it then bills only its disk). Scaleway Macs cannot be stopped to save money
  start <name>                           gcp: start a stopped VM; Tailscale and the host come back by themselves
  auto                                   Auto mode: when the agent asks for a phone and no machine for that platform is up, this computer starts the stopped machine or creates one in your cloud; it stops itself when idle. `machine auto` shows the setting
  destroy [options] <name>               Remove the machine and everything created for it (VM and disk, network, firewall rule, ssh key, connect target), log it out of Tailscale, then check that nothing billable is left. Always asks you first, at a terminal
  help [command]                         display help for command
```

### `tapdance machine create`

```text
Usage: tapdance machine create [options] [host-setup-args...]

Create a machine in your cloud account, set it up as a Tapdance host, join it to
your tailnet and connect this computer to it. Run it again after a failure: it
continues where it stopped

Arguments:
  host-setup-args            after --: extra options for host-setup.sh on the
                             machine, e.g. -- --with-gh --android-build-sdk

Options:
  --cloud <cloud>            gcp (Android, a Google Cloud N2 VM) or scaleway
                             (iOS, a Scaleway Mac mini)
  --name <name>              the machine's name, also its connect target
                             (default: android for gcp, ios for scaleway)
  --project <id>             Google Cloud project id (default: gcloud's) or
                             Scaleway project id (default: scw's)
  --zone <zone>              gcp: default gcloud's compute/zone, else
                             us-central1-a; scaleway: default the first Mac zone
                             (fr-par-1, fr-par-3) with the offer in stock
  --type <type>              gcp: machine type (default n2-standard-4);
                             scaleway: Mac mini offer (default: the cheapest in
                             stock)
  --disk-gb <gb>             gcp: boot disk size (default 64)
  --idle-stop <minutes|off>  gcp: stop the VM after this many minutes without a
                             lease, request or build (default 30)
  --max-hours <hours|off>    gcp: stop the VM at the latest this many hours
                             after each start (default 8)
  --keep                     scaleway: do not schedule the Mac for automatic
                             deletion at the 24-hour mark
  --server-id <id|name>      scaleway: set up a Mac mini you already rented (its
                             id or name from the console) instead of renting one
  --new                      scaleway: rent a new Mac mini even when your
                             project already has one
  --label <name>             the pairing's name on the machine (default: this
                             computer's name)
  --tailscale-key            join the tailnet with a pre-approved auth key, read
                             with echo off (or from stdin), instead of a login
                             link you open
  --setup-ref <ref>          build Tapdance on the machine from this git ref
                             instead of installing tapdance-cli from npm at this
                             CLI's version
  --verbose                  show every line of the machine's setup, not only
                             its progress
  -y, --yes                  do not ask for confirmation (for scripts; read the
                             cost first)
  -h, --help                 display help for command
```

### `tapdance machine list`

```text
Usage: tapdance machine list [options]

List the machines this computer created, with cloud, type, state, age and an
estimated cost so far

Options:
  --project <id>  also look for Tapdance's VMs in this Google Cloud project
  -h, --help      display help for command
```

### `tapdance machine stop`

```text
Usage: tapdance machine stop [options] <name>

gcp: stop the VM (it then bills only its disk). Scaleway Macs cannot be stopped
to save money

Options:
  -h, --help  display help for command
```

### `tapdance machine start`

```text
Usage: tapdance machine start [options] <name>

gcp: start a stopped VM; Tailscale and the host come back by themselves

Options:
  -h, --help  display help for command
```

### `tapdance machine auto`

```text
Usage: tapdance machine auto [options] [command]

Auto mode: when the agent asks for a phone and no machine for that platform is
up, this computer starts the stopped machine or creates one in your cloud; it
stops itself when idle. `machine auto` shows the setting

Options:
  -h, --help     display help for command

Commands:
  on [options]   Turn auto mode on for a platform: android (a Google Cloud N2
                 VM) or ios (a Scaleway Mac mini, only with --accept-mac-day)
  off [options]  Turn auto mode off (for one platform with --platform); existing
                 machines stay, remove them with `tapdance machine destroy`
```

### `tapdance machine auto on`

```text
Usage: tapdance machine auto on [options]

Turn auto mode on for a platform: android (a Google Cloud N2 VM) or ios (a
Scaleway Mac mini, only with --accept-mac-day)

Options:
  --platform <platform>       android or ios
  --cloud <cloud>             gcp for android, scaleway for ios (the default for
                              each)
  --name <name>               the machine's name (default: the platform)
  --project <id>              Google Cloud or Scaleway project id (default: the
                              CLI's)
  --zone <zone>               as for machine create
  --type <type>               as for machine create
  --idle-stop <minutes|off>   android: stop the VM after this many idle minutes
                              (default 30)
  --max-hours <hours|off>     android: stop the VM at the latest this many hours
                              after each start (default 8)
  --delete-after-days <days>  android: remind you to destroy the machine once it
                              has been stopped this many days (default: never);
                              nothing is deleted automatically
  --accept-mac-day            ios: agree that each new Mac auto mode rents bills
                              at least 24 hours
  -y, --yes                   do not ask for confirmation
  -h, --help                  display help for command
```

### `tapdance machine auto off`

```text
Usage: tapdance machine auto off [options]

Turn auto mode off (for one platform with --platform); existing machines stay,
remove them with `tapdance machine destroy`

Options:
  --platform <platform>  android or ios (default: both)
  -h, --help             display help for command
```

### `tapdance machine destroy`

```text
Usage: tapdance machine destroy [options] <name>

Remove the machine and everything created for it (VM and disk, network, firewall
rule, ssh key, connect target), log it out of Tailscale, then check that nothing
billable is left. Always asks you first, at a terminal

Options:
  -h, --help  display help for command
```

### `tapdance login`

```text
Usage: tapdance login [options]

Sign in to Tapdance Cloud: check an API key with the service and save it in
~/.tapdance/credentials.json (mode 600). Prompts with hidden input. A key in
TAPDANCE_API_KEY is checked and used as it is, never saved

Options:
  --key-stdin  read the API key from stdin instead of prompting
  -h, --help   display help for command
```

### `tapdance logout`

```text
Usage: tapdance logout [options]

Release this session's lease on the Tapdance Cloud machine, then remove the
saved Tapdance Cloud API key and this computer's guard token for that machine

Options:
  -h, --help  display help for command
```

### `tapdance feedback`

```text
Usage: tapdance feedback [options]

Send one short note about Tapdance to its makers, through your Tapdance Cloud
account. Off until you run `tapdance config set --global feedback.enabled true`.
Say in one or two sentences what worked, or what failed or confused you. Leave
out secrets, personal data, app data, customer details and URLs: a note that
looks like it holds a secret or an email address is refused

Options:
  --sentiment <sentiment>  positive, neutral or negative
  --message <text>         the note, at most 2000 characters
  --feature <name>         the command or MCP tool the note is about, at most
                           100 characters
  --context <text>         what you were doing, at most 1000 characters
  -h, --help               display help for command
```

### `tapdance view`

```text
Usage: tapdance view [options]

Open a live view of this session's device in your browser (watch the agent, take
over, hand back)

Options:
  --host <host>        address to listen on (loopback by default; use SSH -L or
                       Tailscale to reach it)
  --port <port>        port to listen on
  --allow-host <name>  another name the page may be opened by (repeatable); this
                       machine's Tailscale names are allowed already
  --tailscale          serve the page over https on this machine's tailnet name
                       (tailscale serve), for live video; needs HTTPS
                       Certificates on the tailnet
  --share              instead of a local viewer: print a view-only link served
                       by the device's host, for someone else to watch (the
                       host's owner must allow share links)
  --ttl <minutes>      with --share: how long the link works in minutes, 1 to
                       240 (default 30; it also ends with the lease)
  --viewers <n>        with --share: how many browsers may open the link, 1 to 3
                       (default 1)
  --stop               revoke every share link of this session's device and
                       close their viewers
  --list               list this session's share links and who opened them
  -h, --help           display help for command
```

### `tapdance report`

```text
Usage: tapdance report [options]

Write a redacted, issue-ready bug report (environment, versions, doctor, lease)
to stdout or a file

Options:
  --title <text>       one-line summary
  --kind <kind>        bug | missing-feature | docs | field-test (default:
                       "bug")
  --steps <text>       what you ran, in order
  --expected <text>    what should have happened
  --actual <text>      what happened instead (paste the error)
  --evidence <paths>   comma-separated artifact paths (screenshots, logs) to
                       list
  -o, --output <file>  write to this file (for `gh issue create --body-file`)
  -h, --help           display help for command
```

### `tapdance tools`

```text
Usage: tapdance tools [options] [command]

External tools Tapdance can run for you, and whether they are installed here

Options:
  -h, --help      display help for command

Commands:
  list            Registered tools and install state
  doctor          Install state, versions, discovery commands and install
                  guidance
  versions        Installed versions
  help [command]  display help for command
```

### `tapdance tools list`

```text
Usage: tapdance tools list [options]

Registered tools and install state

Options:
  -h, --help  display help for command
```

### `tapdance tools doctor`

```text
Usage: tapdance tools doctor [options]

Install state, versions, discovery commands and install guidance

Options:
  -h, --help  display help for command
```

### `tapdance tools versions`

```text
Usage: tapdance tools versions [options]

Installed versions

Options:
  -h, --help  display help for command
```

### `tapdance tool`

```text
Usage: tapdance tool [options] <name> [args...]

Run an external tool with arguments unchanged: tapdance tool asc -- apps list

Options:
  --target <target>    where to run it: control (this machine; default)
  --timeout <seconds>  stop it after this long (default 600)
  -h, --help           display help for command
```

### `tapdance asc`

```text
Usage: tapdance asc [options] [args...]

Run the installed asc CLI with arguments unchanged (tapdance asc -- --help)

Options:
  --target <target>    where to run it: control (this machine; default)
  --timeout <seconds>  stop it after this long (default 600)
  -h, --help           display help for command
```

### `tapdance android`

```text
Usage: tapdance android [options] [args...]

Run the installed android CLI with arguments unchanged (tapdance android --
--help)

Options:
  --target <target>    where to run it: control (this machine; default)
  --timeout <seconds>  stop it after this long (default 600)
  -h, --help           display help for command
```

### `tapdance mcp`

```text
Usage: tapdance mcp [options]

Run the MCP server (stdio by default) so an agent gets Tapdance's device tools

Options:
  --http         serve Streamable HTTP instead of stdio
  --host <host>  HTTP: address to listen on (default: "127.0.0.1")
  --port <port>  HTTP: port (default: "4711")
  -h, --help     display help for command
```

<!-- END GENERATED COMMAND INDEX -->
