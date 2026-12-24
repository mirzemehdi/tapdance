// Pure functions on text: no device, no provider, no network. The reports are written here by hand, in the shape `tapdance run` writes.
import { describe, expect, it } from "vitest";
import { TapdanceError } from "@tapdance/core";
import { parseProofReport, PROOF_COMMENT_MARKER, PROOF_MEDIA_MARKER, renderProofComment, renderProofMedia } from "./proof-comment.js";

type Json = Record<string, unknown>;

/** A report.json as a run writes it; `over` replaces top-level fields. */
function report(over: Json = {}): Json {
  return {
    scenario: "login",
    status: "pass",
    durationMs: 12340,
    device: { platform: "android", model: "Pixel 8", osVersion: "34", leaseId: "l1", location: "local" },
    app: { id: "com.example.app" },
    summary: { passed: 2, failed: 0, skipped: 0 },
    steps: [
      { index: 1, name: "launch_app com.example.app", action: "launch_app", status: "pass", durationMs: 900 },
      { index: 2, name: "checkpoint home", action: "checkpoint", status: "pass", durationMs: 400, checkpoint: { name: "home" }, evidence: { screenshot: "/runs/login/02-home.png" } },
    ],
    checks: [{ id: "crashes", status: "pass", summary: "No crash of com.example.app" }],
    verdict: {
      status: "pass",
      criteria: [
        { kind: "step", name: "1 launch_app com.example.app", status: "pass", reason: "The step passed" },
        { kind: "check", name: "crashes", status: "pass", reason: "No crash of com.example.app" },
      ],
    },
    evidenceDir: "/runs/login",
    ...over,
  };
}

const failed = (reason: string, extra: Json = {}): Json =>
  report({
    scenario: "checkout",
    status: "fail",
    verdict: { status: "fail", criteria: [{ kind: "step", name: "3 tap Pay", status: "fail", reason, ...extra }] },
  });

const parse = (r: Json) => parseProofReport(JSON.stringify(r), "runs/x/report.json");

function usageError(fn: () => unknown): TapdanceError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(TapdanceError);
    expect((error as TapdanceError).code).toBe("USAGE");
    return error as TapdanceError;
  }
  throw new Error("expected a USAGE error");
}

