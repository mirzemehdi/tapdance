# Tapdance

**Your AI agent tests your app on real Android emulators and iOS simulators, and shows you what it
did.**

```text
  your AI agent                     Tapdance                        the phones
  (Claude Code, Codex, Cursor)  ──▶ borrows a phone, installs   ──▶ Android emulators and
  on your laptop or a server        your app, taps through it       iPhone simulators, on your
                                ◀── screenshots, videos, logs       Mac or a rented machine
```

<!-- Demo GIF goes here: docs/assets/demo.gif (an agent signing in on an iPhone simulator). -->

- [Set it up with your agent](#set-it-up-with-your-agent)
- [What you can ask your agent](#what-you-can-ask-your-agent)
- [Or set it up by hand](#or-set-it-up-by-hand)
- [Project status](#project-status)
- [Keep your machines safe](#keep-your-machines-safe)
- [Learn more](#learn-more)
- [Credits and license](#credits-and-license)

## Set it up with your agent

The quickest way: open [Claude Code](https://code.claude.com) in your app's project folder and paste
the prompt that matches where the phones should run. Your agent installs Tapdance, connects itself to
it, runs the setup and tells you when it needs you (an approval, a cost to confirm). Costs and
details for each option are in [set it up by hand](#or-set-it-up-by-hand).

- **Phones on the computer Claude Code runs on** (a Mac, or Linux with KVM for Android):

  ```text
  Set up Tapdance on this computer so you can test my app on iPhone simulators and Android emulators,
  following https://github.com/mirzemehdi/tapdance/blob/main/docs/quick-start.md ("Set it up once").
  Install it with npm, start the phone service, run `tapdance doctor` and fix what it reports, then
  add the Tapdance MCP server for this project. Stop and ask me before installing Xcode or Android
  Studio, or changing anything outside Tapdance.
  ```

- **Phones on another computer you own** (a Mac, a Mac mini, or Linux with KVM):

  ```text
  Help me run my app's test phones on my Mac mini (or Linux machine) while you stay on this
  computer, following https://github.com/mirzemehdi/tapdance/blob/main/docs/deployment/one-command-host.md
  ("Set it up once"). Tell me the one command to run on that machine, wait for me to copy its key
  file here, then install Tapdance here, connect to it and add the Tapdance MCP server. Never print
  the key file's contents.
  ```

- **Phones on machines in your own cloud accounts** (Google Cloud for Android, Scaleway for iPhones):

  ```text
  Set up Tapdance so you can test my app on an Android emulator in my Google Cloud project and an
  iPhone simulator on a Mac mini in my Scaleway account, following
  https://github.com/mirzemehdi/tapdance/blob/main/docs/guides/start-without-a-mac.md ("Set it up once").
  Install tapdance-cli 0.3.0 or newer with npm. Check that gcloud, scw and Tailscale are logged in
  and tell me how if not. For each machine, run `tapdance machine create` once without `--yes` to
  show me the cost, and after I agree run it again with `--yes` in the background (Android takes
  about 10 minutes, the Mac about an hour or more).
  Watch its output and give me the Tailscale link as soon as it appears. If it stops, run the same
  command again: it continues. Add the Tapdance MCP server at the end, and never print token files or
  passwords.
  ```

- **No machine of your own: Android phones on Tapdance Cloud** (you need an account with credit):

  ```text
  Set up Tapdance Cloud so you can test my Android app without a machine of mine, following
  https://github.com/mirzemehdi/tapdance/blob/main/docs/cloud.md ("Set it up"). Install tapdance-cli
  0.8.0 or newer with npm (if `tapdance` is not found afterwards, call it as
  `$(npm prefix -g)/bin/tapdance`) and run `tapdance init --mode cloud`. Then stop and ask me to run
  `tapdance login` myself in a terminal on this machine: never ask for the API key and never print
  it. After that run `tapdance doctor`, add the Tapdance MCP server for this project, lease an
  Android phone, install my app and go through its first screens (ask me for a test account if it
  needs one). Save that flow as a scenario file with the app's id and a checkpoint, as in
  https://github.com/mirzemehdi/tapdance/blob/main/docs/agents.md#a-first-proof, run it with
  `tapdance run`, and tell me its verdict and the path of `proof.html`. Use the `tapdance` CLI with
  `--json` until the MCP tools are loaded: they load when your session starts again, so do not
  restart yourself for them, I will restart you when you are done. Release the phone at the end.
  If I also ask for proof on my pull requests, add the workflow from
  https://github.com/mirzemehdi/tapdance/blob/main/docs/guides/pull-request-proof.md with this
  scenario file and the step that builds my app, and ask me to add the repository secret
  `TAPDANCE_API_KEY` myself: never ask for its value.
  ```

When your agent says it is done, restart Claude Code (or reconnect `tapdance` under `/mcp`) so it
loads the Tapdance tools, then ask it something from the next section.

## What you can ask your agent

Once Tapdance is connected, you tell your agent what to check, in your own words. It borrows a phone,
drives your app, and brings back screenshots, videos and logs. You don't need to learn any commands.

| You want to… | Say to your agent | What you get back |
| --- | --- | --- |
| [Test your Android app](docs/use-cases.md#test-your-android-app) | "Install app-debug.apk on an Android emulator, sign up with a new account and tell me if anything breaks." | What worked and what broke, with a screenshot of each screen. |
| [Build and test your iOS app](docs/use-cases.md#build-and-test-your-ios-app) | "Build the iOS app from this repo, run it on an iPhone simulator, go through onboarding and checkout, and send me screenshots of each step." | The app built and installed, and a screenshot of every step. |
| [Take a screenshot](docs/use-cases.md#take-a-screenshot) | "Send me a screenshot of the settings screen in dark mode." | A PNG, also in other languages if you ask. |
| [Record a video](docs/use-cases.md#record-a-video) | "Record a video of the login flow and give me the MP4." | An MP4 you can attach to a pull request. |
| [Watch live, or take over](docs/use-cases.md#watch-live-or-take-over) | "Open a live view so I can watch, and let me take over when you get stuck." | A link to the phone in your browser. You type passwords yourself. |
| [Find out why it crashed](docs/use-cases.md#find-out-why-it-crashed) | "The app crashes after login. Get the crash log and tell me why." | The crash log, the steps that cause it, and the agent's explanation. |
| [Make a repeatable test](docs/use-cases.md#make-a-repeatable-test) ◐ | "Turn what you just did into a scenario file and run it again on iOS and Android." | A scenario file in your repo, and PASS, FAIL or UNSURE for each run. Each run also writes `proof.html`, one page with the result and the screenshots of its checkpoints. |
| [Check accessibility](docs/use-cases.md#check-accessibility) | "Check the sign-up screens for unlabelled buttons and small touch targets, then try the largest text size." | A list of problems per screen, with screenshots. |
| [Test as one kind of person](docs/tester-types.md) ◐ | "Be the tester who reads everything, on the sign-up flow. Tell me what you found." | How the session ended and each finding with its evidence label: `screenshot` when the run holds a picture of that screen, `none` when it does not. Also a scenario file of what your agent did, and PASS, FAIL or UNSURE for its replay. |
| [Run the security tester](docs/tester-types.md#the-security-type) ◐ | "Run the Tapdance security tester on my app." | The same, from the tester type `security`: what it could get at that the app should keep from it. A session with no finding is no proof that the app is secure. |
| [Test as each persona](docs/personas.md#several-at-once-on-one-machine) ◐ | "Test my app the way each Tapdance persona would, and give me one result." | A run folder for each persona, with its `proof.html` and its findings. Then `summary.html`: one verdict for all the runs, and a row for each run with its findings counted. |
| [Run every tester type](docs/personas.md#several-at-once-on-one-machine) ◐ | "Run every Tapdance tester type on my app and give me one summary of the findings." | A run folder for each tester type, and the same `summary.html` for all of them. |
| [See a screen in light, dark and large text](docs/scenarios.md#a-screen-matrix) ◐ | "Run the sign-in scenario as a screen matrix and show me the picture." | The last screen in light and dark, each at the default and the largest text size, side by side in one picture, with a note for texts that may be cut off. |
| [Measure performance](docs/use-cases.md#measure-performance) ◐ | "Scroll the feed for 30 seconds and tell me how many frames were janky." | Frame and memory numbers. |
| [Test in-app purchases](docs/use-cases.md#test-in-app-purchases) ◐ | "Buy the monthly subscription with the test account and check that the premium badge appears." | The purchase checked; the agent asks you when a sign-in needs a person. |
| [Test deep links and notifications](docs/use-cases.md#test-deep-links-and-notifications) ◐ | "Open myapp://orders/42 and check that it shows order 42. Then post a new-message notification and open it." | Where each link or notification landed, with screenshots. |
| [Build from a private repo or your CI](docs/use-cases.md#build-from-a-private-repository-or-your-ci) ◐ | "Install the APK from the latest CI run on main and check the login screen." | The app from your repo or CI, installed and checked. |

Each row links to a page that shows what the agent does behind the scenes, how to do the same by hand,
and where the files land. Rows marked ◐ work in part: for example, iPhone simulators report memory but
not frame health. The linked page says what has not run on a real phone yet.

### Testing as a kind of person

A [tester type](docs/tester-types.md) is one kind of person using your app: someone in a hurry,
someone who reads every word. A [persona](docs/personas.md) is tester types in a row, done in one
session. `tapdance tester list` and `tapdance persona list` name them. When you ask for one, your
agent prints its brief (`tapdance tester show <name>` or `tapdance persona show <name>`), follows it
on a leased phone, saves what it did as a scenario file, replays that file and adds its findings to
the run.

- **The testing is your agent's, on your agent's own account.** Tapdance runs no tester and calls no
  model.
- **It is not a guarantee.** A session with no finding does not show that nothing is wrong. A finding
  never changes a run's verdict. Each brief has a budget of steps and minutes and tells your agent to
  stop there.
- **One session holds one phone.** Several testers at the same time are several sessions of your
  agent, each with a session id of its own. How many run at once is what the machine can hold:
  [several at once on one machine](docs/personas.md#several-at-once-on-one-machine). For an app
  with an Android and an iOS build, "each persona" is one session for each persona on each
  platform.

## Or set it up by hand

The same setup in three steps, if you prefer to type the commands yourself.

### 1. Install Tapdance

On the computer where your agent runs, with [Node.js](https://nodejs.org) 22.13 or newer:

```bash
npm install -g tapdance-cli
```

The command is `tapdance`. The npm package called just `tapdance` is a different project. To work on
Tapdance itself, the [installation guide](docs/installation.md#from-source) shows how to install from
source.

### 2. Connect your agent

For [Claude Code](https://code.claude.com/docs/en/mcp), in your app's project folder:

```bash
claude mcp add tapdance -- tapdance mcp
```

Start Claude Code and run `/mcp`: you should see a server called `tapdance`. You can do this before the
phones are set up. If Node.js came from nvm, or Claude Code starts from a desktop launcher, give the
full paths instead; [connect your agent](docs/agents.md) shows how, and covers Codex and Cursor too.

### 3. Choose where the phones run

The phones are emulators and simulators. Android and iPhone have different options: pick one row for
each platform you test. One machine can serve both, and your agent can use several machines at once.

**Android phones** run on any Mac, or on a Linux machine with KVM:

| Where | Cost | Guide |
| --- | --- | --- |
| **The computer your agent runs on** (a Mac, or Linux with KVM), with [Android Studio](https://developer.android.com/studio) | Free | [Test on this computer](docs/quick-start.md), about 15 minutes |
| **Another computer you own:** a Mac, a Mac mini, or a Linux PC or server with KVM | Free | [Run the phones on another machine](docs/deployment/one-command-host.md), about 30 minutes |
| **A Google Cloud machine in your own account** ([N2](https://cloud.google.com/compute/docs/general-purpose-machines#n2_machines)), made with one command | Roughly USD 0.20 an hour while it runs (it switches itself off when idle), plus about USD 6.40 a month for its disk until you delete it, paid to Google. [Current N2 prices](https://cloud.google.com/compute/vm-instance-pricing#n2_machine_types) | [Start without a Mac](docs/guides/start-without-a-mac.md), Android part, about 10 minutes (6 of them work in the measured run, plus one approval click) |

**iPhones** run only on a Mac, with [Xcode](https://developer.apple.com/xcode/):

| Where | Cost | Guide |
| --- | --- | --- |
| **The Mac your agent runs on** | Free | [Test on this computer](docs/quick-start.md), about 15 minutes |
| **Another Mac or Mac mini you own** | Free | [Run the phones on another machine](docs/deployment/one-command-host.md), about 30 minutes |
| **A Mac mini rented in your own [Scaleway](https://www.scaleway.com/en/pricing/apple-silicon/) account**, with one command | EUR 2.64-5.28 a day before VAT, depending on which Mac mini is in stock, 24 hours minimum, paid to Scaleway. [Current Mac mini prices](https://www.scaleway.com/en/pricing/apple-silicon/) | [Start without a Mac](docs/guides/start-without-a-mac.md), iOS part, about 1 to 1½ hours (most of it Scaleway installing macOS) |

With no Mac of your own, two commands make the machines in your own accounts and connect them, after a
short setup: once
[Tailscale](https://tailscale.com), [gcloud](https://cloud.google.com/sdk/docs/install) and
[scw](https://www.scaleway.com/en/docs/scaleway-cli/quickstart/) are logged in on your computer:

`tapdance machine` needs Tapdance 0.3.0 or newer.

```bash
tapdance machine create --cloud gcp        # Android phones in your Google Cloud project
tapdance machine create --cloud scaleway   # iPhones on a Mac mini in your Scaleway account
tapdance machine destroy android           # when you are done (and: tapdance machine destroy ios)
```

Prices above are approximate, read on 2026-11-09: Google and Scaleway change them, so check their
pricing pages ([Google Cloud N2](https://cloud.google.com/compute/vm-instance-pricing#n2_machine_types), [Scaleway Mac mini](https://www.scaleway.com/en/pricing/apple-silicon/)). `machine create` shows the estimate
it uses before it creates anything, and you pay the cloud directly.

`tapdance machine auto on --platform android` goes one step further: your agent's first lease creates
or starts the machine by itself. These commands are new. Both ran for real: Android on a Google Cloud
account, and iPhones on a Scaleway Mac mini the owner had rented (`--server-id`)
([evidence](docs/testing/evidence/2026-11-09-byoc-self-run.md)). Renting the Mac with `create` itself
has not run on a real account yet.

**Tapdance Cloud.** You don't need a machine of your own: after `tapdance login` and
`tapdance init --mode cloud`, your agent gets Android phones on a machine Tapdance Cloud runs for your
account. The client ran against the deployed service in five recorded sessions
([first](docs/testing/evidence/2026-12-11-tapdance-cloud-field-test.md),
[second](docs/testing/evidence/2026-12-11-tapdance-cloud-field-test-2.md),
[third](docs/testing/evidence/2026-12-12-tapdance-cloud-field-test-3.md),
[fourth](docs/testing/evidence/2026-12-13-proof-broken-builds.md),
[fifth](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)), after one run against a real
Tapdance Cloud machine with the service's code running locally
([evidence](docs/testing/evidence/2026-12-10-tapdance-cloud-real-run.md)). iOS is not offered there. See
[Tapdance Cloud](docs/cloud.md).

A machine other than the one your agent runs on is reached through [Tailscale](https://tailscale.com),
a free private network between your own machines. Your agent can run on Windows, but Windows cannot
run the phones.

When the setup is done, ask your agent something from [the table above](#what-you-can-ask-your-agent).

## Project status

Tapdance is an early release on npm. What has run for real:

- The whole test loop on a Mac, with iPhone simulators and Android emulators.
- An agent on one machine testing a real app on phones on another machine: the owner's Mac, Google
  Cloud for Android, and a rented Scaleway Mac mini for iOS.
- One agent using an Android machine and an iOS machine in the same session.
- `tapdance machine`: one command made an Android machine in a Google Cloud account and set up an iPhone
  machine on a Scaleway Mac mini, each connected in under 10 minutes; Android's auto mode started and
  stopped its machine by itself. Version 0.2.x (Simlock 0.6.0) passed the Android and iOS checklists there.
- Proof on a pull request: a GitHub Actions workflow ran saved scenarios on pull requests of one test
  repository, on an Android emulator, and posted the verdict as a comment
  ([guide](docs/guides/pull-request-proof.md)).

Not yet: a recorded run with Codex or Cursor as the MCP client, or with any agent as the MCP client
on iOS. Claude Code has been the MCP client in one recorded run, on an Android emulator
([evidence](docs/testing/evidence/2026-12-15-telegram-vps-agent-run.md)); otherwise the MCP tools have
been driven on real emulators and simulators by a scripted MCP client, and a coding agent has driven the
CLI in recorded runs. Physical phones have not been run. Some newer features are unit-tested only. [STATUS.md](STATUS.md) lists every feature and
what has been proven.

## Keep your machines safe

- Your agent can only drive the phones. It never gets a shell on the machine that runs them.
- Testing your own app on your own Mac is like running it in Xcode's simulator: nothing extra to do.
- A Mac that runs phones for an agent on another machine is different. An iPhone app in the simulator
  runs as a normal Mac program, so whoever can install apps there can run code on that Mac. Use a Mac
  that holds nothing personal, or a separate user account on it.
- Keep the token file that connects your machines private. You can revoke it at any time.

The [threat model](docs/security/threat-model.md) explains what each permission allows.

## Learn more

- [Use cases](docs/use-cases.md): every row of the table above, in detail.
- [Docs index](docs/README.md): every guide, by goal.
- [Glossary](docs/glossary.md): the words the guides use.
- [CLI reference](docs/cli-reference.md): every command, for scripts and for using Tapdance by hand.
- [Contributing](CONTRIBUTING.md): working on Tapdance itself.

Found a bug? `tapdance report` writes an issue-ready report, with your tokens removed.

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
