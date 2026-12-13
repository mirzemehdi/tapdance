#!/usr/bin/env bash
# Runs the unit test of the sign-in rule on this Mac with swiftc alone: no simulator, no Xcode project.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc -parse-as-library SignIn.swift Tests/SignInTests.swift -o build/signin-tests
build/signin-tests
