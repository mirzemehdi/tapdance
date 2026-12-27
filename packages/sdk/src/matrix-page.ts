import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { downscalePng } from "./image.js";
import { MATRIX_VARIANTS, type MatrixReport, type MatrixRestoredSetting, type MatrixVariant } from "./matrix.js";
import { PAGE_IMAGE_LONG_SIDE, SPRITE, STYLE, WORD, chip, esc, figure, glyph, type ProofImage } from "./proof-page.js";

/**
 * matrix.html: a screen matrix as one page a person opens from disk. It uses the proof page's tokens
 * and style, so the two read as one system in light and dark; only the grid's rules are added. The
 * screenshots are inside it (scaled down), every string from the runs is escaped, and it loads
 * nothing from a network.
 */

/** The grid: two columns, the variants in the order they ran (with the default variants: columns the default and the largest text size, rows light and dark). */
const GRID_STYLE = `
.mx { display:grid; grid-template-columns:repeat(2, minmax(0,240px)); gap:16px; align-items:end; margin-top:12px; }
.note { margin-top:12px; }
`;

const title = (v: MatrixVariant) =>
  `${v.appearance === "dark" ? "Dark" : "Light"}, ${v.name.endsWith("-largest") ? "largest" : "default"} text size${v.orientation ? ", landscape" : ""}${v.animations ? ", animations off" : ""}${v.highContrast ? ", high contrast" : ""}${v.language ? `, ${v.language === "ar" ? "Arabic" : "German"}` : ""}`;

/** A variant's title, with its device when it ran on one of its own. */
const titleOn = (v: MatrixVariant, platform: MatrixReport["device"]["platform"]) =>
  `${title(v)}${v.device ? `, on ${v.device.model ?? "the host's own choice of model"}${v.device.osVersion ? ` (${platform === "ios" ? "iOS" : "Android API"} ${v.device.osVersion})` : ""}` : ""}`;

/**
 * A variant's last screen for the page: scaled down and inlined, linked to the full-size file in the
 * variant's folder. Not the proof page's `pageImage`: that one takes a scenario report and names the
 * file relative to the run's folder, and this page is one folder above it.
 */
async function pageImage(v: MatrixVariant): Promise<ProofImage | undefined> {
  if (!v.screenshot) return undefined;
  try {
    const scaled = downscalePng(await readFile(v.screenshot), PAGE_IMAGE_LONG_SIDE);
    return { src: `data:image/png;base64,${scaled.png.toString("base64")}`, width: scaled.width, height: scaled.height, file: `${v.name}/${basename(v.screenshot)}` };
  } catch {
    return undefined;
  }
}

const putBack = (what: string, s: MatrixRestoredSetting, read = "read before the first run") =>
  `${what} ${s.done ? "put back to" : "could not be put back to"} <code>${esc(s.value)}</code> (${s.source === "read" ? read : "assumed: it could not be read"}).`;

