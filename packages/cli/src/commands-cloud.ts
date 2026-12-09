import type { Command } from "commander";
import { cloudUrl, credentialsPath, loadCredentials, saveCredentials, TapdanceError } from "@tapdance/sdk";
import { readSecret, tokenOrigin } from "./commands-setup.js";
import { output, type GlobalOptions } from "./context.js";
import { bold, green } from "./output.js";

/** What `GET /me` answers (API contract v1); only the fields `login` shows. */
interface Me {
  account: { id?: string; email?: string };
  balance_cents: number;
  currency: string;
  low_balance?: boolean;
  top_up_url?: string;
}

/** The API base URL, refused when a key sent there would cross the internet in clear. */
function checkedCloudUrl(): string {
  const url = cloudUrl();
  try {
    tokenOrigin(url);
  } catch (error) {
    throw new TapdanceError("USAGE", `TAPDANCE_CLOUD_URL is not usable: ${(error as Error).message}`, {
      hint: "Unset TAPDANCE_CLOUD_URL to use Tapdance Cloud, or set an https:// URL.",
    });
  }
  return url;
}

/** Checks the key with `GET /me` and returns the account, or a TapdanceError a person can act on. */
async function fetchMe(url: string, apiKey: string): Promise<Me> {
  let res: Response;
  try {
    res = await fetch(`${url}/me`, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new TapdanceError("PROVIDER_UNREACHABLE", `Could not reach Tapdance Cloud at ${url}: ${(error as Error).message}`, {
      hint: "Check this computer's network connection and try again.",
    });
  }
  const body = (await res.json().catch(() => undefined)) as { error?: { code?: unknown; message?: unknown; retry_after_s?: unknown } } & Partial<Me> | undefined;
  if (res.ok) {
    if (body && typeof body.account === "object" && body.account !== null && Number.isInteger(body.balance_cents) && typeof body.currency === "string") return body as Me;
    throw new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud answered GET /me with something unexpected (HTTP ${res.status})`, { hint: "Try again in a minute." });
  }
  const code = typeof body?.error?.code === "string" ? body.error.code : undefined;
  const message = typeof body?.error?.message === "string" ? body.error.message : `HTTP ${res.status}`;
  if (res.status === 401) {
    throw new TapdanceError("AUTH_FAILED", "Tapdance Cloud did not accept this API key: it is wrong or was revoked", {
      hint: "Copy the key again from your Tapdance Cloud account, or make a new one there, then run `tapdance login`.",
    });
  }
  if (code === "cloud_disabled") throw new TapdanceError("NOT_SUPPORTED", "Tapdance Cloud is not open yet", { hint: "Run phones on your own machines meanwhile: `tapdance machine create`." });
  if (code === "account_suspended") throw new TapdanceError("FORBIDDEN", `Tapdance Cloud: ${message}`, { hint: "Contact Tapdance Cloud support." });
  const retryAfter = typeof body?.error?.retry_after_s === "number" ? body.error.retry_after_s : undefined;
  throw new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud answered HTTP ${res.status}: ${message}`, {
    hint:
      retryAfter !== undefined
        ? `Wait ${retryAfter} s and run \`tapdance login\` again.`
        : res.status === 429 || res.status >= 500
          ? "Try again in a minute."
          : "Check that TAPDANCE_CLOUD_URL, if set, points at the Tapdance Cloud API.",
    retryable: res.status === 429 || res.status >= 500,
    ...(retryAfter !== undefined ? { retryAfterMs: retryAfter * 1000 } : {}),
  });
}

export function registerCloudCommands(program: Command, globals: () => GlobalOptions): void {
  program
    .command("login")
    .description("Sign in to Tapdance Cloud: check an API key with the service and save it in ~/.tapdance/credentials.json (mode 600). Prompts with hidden input; TAPDANCE_API_KEY is used when set")
    .option("--key-stdin", "read the API key from stdin instead of prompting")
    .action(async (o: { keyStdin?: boolean }) => {
      const out = output(globals());
      try {
        const url = checkedCloudUrl();
        const fromEnv = process.env["TAPDANCE_API_KEY"];
        let apiKey: string;
        if (o.keyStdin || (!fromEnv && process.stdin.isTTY)) apiKey = await readSecret("Tapdance Cloud API key (input hidden):");
        else if (fromEnv) apiKey = fromEnv.trim();
        else {
          throw new TapdanceError("USAGE", "No API key given and no terminal to ask for one", {
            hint: "Pipe the key in with `tapdance login --key-stdin`, or set TAPDANCE_API_KEY.",
          });
        }
        if (!apiKey) throw new TapdanceError("USAGE", "No API key given", { hint: "Copy the key from your Tapdance Cloud account and run `tapdance login` again." });
        if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new TapdanceError("USAGE", "That does not look like a Tapdance Cloud API key", { hint: "Copy the whole key from your Tapdance Cloud account, with nothing around it." });
        out.progress(`Checking the key with ${url}`);
        const me = await fetchMe(url, apiKey);
        const file = await saveCredentials({ cloud: { apiKey, url } });
        const who = me.account.email ?? me.account.id ?? "your account";
        const balance = `${(me.balance_cents / 100).toFixed(2)} ${me.currency}`;
        if (me.low_balance) out.warn(`Your Tapdance Cloud balance is low${me.top_up_url ? `: top up at ${me.top_up_url}` : ""}.`);
        out.result(
          { account: me.account, balanceCents: me.balance_cents, currency: me.currency, lowBalance: me.low_balance === true, ...(me.top_up_url ? { topUpUrl: me.top_up_url } : {}), url, saved: file },
          () => [bold(green(`Logged in to Tapdance Cloud as ${who}.`)), `  balance: ${balance}`, `  key saved in ${file} (mode 600)`].join("\n"),
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  program
    .command("logout")
    .description("Remove the saved Tapdance Cloud API key from this computer")
    .action(async () => {
      const out = output(globals());
      try {
        // Only the saved key counts here: TAPDANCE_API_KEY is the environment's, not ours to remove.
        const { credentials } = await loadCredentials({ ...process.env, TAPDANCE_API_KEY: "" });
        const removed = credentials.cloud !== undefined;
        if (removed) await saveCredentials({ cloud: undefined });
        if (process.env["TAPDANCE_API_KEY"]) out.warn("TAPDANCE_API_KEY is still set: commands keep using it until you unset it.");
        out.result({ removed, credentials: credentialsPath() }, () =>
          removed
            ? "Removed the Tapdance Cloud API key from this computer. The key itself still works until you revoke it in your Tapdance Cloud account."
            : "No Tapdance Cloud API key is saved on this computer.",
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });
}
