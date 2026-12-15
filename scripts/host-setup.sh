#!/usr/bin/env bash
# host-setup.sh — make this Mac or Linux machine a Tapdance device host in one command:
#
#   curl -fsSL https://raw.githubusercontent.com/mirzemehdi/tapdance/main/scripts/host-setup.sh | bash -s -- --label my-vps
#
# 1. Checks the prerequisites: Node.js 22.13+, git, a JDK 17+, the Android SDK (command-line tools,
#    platform-tools, emulator, the google_apis system image; --play-store for the Google Play image),
#    Tailscale, and on Linux KVM access and the emulator's system libraries. On macOS with Xcode: its
#    licence, its first-launch setup and (with --ios-only) an iOS simulator runtime. Xcode itself is
#    not installed by the script (the App Store, or `xcodes` with your Apple ID; docs/ios/).
# 2. Lists what is missing and asks once (or --yes). Then installs from the official sources, each
#    download checked against the checksum its publisher lists (one exception: Tailscale on Linux,
#    below):
#      Node.js   nodejs.org tarball (SHASUMS256)            -> ~/.local/share/tapdance/node
#      JDK 17    Eclipse Temurin from api.adoptium.net       -> ~/Library/Java/JavaVirtualMachines (macOS)
#                                                               or ~/.local/share/tapdance/jdk (Linux)
#      Android   Google's command-line tools (repository XML SHA-1), then sdkmanager installs
#                platform-tools, emulator and the system image -> ~/Library/Android/sdk or ~/Android/Sdk.
#                Accepting the Android SDK licenses is part of this step. The newest command-line tools
#                are Google's Android CLI, which collects usage metrics by default: the script turns that
#                off with Google's documented setting, a `--no-metrics` line in ~/.androidrc.
#      gh        only with --with-gh: the GitHub CLI (system package, sudo; Homebrew, else MacPorts with
#                sudo, on macOS), which
#                installs from CI (`tapdance host artifacts`) and builds with `--git-auth gh` need.
#      Tailscale macOS: the open-source tailscaled as a system daemon (MacPorts `port install tailscale`
#                and `port load tailscale`, or Homebrew's `tailscale` formula and `tailscaled
#                install-system-daemon`; sudo), which runs at boot with nobody logged in, unlike the
#                Tailscale app. Linux: tailscale.com's install.sh, piped to sh as Tailscale documents:
#                no checksum to check it against (it adds Tailscale's signed package repository and
#                installs from it). Then `sudo tailscale up --operator=$USER`, which prints a login link,
#                or `sudo tailscale set --operator=$USER` when already logged in (each asked first), so
#                the guard can be served without root.
#      Xcode     macOS: `sudo xcodebuild -license accept` and `sudo xcodebuild -runFirstLaunch` when they
#                are not done; with --ios-only, `xcodebuild -downloadPlatform iOS` when no iOS runtime is
#                installed (about 8 GB).
#    Only system packages (Linux: git, unzip and the emulator's libraries, named in the list, in one
#    package-manager call; Tailscale), the kvm group and, on a Linux cloud VM, a sudoers rule that
#    allows only `systemctl poweroff` (so the guard can stop the VM when it sits idle) use sudo, and
#    only after you said yes. Asked for separately, when they are needed: the Tailscale login and
#    operator (above) and, on Linux with KVM, keeping your systemd user manager (the worker and guard)
#    running without a login: `sudo loginctl enable-linger $USER`, or where logind cannot (Google Cloud
#    OS Login accounts) a small system unit, /etc/systemd/system/tapdance-user-manager.service, that
#    starts it at boot. --yes answers yes to these too; with no terminal and no --yes they are skipped
#    with a note. Everything else goes into your home folder.
# 3. Installs Tapdance from source if the `tapdance` command is missing (git clone, pnpm from corepack,
#    or on Node.js 25 and later, which no longer ship corepack, the pnpm version package.json pins from
#    npm; build, a link in ~/.local/bin). On Linux it then offers the Tailscale login (`sudo tailscale
#    up` waits until someone approves the machine in a browser, so it comes after the install), and runs
#    `tapdance host up` with your other arguments.
#
# The tools go into ~/.tapdance/env.sh (PATH, ANDROID_HOME, ANDROID_SDK_ROOT, JAVA_HOME). On Linux it is
# sourced at the top of ~/.bashrc, before Ubuntu's "not interactive: return" line, and for zsh (macOS's
# default shell) from ~/.zshenv, so commands run over ssh (`ssh host 'tapdance host status'`,
# `gcloud compute ssh --command ...`) find java, sdkmanager, adb and tapdance too.
#
# Its own options (everything else goes to `tapdance host up`, e.g. --tailscale-ssh to also turn on
# Tailscale SSH so tailnet machines can ssh in without copying a key):
#   --yes                install without asking (also passed on to host up)
#   --check              only report what is missing; change nothing. Exits 1 when something (or
#                        Xcode with --ios-only) is missing, 0 when everything is there
#   --skip-prerequisites do not check or install prerequisites
#   --prerequisites-only install the prerequisites, then stop (no Tapdance install, no host up)
#   --no-system-image    do not install the Android system image (about 1.5 GB)
#   --play-store         install the Google Play image (google_apis_playstore) instead of google_apis:
#                        only for Play Billing or Play sign-in tests. Play images update Play services
#                        in the background after boot, which keeps the guest busy longer (lease one
#                        with `tapdance device lease --image-tag google_apis_playstore`)
#   --with-gh            also install the GitHub CLI (gh) for installs from CI and builds with --git-auth gh
#   --sdk-packages LIST  also install these SDK packages, comma-separated, e.g. "cmake;3.31.6" (host
#                        builds need the app's own packages; quote the list, `;` is special in a shell)
#   --ios-only           macOS: host iOS simulators only. Skips the Android SDK, emulator and system
#                        image; installs an iOS runtime when none is there. The JDK is still installed:
#                        Kotlin Multiplatform apps run Gradle inside their Xcode build
#   --android-build-sdk  with --ios-only: also the Android command-line tools and platform-tools (and the
#                        SDK licences), no emulator or image. Kotlin Multiplatform apps with Android
#                        modules need an SDK to build even their iOS app on the host (tapdance app build)
#   --tailscale-auth-key-stdin
#                        join the tailnet with a Tailscale auth key read from standard input (one line;
#                        prompted with echo off when stdin is a terminal) instead of printing a login
#                        link. The key is kept in memory, handed to `tailscale up` as a mode-600 file
#                        that is deleted right after, and never printed. `tapdance machine create` uses
#                        it with --tailscale-key
#   --tapdance-version X.Y.Z
#                        install Tapdance from npm (tapdance-cli@X.Y.Z) instead of building it from source,
#                        when the `tapdance` command is missing. `tapdance machine create` passes its own
#                        version
#   --tailscale-hostname NAME
#                        the machine's name in the tailnet (`tailscale up --hostname`), e.g. tapdance-android
#   --public-https HOSTNAME
#                        Linux: serve the guard at https://HOSTNAME with Caddy instead of Tailscale, which
#                        is skipped entirely. Installs Caddy from its signed apt repository
#                        (caddyserver.com/docs/install; like Tailscale, no checksum to check), writes
#                        /etc/caddy/Caddyfile (proxy to the guard on 127.0.0.1:4720, admin API off; an
#                        existing Caddyfile it did not write is refused), runs `host up --no-tailscale`,
#                        and on a Google Compute Engine VM installs tapdance-guard-hashes.service, a system
#                        unit that runs as the guard's user, reads the instance metadata key
#                        tapdance-guard-hashes (a JSON array of at
#                        most 5 {"hash", "label", "days"}) and runs `tapdance worker guard trust` for each
#                        valid entry. Hashes that leave the list are not revoked. Run as root (a VM's
#                        startup script, with --yes), it creates or uses the standard account `tapdance`,
#                        does the root steps itself and runs the rest of the setup as that account.
#                        It also turns on share links (allow.shareLinks in the guard's policy.json), which
#                        `tapdance view --share` needs. A policy.json that already sets that switch, on
#                        or off, is left as it is.
#                        Ran as the setup of a Tapdance Cloud machine at tag v0.4.0
#                        (docs/testing/evidence/2026-12-10-tapdance-cloud-real-run.md).
#
# Settings: TAPDANCE_REPO (git URL; an SSH URL works for a private repository), TAPDANCE_REF (main),
# TAPDANCE_SOURCE_DIR (~/tapdance), ANDROID_API (34), ANDROID_TAG (google_apis; --play-store sets
# google_apis_playstore).
# The script never prints or stores tokens: `tapdance host up` writes the pairing token to a mode-600
# file and prints only its path. Windows: use scripts/host-setup.ps1, which explains the options.

