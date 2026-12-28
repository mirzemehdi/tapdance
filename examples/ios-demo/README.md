# iOS demo app

A one-screen SwiftUI sign-in form for exercising Tapdance end to end on an iOS simulator: labelled
fields with accessibility identifiers (`email`, `password`, `sign-in`, `result`) and a result text.

Build (macOS with Xcode; no Xcode project needed):

```bash
examples/ios-demo/build.sh   # prints the path to build/TapdanceDemo.app
```

Drive it:

```bash
tapdance device lease --platform ios --device "iPhone 16"
tapdance app install examples/ios-demo/build/TapdanceDemo.app
tapdance app launch dev.tapdance.demo
tapdance ui type "ada@example.com" --id email
tapdance ui type "secret1" --id password
tapdance ui tap --text "Sign in"
tapdance ui wait --text "Welcome, ada@example.com"
tapdance screenshot
tapdance device release
```

Or replay the same flow from a scenario file, which writes a report and a proof page with evidence
(see [docs/scenarios.md](../../docs/scenarios.md)). It passed on a real iPhone 16
simulator on 2026-12-14 ([evidence](../../docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)).

```bash
tapdance run examples/ios-demo/signin.scenario.yaml
```

## Unit test

The sign-in rule (`SignIn.swift`: an email with an "@", a password of four characters or more) has a
unit test that runs on the Mac with `swiftc` alone, no simulator and no Xcode project:

```bash
examples/ios-demo/test.sh   # prints "6 passed"
```

## Builds broken on purpose

`breaks/` holds patch files. Each breaks the app in a way the unit test does not see and the
scenario's steps do not see. The three of this table have run on a simulator; with these the
welcome text is still set and still in the UI tree.

| Patch | What it does | What caught it |
| --- | --- | --- |
| `breaks/invisible-welcome.patch` | The result text is drawn in the background colour, so nobody can read the welcome. | The comparison of the checkpoint's screenshot with a baseline run. |
| `breaks/crash-after-sign-in.patch` | The app crashes five seconds after a successful sign-in. | The `crashes` and `fault_logs` checks every run makes. |
| `breaks/fixed-text-size.patch` | The result text gets a fixed font size, so the welcome does not follow the device's text size. | Meant for the "may be clipped" note of `tapdance matrix` ([a screen matrix](../../docs/scenarios.md#a-screen-matrix)), which noted the welcome text, and only it, as one whose height did not grow ([evidence](../../docs/testing/evidence/2026-12-26-screen-matrix-ios.md)). |

The first two ran on an iPhone 16 simulator on 2026-12-14
([evidence](../../docs/testing/evidence/2026-12-14-proof-broken-builds-ios.md)): the unit test printed
"6 passed" with each patch applied, and `tapdance run` ended with FAIL for both.

`breaks/` also holds thirteen patches planted for the [tester types](../../docs/tester-types.md). Each
puts into the app one thing that a type's list of what counts as a finding names. With each of them
the app builds and the unit test passes (no patch touches the sign-in rule), and, read step by step, the
scenario's own steps still pass. **The app with the set ran on an iPhone 16 simulator on
2026-12-28, where agents followed the briefs of six personas against it, and so eight of the eleven
built-in types as the parts of a persona (not `interrupted`, `offline` or `the-change`). Their
reports were not sorted against this table, no type's own brief was followed, and `enter-signs-in`
was not run: which type finds which is not known**
([evidence](../../docs/testing/evidence/2026-12-28-tester-types-and-personas-measured.md)). A row for `security` is
for a tester type of that name; `tapdance tester list` shows whether your build has it.

