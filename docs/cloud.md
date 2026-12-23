# Tapdance Cloud

> **Status:** the Tapdance Cloud service is open. The client side described here ran against the
> deployed service in five recorded sessions (2026-12-11 twice, 2026-12-12, 2026-12-13, 2026-12-15), after one run against a
> real Tapdance Cloud machine with the service's code running locally. What has not run for real is
> listed in [What is verified](#what-is-verified).

With `provider: "cloud"`, your agent leases Android emulators on a machine that Tapdance Cloud runs for
your account. You need no machine of your own. The agent uses the same CLI commands and MCP tools as
with any other host.

Your account has one Android machine. Tapdance Cloud's API only creates and starts it. Device calls
(taps, screenshots, recordings, installs, logs) go from this computer straight to the
[worker guard](security/device-only-mode.md) on that machine over HTTPS. They never pass through the API.

iOS is not offered. For iPhones, use a Mac of your own (`local`, or `self-hosted` with
`tapdance connect`).

## Set it up

1. Make an API key in your Tapdance Cloud account. It is shown once.
2. Log in on the computer your agent runs on. The prompt hides what you type:

   ```bash
   tapdance login
   ```

   In CI, set `TAPDANCE_API_KEY` instead: every command uses the key from the environment and it is
   never written to disk, so there is no need to run `login` there. Never pass the key as an argument.
   `login` checks the key with the service and prints the account and its balance. It saves a key
   typed at the prompt or piped in with `tapdance login --key-stdin`; a key it finds in
   `TAPDANCE_API_KEY` is checked the same way but not saved, and `login` says so.

   A CI runner that starts each job with an empty `~/.tapdance` makes a new guard token on every
   lease. An account can hold 5 guard tokens from the last 7 days. After that the next lease is
   refused, with the service's own message and hint. A machine that is stopped lets the earlier
   ones go: the lease that starts it keeps only its own token. So jobs that stop the machine when
   they end (`tapdance device release --stop-machine`, the default of the
   [pull request action](guides/pull-request-proof.md)) do not reach the limit; jobs that leave it
   running still can. The service does this since 2026-12-23; it is tested in the service with a
   stand-in machine, and has not yet been seen over six jobs. To reuse one token, keep
   `~/.tapdance/credentials.json` between jobs, for example in your CI's cache (the file holds
   secrets, so keep that cache private). Deleting the machine in your Tapdance Cloud account removes
   its guard tokens.
3. Choose Tapdance Cloud for your user:

   ```bash
   tapdance init --mode cloud
   ```

   This writes `provider: "cloud"` to `~/.tapdance/config.json`. If that file already exists, set only
   the provider with `tapdance config set --global provider cloud`. `TAPDANCE_PROVIDER=cloud` works
   too, for one shell or one CI job.
4. Check it:

   ```bash
   tapdance doctor
   ```

5. Lease a phone, or ask your agent to:

   ```bash
   tapdance device lease --platform android
   ```