# The whole script is one { … } block: under `curl | bash`, bash reads all of it before running any of
# it, so a download cut off part-way runs nothing. Keep the closing brace the last line.
{
set -euo pipefail

REPO="${TAPDANCE_REPO:-https://github.com/mirzemehdi/tapdance}"
REF="${TAPDANCE_REF:-main}"
SRC="${TAPDANCE_SOURCE_DIR:-$HOME/tapdance}"
BIN_DIR="$HOME/.local/bin"
SHARE="$HOME/.local/share/tapdance"
ENV_FILE="$HOME/.tapdance/env.sh"
API="${ANDROID_API:-34}"
TAG="${ANDROID_TAG:-google_apis}"

die() { printf 'host-setup: %s\n' "$*" >&2; exit 1; }
say() { printf 'host-setup: %s\n' "$*" >&2; }

YES=0; CHECK=0; SKIP_PREREQ=0; ONLY_PREREQ=0; NO_IMAGE=0; WITH_GH=0; IOS_ONLY=0; BUILD_SDK=0; EXTRA_SDK=(); PASS=()
TS_KEY_STDIN=0; TS_KEY=""; TS_HOSTNAME=""; TD_VERSION=""; PUBLIC_HTTPS=""; ORIG_ARGS=("$@")
add_sdk_packages() {
  local p; local IFS=', '
  for p in $1; do
    [[ -z "$p" ]] && continue
    # sdkmanager package paths: letters, digits and . _ - separated by ; (no shell or path tricks).
    [[ "$p" =~ ^[A-Za-z0-9._-]+(\;[A-Za-z0-9._-]+)*$ && "$p" != *..* ]] || die "--sdk-packages: \"$p\" is not an SDK package path like cmake;3.31.6"
    EXTRA_SDK+=("$p")
  done
}
while (( $# )); do
  case "$1" in
    --yes|-y) YES=1; PASS+=("--yes") ;;
    --check) CHECK=1 ;;
    --skip-prerequisites) SKIP_PREREQ=1 ;;
    --prerequisites-only) ONLY_PREREQ=1 ;;
    --no-system-image) NO_IMAGE=1 ;;
    --play-store) TAG=google_apis_playstore ;;
    --with-gh) WITH_GH=1 ;;
    --ios-only) IOS_ONLY=1 ;;
    --android-build-sdk) BUILD_SDK=1 ;;
    --tailscale-auth-key-stdin) TS_KEY_STDIN=1 ;;
    --tailscale-hostname) [[ $# -ge 2 ]] || die "--tailscale-hostname needs a name"; TS_HOSTNAME="$2"; shift ;;
    --tapdance-version) [[ $# -ge 2 ]] || die "--tapdance-version needs a version, e.g. 0.2.1"; TD_VERSION="$2"; shift ;;
    --public-https) [[ $# -ge 2 ]] || die "--public-https needs a host name, e.g. abc.example.com"; PUBLIC_HTTPS="$2"; shift ;;
    --sdk-packages=*) add_sdk_packages "${1#--sdk-packages=}" ;;
    --sdk-packages) [[ $# -ge 2 ]] || die "--sdk-packages needs a list, e.g. --sdk-packages \"cmake;3.31.6\""; add_sdk_packages "$2"; shift ;;
    *) PASS+=("$1") ;;
  esac
  shift
done

OS="$(uname -s)"
case "$OS" in
  Darwin|Linux) ;;
  *) die "this script runs on macOS or Linux. On Windows run scripts/host-setup.ps1 for your options." ;;
esac
if [[ -n "$PUBLIC_HTTPS" ]]; then
  [[ "$OS" == Linux ]] || die "--public-https is for Linux hosts"
  [[ ${#PUBLIC_HTTPS} -le 253 && "$PUBLIC_HTTPS" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die "--public-https: \"$PUBLIC_HTTPS\" is not a lower-case host name like abc.example.com"
  (( ! TS_KEY_STDIN )) && [[ -z "$TS_HOSTNAME" && " ${PASS[*]-} " != *" --tailscale-ssh "* ]] || die "--public-https serves the guard with Caddy instead of Tailscale: leave out the --tailscale options"
  PASS+=("--no-tailscale")
fi
# Root only with --public-https, which hands everything but the root steps to a standard account.
[[ ${EUID:-$(id -u)} -ne 0 || -n "$PUBLIC_HTTPS" ]] || die "run it as the user that will own the worker, not as root."
[[ -z "$TD_VERSION" || "$TD_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]] || die "--tapdance-version: \"$TD_VERSION\" is not a version like 0.2.1"
[[ -z "$TS_HOSTNAME" || "$TS_HOSTNAME" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ ]] || die "--tailscale-hostname: \"$TS_HOSTNAME\" is not a host name (letters, digits and -)"
# The auth key is read first, before anything else uses standard input, and kept only in memory.
if (( TS_KEY_STDIN )); then
  if [[ -t 0 ]]; then
    printf 'Tailscale auth key (input hidden): ' >&2; IFS= read -rs TS_KEY || true; printf '\n' >&2
  else
    IFS= read -r TS_KEY || true
  fi
  TS_KEY="${TS_KEY//[$'\r\n\t ']/}"
  [[ "$TS_KEY" =~ ^tskey-[A-Za-z0-9_-]+$ ]] || die "--tailscale-auth-key-stdin: standard input did not hold a Tailscale auth key (tskey-...)"
  # Standard input is used up; prompts read /dev/tty, and without one --yes must answer them.
  exec </dev/null
fi
(( ! IOS_ONLY )) || [[ "$OS" == Darwin ]] || die "--ios-only is for macOS: iOS simulators need a Mac with Xcode."
(( ! IOS_ONLY || BUILD_SDK || ${#EXTRA_SDK[@]} == 0 )) || die "--sdk-packages with --ios-only needs --android-build-sdk (the Android SDK the packages go into)"
case "$(uname -m)" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) die "unsupported CPU $(uname -m)" ;;
esac
if [[ "$OS" == Darwin ]]; then SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"; else SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"; fi
ABI="$([[ $ARCH == arm64 ]] && echo arm64-v8a || echo x86_64)"
IMAGE="system-images;android-$API;$TAG;$ABI"

mkdir -p "$BIN_DIR"
export PATH="$BIN_DIR:$SHARE/node/bin:$PATH"
# macOS: MacPorts and Homebrew, where gh and tailscale come from; a command run over ssh has neither on PATH.
if [[ "$OS" == Darwin ]]; then for d in /opt/local/bin /opt/homebrew/bin; do if [[ -d "$d" && ":$PATH:" != *":$d:"* ]]; then PATH="$PATH:$d"; fi; done; fi
[[ -f "$ENV_FILE" ]] && . "$ENV_FILE"

# ---------------------------------------------------------------- checks

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local v; v="$(node -p 'process.versions.node')"; local major="${v%%.*}" rest="${v#*.}"; local minor="${rest%%.*}"
  (( major > 22 || (major == 22 && minor >= 13) ))
}
java_home() {
  if [[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/java" ]]; then echo "$JAVA_HOME"; return; fi
  if [[ "$OS" == Darwin ]]; then /usr/libexec/java_home -v 17+ 2>/dev/null && return; fi
  [[ -x "$SHARE/jdk/bin/java" ]] && { echo "$SHARE/jdk"; return; }
  return 1
}
jdk_ok() {
  local home; home="$(java_home)" || return 1
  local v; v="$("$home/bin/java" -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+).*/\1/')"
  [[ "$v" =~ ^[0-9]+$ ]] && (( v >= 17 ))
}
cmdline_ok() { [[ -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]]; }
# An SDK package path ("cmake;3.31.6") is installed in the folder of the same path ("cmake/3.31.6").
pkg_ok() { [[ -d "$SDK/${1//;//}" ]]; }
image_ok() { [[ -d "$SDK/system-images/android-$API/$TAG/$ABI" ]]; }
# The emulator's QEMU loads system libraries that minimal cloud images (Ubuntu on Google Cloud) lack.
# A fixed list per package manager (the same as `tapdance doctor`'s hint), checked by package, so on a
# fresh machine the list is known before the emulator is installed and goes into the one question.
EMULATOR_LIBS_APT=(libpulse0 libxkbfile1 libxi6 libsm6 libice6 libnss3)
EMULATOR_LIBS_DNF=(pulseaudio-libs libxkbfile libXi libSM libICE nss)
EMULATOR_LIBS_PACMAN=(libpulse libxkbfile libxi libsm libice nss)
# The emulator libraries this machine's package manager lacks, one per line (Linux only).
missing_emulator_libs() {
  [[ "$OS" == Linux ]] || return 0
  local p st
  if command -v apt-get >/dev/null 2>&1 && command -v dpkg-query >/dev/null 2>&1; then
    for p in "${EMULATOR_LIBS_APT[@]}"; do
      st="$(dpkg-query -W -f='${Status}' "$p" 2>/dev/null || true)"
      [[ "$st" == *"install ok installed"* ]] || echo "$p"
    done
  elif command -v dnf >/dev/null 2>&1 && command -v rpm >/dev/null 2>&1; then
    for p in "${EMULATOR_LIBS_DNF[@]}"; do rpm -q "$p" >/dev/null 2>&1 || echo "$p"; done
  elif command -v pacman >/dev/null 2>&1; then
    for p in "${EMULATOR_LIBS_PACMAN[@]}"; do pacman -Q "$p" >/dev/null 2>&1 || echo "$p"; done
  fi
}
# The packages to install for the emulator: the missing ones, or the whole list when the emulator
# fails to load a library although they are all there (a library under another package name).
emulator_lib_packages() {
  local m; m="$(missing_emulator_libs)"
  if [[ -n "$m" ]]; then echo $m; return; fi
  if command -v apt-get >/dev/null 2>&1; then echo "${EMULATOR_LIBS_APT[*]}"
  elif command -v dnf >/dev/null 2>&1; then echo "${EMULATOR_LIBS_DNF[*]}"
  elif command -v pacman >/dev/null 2>&1; then echo "${EMULATOR_LIBS_PACMAN[*]}"; fi
}
emulator_libs_ok() {
  [[ "$OS" == Linux ]] || return 0
  if [[ -x "$SDK/emulator/emulator" ]]; then
    # The emulator itself is the authority once it is there.
    # Captured first: with pipefail, `grep -q` closing the pipe early would make the check pass.
    local out; out="$("$SDK/emulator/emulator" -version 2>&1 || true)"
    [[ "$out" != *"error while loading shared libraries"* ]]
    return
  fi
  # Not installed yet: check the packages, so they are listed (and asked for) up front.
  [[ -z "$(missing_emulator_libs)" ]]
}
tailscale_bin() {
  command -v tailscale 2>/dev/null && return
  local b
  for b in /opt/local/bin/tailscale /opt/homebrew/bin/tailscale /usr/local/bin/tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale; do
    [[ -x "$b" ]] && { echo "$b"; return; }
  done
  return 1
}
# Follows a chain of symbolic links (macOS has no `readlink -f` before macOS 12.3, and no realpath
# before 13): the Tailscale app's "Install CLI" puts a link to the app at /usr/local/bin/tailscale.
resolve_link() {
  local p="$1" l n=0
  while [[ -L "$p" ]] && (( n++ < 40 )); do
    l="$(readlink "$p")" || break
    case "$l" in /*) p="$l" ;; *) p="$(dirname "$p")/$l" ;; esac
  done
  echo "$p"
}
# The Tailscale app (GUI, logs in in its window) rather than the open-source tailscaled daemon.
tailscale_is_app() {
  local b r; b="$(tailscale_bin)" || return 1; r="$(resolve_link "$b")"
  # A relative link leaves a path like /usr/local/bin/../../../Applications/Tailscale.app/...
  [[ "$r" == /Applications/* || "$r" == */Tailscale.app/* ]]
}

# macOS: Xcode is there (xcode-select points into an Xcode.app, not only the Command Line Tools).
xcode_present() { [[ "$OS" == Darwin ]] && [[ "$(xcode-select -p 2>/dev/null)" == *.app/Contents/Developer ]]; }
xcode_license_ok() { xcodebuild -license check >/dev/null 2>&1; }
xcode_first_launch_ok() { xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; }
# Captured first: with pipefail, `grep -q` closing the pipe early could fail the check (SIGPIPE).
ios_runtime_ok() { local out; out="$(xcrun simctl list runtimes 2>/dev/null || true)"; grep -q '^iOS ' <<<"$out"; }

# Linux without /dev/kvm: no emulator can run, so the emulator and its ~1.5 GB image are skipped.
kvm_missing() { [[ "$OS" == Linux && ! -e /dev/kvm ]]; }

# A Linux cloud VM, from the DMI strings (Google Cloud names itself "Google"; the rest are common clouds).
cloud_vm() {
  [[ "$OS" == Linux ]] || return 1
  local dmi; dmi="$(cat /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null || true)"
  [[ "$dmi" =~ Google|Amazon|EC2|Microsoft|DigitalOcean|Hetzner|OpenStack|Scaleway|Vultr|Linode|Akamai|Oracle|Alibaba ]]
}
# The guard's cost guard powers an idle cloud VM off with `sudo -n /usr/bin/systemctl poweroff`.
poweroff_rule_ok() { sudo -n -l /usr/bin/systemctl poweroff >/dev/null 2>&1; }

# NOTES come from check_all, which starts them afresh; INSTALL_NOTES from the installs, which the second
# check_all must not wipe.
MISSING=(); SUDO_STEPS=(); NOTES=(); INSTALL_NOTES=(); XCODE_MISSING=0
check_all() {
  MISSING=(); SUDO_STEPS=(); NOTES=(); XCODE_MISSING=0
  node_ok || MISSING+=("node")
  if ! command -v git >/dev/null 2>&1; then
    if [[ "$OS" == Darwin ]]; then NOTES+=("git: run \`xcode-select --install\` (Apple's Command Line Tools), then this script again"); else MISSING+=("git"); SUDO_STEPS+=("git"); fi
  fi
  if [[ "$OS" == Linux ]] && ! command -v unzip >/dev/null 2>&1; then MISSING+=("unzip"); SUDO_STEPS+=("unzip"); fi
  jdk_ok || MISSING+=("jdk")
  local p
  if (( IOS_ONLY && BUILD_SDK )); then
    cmdline_ok || MISSING+=("android-cmdline-tools")
    pkg_ok platform-tools || MISSING+=("platform-tools")
    for p in "${EXTRA_SDK[@]+"${EXTRA_SDK[@]}"}"; do pkg_ok "$p" || MISSING+=("sdk:$p"); done
  fi
  if (( ! IOS_ONLY )); then
    cmdline_ok || MISSING+=("android-cmdline-tools")
    pkg_ok platform-tools || MISSING+=("platform-tools")
    # Without KVM no emulator can run on Linux: skip the emulator and its ~1.5 GB image.
    if ! kvm_missing; then
      pkg_ok emulator || MISSING+=("emulator")
      emulator_libs_ok || { MISSING+=("emulator-libs"); SUDO_STEPS+=("emulator-libs"); }
      (( NO_IMAGE )) || image_ok || MISSING+=("system-image")
    fi
    for p in "${EXTRA_SDK[@]+"${EXTRA_SDK[@]}"}"; do pkg_ok "$p" || MISSING+=("sdk:$p"); done
  fi
  if xcode_present; then
    xcode_license_ok || { MISSING+=("xcode-license"); SUDO_STEPS+=("xcode-license"); }
    xcode_first_launch_ok || { MISSING+=("xcode-first-launch"); SUDO_STEPS+=("xcode-first-launch"); }
    if ! ios_runtime_ok; then
      if (( IOS_ONLY )); then MISSING+=("ios-runtime")
      else NOTES+=("no iOS simulator runtime is installed, so this Mac cannot host iOS yet: run this script with --ios-only, or \`xcodebuild -downloadPlatform iOS\` (about 8 GB)"); fi
    fi
  fi
  [[ -n "$PUBLIC_HTTPS" ]] || tailscale_bin >/dev/null || { MISSING+=("tailscale"); SUDO_STEPS+=("tailscale"); }
  if ! command -v gh >/dev/null 2>&1; then
    if (( WITH_GH )); then MISSING+=("gh"); { [[ "$OS" == Linux ]] || ! command -v brew >/dev/null 2>&1; } && SUDO_STEPS+=("gh")
    else NOTES+=("gh (GitHub CLI) is not installed: installs from CI (tapdance host artifacts) and builds with --git-auth gh need it. Run this script again with --with-gh, or install it yourself"); fi
  fi
  (( ${#EXTRA_SDK[@]} || IOS_ONLY )) || NOTES+=("builds on this host (tapdance host builds) also need the app's own SDK packages (for example cmake;3.31.6 for native code), or Gradle may stop on a missing one: add them with --sdk-packages \"cmake;3.31.6\"")
  if [[ "$OS" == Linux ]]; then
    if [[ ! -e /dev/kvm ]]; then
      NOTES+=("KVM: /dev/kvm is missing, so Android emulators cannot run here (a cloud VM without nested virtualization, or virtualization off in the BIOS); the emulator and system image are skipped. This machine can still be a control machine: tapdance connect <host endpoint> < pairing-<label>.token")
    elif [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
      MISSING+=("kvm-group"); SUDO_STEPS+=("kvm-group")
    fi
    if [[ -e /dev/kvm ]] && cloud_vm && command -v sudo >/dev/null 2>&1 && ! poweroff_rule_ok; then
      MISSING+=("poweroff-rule"); SUDO_STEPS+=("poweroff-rule")
    fi
  fi
  if [[ "$OS" == Darwin ]] && ! xcode_present; then
    if (( IOS_ONLY )); then XCODE_MISSING=1
    else NOTES+=("Xcode (optional, for iOS simulators): install it from the App Store, or with xcodes on a Mac you reach over ssh (docs/ios/scaleway-mac.md); Android works without it"); fi
  fi
}

describe() {
  case "$1" in
    node) echo "Node.js 22 LTS (nodejs.org tarball into $SHARE/node)" ;;
    git) echo "git (system package, sudo)" ;;
    unzip) echo "unzip (system package, sudo)" ;;
    jdk) [[ "$OS" == Darwin ]] && echo "JDK 17 (Eclipse Temurin into ~/Library/Java/JavaVirtualMachines)" || echo "JDK 17 (Eclipse Temurin into $SHARE/jdk)" ;;
    android-cmdline-tools) echo "Android command-line tools (Google, into $SDK/cmdline-tools/latest)" ;;
    platform-tools) echo "Android platform-tools (sdkmanager; accepts the Android SDK licenses)" ;;
    emulator) echo "Android emulator (sdkmanager)" ;;
    system-image) echo "Android system image $IMAGE (sdkmanager, about 1.5 GB)" ;;
    tailscale) [[ "$OS" == Darwin ]] && echo "Tailscale: the open-source tailscaled as a system daemon that runs with nobody logged in ($(mac_tailscale_source); sudo; you log in afterwards)" || echo "Tailscale (tailscale.com installer, sudo; you log in afterwards)" ;;
    xcode-license) echo "accept the Xcode licence (sudo xcodebuild -license accept)" ;;
    xcode-first-launch) echo "Xcode's first-launch setup (sudo xcodebuild -runFirstLaunch)" ;;
    ios-runtime) echo "an iOS simulator runtime (xcodebuild -downloadPlatform iOS, about 8 GB)" ;;
    kvm-group) echo "add $(id -un) to the kvm group (sudo; takes effect at once)" ;;
    emulator-libs) echo "system libraries the Android emulator needs: $(emulator_lib_packages) and what they depend on (system packages, sudo)" ;;
    gh) if [[ "$OS" != Darwin ]]; then echo "GitHub CLI gh (system package, sudo)"
        elif command -v brew >/dev/null 2>&1; then echo "GitHub CLI gh (Homebrew)"
        else echo "GitHub CLI gh (MacPorts, sudo)"; fi ;;
    sdk:*) echo "Android SDK package ${1#sdk:} (sdkmanager)" ;;
    poweroff-rule) echo "a sudoers rule that lets $(id -un) run only /usr/bin/systemctl poweroff, so the guard can stop this cloud VM when it sits idle (sudo; /etc/sudoers.d/tapdance-poweroff, checked with visudo)" ;;
  esac
}

# /dev/tty is "readable" by permissions even without a controlling terminal; opening it tells.
have_tty() { { : < /dev/tty; } 2>/dev/null; }

ask() {
  (( YES )) && return 0
  # Piped through curl, stdin is this script: ask on the terminal.
  have_tty || die "no terminal to ask on; run again with --yes to install, or --check to only report"
  printf '%s [y/N] ' "$1" > /dev/tty
  local answer; read -r answer < /dev/tty
  [[ "$answer" =~ ^[Yy] ]]
}
# Like ask, for a step that can be done by hand later: with no terminal (and no --yes) it answers no
# instead of stopping the script.
offer() {
  (( YES )) && return 0
  have_tty || return 1
  ask "$1"
}

# ---------------------------------------------------------------- installs

# Three tries: `curl --retry` does not retry a connection that was reset (curl 56), and one failed download ends the setup.
fetch() { local try; for try in 1 2 3; do curl -fsSL --retry 3 -o "$2" "$1" && return 0; sleep 5; done; return 1; }
sha_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
sha1_of() { if command -v sha1sum >/dev/null 2>&1; then sha1sum "$1" | cut -d' ' -f1; else shasum -a 1 "$1" | cut -d' ' -f1; fi; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

install_node() {
  local os; os="$([[ "$OS" == Darwin ]] && echo darwin || echo linux)"
  local base="https://nodejs.org/dist/latest-v22.x"
  fetch "$base/SHASUMS256.txt" "$TMP/SHASUMS256.txt"
  local line; line="$(grep -E " node-v22\.[0-9.]+-$os-$ARCH\.tar\.gz$" "$TMP/SHASUMS256.txt" | head -1)"
  [[ -n "$line" ]] || die "no Node.js 22 build for $os-$ARCH on nodejs.org"
  local sum="${line%% *}" file="${line##* }"
  say "downloading $file"
  fetch "$base/$file" "$TMP/$file"
  [[ "$(sha_of "$TMP/$file")" == "$sum" ]] || die "checksum mismatch for $file"
  rm -rf "$SHARE/node" && mkdir -p "$SHARE/node"
  tar -xzf "$TMP/$file" -C "$SHARE/node" --strip-components=1
  for b in node npm npx corepack; do ln -sf "$SHARE/node/bin/$b" "$BIN_DIR/$b"; done
  hash -r
}

install_jdk() {
  local os; os="$([[ "$OS" == Darwin ]] && echo mac || echo linux)"
  local arch; arch="$([[ $ARCH == arm64 ]] && echo aarch64 || echo x64)"
  fetch "https://api.adoptium.net/v3/assets/latest/17/hotspot?os=$os&architecture=$arch&image_type=jdk&vendor=eclipse" "$TMP/jdk.json"
  local link sum name
  link="$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1]));const p=a[0].binary.package;console.log(p.link)' "$TMP/jdk.json")"
  sum="$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(a[0].binary.package.checksum)' "$TMP/jdk.json")"
  name="$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(a[0].binary.package.name)' "$TMP/jdk.json")"
  [[ "$link" == https://github.com/adoptium/* ]] || die "unexpected JDK download location: $link"
  say "downloading $name"
  fetch "$link" "$TMP/$name"
  [[ "$(sha_of "$TMP/$name")" == "$sum" ]] || die "checksum mismatch for $name"
  mkdir -p "$TMP/jdk" && tar -xzf "$TMP/$name" -C "$TMP/jdk"
  local top; top="$(ls "$TMP/jdk" | head -1)"
  if [[ "$OS" == Darwin ]]; then
    # The user's own JavaVirtualMachines folder: /usr/libexec/java_home (and so the Android tools) finds it.
    mkdir -p "$HOME/Library/Java/JavaVirtualMachines"
    rm -rf "$HOME/Library/Java/JavaVirtualMachines/$top"
    mv "$TMP/jdk/$top" "$HOME/Library/Java/JavaVirtualMachines/"
    export JAVA_HOME="$HOME/Library/Java/JavaVirtualMachines/$top/Contents/Home"
  else
    rm -rf "$SHARE/jdk" && mkdir -p "$SHARE" && mv "$TMP/jdk/$top" "$SHARE/jdk"
    export JAVA_HOME="$SHARE/jdk"
  fi
}

install_cmdline_tools() {
  local host; host="$([[ "$OS" == Darwin ]] && echo macosx || echo linux)"
  fetch "https://dl.google.com/android/repository/repository2-3.xml" "$TMP/repo.xml"
  # The newest cmdline-tools archive for this host, with the SHA-1 Google lists next to it.
  local pick; pick="$(node -e '
    const xml = require("fs").readFileSync(process.argv[1], "utf8");
    const pkgs = [...xml.matchAll(/<remotePackage path="cmdline-tools;([0-9.]+)">([\s\S]*?)<\/remotePackage>/g)]
      .filter((m) => !/<channelRef ref="channel-[1-3]"/.test(m[2]))
      .sort((a, b) => b[1].localeCompare(a[1], undefined, { numeric: true }));
    for (const [, , body] of pkgs) {
      for (const a of body.matchAll(/<archive>([\s\S]*?)<\/archive>/g)) {
        const os = /<host-os>(\w+)<\/host-os>/.exec(a[1])?.[1];
        const url = /<url>([^<]+)<\/url>/.exec(a[1])?.[1];
        const sha = /<checksum[^>]*>([0-9a-f]{40})<\/checksum>/.exec(a[1])?.[1];
        const arch = /<host-arch>(\w+)<\/host-arch>/.exec(a[1])?.[1];
        // A package can list one archive per CPU (macOS: x64 and aarch64): take the one for this CPU.
        if (os === process.argv[2] && url && sha && (!arch || arch === process.argv[3])) { console.log(url + " " + sha); process.exit(0); }
      }
    }' "$TMP/repo.xml" "$host" "$([[ $ARCH == arm64 ]] && echo aarch64 || echo x64)")"
  [[ -n "$pick" ]] || die "could not find Android command-line tools for $host in Google's repository"
  local url="${pick%% *}" sum="${pick##* }"
  say "downloading Android command-line tools ($url)"
  fetch "https://dl.google.com/android/repository/$url" "$TMP/cmdline.zip"
  [[ "$(sha1_of "$TMP/cmdline.zip")" == "$sum" ]] || die "checksum mismatch for $url"
  rm -rf "$TMP/cmdline" && mkdir -p "$TMP/cmdline" && unzip -q "$TMP/cmdline.zip" -d "$TMP/cmdline"
  mkdir -p "$SDK/cmdline-tools" && rm -rf "$SDK/cmdline-tools/latest"
  mv "$TMP/cmdline/cmdline-tools" "$SDK/cmdline-tools/latest"
}

sdkmanager_install() {
  local home; home="$(java_home)" || die "a JDK 17+ is needed for sdkmanager"
  export JAVA_HOME="$home" ANDROID_HOME="$SDK"
  say "accepting the Android SDK licenses and installing: $*"
  yes 2>/dev/null | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" --licenses >/dev/null || true
  # Under `curl | bash` stdin is this script: sdkmanager must not read it.
  "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" "$@" < /dev/null
}

# The newest command-line tools are Google's Android CLI, which collects usage metrics unless told
# not to. Its documented switch is --no-metrics, and ~/.androidrc applies a flag to every invocation
# (https://developer.android.com/tools/agents/android-cli). The `sdkmanager` wrapper rejects
# --no-metrics on its own command line, so check that it still runs with the file; if not, take the
# line out again and say so.
android_metrics_off() {
  local rc="$HOME/.androidrc" sdkm="$SDK/cmdline-tools/latest/bin/sdkmanager"
  grep -qsxF -- "--no-metrics" "$rc" && return 0
  local home; home="$(java_home)" && export JAVA_HOME="$home"
  local before=0; "$sdkm" --version >/dev/null 2>&1 < /dev/null && before=1
  local existed=0; [[ -e "$rc" ]] && existed=1
  printf -- '--no-metrics\n' >> "$rc"
  if (( before )) && ! "$sdkm" --version >/dev/null 2>&1 < /dev/null; then
    grep -vxF -- "--no-metrics" "$rc" > "$TMP/androidrc" || true
    if (( existed )); then cat "$TMP/androidrc" > "$rc"; else rm -f "$rc"; fi
    INSTALL_NOTES+=("Android CLI metrics: sdkmanager did not run with --no-metrics in $rc, so the line was taken out again; turn metrics off as Google's Android CLI documentation says")
    return 0
  fi
  say "turned off the Android CLI's usage metrics (--no-metrics in $rc)"
}

# One package-manager call for every system package in the list (git, unzip, emulator-libs), so the
# libraries named in the question are installed in the same sudo step.
install_system_packages() {
  local pkgs=() s p
  for s in "$@"; do
    case "$s" in
      git|unzip) pkgs+=("$s") ;;
      emulator-libs) for p in $(emulator_lib_packages); do pkgs+=("$p"); done ;;
    esac
  done
  (( ${#pkgs[@]} )) || return 0
  if command -v apt-get >/dev/null 2>&1; then sudo apt-get update -qq && sudo apt-get install -y "${pkgs[@]}"
  elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y "${pkgs[@]}"
  elif command -v pacman >/dev/null 2>&1; then sudo pacman -S --noconfirm "${pkgs[@]}"
  else die "install ${pkgs[*]} with your package manager, then run this script again"; fi
}

# After sdkmanager: the emulator just installed still cannot load a library (one the package check
# could not see). Name the packages and ask again before using sudo; never install unannounced.
emulator_libs_after_install() {
  emulator_libs_ok && return 0
  local pkgs; pkgs="$(emulator_lib_packages)"
  [[ -n "$pkgs" ]] || die "the emulator cannot load a system library: install what \`$SDK/emulator/emulator -version\` reports missing, then run this script again"
  say "the Android emulator still cannot load a system library; it needs: $pkgs (system packages, sudo)"
  ask "Install them now?" || die "not installed. Install them yourself, then run this script again."
  install_system_packages emulator-libs
}

install_gh() {
  if [[ "$OS" == Darwin ]]; then
    if command -v brew >/dev/null 2>&1; then brew install gh
    elif [[ -x /opt/local/bin/port ]]; then sudo /opt/local/bin/port -N install gh
    else INSTALL_NOTES+=("gh: install it from https://cli.github.com (no Homebrew or MacPorts here)"); fi
    return 0
  fi
  if command -v apt-get >/dev/null 2>&1; then sudo apt-get update -qq && sudo apt-get install -y gh
  elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y gh
  elif command -v pacman >/dev/null 2>&1; then sudo pacman -S --noconfirm github-cli
  else INSTALL_NOTES+=("gh: install it with your package manager (https://cli.github.com)"); fi
}

# macOS: where the open-source tailscaled comes from. The Tailscale app is not used: it runs only while
# someone is logged in at the screen and asks for VPN approval there, so a Mac reached over ssh would
# lose its tailnet address after a reboot.
mac_tailscale_source() {
  if [[ -x /opt/local/bin/port ]]; then echo "MacPorts: port install tailscale, port load tailscale"
  elif command -v brew >/dev/null 2>&1; then echo "Homebrew formula tailscale, tailscaled install-system-daemon"
  else echo "needs MacPorts or Homebrew"; fi
}
install_tailscale() {
  if [[ "$OS" == Darwin ]]; then
    if [[ -x /opt/local/bin/port ]]; then
      sudo /opt/local/bin/port -N install tailscale
      sudo /opt/local/bin/port load tailscale
    elif command -v brew >/dev/null 2>&1; then
      brew install tailscale
      sudo "$(brew --prefix)/bin/tailscaled" install-system-daemon
    else
      INSTALL_NOTES+=("Tailscale: install MacPorts or Homebrew, then run this script again (it installs the open-source tailscaled as a system daemon); the Tailscale app from tailscale.com works too, but only while someone is logged in at the screen")
      return 0
    fi
  else
    curl -fsSL https://tailscale.com/install.sh | sh
  fi
}

# Linux cloud VM: let this user power the machine off (and nothing else as root), so the guard's cost
# guard (`tapdance host up --idle-stop`) can stop an idle VM. Written under a name sudo ignores (it has
# a dot), checked with visudo, then moved into place: a bad file never reaches sudo's include dir.
install_poweroff_rule() {
  local rule; rule="${1:-$(id -un)} ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff"
  local staged=/etc/sudoers.d/tapdance-poweroff.new
  printf '%s\n' "$rule" > "$TMP/tapdance-poweroff"
  if sudo install -m 440 -o root -g root "$TMP/tapdance-poweroff" "$staged" && sudo visudo -cf "$staged" >/dev/null; then
    sudo mv "$staged" /etc/sudoers.d/tapdance-poweroff
  else
    sudo rm -f "$staged"
    INSTALL_NOTES+=("poweroff rule: not installed (visudo refused it); the guard cannot stop this VM when idle until you add: $rule")
  fi
}

# Join the tailnet (tailscale up prints a login link to open in any browser) and make this user the
# operator, since tailscaled lets only root and the operator run `tailscale serve`. Linux, and macOS with
# the tailscaled daemon; the Tailscale app logs in in its own window.
tailscale_login() {
  [[ "$OS" == Linux || "$OS" == Darwin ]] || return 0
  [[ -z "$PUBLIC_HTTPS" ]] || return 0
  local ts; ts="$(tailscale_bin)" || return 0
  if tailscale_is_app; then
    "$ts" status >/dev/null 2>&1 || say "note: Tailscale: open the Tailscale app and log in, then run this script again to expose the guard"
    return 0
  fi
  local me; me="$(id -un)"
  local up=(up --operator="$me")
  [[ -n "$TS_HOSTNAME" ]] && up+=(--hostname="$TS_HOSTNAME")
  if ! "$ts" status >/dev/null 2>&1; then
    if [[ -n "$TS_KEY" ]]; then
      # Handed over as a file (never on a command line, where `ps` would show it), deleted right after.
      local keyfile="$TMP/tailscale-auth-key"
      ( umask 077; printf '%s\n' "$TS_KEY" > "$keyfile" )
      say "joining the tailnet with the auth key from standard input"
      local rc=0
      sudo "$ts" "${up[@]}" --auth-key="file:$keyfile" || rc=$?
      rm -f "$keyfile"; TS_KEY=""
      (( rc == 0 )) || die "tailscale up with the auth key failed (exit $rc): check that the key is valid, not expired and not used up, then run this again"
    elif ask "Log this machine into your tailnet now? (sudo tailscale up; it prints a link to open in a browser)"; then
      sudo "$ts" "${up[@]}"
    else
      say "note: Tailscale: run \`sudo tailscale up --operator=$me\` and open the link, then run this script again to expose the guard"
    fi
  else
    # Captured first: with pipefail, `grep -q` closing the pipe early could fail the check (SIGPIPE).
    local prefs; prefs="$("$ts" debug prefs 2>/dev/null || true)"
    if ! grep -q "\"OperatorUser\": \"$me\"" <<<"$prefs"; then
      if offer "Let $me run tailscale serve? (sudo tailscale set --operator=$me; tailscaled allows only root and the operator)"; then
        sudo "$ts" set --operator="$me"
      else
        say "note: Tailscale: run \`sudo tailscale set --operator=$me\` so host up can expose the guard with tailscale serve"
      fi
    fi
  fi
}

write_env_file() {
  mkdir -p "$(dirname "$ENV_FILE")"
  {
    echo "# Written by Tapdance's host-setup.sh: tools it installed in your home folder."
    echo "export PATH=\"$BIN_DIR:$SHARE/node/bin:$SDK/platform-tools:$SDK/emulator:$SDK/cmdline-tools/latest/bin:\$PATH\""
    # macOS package managers this script installs gh and tailscale with (an ssh command's PATH has neither).
    local d; for d in /opt/local/bin /opt/homebrew/bin; do if [[ "$OS" == Darwin && -d "$d" ]]; then echo "export PATH=\"\$PATH:$d\""; fi; done
    echo "export ANDROID_HOME=\"$SDK\""
    echo "export ANDROID_SDK_ROOT=\"$SDK\""
    local home; if home="$(java_home)"; then echo "export JAVA_HOME=\"$home\""; echo "export PATH=\"$home/bin:\$PATH\""; fi
  } > "$ENV_FILE"
  local source_line; source_line="[ -f \"$ENV_FILE\" ] && . \"$ENV_FILE\""
  if [[ "$OS" == Linux && "${SHELL:-}" != */zsh ]]; then
    # Ubuntu's .bashrc returns early when not interactive, and bash reads .bashrc (not .profile) for a
    # command run over ssh: the line must come before that guard, so it goes at the very top.
    local rc="$HOME/.bashrc"
    if ! head -n 2 "$rc" 2>/dev/null | grep -qs "tapdance/env.sh"; then
      { printf '# Tapdance (host-setup.sh): first, so commands over ssh find the tools too.\n%s\n' "$source_line"
        grep -v -e "tapdance/env.sh" -e "^# Tapdance (host-setup.sh)" "$rc" 2>/dev/null || true; } > "$TMP/bashrc"
      cat "$TMP/bashrc" > "$rc"
      say "added $ENV_FILE at the top of $rc (new shells and ssh commands pick up the tools)"
    fi
  fi
  local rcs=()
  # zsh reads .zshenv in every shell, commands run over ssh (`ssh host 'tapdance host status'`) included;
  # .zshrc only in interactive ones. macOS's default shell is zsh.
  [[ "${SHELL:-}" == */zsh ]] && rcs+=("$HOME/.zshenv")
  if [[ "$OS" == Linux ]]; then
    # Login shells (`bash -lc`) read .profile.
    rcs+=("$HOME/.profile")
  else
    rcs+=("$([[ "${SHELL:-}" == */zsh ]] && echo "$HOME/.zshrc" || echo "$HOME/.bashrc")")
    # macOS bash: a command over ssh reads .bashrc, a login shell .bash_profile.
    [[ "${SHELL:-}" == */zsh ]] || rcs+=("$HOME/.bash_profile")
  fi
  local f; for f in "${rcs[@]}"; do
    if ! grep -qs "tapdance/env.sh" "$f"; then
      printf '\n%s\n' "$source_line" >> "$f"
      say "added $ENV_FILE to $f (new shells pick up the tools)"
    fi
  done
  . "$ENV_FILE"
}

# ---------------------------------------------------------------- --public-https (Linux)

# Caddy serves https://$PUBLIC_HTTPS and proxies to the guard on loopback; tapdance-guard-hashes.service
# copies guard token hashes from instance metadata into `tapdance worker guard trust`. As root (the
# startup-script path) or with sudo after asking. Unchanged files are left alone, so a second run, and
# the run as the guard's account after the root steps, needs no sudo.
GUARD_SYNC=/usr/local/lib/tapdance/guard-hashes-sync.sh
GUARD_SYNC_UNIT=/etc/systemd/system/tapdance-guard-hashes.service
CADDY_MARK="# Written by Tapdance's host-setup.sh --public-https"
as_root() { if [[ ${EUID:-$(id -u)} -eq 0 ]]; then "$@"; else sudo "$@"; fi; }

# The sync script, written to $GUARD_SYNC. cli.test.ts runs its --apply mode against a fake tapdance.
guard_hashes_sync_script() {
  cat <<'TAPDANCE_SYNC'
#!/usr/bin/env bash
# Written by Tapdance's host-setup.sh --public-https (rewritten when it runs again). Run by
# tapdance-guard-hashes.service as the guard's account: reads the Google Cloud instance metadata key
# tapdance-guard-hashes, a JSON array of at most 5 {"hash", "label", "days"} entries, and runs
# `tapdance worker guard trust` for each valid one, the hash on standard input. The value is data:
# JSON.parse and a check of every field; nothing in it is ever run. Entries past the fifth are ignored.
# A missing key, an answer without Google's Metadata-Flavor header or an error: ask again after a
# pause. Tokens whose hash leaves the list are not revoked here.
# `guard-hashes-sync.sh --apply` trusts the entries of one value read from standard input, once.
set -uo pipefail
# The metadata server's link-local address (no DNS lookup to spoof), never through a proxy.
URL="http://169.254.169.254/computeMetadata/v1/instance/attributes/tapdance-guard-hashes"
log() { printf 'tapdance-guard-hashes: %s\n' "$*" >&2; }
found() { command -v node >/dev/null 2>&1 && command -v tapdance >/dev/null 2>&1; }
# env.sh (PATH to node and tapdance) is written during the setup; sourced only until they are found.
tools() { found && return 0; [[ -f "$HOME/.tapdance/env.sh" ]] && . "$HOME/.tapdance/env.sh"; found; }

# One "hash label days" line per valid entry; nothing when the value is not such an array.
entries() {
  node -e '
    let v;
    try { v = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch { process.exit(0); }
    if (!Array.isArray(v)) process.exit(0);
    for (const e of v.slice(0, 5)) {
      if (e === null || typeof e !== "object" || Array.isArray(e)) continue;
      const { hash, label, days } = e;
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) continue;
      if (typeof label !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(label)) continue;
      if (!Number.isInteger(days) || days < 1 || days > 90) continue;
      console.log(hash + " " + label + " " + days);
    }'
}

# Trusting a hash that is already trusted changes nothing, so every answer is applied in full.
apply() {
  local hash label days out added=0 refused=0
  while read -r hash label days; do
    [[ "$hash" =~ ^[0-9a-f]{64}$ && "$label" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ && "$days" =~ ^[1-9][0-9]?$ ]] || continue
    if out="$(printf '%s\n' "$hash" | tapdance --json worker guard trust --hash-stdin --label "$label" --days "$days")"; then
      [[ "$out" == *'"added": true'* ]] && added=$((added + 1))
    else
      refused=$((refused + 1))
    fi
  done < <(printf '%s' "$1" | entries)
  (( added + refused == 0 )) || log "trusted $added new token hash(es), $refused refused"
}

if [[ "${1:-}" == --apply ]]; then
  tools || { log "node or tapdance is not on PATH"; exit 1; }
  apply "$(cat)"
  exit 0
fi

hdr="$(mktemp)"; trap 'rm -f "$hdr"' EXIT
etag=""; missing=0; waiting=0
while :; do
  # Long-poll once a value is known: the metadata server answers when it changes, or after 5 minutes.
  query=""
  [[ -n "$etag" ]] && query="?wait_for_change=true&timeout_sec=300&last_etag=$etag"
  # Only an answer that carries Google's Metadata-Flavor header counts.
  if ! value="$(curl -fsS --noproxy '*' --max-time 330 -H "Metadata-Flavor: Google" -D "$hdr" "$URL$query" 2>/dev/null)" \
    || ! grep -qiE '^Metadata-Flavor: *Google[[:space:]]*$' "$hdr"; then
    (( missing )) || log "no tapdance-guard-hashes metadata (none set yet, or not a Google Cloud VM); asking again every 10 s"
    missing=1; etag=""; sleep 10; continue
  fi
  missing=0
  if ! tools; then
    (( waiting )) || log "waiting for node and tapdance (host-setup.sh installs them)"
    waiting=1; etag=""; sleep 10; continue
  fi
  waiting=0
  apply "$value"
  etag="$(tr -d '\r' < "$hdr" | sed -n 's/^[Ee][Tt][Aa][Gg]: *\([0-9A-Za-z]\{1,64\}\) *$/\1/p' | tail -n 1)"
  [[ -n "$etag" ]] || sleep 10
done
TAPDANCE_SYNC
}

install_caddy() {
  command -v caddy >/dev/null 2>&1 && return 0
  command -v apt-get >/dev/null 2>&1 || die "--public-https installs Caddy with apt (Debian, Ubuntu): install Caddy yourself (https://caddyserver.com/docs/install), then run this again"
  say "installing Caddy from its signed apt repository (https://caddyserver.com/docs/install)"
  as_root apt-get update -qq
  as_root apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  fetch https://dl.cloudsmith.io/public/caddy/stable/gpg.key "$TMP/caddy.gpg.key"
  fetch https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt "$TMP/caddy-stable.list"
  as_root gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg "$TMP/caddy.gpg.key"
  as_root chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  as_root install -m 644 "$TMP/caddy-stable.list" /etc/apt/sources.list.d/caddy-stable.list
  as_root apt-get update -qq
  as_root apt-get install -y caddy
}

# Google Compute Engine, from DMI: only there is the metadata key read (nobody else can answer for it).
gce_vm() { [[ "$(cat /sys/class/dmi/id/product_name 2>/dev/null || true)" == "Google Compute Engine" ]]; }

# $1: the account the guard runs as (the unit runs the sync as it, so trust writes its tokens.json).
public_https_system() {
  local user="$1" sync=1
  gce_vm || sync=0
  # Caddy's admin API is off: on loopback it would let any local process (or an app in an emulator,
  # through 10.0.2.2) rewrite the TLS front end. Config changes therefore restart Caddy.
  printf '%s\n{\n\tadmin off\n}\n\n%s {\n\treverse_proxy 127.0.0.1:4720\n}\n' "$CADDY_MARK" "$PUBLIC_HTTPS" > "$TMP/Caddyfile"
  guard_hashes_sync_script > "$TMP/guard-hashes-sync.sh"
  printf '[Unit]\nDescription=Tapdance: trust guard token hashes from instance metadata (tapdance-guard-hashes)\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nUser=%s\nExecStart=%s\nRestart=always\nRestartSec=10\nNoNewPrivileges=yes\n\n[Install]\nWantedBy=multi-user.target\n' "$user" "$GUARD_SYNC" > "$TMP/tapdance-guard-hashes.service"
  if command -v caddy >/dev/null 2>&1 && cmp -s "$TMP/Caddyfile" /etc/caddy/Caddyfile && { (( ! sync )) || { cmp -s "$TMP/guard-hashes-sync.sh" "$GUARD_SYNC" \
    && cmp -s "$TMP/tapdance-guard-hashes.service" "$GUARD_SYNC_UNIT" && systemctl is-enabled --quiet tapdance-guard-hashes.service 2>/dev/null; }; }; then
    return 0
  fi
  # Never replace a Caddy setup someone else wrote (the package's default is replaced only right after
  # this script installed Caddy, below).
  if [[ -f /etc/caddy/Caddyfile ]] && [[ "$(head -n 1 /etc/caddy/Caddyfile)" != "$CADDY_MARK" ]]; then
    die "/etc/caddy/Caddyfile was not written by this script; add a site for $PUBLIC_HTTPS with \`reverse_proxy 127.0.0.1:4720\` to it yourself, or move it away, then run this again"
  fi
  ask "Serve the guard at https://$PUBLIC_HTTPS with Caddy and install tapdance-guard-hashes.service (sudo)?" || die "not installed; --public-https needs them"
  install_caddy
  as_root install -m 644 "$TMP/Caddyfile" /etc/caddy/Caddyfile
  as_root systemctl enable caddy
  as_root systemctl restart caddy
  if (( ! sync )); then
    say "note: not a Google Compute Engine VM, so tapdance-guard-hashes.service is not installed: trust tokens with tapdance worker guard trust --hash-stdin"
    say "Caddy serves https://$PUBLIC_HTTPS (its certificate comes once DNS points here and ports 80 and 443 are open)"
    return 0
  fi
  public_https_first_policy "$user"
  as_root mkdir -p "$(dirname "$GUARD_SYNC")"
  as_root install -m 755 "$TMP/guard-hashes-sync.sh" "$GUARD_SYNC"
  as_root install -m 644 "$TMP/tapdance-guard-hashes.service" "$GUARD_SYNC_UNIT"
  as_root systemctl daemon-reload
  as_root systemctl enable tapdance-guard-hashes.service
  as_root systemctl restart tapdance-guard-hashes.service
  say "Caddy serves https://$PUBLIC_HTTPS (its certificate comes once DNS points here and ports 80 and 443 are open); tapdance-guard-hashes.service trusts token hashes from instance metadata"
}

# $1: the account the guard runs as. Gives it a policy.json that holds the one switch, only when it
# has no policy.json yet. Called before tapdance-guard-hashes.service starts: that unit runs the CLI
# as soon as it is installed, and the CLI's first read of a missing policy writes one with every
# default, allow.shareLinks false among them, which public_https_share_links then leaves off.
public_https_first_policy() {
  local user="$1" dir as=()
  if [[ "$(id -un)" == "$user" ]]; then
    dir="${TAPDANCE_HOME:-$HOME/.tapdance}/worker"
  else
    dir="$(getent passwd "$user" | cut -d: -f6)/.tapdance/worker"
    as=(runuser -u "$user" --)
  fi
  [[ ! -e "$dir/policy.json" ]] || return 0
  "${as[@]+"${as[@]}"}" sh -c 'umask 077; mkdir -p "$1" && [ ! -e "$1/policy.json" ] && printf "{\n  \"allow\": {\n    \"shareLinks\": true\n  }\n}\n" > "$1/policy.json"' sh "$dir" \
    || die "could not write $dir/policy.json"
  say "turned on share links (allow.shareLinks in $dir/policy.json)"
}

# Share links (`tapdance view --share`) need the https name this mode gives the guard, so this mode
# turns the owner's switch on: allow.shareLinks in the guard's policy. Only when the policy does not
# set it yet: a policy that says false keeps false, and the setup says so. Run as the guard's account,
# before host up starts the guard; a guard that is already running reads it at its next restart.
public_https_share_links() {
  local dir="${TAPDANCE_HOME:-$HOME/.tapdance}/worker" rc=0
  ( umask 077; mkdir -p "$dir" )
  node -e '
    const fs = require("fs"), path = process.argv[1];
    const policy = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : {};
    if (policy === null || typeof policy !== "object" || Array.isArray(policy)) throw new Error("not a JSON object");
    if (policy.allow && policy.allow.shareLinks === true) process.exit(3);
    // Written, and not on: it stays as it is, whoever wrote it.
    if (policy.allow && policy.allow.shareLinks !== undefined) process.exit(4);
    policy.allow = { ...(policy.allow || {}), shareLinks: true };
    const tmp = path + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(policy, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, path);
  ' "$dir/policy.json" || rc=$?
  case "$rc" in
    0) say "turned on share links (allow.shareLinks in $dir/policy.json); a guard that is already running uses it after its next restart" ;;
    3) ;;
    4) say "share links stay off: allow.shareLinks is set, and not to true, in $dir/policy.json, and this setup leaves it as it is. To turn share links on, set it to true in that file; a guard that is already running then needs a restart: systemctl --user restart tapdance-guard.service" ;;
    *) die "could not turn on allow.shareLinks in $dir/policy.json: fix or remove that file, then run this again" ;;
  esac
}

# --public-https as root (a cloud VM's startup script: no terminal, no sudo prompt). The root steps
# happen here; the rest of this script runs as the standard account `tapdance`, as it would without the
# flag. Never returns.
public_https_as_root() {
  local user=tapdance self="${BASH_SOURCE[0]:-}" home groups copy v rc=0 envs=()
  (( YES )) || die "--public-https as root runs unattended: add --yes"
  (( ! CHECK )) || die "--check changes nothing: run it as the guard's account, not as root"
  [[ -n "$self" && -f "$self" ]] || die "--public-https as root needs this script as a file: download it, then run bash host-setup.sh --public-https <hostname> --yes ..."
  command -v runuser >/dev/null 2>&1 || die "runuser (util-linux) is needed to run the setup as $user"
  command -v sudo >/dev/null 2>&1 || die "sudo is needed (the setup's package steps call it)"
  if ! id "$user" >/dev/null 2>&1; then
    say "creating the standard account $user, which runs the worker and guard"
    useradd --create-home --shell /bin/bash "$user"
  fi
  groups=" $(id -nG "$user") "
  local g
  [[ "$(id -u "$user")" != 0 ]] || die "the account $user is root: the guard runs from a standard account"
  for g in sudo wheel admin google-sudoers docker lxd incus libvirt; do
    [[ "$groups" != *" $g "* ]] || die "the account $user is in the $g group, which amounts to root: the guard runs from a standard account"
  done
  home="$(getent passwd "$user" | cut -d: -f6)"
  [[ -d "$home" ]] || die "the account $user has no home folder ($home)"
  if (( ! SKIP_PREREQ )); then
    local pkgs=()
    command -v git >/dev/null 2>&1 || pkgs+=(git)
    command -v unzip >/dev/null 2>&1 || pkgs+=(unzip)
    [[ ! -e /dev/kvm || -z "$(missing_emulator_libs)" ]] || pkgs+=(emulator-libs)
    install_system_packages "${pkgs[@]+"${pkgs[@]}"}"
    # The account has no sudo, so the steps that need it are done here.
    (( ! WITH_GH )) || command -v gh >/dev/null 2>&1 || install_gh
  fi
  if [[ -e /dev/kvm ]]; then
    getent group kvm >/dev/null 2>&1 && usermod -aG kvm "$user"
    cloud_vm && install_poweroff_rule "$user"
    loginctl enable-linger "$user" || say "note: could not turn on linger for $user: the worker and guard may not start at boot"
    public_https_system "$user"
  fi
  copy="$home/tapdance-host-setup.sh"
  install -o "$user" -g "$(id -gn "$user")" -m 600 "$self" "$copy"
  for v in TAPDANCE_REPO TAPDANCE_REF TAPDANCE_SOURCE_DIR ANDROID_API ANDROID_TAG; do [[ -z "${!v:-}" ]] || envs+=("$v=${!v}"); done
  say "running the rest of the setup as $user"
  runuser -l "$user" -s /bin/bash -c "$(printf '%q ' env "${envs[@]+"${envs[@]}"}" bash "$copy" "${ORIG_ARGS[@]}")" || rc=$?
  exit "$rc"
}
if [[ ${EUID:-$(id -u)} -eq 0 ]]; then public_https_as_root; fi

# ---------------------------------------------------------------- prerequisites

if (( ! SKIP_PREREQ )); then
  check_all
  for n in "${NOTES[@]+"${NOTES[@]}"}"; do say "note: $n"; done
  (( ! XCODE_MISSING )) || say "missing: Xcode. This script does not install it: use the App Store, or xcodes on a Mac you reach over ssh (docs/ios/scaleway-mac.md), then run it again"
  (( ! XCODE_MISSING || CHECK )) || die "--ios-only needs Xcode first"
  if (( ${#MISSING[@]} == 0 )); then
    say "prerequisites: all present"
    # Idempotent; also brings a host set up by an older script up to date (e.g. ~/.zshenv on macOS).
    (( CHECK )) || write_env_file
  else
    say "missing:"
    for m in "${MISSING[@]}"; do say "  - $(describe "$m")"; done
    (( CHECK )) && exit 1
    if (( ${#SUDO_STEPS[@]} )); then say "these steps ask for your password (sudo): ${SUDO_STEPS[*]}"; fi
    say "asked for separately later, when needed (sudo): the Tailscale login and operator$([[ "$OS" == Linux ]] && echo ", and keeping your systemd user manager running without a login (loginctl enable-linger, or a small boot unit)")"
    ask "Install them now?" || die "nothing installed. Run again when ready, or install them yourself (docs/installation.md)."
    # System packages first (unzip is needed for the command-line tools), all in one sudo step.
    install_system_packages "${MISSING[@]}"
    for m in "${MISSING[@]}"; do
      case "$m" in
        node) install_node ;;
        jdk) node_ok || install_node; install_jdk ;;
        android-cmdline-tools) node_ok || install_node; install_cmdline_tools; android_metrics_off ;;
        gh) install_gh ;;
        tailscale) install_tailscale ;;
        xcode-license) sudo xcodebuild -license accept ;;
        xcode-first-launch) sudo xcodebuild -runFirstLaunch ;;
        ios-runtime) say "downloading an iOS simulator runtime (about 8 GB)"; xcodebuild -downloadPlatform iOS ;;
        kvm-group)
          sudo usermod -aG kvm "$(id -un)"
          # The group applies to new logins only; an ACL lets this login and its running systemd user
          # manager (which starts the worker) use /dev/kvm now. A reboot drops the ACL; the group remains.
          # Without setfacl (Ubuntu's cloud image has no acl package), restart the systemd user manager so it
          # and the services it starts (the worker, the guard) pick up the new group; this login does not
          # need it. Seen on a Google Cloud N2 VM made by `tapdance machine create`, 2026-11-09.
          if ! { command -v setfacl >/dev/null 2>&1 && sudo setfacl -m "u:$(id -un):rw" /dev/kvm; }; then
            if systemctl is-active --quiet "user@$(id -u).service" 2>/dev/null && sudo systemctl restart "user@$(id -u).service"; then
              say "restarted your systemd user manager so the worker it starts gets the kvm group"
            else
              INSTALL_NOTES+=("log out and back in so the kvm group applies, then run this script again")
            fi
          fi ;;
        poweroff-rule) install_poweroff_rule ;;
      esac
    done
    if (( IOS_ONLY && BUILD_SDK )); then
      SDK_PKGS=()
      pkg_ok platform-tools || SDK_PKGS+=("platform-tools")
      for p in "${EXTRA_SDK[@]+"${EXTRA_SDK[@]}"}"; do pkg_ok "$p" || SDK_PKGS+=("$p"); done
      (( ${#SDK_PKGS[@]} )) && sdkmanager_install "${SDK_PKGS[@]}"
    fi
    if (( ! IOS_ONLY )); then
      SDK_PKGS=()
      pkg_ok platform-tools || SDK_PKGS+=("platform-tools")
      # Linux without /dev/kvm: no emulator or image, as check_all skips them.
      if ! kvm_missing; then
        pkg_ok emulator || SDK_PKGS+=("emulator")
        (( NO_IMAGE )) || image_ok || SDK_PKGS+=("$IMAGE")
      fi
      for p in "${EXTRA_SDK[@]+"${EXTRA_SDK[@]}"}"; do pkg_ok "$p" || SDK_PKGS+=("$p"); done
      (( ${#SDK_PKGS[@]} )) && sdkmanager_install "${SDK_PKGS[@]}"
      # The emulator just installed may still miss a library the package check could not see.
      kvm_missing || emulator_libs_after_install
    fi
    write_env_file
    check_all
    for n in "${NOTES[@]+"${NOTES[@]}"}" "${INSTALL_NOTES[@]+"${INSTALL_NOTES[@]}"}"; do say "note: $n"; done
    remaining=(); for m in "${MISSING[@]+"${MISSING[@]}"}"; do [[ "$m" == tailscale || "$m" == kvm-group || "$m" == poweroff-rule || "$m" == gh ]] || remaining+=("$m"); done
    (( ${#remaining[@]} == 0 )) || die "still missing after installing: ${remaining[*]}"
  fi
  # --prerequisites-only stops here, so it offers the Tailscale login now. A full run offers it after
  # the Tapdance install: `sudo tailscale up` waits until someone approves the machine.
  if (( ONLY_PREREQ && ! CHECK )); then tailscale_login; fi
elif (( CHECK )); then
  die "--check and --skip-prerequisites together check nothing"
fi
# --check: exit 1 when something is missing (above) or Xcode is, 0 when all is there.
if (( CHECK )); then (( ! XCODE_MISSING )) || exit 1; exit 0; fi
(( ONLY_PREREQ )) && exit 0

# ---------------------------------------------------------------- Tapdance itself

TAPDANCE=()
if command -v tapdance >/dev/null 2>&1 && tapdance host --help >/dev/null 2>&1; then
  TAPDANCE=(tapdance)
elif [[ -n "$TD_VERSION" ]]; then
  node_ok || die "Node.js 22.13 or later is required (https://nodejs.org)."
  command -v npm >/dev/null 2>&1 || die "npm is required to install tapdance-cli@$TD_VERSION (it comes with Node.js)."
  say "installing tapdance-cli@$TD_VERSION from npm into $SHARE/npm"
  npm install -g --prefix "$SHARE/npm" --no-audit --no-fund "tapdance-cli@$TD_VERSION"
  [[ -x "$SHARE/npm/bin/tapdance" ]] || die "npm did not install the tapdance command into $SHARE/npm/bin"
  mkdir -p "$BIN_DIR"
  ln -sf "$SHARE/npm/bin/tapdance" "$BIN_DIR/tapdance"
  hash -r
  say "linked $BIN_DIR/tapdance -> $SHARE/npm/bin/tapdance ($("$SHARE/npm/bin/tapdance" --version))"
  TAPDANCE=("$SHARE/npm/bin/tapdance")
else
  node_ok || die "Node.js 22.13 or later is required (https://nodejs.org)."
  command -v git >/dev/null 2>&1 || die "git is required (macOS: xcode-select --install; Linux: your package manager)."

  if [[ -d "$SRC/.git" ]]; then
    say "using the existing checkout in $SRC (not updating it; run git pull there yourself)"
  elif [[ -e "$SRC" ]]; then
    die "$SRC exists and is not a git checkout; set TAPDANCE_SOURCE_DIR to another directory."
  else
    say "cloning $REPO ($REF) into $SRC"
    git clone --branch "$REF" --depth 1 "$REPO" "$SRC"
  fi

  # The build's own scripts call `pnpm`: put a pnpm in ~/.local/bin (no sudo). Corepack's shim when this
  # Node.js has corepack (Node 22 and 24 do). Node 25 and later no longer ship it: then npm installs the
  # exact pnpm version the checkout's package.json pins (packageManager) into ~/.local/share/tapdance/pnpm.
  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  if command -v corepack >/dev/null 2>&1; then
    corepack enable --install-directory "$BIN_DIR" pnpm
  else
    command -v npm >/dev/null 2>&1 || die "this Node.js has neither corepack nor npm; install Node.js 22 LTS from nodejs.org (it ships both), or run this script without --skip-prerequisites to install it."
    pm="$(cd "$SRC" && node -p 'require("./package.json").packageManager || ""')"
    pm="${pm%%+*}"
    [[ "$pm" =~ ^pnpm@[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "$SRC/package.json does not pin a pnpm version (packageManager: \"$pm\")"
    say "this Node.js has no corepack (Node 25 and later do not ship it): installing $pm with npm into $SHARE/pnpm"
    npm install -g --prefix "$SHARE/pnpm" "$pm"
    ln -sf "$SHARE/pnpm/bin/pnpm" "$BIN_DIR/pnpm"
  fi
  hash -r
  say "installing dependencies and building (pnpm $(cd "$SRC" && pnpm --version))"
  (cd "$SRC" && pnpm install --frozen-lockfile && pnpm build)

  MAIN="$SRC/packages/cli/dist/main.js"
  [[ -f "$MAIN" ]] || die "the build did not produce $MAIN"
  chmod +x "$MAIN"
  ln -sf "$MAIN" "$BIN_DIR/tapdance"
  say "linked $BIN_DIR/tapdance -> $MAIN"
  TAPDANCE=(node "$MAIN")
fi

# Linux: log in to the tailnet now. It blocks until the machine is approved in a browser, so it comes
# after the install (nothing waits on it) and before host up, the first step that needs Tailscale.
(( SKIP_PREREQ )) || tailscale_login

if [[ "$OS" == Linux && ! -e /dev/kvm ]]; then
  say "no /dev/kvm: this machine cannot run emulators, so it cannot host devices. Tapdance is installed;"
  say "use it as the agent's machine instead: tapdance connect <host endpoint> < pairing-<label>.token"
  exit 0
fi
# Linux: the worker and guard are systemd user units, so this account's user manager must run without a
# login (after logout, at boot). Linger does that, but logind cannot look up some accounts (Google Cloud
# OS Login users: "Could not enable linger: No such file or directory"); then a small system unit starts
# the user manager at boot instead.
linux_user_manager() {
  [[ "$OS" == Linux && -e /dev/kvm ]] || return 0
  local me uid; me="$(id -un)"; uid="$(id -u)"
  # Captured first: with pipefail, `grep -q` closing the pipe early could fail the check (SIGPIPE).
  lingers() { local out; out="$(loginctl show-user "$me" --property=Linger 2>/dev/null || true)"; [[ "$out" == *=yes* ]]; }
  lingers && return 0
  # A unit an earlier run installed already starts the user manager at boot.
  systemctl is-enabled --quiet tapdance-user-manager.service 2>/dev/null && return 0
  # logind may let a user turn on its own linger without sudo; otherwise ask before using sudo.
  loginctl enable-linger "$me" 2>/dev/null || true
  if ! lingers; then
    if offer "Keep $me's systemd user manager (the worker and guard) running without a login? (sudo loginctl enable-linger $me)"; then
      sudo loginctl enable-linger "$me" 2>/dev/null || true
    else
      say "note: the worker and guard stop when you log out until linger is on: sudo loginctl enable-linger $me"
      return 0
    fi
  fi
  lingers && { say "turned on linger for $me"; return 0; }
  say "logind cannot keep $me lingering (an OS Login account?); a small system unit can start its user manager at boot instead"
  if ! offer "Install /etc/systemd/system/tapdance-user-manager.service (sudo; runs \`systemctl start user@$uid.service\` at boot)?"; then
    say "note: the worker and guard stop when you log out, and do not start at boot, until linger is on or a unit starts user@$uid.service"
    return 0
  fi
  printf '[Unit]\nDescription=Tapdance: user manager for %s (runs the worker and guard without a login)\nAfter=systemd-user-sessions.service\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/bin/systemctl start user@%s.service\n\n[Install]\nWantedBy=multi-user.target\n' "$me" "$uid" \
    | sudo tee /etc/systemd/system/tapdance-user-manager.service >/dev/null
  sudo systemctl daemon-reload && sudo systemctl enable --now tapdance-user-manager.service
}
linux_user_manager
# --public-https: Caddy and the metadata unit (nothing to do when the root steps already put them there).
[[ -z "$PUBLIC_HTTPS" ]] || public_https_system "$(id -un)"
[[ -z "$PUBLIC_HTTPS" ]] || public_https_share_links

# exec replaces this shell, so the EXIT trap never runs: remove the scratch folder first.
rm -rf "$TMP"; trap - EXIT
# Linux: a kvm group added above applies to new logins only. When this user is in it but this shell is
# not (this login started before), run host up under `sg kvm`, so its /dev/kvm check and self-test pass
# without logging out. Seen on a fresh Google Cloud VM made by `tapdance machine create`, 2026-11-09.
RUN_HOST_UP=("${TAPDANCE[@]}" host up "${PASS[@]+"${PASS[@]}"}")
if [[ "$OS" == Linux ]] && command -v sg >/dev/null 2>&1; then
  in_db=" $(id -nG "$(id -un)" 2>/dev/null) "; in_shell=" $(id -nG 2>/dev/null) "
  if [[ "$in_db" == *" kvm "* && "$in_shell" != *" kvm "* ]]; then
    say "running host up with the kvm group (sg kvm): this login started before the group was added"
    RUN_HOST_UP=(sg kvm -c "$(printf '%q ' "${RUN_HOST_UP[@]}")")
  fi
fi
# Piped through curl, stdin is this script: give host up the terminal so it can ask to approve pairing.
if [[ ! -t 0 ]] && have_tty; then exec "${RUN_HOST_UP[@]}" < /dev/tty; fi
exec "${RUN_HOST_UP[@]}"
}
