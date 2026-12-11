# Evidence: opt-in feedback, first note against the Tapdance Cloud service — 2026-12-11

`tapdance feedback` (STATUS row C-09) sent one note to the deployed Tapdance Cloud service for the
first time. The published package `tapdance-cli@0.5.0`, run from npm with `npx`, was the client.

**What this run is not.** One note with a sentiment and a message was sent. `--feature` and `--context`
were not used. The note was not read back from the service in this run, so the run does not show what
the service stored. The MCP tool `send_feedback` (S-08) was not part of it. The refusals for a note
that looks like a secret, for a missing login, for a service that has feedback off and for the daily
limit were not run against the deployed service.

## Environment

| | |
| --- | --- |
| Client | `tapdance-cli@0.5.0` from npm (`npx -y tapdance-cli@0.5.0`), macOS |
| Service | The deployed Tapdance Cloud service, with its feedback endpoint turned on |
| Account | The owner's own Tapdance Cloud account, API key typed at the hidden prompt of `tapdance login` |
| Window | 13:15–13:22 UTC |

## What passed

| Check | Result |
| --- | --- |
| Default config, scratch `TAPDANCE_HOME`: `feedback --sentiment positive --message "smoke"` | `error [FORBIDDEN] Sending feedback is off on this computer`, with the fix line "To turn it on, run `tapdance config set --global feedback.enabled true`. Nothing was sent." |
| `config set --global feedback.enabled true` | `Set feedback.enabled in ~/.tapdance/config.json` |
| `login` | First try cancelled at the prompt (`error [USAGE] Cancelled`, nothing saved); the second took the key |
| `feedback --sentiment positive --message "first real note"` | `Feedback sent. Thank you.` |

## The same day, against a development copy of the service

Before the release, a CLI built from the same source ran against the service's code on the owner's Mac
with a test database. This is not the deployed service.

| Check | Result |
| --- | --- |
| Switch off | `FORBIDDEN`, nothing sent |
| Switch on, not logged in | `AUTH_FAILED` |
| Two notes, one with `--feature` and `--context` | Both stored, each with exactly the fields that were sent and the version |
| A note holding a made-up API key | Refused by the CLI with `USAGE` before any request |
| The same text sent straight to the API | Refused by the service with HTTP 422 |