export async function renderMatrixHtml(report: MatrixReport): Promise<string> {
  const status = report.status;
  // The variants run when none are named, or the first of them when the matrix stopped early.
  const fixed = report.variants.every((v, i) => v.name === MATRIX_VARIANTS[i]?.name);
  const count = (s: MatrixVariant["verdictStatus"]) => report.variants.filter((v) => v.verdictStatus === s).length;
  // The variants that ran on a device of their own: each picture is named with its device.
  const own = report.variants.filter((v) => v.device);
  const named = (v: MatrixVariant) => titleOn(v, report.device.platform);
  const images = await Promise.all(report.variants.map(pageImage));
  const grid = report.variants.map((v, i) => figure(named(v), `The last screen of the run: ${named(v)}`, images[i], "No screenshot")).join("");
  const variants = report.variants
    .map(
      (v) =>
        `<div class="check"><code>${esc(v.name)}</code>${chip(v.verdictStatus)}<div class="what"><p>${esc(named(v))} (<code>${esc(v.textSize)}</code>). ${v.error ? `No run: ${esc(v.error.code)}: ${esc(v.error.message)}${v.error.hint ? ` ${esc(v.error.hint)}` : ""}` : `<a href="${esc(v.name)}/proof.html">proof.html</a>`}</p>${v.note ? `<p>${esc(v.note)}</p>` : ""}${v.device?.leased && !v.device.released ? "<p>Its device could not be released.</p>" : ""}</div></div>`,
    )
    .join("");
  const flags = report.flags
    .map((f) => `<div class="check"><code>${esc(f.identifier ?? "no id")}</code>${chip("info")}<div class="what"><p><b>${esc(f.label)}</b></p><p>${esc(f.reason)} Seen in ${esc(f.variants.join(", "))}.</p></div></div>`)
    .join("");
  const meta: Array<[string, string]> = [
    ["Device", `${esc(report.device.model)}, ${report.device.platform === "ios" ? "iOS" : "Android API"} ${esc(report.device.osVersion)}`],
    ["Started", `${esc(report.startedAt.slice(0, 16).replace("T", " "))} UTC`],
    ["Took", `${(report.durationMs / 1000).toFixed(1)} s`],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${WORD[status]}: ${esc(report.scenario)}, screen matrix</title>
<style>${STYLE}${GRID_STYLE}</style>
</head>
<body>
${SPRITE}
<nav class="skip" aria-label="Sections"><a href="#screens">Screens</a><a href="#variants">Variants</a><a href="#clipped">May be clipped</a></nav>
<main>
<header class="verdict">
<div class="verdict-top"><span class="badge b-${status}">${glyph(status)}${WORD[status]}</span><h1>${esc(report.scenario)}</h1></div>
<p class="why">Screen matrix: one scenario run ${report.variants.length} times${own.length ? `, once per variant, ${own.length} of them on a device of ${own.length === 1 ? "its" : "their"} own` : ` on one device, ${fixed ? "in light and dark, each at the default and the largest text size" : "once per variant"}`}. ${count("fail")} failed, ${count("unsure")} unsure, ${count("pass")} passed.</p>
${report.error ? `<ul><li>${chip("fail")}<p><b>Stopped at variant ${esc(report.error.variant)}.</b> ${esc(report.error.code)}: ${esc(report.error.message)}${report.error.hint ? ` ${esc(report.error.hint)}` : ""}${report.notRun?.length ? ` Not run: ${report.notRun.map((name) => `<code>${esc(name)}</code>`).join(", ")}.` : ""}</p></li></ul>` : ""}
<dl>${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
</header>
<section id="screens"><h2>Screens</h2>
<p class="meta">The last screen of each run. ${fixed ? "Rows: light, dark. Columns: default, largest text size." : "Two to a row, in the order the variants ran."}${own.length ? " Screens of different devices are side by side and are not compared." : ""}</p>
<div class="mx">${grid}</div>
</section>
<section id="variants"><h2>Variants</h2>${variants}</section>
<section id="clipped"><h2>May be clipped</h2>
${flags || "<p>No text was flagged.</p>"}
<p class="meta note">A note to look at, not a failure, read from the UI trees: a text whose height did not grow at the largest text size${own.length ? " on the scenario's device" : ""} (it may be cut off, or it does not follow the text size), or that reaches outside its parent. It can be wrong for a text whose box keeps its height with room to spare: a minimum height, a row that fills its parent, a tab or toolbar label. A one-line text that ends in an ellipsis grows with the font and is not flagged.</p>
</section>
<section id="settings"><h2>Settings put back</h2>
<p>${putBack("Text size", report.restored.textSize)} ${putBack("Appearance", report.restored.appearance)}${report.restored.orientation ? ` ${putBack("Orientation", report.restored.orientation)}` : ""}${report.restored.animations ? ` ${putBack("Animations", report.restored.animations)}` : ""}${report.restored.highContrast ? ` ${putBack("High contrast", report.restored.highContrast)}` : ""}${report.restored.language ? ` ${report.device.platform === "ios" ? putBack("Language", report.restored.language) : `The app's own language ${report.restored.language.done ? "was cleared: the app follows the device's language again" : "could not be cleared"}.`}` : ""}</p>${own.filter((v) => v.restored).map((v) => `\n<p>The device of <code>${esc(v.name)}</code>${v.device!.model ? ` (${esc(v.device!.model)})` : ""}: ${putBack("Text size", v.restored!.textSize, "read before its run")} ${putBack("Appearance", v.restored!.appearance, "read before its run")}</p>`).join("")}
</section>
<footer>
<p>Run by Tapdance from a scenario file, once per variant. A replay repeats the steps; it does not restore app data, accounts, network, location or time.</p>
<p class="links"><a href="matrix.json">matrix.json</a><a href="matrix.png">matrix.png</a></p>
</footer>
</main>
</body>
</html>
`;
}
