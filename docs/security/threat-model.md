# Threat model: what a token can do

What someone who holds a Tapdance token can do to a **host** (the machine with the devices), what
limits it, and what Tapdance does not protect against. Terms are in the [glossary](../glossary.md).

Plan for the agent's machine being compromised. A token lives there (often on a Linux VPS), so whatever
the token allows is what an attacker gets. The same goes for the agent itself, the repository it works
on, and the app under test: treat all of them as untrusted input.

## The facts to remember

1. **Leasing is not a sandbox.** A lease reserves a device for one session. It does not isolate the
   agent from the host that runs the device, and two agents on one host are not isolated from each
   other's files. A service for strangers would need a separate host or VM per tenant.
2. **Device-only mode is the boundary.** In device-only mode the agent's machine holds a **pairing
   token** (`tdg_…`) and reaches only the **guard**, which allows a fixed list of device actions. It is
   the setup proven across machines, and the right one for any machine you care about. See
   [device-only mode](device-only-mode.md).
3. **A Simlock agent token is close to shell access on the host,** as the user that runs the worker.
   Simlock's `exec` runs `adb` and `simctl` commands there for a lease's holder, `simctl spawn` alone
   can start any program, and agent-device runs there too. Simlock's own docs say to treat an agent
   token like shell access. This is the token of [gateway mode](../deployment/gateway-mode.md) and of a
   worker reached without a guard. Tapdance offers no raw shell, `adb` or `simctl` tool, but anyone who
   holds such a token can call Simlock's HTTP API directly.
4. **A worker that joins a gateway gives the gateway operator rights over it.** Join only a gateway you
   trust as much as the host itself. `tapdance worker login` refuses unless you pass
   `--accept-gateway-exec`. Gateway, operator and join tokens are covered in
   [gateway mode](../deployment/gateway-mode.md).
5. **Remote use needs TLS or a private network.** Simlock, the guard, the viewer and the MCP HTTP server
   speak plain HTTP. Use Tailscale (as `host up` does), WireGuard, an SSH tunnel, or a reverse proxy with
   HTTPS. Tapdance refuses to send a token over plain `http://` or `ws://` to a public address.