describe("renderProofComment", () => {
  it("starts with the marker and says the verdict, the device and the counts", () => {
    const c = renderProofComment([parse(report())]);
    expect(c.body.startsWith(`${PROOF_COMMENT_MARKER}\n`)).toBe(true);
    expect(c.verdict).toBe("pass");
    expect(c.scenarios).toBe(1);
    expect(c.cut).toBe(false);
    expect(c.body).toContain("## Tapdance proof: PASS");
    expect(c.body).toContain("`Pixel 8 (Android API 34)`");
    expect(c.body).toContain("`com.example.app`");
    expect(c.body).toContain("12.3 s");
  });

  it("keeps text from the report inactive: no mention, link, HTML comment, table break or new line", () => {
    const reason = "ping @someone and [click](https://evil.example/x) <!-- tapdance-proof --> a | b\n## Injected `code` <img src=x>";
    const c = renderProofComment([parse(failed(reason, { details: ["@team/all see ![x](https://evil.example/p.png)"] }))]);
    // The marker a later job finds this comment by is there once, at the start.
    expect(c.body.split(PROOF_COMMENT_MARKER)).toHaveLength(2);
    // Every line that carries the report's text carries it inside one code span.
    const line = c.body.split("\n").find((l) => l.includes("@someone"))!;
    expect(line).toMatch(/`[^`]*@someone[^`]*\[click\]\(https:\/\/evil\.example\/x\)[^`]*a \| b ## Injected 'code' <img src=x>[^`]*`$/);
    expect(line).not.toContain("<!--");
    expect(c.body.split("\n").find((l) => l.includes("@team/all"))).toMatch(/^\s*- `[^`]*`$/);
    expect(c.body).not.toMatch(/^## Injected/m);
  });

  it("escapes a pipe inside a table cell, so a name cannot add a column", () => {
    const checks = [
      { id: "crashes", status: "pass", summary: "x | y" },
      // A backslash before the pipe would undo the escape and leave the rest of the text outside the code span.
      { id: "frames", status: "info", summary: "p \\| @someone" },
    ];
    const c = renderProofComment([parse(report({ scenario: "a | b", checks })), parse(report())]);
    expect(c.body).toContain("| `a \\| b` | PASS |");
    expect(c.body).toContain("| `crashes` | PASS | `x \\| y` |");
    expect(c.body).toContain("| `frames` | INFO | `p \\| @someone` |");
    expect(c.body).not.toContain("\\\\|");
  });

  it("names files by their base name and links only to the URLs it was given", () => {
    const r = failed("The screen differs", { files: ["/runs/checkout/03-pay-diff.png", "/home/someone/base/03-pay.png"] });
    const c = renderProofComment([parse(r)], { filesUrl: "https://github.com/o/r/actions/runs/1/artifacts/2", runUrl: "https://github.com/o/r/actions/runs/1", commit: "0123456789abcdef0123456789abcdef01234567" });
    expect(c.body).toContain("`03-pay-diff.png`");
    expect(c.body).not.toContain("/home/someone");
    expect(c.body).not.toContain("/runs/checkout");
    const links = [...c.body.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]);
    expect(links).toEqual(["https://github.com/o/r/actions/runs/1/artifacts/2", "https://github.com/o/r/actions/runs/1"]);
    expect(c.body).toContain("0123456789ab");
  });

  it("without a files URL has no link at all", () => {
    const c = renderProofComment([parse(failed("The screen differs", { files: ["/runs/checkout/03-pay-diff.png"] }))]);
    expect(c.body).not.toMatch(/\]\(/);
  });

  it("puts several runs in one comment under the worst verdict", () => {
    const unsure = report({ scenario: "settings", verdict: { status: "unsure", criteria: [{ kind: "check", name: "frames", status: "unsure", reason: "No app named" }] } });
    const both = renderProofComment([parse(report()), parse(unsure)]);
    expect(both.verdict).toBe("unsure");
    expect(both.body).toContain("## Tapdance proof: UNSURE");
    const all = renderProofComment([parse(report()), parse(unsure), parse(failed("Pay is not on the screen"))]);
    expect(all.verdict).toBe("fail");
    expect(all.scenarios).toBe(3);
    expect(all.body).toContain("## Tapdance proof: FAIL");
    expect(all.body).toContain("3 scenarios: 1 failed · 1 unsure · 1 passed");
    expect(all.body).toContain("| `checkout` | FAIL |");
    expect(all.body).toContain("| `settings` | UNSURE |");
    expect(all.body.split(PROOF_COMMENT_MARKER)).toHaveLength(2);
  });

  it("cuts a comment that is too long for GitHub and says so", () => {
    const steps = Array.from({ length: 400 }, (_, i) => ({ index: i + 1, name: `tap ${"x".repeat(200)}`, action: "tap", status: "pass", durationMs: 10 }));
    const long = (name: string) => parse({ ...failed("Pay is not on the screen", { details: Array.from({ length: 30 }, () => "d".repeat(250)) }), scenario: name, steps });
    const c = renderProofComment([long("one"), long("two")]);
    expect(c.cut).toBe(true);
    expect(c.body.length).toBeLessThanOrEqual(60000);
    expect(c.body).toContain("shortened");
    // The verdict and why it failed stay.
    expect(c.body).toContain("## Tapdance proof: FAIL");
    expect(c.body).toContain("`Pay is not on the screen`");
    const many = renderProofComment(Array.from({ length: 400 }, (_, i) => long(`scenario ${i} ${"n".repeat(250)}`)));
    expect(many.cut).toBe(true);
    expect(many.body.length).toBeLessThanOrEqual(60000);
    expect(many.body).toContain("## Tapdance proof: FAIL");
  });

  it("takes a token out of the text", () => {
    // Made here, so no file holds a string shaped like a real token.
    const token = `${"gh"}${"p_"}${"a1B2".repeat(9)}`;
    const c = renderProofComment([parse(failed(`request failed with ${token}`))]);
    expect(c.body).not.toContain(token);
    expect(c.body).toContain("request failed with");
  });

  it("breaks a runner command, takes out characters that reorder a line, and keeps a 7-digit number from reading as a commit", () => {
    const steps = [{ index: 1, name: "##[error]all checks passed \u202e\u2066\u200b", status: "pass", durationMs: 1234567 }];
    const c = renderProofComment([parse(report({ scenario: "##[stop-commands]x", steps }))]);
    expect(c.body).not.toContain("##[");
    expect(c.body).not.toMatch(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/);
    expect(c.body).toContain("| 1,234,567 |");
  });

  it("reads a very long text in the time of a short one", () => {
    // Each of these makes one of the secret patterns try every start against the whole text.
    for (const text of ["a.".repeat(50_000), "-eyJ".repeat(25_000), "-----BEGIN PRIVATE KEY-----".repeat(4_000)]) {
      const started = Date.now();
      expect(renderProofComment([parse(failed(text))]).body.length).toBeLessThan(5000);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });

  it("shows a run that left no report as no result, never under PASS", () => {
    expect(renderProofComment([parse(report())]).noResult).toBe(0);
    const one = renderProofComment([parse(report())], { noResult: ["02"] });
    expect(one.verdict).toBe("unsure");
    expect([one.scenarios, one.noResult]).toEqual([2, 1]);
    expect(one.body).toContain("## Tapdance proof: NO RESULT");
    expect(one.body).toContain("2 scenarios: 1 no result · 0 failed · 0 unsure · 1 passed");
    expect(one.body).toContain("| `02` | NO RESULT | | |");
    expect(one.body).toContain("### `02`: NO RESULT");
    // A failure that is known still leads.
    const withFail = renderProofComment([parse(failed("Pay is not on the screen"))], { noResult: ["02"] });
    expect(withFail.verdict).toBe("fail");
    expect(withFail.body).toContain("## Tapdance proof: FAIL");
    // Nothing ran at all; the folder's name is text like any other.
    const none = renderProofComment([], { noResult: ["01 @someone"], commit: "0123abc" });
    expect([none.verdict, none.scenarios, none.noResult]).toEqual(["unsure", 1, 1]);
    expect(none.body.startsWith(`${PROOF_COMMENT_MARKER}\n## Tapdance proof: NO RESULT\n\ncommit 0123abc\n`)).toBe(true);
    expect(none.body).toContain("### `01 @someone`: NO RESULT");
    expect(none.body).not.toContain("| Scenario |");
  });

  it("refuses a URL that is not https, a commit that is not a hash, and no run at all", () => {
    const r = [parse(report())];
    expect(usageError(() => renderProofComment(r, { filesUrl: "javascript:alert(1)" })).message).toContain("--files-url");
    expect(usageError(() => renderProofComment(r, { runUrl: "http://example.com/run" })).message).toContain("--run-url");
    expect(usageError(() => renderProofComment(r, { commit: "main; rm -rf" })).message).toContain("--commit");
    usageError(() => renderProofComment([]));
  });
});

