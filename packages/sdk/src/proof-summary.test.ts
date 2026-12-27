// Pure functions on text: no device, no provider, no network. The reports are written here by hand, in the shape `tapdance run` and `tapdance matrix` write.
import { describe, expect, it } from "vitest";
import { TapdanceError } from "@tapdance/core";
import { parseProofMatrix, parseProofReport } from "./proof-comment.js";
import { proofSummary, renderSummaryHtml, renderSummaryMessage } from "./proof-summary.js";

type Json = Record<string, unknown>;

/** A report.json of a run with this verdict; `steps` replaces its one passed step. */
function run(scenario: string, verdict: "pass" | "fail" | "unsure", steps?: Json[], model = "Pixel 8") {
  const report = {
    scenario,
    durationMs: 12340,
    device: { platform: "android", model, osVersion: "34" },
    summary: { passed: 1, failed: 0, skipped: 0 },
    steps: steps ?? [{ index: 1, name: "launch_app", status: "pass", durationMs: 900 }],
    checks: [],
    verdict: { status: verdict, criteria: [{ kind: "step", name: "1 launch_app", status: verdict, reason: "As the step says" }] },
  };
  return parseProofReport(JSON.stringify(report), "runs/x/report.json");
}

/** A matrix.json of a screen matrix with these variants. */
function matrix(scenario: string, status: "pass" | "fail" | "unsure", variants: string[], error?: Json) {
  const report = {
    scenario,
    status,
    ...(error ? { error } : {}),
    durationMs: 40000,
    device: { platform: "ios", model: "iPhone 16", osVersion: "18.2" },
    variants: variants.map((name) => ({ name, verdictStatus: "pass" })),
  };
  return parseProofMatrix(JSON.stringify(report), "runs/m/matrix.json");
}

const stoppedSteps = [
  { index: 1, name: "launch_app", status: "pass", durationMs: 900 },
  { index: 2, name: "tap Pay", status: "fail", durationMs: 400, error: { code: "TIMEOUT", message: "The step did not finish within 5000 ms" } },
  { index: 3, name: "checkpoint paid", status: "skipped", durationMs: 0 },
];

/** Five folders in the order a caller names them: a pass, a folder with no report, an unsure matrix, a failed run and a pass. */
const mixed = () =>
  proofSummary([
    { folder: "01", run: run("login", "pass") },
    { folder: "02" },
    { folder: "03", run: matrix("home", "unsure", ["light-default", "landscape"]) },
    { folder: "04", run: run("checkout", "fail", stoppedSteps) },
    { folder: "05", run: run("settings", "pass") },
  ]);

describe("proofSummary", () => {
  it("has a row per folder, the worst verdict first, and one verdict for all of them", () => {
    const s = mixed();
    expect(s.verdict).toBe("fail");
    // Failed, then no report, then unsure, then passed; the passed ones in the order they were named.
    expect(s.runs.map((r) => r.folder)).toEqual(["04", "02", "03", "01", "05"]);
    expect(s.runs[0]).toEqual({ folder: "04", name: "checkout", verdict: "fail", device: "Pixel 8 (Android API 34)", durationMs: 12340, ended: "timed-out", step: 2 });
    // A run that left no report is a row, by its folder's name, and says so.
    expect(s.runs[1]).toEqual({ folder: "02", name: "02", ended: "no-report" });
    // A screen matrix is one row: its variants are the settings it ran with.
    expect(s.runs[2]).toEqual({ folder: "03", name: "home", verdict: "unsure", device: "iPhone 16 (iOS 18.2)", durationMs: 40000, variants: ["light-default", "landscape"], ended: "finished" });
    expect(s.runs[3]).toMatchObject({ folder: "01", name: "login", verdict: "pass", ended: "finished" });
  });

  it("gives the verdict the pull request comment gives: a failure leads, and a run with no report is never a pass", () => {
    const pass = { folder: "01", run: run("login", "pass") };
    expect(proofSummary([pass, { folder: "02", run: run("settings", "pass") }]).verdict).toBe("pass");
    expect(proofSummary([pass, { folder: "02", run: run("settings", "unsure") }]).verdict).toBe("unsure");
    // A run with no report and none failed: the verdict the page and the message show as NO RESULT.
    expect(proofSummary([pass, { folder: "02" }]).verdict).toBe("no-result");
    expect(proofSummary([{ folder: "02" }]).verdict).toBe("no-result");
    expect(proofSummary([pass, { folder: "02" }, { folder: "03", run: run("settings", "unsure") }]).verdict).toBe("no-result");
    expect(proofSummary([pass, { folder: "02" }, { folder: "03", run: matrix("home", "fail", ["light-default"], { code: "NO_CAPACITY", message: "No free device", variant: "dark-default" }) }])).toMatchObject({
      verdict: "fail",
      runs: [{ folder: "03", ended: "no-device", variant: "dark-default" }, { folder: "02" }, { folder: "01" }],
    });
  });

  it("keeps a text from a report on one line, without its secrets, and refuses no folder at all", () => {
    // Made here, so no file holds a string shaped like a real token.
    const token = `${"gh"}${"p_"}${"a1B2".repeat(9)}`;
    const s = proofSummary([{ folder: "01\n02", run: run(`pay\nwith ${token} \u202e${"x".repeat(400)}`, "pass") }]);
    expect(s.runs[0]!.folder).toBe("01 02");
    expect(s.runs[0]!.name).not.toContain(token);
    expect(s.runs[0]!.name).not.toMatch(/[\n\u202e]/);
    expect(s.runs[0]!.name.length).toBeLessThanOrEqual(300);
    // A cut inside an emoji leaves no half of it.
    const cut = proofSummary([{ folder: "01", run: run(`${"x".repeat(298)}\u{1F600}\u{1F600}`, "pass") }]).runs[0]!.name;
    expect(cut).toBe(`${"x".repeat(298)}…`);
    try {
      proofSummary([]);
      throw new Error("expected a USAGE error");
    } catch (error) {
      expect(error).toBeInstanceOf(TapdanceError);
      expect((error as TapdanceError).code).toBe("USAGE");
    }
  });
});