| Patch | What it does | Tester type whose list covers it | In the set, or alone |
| --- | --- | --- | --- |
| `breaks/fixed-text-size.patch` | In the table above. | `reads-everything` | set |
| `breaks/misspelt-title.patch` | The title reads "Tapdance Dmeo". | `reads-everything` | set |
| `breaks/error-at-start.patch` | The screen opens with "Invalid email or password", before anything was typed. | `first-run` | set |
| `breaks/double-sign-in.patch` | A second tap on Sign in within five seconds signs in a second time: the welcome is on the screen twice. | `in-a-hurry` | set |
| `breaks/forgets-email-on-return.patch` | After Home and a return to the app, the Email field is empty. | `interrupted` | set |
| `breaks/refusal-clears-email.patch` | A refused sign-in empties the Email field, also when the password was the reason. | `odd-input` | set |
| `breaks/colour-only-refusal.patch` | A refused sign-in shows a red bar and no text. | `accessibility-by-tree`, `odd-input` | set |
| `breaks/icon-name-button.patch` | Adds a button with a cross that empties both fields; its label is the icon's name, "xmark.circle". | `accessibility-by-tree` | set |
| `breaks/stale-welcome.patch` | After the first accepted sign-in, a sign-in with another email still greets the first email. | `back-and-forth` | set |
| `breaks/asks-again.patch` | Adds a question, "Send me news?", with Yes and No; three seconds after No it is back. | `says-no` | set |
| `breaks/sign-out-keeps-password.patch` | Adds a Sign out button; it leaves the password in the Password field. | `security` | set |
| `breaks/plain-password-field.patch` | The Password field is an ordinary text field: the password is shown as typed. | `security` | set |
| `breaks/password-in-preferences.patch` | An accepted sign-in writes the password into the app's preferences file. | `security` | set |
| `breaks/enter-signs-in.patch` | A change, "the Return key in the Password field signs in", that hands the two fields over the wrong way round. | `the-change` | alone: the type tests one change, and the patch is that change |
| `breaks/crash-after-sign-in.patch` | In the table above. | the types whose list names a crash | alone: the crash ends the session |
| `breaks/invisible-welcome.patch` | In the table above. | none: no list names a text that is in the UI tree and cannot be seen | alone: it hides the welcome that other patches change |

The table also places the three patches of the table above. `offline` is a type for Android alone
and has no patch here; `back-and-forth` has one, and iOS has no Back key to press.

Lines of the lists that have no patch, because the app has one screen, no list, no saved data, no
permission request and no link into it: an item shown twice or a deleted item that is back, first-run
screens shown again, a draft lost after the app was ended, a refused system permission, something sent
twice once the network is back, a screen opened from outside the app with nobody signed in, and a
neighbouring screen with old data.

`breaks/planted-set.txt` names the patches that apply together, one a line, in the order to apply
them: none of them ends the session or keeps a sign-in from succeeding. The app with all of them
ran on an iPhone 16 simulator in those sessions. To make that app in a copy of this folder outside
the repository:

```bash
cp -R examples/ios-demo /tmp/ios-demo-planted && cd /tmp/ios-demo-planted
while read -r patch; do git apply -p3 "breaks/$patch"; done < breaks/planted-set.txt
./test.sh      # still "6 passed"
./build.sh
```

The planted patches carry context lines only below each change, so that several can change one place
and still apply one after the other. `git apply` takes them; `patch` does not.

```bash
examples/ios-demo/build.sh
tapdance run examples/ios-demo/signin.scenario.yaml --out runs/ios-good   # the build you trust

git apply examples/ios-demo/breaks/invisible-welcome.patch
examples/ios-demo/test.sh                                                 # still "6 passed"
examples/ios-demo/build.sh
tapdance run examples/ios-demo/signin.scenario.yaml --out runs/ios-broken --baseline runs/ios-good
git apply -R examples/ios-demo/breaks/invisible-welcome.patch             # back to the good app
```

Open `runs/ios-broken/proof.html` for the verdict, the two screenshots and the difference.

Or ask your agent: *"Lease an iOS simulator, install examples/ios-demo/build/TapdanceDemo.app, sign in
as ada@example.com with password secret1, and confirm the welcome message with a screenshot."*

The integration test can use it too: `TAPDANCE_IT_APP=examples/ios-demo/build/TapdanceDemo.app
TAPDANCE_IT_APP_ID=dev.tapdance.demo`.
