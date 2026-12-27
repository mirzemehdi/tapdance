# Evidence: the `high-contrast` variant on an Android emulator and an iOS simulator — 2026-12-27

`tapdance matrix --variants` with `high-contrast` and the two demo apps, on one Android emulator
and one iOS simulator.

**What these runs are not.** One emulator model (API 34) and one simulator model on one Mac, from
the command line only (not through the MCP tool `run_screen_matrix`). Both devices have the
setting, so the refusal on a device with no such setting was not seen. `high-contrast` did not run
beside `landscape` or a language variant. The two demo apps are the only apps looked at. Nothing
here is in a release.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/variant-high-contrast` before it was rebased onto `main` |
| Machine | A Mac, its local worker |
| Android device | Android emulator: Pixel 8, API 34 |
| Android app | `examples/android-demo` with `signin.scenario.yaml` |
| iOS device | iOS simulator: iPhone 16, iOS 26.5 |
| iOS app | `examples/ios-demo` with `signin.scenario.yaml` |

## Android

```
tapdance device setting high-contrast
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,high-contrast,dark-default --keep-lease
tapdance device setting high-contrast
tapdance device setting high-contrast on
tapdance matrix examples/android-demo/signin.scenario.yaml --variants light-default,high-contrast --keep-lease
tapdance device setting high-contrast
```

**The setting off before the matrix.**

- The read before: `High contrast text is off`.
- The matrix: three variants, each PASS, in 45.0 s, exit code 0. Its line reads
  `settings put back: text size large (read), appearance light (read), high contrast off (read)`.
- `matrix.json`: the second variant has `highContrast` `on`, and `restored.highContrast` is
  `{value: off, source: read, done: true}`.
- The picture of `high-contrast` differs from the one of `light-default`: the title "Tapdance Demo"
  and the line "Welcome, ada@example.com" are drawn in black, where the default picture has them
  in grey. The fields and the button look the same.
- The read after: off.

**The setting on before the matrix.**

- The matrix: two variants, each PASS, in 29.1 s. Its line says `high contrast on (read)` was put
  back, and the read after answered on.
- Both variants ran with the setting on: the variants that do not name it run with what was read.
  The two pictures are the same.

The setting was then switched off by hand, and the device released.

## iOS

```
tapdance device setting high-contrast
tapdance matrix examples/ios-demo/signin.scenario.yaml --variants light-default,high-contrast --keep-lease
tapdance device setting high-contrast
```

- The read before: `Increase Contrast is off`.
- The matrix: two variants, each PASS, in 77.5 s, exit code 0. Its line reads
  `settings put back: text size large (read), appearance light (assumed), high contrast off (read)`.
- The picture of `high-contrast` differs from the one of `light-default`: the "Sign in" button is a
  darker blue. The text looks the same.
- The read after: off. The device was released.

## Not shown by these runs

- The `NOT_SUPPORTED` refusal on a device that has no such setting: no simulator without Increase
  Contrast was at hand.
- The MCP tool `run_screen_matrix` with this variant.
- `high-contrast` in one matrix with `landscape` or with a language variant.
