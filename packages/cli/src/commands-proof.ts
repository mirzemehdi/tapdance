import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Command } from "commander";
import { ERROR_CODES, parseProofReport, renderProofComment, TapdanceError, type ProofReport } from "@tapdance/sdk";
import { output, type GlobalOptions } from "./context.js";

/** A report of a long run is some hundred kilobytes; a larger file is not read. */
const MAX_REPORT_BYTES = 2_000_000;

export function registerProofCommands(program: Command, globals: () => GlobalOptions): void {
  const proof = program.command("proof").description("Put the proof of finished runs where a person reads it");

  proof
    .command("comment")
    .description(
      "Write the verdict of one or more `tapdance run` folders as one pull request comment, in Markdown. Reads each folder's report.json as data: text from a report cannot add a link, a mention or markup to the comment. Needs no device and posts nothing",
    )
    .argument("<run-folder...>", "folders `tapdance run` wrote, each holding a report.json")
    .option("--files-url <url>", "an https link to where the runs' files can be downloaded; the comment's only link to them")
    .option("--run-url <url>", "an https link to the workflow run that made the reports")
    .option("--commit <sha>", "the commit the scenarios ran on")
    .option("--out <file>", "write the comment to this file instead of printing it")
    .option("--fail-on <verdict>", "exit with code 12 when the worst verdict is this bad: `fail`, `unsure` (unsure or fail) or `never`", "never")
    .option("--allow-missing", "show a run folder that has no report.json as `no result` instead of refusing it. The comment is then never a pass, and `--fail-on fail` exits with code 12 too")
    .action(async (folders: string[], o: { filesUrl?: string; runUrl?: string; commit?: string; out?: string; failOn: string; allowMissing?: boolean }) => {
      const out = output(globals());
      try {
        if (!["fail", "unsure", "never"].includes(o.failOn)) throw new TapdanceError("USAGE", "--fail-on must be fail, unsure or never");
        const reports: ProofReport[] = [];
        const noResult: string[] = [];
        for (const folder of folders) {
          const file = join(folder, "report.json");
          const size = await stat(file).then(
            (s) => s.size,
            (error: NodeJS.ErrnoException) => {
              if (o.allowMissing && error.code === "ENOENT") return undefined;
              throw new TapdanceError("USAGE", `Cannot read ${file}: ${error.code ?? error.message}`, { hint: "Name the folder a `tapdance run` wrote (its --out)." });
            },
          );
          if (size === undefined) {
            noResult.push(basename(folder));
            continue;
          }
          if (size > MAX_REPORT_BYTES) throw new TapdanceError("USAGE", `${file} is over 2 MB, more than a report of \`tapdance run\` holds, so it is not read`);
          reports.push(parseProofReport(await readFile(file, "utf8"), file));
        }
        const comment = renderProofComment(reports, { filesUrl: o.filesUrl, runUrl: o.runUrl, commit: o.commit, noResult });
        // Printed as it is: each text in it had its secrets taken out before it was wrapped as code, and
        // taking them out of the whole comment again could take a closing code mark with them.
        if (o.out === undefined) out.secretResult(comment, () => comment.body.trimEnd());
        else {
          await writeFile(o.out, comment.body);
          const { body: _body, ...rest } = comment;
          out.result({ ...rest, file: o.out }, () => `Wrote ${o.out}: ${comment.verdict.toUpperCase()}, ${comment.scenarios} scenario${comment.scenarios === 1 ? "" : "s"}${comment.noResult ? `, ${comment.noResult} with no result` : ""}${comment.cut ? ", shortened to fit" : ""}`);
        }
        if (o.failOn === "unsure" ? comment.verdict !== "pass" : o.failOn === "fail" && (comment.verdict === "fail" || comment.noResult > 0)) process.exitCode = ERROR_CODES.SCENARIO_FAILED;
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });
}
