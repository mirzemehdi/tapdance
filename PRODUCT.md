# Tapdance — product requirements

> "Let your agent put your app through its paces."

This file is the single list of what Tapdance must do. It merges the original brief and every addendum
the product owner has written so far, each requirement with a stable ID. [STATUS.md](STATUS.md) tracks
each ID: done and verified on real devices, done but only unit-tested, partial, not started, or blocked.
When a new requirement arrives, add it here first (new ID, never reuse one), then add its row to
STATUS.md.

**Product principle.** Tapdance orchestrates; existing tools execute; AI agents use everything through
one consistent interface. Simlock owns device orchestration, agent-device / AXe / Google's Android CLI
own device automation, Xcode builds, the official `asc` CLI owns App Store Connect, fastlane `supply`
owns Google Play publishing. Tapdance owns sessions, routing, workers, artifacts, safety and the
CLI/MCP/SDK surface. One CLI. One MCP interface. Android and iOS. Local, self-hosted or managed cloud.

Sources: the brief (B), the Google Cloud section (G), BYOI and remote workers (W), laptop-as-worker (L),
local device worker and remote emulator access (D), iOS and cloud Mac workers (I), AXe (X), App Store
Connect CLI (A), integrate existing tools (T), Google's Android CLI (N), protecting personal Macs (S),
product vision and lifecycle (V), and the owner's short notes in chat (C).

**First public release focus (owner, C):** be excellent at three things — (1) get an Android or iOS
device from any supported worker, (2) let Claude Code or Codex actually interact with the app, (3)
return useful screenshots, recordings and test evidence. Everything else is product direction, built
phase by phase (§19).

---

## 1. Vision and business model

| ID | Requirement | Src |
| --- | --- | --- |
| P-01 | Agents (Claude Code, Codex, Cursor, any MCP client) can find, lease, install, launch, inspect, tap/swipe/scroll/type, screenshot, record, read logs, run E2E flows and release Android emulators and iOS simulators. | B1 |
| P-02 | Primary interfaces: CLI, MCP server, programmatic SDK. A dashboard is not a priority. | B1 |
| P-03 | Community edition is free, open source and fully useful without an account: local devices, self-hosted Linux and Mac workers, CLI, MCP, local artifacts. | B2 |
| P-04 | Managed cloud (hosted emulators/simulators, queues, artifact storage, usage billing) is future and paid. No subscriptions, payments, commercial dashboard or hosted fleet in the MVP. | B2, B14 |
| P-05 | A hosted provider must plug in later without changing CLI commands, MCP tools or SDK contracts; the only difference is the configured provider. | B2, W2, D12 |
| P-06 | The device location is transparent to the agent: same tools whether the device is on this computer, a laptop, a home server, a Google Cloud N2, another self-hosted machine, a cloud Mac, or future managed infrastructure. | D14, I10 |
| P-07 | A developer never needs KVM on their coding VPS to test a mobile app. | D14, L |

## 2. Reuse before building

| ID | Requirement | Src |
| --- | --- | --- |
| R-01 | Investigate Simlock first (README, CLI, MCP, HTTP API, worker, gateway, config, license, code) and reuse its leasing, queueing, provisioning, worker and gateway engine. Contribute upstream where a change belongs there; fork only when necessary. | B3, B14 |
| R-02 | Record the decision in `docs/architecture-decision.md`: what is reused, what Tapdance adds, what is out of scope. | B3 |
| R-03 | Check licenses; never copy upstream code without notices; credit authors and sources wherever code or ideas are taken. | B3, C |
| R-04 | Before any new capability: search for existing tools, read their repos/docs, check license, maintenance and interfaces (CLI, SDK, MCP, HTTP); integrate; build custom code only for genuine gaps and document why. | T2, T13 |
| R-05 | Treat external tools as first-class dependencies through their official interface; reuse existing MCP servers where practical instead of competing ones. | T3, T5 |
| R-06 | Investigate DeviceDeck, Loupe (bmcreations/loupe) and simslim (MobAI-App/simslim) for streaming, co-control and simulator efficiency. | W5, C |
| R-07 | Remove Tapdance code when an upstream tool gains the capability natively; avoid compatibility layers. | T13 |

## 3. Architecture

| ID | Requirement | Src |
| --- | --- | --- |
| A-01 | TypeScript, Node.js, pnpm workspaces, official MCP TypeScript SDK, Zod, Vitest, strict TypeScript, current stable dependencies. No database unless required. | B4 |
| A-02 | Layers: core (contracts), CLI, MCP server, device-provider abstraction, SDK. | B4 |
| A-03 | Provider interface: discover, list, lease, status, renew, release, install, launch, inspect UI, interact, screenshots, recordings, logs. Initial providers: local Simlock and self-hosted Simlock gateway; future Tapdance Cloud as a documented extension point, never a fake implementation. | B8 |
| A-04 | No coupling of core logic to Google Cloud, AWS, Scaleway or any machine provider. | B8, G |
| A-05 | Separate orchestration (gateway: discovery, availability, leasing, expiry/renewal, ownership, worker registration/health, routing) from execution (worker: emulator/simulator start, install, interaction, screenshots, recordings, logs, cleanup). | W4, D2 |
| A-06 | A machine-provider abstraction for Mac hosts (create, provision, start, stop, health, connect, remove) may exist, but provider integrations come later; manual provisioning plus worker install comes first. | I4 |
| A-07 | A small tool registry tracks integration metadata (name, description, executable, install status, version, OS, preferred location, env, install docs, license, health check) — never a catalogue of the tool's commands. | T8 |
| A-08 | Keep the codebase small and maintainable; no Kubernetes or microservices. | B14 |

## 4. Deployment modes

