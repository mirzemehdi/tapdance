## Proof: FAIL

**Android demo sign-in (MCP session)** on Pixel 8 (Android 34), app `dev.tapdance.demo` · 34.2 s

2 failed · 0 unsure · 12 passed

### Failed

- **Check crashes**: dev.tapdance.demo crashed during the run
  - Files: [checks-crashes.txt](checks-crashes.txt)
- **Check fault_logs**: 2 fault-level log lines of dev.tapdance.demo during the run (of the process that crashed)
  - Files: [checks-fault-logs.txt](checks-fault-logs.txt)

### Checkpoints

| Checkpoint | Compared with the baseline | Screenshot | Difference |
| --- | --- | --- | --- |
| signed in | PASS | [step-09-checkpoint.png](step-09-checkpoint.png) |  |

### Checks

| Check | Result | What |
| --- | --- | --- |
| crashes | FAIL | dev.tapdance.demo crashed during the run |
| fault_logs | FAIL | 2 fault-level log lines of dev.tapdance.demo during the run (of the process that crashed) |
| accessibility | PASS | 1 checkpoint audited, no errors, 2 warnings |
| frames | INFO | Frame data of the app collected; reported, not judged (an emulator's numbers are not a phone's) |

<details>
<summary>Steps: 10 passed, 0 failed, 0 skipped</summary>

| # | Step | Result | ms |
| --- | --- | --- | --- |
| 1 | install the scenario's app | PASS | 562 |
| 2 | install_app TapdanceDemo.apk | PASS | 725 |
| 3 | launch_app dev.tapdance.demo | PASS | 3988 |
| 4 | type_text (15 chars) into text "Email" | PASS | 1684 |
| 5 | type_text (7 chars) into text "Password" | PASS | 1150 |
| 6 | press_key dismiss_keyboard | PASS | 99 |
| 7 | tap text "Sign in" | PASS | 1310 |
| 8 | expect_visible text "Welcome, ada@example.com" | PASS | 53 |
| 9 | checkpoint "signed in" | PASS | 392 |
| 10 | sleep 7000 ms | PASS | 7002 |

</details>

The run's folder: [proof.html](proof.html) · [report.json](report.json) · [report.md](report.md)

Replayed by Tapdance from a scenario file. A replay repeats the steps; it does not restore app data, accounts, network, location or time.