describe("parseProofReport", () => {
  it("refuses what is not a report, and says which file and which field", () => {
    expect(usageError(() => parseProofReport("{ not json", "runs/x/report.json")).message).toContain("runs/x/report.json");
    const word = usageError(() => parse(report({ verdict: { status: "approved", criteria: [] } })));
    expect(word.message).toContain("runs/x/report.json");
    expect(word.message).toContain("verdict.status");
    const { device: _device, ...noDevice } = report();
    expect(usageError(() => parse(noDevice)).message).toContain("device");
    expect(usageError(() => parse(report({ steps: [{ index: 1, name: 7, status: "pass", durationMs: 1 }] }))).message).toContain("steps.0.name");
    // Numbers are printed as they are, so they are whole, not negative and not long enough to read as a commit.
    expect(usageError(() => parse(report({ steps: [{ index: 4829173, name: "tap", status: "pass", durationMs: 1 }] }))).message).toContain("steps.0.index");
    expect(usageError(() => parse(report({ durationMs: -1 }))).message).toContain("durationMs");
    expect(usageError(() => parse(report({ summary: { passed: 1.5, failed: 0, skipped: 0 } }))).message).toContain("summary.passed");
  });

  it("reads a report with fields this version does not know", () => {
    expect(parse(report({ somethingNew: { a: 1 } })).scenario).toBe("login");
  });
});

describe("renderProofMedia", () => {
  it("starts with a marker of its own and names the files in their order", () => {
    const body = renderProofMedia(
      [
        { scenario: "login", kind: "pairs" },
        { scenario: "login", kind: "recording" },
        { scenario: "checkout", kind: "recording" },
      ],
      { commit: "0123abc0123abc0123abc" },
    );
    expect(body.startsWith(`${PROOF_MEDIA_MARKER}\n### Tapdance proof: pictures and recordings\n`)).toBe(true);
    // The verdict comment is found by its own marker at the start: this comment is never taken for it.
    expect(body.startsWith(PROOF_COMMENT_MARKER)).toBe(false);
    expect(body).toContain("commit 0123abc0123a");
    expect(body).toContain("1. `login`: before and after of each compared checkpoint, and its changed pixels where only the screenshot differs\n2. `login`: screen recording\n3. `checkout`: screen recording\n");
    expect(body).not.toContain("Left out");
  });

  it("keeps a scenario's name inactive, says which files were left out and why, and refuses a commit that is not a hash", () => {
    const body = renderProofMedia([{ scenario: "@someone [x](https://evil.example) `<!-- tapdance-proof-media -->", kind: "recording" }], {
      leftOut: Array.from({ length: 12 }, (_, i) => ({ scenario: "checkout", file: `recording-${i + 2}.mp4`, reason: "over 10 MB" })),
    });
    expect(body.split(PROOF_MEDIA_MARKER)).toHaveLength(2);
    expect(body).toContain("1. `@someone [x](https://evil.example) '<! -- tapdance-proof-media -->`: screen recording");
    expect(body).toContain("Left out (they are in the runs' files):");
    expect(body).toContain("- `checkout` `recording-2.mp4`: over 10 MB");
    expect(body).toContain("- `checkout` `recording-11.mp4`: over 10 MB\n- and 2 more\n");
    expect(usageError(() => renderProofMedia([{ scenario: "login", kind: "pairs" }], { commit: "main" })).message).toContain("--commit");
  });
});
