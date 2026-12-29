# Notices

Tapdance is licensed under the [MIT License](LICENSE), Copyright (c) 2026 Tapdance contributors.
The npm versions 0.1.0 to 0.3.1 were published under the GNU Affero General Public License v3.0 only
(AGPL-3.0-only), and copies obtained under it keep those terms. Versions up to and including commit
b3ec7e3, and everything after 0.3.1, are under the MIT License.

Tapdance copies no source code from the projects below. It depends on some of them as npm packages,
runs others as separate executables, and follows the published formats or designs of a few. One of
the npm packages is patched in place when you install from source (see
[Patches to dependencies](#patches-to-dependencies)). Each
dependency's own license file travels inside its package. This file lists them so you can check
the terms in one place.

## Runtime dependencies (npm)

These are installed with Tapdance. Versions are the exact pins in `packages/*/package.json`.

| Package | Version | License | Copyright | Used for |
| --- | --- | --- | --- | --- |
| [simlock](https://github.com/callstackincubator/simlock) | 0.12.0 | MIT | Szymon Chmal | Device leasing, queue, workers, gateway, simulator/emulator lifecycle, screen stream and input sockets. Bundled with the CLI and run as its own daemon. |
| [agent-device](https://github.com/callstack/agent-device) | 0.22.15 (patched, see below) | MIT | Callstack | UI snapshots, selectors, gestures, typing, app upload, screenshots, MP4 recordings, app logs. |
| [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) | 1.32.2 | MIT | Anthropic, PBC | The MCP server (stdio and Streamable HTTP). |
| [zod](https://github.com/colinhacks/zod) | 4.6.7 | MIT | Colin McDonnell | Config, MCP input and scenario validation. |
| [commander](https://github.com/tj/commander.js) | 15.0.0 | MIT | TJ Holowaychuk | CLI parsing. |
| [ws](https://github.com/websockets/ws) | 8.23.4 | MIT | Einar Otto Stangvik and contributors | WebSockets for the browser viewer's input proxy. |
| [yaml](https://github.com/eemeli/yaml) | 2.9.1 | ISC | Eemeli Aro | Reading scenario files (`tapdance run`). |

Transitive dependencies (for example Simlock's `hono`, `jose` and `@agent-device/proxy`) carry
their own licenses in their packages. Simlock 0.12.0 pins `@agent-device/proxy` 0.22.4 (MIT,
Callstack), an earlier release than the agent-device Tapdance pins (0.22.15); Tapdance does not
override it. `pnpm licenses list` prints the full set for your install.

### Third-party components shipped inside those packages

Some packages above ship code from other projects, with their own notices:

- **Simlock** vendors a [scrcpy](https://github.com/Genymobile/scrcpy) server (Apache-2.0, with
  BSD-3-Clause parts) for Android screen capture and control, and a capture and encoder pipeline
  derived from [serve-sim](https://github.com/EvanBacon/serve-sim) (Apache-2.0, Evan Bacon) for iOS
  Simulator streaming, plus a small piece from idevice (MIT). The notices and verbatim license texts
  are in `simlock/dist/vendor/scrcpy/` and `simlock/dist/vendor/screen-capture/` (`NOTICE.md` and
  `LICENSES/`) inside the installed package.
- **agent-device** includes a Simulator accessibility bridge adapted from Meta's
  [idb](https://github.com/facebook/idb) (MIT); its notice is `apple/snapshot-bridge/LICENSE.idb`
  inside the installed package. Its compiled JavaScript also contains code of other npm packages and a
  TypeScript port of files from Google's [TalkBack](https://github.com/google/talkback) (MIT,
  Apache-2.0 and BSD-3-Clause); their notices and license texts are in
  `dist/src/THIRD_PARTY_NOTICES.txt` inside the installed package, which the npm package
  `tapdance-cli` carries in its bundled copy.

Tapdance does not modify or redistribute these components separately; they reach you inside the
upstream packages, with those packages' notices.

## Patches to dependencies

`pnpm install` in this repository applies this patch (listed under `patchedDependencies` in
`pnpm-workspace.yaml`) to the installed package. It changes the package's compiled JavaScript and
the Swift source of its iOS runner in place; the package stays under its own MIT license and
copyright. It is Tapdance's own fix, not an upstream release. Simlock is not patched.

| Patch | Package (license, copyright) | What it changes and why |
| --- | --- | --- |
| `patches/agent-device@0.22.15.patch` | agent-device 0.22.15 (MIT, Callstack) | `dist/src/c031l.js`, Android recordings longer than 170 s (agent-device splits them into chunks): a chunk stopped at rotation whose pid now belongs to another process no longer fails the rotation to the next chunk or the final stop. 0.22.15 itself counts a recorder that has exited but is not reaped yet as gone. Another recorder writing a chunk's file still fails the stop. Unit-tested with a fake transport; with the patched copy a 400 s recording in three parts was saved on an Android emulator (same evidence as below), and whether a pid was reused in it is not known. `dist/apple/runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Interaction.swift`, iOS taps on an element in landscape: 0.22.15 asks what a tap would reach at the app's point on the portrait screen and refuses the tap (`target_receiver_unconfirmed`); the point and the frame box now turn with the app, as in agent-device's pull request 5970, which is in no release yet. Not unit-tested (Swift); on one simulator model (iPhone 16, iOS 26.5) element taps in landscape were refused without it and passed with it ([evidence](docs/testing/evidence/2026-12-27-simlock-0.12-agent-device-0.22.md)). |

The npm package `tapdance-cli` bundles this patched copy, with its own dependencies and
license files, so an npm install runs the same agent-device code as the workspace
([releasing](docs/releasing.md)). Simlock is not bundled: npm installs it at its exact version, and
those of its own dependencies that it asks for by range (`hono`, `zod`) resolve when you install.

## Formats and designs Tapdance follows

Tapdance wrote its own code for these, from published formats or descriptions. Source files that
rely on them say so in a comment.

| Source | License | What Tapdance takes |
| --- | --- | --- |
| [Simlock](https://github.com/callstackincubator/simlock) stream framing | MIT | The browser viewer decodes Simlock's lease stream format: a 5-byte frame header, an avcC description, and AVCC NAL payloads. |
| [serve-sim](https://github.com/EvanBacon/serve-sim) input protocol | Apache-2.0 | The viewer sends touch, button and key messages in the format Simlock's input socket accepts, which is serve-sim's. |
| [Loupe](https://github.com/bmcreations/loupe) (bmcreations) | Apache-2.0 | The human/agent hand-off model: a human touch takes over, agent input is refused with `HUMAN_HELD` and a retry time, and the human hands back. |
| [simslim](https://github.com/MobAI-App/simslim) (Interlap) | MIT | The idea of slimming iOS simulators by disabling background services. Simlock already offers this as its slim mode; Tapdance recommends it and does not reimplement it. |
| [AXe](https://github.com/cameroncooke/AXe) (Cameron Cooke) | MIT | Tapdance's optional iOS backend calls the `axe` executable and maps its output. AXe itself is not bundled. |
| [phone-harness](https://github.com/phone-harness/phone-harness) (Shawn Pana) | MIT | Two ideas, no code: a "not found" error that lists what is on screen, and reading the screen another way (there: from pixels; here: a uiautomator dump) after backing off when the accessibility tree cannot be read. |

[DeviceDeck](https://github.com/devicelab-dev/DeviceDeck) (Apache-2.0) was reviewed when choosing a
streaming approach. Nothing from it is used.

## External tools Tapdance runs but does not bundle

You install these yourself. Tapdance finds them on `PATH` (or at a path you configure in
`tools.paths`) and runs them with an argument array, never through a shell. Their licenses and terms
apply to your use of them.

| Tool | License or terms | Install |
| --- | --- | --- |
| [asc](https://github.com/rorkai/App-Store-Connect-CLI), the App Store Connect CLI | MIT (Rudrank Riyam) | `brew install asc`, or see the project site |
| [AXe](https://github.com/cameroncooke/AXe) | MIT (Cameron Cooke); bundles Meta idb (MIT) | `brew install cameroncooke/axe/axe` |
| [Android CLI](https://developer.android.com/cli) (`android`) | Google's Android CLI terms | See developer.android.com |
| [bundletool](https://github.com/google/bundletool) | Apache-2.0 (Google) | `brew install bundletool`, or the jar from the project's releases |
| [fastlane](https://github.com/fastlane/fastlane) | MIT | `brew install fastlane` or `gem install fastlane` |
| [Maestro](https://github.com/mobile-dev-inc/maestro) | Apache-2.0 | See the Maestro docs |
| [Xcode](https://developer.apple.com/xcode/) (`xcodebuild`, `simctl`) | Apple's Xcode and SDK license | Mac App Store or developer.apple.com |
| Android SDK, emulator and platform tools | Android Software Development Kit License Agreement | Android Studio or the command-line tools |
| [Google Cloud CLI](https://cloud.google.com/sdk) (`gcloud`), used by `tapdance machine --cloud gcp` | Apache-2.0; Google Cloud's terms for the account | See cloud.google.com/sdk/docs/install |
| [Scaleway CLI](https://github.com/scaleway/scaleway-cli) (`scw`), used by `tapdance machine --cloud scaleway` | Apache-2.0; Scaleway's terms for the account | See Scaleway's CLI quickstart |
| [GitHub CLI](https://cli.github.com/) (`gh`), used on a host for builds with `--git-auth gh` and installs from CI | MIT; GitHub's terms for the account | See cli.github.com |
| [Tailscale](https://tailscale.com) (`tailscale`) | BSD-3-Clause (client); Tailscale's terms for the service | tailscale.com/download |

Simlock drives Xcode's `simctl` and the Android SDK's `adb` and emulator on workers. Tapdance never
redistributes Xcode, the Android SDK or system images.

## Trademarks

Android is a trademark of Google LLC. iOS, Xcode and Mac are trademarks of Apple Inc. Other names are
trademarks of their owners. Tapdance is not affiliated with Google, Apple, Callstack or the other
projects named here.