describe("renderSummaryHtml", () => {
  it("is one page with the verdict, the counts and a row per run in the summary's order", () => {
    const page = renderSummaryHtml(mixed());
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain("<title>FAIL: 5 runs</title>");
    expect(page).toContain('<span class="badge b-fail">');
    expect(page).toContain("5 runs: 1 failed, 1 no report, 1 unsure, 2 passed.");
    const rows = page.split("<tbody>")[1]!.split("</tbody>")[0]!.split("<tr>").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain("checkout");
    expect(rows[0]).toContain("<code>04</code>");
    expect(rows[0]).toContain("Pixel 8 (Android API 34)");
    expect(rows[0]).toContain("timed out at step 2");
    expect(rows[0]).toContain("chip s-fail");
    // The run that left no report is a row that says so, never a gap.
    expect(rows[1]).toContain("<code>02</code>");
    expect(rows[1]).toContain("No result");
    expect(rows[1]).toContain("no report");
    // The matrix names its variants; a run's folder records no settings.
    expect(rows[2]).toContain("<code>light-default</code>, <code>landscape</code>");
    expect(rows[2]).toContain("finished");
    expect(rows[3]).toContain("not recorded");
    // Nothing is loaded from a network, and the two files beside the page are linked.
    expect(page).not.toMatch(/(src|href)="https?:/);
    expect(page).toContain('<a href="summary.json">summary.json</a>');
    expect(page).toContain('<a href="summary-message.txt">summary-message.txt</a>');
  });

  it("says NO RESULT when a run left no report and none failed, and PASS only when every run passed", () => {
    const none = renderSummaryHtml(proofSummary([{ folder: "01", run: run("login", "pass") }, { folder: "02" }]));
    expect(none).toContain("<title>NO RESULT: 2 runs</title>");
    expect(none).toContain('<span class="badge b-unsure">');
    const pass = renderSummaryHtml(proofSummary([{ folder: "01", run: run("login", "pass") }]));
    expect(pass).toContain("<title>PASS: 1 run</title>");
    expect(pass).toContain("1 run: 0 failed, 0 unsure, 1 passed.");
  });

  it("escapes every text from a report", () => {
    const page = renderSummaryHtml(
      proofSummary([
        { folder: '<img src=x onerror="alert(1)">', run: run("<script>alert(1)</script>", "pass", undefined, "<u>Pixel</u>") },
        { folder: "02", run: matrix("home", "fail", ["<b>bold</b>"], { code: "TIMEOUT", message: "Late", variant: "<i>dark</i>" }) },
      ]),
    );
    expect(page).not.toContain("<script>alert");
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<b>bold</b>");
    expect(page).not.toContain("<i>dark</i>");
    expect(page).not.toContain("<u>Pixel</u>");
    expect(page).toContain("&lt;u&gt;Pixel&lt;/u&gt; (Android API 34)");
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).toContain("timed out at variant <code>&lt;i&gt;dark&lt;/i&gt;</code>");
  });
});

describe("renderSummaryMessage", () => {
  it("is plain text: the verdict word, the counts, and the runs that did not pass, worst first", () => {
    expect(renderSummaryMessage(mixed())).toBe(
      [
        "FAIL",
        "5 runs: 1 failed, 1 no report, 1 unsure, 2 passed",
        "FAIL: checkout, Pixel 8 (Android API 34), timed out at step 2",
        "NO RESULT: 02, no report",
        "UNSURE: home, iPhone 16 (iOS 18.2), finished",
        "",
      ].join("\n"),
    );
    expect(renderSummaryMessage(proofSummary([{ folder: "01", run: run("login", "pass") }]))).toBe("PASS\n1 run: 0 failed, 0 unsure, 1 passed\n");
    expect(renderSummaryMessage(proofSummary([{ folder: "01" }])).startsWith("NO RESULT\n1 run: 0 failed, 1 no report, 0 unsure, 0 passed\n")).toBe(true);
  });

  it("stays short with many runs and keeps a name from adding markup", () => {
    const many = proofSummary(Array.from({ length: 40 }, (_, i) => ({ folder: String(i), run: run(`**bold** [x](https://evil.example) ${"n".repeat(200)} ${i}`, "fail") })));
    const message = renderSummaryMessage(many);
    expect(message.length).toBeLessThan(700);
    expect(message).toContain("and 36 more that did not pass");
    expect(message).not.toContain("**");
    expect(message).not.toContain("](");
  });
});
