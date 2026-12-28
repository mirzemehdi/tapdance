# Evidence: the security tester type on an emulator and a simulator — 2026-12-28

Two things, in this order. First the calls the built-in tester type `security` names, made one by
one from a shell on an Android emulator and an iOS simulator with the two demo apps, to learn what
each call answers before the type's lines were finished. Then one session in which an agent
followed the printed brief on the Android emulator
([below](#an-agents-session-with-the-brief-on-the-android-emulator)).

**What this is not.** In the single calls no agent followed the brief. One agent's session, on
Android only and from the command line: no brief was followed on iOS, and none over MCP. The demo
apps have no sign-out, no deep link, no provider of their own, no stored token and no debuggable
build, so most lines of the type were not exercised. The session's one finding is an agent's
claim about a demo app, and nobody checked it. Nothing went through a worker guard. One emulator
model and one simulator model on one Mac. Nothing here is in a release. A clipboard's content was
never printed: only whether the answer was empty.

**Changed after the single calls.** The lines of the type were reworded from what was seen in
them, and one fault was fixed. The agent's session ran with these changes; the fixed `pull_file`
answer was not met in it:

- The app switcher's line and its finding line are for Android only.
- The line for a provider's query tells the agent to read the answer's text and not the exit code.
- The line that lists a debuggable build's files lists the app's own folder first
  (`run-as <app id> ls`).
- After signing out the agent presses Home and returns to the app with `launch_app`, where the
  line before named the app switcher.
- `pull_file` of a file that is not in an iOS app's container answers a usage error that names the
  path asked for (the fault is under iOS below).

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/security-tester` before the fixes that followed its review |
| Machine | One Mac, its local worker |
| Devices | Android emulator: Pixel 8, API 34. iOS simulator: iPhone 16, iOS 26.5. Both leased from that worker, both released |
| Apps | `examples/android-demo` and `examples/ios-demo` (`dev.tapdance.demo` on both) |
| Client | The command line, one call at a time |

## Android emulator

| Call | Answer |
| --- | --- |
| `tapdance device clipboard get`, before anything was typed | Exit 0, no output |
| The same after `tapdance ui type "secret1" --text "Password"` | Exit 0, no output: typing a password left nothing on the clipboard of this emulator |
| `tapdance device shell "run-as dev.tapdance.demo ls shared_prefs files databases"` | `run-as: package not debuggable: dev.tapdance.demo`, exit 1. The demo build is not debuggable |
| `tapdance device shell "run-as dev.tapdance.demo ls"` | The same answer, exit 1 |
| `tapdance device shell "content query --uri content://settings/system --projection name"` | Rows (`Row: 0 name=notification_light_pulse`, and more), exit 0 |
| `tapdance device shell "content query --uri content://dev.tapdance.demo.provider/items"`, a provider that does not exist | stderr `Error while accessing provider:dev.tapdance.demo.provider` and `java.lang.IllegalStateException: Could not find provider: ...`, and exit code 0 |
| `tapdance app launch dev.tapdance.demo --intent-component dev.tapdance.demo/.MainActivity`, the exported launcher activity | "Started the intent", exit 0 |
| The same with `dev.tapdance.demo/.NoSuchActivity` | `error [DEVICE_ERROR] The intent was refused: Error type 3`, exit 7 |
| `tapdance ui key app_switcher`, then a screenshot two seconds later | "Opened app switcher". The picture shows the switcher with the app's card, and the card's content can be read in it: the app's title, the two field labels and the button. `tapdance ui inspect` there shows the launcher's overview panel with a group "Tapdance Demo" |

What follows from it, and what does not:

- `content query` and its `--uri` form work through `tapdance device shell` on this emulator. That
  was seen for a system provider, not for an app's own provider.
- An error of `content query` does not show in the exit code, so the answer's text has to be read.
- A listing with `run-as` was not seen working, and neither was a pull of a file it lists: no
  debuggable build was at hand. What `ls` of several folders answers when one of them is missing
  was not seen.
- A start of an activity that exists and is not exported was not tried: the demo app has only the
  launcher activity.

## iOS simulator

| Call | Answer |
| --- | --- |
| `tapdance device clipboard get`, before anything was typed | Exit 0, no output |
| The same after a password was typed into the password field | Exit 0, no output |
| `tapdance ui key app_switcher`, then a screenshot two seconds later | "Opened app switcher", exit 0. The picture shows the app itself, full screen and signed in (the welcome line and the bulleted password field), not a switcher with cards |
| `tapdance device pull --app dev.tapdance.demo --path Library/Preferences/dev.tapdance.demo.plist`, after the sign-in | `error [INTERNAL] ENOENT: no such file or directory, copyfile ...` with the container's path on the host in the message, exit 1. The demo app writes no preferences |
| `tapdance device shell "ls"` | `error [NOT_SUPPORTED] device_shell is Android only`, exit 8 |

What follows from it, and what does not:

- The first read of the clipboard was empty on this simulator. Whether a simulator's pasteboard can
  hold what the Mac's clipboard holds was not seen either way.
- The app switcher's line could not be followed on the iOS simulator: the key answered that the
  switcher was opened and the picture showed the app. Why was not looked into here.
- The path form `Library/Preferences/<bundle id>.plist` was taken and resolved into the app's data
  container. A preferences file that exists was not seen pulled.
- **A fault found:** a file that is not in the container answered `INTERNAL` with the host's own
  path in the message. It is fixed after these calls: the answer is now a usage error,
  `pull file failed: <the path asked for> does not exist in <app id>'s container`. The fix has a
  unit test and was not run on a simulator.

## An agent's session with the brief on the Android emulator

After the changes above, an agent in a separate session followed the printed brief of `security`
from top to bottom with the command line client.

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/security-tester` after the fixes that followed its first review |
| Device | Android emulator: Pixel 8, API 34 |
| App | `examples/android-demo` (`dev.tapdance.demo`): not debuggable, one exported activity, no link, no provider, no sign-out |
| Length | About 2 minutes from the lease to the release, 9 acting steps |

What the session did:

- **Entry points.** Listed from the manifest: the launcher activity only. The link, intent and
  provider lines were not tried, since the app has none of them.
- **Clipboard.** Read five times: before the sign-in, after the password was typed, after the
  sign-in, after the pull and after the replay. It was empty each time.
- **Sign-in.** With the project's test account. The scenario file holds the password as typed.
  The sign-out lines were not tried: the app has no sign-out.
- **App switcher.** A screenshot was taken. The app's card shows the account's email and the
  welcome text, and the password as bullets. The agent added one finding with that checkpoint; it
  is marked as claimed by the agent, with the evidence label `screenshot`.
- **Files.** `run-as dev.tapdance.demo ls` answered `run-as: package not debuggable:
  dev.tapdance.demo`, exit 1, and the pull answered `error [FORBIDDEN] pull file failed: the app
  is not debuggable`, exit 5.
- **Replay.** PASS, 16 criteria, 8.2 s. `log_secrets` was `info`: no fault-level or crash line
  from the app, so nothing was searched. `password_fields` was `info`: 2 password fields at the 3
  checkpoints, both marked. `build_declarations` was `info`: none of debuggable, cleartext traffic
  and backup declared. The password's text is in none of the run's report, proof or tree files.

### What the session showed about the brief, and what was changed after it

None of these changes has been followed by a session; each is unit-tested.

1. **The name of the clipboard tool was printed as `[REDACTED]`.** The line read "...a screen
   that holds a secret:" and then the call, and what the CLI and the MCP server print goes through
   the redaction of secrets, which took the word after "secret:" for one. The agent met exactly
   this. The line now names the call first, and a test reads the built CLI's output of every
   built-in tester type and persona and finds nothing replaced.
2. **Order.** The line that signs out was printed before the platform's lines that begin "Before
   you sign out", so a reader in order had already signed out. It now says that it comes last on
   the device, after every line below it that begins that way.
3. **An app without the thing a line needs.** The brief's rule for a line to skip named only a
   list, a detail screen and a step that loads. The mission's second line now says that a line
   that needs what the app does not have (a sign-out, a link, an exported activity, a provider)
   is not tried, and is named so in the report.
4. **Not debuggable.** The Android lines now say that the answer `package not debuggable` means
   the build is not debuggable, and that the listing and the pull are then not tried. A build
   signed with a debug key is not always a debuggable one.
5. **A pulled file stays.** A pulled file is written into the session's artifacts and stays there
   after the session. Both platforms' lines now say so, and tell the agent to delete it once
   read, or to tell the user where it is.
6. **No screenshot at an activity started by intent.** The line said "no screenshot with a note".
   Over MCP every screenshot becomes a checkpoint, with a note or without one, and the start by
   intent is recorded as a plain start of the app, so a picture there replays as the launcher's
   screen.
7. **A result that names nothing found.** The line about the run's three security checks now says
   that an `info` result that names nothing found is nothing to judge.
8. **The clipboard's content.** The line now says that the call returns the content to the agent,
   that it stays out of everything the agent writes, its messages to the user included, and that
   the kind and the length noted are the new content's.
