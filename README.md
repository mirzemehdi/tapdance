# Tapdance

**Your AI agent tests your app on an Android emulator or an iOS simulator, and shows you proof.**

Tapdance is a free, open source (MIT) command line tool and MCP server: MCP is how a coding agent
gets tools. Your agent uses it to borrow an Android emulator or an iOS simulator, install your app,
tap through it, and hand you proof: a verdict (PASS, FAIL or UNSURE), a `proof.html` page,
screenshots, video and logs. It works with emulators and simulators only, not physical phones. It is
for anyone who builds a mobile app with a coding agent and wants to see that a change works.

Claude Code has driven Tapdance through MCP in one recorded run, on an Android emulator. Codex and
Cursor have setup steps but no recorded run yet. No agent has used MCP on iOS in a recorded run.
[STATUS.md](STATUS.md) lists what has run for real, and the [glossary](docs/glossary.md) explains the words.

## Quick start: devices on this computer

You need [Node.js](https://nodejs.org) 22.13 or newer. iOS simulators need a Mac with Xcode. Android
emulators need a Mac, or Linux with KVM, and the Android SDK ([installation](docs/installation.md)).

```bash
npm install -g tapdance-cli                 # the command it installs is `tapdance`
tapdance worker install                     # start the worker
tapdance doctor                             # last line: All checks passed (or: OK with N warning(s))
tapdance device lease --platform android    # borrow one emulator (or: --platform ios)
tapdance device release                     # give it back; it is wiped
claude mcp add tapdance -- tapdance mcp     # in your app's folder: give Claude Code the tools
```

The **worker** is the background service that creates, boots and wipes the devices. A **lease** is your
session's claim on one device (a session is one run of your agent). Is only one platform installed? Turn
the other off before `tapdance doctor`: `tapdance config set --global platforms.android.enabled false`
(or `platforms.ios.enabled`). Codex and Cursor: [connect your
agent](docs/agents.md#step-2-add-the-mcp-server). Every step: [quick start](docs/quick-start.md). The
npm package called just `tapdance` is a different project.

## Your first proof

A **scenario** is a YAML file of device steps. `tapdance run` replays it on a device and says PASS,
FAIL or UNSURE. A **checkpoint** step saves a screenshot, the UI tree and an accessibility audit. The
demo apps are in this repository, not in the npm package:

```bash
git clone https://github.com/mirzemehdi/tapdance.git
cd tapdance
examples/android-demo/build.sh   # JDK 17+, Android SDK (Linux: ANDROID_HOME set); prints the .apk path
tapdance run examples/android-demo/signin.scenario.yaml
```

The run leases a device when your session holds none, installs the app, and gives the device back at
the end. On a Mac with Xcode, `examples/ios-demo/build.sh` and `examples/ios-demo/signin.scenario.yaml`
do the same on an iPhone simulator. The iOS run printed these lines, among others:

```text
✓  9 checkpoint "signed in" 394 ms
✓ check crashes: No crash report of dev.tapdance.demo during the run
PASS iOS demo sign-in · 0 failed, 0 unsure, 13 passed · 20.7 s
proof: ./tapdance-artifacts/<session>/runs/<time>-ios-demo-sign-in/proof.html
```

Open `proof.html` in a browser. Its folder is the **run folder**: it also holds `report.json` and
`proof-message.txt`, a few lines to paste into a chat. A FAIL exits with code 12. More in
[scenarios](docs/scenarios.md) and [a first proof with your agent](docs/agents.md#a-first-proof).

## Set it up with your agent

Or paste this into your agent and let it do the quick start for you:

```text
Set up Tapdance on this computer so you can test my app on iPhone simulators and Android emulators,
following https://github.com/mirzemehdi/tapdance/blob/main/docs/quick-start.md ("Set it up once").
Install it with npm, start the phone service, run `tapdance doctor` and fix what it reports, then
add the Tapdance MCP server for this project. Stop and ask me before installing Xcode or Android
Studio, or changing anything outside Tapdance.
```

Restart your agent afterwards, so it loads the Tapdance tools. Then say what you want checked, in your
own words: "Install app-debug.apk on an Android emulator, sign up with a new account and tell me what
breaks", "Send me a screenshot of the settings screen in dark mode", "The app crashes after login. Get
the crash log and tell me why", "Open a live view so I can watch" (`tapdance view`). More examples:
[use cases](docs/use-cases.md). Longer prompts: [recommended prompts](docs/agents.md#recommended-prompts).

## Where the devices can run

iOS simulators always need a Mac. Android emulators run on a Mac, or on Linux with KVM. Windows
cannot run the devices. For this computer, the quick start above is enough ([local mode](docs/deployment/local.md)).

**Another computer you own.** Run `tapdance host up` there and `tapdance connect` here. The two talk
over [Tailscale](https://tailscale.com), a free private network between your own machines. Guides:
[run the phones on another machine](docs/deployment/one-command-host.md), and
[Android and iOS from one agent](docs/guides/android-and-ios.md) for two hosts. A prompt for your agent:

> Help me run my app's test phones on my Mac mini (or Linux machine) while you stay on this computer,
> following https://github.com/mirzemehdi/tapdance/blob/main/docs/deployment/one-command-host.md
> ("Set it up once"). Tell me the one command to run there, wait for me to copy its key file here,
> then install Tapdance here, connect to it and add the Tapdance MCP server. Never print the key file's contents.

**Your own cloud account.** Google Cloud for Android, a rented Scaleway Mac mini for iOS. You pay the
cloud directly, a rented Mac bills for at least a day, and `machine create` shows the cost and asks
first. `tapdance machine auto on --platform android` lets your agent's first lease create or start
the machine by itself. Guide: [start without a Mac](docs/guides/start-without-a-mac.md).

```bash
tapdance machine create --cloud gcp        # Android emulators in your Google Cloud project
tapdance machine create --cloud scaleway   # iOS simulators on a Mac mini in your Scaleway account
tapdance machine destroy android           # when you are done (and: tapdance machine destroy ios)
```

> Set up Tapdance so you can test my app on an Android emulator in my Google Cloud project and an
> iPhone simulator on a Mac mini in my Scaleway account, following
> https://github.com/mirzemehdi/tapdance/blob/main/docs/guides/start-without-a-mac.md ("Set it up
> once"). Check that gcloud, scw and Tailscale are logged in. Run `tapdance machine create` once
> without `--yes` to show me the cost, and after I agree run it again with `--yes` in the background
> (Android takes about 10 minutes, the Mac an hour or more). Watch its output and give me the
> Tailscale link as soon as it appears. If it stops, run the same command again: it continues. Then
> add the Tapdance MCP server. Never print token files or passwords.

**Tapdance Cloud.** No machine of your own: your agent gets Android emulators on a machine Tapdance
Cloud runs for your account. It needs an account with credit and an API key made in that account.
iOS is not offered there. Guide: [Tapdance Cloud](docs/cloud.md).

```bash
tapdance login                              # asks for the API key, with hidden input
tapdance init --mode cloud                  # config exists? tapdance config set --global provider cloud
tapdance doctor
tapdance device lease --platform android
```

## Repeatable tests and proof

Ask your agent to save what it did as a scenario file, keep the file in your repository, and replay
it with `tapdance run`. A scenario with no checkpoint never ends PASS: it ends UNSURE when nothing failed.

- **Four checks on every run:** `crashes`, `fault_logs`, `accessibility` and `frames`. Frame health
  is reported, not judged, and iOS simulators have none.
- **Three security checks with no model:** `log_secrets`, `password_fields`, `build_declarations`.
  They report and never change the verdict. A run with no finding is not proof of a secure app.
- **Compare with a run you trust:** `--baseline` compares each checkpoint's UI tree and screenshot
  with the same checkpoint of an earlier run.

```bash
tapdance run signin.scenario.yaml --out runs/before
tapdance run signin.scenario.yaml --out runs/after --baseline runs/before
```

More: [the checks](docs/scenarios.md#checks-every-run-makes), [the proof page](docs/scenarios.md#the-proof-page),
[security checks](docs/scenarios.md#security-checks-with-no-model), [a baseline](docs/scenarios.md#compare-with-a-baseline-run).

## Screens in every variant

A **variant** is one combination of device settings. A [screen matrix](docs/scenarios.md#a-screen-matrix)
runs a scenario once per variant and puts the last screens side by side, in `matrix.png` and `matrix.html`.

```bash
tapdance matrix examples/android-demo/signin.scenario.yaml --out runs/android-matrix
```

By default it runs four: `light-default`, `light-largest`, `dark-default` and `dark-largest` (light and
dark, each at the default and the largest text size). Pick others by name, as in
`--variants light-default,landscape`. The other names: `reduced-motion`, `right-to-left`, `long-words`,
`high-contrast`, and on a device of their own `small-screen`, `tablet` and `oldest-os`.

## Test as a kind of person

A [tester type](docs/tester-types.md) is one kind of person using your app: someone in a hurry,
someone who reads every word. Eleven are built in, one of them the
[security tester](docs/tester-types.md#the-security-type). A [persona](docs/personas.md) is tester
types in a row, in one session; seven are built in. Your own go in `tapdance-testers/` and
`tapdance-personas/` in your project.

```bash
tapdance tester list
tapdance tester show first-run --app com.example.app --platform android
tapdance persona show new-and-in-a-hurry --app com.example.app --platform android
```

`show` prints a brief. Say "Be the tester who reads everything, on the sign-up flow" or "Run the
Tapdance security tester on my app", and your agent follows the brief on a leased device, saves what
it did as a scenario file and replays it. **Tapdance runs no tester and calls no model:** the testing
is your agent's, on your agent's own account, and nothing enforces a brief's limit of steps and minutes.
No finding is no proof that nothing is wrong, and the security tester is not a penetration test.

## Findings

A finding is one thing that looks wrong. A run folder keeps them in `findings.json`: the ones
Tapdance's checks decided, and the ones your agent claims, each marked with the evidence the run holds
for it. A finding never changes the verdict ([findings](docs/findings.md)).

```bash
tapdance finding add "The total is wrong" --run runs/shop --checkpoint cart
tapdance finding replay 1 --run runs/shop --expect-visible "Total 21.00" --run-now
```

`finding replay` writes a scenario that passes once the finding is fixed. With `--run-now` it runs it
and records `reproduced`, `not-reproduced` or `not-replayed` on the finding.

## Several at once

A session is who holds a lease: one run of your agent, and it holds one device. Several testers at
the same time are several sessions, each with an id of its own. Your agent starts them, not Tapdance.

```bash
export TAPDANCE_SESSION_ID=persona-new-and-in-a-hurry     # a different name in each session
tapdance proof summary runs/persona-new-and-in-a-hurry-android \
  runs/persona-reads-and-goes-back-android --out runs/summary
```

`proof summary` reads finished run folders and writes `summary.html`: one verdict for all of them and
a row for each run, with its findings counted. An 8 GB machine runs one device at a time, 16 GB or
more runs [several](docs/personas.md#several-at-once-on-one-machine). A host for a remote agent serves
one session until its owner [raises the limit](docs/security/device-only-mode.md#several-sessions-at-once).
Tapdance Cloud gives an account one lease at a time.

## Proof on every pull request

Four GitHub Actions run your scenarios on a pull request and keep one comment current with the
verdict. Pin them to the release tag:

| Action | What it does |
| --- | --- |
| `mirzemehdi/tapdance/actions/verify@v0.17.0` | Runs scenario files on one device and keeps each run folder as an artifact. |
| `mirzemehdi/tapdance/actions/comment@v0.17.0` | Posts the verdict as one pull request comment and keeps it current. |
| `mirzemehdi/tapdance/actions/android-emulator@v0.17.0` | Makes an Android emulator inside a GitHub-hosted Linux runner the job's device: no account, no secret. |
| `mirzemehdi/tapdance/actions/command@v0.17.0` | Starts the proof workflow when someone who can write to the repository comments `/tapdance verify` on the pull request. |

`/tapdance verify` is a comment on the pull request, not something you type to your agent. With
Tapdance Cloud as the device, the workflow needs the repository secret `TAPDANCE_API_KEY`. Start from
[examples/workflows/](examples/workflows/) and [proof on a pull request](docs/guides/pull-request-proof.md).
On your own computer, `tapdance proof comment runs/shop` prints the same comment and posts nothing.

## For your agent: MCP tools and the CLI

`tapdance mcp` gives your agent 48 [MCP tools](docs/mcp.md#tools), and a 49th, `send_feedback`, when
you turn feedback on. They lease a device, install and launch apps, tap, type, take screenshots,
record, read logs and crash logs, and run what this page describes: `run_scenario`,
`run_screen_matrix`, `get_tester_brief`, `get_persona_brief`, `add_finding` and `replay_finding`. No
tool takes a device id: each acts on the session's own lease. The CLI does the same by hand: `--help`
on any command shows its exact flags, and the [CLI reference](docs/cli-reference.md) lists them all.

## Keep your machines safe

Testing your own app on your own computer is like running it in Xcode's simulator. A host that runs
devices for an agent on another machine is different. On a host set up with `tapdance host up`, and
on Tapdance Cloud, the agent's machine reaches the devices only through the worker guard: a fixed
list of device actions, a pairing token checked on every request, and a log. That token gives no
shell on the host. A machine made with `tapdance machine create` is the exception: the computer that
made it also holds your cloud login and an ssh key for it.
A Simlock agent token is different (Simlock is the program under the worker; such a token is used in
gateway mode, or with a worker that has no guard): it is close to shell access on the host. And an app on an iOS simulator runs as a normal Mac program, so whoever may
install apps there can run code on that Mac: use a Mac that holds nothing personal, or a separate
account. A lease is not a sandbox. More: [SECURITY.md](SECURITY.md), [threat model](docs/security/threat-model.md).

## What has run for real

Tapdance is an early release on npm (`tapdance-cli` 0.17.0). Recorded so far:

- The whole loop on one Mac, with iOS simulators and Android emulators, through the CLI and through
  MCP (MCP with a scripted client, apart from the one Claude Code run above).
- An agent on one machine and the devices on another: a Google Cloud VM for Android and a rented Mac
  mini for iOS, also both in one session. Renting the Mac with `machine create`, and `machine destroy` on
  a Mac, have not run.
- Tapdance Cloud: five recorded sessions against the deployed service, on Android emulators.
- Scenario runs with checks and a baseline, the screen matrix and finding replay, on an Android
  emulator and an iOS simulator.
- Each built-in tester type followed once on an Android emulator, and 13 persona sessions on Android
  and iOS, three at a time on one Mac, all on the two small demo apps.
- Proof on a pull request in one test repository, on Android. A pull request from a fork, a
  self-hosted runner and iOS were not run.

Most of this ran with earlier versions: with 0.17.0 from npm, so far single commands on an Android
emulator, and one workflow run started by hand whose three jobs updated one pull request's proof comment. [STATUS.md](STATUS.md) lists every feature and its evidence.

## Learn more

- [Docs index](docs/README.md): every guide, by goal. [How it works](docs/how-it-works.md).
- [Troubleshooting](docs/troubleshooting.md), [contributing](CONTRIBUTING.md), [installing from source](docs/installation.md#from-source).
- Found a bug? `tapdance report` writes an issue-ready report, with your tokens removed.

## Credits and license

Tapdance builds on other people's work:

- [Simlock](https://github.com/callstackincubator/simlock) runs the phones and lends them out.
- [agent-device](https://github.com/callstack/agent-device) drives them: taps, typing, screenshots.
- [AXe](https://github.com/cameroncooke/AXe) is an optional way to drive iPhone simulators.
- [App Store Connect CLI](https://github.com/rorkai/App-Store-Connect-CLI) (`asc`) runs as an external
  tool for App Store Connect.
- [fastlane](https://github.com/fastlane/fastlane) runs as an external tool, when you allow it.
- [Maestro](https://github.com/mobile-dev-inc/maestro) runs test flows as an external tool.
- [Google's Android CLI](https://developer.android.com/cli) runs as an external tool against the
  borrowed Android phone.

[NOTICE.md](NOTICE.md) lists every project with its license.

Tapdance is free and open source under the [MIT License](LICENSE). You may use it, change it,
self-host it and build on it.
