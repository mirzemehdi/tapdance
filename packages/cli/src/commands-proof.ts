import { copyFile, lstat, mkdir, open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import type { Command } from "commander";
import { ERROR_CODES, parseProofMatrix, parseProofReport, proofFindings, proofSummary, renderProofComment, renderProofMedia, renderSummaryHtml, renderSummaryMessage, TapdanceError, type ProofMatrix, type ProofMediaFile, type ProofReport } from "@tapdance/sdk";
import { output, type GlobalOptions } from "./context.js";

/** A report of a long run is some hundred kilobytes; a larger file is not read. */
const MAX_REPORT_BYTES = 2_000_000;
/** GitHub takes a picture of 10 MB in a comment, and a video of 10 MB on a free plan. */
const MAX_MEDIA_BYTES = 10_000_000;
/** How many files one comment shows. */
const MAX_MEDIA_FILES = 20;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Why a file of a run is not shown, or its size. The file may come from a pull request's code: only its kind and size are trusted, and only after this. */
async function mediaSize(path: string, kind: ProofMediaFile["kind"]): Promise<number | string> {
  const s = await lstat(path);
  if (!s.isFile()) return "not a plain file";
  if (s.size > MAX_MEDIA_BYTES) return "over 10 MB";
  const start = Buffer.alloc(12);
  const handle = await open(path, "r");
  try {
    await handle.read(start, 0, start.length, 0);
  } finally {
    await handle.close();
  }
  if (kind === "pairs") return start.subarray(0, 8).equals(PNG_START) ? s.size : "not a PNG picture";
  return start.toString("latin1", 4, 8) === "ftyp" ? s.size : "not an MP4 video";
}

/** What a folder holds: the report.json of a run, else the matrix.json of a screen matrix; nothing when it holds neither or is not there. */
async function readRun(folder: string): Promise<ProofReport | ProofMatrix | undefined> {
  for (const [name, command, parse] of [
    ["report.json", "tapdance run", parseProofReport],
    ["matrix.json", "tapdance matrix", parseProofMatrix],
  ] as const) {
    const file = join(folder, name);
    const size = await stat(file).then(
      (s) => s.size,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw new TapdanceError("USAGE", `Cannot read ${file}: ${error.code ?? error.message}`, { hint: "Name the folder a `tapdance run` wrote (its --out)." });
      },
    );
    if (size === undefined) continue;
    if (size > MAX_REPORT_BYTES) throw new TapdanceError("USAGE", `${file} is over 2 MB, more than a report of \`${command}\` holds, so it is not read`);
    return parse(await readFile(file, "utf8"), file);
  }
  return undefined;
}

/** For each path, its last parts, as few as tell it from the other paths: `run` alone, `a/run` and `b/run` when two folders are named `run`. */
function shortestUnique(paths: string[]): string[] {
  const parts = paths.map((p) => p.split(sep).filter(Boolean));
  const tail = (i: number, n: number) => parts[i]!.slice(-n).join("/");
  return paths.map((path, i) => {
    let n = 1;
    while (n < parts[i]!.length && parts.some((_, j) => j !== i && tail(j, n) === tail(i, n))) n += 1;
    return tail(i, n) || path;
  });
}

