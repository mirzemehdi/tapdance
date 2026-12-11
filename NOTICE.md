# Notices

Tapdance is licensed under the [MIT License](LICENSE), Copyright (c) 2026 Tapdance contributors.
The npm versions 0.1.0 to 0.3.1 were published under the GNU Affero General Public License v3.0 only
(AGPL-3.0-only), and copies obtained under it keep those terms. Versions up to and including commit
b3ec7e3, and everything after 0.3.1, are under the MIT License.

Tapdance copies no source code from the projects below. It depends on some of them as npm packages,
runs others as separate executables, and follows the published formats or designs of a few. Two of
the npm packages are patched in place when you install from source (see
[Patches to dependencies](#patches-to-dependencies)). Each
dependency's own license file travels inside its package. This file lists them so you can check
the terms in one place.

## Runtime dependencies (npm)

These are installed with Tapdance. Versions are the exact pins in `packages/*/package.json` at
0.1.0.

| Package | Version | License | Copyright | Used for |
| --- | --- | --- | --- | --- |
| [simlock](https://github.com/callstackincubator/simlock) | 0.6.0 (patched, see below) | MIT | Szymon Chmal | Device leasing, queue, workers, gateway, simulator/emulator lifecycle, screen stream and input sockets. Bundled with the CLI and run as its own daemon. |
| [agent-device](https://github.com/callstack/agent-device) | 0.21.36 (patched, see below) | MIT | Callstack | UI snapshots, selectors, gestures, typing, app upload, screenshots, MP4 recordings, app logs. |
| [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) | 1.32.2 | MIT | Anthropic, PBC | The MCP server (stdio and Streamable HTTP). |
| [zod](https://github.com/colinhacks/zod) | 4.6.7 | MIT | Colin McDonnell | Config, MCP input and scenario validation. |
| [commander](https://github.com/tj/commander.js) | 15.0.0 | MIT | TJ Holowaychuk | CLI parsing. |
| [ws](https://github.com/websockets/ws) | 8.22.1 | MIT | Einar Otto Stangvik and contributors | WebSockets for the browser viewer's input proxy. |
| [yaml](https://github.com/eemeli/yaml) | 2.9.1 | ISC | Eemeli Aro | Reading scenario files (`tapdance run`). |

Transitive dependencies (for example Simlock's `hono`, `jose` and `@agent-device/proxy`) carry
their own licenses in their packages. Simlock 0.6.0 pins `@agent-device/proxy` 0.21.35 (MIT,
Callstack), one release behind the agent-device Tapdance pins; 0.21.36 of the proxy changes only how
it serializes diagnostics, so Tapdance does not override it. `pnpm licenses list` prints the full set for your install.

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
  inside the installed package.

Tapdance does not modify or redistribute these components separately; they reach you inside the
upstream packages, with those packages' notices.

## Patches to dependencies

`pnpm install` in this repository applies these patches (listed under `patchedDependencies` in
`pnpm-workspace.yaml`) to the installed packages. Each changes the package's compiled JavaScript in
place; the packages stay under their own MIT licenses and copyright, and the changed lines are marked
with a `tapdance patch` comment. They are Tapdance's own fixes, not upstream releases.

| Patch | Package (license, copyright) | What it changes and why |
| --- | --- | --- |
The npm package `tapdance-cli` bundles these two patched copies, with their own dependencies and
license files, so an npm install runs the same code as the workspace ([releasing](docs/releasing.md)).

| `patches/agent-device@0.21.36.patch` | agent-device 0.21.36 (MIT, Callstack) | The iOS runner rotates landscape taps against the app's window instead of its own legacy-size screen (#56). 0.21.36 still has the unpatched code; the patch moved by five lines. |
| `patches/agent-device@0.21.36.patch` | agent-device 0.21.36 (MIT, Callstack) | `dist/src/runtime2.js`, Android recordings longer than 170 s (agent-device splits them into chunks): a recorder that has exited after its stop signal, but whose pid is still there, no longer fails the rotation to the next chunk, and the final stop no longer fails on a chunk stopped at rotation whose pid now belongs to another process. Another recorder writing a chunk's file still fails the stop. Unit-tested with a fake transport, not yet run on a device. |
| `patches/simlock@0.6.0.patch` | Simlock 0.6.0 (MIT, Szymon Chmal) | `core/doctor.js`: every reconcile, including the daemon's startup pass, moves a `ready` Android record whose emulator is gone to `shutdown`, so a restarted host does not grant a dead emulator (#94; 0.6.0 still applies that fix only under `doctor --fix` and still grants a `ready` record without checking its emulator). `drivers/android/seeds.js`, `drivers/android/index.js` and a new `drivers/android/baseline-cpu.js`: when Simlock saves an Android boot snapshot (a device kind's seed, made once, or a saved baseline), logs one info line, "Saving the Android boot snapshot", with the guest CPU at that moment (one `/proc/stat` sample pair), without waiting for it (#103). In 0.6.0 every Android device is a copy booted from that snapshot, so the line tells whether copies start busy (#139). On 0.5.0 the line was logged at each device's clean baseline capture; an earlier settle wait and dexopt step before it (#79, #101) were removed after measurements on a Google Cloud N2 host showed no benefit. |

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
| [fastlane](https://github.com/fastlane/fastlane) | MIT | `brew install fastlane` or `gem install fastlane` |
| [Maestro](https://github.com/mobile-dev-inc/maestro) | Apache-2.0 | See the Maestro docs |
| [Xcode](https://developer.apple.com/xcode/) (`xcodebuild`, `simctl`) | Apple's Xcode and SDK license | Mac App Store or developer.apple.com |
| Android SDK, emulator and platform tools | Android Software Development Kit License Agreement | Android Studio or the command-line tools |
| [Google Cloud CLI](https://cloud.google.com/sdk) (`gcloud`), used by `tapdance machine --cloud gcp` | Apache-2.0; Google Cloud's terms for the account | See cloud.google.com/sdk/docs/install |
| [Scaleway CLI](https://github.com/scaleway/scaleway-cli) (`scw`), used by `tapdance machine --cloud scaleway` | Apache-2.0; Scaleway's terms for the account | See Scaleway's CLI quickstart |
| [Tailscale](https://tailscale.com) (`tailscale`) | BSD-3-Clause (client); Tailscale's terms for the service | tailscale.com/download |

Simlock drives Xcode's `simctl` and the Android SDK's `adb` and emulator on workers. Tapdance never
redistributes Xcode, the Android SDK or system images.

## Trademarks

Android is a trademark of Google LLC. iOS, Xcode and Mac are trademarks of Apple Inc. Other names are
trademarks of their owners. Tapdance is not affiliated with Google, Apple, Callstack or the other
projects named here.
