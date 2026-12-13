#!/usr/bin/env bash
# Runs the unit test of the sign-in rule with the JDK alone: no Android SDK, no device.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf build/test && mkdir -p build/test
javac -d build/test src/dev/tapdance/demo/SignIn.java test/dev/tapdance/demo/SignInTest.java
"${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp build/test dev.tapdance.demo.SignInTest