export function registerProofCommands(program: Command, globals: () => GlobalOptions): void {
  const proof = program.command("proof").description("Put the proof of finished runs where a person reads it");

  proof
    .command("comment")
    .description(
      "Write the verdict of one or more `tapdance run` folders as one pull request comment, in Markdown, with how each run ended. A `tapdance matrix` folder is one run with its variants. Reads each folder's report.json, or a matrix folder's matrix.json, as data: text from a report cannot add a link, a mention or markup to the comment. Needs no device and posts nothing",
    )
    .argument("<run-folder...>", "folders `tapdance run` wrote, each holding a report.json, or `tapdance matrix` wrote, each holding a matrix.json")
    .option("--files-url <url>", "an https link to where the runs' files can be downloaded; the comment's only link to them")
    .option("--run-url <url>", "an https link to the workflow run that made the reports")
    .option("--commit <sha>", "the commit the scenarios ran on")
    .option("--out <file>", "write the comment to this file instead of printing it")
    .option("--fail-on <verdict>", "exit with code 12 when the worst verdict is this bad: `fail`, `unsure` (unsure or fail) or `never`", "never")
    .option("--allow-missing", "show a run folder that has no report.json and no matrix.json as `no result` instead of refusing it. The comment is then never a pass, and `--fail-on fail` exits with code 12 too")
    .action(async (folders: string[], o: { filesUrl?: string; runUrl?: string; commit?: string; out?: string; failOn: string; allowMissing?: boolean }) => {
      const out = output(globals());
      try {
        if (!["fail", "unsure", "never"].includes(o.failOn)) throw new TapdanceError("USAGE", "--fail-on must be fail, unsure or never");
        const reports: Array<ProofReport | ProofMatrix> = [];
        const noResult: string[] = [];
        for (const folder of folders) {
          const run = await readRun(folder);
          if (run) reports.push(run);
          else if (o.allowMissing) noResult.push(basename(folder));
          else throw new TapdanceError("USAGE", `Cannot read ${join(folder, "report.json")}: ENOENT`, { hint: "Name the folder a `tapdance run` wrote (its --out)." });
        }
        const comment = renderProofComment(reports, { filesUrl: o.filesUrl, runUrl: o.runUrl, commit: o.commit, noResult });
        // Printed as it is: each text in it had its secrets taken out before it was wrapped as code, and
        // taking them out of the whole comment again could take a closing code mark with them.
        if (o.out === undefined) out.secretResult(comment, () => comment.body.trimEnd());
        else {
          await writeFile(o.out, comment.body);
          const { body: _body, ...rest } = comment;
          out.result({ ...rest, file: o.out }, () => `Wrote ${o.out}: ${comment.verdict !== "fail" && comment.noResult > 0 ? "NO RESULT" : comment.verdict.toUpperCase()}, ${comment.scenarios} scenario${comment.scenarios === 1 ? "" : "s"}${comment.noResult ? `, ${comment.noResult} with no result` : ""}${comment.cut ? ", shortened to fit" : ""}`);
        }
        if (o.failOn === "unsure" ? comment.verdict !== "pass" : o.failOn === "fail" && (comment.verdict === "fail" || comment.noResult > 0)) process.exitCode = ERROR_CODES.SCENARIO_FAILED;
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  proof
    .command("summary")
    .description(
      "Write one result for several finished runs: a row per `tapdance run` folder and per `tapdance matrix` folder, the worst verdict first, with the device, the variants of a matrix and how the run ended, and one verdict for all of them. A folder with no report is a row that says so, and the verdict is then never a pass. A run folder's findings.json is counted in its row: the findings Tapdance decided and the ones the agent claims, with evidence and without, and how many a replay reproduced; a finding changes no verdict. Writes summary.html (one page), summary.json (the same data) and summary-message.txt (a few lines of plain text for a chat). Reads each report as data. Needs no device and posts nothing",
    )
    .argument("<run-folder...>", "folders `tapdance run` wrote, each holding a report.json, or `tapdance matrix` wrote, each holding a matrix.json")
    .requiredOption("--out <folder>", "the folder to write the three files into")
    .action(async (folders: string[], o: { out: string }) => {
      const out = output(globals());
      try {
        // A folder named twice is one run, so one row.
        const paths = [...new Set(folders.map((folder) => resolve(folder)))];
        const names = shortestUnique(paths);
        const runs: Parameters<typeof proofSummary>[0] = [];
        for (const [i, path] of paths.entries()) {
          const run = await readRun(path);
          // A run's findings.json; a screen matrix's folder has none of its own.
          const findings = run && !("variants" in run) ? await proofFindings(path) : undefined;
          runs.push({ folder: names[i]!, ...(run ? { run } : {}), ...(findings ? { findings } : {}) });
        }
        const summary = proofSummary(runs);
        const message = renderSummaryMessage(summary);
        const files = { pagePath: join(o.out, "summary.html"), reportPath: join(o.out, "summary.json"), messagePath: join(o.out, "summary-message.txt") };
        await mkdir(o.out, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
          throw new TapdanceError("USAGE", `Cannot write into ${o.out}: ${error.code ?? error.message}`, { hint: "Name a folder with --out, a new one or one that is there: the three files are written into it." });
        });
        await writeFile(files.reportPath, `${JSON.stringify(summary, null, 2)}\n`);
        await writeFile(files.pagePath, renderSummaryHtml(summary));
        await writeFile(files.messagePath, message);
        const missing = summary.runs.filter((r) => !r.verdict).length;
        // The message's first line is the verdict word, NO RESULT when a run left no report and none failed.
        out.result({ ...summary, ...files }, () => `Wrote ${files.pagePath}: ${message.split("\n")[0]}, ${summary.runs.length} run${summary.runs.length === 1 ? "" : "s"}${missing ? `, ${missing} with no report` : ""}`);
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  proof
    .command("media")
    .description(
      "Copy the pictures and recordings of one or more `tapdance run` folders into a new folder, numbered in the order to attach them to a pull request comment, with the text that names them (media.md). Takes each run's proof-pairs.png and recordings by these names only, and only a plain file of at most 10 MB that starts as a PNG picture or an MP4 video; at most 20 files. Needs no device and posts nothing",
    )
    .argument("<run-folder...>", "folders `tapdance run` wrote, each holding a report.json")
    .requiredOption("--out <folder>", "the folder to write into: a new one, or an empty one")
    .option("--commit <sha>", "the commit the scenarios ran on")
    .option("--allow-missing", "pass over a run folder that has no report.json instead of refusing it")
    .action(async (folders: string[], o: { out: string; commit?: string; allowMissing?: boolean }) => {
      const out = output(globals());
      try {
        await mkdir(o.out, { recursive: true });
        if ((await readdir(o.out)).length) throw new TapdanceError("USAGE", `${o.out} is not empty`, { hint: "Name a new folder with --out: every file in it is taken for one to attach." });
        const files: Array<ProofMediaFile & { from: string; name: string; bytes: number }> = [];
        const leftOut: Array<{ scenario: string; file: string; reason: string }> = [];
        for (const folder of folders) {
          const file = join(folder, "report.json");
          const size = await stat(file).then(
            (s) => s.size,
            (error: NodeJS.ErrnoException) => {
              if (o.allowMissing && error.code === "ENOENT") return undefined;
              throw new TapdanceError("USAGE", `Cannot read ${file}: ${error.code ?? error.message}`, { hint: "Name the folder a `tapdance run` wrote (its --out)." });
            },
          );
          if (size === undefined) continue;
          if (size > MAX_REPORT_BYTES) throw new TapdanceError("USAGE", `${file} is over 2 MB, more than a report of \`tapdance run\` holds, so it is not read`);
          const { scenario } = parseProofReport(await readFile(file, "utf8"), file);
          // Only the names a run gives its own files: recording.mp4, then recording-2.mp4 and so on.
          const names = await readdir(folder);
          const recordings = names
            .flatMap((name) => {
              const n = /^recording(?:-([1-9]\d?))?\.mp4$/.exec(name);
              return n ? [{ name, n: Number(n[1] ?? 1) }] : [];
            })
            .sort((a, b) => a.n - b.n);
          const found = [...(names.includes("proof-pairs.png") ? [{ name: "proof-pairs.png", kind: "pairs" as const }] : []), ...recordings.map((r) => ({ name: r.name, kind: "recording" as const }))];
          for (const { name, kind } of found) {
            const bytes = files.length >= MAX_MEDIA_FILES ? `more than ${MAX_MEDIA_FILES} files` : await mediaSize(join(folder, name), kind);
            if (typeof bytes === "string") leftOut.push({ scenario, file: name, reason: bytes });
            else files.push({ scenario, kind, from: join(folder, name), name: `${String(files.length + 1).padStart(2, "0")}-${name}`, bytes });
          }
        }
        if (!files.length) {
          out.result({ files: [], leftOut }, () => `No picture or recording to show${leftOut.length ? `: ${leftOut.length} left out` : ""}`);
          return;
        }
        const body = join(o.out, "media.md");
        // The text first: a commit that is refused leaves no file behind.
        await writeFile(body, renderProofMedia(files, { commit: o.commit, leftOut }));
        for (const f of files) await copyFile(f.from, join(o.out, f.name));
        const shown = files.map((f) => ({ file: join(o.out, f.name), scenario: f.scenario, kind: f.kind, bytes: f.bytes }));
        out.result({ body, files: shown, leftOut }, () => `Wrote ${body}: ${files.length} file${files.length === 1 ? "" : "s"}${leftOut.length ? `, ${leftOut.length} left out` : ""}`);
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });
}