| ID | Requirement | Src |
| --- | --- | --- |
| M-01 | Mode A, local: Tapdance and the emulator/simulator on the same machine (`tapdance init --mode local`). | W2, D12 |
| M-02 | Mode B, remote local-device: agent on an ordinary VPS (no KVM); the developer's laptop/Mac is the worker. **Core feature, implemented before requiring any cloud.** | L, D1 |
| M-03 | Mode C, bring your own cloud: worker on Google Cloud N2, OVH with confirmed nested virtualization, other KVM VPS, dedicated Linux servers, customer machines. The user pays the infrastructure provider. | W2 |
| M-04 | Mode D, managed cloud (future): same CLI/MCP; only the provider changes. | W2 |
| M-05 | The gateway can run on the existing VPS, a separate server, or later Tapdance Cloud. | D2 |
| M-06 | One agent connection reaches several self-hosted hosts (for example a Linux host for Android and a Mac for iOS): each host is a named connect target with its own token, sent only to its origin; a lease goes to a host that serves its platform (and model or OS version), in a fixed preference order, or to one the caller names; every call about a lease goes to the host that granted it; a host that is down fails its platform's leases fast with a retryable error naming it, never falls back to another platform, and leaves the other hosts usable; `doctor` and the device list show every host. | C (stage 4) |
| M-07 | Bring your own cloud, self-run: from the agent's machine, one command creates a host in the user's own Google Cloud (Android, N2 with nested virtualization) or Scaleway (iOS, Mac mini) account with the user's own logged-in `gcloud`/`scw`, sets it up (`host-setup.sh` → `host up`), joins it to the user's tailnet and runs `connect`; one command lists, stops/starts (where the cloud allows) and destroys it with everything made for it, then reports what can still bill. Every cloud resource is labelled or named so only Tapdance's are touched; idle auto-stop on by default for Google Cloud; Scaleway's 24-hour minimum is stated and confirmed before renting. Then an auto mode, opted into per platform on the agent's machine: a lease that finds no host for the platform starts the stopped machine or creates one, an idle machine stops itself (and optionally is destroyed after some days stopped), and a Mac is rented only with explicit consent to its paid day and kept for it. No Tapdance account or server, no payment to Tapdance; cloud credentials are never asked for, read, printed or stored. | C (stage 5.1) |
| M-08 | Tapdance Cloud Android provider: with `provider: "cloud"` and a saved API key, a lease asks the Tapdance Cloud API to make the account's Android machine ready (create or start it), reports progress as a retryable error while it is not, then leases through the worker guard on the endpoint the API returns, like any self-hosted host. The guard token is made on the agent's machine and only its SHA-256 goes to the API; the API key goes only to the API URL it was saved for. Every API error has a message and a next step; iOS is refused before any API call. No billing or fleet code in this repository (P-04). | W2, W7 |

## 5. CLI

| ID | Requirement | Src |
| --- | --- | --- |
| C-01 | Commands along the lines of: `init`, `doctor`, `config`, `devices [list]`, `workers list`, `device lease --platform --device`, `device status`, `device release`, `app install`, `app launch`, `ui inspect`, `ui tap --text`, `ui swipe --direction`, `ui type`, `screenshot --output`, `record start/stop --output`, `logs`, `gateway setup`, `worker install/login/start/connect`. Adapt to real capabilities. | B5, W7, D6, I3 |
| C-02 | Human output by default; `--json`; results on stdout, progress on stderr; meaningful exit codes; clear errors with suggested fixes. | B5 |
| C-03 | Session-aware; never operates on an arbitrary device — everything is scoped to the session's lease. | B5 |
| C-04 | Automatic lease renewal while the session is active; release on graceful exit; configurable lease TTL. | B5 |
| C-05 | A useful `doctor`: gateway reachable, workers online, worker KVM, available emulators, lease state, browser viewer availability. | B5, W7 |
| C-06 | Device output shows which worker and machine provide the device (device, platform, provider, worker, status, connection). | D6 |
| C-07 | `init` offers: local device, self-hosted remote worker, Tapdance Cloud. | W7 |
| C-08 | `login` checks a Tapdance Cloud API key with the service and saves it in the credentials file (mode 600); `logout` removes it. The key is never printed. | W7 |
| C-09 | `feedback` sends one short note (a sentiment, a message, an optional feature and context, and the Tapdance version) to Tapdance Cloud for the logged-in account. Off by default: nothing is sent until `feedback.enabled` is `true` in the user config, and a project file cannot turn it on. A note that looks like it holds a secret or an email address is refused, never cleaned and sent. | C |
| C-10 | `device release --stop-machine` (Tapdance Cloud only): after the release, asks the service to stop the account's machine now instead of leaving it to stop when idle. `device lease` and `run` on Tapdance Cloud wait for a machine that is being created or started for 10 minutes (`device lease` longer when `--wait` is longer), so a first lease is one call; the MCP tools and the SDK default keep the 2-minute wait of M-08. | C |

## 6. MCP server

| ID | Requirement | Src |
| --- | --- | --- |
| S-01 | Official MCP TypeScript SDK; stdio for local agents and Streamable HTTP for remote hosting. | B6 |
| S-02 | Tools: `list_workers`, `list_devices`, `lease_device`, `get_device_status`, `release_device`, `install_app`, `launch_app`, `stop_app`, `inspect_screen`, `tap`, `swipe`, `type_text`, `press_key`, `take_screenshot`, `start_recording`, `stop_recording`, `get_logs`, `get_crash_logs`, `get_test_artifacts`. | B6, D7 |
| S-03 | Clear names, descriptions, strictly validated inputs; designed for agent use, not raw platform commands. | B6 |
| S-04 | Structured responses: device identity, current app, screen info, artifact paths/references, errors, relevant logs. Large recordings/logs as references, not inline. | B6, I7 |
| S-05 | Every action scoped to the session's lease; agents need not know ADB, simctl, Xcode, SSH, networking or worker processes. | B6, D7 |
| S-06 | No unrestricted shell or raw adb/simctl as default tools; never return worker enrollment secrets or SSH credentials. | B6, D11, I12 |
| S-07 | The MCP server routes through the gateway to the correct worker. | D7 |
| S-08 | MCP tool `send_feedback` with the same inputs and checks as `tapdance feedback` (C-09). The server lists it, and adds one line about it to its instructions, only when `feedback.enabled` is `true` in the user config. | C |

