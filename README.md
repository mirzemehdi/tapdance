# Tapdance

**Your AI agent tests your app on a phone, and shows you what it did.**

```text
  your AI agent                     Tapdance                        the phones
  (Claude Code, Codex, Cursor)  ──▶ borrows a phone, installs   ──▶ Android emulators and
  on your laptop or a server        your app, taps through it       iPhone simulators, on your
                                ◀── screenshots, video, logs        computer or a rented machine
```

[![Watch the Tapdance demo on YouTube: an AI agent uses a mobile app on a phone and shows what it did](https://img.youtube.com/vi/I1fQIg-911Y/maxresdefault.jpg)](https://www.youtube.com/watch?v=I1fQIg-911Y)

**[Watch the demo on YouTube](https://www.youtube.com/watch?v=I1fQIg-911Y)** (79 seconds). The coffee app in the film is made up for the film.

You tell your coding agent what to check, in plain words. It opens your app on a phone, taps through
it the way a person would, and comes back with screenshots, video and logs. Ask it to save the test,
and every later run ends with a verdict (PASS, FAIL or UNSURE) and one page that shows the result.

Tapdance is for anyone who builds a mobile app with a coding agent and wants to see that a change
works. You do not type Tapdance commands: you paste one prompt to start the setup, then ask for what
you want.

It is free and open source (MIT). The phones are Android emulators and iPhone simulators: phones that
run as programs on a computer, not physical phones. They run on your own computer, on a machine you
rent, or on [Tapdance Cloud](https://kappmaker.com/tapdance) (Android only) with no machine of your own.

## What it can do

**Use the phone like a person**

- **Pick the phone:** ask for a model and a system version, such as a Pixel 8 on Android 14 or an
  iPhone 16.
- **Install and open your app**, or build it first from your repository or your CI.
- **Tap, swipe, type**, press back and home, answer the system's alerts, wait for a screen to appear.
  Timed taps too, for games and music apps.
- **Change the phone:** dark mode, text size, language, sideways, high contrast, animations off,
  permissions. On Android also going offline.
- **Links, notifications, files, clipboard:** open a link into your app, post a notification, copy
  files to the phone and back, read what a Copy button copied.
- **Start over:** close the app the way a user does, or clear its data so it opens like the first time.
- **A clean phone every time:** a borrowed phone is wiped when it is given back. Or set one up once
  (signed in, say) and start later tests from that state, on the same computer.
- **Sign-ins and purchases:** your agent waits while you sign in or approve a purchase on the phone.
  Not yet run end to end with a real store account.

**Show you what happened**

- **Screenshots** of any screen.
- **Screen recordings**, as MP4 files.
- **Live view:** watch the phone in your browser while your agent works. Take over when it is stuck,
  do a step yourself, then hand back. Your agent can also ask you to step in.
- **A watch-only link** for a teammate: they see the phone live and cannot touch it. Run so far on
  Tapdance Cloud.
- **Logs and crash logs**, so your agent can tell you why the app crashed.
- **Accessibility:** buttons with no label and touch targets that are too small.
- **Performance:** memory, and dropped frames on Android.

**Prove that it works**

- **Saved tests with a verdict.** A saved test (a *scenario*) is a file of the steps your agent took.
  Every run of it ends PASS, FAIL or UNSURE, with one page of proof: `proof.html`.
- **Your agent's session becomes the test:** the steps it takes are written down as it works, ready
  to save and replay.
- **Checks on every run:** crashes, the most severe log lines, accessibility problems, and three
  checks for [security slips](docs/scenarios.md#security-checks-with-no-model), such as a token in
  the app's crash lines.
- **Before and after:** [compare a run](docs/scenarios.md#compare-with-a-baseline-run) with the run
  from before your change, screen by screen.
- **One screen in light, dark and large text**, side by side in one picture: a
  [screen matrix](docs/scenarios.md#a-screen-matrix). More variants, such as landscape and reduced
  motion, are listed there.
- **Findings you can replay.** Each thing that looks wrong is kept as a [finding](docs/findings.md),
  and can become a test that passes once it is fixed.
- **The verdict as a short message:** every run also writes a few lines of plain text made for a
  chat, for your agent to send you.
- **One page for many runs:** a row for each run, and one verdict for all of them.

**Test like real people**

- **11 kinds of testers**, such as someone opening the app for the first time, someone in a hurry,
  or someone who says no to everything. [All 11 are listed below](#the-11-tester-types-and-7-personas).
- **7 personas.** A persona is tester types in a row, like "new and in a hurry" or "reads every
  word and changes their mind". You can write your own testers and personas.
- **A security tester** that tries to get at what your app should keep from someone who has not
  signed in. It is [not a penetration test](docs/tester-types.md#the-security-type).
- **Several testers at once**, each on a phone of its own, with one summary page for all of them.

**On every pull request**

- **One comment with the verdict.** [GitHub Actions](docs/guides/pull-request-proof.md) run your saved
  tests on each pull request and keep the comment current as you push.
- **A failed check when a test fails**, so a broken change is seen before it is merged.
- **`/tapdance verify`:** write it in a comment on the pull request to run the tests again.
- **Before and after in the pull request:** switch it on, and the tests also run on the commit
  before your change and each saved screen is compared.
- **Several testers at once**, each on an emulator of its own, ending as one comment.
- **No machine needed for Android:** the emulator can run inside GitHub's own runner.

**Where the phones run**

- **Your computer, another computer you own, your own cloud account, or
  [Tapdance Cloud](https://kappmaker.com/tapdance).** The four setups are [below](#set-it-up-with-your-agent).
- **Machines that switch themselves on and off:** in your own cloud account, a machine starts when
  your agent asks for a phone and stops when it is idle. Run on Google Cloud.
- **Android and iPhone from one agent:** connect a machine for each, and every request goes to the
  one that has that phone.

**Works with your agent and your tools**

- **Claude Code, Codex, Cursor** and other agents that speak MCP (the way a coding agent gets tools):
  48 tools. The same from the command line, with JSON output and fixed exit codes for scripts.
- **Your other tools:** App Store Connect CLI, Google's Android CLI and others run through Tapdance,
  read-only for your agent unless you allow more.

Tapdance has no AI of its own. Your agent does the testing, on the plan or key you already use for
it. Not every part has run in every setup yet: [project status](#project-status) says what has.

## Set it up with your agent

Open your agent in your app's project folder and paste the prompt that matches where the phones
should run. Your agent does the setup and tells you when it needs you (an approval, a cost to
confirm). The computer your agent runs on needs [Node.js](https://nodejs.org) 22.13 or newer.

Not sure which? With a Mac, take the first. With no Mac and an Android app, take the last.

**1. The phones on this computer.** Free. iPhone simulators need a Mac with Xcode. Android emulators
need a Mac, or Linux with KVM (what lets Linux run emulators at full speed).

```text
Set up Tapdance on this computer so you can test my app on iPhone simulators and Android emulators,
following https://github.com/mirzemehdi/tapdance/blob/main/docs/quick-start.md ("Set it up once").
Install it with npm, start the phone service, run `tapdance doctor` and fix what it reports, then
add the Tapdance MCP server for this project. Stop and ask me before installing Xcode or Android
Studio, or changing anything outside Tapdance.
```

**2. The phones on another computer you own.** Free. A Mac or a Mac mini, or a Linux machine with
KVM for Android. The two computers talk over [Tailscale](https://tailscale.com), a free private
network between your own machines.

```text
Help me run my app's test phones on my Mac mini (or Linux machine) while you stay on this computer,
following https://github.com/mirzemehdi/tapdance/blob/main/docs/deployment/one-command-host.md
("Set it up once"). Tell me the one command to run there, wait for me to copy its key file here,
then install Tapdance here, connect to it and add the Tapdance MCP server. Never print the key
file's contents.
```

**3. The phones in your own cloud account.** Google Cloud for Android, and for iPhones a Mac mini
rented at Scaleway, a cloud that rents Macs. You need those accounts and a free Tailscale account.
You pay the cloud directly, and a rented Mac bills for at least a day. Your agent shows you the cost
and asks before it creates anything. The Android part has run on a real account. Renting the Mac
this way has not run yet; setting up a Mac mini that was already rented has.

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

**4. No machine at all: [Tapdance Cloud](https://kappmaker.com/tapdance).** Your agent gets Android
emulators on a machine Tapdance Cloud runs for your account. You need an account there, with credit
and an API key. iPhone simulators are not offered there. You type one command yourself,
`tapdance login`, so your agent never sees the key. Guide: [Tapdance Cloud](docs/cloud.md).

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
[connect your agent](docs/agents.md#step-2-add-the-mcp-server). Only the Tapdance Cloud prompt has
been followed by an agent in a recorded run, in an earlier wording, and it took more than one
message. The other three have not been run as written.

## What you can ask your agent

Say it in your own words. These are examples, not commands. Rows marked ◐ work in part, or have not
run in every setup: the linked page says what has run and what has not.

| You want to… | Say to your agent | What you get back |
| --- | --- | --- |
| [Test your Android app](docs/use-cases.md#test-your-android-app) | "Install app-debug.apk on an Android emulator, sign up with a new account and tell me if anything breaks." | What worked and what broke, with a screenshot of each screen. |
| [Build and test your iOS app](docs/use-cases.md#build-and-test-your-ios-app) | "Build the iOS app from this repo, run it on an iPhone simulator, go through onboarding and send me a screenshot of each step." | The app built and installed, and a screenshot of every step. |
| [Take a screenshot](docs/use-cases.md#take-a-screenshot) | "Send me a screenshot of the settings screen in dark mode." | A PNG. |
| [Record a video](docs/use-cases.md#record-a-video) | "Record a video of the login flow and give me the MP4." | An MP4 file. |
| [Watch live, or take over](docs/use-cases.md#watch-live-or-take-over) | "Open a live view so I can watch, and let me take over when you get stuck." | A link to the phone in your browser. You do the sign-in yourself. |
| [Find out why it crashed](docs/use-cases.md#find-out-why-it-crashed) | "The app crashes after login. Get the crash log and tell me why." | The crash log, the steps that cause it, and your agent's explanation. |
| [Make a repeatable test](docs/use-cases.md#make-a-repeatable-test) ◐ | "Save what you just did as a scenario file and run it again." | A file in your repository that replays the same steps, and PASS, FAIL or UNSURE each time it runs. |
| [See what your change did](docs/scenarios.md#compare-with-a-baseline-run) ◐ | "Run the sign-in scenario again and compare it with the run from before my change." | Each saved screen compared with the same screen of the earlier run, and one picture of what changed. |
| [See a screen in light, dark and large text](docs/scenarios.md#a-screen-matrix) ◐ | "Run the sign-in scenario as a screen matrix and show me the picture." | The last screen in light and dark, each at the default and the largest text size, side by side in one picture. |
| [Check accessibility](docs/use-cases.md#check-accessibility) | "Check the sign-up screens for unlabelled buttons and small touch targets." | A list of problems per screen, with the element each one is about. |
| [Test as one kind of person](docs/tester-types.md) ◐ | "Be the tester who says no to everything, on the sign-up flow. Tell me what you found." | What that person would trip over, as a list of findings, each marked with the evidence the run holds for it. |
| [Test as a persona](docs/personas.md) ◐ | "Test my app as the persona who is new and in a hurry." | The same, for each tester type of the persona in its order. |
| [Test as every persona](docs/personas.md#several-at-once-on-one-machine) ◐ | "Test my app the way each Tapdance persona would, and give me one result." | One page for all the runs: one verdict, and a row for each run with its findings counted. |
| [Look for security slips](docs/tester-types.md#the-security-type) ◐ | "Run the Tapdance security tester on my app." | What someone who has not signed in could get at. |
| [Get proof on every pull request](docs/guides/pull-request-proof.md) ◐ | "Add Tapdance proof to this repository's pull requests, with the sign-in scenario." | One comment on each pull request with the verdict, kept current as you push. `/tapdance verify` in a comment runs it again. |

More things to ask, such as performance numbers, in-app purchases, deep links and notifications:
[use cases](docs/use-cases.md).

Three things to know:

- **The testing is your agent's.** Tapdance runs no tester. A tester type is a brief your agent
  follows, and nothing enforces the brief's limit of steps and minutes.
- **Nothing found does not mean nothing is wrong.** That holds for the security tester too.
- **One run of your agent (a session) holds one phone.** Several testers at the same time are
  several sessions. How many run at once depends on the machine:
  [several at once](docs/personas.md#several-at-once-on-one-machine).

## The 11 tester types and 7 personas

A **tester type** is one kind of person using your app. Ask for one by what it does ("be the tester
who is in a hurry") or by its name. Your agent gets a brief for it: what this person does, what
counts as a problem, and when to stop.

| Tester type | The person it plays |
| --- | --- |
| `first-run` | Opens the app for the first time. |
| `in-a-hurry` | Is in a hurry, and taps before the screen is ready. |
| `reads-everything` | Reads every word, at the largest text size. |
| `says-no` | Says no to everything the app asks for. |
| `back-and-forth` | Goes back and forth and changes their mind. |
| `odd-input` | Types what nobody planned for. |
| `interrupted` | Is interrupted in the middle of things. |
| `offline` | Loses the connection in the middle of things. Android only. |
| `accessibility-by-tree` | Uses a screen reader. Tested through what a screen reader would be told, not by listening to one. |
| `the-change` | Tests what a change touched, and what lies next to it. |
| `security` | Tries to get at what the app should keep from them. |

A **persona** is tester types in a row, in one session, like one person with more than one habit.

| Persona | Who it is | Tester types, in order |
| --- | --- | --- |
| `new-and-in-a-hurry` | New to the app and in a hurry. | `first-run`, `in-a-hurry` |
| `new-and-says-no` | New to the app, and says no to what it asks for. | `first-run`, `says-no` |
| `new-with-a-screen-reader` | New to the app, and uses it with a screen reader. | `first-run`, `accessibility-by-tree` |
| `reads-and-goes-back` | Reads every word and changes their mind. | `reads-everything`, `back-and-forth` |
| `checks-a-change` | Checks a change, types odd input and goes back and forth. | `the-change`, `odd-input`, `back-and-forth` |
| `on-the-move` | On the move: interrupted, and loses the connection. Android only. | `interrupted`, `offline` |
| `tries-to-get-in` | Says no to signing in, and tries to get at what they should not see. | `says-no`, `security` |

Your own go in the folders `tapdance-testers/` and `tapdance-personas/` of your project. More:
[tester types](docs/tester-types.md), [personas](docs/personas.md).

## What you get back

Every saved test ends with a verdict and a folder. This is the end of one run on an iPhone simulator:

```text
✓  9 checkpoint "signed in" 394 ms
✓ check crashes: No crash report of dev.tapdance.demo during the run
PASS iOS demo sign-in · 0 failed, 0 unsure, 13 passed · 20.7 s
proof: ./tapdance-artifacts/<session>/runs/<time>-ios-demo-sign-in/proof.html
```

- **A verdict:** PASS, FAIL or UNSURE. A checkpoint is a point where the test saves a screenshot to
  show it got there. A test with none never ends PASS: it ends UNSURE.
- **`proof.html`:** one page you open in a browser, with every step, a screenshot of each
  checkpoint, and the video when the test recorded one. The files are saved on the computer your
  agent runs on.
- **Checks on every run:** crashes, fault-level log lines (the most severe kind) and accessibility
  problems, and on Android frame health, which is reported and not judged. Three more report
  security slips without changing the verdict, such as a token in the app's crash lines or a
  password field that is not marked as one.
  [What each check does](docs/scenarios.md#checks-every-run-makes).
- **Findings:** each thing that looks wrong, from Tapdance's checks or from your agent, with the
  evidence the run holds for it. [Findings](docs/findings.md).

## Or type the commands yourself

Everything your agent does, you can do by hand. Tapdance is one command line tool, `tapdance`, and
an MCP server (`tapdance mcp`) with 48 tools for your agent.

```bash
npm install -g tapdance-cli
```

Then follow the [quick start](docs/quick-start.md), about 15 minutes if Xcode is already installed.
Every command and flag is in the [CLI reference](docs/cli-reference.md), every tool in
[MCP tools](docs/mcp.md#tools), and every guide in the [docs index](docs/README.md). The npm package
called just `tapdance` is a different project.

## Project status

Tapdance is an early release on npm (`tapdance-cli` 0.17.0). In short: most parts have run on real
emulators and simulators, mostly from the command line or a script. A real agent using the tools has
been recorded once, on Android. Recorded so far:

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
- On another computer you own (the second setup above), and on Tapdance Cloud, your agent reaches the
  phones only through a fixed list of phone actions. Its token cannot run commands on that machine.
- A cloud machine from the third setup is different: the computer that made it also holds your cloud
  login and an ssh key for it.
- An app on an iPhone simulator runs as a normal Mac program, so whoever may install apps there can
  run code on that Mac. For an agent on another machine, use a Mac that holds nothing personal, or a
  separate user account on it.
- Borrowing a phone is not a sandbox: it reserves the phone for one session and does not wall your
  agent off from the machine that runs it.
- Keep the key files that connect your machines private: never paste one into a chat or commit it.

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