6. **Tokens never go in config files.** See [tokens and where they live](#tokens-and-where-they-live).

## What a pairing token can do

Per policy area (`allow.*` in the host's policy, and the token's scopes):

| Area (`allow.*`) | Android emulator | iOS simulator |
| --- | --- | --- |
| `interaction`, `inspection`, `screenshots`, `recording`, `streaming`, `input` | Drive and watch the emulator. | Drive and watch the simulator. |
| `install` | Install an APK into the emulator, a separate VM. | **Install a simulator app, which runs as an ordinary macOS process under the account that runs the worker.** It is not sandboxed the way an app on an iPhone is: it can read that account's files (home folder, SSH keys, browser data) as far as macOS privacy controls (TCC) allow. Installing an iOS app is code execution on the Mac. |
| `files` | Files in the emulator's shared storage or a debug app's sandbox. | Files in Photos, the Files app or an app's container, resolved by the guard; no Mac paths. |
| `deviceShell` | A shell **inside the emulator's VM** (wiped at release). Code there can reach the host's loopback services through the emulator network (10.0.2.2). | Not offered: a simulator shell would be a Mac shell. |
| `settings`, `perf`, `logs`, `notifications` | Device-only changes and readings. | Device-only changes and readings. |
| `physicalDevices` (off by default) | Phones enrolled with Simlock, with their owner's data. | Same. |

The guard refuses everything that reaches the host directly: host shells, `simctl spawn`, `adb push`/`pull`
of host paths, port forwarding, profiles written to host paths, macOS privacy permissions. See
[what the guard enforces](device-only-mode.md#what-the-guard-enforces-on-the-host).

`simctl spawn` passes only as fixed programs with fixed arguments. For the simulator's Reduce Motion
that is `defaults read` and `defaults write … -bool true|false` of the one key `ReduceMotionEnabled`
in `com.apple.Accessibility`: a client chooses on or off and nothing else. The read is under
`allow.inspection` and the write under `allow.settings`, both on by default, so a guarded host passes
them after an upgrade without its owner changing anything; with `allow.settings: false` the write is
refused again.

## Host builds and installs from CI

Both are off until the host's owner turns them on, and both need a token with the `install` scope.

**Host builds run your repository's code on the host.** A [host build](../guides/host-builds.md)
fetches a repository the owner allowed (`tapdance host builds enable --repo …`) and builds it. Xcode Run
Script phases and Gradle build scripts run any command, as the hosting account: building is code
execution on the host by design, and Tapdance does not sandbox it. A token holder can ask for any
commit of an allowed repository, unless the owner limits builds to protected branches
(`--protected-ref main`), so a push to a feature branch cannot get code built. The git credentials (the
host's `gh` login or a deploy key) stay on the host. What a compromised host leaks:
[private repositories](../guides/private-repositories.md#if-the-host-is-compromised).

**Installs from CI use the host's GitHub login.** With `tapdance host artifacts enable --repo …`, the host
downloads a GitHub Actions artifact with its own `gh` token and installs it on the lease
([CI builds](../guides/ci-builds.md)). The token never leaves the host; the agent only names the
repository and the artifact. Give `gh` a fine-grained, read-only token for the repositories it needs,
limit runs to branches you trust (`--branch main`), and remember that an iOS app from CI is still code
that runs as the hosting account.

## Several hosts: one token per host

An agent's machine can have several **connect targets**, for example a Linux host for Android and a Mac
for iOS. Each host has its own guard and its own pairing token. `tapdance connect` stores each token in
`~/.tapdance/credentials.json` (mode 600) under its host's origin, and Tapdance sends it only to that
origin. One leaked token reaches one host, and revoking it on that host leaves the others working.
`TAPDANCE_TOKEN` is never used for connect targets, and a project's `tapdance.config.json` cannot
redirect a saved token to another server ([token binding](../configuration.md#token-binding)).

## What limits the damage

1. **A dedicated, standard account** for hosting (not your own, not an administrator). Then an iOS
   app, a build script, or an escape from a simulator or emulator runs with that account's rights only:
   it cannot read your home folder, keychain or browser sessions, and cannot become root. On macOS,
   `infrastructure/scripts/macos-create-worker-account.sh` sets one up (not run yet). `host up` refuses
   an administrator account unless you pass `--allow-admin-account`, and prints this warning at the end.
   A rented Mac or a cloud VM that holds nothing of yours is the other way.
2. **A token with fewer areas.** `tapdance host up --scope interaction,inspection,screenshots,streaming,input`
   (or `worker guard pair --scope …`) issues a token that can drive and watch devices but not install
   apps, copy files or open a device shell. A host build installs its app on the lease, so it needs the
   `install` scope too. A scope never adds what the host policy turns off; both must allow a request.
   `worker guard tokens` and `host status` show each token's scopes, age and expiry.
3. **Short-lived, revocable tokens.** Pairing tokens expire (7 days by default, `limits.tokenDays`), and
   `tapdance worker guard revoke <id|all>` or `tapdance host down --revoke` stops them on the next
   request.
4. **The network.** The guard listens on loopback and is reached through Tailscale. A Tailscale ACL that
   lets only the agent's machine reach the guard's port keeps the rest of the tailnet out:

   ```json
   { "action": "accept", "src": ["<agent machine's 100.x address or tag>"], "dst": ["<this host's 100.x address or tag>:4720"] }
   ```

   With `host up --tailscale-ssh`, a shell over Tailscale SSH bypasses the guard altogether: limit the
   tailnet policy's `ssh` rule to your own devices in `src` (not the agent's machine) and to the hosting
   account in `users` (no root).
5. **The host policy** (`~/.tapdance/worker/policy.json`) turns whole areas off for every token, for
   example `allow.install: false` or `allow.deviceShell: false`.
6. **The audit log** (`~/.tapdance/worker/audit.log`, `tapdance worker guard audit`) records every
   request with its token id, so you can see what a token did.

## Running a host safely

| Do | Why |
| --- | --- |
| Host from a dedicated account with no sudo (on Linux servers, the `tapdance` user in the [dedicated server guide](../deployment/dedicated-linux-server.md)). | Everything the devices and builds do runs as this account. |
| Open no inbound ports on the host. | The guard is reached over Tailscale. Allow ssh only from your own addresses, or through IAP or SSM. |
| Never expose `adb`, the emulator console, Simlock's adb server port (5038) or Simlock's HTTP port on a network. | They are unauthenticated or token-only device control. |
| Pair one token per agent's machine, and label it. | You can revoke one without breaking the others. |
| Keep cloud credentials, signing keys and personal secrets off hosts. | Anything the hosting account can read, an installed iOS app or a build script can read. |
| On a Mac host, keep Apple signing certificates and App Store Connect keys off it unless it must sign builds; prefer a separate keychain and account. | Same reason. Tapdance gives guidance only; it does not manage them. |
| Keep Simlock's `capabilities.tunnel` off (the default; Tapdance never turns it on). | It reverses device ports to a lease holder's machine. |
| Keep Tapdance up to date on the host and the agent's machine. | Old versions miss fixes. Tapdance pins Simlock 0.12.0. |

## Tokens and where they live

| Token | Who has it | Stored at | If it leaks |
| --- | --- | --- | --- |
| Pairing token (`tdg_…`) | One agent's machine, for one host | `~/.tapdance/credentials.json` (mode 600) on the agent's machine, under the host's origin; only a hash on the host | The guard's device API on that host, within its policy and the token's scopes. Revoke it on the host: `tapdance worker guard revoke <id>`. |
| Simlock agent token (`slk_…`) | An agent's machine in gateway mode, or one talking to a worker directly | `~/.tapdance/credentials.json` (mode 600, bound to its endpoint), or `TAPDANCE_TOKEN` | Close to shell access on the host or on every worker of that gateway. Revoke it ([gateway mode](../deployment/gateway-mode.md)). |
| Operator and worker join tokens | You, and each joined worker | See [gateway mode](../deployment/gateway-mode.md) | See gateway mode. |
| Viewer key | One browser | URL fragment, then an `HttpOnly` cookie; dies with `tapdance view` | Control of that one leased device until the viewer stops. |
| Share link secret (`tdv_…`) | Whoever the lease's owner sent the link to | URL fragment of the link; only its SHA-256 on the host, in the guard's memory | Watching that one leased device, with no input, in as many browsers as the link allows (1 by default), until it is spent, expires or is revoked: `tapdance view --stop` ([share links](#share-links-tapdance-view---share)). |
| MCP HTTP bearer | Remote MCP clients | `TAPDANCE_MCP_TOKEN`, or printed once at start | Acts as an agent through that MCP server. |

Rules Tapdance enforces:

- Config files never hold tokens. Loading a config with `token` or `operatorToken` in it fails, and
  `tapdance config set` refuses token-like keys. `tapdance connect` and `tapdance config set-token`
  (hidden input or stdin) store tokens; environment variables work too.
- A saved token is sent only to the origin it was saved for.
- Error messages, `tapdance report` and tool output (including saved output files) redact Simlock
  secrets (`slk_…`), pairing tokens (`tdg_…`), share link secrets (`tdv_…`), bearer headers, JWTs,
  private keys and viewer keys.
- The operator token is loaded only for fleet views (`tapdance workers list`, `doctor`); MCP tools and
  device commands never get it.
- MCP tools never return enrollment secrets, and there is no MCP tool for a shell on the host, `adb` or
  `simctl`. The only shell is `device_shell`, inside a leased Android emulator. Tapdance uses Simlock's
  `exec` internally for a fixed list of commands only (`device-commands.ts`).

**Never commit tokens.** That includes `.env` files, Terraform variable files and state, CI logs and
screenshots of terminals. If one leaks, revoke it on the host (`tapdance worker guard revoke <id>`) or
on the gateway.

## Devices and data

- Simlock leases only devices it created. Your own AVDs and Xcode simulators are never handed out.
- A released device is wiped. Installed apps and their data are gone.
- Artifacts (screenshots, recordings, logs) are written on the agent's machine under
  `artifacts.directory/<session>/`. They can contain whatever was on screen, including test account
  details; treat the directory as sensitive and keep it out of git.
- The viewer controls the leased device while it runs: anyone with its link who can reach its port can
  drive it ([browser viewer](../deployment/browser-access.md#how-the-link-is-protected)).
- A share link shows the leased device's screen to whoever opens it first, without input
  ([share links](#share-links-tapdance-view---share)).

## Share links (`tapdance view --share`)

**Ran on a Tapdance Cloud machine, in real browsers** ([STATUS.md](../../STATUS.md) V-06). Not run on
a self-hosted host; the audit log was not inspected in those runs. Otherwise unit-tested, with a fake
Simlock and no browser.

A share link lets a person without a token watch one leased device in a browser. The guard serves the
page itself, at `https://<host>/view/`. It is off unless the host's owner sets `allow.shareLinks`
([policy file](device-only-mode.md#the-policy-file)); `scripts/host-setup.sh --public-https` sets it
when the policy file does not set it already.

What a person with a link can do: watch that one device's screen while the link and the lease last.
What they cannot do: tap, type, take over, install, read logs or files, see another lease, or reach
any `/v1` route. The page has no input code and the guard has no input route under `/view/`.

Links are for emulators and simulators. The guard refuses to make one for a physical phone's lease
(`403` "Share links are for emulators and simulators, not for physical phones").

| Threat | Control |
| --- | --- |
| Someone other than the lease's owner makes or reads links | Create, list and revoke are `/v1` routes with the same check as every lease route: the pairing token must own the lease, or the answer is `404`. The token also needs `streaming`. |
| The host, or a copy of its memory or logs, gives a link away | The secret (`tdv_` and 32 random bytes) is made on the agent's machine. The host gets only its SHA-256 and keeps it in memory, never on disk. The secret, its hash and the session cookie are never logged. A guard restart ends every link. |
| The link leaks through a server log, a `Referer` header or a link preview | The secret is in the URL fragment, which browsers do not send. The page sends it only after a person presses the button, so fetching the URL spends nothing. The page then removes it from the address bar. Every answer carries `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. |
| A second person uses a link after the first | A link admits one browser unless its owner asked for more (3 at most). Later opens are refused, and the page says the link has already been opened in the number of browsers it allows. `tapdance view --list` shows each open with its time and address. |
| A link outlives its purpose | It ends at its time limit (30 minutes by default, 240 at most), 10 minutes after it was made if nobody opened it, when the lease is released or ends, when the owner's token is revoked or expires, on `tapdance view --stop`, and when the guard stops. Open streams are closed in the same step. A lease that ends at Simlock without a release, and a token that is revoked or expires, are noticed within about 2 seconds. The time limit and the token check do not wait for Simlock: a Simlock that is slow or does not answer cannot hold them up. A lease check waits at most 2 seconds, and after three in a row with no usable answer the lease's links end ("lease could not be checked"). |
| Guessing a secret | 256 random bits. Wrong secrets are limited to 5 a minute per address and 30 a minute for the whole guard; further wrong ones get `429`. Hashes are compared in constant time. Unknown, expired and revoked links get the same answer. A link that is live and full answers the same `403` with the code `spent` beside the message, only to a request that presented that link's own secret (same origin, right host), so only someone who already holds the link learns that it is full. |
| Someone keeps a link's holder out by sending wrong secrets | The limit counts and refuses only secrets that match no live link. A secret that matches a live link is looked up first and is never answered `429`, and its own refusals (wrong `Origin`, wrong host, no place left) are not counted. |
| The browser session is used as a token | The session is a random 256-bit cookie (`__Host-td_view`; `Secure`, `HttpOnly`, `SameSite=Strict`) that only the `/view/` paths read. No `/v1` route reads cookies. A request to `/view/` that carries an `Authorization` header is refused. |
| A viewer asks for another device | Nothing in a `/view/` request names a lease, a host or a URL. The lease is the one the link was made for. |
| Another website acts through the viewer's browser | `POST` requests need an `Origin` equal to `https://` plus the `Host` header, `Sec-Fetch-Site: same-origin` when the browser sends it, and the `Host` the link was made under. The cookie is `SameSite=Strict`. The page cannot be framed (`frame-ancestors 'none'`, `X-Frame-Options: DENY`). |
| A page on another host of the same site (a sibling machine's name) reads the stream with the viewer's cookie | `SameSite` does not stop a sibling host. The stream and the status read are refused unless `Sec-Fetch-Site` is absent or `same-origin`, so a same-site or cross-site page's request gets `403`. Every `/view/` answer carries `Cross-Origin-Resource-Policy: same-origin`. A session's stream goes only to a request that carries the id the page's script made for its page load (32 hex characters in the `X-View-Page` header, `400` without it), which a plain cross-site request cannot send. |
| Script injection in the page | The Content-Security-Policy allows scripts, styles and connections from the same origin only, and no inline script or style. The page loads nothing from other sites. Text that comes from the stream is written as text, never as markup. |
| Many viewers slow the device down, or hold the host's memory | At most 3 open streams per lease across its links, and one per browser session. The newest page load has it: a reload, or a reconnect after a connection that died without closing, takes the stream over, and the tab it replaced gets `409` and says "This link is already open in another tab." It does not get the stream back, so two tabs do not take turns. A session starts at most one stream a second. A viewer whose connection takes no bytes for 30 seconds is dropped. Simlock gets 15 seconds to start a stream. A lease holds at most 3 links that still have a free place, and a token makes at most 10 links an hour. |
| The host sends the agent's terminal hostile text | `tapdance view --share`, `--list` and `--stop` read at most 64 KB of the host's answer, refuse one that is not in the expected shape, and replace control characters in everything the host sent before printing it. |
| A viewer types a real password into an app on the device | The page shows a fixed notice above the screen: "This is a test device. Do not type real passwords unless you own it." Viewers cannot type through the page at all. |
| Nobody can tell what happened | The audit log records each link made, each open (allowed, or refused with the reason), a stream's start and its end with its length in seconds and bytes (at most one of each a minute for a browser session, so a page that reconnects all day cannot fill the log), and each link's end with its cause. Entries name the link's id, never the secret, its hash or the cookie. Refusals anyone can repeat without a link (no session, an unknown path, the switch off, a token on a `/view/` path) and the repeated refusals of one link are written once a minute for each kind, so such requests cannot fill the log. |

What remains:

- Whoever holds an unspent link can watch. Everything on the screen is visible to them, and they can
  record their own screen. Send links over a channel you trust, and stop them when done.
- The address shown by `--list` is the one the TLS proxy on the host reports. A process on the host
  itself can claim any address, so the per-address limit does not bind it; the limit for the whole
  guard does.
- The guard cannot see TLS. A process on the host that already holds a link's secret can open it over
  loopback, with the headers a browser would send, and claim any address.
- After a lease ends at Simlock without a release, its viewers keep watching until the next check:
  about 2 seconds, or up to ten checks of 2 seconds each when Simlock does not answer.
- A Simlock that does not answer ten checks in a row (about 20 to 40 seconds) ends the links of its leases, even if the leases
  survive. Their owner makes new ones.
- The same-site check relies on `Sec-Fetch-Site`. A browser too old to send it is not covered against
  a page on a sibling host.
- A link with a secret is always opened as that link. Opening a spent link again in the browser that
  already used it says the link has already been opened in the number of browsers it allows; the tab
  that is open keeps working, and so does a reload of it.
- A browser keeps one session for a host. Opening a second link to the same host in it replaces the
  first link's session: the first tab keeps its stream while the connection lasts, then stops with
  "This tab stopped: another live view was opened in this browser." and never shows the second
  link's device. The first link's place is spent.
- If the guard cannot read its token list, it ends the links ("owner token could not be checked")
  instead of leaving their streams open.
- A guard with share links off answers `/view/` with `404` and without `Strict-Transport-Security`.
  With them on, every `/view/` answer tells the browser to use `https://` for that host name for a
  year.
- The cookie needs `https://`. Behind plain HTTP a browser does not keep it, and the page never gets
  past the button.

## Not covered yet

- An allow-list of apps a token may install (by bundle id or package): the guard sees an upload, not
  the app inside it.
- Per-request approval by the person (for example, approving an install in the viewer).
- Builds in a disposable VM. Host builds run as the hosting account.
- Mutual TLS, replay protection and short-lived per-session tokens. Transport security comes from
  Tailscale.
- OS and virtualization bugs. The guard's tests prove the API boundary only; a bug in the Simulator,
  the emulator, agent-device or the OS is outside it. A dedicated account limits the damage.