6. Get a first proof. Ask your agent to save the flow it tested as a scenario with a checkpoint and
   run it: the run says PASS, FAIL or UNSURE and writes `proof.html`. An example and a prompt that
   starts from nothing are in [Connect your agent](agents.md#a-first-proof).

### Only your own config can choose it

Tapdance Cloud uses your account's credit, so a repository must not be able to switch it on. A project
`tapdance.config.json` that sets `provider: "cloud"` is refused with `CONFIG_INVALID`, unless your
user config or `TAPDANCE_PROVIDER` already chooses `cloud`. Connect targets and the other
[security settings](configuration.md#security-settings-are-user-only) follow the same rule.

### Settings and environment variables

| Name | Where | Meaning |
| --- | --- | --- |
| `provider: "cloud"` | `~/.tapdance/config.json` | Lease from Tapdance Cloud. |
| `TAPDANCE_PROVIDER` | environment | `cloud` chooses Tapdance Cloud; another value overrides the config. |
| `TAPDANCE_API_KEY` | environment | The API key. It wins over the key `tapdance login` saved, and is never saved itself. |
| `TAPDANCE_CLOUD_URL` | environment | The API URL, `https://kappmaker.com/api/tapdance/v1` by default. Plain `http://` is refused except to a private address. Tests point it at a local mock. |

## What happens on the first lease

1. Tapdance makes a guard token on this computer and saves it. It sends the API only the token's
   SHA-256, a label (this computer's host name) and the Tapdance version, and asks for the machine
   (`POST /machines/ensure`).
2. When there is no machine yet, the service creates one. This takes a few minutes: the service sets up
   a new virtual machine with the Android emulator and the worker guard, and an HTTPS certificate for
   its address. A stopped machine is started instead, which is quicker. In the first real run, a
   new machine gave out its first device 6 min 53 s after the first lease call, and a stopped one
   after 86 s.
3. While the machine is on its way, the lease asks again as often as the service says.
   `tapdance device lease` waits up to 10 minutes (longer when `--wait` is longer), so a new machine
   is ready within one call. `tapdance run` waits the same 10 minutes when the scenario leases its own device, and tries that lease again for up to 10 minutes when it is refused with a retryable `NO_CAPACITY` or `PROVIDER_UNAVAILABLE`. The MCP tools
   `lease_device` and `run_scenario` and the SDK (unless `machineWaitSeconds` is given) wait up to about
   two minutes. If the machine is still not ready, the lease fails with a retryable
   `PROVIDER_UNAVAILABLE` that shows how far it got ("still creating (installing, 40%)"). Lease again a
   minute later; your agent does this on its own. When a call waited, the lease says for how long
   ("this call waited 53 s for the Android machine"): that is this call only, not the time since the
   first one.
4. When the machine is ready, Tapdance checks that its guard accepts this computer's token. A new
   token can take a moment to reach the machine, so a refusal is retried for up to 90 seconds. Then the
   lease goes ahead like on any other host.

Later leases send the same token hash and use the machine as it is. `tapdance doctor`,
`tapdance devices` and `tapdance workers` only read the machine's state (GET calls): they never
create or start it. When the machine is running and this session has a lease on record, `doctor` also
asks the machine whether it still has that lease, and warns when it has ended or is not listed. When the machine says the lease has ended, the record of it on this computer is forgotten, as `device status` does. Before the machine is ready, `devices` and `workers`
say that the first Android lease starts it. Once it is ready, `workers` lists it as the one worker,
from its guard's status (no operator token is needed).

## What this computer stores

Everything lives in `~/.tapdance/credentials.json`, written with mode 600:

| Entry | What it is |
| --- | --- |
| `cloud` | The API key and the API URL it was checked against. The key is sent only to that URL, never through a redirect and never over plain HTTP to a public host. |
| `cloudMachines.android` | The machine's address from the last time the service said it was ready, when the current guard token was made, and the label sent with it. A new token waits here until the machine has an address. |
| `tokens["<machine address>"]` | The guard token for the machine, kept like a [connect target's](configuration.md#credentials) token. |

The guard token is made on this computer. The Tapdance Cloud API only ever gets its SHA-256, so the
service cannot use it. The token itself goes only to the worker guard on your machine, over HTTPS, as
the key for device calls. The token lasts 7 days. A new one replaces it a day before it expires, or when the machine
still refuses it 90 seconds after the service said the machine was ready.

The machine stops on its own when no device has been leased for a while, and is billed until then.
To stop it at once, release with `tapdance device release --stop-machine`: the lease is released,
then the service is asked to stop the machine (`POST /machines/stop`). The machine belongs to the
account, so stopping it ends every session's device on it. The command does not stop it when it can
see another lease from this computer; leases from other computers are not visible to it, so stop only
when nothing else uses the machine. When the stop is refused or fails, the release has still happened
and the exit code is 4. The next lease starts the machine again. `logout` does not stop the machine.

`tapdance logout` first releases this session's lease on the machine, if it holds one, and stops its
background keepalive. When the machine cannot be reached, the lease is forgotten on this computer and
ends on its own at its time limit. Then `logout` removes the API key, the guard token and the
`cloudMachines` record from this computer. Tokens for your other hosts stay. The API key still works until you revoke it in your
Tapdance Cloud account, and `TAPDANCE_API_KEY`, when set, is not touched.

All `tdc_` API keys, `tdg_` guard tokens and `tdv_` share link secrets are redacted from output, logs
and errors.

## Feedback

You, or your agent, can send a short note about Tapdance to its makers. It is **off by default**:
nothing is sent until you turn it on in your own user config.

```bash
tapdance config set --global feedback.enabled true
tapdance feedback --sentiment positive --message "The lease was ready in one call."
```

A project `tapdance.config.json` cannot turn it on, and no environment variable does. To turn it off
again, run `tapdance config set --global feedback.enabled false`. While it is on, the MCP server also
lists the tool `send_feedback` and tells the agent that it may send one short note when its task is
done ([MCP](mcp.md#feedback-only-when-the-user-turned-it-on)). You do not need `provider: "cloud"`,
only a login (`tapdance login` or `TAPDANCE_API_KEY`).

What is sent, and where: one `POST /feedback` to the Tapdance Cloud API (`TAPDANCE_CLOUD_URL`), with
your API key as for every other call, and a JSON body with these keys only:

| Key | Content |
| --- | --- |
| `sentiment` | `positive`, `neutral` or `negative`. |
| `message` | The note, 1 to 2000 characters. |
| `feature` | Only when given: the command or MCP tool the note is about, at most 100 characters. |
| `context` | Only when given: what you were doing, at most 1000 characters. |
| `version` | The Tapdance version. |

What is never sent: logs, screenshots, recordings, `doctor` output, the host name, the operating
system, device details, file paths, or anything from your app. Tapdance sends a note only when
`tapdance feedback` or `send_feedback` is called, never on its own.

Before anything is sent, Tapdance checks the message, the feature and the context on this computer. A
field that looks like it holds a secret (anything Tapdance would redact from its own output: a token,
key or password) or an email address is refused, and nothing is sent. The check also looks for other
services' keys (payment `sk_live_…` and `pk_test_…` keys, AWS, Google, `sk-…` and Slack keys), the
first line of a private key, and any run of 32 or more letters, digits, `-` and `_` that mixes letters
and digits, which is what a key or a hash with no known prefix looks like. Tapdance does not clean the
text and send it anyway, and the refusal names the field, never the text. The service runs the same
check again and stores nothing it refuses. The check matches patterns, so it cannot know every secret:
leave out personal data, app data, customer details and URLs too.

| What you see | What happened | What to do |
| --- | --- | --- |
| `FORBIDDEN` "Sending feedback is off on this computer" | `feedback.enabled` is not `true` in your user config. Nothing was sent. | Run `tapdance config set --global feedback.enabled true` if you want to send feedback. |
| `USAGE` "The feedback … looks like it holds a secret (a token, key or password)" or "… an email address" | The named field failed the check on this computer. Nothing was sent. | Remove it and send again. |
| `USAGE` "The feedback … is longer than … characters", "The feedback message is empty" or "The feedback sentiment must be positive, neutral or negative" | A field is outside its limits. Nothing was sent. | Shorten or fix it and send again. |
| `AUTH_FAILED` "Not logged in to Tapdance Cloud" | No key is saved and `TAPDANCE_API_KEY` is not set. Nothing was sent. | Run `tapdance login`. Without an account, `tapdance report` writes a report you can post as an issue. |
| `NOT_SUPPORTED` "Tapdance Cloud: …" with the hint "Tapdance Cloud does not take feedback right now. Nothing was sent." | The service has feedback switched off. | Nothing to do; `tapdance report` writes a report you can post as an issue. |
| `USAGE` "Tapdance Cloud refused the request: …" | The service refused a field, for example because it found a secret or an email address the check here did not. | Follow the message and send again. |
| `PROVIDER_UNAVAILABLE` "Tapdance Cloud answered HTTP 429: …" | The account has sent its limit of notes for now. | Wait the time the hint says. Retryable. |

Feedback ran against the deployed service: one note with `tapdance-cli@0.5.0`
([evidence](testing/evidence/2026-12-11-feedback-first-note.md)), and 13 notes in the first field
session, 3 of them sent by the MCP tool `send_feedback`
([evidence](testing/evidence/2026-12-11-tapdance-cloud-field-test.md)). The refusals in the table above
ran only against a development copy of the service or a mock of the API.

## Share a live view

**Ran on a Tapdance Cloud machine, in real browsers**, on 2026-12-11 and 2026-12-12
([evidence](testing/evidence/2026-12-11-tapdance-cloud-field-test-2.md),
[evidence](testing/evidence/2026-12-12-tapdance-cloud-field-test-3.md)). Not run: a self-hosted host, a
link that runs out by time, a host with the switch off.

`tapdance view --share` prints a link to a page that shows this session's device live. The machine
serves the page itself, at `https://<machine address>/view/`. Send the link to the person who should
watch. They open it, press **Open live view** and see the screen. They cannot tap, type or take over.

```bash
tapdance view --share                        # one browser, 30 minutes
tapdance view --share --viewers 2 --ttl 15   # two browsers, 15 minutes
tapdance view --list                         # this session's links and who opened them
tapdance view --stop                         # revoke them all; open pages close at once
```

- The link's secret is made on this computer. The machine gets only its SHA-256, and the Tapdance
  Cloud API gets nothing. The link is printed once; `tdv_` secrets are redacted everywhere else.
- A link works in one browser unless you pass `--viewers` (3 at most). A second open is refused: a
  browser past the limit is told "This link has already been opened in the number of browsers it
  allows. Ask for a new one." The link plays in one tab of a browser, the one loaded last: an older
  tab says "This link is already open in another tab."
- A link ends at its time limit, 10 minutes after it was made if nobody opened it, when the lease is
  released or ends, and on `tapdance view --stop`. Open pages close at once.
- `tapdance view --list` shows only links that still work. A stopped, expired or ended link leaves
  the list: run `--list` before `--stop` to see who opened it.
- Anyone who opens the link sees everything on the device's screen. Send it over a channel you trust.
- The page says above the screen: "This is a test device. Do not type real passwords unless you own
  it."

The machine's guard must allow share links (`allow.shareLinks` in its policy).
`scripts/host-setup.sh --public-https` turns it on when it sets a machine up, unless the machine's
policy already sets the switch. A machine set up with an
older Tapdance answers `NOT_SUPPORTED` "This host's guard does not have share links yet", and one with
the switch off answers `FORBIDDEN` "Share links are off on this host (allow.shareLinks)". The
[CLI reference](cli-reference.md#share-links-view---share---list---stop) lists every flag and error,
and the [threat model](security/threat-model.md#share-links-tapdance-view---share) says what a link
can and cannot do.

## Errors and what to do

Every error has a code, a message and a hint. `--json` shows them as `error.code`, `error.message` and
`error.hint`. `tapdance doctor` shows the login, the balance and the machine's state in one go.

| What you see | What happened | What to do |
| --- | --- | --- |
| `AUTH_FAILED` "Not logged in to Tapdance Cloud" | No key is saved and `TAPDANCE_API_KEY` is not set. | Run `tapdance login`. |
| `AUTH_FAILED` "Tapdance Cloud did not accept this API key: it is wrong or was revoked" | The key is mistyped, or it was revoked in your account. | Make a new key in your account (a key is shown only once), then run `tapdance login`. If `TAPDANCE_API_KEY` is set, put the new key there: it is used before a saved key. |
| `AUTH_FAILED` "Your Tapdance Cloud key was saved for …, but TAPDANCE_CLOUD_URL points at …" | The key is sent only to the URL it was checked against. | Unset `TAPDANCE_CLOUD_URL`, or run `tapdance login` again with it set if you trust that URL. |
| `FORBIDDEN` with the hint "Top up at …, then lease again." | Your balance is below what a lease needs. | Top up at the address shown, then lease again. |
| `LEASE_LOST` "The lease on … ended: the Tapdance Cloud machine is not running (stopped)" | The machine stopped during your session, for example because the balance ran out. Its device went with it. | Lease again. If the lease is refused, the error says why; `tapdance doctor` shows the balance and the machine. |
| `LEASE_LOST` "This session's lease on … is on the Tapdance Cloud machine, and this computer has no guard token for that machine any more" | The session still records a lease, but the guard token is gone from this computer (for example `tapdance logout` from another session, or from an older Tapdance). Nothing here can reach that lease. | Lease again after the old lease has ended: it ends on its own at its time limit, and a new lease is refused until then (`NO_CAPACITY`, below). `tapdance device lease --platform android` then makes a new token and a new lease. `tapdance device release` forgets it and exits 0. |
| `PROVIDER_UNAVAILABLE` "Tapdance Cloud: the Android machine is still creating (…)" or "… still starting (…)" | The machine is on its way. A new one takes a few minutes. | Lease again in a minute. Retryable. |
| `PROVIDER_UNAVAILABLE` "The Tapdance Cloud machine did not accept this computer's guard token within 90 s, so a new one was sent" | The machine refused this computer's token, for example because it was deleted and made again since your last lease. Tapdance has sent the hash of a new token. | Lease again in a minute. Retryable. If it keeps happening, contact Tapdance Cloud support. |
| `NO_CAPACITY` "Tapdance Cloud: …" with the service's reason, for example "No machine is free right now." | The service cannot make more machines at the moment. | Wait the time the hint says, then lease again. Retryable; `tapdance run` does this by itself for up to 10 minutes. |
| `NO_CAPACITY` "The Tapdance Cloud machine runs one lease at a time, and another lease is still running on it" | Another session holds a lease on your machine, or a lease this computer can no longer release has not ended yet. | Run `tapdance device release` in the session that holds it, or wait until that lease ends, then lease again. Retryable; `tapdance run` tries again by itself for up to 10 minutes. |
| `PROVIDER_UNAVAILABLE` "Tapdance Cloud answered HTTP 429: …" | Too many requests with this key. | Wait the time the hint says, then try again. Retryable. |
| `PROVIDER_UNAVAILABLE` "Tapdance Cloud: …" with a hint to wait | The machine is being stopped or deleted. | Wait the time the hint says, then lease again. Retryable. |
| `PROVIDER_UNAVAILABLE` "Tapdance Cloud could not create or start the machine" or "… could not get the Android machine ready" | Creating or starting the machine failed on the service's side. | Lease again in a minute. If it keeps failing, contact Tapdance Cloud support. |
| `NOT_SUPPORTED` "Tapdance Cloud is not open yet" | The service is switched off. | Until it opens, run phones on a machine of your own, for example with `tapdance machine create`. |
| `FORBIDDEN` "Tapdance Cloud: …" with the hint "Contact Tapdance Cloud support." | The account is suspended. | Contact Tapdance Cloud support. |
| `NOT_SUPPORTED` "Tapdance Cloud runs Android devices only for now" | You asked for an iOS device. Tapdance refuses it before it calls the service. | Lease `--platform android`, or use a Mac of your own for iOS. |
| `CONFIG_INVALID` "… sets provider "cloud", but only ~/.tapdance/config.json or TAPDANCE_PROVIDER can choose it" | A project `tapdance.config.json` asks for Tapdance Cloud. | Run `tapdance config set --global provider cloud` if you want it, or remove `provider` from that file. |
| `CONFIG_INVALID` "Tapdance Cloud named … for its machine, and this computer already keeps another token for that address" | A token for another host is saved at the address the service gave. Tapdance never overwrites it. | If that address is no longer one of your hosts, remove it with `tapdance disconnect`, then lease again. |
| `USAGE` "Tapdance Cloud refused the request: …" | The service does not accept the request: the account already has 5 guard tokens from the last 7 days (see [Set it up](#set-it-up), step 2), or this version of Tapdance sent something the service does not know. | Follow the hint. When the service gives none, update Tapdance; if it still fails, report the message. |
| `PROVIDER_UNREACHABLE` "Could not reach Tapdance Cloud at …" | No network path to the API. | Check this computer's network connection and try again. |
| `PROVIDER_UNREACHABLE` "The Tapdance Cloud machine at … is not reachable, so it is probably stopped (it stops when idle and when the balance runs out)" | Nothing answers at the machine's address, usually because the service stopped it. | `tapdance doctor` shows the machine and your balance; `tapdance device lease --platform android` starts it again. Retryable. |
| `AUTH_FAILED` from the machine on `devices`, `device status` or a device call, with the hint "Run `tapdance device lease --platform android` …" | The machine's guard refused this computer's guard token. | Lease again (if this session still holds a lease, run `tapdance device release` first). The lease sends the token to the machine again, and makes a new one if the machine still refuses it after 90 seconds. |
| `USAGE` "Refusing to send the Tapdance Cloud key to http://…" | `TAPDANCE_CLOUD_URL` is plain HTTP to a public host. | Unset `TAPDANCE_CLOUD_URL`, or use an `https://` URL. |

## What is verified

- One run against a real Tapdance Cloud machine on 2026-12-10, with `tapdance-cli@0.4.0` from npm and
  the service's code running locally with its real Google Cloud driver: login, the first lease, device
  use over public HTTPS, idle stop, a lease on a stopped machine, logout, and stop and delete through
  the service's API (the CLI has no command for them)
  ([evidence](testing/evidence/2026-12-10-tapdance-cloud-real-run.md)).
- Unit tests, against a mock of the API (a local HTTP server on `127.0.0.1`) and a fake worker
  guard: `packages/sdk/src/cloud/cloud.test.ts`, `packages/sdk/src/tapdance.test.ts`,
  `packages/cli/src/cloud-login.test.ts`, `packages/cli/src/cli.test.ts` and
  `packages/core/src/core.test.ts`.
- Five sessions against the deployed service: on 2026-12-11 with `tapdance-cli@0.5.0`
  ([evidence](testing/evidence/2026-12-11-tapdance-cloud-field-test.md)) and with `tapdance-cli@0.6.0`
  ([evidence](testing/evidence/2026-12-11-tapdance-cloud-field-test-2.md)), on 2026-12-12 with
  `tapdance-cli@0.6.1` ([evidence](testing/evidence/2026-12-12-tapdance-cloud-field-test-3.md)), on
  2026-12-13 with a client built from `main`
  ([evidence](testing/evidence/2026-12-13-proof-broken-builds.md)), and on 2026-12-15 with
  `tapdance-cli@0.8.0` ([evidence](testing/evidence/2026-12-15-telegram-vps-agent-run.md)): the
  first lease on a new machine, idle stop, a lease on a stopped machine, `device release
  --stop-machine`, installs, UI actions, screenshots, recordings, logs, scenarios and the MCP server
  over stdio. Each file lists what failed in that session.
- [Feedback](#feedback) ran against the deployed service: one note
  ([evidence](testing/evidence/2026-12-11-feedback-first-note.md)) and 13 notes in the first session, 3
  by the MCP tool. Its refusals have unit tests against a mock of the API only
  (`packages/sdk/src/cloud/feedback.test.ts`, `packages/cli/src/feedback.test.ts`,
  `packages/mcp/src/feedback.test.ts`).
- [Share links](#share-a-live-view) ran on a Tapdance Cloud machine in real browsers in the second and
  third sessions. A self-hosted host, a link that runs out by time and a host with the switch off have
  not run; those have unit tests against a fake Simlock and a mocked host only
  (`packages/cli/src/guard/share.test.ts`, `packages/cli/src/view-share.test.ts`).
- Not run: credit running out on a real machine, and a second computer on one account. Buying credit
  is not covered by an evidence file here.
- The waits above follow the service's API contract. Create and start times come from the run on
  2026-12-10; the first three sessions' own times are in their evidence files.
- [STATUS.md](../STATUS.md) rows M-08 and C-08 track this; C-09 and S-08 track feedback.