## 7. Platforms

| ID | Requirement | Src |
| --- | --- | --- |
| D-01 | Android: SDK, emulator, ADB; emulator on Linux with KVM and on macOS; physical devices where the backend supports them; APK install, launch, interaction, accessibility, screenshots, recording, logcat. | B7 |
| D-02 | Diagnose missing KVM with a fix; never assume nested virtualization; never silently fall back to software emulation. | B7, G, W3 |
| D-03 | iOS: macOS only with Xcode, Simulator, simctl; discovery, boot, install `.app`, launch, interaction, screenshots, recording, logs. Never attempt iOS Simulator on Linux/Windows. | B7, I1 |
| D-04 | Clearly distinguish simulator `.app` builds from signed device `.ipa` builds. | B7, I5 |
| D-05 | Android worker on a laptop: discover SDK, ADB, running emulators, AVDs, physical devices; report model, version, resolution, state; start/create/stop/restart emulators; wipe only on explicit request; install/uninstall/launch/stop apps; clear data when authorized; taps, swipes, scroll, text, keys, accessibility; screenshots, recording, logcat, crash info. | D4 |
| D-06 | iOS worker on a Mac: detect Xcode versions, runtimes, available and booted simulators, UDID, model, runtime, resolution, state; create/boot/wait/health/shutdown/reset (explicit)/delete Tapdance-managed simulators; install `.app`, launch, terminate, bundle ids, crashes. | I3, I5 |
| D-07 | Worker host OS: macOS (Android + iOS), Linux (Android), Windows (Android initially; validate what the backend supports). | L, D2 |
| D-08 | Discover existing installed emulators and simulators without recreating the developer's environment. | D2 |
| D-09 | `install_app` accepts an Android App Bundle (`.aab`) by building a universal APK with bundletool on the control machine before upload; without bundletool, a clear install hint. | C (issue #7) |
| D-10 | Device profiles: an Android emulator or iOS simulator the owner prepares once (signed in to a test account, settings, Play Store updates) that leases boot from read-only, so every lease starts from that state and keeps nothing; not blocked by Simlock, which neither enrols nor keeps such emulators. Credentials never pass through Tapdance. Local only (owner's decision, 2026-11-02): agents on another machine use a fresh device and `request_human`. | C (issue #18) |

## 8. Device interaction backends

| ID | Requirement | Src |
| --- | --- | --- |
| U-01 | Prefer semantic interaction (accessibility labels/identifiers, selectors) over coordinates; coordinates remain as fallback. | B10, I6 |
| U-02 | AXe is the preferred iOS Simulator interaction backend (inspect, semantic tap, gestures, text, buttons, screenshots, MP4, streaming). Simlock leases, simctl handles lifecycle, Tapdance unifies. Detect AXe version, check macOS/Xcode compatibility, target only the leased UDID, handle AXe errors and disconnects, record the AXe version per worker, preserve its MIT notice. | X |
| U-03 | AXe-named MCP tools were requested (`ios_inspect_screen`, `ios_tap`, `ios_swipe`, `ios_drag`, `ios_type`, `ios_press_button`, `ios_screenshot`, `ios_record_start/stop`, `ios_stream_start`, `ios_get_simulators`) while the same message requires a platform-independent public interface. **Open decision** (see STATUS.md). | X |
| U-04 | Google's official Android CLI (`android`) is the preferred Android interaction backend (layout, input, annotated screenshots, emulators, builds, profiling, docs, skills); retain ADB/other backends only for gaps. | N |
| U-05 | For Simlock-leased Android devices, Android CLI must operate on the assigned device and never allocate a second one. | N |
| U-06 | Investigate XCTest/XCUITest, DeviceDeck and Maestro/Espresso; orchestrate established frameworks rather than build a new one. | I6, T1 |
| U-07 | A typed, allowlisted, audited device-command channel (adb/simctl through Simlock's lease exec) that reaches remote leased devices the same way as local ones, scoped to the leased device, never a host shell; external tools that would run on the wrong machine fail fast and name the remote-capable tools. | C (issue #14) |
| U-08 | App reset and launch control on the leased device: uninstall, clear data, iOS keychain reset, launch arguments, Android explicit intents. | C (issue #4) |
| U-09 | Device settings that work across platforms: network, permissions, appearance, text size, biometrics, location, orientation, iOS status-bar time; unsupported combinations answer NOT_SUPPORTED with an alternative. Android-only settings go through the device shell (U-14). | C (issue #6) |
| U-10 | Files to and from the device: shared storage (media-scanned) and debuggable app sandboxes on Android; Photos and app containers on local iOS simulators; pulled files become artifacts. | C (issue #5) |
| U-11 | Notifications: list, open/close the shade, post a test notification, deliver a push payload; off by default on personal Macs. | C (issue #9) |
| U-12 | Measurements: frame health and memory of the foreground app. Audio capture, microphone injection and virtual MIDI devices are requested (issues #8, #16) and not built; any audio path must not capture the host's own audio or need macOS Screen Recording permission. | C (issues #17, #8, #16) |
| U-14 | A shell inside leased Android emulators (`device_shell`): any `adb shell` command, run in the emulator's own VM and never on the host, so app-specific needs (audio checks, a MIDI helper app, density, locale) are the agent's own work rather than Tapdance features. Refused on iOS and physical phones; the worker owner can turn it off. | C (issues #8, #16) |
| U-13 | Asking a person: the agent requests a human action on the device (sign in, approve a purchase sheet) and waits until the person hands back in the viewer or marks it done; passwords are typed on the device, never in chat. | C (issue #15) |

## 9. Workers, gateway and networking

| ID | Requirement | Src |
| --- | --- | --- |
| W-01 | Workers connect outbound to the gateway over an authenticated, persistent, TLS connection; no public ADB, emulator, worker-management or Mac management ports; no router port forwarding; no public SSH to the laptop. | W4, L, D3, I2 |
| W-02 | Unique worker identities; unique, revocable enrollment credentials; `worker install` / `login` / `start` (or `connect`) UX; the worker requests an enrollment token from the gateway. | W7, D6, I3 |
| W-03 | Gateway detects disconnected workers and marks their devices unavailable; workers reconnect automatically; heartbeats; worker and device health checks; explicit reporting when a laptop goes offline. | W4, D10 |
| W-04 | Lease expiry and renewal; graceful worker shutdown; device cleanup; recovery from interrupted sessions; never leave devices permanently reserved after an agent disconnects or a worker crashes; never release devices of other active sessions. | D10 |
| W-05 | `gateway setup` explains deploying a gateway on the existing VPS or configuring an existing Simlock gateway; Tailscale or another private network supported for initial setups. | W7, G |
| W-06 | The CLI reports gateway reachability, online workers, KVM per worker, available emulators, lease state and viewer availability. | W7 |
| W-07 | One-command host setup: `host up` on a Mac or Linux machine checks prerequisites (installing no SDKs), installs the worker and the guard as a login service, pairs a control machine with local approval, exposes the guard over Tailscale when available, self-tests a lease through the guard, and prints a paste-back block with the endpoint and the path of a mode-600 token file (never the token); `host status` / `host down` inspect and undo it; `connect` on the agent's machine reads the token from stdin, configures and checks Tapdance, and prints MCP setup. Refused on Windows with NOT_SUPPORTED; a VM without nested virtualization is reported as unable to host Android emulators. | C (issue #19) |

## 10. Browser viewer (human access)

| ID | Requirement | Src |
| --- | --- | --- |
| V-01 | Watch the device live from the developer's own browser while the agent works ("at any time I should be able to watch what it does"). | W5, D8, I8, C |
| V-02 | Tap, swipe, scroll, text input, screenshots, start/stop recordings, device status, session information. | W5, I8 |
| V-03 | Take over from the agent and hand back, without conflicting simultaneous input; human and agent share the same authorized session. | D8, I8 |
| V-04 | No direct browser connection to ADB; authenticated streaming/control endpoint through the gateway or a secure proxy; video separate from API traffic where possible. | W5 |
| V-05 | Verify what Simlock's console/streaming actually supports; evaluate DeviceDeck, Loupe and AXe streaming; build only the missing parts; do not claim the Android CLI or AXe alone provide a multi-user browser console. | W5, X, N |
| V-06 | A view-only link to a leased device's live screen, served by the device's host over HTTPS to a person who has no token: made by the lease's owner, single use unless the owner allows up to 3 browsers, time-limited, revocable, ending with the lease, and off unless the host's owner turns it on. No input of any kind. | C |

## 11. Artifacts and transfer

| ID | Requirement | Src |
| --- | --- | --- |
| F-01 | VPS-built APK (or iOS `.app`) transferred securely to the worker, installed, tested; screenshots, recordings and logs returned to the VPS and the browser viewer. | W6, D9, I13 |
| F-02 | Local artifact storage first; an extensible storage interface for S3/R2 later; no large videos in a database. | W6 |
| F-03 | Consider short-lived signed transfers or direct encrypted channels so large binaries need not traverse the control plane. | D3 |
| F-04 | Artifacts restricted to the owning user/session. | W9 |
| F-05 | Install from CI: on an Android lease, the device's host downloads an APK that the user's CI built (a GitHub Actions artifact) with the host's own read-only credentials and installs it, so neither the APK nor a GitHub token passes through the agent's machine; off until the host's owner allow-lists the repository (and optionally branches and a size cap); forks' runs never used. | C (phase 2) |

## 12. External tool integrations

| ID | Requirement | Src |
| --- | --- | --- |
| E-01 | Generic executable integration: discovery, install detection, version, availability, help discovery, argument forwarding unchanged (argument arrays, never a shell), approved env, working directory, stdout/stderr/exit-code preservation, long-running processes, cancellation, timeouts, structured results, artifact collection. | T4, A2 |
| E-02 | CLI: `tapdance tools list|doctor|versions|install-guidance`, `tapdance tool <name> -- <args>`, plus shortcuts like `tapdance asc -- …` and `tapdance android -- …`. | T4, A2, N |
| E-03 | MCP: a generic execute tool taking tool, target, args (array), cwd, approved env; returning stdout, stderr, exit status, artifact references, metadata. Its schema must not change when upstream adds commands. | T5, A3, N |
| E-04 | Execution targets: control machine and authorized remote workers (Mac worker for Xcode-dependent commands, Android worker for device commands); route to the machine where the device or toolchain is; transfer inputs/outputs securely. | A4, T7, N |
| E-05 | App Store Connect: the official `asc` CLI (rorkai/App-Store-Connect-CLI) is the source of truth; no Tapdance command catalogue; expose `asc --help`, `search`, `schema`, `capabilities`, `install-skills`, `<command> --help`; use asc's own auth (`asc auth …`); preserve `--read-only`, `--confirm`, `--strict-auth`; agents default to read-only; mutations need user authorization; no hardcoded allowlist that blocks new commands. | A |
| E-06 | Google Play publishing: evaluate fastlane `supply`; generic forwarding; no duplicate Play Console implementation. | N |
| E-07 | Google's Android CLI installed on local machines, self-hosted Android workers and N2 workers; its agent skills/plugins installed for Claude Code and Codex rather than recreated. | N |
| E-08 | Version detection, compatibility checks, update discovery, user-controlled upgrades and pinning, never silently replace a working install; maintain a compatibility matrix (Simlock, AXe, Android SDK, Xcode, asc, Android CLI). | A6, T9, N |
| E-09 | Never log credentials or return them through MCP; never reuse another customer's credentials; credentials scoped per user and machine. | A7, T10 |
| E-10 | CI services (Xcode Cloud, Codemagic, GitHub Actions) are optional integrations, not Mac worker providers. | I9 |

## 13. Security

| ID | Requirement | Src |
| --- | --- | --- |
| X-01 | Operate only on devices leased by the current session; stable requester identities; one agent cannot release another's device; TTL and renewal. | B11 |
| X-02 | Never expose ADB or simulator control publicly without authentication; no shared worker credentials in MCP responses; no secrets in logs or committed config. | B11, B9 |
| X-03 | Validate app paths and tool inputs; restrict destructive operations (wipe, reset) to explicitly managed devices and explicit authorization. | B11, D11 |
| X-04 | TLS; authenticated workers and browser users; short-lived device access credentials; per-session permissions; no unauthenticated worker API; a worker executes only gateway-authorized operations. | W9, D11 |
| X-05 | Protect Apple signing credentials and keychains; separate customer workspaces; clean up temporary environments. | I12 |
| X-06 | Generic tool execution is never unrestricted remote shell: approved executables, argument arrays, timeouts, resource limits, protected env, workspace-restricted file access, cancellation. | T10 |
| X-07 | Say plainly that leasing is not a sandbox; a multi-tenant hosted service needs stronger isolation; investigate Apple's macOS licensing before shared or short-duration Mac rentals. | B11, W9, I12 |
| X-08 | An explicit local confirmation/authorization option for sensitive operations on a personal-machine worker. | L |

## 14. Infrastructure and deployment docs

| ID | Requirement | Src |
| --- | --- | --- |
| G-01 | Google Cloud N2 as the first documented Android worker: n2-standard-4, Ubuntu 24.04, 50–100 GB SSD, nested virtualization, KVM/QEMU, Android SDK/emulator/image, AVD, Simlock worker, outbound secure connection, least-privilege firewall, shutdown/deletion. N2D/E2 must not be substituted. One emulator per VM until benchmarked. | G, W3 |
| G-02 | Terraform at `infrastructure/terraform/google-cloud-n2/` (main.tf, variables.tf, outputs.tf, README.md) plus a manual install script that checks OS, CPU flags, `/dev/kvm`, KVM permissions, installs cmdline-tools, platform-tools, an image, creates an AVD, installs/configures the Simlock worker, joins the gateway, and health-checks an emulator boot. | G, W3 |
| G-03 | `docs/deployment/google-cloud-n2.md` with prerequisites, IAM, billing/quota, machine creation, nested virtualization, software, emulator, Simlock, connecting Tapdance, screenshots/recordings, shutdown/deletion, troubleshooting, realistic cost examples with caveats, and what keeps billing when stopped. | G, W8 |
| G-04 | Deployment docs: `local.md`, `self-hosted-overview.md`, `one-command-host.md`, `google-cloud-n2.md`, `dedicated-linux-server.md` (with OVH and other Linux VMs), `gateway-mode.md`, `browser-access.md`, and `docs/security/threat-model.md`, explaining VPS vs gateway vs worker vs emulator vs browser and that the VPS needs no KVM. | W8 |
| G-05 | iOS docs: `docs/ios/overview.md`, `scaleway-mac.md`, `other-cloud-macs.md` (MacStadium, AWS EC2 Mac), `simulator-management.md`, with local Macs in `docs/deployment/local.md`, the viewer in `docs/deployment/browser-access.md` and Xcode Cloud in `docs/guides/ci-builds.md` — prerequisites, Xcode versions, runtimes, Apple account, registration, network, leasing, artifacts, troubleshooting, costs and allocation terms (Scaleway minimum rental, AWS dedicated-host minimums). Do not imply any VPS can host iOS. | I11 |
| G-06 | Scaleway Mac mini (M2, 16 GB, 256 GB) is the first documented cloud Mac; MacStadium and AWS EC2 Mac documented as manual options; never store AWS credentials in plaintext. | I4 |
| G-07 | Cost guardrails for a cloud device host: the host powers itself off after a set idle time with no lease, request or build, and optionally stops taking leases past an uptime cap; Linux only (never a Mac), with one fixed stop command allowed by one sudoers rule; plus VM-level caps that work without Tapdance (run-time cap, stop schedule, budget alert). | C (phase 2) |
| G-08 | A person who rents a cloud VM for Tapdance never keeps paying for it unnoticed: on a detected cloud VM, `host up` and `host status` say that it bills while running and its disk even when stopped, and where to read how to delete it; the reference Terraform can delete the VM and its disk at a run-time limit (ephemeral mode for test hosts); a read-only leftovers check lists what can still bill in a project and fails while anything is left; the docs give a tear-down checklist. No cloud credentials or SDKs in `packages/`. | C (phase 2) |

## 15. Documentation and open-source quality

| ID | Requirement | Src |
| --- | --- | --- |
| O-01 | README, installation, quick start, CLI reference, MCP integration, Claude Code / Codex / Cursor setup, Android setup, iOS setup, self-hosted worker guide, architecture, contributing, security policy, license (permissive, after reviewing dependency licenses). | B13 |
| O-02 | CLAUDE.md / AGENTS.md so contributors' agents follow the repo's rules; docs kept in sync with behaviour; never claim unsupported features. | B16, C |
| O-03 | `PRODUCT.md` (this file) capturing every requirement, and a status file showing what is and is not implemented. | C |
| O-04 | Issue templates and a `tapdance report` flow so field testers (including the owner's VPS agent) open issues with what happened, what was expected, steps and evidence; real users' missing features flow in as issues. | C |

## 16. Testing and proof

| ID | Requirement | Src |
| --- | --- | --- |
| Q-01 | Unit tests: CLI args, provider interface, lease lifecycle, identity, MCP schemas, errors, config, JSON output. | B12 |
| Q-02 | Integration tests: Simlock connectivity, discovery, lease/release, install, screenshot, recording, logs; external tools (discovery, version, help, forwarding, output, exit codes, env, location, a new mock subcommand without code changes, no credential leaks). Mocks clearly labelled. | B12, A10, T12 |
| Q-03 | Documented E2E procedures: Android emulator on Linux with KVM, Android emulator on macOS, iOS simulator on macOS. | B12 |
| Q-04 | Never claim a real-device test passed when it was mocked. | B12, T12 |
| Q-05 | Proof — N2: provision, verify KVM, boot Pixel emulator, install APK, connect to Simlock, lease from a separate Linux VPS, launch, screenshot, release. | G |
| Q-06 | Proof — laptop worker: non-KVM VPS with Claude Code + gateway; laptop with emulator + worker (outbound); register, discover, lease from VPS via MCP, APK transfer/install, launch, UI interaction, screenshot, recording, logs, artifacts back on VPS, release. Two separate machines. | L, D13 |
| Q-07 | Proof — BYOI full: as Q-06 with an N2 worker, plus a browser on a separate laptop viewing and driving the live emulator, recording, MP4/screenshot/logs on the VPS, cleanup. | W10 |
| Q-08 | Proof — iOS: Linux VPS with Claude Code; separate Mac mini with Xcode and worker; register, discover, lease, `.app` transfer, install, launch, MCP interaction, screenshot, recording, logs, artifacts back, release. | I13 |
| Q-09 | Proof — AXe on a real Mac: discover via Simlock, lease, UDID, AXe inspect, tap by label, text, screenshot, MP4, artifacts to VPS, release. | X |
| Q-10 | Proof — Android CLI on an N2 worker with a Simlock-assigned emulator, routed from a different VPS: layout, interactions, annotated screenshots, results back. Genuine CLI, not mocks. | N |
| Q-11 | Run tests at every stage; keep the project buildable; never skip failing tests silently. | B15, B16 |
| Q-12 | A field-test kit for cloud Android hosts: a runbook any agent can follow end to end with the owner's checkpoints (cloud resources, SDK licences, credentials), CLI and MCP checklist drivers that time each step and refuse the owner's own Tapdance home, an evidence template, and a mandatory teardown that ends with the leftovers check passing. | C (phase 2) |

## 17. Ways of working (owner's notes)

| ID | Requirement | Src |
| --- | --- | --- |
| K-01 | Use subagents and workflows to review the work from several perspectives (architecture, developer, ease of use, documentation, coding agent, and anything missed), with a prompt-architect step first. | C |
| K-02 | The owner will hand the finished repo to an agent on a real VPS for field testing; it files GitHub issues for real problems (what failed, what was expected, how to reproduce). | C |
| K-03 | After the first slice, report: what was built, decisions, files, install/run commands, tests and results, what works on Android, what needs macOS, limitations, next milestone. | B16 |

## 18. Protecting personal Macs (host security)

| ID | Requirement | Src |
| --- | --- | --- |
| H-01 | Threat model: the VPS, agent, repository, uploaded app and every remote request may be malicious. Remote device control must not imply host control; a compromised VPS must not become a compromised Mac. | S1, S13 |
| H-02 | The worker exposes a narrow, typed device API (discover, lease, boot/shutdown the assigned simulator, install an uploaded artifact, launch, inspect, gestures, screenshots, recordings, simulator logs, release) and never arbitrary shell, SSH, sudo, arbitrary or home-directory file access, host deletion, Keychain, host shutdown, other apps, AppleScript/GUI automation. No caller-supplied filesystem paths: artifact ids mapped to worker staging; fixed executables and argument arrays. | S2 |
| H-03 | A dedicated standard (non-admin) `tapdance-worker` macOS account with no personal files, iCloud, Apple credentials, SSH keys, Keychain access or signing certificates; dependencies installed by an admin; worker never as root; unprivileged LaunchAgent; documented setup and removal. | S3 |
| H-04 | A local permission policy, administered only on the Mac, that remote requests cannot change or loosen; multiple locally authorized profiles. | S4 |
| H-05 | Pairing needs local approval; unique worker identity; one-time enrollment; revocable credentials; mutual authentication where appropriate; short-lived session tokens; per-lease authorization and scopes; expiry; replay protection; local disconnect/revoke; each operation validated on the worker. | S5 |
| H-06 | Per-session staging directories, no path traversal, upload type/size validation, unique session ids, no cross-session access, storage quotas, automatic cleanup, artifacts only for the owning session, no personal directories mounted. | S6 |
| H-07 | Resource limits: concurrent simulators, active sessions, upload size, recording duration, artifact storage, temp space, process monitoring, session timeouts, cleanup, health checks. | S7 |
| H-08 | Device-only mode by default (no remote builds, no code execution); approved-build mode only after explicit local authorization with a warning about Run Script phases; isolated-build mode investigated with disposable macOS VMs (Virtualization.framework), with Apple licensing documented. Never claim ordinary Xcode builds are sandboxed. | S8 |
| H-09 | macOS privacy permissions (Accessibility, screen capture) granted only to the worker account and required binaries; only the leased simulator targeted; the app's sandbox is not treated as host isolation. | S9 |
| H-10 | Profiles: local device-only, self-hosted remote worker, managed multi-tenant (strong isolation, short-lived environments, strict limits, no credential sharing, auditable, network restrictions); the personal-Mac model is not enough for multi-tenant hosting. | S10 |
| H-11 | Local audit log of pairing, authorization changes, sessions, leases, installs, build approvals, resets, recordings, terminations, revocations — never keys, passwords, tokens or app contents; the owner can inspect and revoke independently of the VPS. | S11 |
| H-12 | Security tests with a deliberately malicious client: no shell, no sudo, no home reads, no deletes outside the workspace, no Keychain, no policy changes, lease scoped to its simulator, no cross-session artifacts, expired credentials rejected, revocation immediate, builds refused in device-only mode, limits enforced. API-level tests are distinguished from OS/virtualization vulnerabilities. | S12 |
| H-13 | Builds on the host from private repositories with read-only credentials kept on the host and never reachable by agents: a fine-grained token, or a deploy key per repository (GitHub accepts a deploy key on one repository); a sign-in failure names the ways out. | C (phase 2) |
| H-14 | Build files: config a repository keeps out of git (`google-services.json`, `local.properties`, `.env`), added and listed only by the host's owner on the host, copied into the checkout for each build and removed after it; content never shown; no agent route. | C (phase 2) |

## 19. Product direction: the mobile lifecycle (phased)

| ID | Requirement | Src |
| --- | --- | --- |
| Y-01 | Lifecycle coverage over time: development (discover projects, build with native tools, install, launch/terminate, sessions), exploration, testing, debugging, release (archives, signed IPA, APK/AAB, asc, Play tooling) — orchestrated, not reimplemented. | V2 |
| Y-02 | `tapdance doctor` across all configured workers, not just this machine; for each missing dependency: what, which machine, why, mandatory or optional, how to install, how to verify. | V3 |
| Y-03 | Capability model per worker and device (platform, model, OS/runtime, resolution, interaction, screenshot/recording support, build/test capabilities, tool versions, location, resources) and queries such as "which device supports iOS 27 and screen recording?" returning only genuinely compatible devices. | V4 |
| Y-04 | Concise structured UI inspection (roles, labels, ids, enabled state) with filtering/pagination/summaries; semantic, identifier, text and resource-id selectors; coordinate fallback; never invent accessibility data. | V5 |
| Y-05 | Screenshots as first-class artifacts with metadata (device, platform, OS, app version, session, timestamp, test step), annotations/highlighting where supported, history per session, comparison; return references and let the agent pick which images to view. | V6 |
| Y-06 | Visual regression using existing image-comparison libraries: annotated diffs, machine-readable results, tolerance for animation and dynamic content. | V6 |
| Y-07 | Repeatable testing through existing frameworks (Maestro, XCTest/XCUITest, Espresso, UI Automator, Detox, Patrol, Appium) via their native CLIs, capability-based; a common result envelope (test, session, framework, platform, device, status, duration, failure, screenshot/recording/log refs, original result files) that preserves `.xcresult`, JUnit, Maestro reports. | V7 |
| Y-08 | Evidence packages per test run (summary, environment, screenshots, recordings, accessibility, logs, native results, metadata incl. git commit/branch, build, device, OS, resolution, bundle id, framework, tool versions, timestamps, failures); "give me the evidence for the failed test" works. | V8 |
| Y-09 | Session replay reflecting the underlying framework (e.g. converting a successful exploratory session into a Maestro flow); dependencies on auth, network, location, time made visible; no claim of perfect replay. | V9 |
| Y-10 | Device environment controls (location, network, orientation, appearance, locale, timezone, time, battery, permissions, camera, biometrics, deep links, data reset, background/foreground) through native tooling, checked against capabilities, each answering succeeded / unsupported / needs permission / needs restart / needs physical device / needs another OS. | V10 |
| Y-11 | Explicit interaction states: agent-controlled, human-controlled, read-only viewing, paused, disconnected; no conflicting input. | V11 |
| Y-12 | Device snapshots and reproducible states (pre-installed app, logged-in account, onboarding state, permissions, locale, data fixtures) using native capabilities; no portable-snapshot promises across models/runtimes; cleanup/reset policies. | V12 |
| Y-13 | Observability: per-operation metadata (operation, status, worker, device, duration, timestamp), logs across VPS/gateway/worker/simulator, resource reporting, job cancellation, failed-provisioning recovery, recording recovery; minimal telemetry, no private app data uploaded by default. | V13 |
| Y-14 | Workflow orchestration: identify platform and environment, build, install, test, collect evidence, report, let the agent fix, repeat, prepare release artifacts, ask authorization before publishing — composable, never blocking direct use of native tools. | V14 |
| Y-15 | `tapdance project inspect`: project name, platforms, framework, package/bundle ids, build tools, test frameworks, workers, devices, build configurations, integration status — no guessing. | V15 |
| Y-16 | Consistent session, job, worker and artifact ids; commands such as `session status`, `session logs`, `artifacts list/get`, `workers status`; auditable history without sensitive data. | V16 |
| Y-17 | Roadmap phases: (1) foundations — CLI, MCP, local Android and Mac workers, remote workers, Simlock, Android CLI, AXe, discovery/leasing, screenshots, recordings, logs, capabilities, doctor, secure connectivity; (2) testing — structured UI, semantic interaction, Maestro/XCTest/Espresso, result envelope, evidence, replay, cleanup; (3) debugging — visual regression, failure diagnosis, annotations, environment controls, snapshots, human takeover, streaming; (4) lifecycle — Android/iOS builds, archives, asc, fastlane, release preflight, publish authorization; (5) infrastructure — multiple workers, pools, scheduling, resources, BYOI automation, cloud provisioning, managed Android/Mac, metering. | V19 |
| Y-18 | A passing run carries evidence: checkpoints in a scenario capture a screenshot, a compact UI tree, an accessibility audit and the offset into the recording. | C |
| Y-19 | A verification run: replay a scenario with checks that always run (crashes, fault-level log lines, accessibility, frame health), compare each checkpoint with the same checkpoint of a baseline run (UI tree first, pixels second), and return a compact verdict with artifact references and no inline images. | C |
| Y-20 | A proof bundle per run: one self-contained page (the verdict, before and after pairs per checkpoint, the recording with its step list, the checks) and the same verdict as Markdown for a pull request. | C |
| Y-21 | The screenshot an agent gets inline is scaled down by default; the file keeps its full size, and the full-size image is sent on request. | C |
| Y-22 | Agent-run setup: from one instruction an agent goes from nothing to its first proof, with human steps only where a person must act. | C |
| Y-23 | A short loop for agents: the MCP server records a session's calls and writes them as a scenario, so a flow is saved without rewriting it; the device is kept between attempts; a run reports where its time went. | C |
| Y-24 | Proof on a pull request: a GitHub Action runs the saved scenarios on a pull request, also when a repository collaborator asks for it in a comment, and posts the verdict as one comment that is kept current; the result is read as data by a job that runs none of the pull request's code, and a fork's code is not run without explicit approval. | C |
| Y-25 | A message for a phone: every scenario run also writes its verdict as a few lines of plain text, made to paste or post into a chat; with the before and after picture and the recording it is the set to send to a phone. Tapdance sends nothing itself and holds no bot token. | C |
| Y-26 | A screen matrix: one request runs a scenario once per variant (light and dark, each at the default and the largest text size) on one kept device and writes one result: the last screens side by side as a picture and as a page, each variant's verdict, and a note for each text that may be clipped at the largest size. The device's appearance and text size are put back afterwards. | C |
| Y-27 | Device variants by name: one request runs the same scenario on the device variants named, each variant a setting of the device (such as landscape, or animations off) or another device (a small phone, a tablet, an older OS version) and a run of its own, in one result with the other variants. The variants that set something run on one kept device, and a variant on another device leases it for its run. What a variant changes on a device is put back afterwards. | C |
| Y-30 | Tester types: a small file says how one kind of person uses an app (a mission, what counts as a finding, a budget, and optionally a device variant), and Tapdance prints it as a brief the user's own agent follows with Tapdance's tools. Some types are built in, and a project adds its own. A persona is a name, one line and the tester types it is made of, with an optional task; it has no trait of its own, and Tapdance prints it as one brief made of its types' briefs, for one session. Some personas are built in, and a project adds its own. Tapdance runs no tester and calls no model, and it enforces nothing of a brief but the device settings the brief names. | C |
| Y-31 | Security checks with no model: a few checks every scenario run makes by itself from what the run has already captured (secret-shaped text in the app's log lines, a password field that is not marked as one, what the installed build declares about itself), each mapped to an OWASP MASVS control group. They report and are not part of the verdict, a found secret is never repeated, and a run with no finding is not proof of a secure app. Beside them, a built-in tester type for security (Y-30): a mission an agent follows on the user's own app on an emulator or a simulator, with lines for both platforms and lines for Android or iOS only, and a built-in persona that holds it. It is not a penetration test, it does not test traffic or root and jailbreak detection, and a session with no finding is not proof of a secure app. | C |
| Y-32 | One result for several runs: the folders of finished scenario runs and screen matrices are read into one page and one verdict, with a row per run: its name, the device, the variants of a screen matrix, its verdict and how the run ended. The worst verdict comes first. A run that left no report is a row that says so, and the result is then never a pass. A run that carries findings has them counted in its row: the ones Tapdance decided and the ones the agent claims, with evidence and without, and how many a replay reproduced; a count changes no verdict. Runs made at the same time, one per tester, are read the same way: on GitHub each is a leg of a job matrix with a session and an artifact of its own, and a last job reads every leg into one comment and one result, where a leg that left nothing is a row and never a pass. | C |
| Y-33 | A findings file tied to checkpoints: a run's folder can hold a small file of what the run found, each finding with a title, who says so (decided by Tapdance from one of its checks, or claimed by the agent, never mixed), an evidence label taken from what the run captured, and a pointer to a checkpoint of that run. A finding without evidence is kept and listed apart. Findings of several runs are merged by screen, never by title and with no model. | C |
| Y-34 | A finding that proves itself by replay: a finding of a run can carry a scenario that is the run's steps up to the finding's checkpoint and then one expectation, written by the agent or the user, that holds once the finding is fixed. Replayed, it fails while the bug is there and passes after the fix; the finding then says whether it was reproduced, not reproduced or not replayed, beside its evidence label, with a link to the replay's own proof. Tapdance calls no model and judges no screenshot, and the verdict of the finding's run never changes. | C |

## 20. Landscape (keep current)

| ID | Note | Src |
| --- | --- | --- |
| Z-01 | **mobile-mcp** (mobile-next/mobile-mcp, Apache-2.0, ~10k stars): an MCP server for iOS/Android simulators, emulators and real devices on one machine, built on `mobilecli`, with its own paid device cloud. Strong overlap at the tool layer. Tapdance's difference must stay in self-hosted fleets (Simlock), remote personal-machine workers with a local security boundary, lease/session safety, evidence and human take-over — and it should consider mobile-mcp/mobilecli as a candidate backend rather than compete tool for tool. | C |
| Z-02 | **Mobdev** (named by the owner as a free Mac app with relay-based remote access): not yet located or evaluated — needs a link. | C |
| Z-03 | Also seen: Loupe, DeviceDeck, serve-sim, SimDeck, simpod, sim-use, Argent, agent-device's own MCP server, Simlock's MCP server. | C |
