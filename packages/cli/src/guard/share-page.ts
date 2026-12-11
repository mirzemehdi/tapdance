import { VIEWER_DECODER_JS, VIEWER_FRAMES_JS } from "../viewer-page.js";

/**
 * The page behind a share link (`tapdance view --share`), served by the guard at `/view/`. View only:
 * it decodes the lease stream with the viewer's own decoder and has no input of any kind. Three static
 * files and no secret: the link's secret stays in the URL fragment until the person presses the button.
 * The guard's Content-Security-Policy allows no inline script or style, so each lives in its own file.
 */
export const SHARE_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Tapdance live view</title>
<link rel="stylesheet" href="/view/view.css">
</head>
<body>
<p id="notice" class="notice" role="note">This is a test device. Do not type real passwords unless you own it.</p>
<main>
  <p id="banner" class="banner" role="status">Checking this link…</p>
  <button id="open" class="primary" type="button" hidden>Open live view</button>
  <canvas id="screen" width="390" height="844" aria-label="Live device screen, view only" hidden></canvas>
  <p id="stats" class="muted" aria-live="off"></p>
  <button id="leave" type="button" hidden>Leave</button>
</main>
<script src="/view/view.js"></script>
</body>
</html>
`;

/** The viewer's colours and type, so both pages read as one product. */
export const SHARE_PAGE_CSS = `:root { --bg:#f6f5f2; --fg:#1d1c1a; --muted:#6b675f; --line:#d9d5cc; --accent:#0b6e4f; --on-accent:#ffffff; --warn:#8a5100; --panel:#fffefb; --notice-bg:#fff3d6; --notice-fg:#4a2c00; }
@media (prefers-color-scheme: dark) { :root { --bg:#141413; --fg:#ecebe7; --muted:#a29e94; --line:#34322e; --accent:#4fc39a; --on-accent:#0c1f18; --warn:#e3a443; --panel:#1c1b19; --notice-bg:#3a2a08; --notice-fg:#ffe2a8; } }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.45 ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif; }
.notice { position:sticky; top:0; z-index:1; margin:0; padding:10px 16px; background:var(--notice-bg); color:var(--notice-fg); border-bottom:1px solid var(--line); font-weight:600; text-align:center; }
main { display:flex; flex-direction:column; align-items:center; gap:12px; max-width:520px; margin:0 auto; padding:24px 16px; }
canvas { max-height:72vh; max-width:100%; border-radius:18px; background:#000; box-shadow:0 0 0 1px var(--line); }
.banner { width:100%; margin:0; padding:8px 12px; border-radius:8px; border:1px solid var(--line); background:var(--panel); font-size:14px; }
.banner.human { border-color:var(--warn); color:var(--warn); }
button { font:inherit; min-height:44px; padding:8px 16px; border-radius:8px; border:1px solid var(--line); background:var(--panel); color:var(--fg); cursor:pointer; }
button:hover { border-color:var(--fg); }
button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
button:disabled { opacity:.6; cursor:default; }
button.primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent); font-weight:600; }
.muted { margin:0; min-height:1.45em; color:var(--muted); font-size:13px; }
`;

/**
 * The page's script. Everything shown comes through `textContent`: the stream's own fields (its size,
 * codec and the reason a lease ended) are data from the device's host, never markup.
 */
export const SHARE_PAGE_JS = `"use strict";
const TAG = { description: 1, keyframe: 2, delta: 3, seed: 4, meta: 5, alive: 6, ended: 7 };
const canvas = document.getElementById("screen");
const ctx = canvas.getContext("2d");
const banner = document.getElementById("banner");
const statsLine = document.getElementById("stats");
const openButton = document.getElementById("open");
const leaveButton = document.getElementById("leave");
let decoder, meta, configured = false, waitingKey = true, frames = 0;
// Set once the view is over (ended, left, link not valid): the last message stays.
let over = false;
let reader;

function setBanner(text, cls) { if (over) return; banner.textContent = text; banner.className = "banner" + (cls ? " " + cls : ""); }
// The last state of the page: says why, hides the screen and both buttons, stops the stream.
function finish(text) {
  if (text) setBanner(text, "human");
  over = true;
  canvas.hidden = true; openButton.hidden = true; leaveButton.hidden = true; statsLine.textContent = "";
  if (reader) reader.cancel().catch(() => undefined);
}

${VIEWER_DECODER_JS}
const stats = { bytes: 0, frames: 0, since: performance.now() };
setInterval(() => {
  const secs = (performance.now() - stats.since) / 1000;
  if (over || !meta || secs <= 0) return;
  statsLine.textContent = "Stream: " + meta.width + "×" + meta.height + " " + meta.codec + ", " + (stats.frames / secs).toFixed(1) + " fps, " + Math.round((stats.bytes * 8) / 1000 / secs) + " kbit/s";
  stats.bytes = 0; stats.frames = 0; stats.since = performance.now();
}, 2000);
${VIEWER_FRAMES_JS}

// Frames the last connection carried. Kept outside it, so a connection that breaks after showing
// video still counts as one that worked.
let seen = 0;
// One id for this page load. The guard gives a session's one stream to the newest page load that asks:
// a reload, or a reconnect after a connection that died, gets in, and an older tab is told to stop.
const pageId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
// Which link this page shows, by the id the guard gives it (the id opens nothing). A browser keeps one
// session for this host: a link opened in another tab takes its place, and this page then stops.
let shareId;
async function sameLink(res) {
  const info = await res.json().catch(() => null);
  const id = info && typeof info.share === "string" ? info.share : "";
  if (shareId === undefined) shareId = id;
  return id === shareId;
}
// One connection to the stream; resolves when it ends. "busy": this session already has a stream.
async function streamOnce() {
  seen = 0;
  const res = await fetch("/view/stream", { cache: "no-store", headers: { "X-View-Page": pageId } });
  if (res.status === 409) return "busy";
  // A short wait is the guard asking this page to try again; a long one means the device is full.
  const wait = Number(res.headers.get("Retry-After"));
  if (res.status === 429 && !(wait > 0 && wait <= 2)) { finish("This device already has as many viewers as it allows. Try again later."); return ""; }
  if (!res.ok) return "";
  reader = res.body.getReader();
  let buf = new Uint8Array(0);
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    stats.bytes += value.length;
    const merged = new Uint8Array(buf.length + value.length); merged.set(buf); merged.set(value, buf.length); buf = merged;
    let off = 0; const view = new DataView(buf.buffer);
    while (buf.length - off >= 5) {
      const len = view.getUint32(off);
      if (buf.length - off - 4 < len) break;
      const tag = buf[off + 4];
      onFrame(tag, buf.subarray(off + 5, off + 4 + len));
      seen += 1;
      // The host says the lease is over: keep its message.
      if (tag === TAG.ended) { finish(""); return ""; }
      off += 4 + len;
    }
    buf = buf.slice(off);
  }
  return "";
}

async function live() {
  canvas.hidden = false; leaveButton.hidden = false;
  let failures = 0, busy = 0, sure = true;
  while (!over) {
    // A stream is asked for only after the last status answer said the session is still this link's.
    if (sure) {
      setBanner("Live, view only: you can watch this device, not control it.");
      const state = await streamOnce().catch(() => "");
      if (over) return;
      if (state === "busy") {
        // A newer page load has the stream. One more try, then say so.
        busy += 1;
        if (busy > 1) { finish("This link is already open in another tab."); return; }
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      busy = 0;
    }
    const status = await fetch("/view/api/status", { cache: "no-store" }).catch(() => null);
    if (status && (status.status === 401 || status.status === 403)) { finish("The live view ended: the device was released, or the link expired or was stopped."); return; }
    sure = !!(status && status.ok);
    if (sure && !(await sameLink(status))) { finish("This tab stopped: another live view was opened in this browser. To watch this device again, ask for a new link."); return; }
    failures = seen > 0 ? 0 : failures + 1;
    seen = 0;
    if (failures >= 5) { finish("The live view stopped: the stream is not available. Reload the page to try again."); return; }
    setBanner("Reconnecting…", "human");
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function start() {
  if (!window.isSecureContext || typeof VideoDecoder === "undefined") {
    finish("This browser cannot show the live view. Open the link in a current Chrome, Edge, Safari or Firefox.");
    return;
  }
  const m = /^#s=([A-Za-z0-9_-]{20,100})$/.exec(location.hash);
  if (!m) {
    // No secret in the address: a reload of a page that is already open. Its session is in a cookie
    // this script cannot read. A link with a secret is always opened as that link, never as an
    // earlier link's session.
    const probe = await fetch("/view/api/status", { cache: "no-store" }).catch(() => null);
    if (probe && probe.ok) { history.replaceState(null, "", "/view/"); await sameLink(probe); live(); return; }
    finish("This link is no longer valid. Ask for a new one.");
    return;
  }
  setBanner("Someone shared a live view of a test device with you. Press the button to watch it.");
  openButton.hidden = false;
  // The link's secret leaves the address bar only when a person presses the button.
  openButton.addEventListener("click", async () => {
    openButton.disabled = true;
    const r = await fetch("/view/api/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ s: m[1] }) }).catch(() => null);
    if (!r || r.status === 429) {
      openButton.disabled = false;
      setBanner(r ? "Too many attempts. Wait a minute, then press the button again." : "Could not reach the host. Check your connection, then press the button again.", "human");
      return;
    }
    history.replaceState(null, "", "/view/");
    if (!r.ok) {
      const refusal = await r.json().catch(() => null);
      finish(refusal && refusal.code === "spent" ? "This link has already been opened in the number of browsers it allows. Ask for a new one." : "This link is no longer valid. Ask for a new one.");
      return;
    }
    openButton.hidden = true;
    await sameLink(r);
    live();
  });
}

leaveButton.addEventListener("click", async () => {
  // Said first: the stream closing behind it must not put another message in its place.
  finish("You left the live view. To watch again, ask for a new link.");
  await fetch("/view/api/logout", { method: "POST" }).catch(() => undefined);
});

start().catch(() => finish("The live view could not start. Reload the page to try again."));
`;
