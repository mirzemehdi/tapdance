# Evidence: two sessions at once through one worker guard, with `limits.maxSessions` at 2 — 2026-12-28

One run of a script on a Mac: a worker guard started by hand with its session limit at 2, two
tokens, two sessions that each leased an Android emulator while the other held one, requests from
one session that named the other's lease, a third lease that waited and was refused, and the same
lease again after one of the two was released.

**What this run is not.** One run, on one Mac, from a script and not from an agent. The guard
listened on loopback only, so nothing here went over a network, and the same person made both tokens.
Android emulators only, and a limit of 2 only. The guard ran in a terminal
(`tapdance worker guard start`), not as the installed service and not through `tapdance host up`.
The limit was set before the guard started, so a running guard that keeps its limit until it is
restarted was not seen. The requests that named the other session's lease were sent by hand with
`curl`, since the client sends none of them. These stay unit tests only, and none of them ran here:

- a release that the daemon refuses;
- a release sent while that lease's allocate still runs;
- an answer to `devices` that is not JSON;
- the `DELETE` route, an upload with another lease's id in the header, share links, the stream;
- the wait in the MCP tool `lease_device` and in the self-test of `tapdance host up`;
- iOS simulators, a limit above 2, a guard reached over a network, tokens held by two people.

What the guard does not keep apart on the host itself
([several sessions at once](../../security/device-only-mode.md#several-sessions-at-once)) was not
tried: no session ran anything inside its emulator that reached for the other one.

## Environment

| | |
| --- | --- |
| Tapdance | Built from the branch `feat/host-sessions-at-once`, after the fixes of its two reviews |
| Machine | A Mac, with its local worker already running |
| Account | An administrator account, so the guard was started with `--allow-admin-account` |
| Guard | Started by hand on `127.0.0.1`, on a port other than the default, with a `TAPDANCE_HOME` of its own: its own policy file, tokens and audit log. It read the local worker's profile, as every guard does |
| Clients | The same build, each with a `TAPDANCE_HOME` of its own, `TAPDANCE_PROVIDER=self-hosted`, `TAPDANCE_ENDPOINT` set to the guard's address and a `TAPDANCE_SESSION_ID` of its own |
| Devices | Android emulators: Pixel 8, API 34, the `google_apis` image |

## What ran

On the host, with the guard's own `TAPDANCE_HOME`:

```
tapdance worker guard policy --max-sessions 2
tapdance worker guard start --allow-admin-account
tapdance --json worker guard pair --label <label>        # twice, one token for each session
tapdance worker guard tokens
```

Each token went from the pairing output into its client's home on standard input
(`tapdance config set-token --endpoint <the guard's address>`), and no token was printed.

As the clients:

```
tapdance --json device lease --platform android --device "Pixel 8" --ttl 15 --wait 300 --no-keepalive   # session A, then session B
tapdance screenshot -o <file>                                                                            # session A
tapdance --json device lease --platform android --device "Pixel 8" --ttl 15 --wait 40 --no-keepalive    # a third session, while A and B held
tapdance device release                                                                                  # session B
tapdance --json device lease --platform android --device "Pixel 8" --ttl 15 --wait 120 --no-keepalive   # the third session again
```

With session A's token and `curl`: `GET /v1/status`, a `devices` command on A's lease,
`GET /v1/leases/<B's lease>`, a `snapshot` command on B's lease, the diagnostics route of A's session
and the download of A's screenshot, each of the last two once with B's lease id and once with A's
own in the `x-agent-device-lease-id` header. With session B's token: the download of A's screenshot.

At the end: `tapdance device release` for each session, `tapdance worker guard audit`,
`tapdance worker guard revoke <id>` for both tokens, `tapdance worker guard tokens`, and the guard
process stopped.

## What was seen

| Step | Result |
| --- | --- |
| `worker guard policy --max-sessions 2` | `limits.maxSessions: 1 → 2`, then the line that says the devices of every session run on this one host under this one account and names the section of the docs, then that a guard reads its policy only when it starts. Exit 0 |
| Session A leases | Granted a Pixel 8 (Android 34) after a device was started for it. Exit 0 |
| Session B leases while A holds | Granted a Pixel 8 (Android 34), a different emulator from A's. Exit 0 |
| Status as A | `200`, and the one lease listed was A's |
| `devices` as A | `200`. The answer held one device, A's; B's was not in it. The entry's id was the `address` of A's lease as the daemon describes it (the emulator's serial); the lease's `udid` and `deviceId` were other values |
| `GET` of B's lease as A | `404` |
| A device command on B's lease as A | `403` |
| Diagnostics of A's session with B's lease id in the header | `403`, refused by the guard |
| The same with A's own lease id in the header | Passed on; the daemon answered `401` |
| A's screenshot | Saved. The client downloaded its artifact through the guard |
| A's artifact, asked again by A with B's lease id in the header | `403`, refused by the guard |
| The same with A's own lease id in the header | Passed on; the daemon answered `404` |
| A's artifact, asked by B | `404` |
| A third lease with `--wait 40` while A and B held | The client printed "Waiting for a free session on the host (its session limit is reached); asking again every 5 s" three times. After 35 s it ended with exit code 7 and `DEVICE_ERROR`: "lease failed: This worker allows 2 session(s) at a time; another lease is running (release it first, or the host owner raises limits.maxSessions in ~/.tapdance/worker/policy.json and restarts the guard)". It held no device |
| Session B releases | "Released Pixel 8". Exit 0 |
| The third lease again | Granted a Pixel 8 (Android 34), with the emulator serial B's lease had had. Exit 0 |
| The end | Each lease that was still held answered "Released"; both tokens showed `revoked` in `worker guard tokens`; the guard process stopped |

The audit log of the guard has a line for each decision above:

- `allow` for the two `lease.allocate` calls, the first from one token and the second from the other;
- `deny`, "not this token's lease", for A's `GET` of B's lease and for A's command on it;
- `deny`, "diagnostics request names a lease that is not this session's", and `allow` for the same
  request with A's own lease id;
- `deny`, "artifact request names a lease that is not this token's", `allow` for the same request
  with A's own lease id, and `deny`, "artifact belongs to another client or is unknown", for B's
  request;
- eight lines `deny`, "session limit", for the third lease's one lease id, 5 s apart, and no `allow`
  for it;
- `allow` for B's `lease.release`, and 0.3 s after it `allow` for the third session's
  `lease.allocate`.

After the script had ended, nothing listened on the guard's port and `tapdance devices` showed no
running emulator.

Why the daemon answered `401` to the diagnostics request and `404` to the second download of the
artifact was not looked into: the diagnostics request named a request id that did not exist, and
the artifact had been downloaded once already.
