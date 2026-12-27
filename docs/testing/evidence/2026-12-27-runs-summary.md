# Evidence: `tapdance proof summary` and `proof comment` on folders of real runs — 2026-12-27

Both commands read folders that real device runs had written earlier the same day (the runs of
[the iOS and locked-apps record](2026-12-27-matrix-variants-ios-and-locked-apps.md)). No device
was used for this check: the commands only read folders.

**What this is not.** Every run in these folders had passed and finished, so the rows `stopped`,
`timed-out` and `no-device`, a failed run and an unsure run were not seen from a real report. The
page was not looked at in a browser for this record.

The check ran on the first build of this change. Three things changed after it and were not run on
real folders again: `summary.json`'s `verdict` is `no-result` when a run left no report and none
failed, which is the case below (it was `unsure`, while the page, the message and the command's
line said NO RESULT, as they still do); a row's `folder` shows as much of the path as tells it from
the other folders (it was the last part only); and a folder named twice is one row (none was
named twice here).

## What ran

Built from the branch `feat/runs-summary` at its first commit (`7713c20` there, before the branch
was put on top of `main`), on a Mac:

```
tapdance proof summary <ios-matrix> <android-matrix> <ios-matrix>/landscape <ios-locked-matrix> <a folder that does not exist> --out <folder>
tapdance proof comment <ios-matrix> <android-matrix> <ios-matrix>/landscape <a folder that does not exist> --allow-missing
```

The folders: two `tapdance matrix` folders of the iOS demo app (two variants each), one of the
Android demo app (two variants), the run folder of one variant inside a matrix folder, and a path
with no folder.

## What it showed

- `proof summary` exited 0 and wrote `summary.html`, `summary.json` and `summary-message.txt`. Its
  line: `NO RESULT, 5 runs, 1 with no report`.
- `summary-message.txt`: `NO RESULT`, then `5 runs: 0 failed, 1 no report, 0 unsure, 4 passed`, then
  the missing folder named with `no report`.
- `summary.json`: five rows, the missing folder first with `ended: "no-report"`, then the four
  passed runs with `ended: "finished"`. A matrix folder is one row with its `variants`
  (`["light-default","landscape"]`), its device (`iPhone 16 (iOS 26.5)`, `Pixel 8 (Android API 34)`)
  and its time; the variant's own run folder is a row with no `variants`.
- `proof comment` printed one table with the column "How it ended": the missing folder `NO RESULT`
  and `no report`, the three others `PASS` and `finished`; each matrix has its own section with a
  row per variant.
