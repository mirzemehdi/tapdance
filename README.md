# Tapdance

**Your AI agent tests your app on a phone, and shows you what it did.**

```text
  your AI agent                     Tapdance                        the phones
  (Claude Code, Codex, Cursor)  ──▶ borrows a phone, installs   ──▶ Android emulators and
  on your laptop or a server        your app, taps through it       iPhone simulators, on your
                                ◀── screenshots, video, logs        computer or a rented machine
```

<!-- Demo video goes here: a link to the video on YouTube, with its thumbnail. -->

You tell your agent what to check, in plain words. It opens your app on an Android emulator or an
iPhone simulator, taps through it the way a person would, and comes back with screenshots, video
and logs. A saved test also gets a verdict (PASS, FAIL or UNSURE) and one page that shows the result.

You do not type Tapdance commands. Your agent does. You paste one prompt to set it up, then ask for
what you want.

Tapdance is free and open source (MIT). The phones are emulators and simulators, not physical phones.
They run on your own computer, on a machine you rent, or on [Tapdance Cloud](https://kappmaker.com/tapdance)
with no machine of your own.

- [Set it up with your agent](#set-it-up-with-your-agent)
- [What you can ask your agent](#what-you-can-ask-your-agent)
- [What you get back](#what-you-get-back)
- [Or type the commands yourself](#or-type-the-commands-yourself)
- [Project status](#project-status)

## Set it up with your agent

Open your agent in your app's project folder and paste the prompt that matches where the phones
should run. Your agent installs Tapdance, connects itself to it, and tells you when it needs you (an
approval, a cost to confirm). The computer your agent runs on needs [Node.js](https://nodejs.org)
22.13 or newer.

**The phones on this computer.** Free. iPhone simulators need a Mac with Xcode. Android emulators
need a Mac, or Linux with KVM.

```text
Set up Tapdance on this computer so you can test my app on iPhone simulators and Android emulators,
following https://github.com/mirzemehdi/tapdance/blob/main/docs/quick-start.md ("Set it up once").
Install it with npm, start the phone service, run `tapdance doctor` and fix what it reports, then
add the Tapdance MCP server for this project. Stop and ask me before installing Xcode or Android
Studio, or changing anything outside Tapdance.
```

**The phones on another computer you own.** Free. A Mac or a Mac mini, or a Linux machine with KVM
for Android.

```text
Help me run my app's test phones on my Mac mini (or Linux machine) while you stay on this computer,
following https://github.com/mirzemehdi/tapdance/blob/main/docs/deployment/one-command-host.md
("Set it up once"). Tell me the one command to run there, wait for me to copy its key file here,
then install Tapdance here, connect to it and add the Tapdance MCP server. Never print the key
file's contents.
```

**The phones in your own cloud account.** Google Cloud for Android, a rented Scaleway Mac mini for
iPhones. You pay the cloud directly, and a rented Mac bills for at least a day. Your agent shows you
the cost and asks before it creates anything.

```text
Set up Tapdance so you can test my app on an Android emulator in my Google Cloud project and an
iPhone simulator on a Mac mini in my Scaleway account, following
https://github.com/mirzemehdi/tapdance/blob/main/docs/guides/start-without-a-mac.md ("Set it up
once"). Check that gcloud, scw and Tailscale are logged in. Run `tapdance machine create` once
without `--yes` to show me the cost, and after I agree run it again with `--yes` in the background
(Android takes about 10 minutes, the Mac an hour or more). Watch its output and give me the
Tailscale link as soon as it appears. If it stops, run the same command again: it continues. Then
add the Tapdance MCP server. Never print token files or passwords.
```

**No machine at all: [Tapdance Cloud](https://kappmaker.com/tapdance).** Your agent gets Android
emulators on a machine Tapdance Cloud runs for your account. You need an account there, with credit
and an API key. iPhone simulators are not offered there. Guide: [Tapdance Cloud](docs/cloud.md).

```text
Set up Tapdance Cloud so you can test my Android app without a machine of mine, following
https://github.com/mirzemehdi/tapdance/blob/main/docs/cloud.md ("Set it up"). Install tapdance-cli
with npm (if `tapdance` is not found afterwards, call it as `$(npm prefix -g)/bin/tapdance`) and
run `tapdance init --mode cloud`. Then stop and ask me to run `tapdance login` myself in a terminal
on this machine: never ask for the API key and never print it. After that run `tapdance doctor`,
add the Tapdance MCP server for this project, lease an Android phone, install my app and go through
its first screens (ask me for a test account if it needs one). Save that flow as a scenario file
with the app's id and a checkpoint, as in
https://github.com/mirzemehdi/tapdance/blob/main/docs/agents.md#a-first-proof, run it with
`tapdance run`, and tell me its verdict and the path of `proof.html`. Use the `tapdance` CLI with
`--json` until the MCP tools are loaded: they load when your session starts again, so do not
restart yourself for them, I will restart you when you are done. Release the phone at the end.
```

When your agent says it is done, restart it, so it loads the Tapdance tools. Then ask it something
from the next section. The prompts were written for Claude Code. Codex and Cursor:
[connect your agent](docs/agents.md#step-2-add-the-mcp-server).

## What you can ask your agent

Say it in your own words. These are examples, not commands.

| You want to… | Say to your agent | What you get back |
| --- | --- | --- |
| [Test your Android app](docs/use-cases.md#test-your-android-app) | "Install app-debug.apk on an Android emulator, sign up with a new account and tell me if anything breaks." | What worked and what broke, with a screenshot of each screen. |
| [Build and test your iOS app](docs/use-cases.md#build-and-test-your-ios-app) | "Build the iOS app from this repo, run it on an iPhone simulator, go through onboarding and send me a screenshot of each step." | The app built and installed, and a screenshot of every step. |
| [Take a screenshot](docs/use-cases.md#take-a-screenshot) | "Send me a screenshot of the settings screen in dark mode." | A PNG. |
| [Record a video](docs/use-cases.md#record-a-video) | "Record a video of the login flow and give me the MP4." | An MP4 you can attach to a pull request. |
| [Watch live, or take over](docs/use-cases.md#watch-live-or-take-over) | "Open a live view so I can watch, and let me take over when you get stuck." | A link to the phone in your browser. You type passwords yourself. |
| [Find out why it crashed](docs/use-cases.md#find-out-why-it-crashed) | "The app crashes after login. Get the crash log and tell me why." | The crash log, the steps that cause it, and your agent's explanation. |
| [Make a repeatable test](docs/use-cases.md#make-a-repeatable-test) ◐ | "Save what you just did as a scenario file and run it again." | A file in your repository that replays the same steps, and PASS, FAIL or UNSURE each time it runs. |
| [See what your change did](docs/scenarios.md#compare-with-a-baseline-run) ◐ | "Run the sign-in scenario again and compare it with the run from before my change." | Each saved screen compared with the same screen of the earlier run, and one picture of what changed. |
| [See a screen in light, dark and large text](docs/scenarios.md#a-screen-matrix) ◐ | "Run the sign-in scenario as a screen matrix and show me the picture." | The last screen in light and dark, each at the default and the largest text size, side by side in one picture. |
| [Check accessibility](docs/use-cases.md#check-accessibility) | "Check the sign-up screens for unlabelled buttons and small touch targets." | A list of problems per screen, with screenshots. |
| [Test as one kind of person](docs/tester-types.md) ◐ | "Be the tester who reads everything, on the sign-up flow. Tell me what you found." | What that person would trip over, as a list of findings, each marked with the evidence the run holds for it. |
| [Test as several people](docs/personas.md) ◐ | "Test my app the way each Tapdance persona would, and give me one result." | One page for all the runs: one verdict, and a row for each run with its findings counted. |
| [Look for security slips](docs/tester-types.md#the-security-type) ◐ | "Run the Tapdance security tester on my app." | What someone who has not signed in could get at. It is not a penetration test. |
| [Get proof on every pull request](docs/guides/pull-request-proof.md) ◐ | "Add Tapdance proof to this repository's pull requests, with the sign-in scenario." | One comment on each pull request with the verdict, kept current as you push. |

Rows marked ◐ work in part, or have not run in every setup: the linked page says what has run and
what has not. More things to ask, such as performance numbers, in-app purchases, deep links and
notifications: [use cases](docs/use-cases.md).

Three things to know:

- **The testing is your agent's.** Tapdance runs no tester and calls no model. It gives your agent
  the phone and the tools, and your agent works on its own account.
- **No finding is no proof.** A run with nothing found does not show that nothing is wrong, and the
  security tester does not show that an app is secure.
- **One session, one phone.** Several testers at the same time are several sessions of your agent.
  How many run at once depends on the machine: [several at once](docs/personas.md#several-at-once-on-one-machine).

## What you get back

Every saved test ends with a verdict and a folder. This is the end of one run on an iPhone simulator:

```text
✓  9 checkpoint "signed in" 394 ms
✓ check crashes: No crash report of dev.tapdance.demo during the run
PASS iOS demo sign-in · 0 failed, 0 unsure, 13 passed · 20.7 s
proof: ./tapdance-artifacts/<session>/runs/<time>-ios-demo-sign-in/proof.html
```

- **A verdict:** PASS, FAIL or UNSURE. A test with no saved screen (a checkpoint) never ends PASS.
- **`proof.html`:** one page you open in a browser, with every step, a screenshot of each saved
  screen, and the video when the test recorded one. The files are saved on the computer your agent
  runs on.
- **Checks on every run:** crashes, error logs and accessibility problems, and three checks for
  security slips such as a password in the logs. [What each check does](docs/scenarios.md#checks-every-run-makes).
- **Findings:** each thing that looks wrong, from Tapdance's checks or from your agent, with the
  evidence the run holds for it. [Findings](docs/findings.md).

## Or type the commands yourself

Everything your agent does, you can do by hand. Tapdance is one command line tool, `tapdance`, and
an MCP server (`tapdance mcp`) with 48 tools for your agent.

```bash
npm install -g tapdance-cli
```

Then follow the [quick start](docs/quick-start.md), about 15 minutes. Every command and flag is in
the [CLI reference](docs/cli-reference.md), every tool in [MCP tools](docs/mcp.md#tools), and every
guide in the [docs index](docs/README.md). The npm package called just `tapdance` is a different
project.

## Project status

Tapdance is an early release on npm (`tapdance-cli` 0.17.0). Recorded so far:

- The whole loop on one Mac, with iOS simulators and Android emulators, through the CLI and through
  MCP. Claude Code has driven Tapdance through MCP in one recorded run, on an Android emulator; the
  other MCP runs used a scripted client. Codex and Cursor have setup steps but no recorded run, and
  no agent has used MCP on iOS in a recorded run.
- An agent on one machine and the phones on another: a Google Cloud VM for Android and a rented Mac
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
emulator, and one workflow run started by hand whose three jobs updated one pull request's proof
comment. [STATUS.md](STATUS.md) lists every feature and its evidence.

## Keep your machines safe

- Testing your own app on your own computer is like running it in Xcode's simulator: nothing extra to do.
- On a separate machine set up with `tapdance host up`, and on Tapdance Cloud, your agent reaches the
  phones only through a fixed list of phone actions. Its token gives no shell on that machine.
- A cloud machine made with `tapdance machine create` is different: the computer that made it also
  holds your cloud login and an ssh key for it.
- An app on an iPhone simulator runs as a normal Mac program, so whoever may install apps there can
  run code on that Mac. For an agent on another machine, use a Mac that holds nothing personal, or a
  separate user account on it.
- Keep the token files that connect your machines private.

More: [SECURITY.md](SECURITY.md) and the [threat model](docs/security/threat-model.md).

## Learn more

- [Docs index](docs/README.md): every guide, by goal. [How it works](docs/how-it-works.md). [Glossary](docs/glossary.md).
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
