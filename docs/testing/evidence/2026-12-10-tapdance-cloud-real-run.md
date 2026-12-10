# Evidence: Tapdance Cloud, first run on a real machine — 2026-12-10

The Tapdance Cloud client (`tapdance login`, `provider: "cloud"`, STATUS rows M-08 and C-08) leased an
Android emulator on a real Tapdance Cloud machine for the first time. The published package
`tapdance-cli@0.4.0`, installed from npm, was the client. The machine was a Google Compute Engine VM
that the Tapdance Cloud service created, set up with `scripts/host-setup.sh --public-https` at tag
`v0.4.0`, started, stopped and deleted.

**What this run is not.** The Tapdance Cloud service is not open. Its code ran from a development copy
on the owner's Mac, against a test database, with its real Google Cloud driver and the project the
service will use. The deployed service, payments and email were not part of the run: the test account's
balance was entered by hand. The service's API was reached over plain HTTP on `localhost`; the machine
was reached over public HTTPS, as a customer's would be.

## Environment

| | |
| --- | --- |
| Client | `tapdance-cli@0.4.0` from npm in a scratch prefix, scratch `TAPDANCE_HOME`, Node.js 22, macOS. `TAPDANCE_PROVIDER=cloud`, `TAPDANCE_CLOUD_URL` pointing at the local API |
| Machine | `n2-standard-4`, Ubuntu 24.04, 64 GB pd-balanced, nested virtualization, Standard network tier, no service account, no SSH (the firewall opens 80 and 443 only), Google's own 24 h run limit with STOP. Zone `europe-west1-b` |
| Tapdance on the machine | Built from source at `v0.4.0` by `host-setup.sh` (downloaded from the tag's raw URL and checked against its SHA-256 before it ran), Simlock 0.6.0, `android-34;google_apis;x86_64`, Pixel 8 |
| Network | Caddy on the machine with a Let's Encrypt certificate for `<id>.td.kappmaker.com`; the guard on loopback behind it. An outbound limit of 10 Mbit/s set with `tc` at every boot |
| Window | 02:59–04:02 UTC. Three VMs were created under the same name, one after the other |

## What passed

| Check | Result |
| --- | --- |
| `tapdance login --key-stdin`, `doctor --no-host` | Logged in, balance shown, "No machine yet. The first Android lease creates one" |
| First lease creates the machine | The lease reported `PROVIDER_UNAVAILABLE` (retryable) with "still creating (installing, 53%)" after 112 s; the next lease call was granted. From the first lease call to a leased Pixel 8: **6 min 53 s** (third VM, with both fixes below). The VM answered on HTTPS 3 min 3 s after Google created it; the emulator's first boot took the rest |
| Setup script pin | The startup script ran `host-setup.sh` only after its SHA-256 matched; the script's own log shows the clone of `v0.4.0` |
| HTTPS | `https://<id>.td.kappmaker.com/v1/healthz` answered 200 with a certificate that verifies: issuer Let's Encrypt, subject the machine's own name |
| Guard token by hash | The token was made on the client; only its SHA-256 went to the API, which wrote it to instance metadata; the guard accepted the token. No `tdg_` or `tdc_` secret appears in the machine's serial console log (checked on two VMs) |
| Device use over the public path | Screenshot (1.37 MB PNG, about 5 s), `ui inspect` (15 elements), `ui tap` on Chrome, six swipes, a 65 s recording (1.2 MB MP4), `devices`, `workers` (lists the machine as the one worker) |
| Outbound limit | 12 screenshots in parallel: 16.4 MB in 20.4 s, 6.5 Mbit/s on average, under the 10 Mbit/s limit. The `tc` command ran on every boot (the startup script stops if it fails). The rate was not measured with a single large transfer |
| Idle stop | Lease released at 03:31:24. The machine powered itself off; Google's stop time is 03:43:33 (12 min 9 s later: 10 idle minutes plus the check interval and the shutdown). `doctor` then said "Stopped. The next Android lease starts it." |
| Billing against Google's times | The first usage period ran from the moment the machine was ready to Google's stop time, to the second, and was charged as whole minutes (17 min 58 s as 18). After a restart the period began at Google's start time. The third period ended at Google's stop time again. The balance in `doctor` and `GET /me` matched the ledger |
| Lease on a stopped machine | One lease call: "starting (booting, …)", machine ready in 61 s, Pixel 8 granted after 86 s ("a warm spare is ready"). The machine came back with a new address and the same name and certificate |
| Stop by request | `POST /machines/stop`: stopped in 57 s |
| Delete | `DELETE /machines/current` on a running machine: 58 s; on a stopped one: 15 s. Each time the instance, its disk, its address and its DNS record were gone |
| `tapdance logout` | Removed the key and the machine's guard token from `credentials.json` |
| Nothing left | `infrastructure/scripts/gcp-leftovers.sh` on the project: exit 0, "nothing left that bills in the kinds checked". No DNS record for a machine remained |

## What failed first, and what was changed

1. **The first machine never set itself up.** Google runs a startup script with no `HOME`, and
   `scripts/host-setup.sh` reads `$HOME` under `set -u` before it switches to the `tapdance` account:
   `host-setup.sh: line 117: HOME: unbound variable`, 31 s after boot. The service kept reporting
   progress (it estimates it from elapsed time) up to "certificate, 95%", then marked the machine as
   failed at its 20 minute limit; the lease said "Tapdance Cloud could not create or start the machine",
   and the next lease made the service delete the VM and create a new one. No usage was charged for the
   failed machine. Changed on the service side: its startup script sets `HOME` before it runs
   `host-setup.sh`. `host-setup.sh` itself is unchanged, so `--public-https` run as root by another
   tool with no `HOME` still stops there.
2. **The first leases on a new machine were refused for about three minutes.** `host up` ends with a
   self-test that leases a device through the guard, and the guard allows one session. The guard
   answers `/v1/healthz` before that self-test is done, so the service called the machine ready while
   the self-test still held the session. The client's lease came back as `DEVICE_ERROR` "This worker
   allows 1 session(s) at a time; another lease is running", not retryable, nine times, until the
   self-test released (`self-test: PASS (android lease, screenshot ok)` in the machine's log). Changed
   on the service side: its startup script passes `--skip-self-test`. On the third VM the log shows
   `self-test: SKIPPED (--skip-self-test)` and the first lease after "ready" was granted. Not changed in
   Tapdance: the guard's session-limit refusal still reaches the client as a non-retryable
   `DEVICE_ERROR`.

## Not covered

- The deployed service at its public address, buying credit, refunds and email.
- Running out of credit during a lease on a real machine (covered against a local stand-in only), the
  24 hour deletion of a stopped machine, and Google's own 24 hour run limit.
- More than one account or machine at a time, and the service's limit on the number of machines.
- A guard token older than six days being replaced, and a second computer on the same account.
- iOS, which Tapdance Cloud does not offer.
- `tapdance login` at the hidden prompt (the key was piped with `--key-stdin`) and `TAPDANCE_API_KEY`.

## Clean-up

All three VMs, their disks, addresses and DNS records were deleted through the service's own delete
path; `gcp-leftovers.sh` exits 0. The test account, its key and its rows were deleted from the test
database. The scratch `TAPDANCE_HOME` holds no key or token.
