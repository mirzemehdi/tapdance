import type { Command } from "commander";
import { CloudApi, cloudUrl, credentialsPath, loadConfig, loadCredentials, PROFILE_PROVIDER, saveCredentials, sendFeedback, SessionStore, tapdanceHome, TapdanceError, urlOrigin } from "@tapdance/sdk";
import { readSecret, tokenOrigin } from "./commands-setup.js";
import { open, output, type GlobalOptions } from "./context.js";
import { bold, green, type Output } from "./output.js";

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

/**
 * Before `logout` removes the guard token: releases this session's lease on the Tapdance Cloud machine
 * (which also stops its background keepalive), or forgets it here when the machine cannot be reached.
 * Says what happened, or undefined when the session holds no lease there.
 */
async function releaseCloudLease(opts: GlobalOptions, out: Output): Promise<string | undefined> {
  // A configuration that cannot be loaded leaves the lease alone: logout still removes the key.
  const t = await open(opts, out, { auto: false }).catch(() => undefined);
  if (!t) return undefined;
  try {
    const record = await t.current();
    if (t.resolved.config.provider !== "cloud" || !record || record.handle.provider === PROFILE_PROVIDER) return undefined;
    const { model, leaseId, expiresAt } = record.handle;
    const r: { released: boolean; unreachable?: boolean; message?: string } = await t.release().catch(() => ({ released: false, unreachable: true }));
    if (r.released) return `Released this session's lease on ${model} on the Tapdance Cloud machine.`;
    if (r.message) return r.message;
    if (r.unreachable) {
      await t.store.delete(t.sessionId, leaseId);
      return `Could not reach the Tapdance Cloud machine, so this computer forgot this session's lease on ${model}; it ends on its own at ${expiresAt}.`;
    }
    return `This session's lease on ${model} had already ended.`;
  } finally {
    await t.close().catch(() => undefined);
  }
}

export function registerCloudCommands(program: Command, globals: () => GlobalOptions): void {
  program
    .command("login")
    .description("Sign in to Tapdance Cloud: check an API key with the service and save it in ~/.tapdance/credentials.json (mode 600). Prompts with hidden input. A key in TAPDANCE_API_KEY is checked and used as it is, never saved")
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
        const me = await new CloudApi(url, apiKey, "run `tapdance login` again").me();
        // A key from the environment is used where it is: only one typed or piped in is written to disk.
        const file = !o.keyStdin && fromEnv ? undefined : await saveCredentials({ cloud: { apiKey, url } });
        const who = me.account.email ?? me.account.id ?? "your account";
        const balance = `${(me.balance_cents / 100).toFixed(2)} ${me.currency}`;
        if (me.low_balance) out.warn(`Your Tapdance Cloud balance is low${me.top_up_url ? `: top up at ${me.top_up_url}` : ""}.`);
        out.result(
          { account: me.account, balanceCents: me.balance_cents, currency: me.currency, lowBalance: me.low_balance === true, ...(me.top_up_url ? { topUpUrl: me.top_up_url } : {}), url, saved: file ?? false },
          () =>
            [
              bold(green(`Logged in to Tapdance Cloud as ${who}.`)),
              `  balance: ${balance}`,
              ...(file
                ? [`  key saved in ${file} (mode 600)`]
                : ["  using the key in TAPDANCE_API_KEY; nothing saved on this computer", "  To save a key here, unset TAPDANCE_API_KEY and run `tapdance login`, or pipe one in with `tapdance login --key-stdin`."]),
            ].join("\n"),
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  program
    .command("logout")
    .description("Release this session's lease on the Tapdance Cloud machine, then remove the saved Tapdance Cloud API key and this computer's guard token for that machine")
    .action(async () => {
      const out = output(globals());
      try {
        // Released with the guard token, so before it is removed: the lease would otherwise hold the device until it expires.
        const lease = await releaseCloudLease(globals(), out);
        // Under the cloud lease's lock, so a lease running meanwhile does not write the record back.
        const { removed, guardTokenRemoved } = await new SessionStore(tapdanceHome()).withLock("tapdance-cloud-android", async () => {
          // Only the saved key counts here: TAPDANCE_API_KEY is the environment's, not ours to remove.
          const { credentials } = await loadCredentials({ ...process.env, TAPDANCE_API_KEY: "" });
          // The guard token Tapdance Cloud leases made is kept under the machine's origin (`cloudMachines`);
          // tokens of other hosts stay.
          const rec = credentials.cloudMachines?.android;
          const origin = rec?.endpoint ? urlOrigin(rec.endpoint) : undefined;
          const token = origin !== undefined && credentials.tokens?.[origin] !== undefined;
          if (credentials.cloud !== undefined || rec !== undefined) {
            await saveCredentials({ cloud: undefined, cloudMachines: undefined, ...(token ? { tokens: { [origin!]: "" } } : {}) });
          }
          return { removed: credentials.cloud !== undefined, guardTokenRemoved: token || rec?.token !== undefined };
        });
        if (process.env["TAPDANCE_API_KEY"]) out.warn("TAPDANCE_API_KEY is still set: commands keep using it until you unset it.");
        out.result({ removed, guardTokenRemoved, credentials: credentialsPath(), ...(lease ? { lease } : {}) }, () =>
          [
            ...(lease ? [lease] : []),
            removed
              ? "Removed the Tapdance Cloud API key from this computer. The key itself still works until you revoke it in your Tapdance Cloud account."
              : "No Tapdance Cloud API key is saved on this computer.",
            ...(guardTokenRemoved ? ["Removed this computer's guard token for the Tapdance Cloud machine; the next lease after `tapdance login` makes a new one."] : []),
          ].join("\n"),
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  program
    .command("feedback")
    .description(
      "Send one short note about Tapdance to its makers, through your Tapdance Cloud account. Off until you run `tapdance config set --global feedback.enabled true`. Say in one or two sentences what worked, or what failed or confused you. Leave out secrets, personal data, app data, customer details and URLs: a note that looks like it holds a secret or an email address is refused",
    )
    .requiredOption("--sentiment <sentiment>", "positive, neutral or negative")
    .requiredOption("--message <text>", "the note, at most 2000 characters")
    .option("--feature <name>", "the command or MCP tool the note is about, at most 100 characters")
    .option("--context <text>", "what you were doing, at most 1000 characters")
    .action(async (o: { sentiment: string; message: string; feature?: string; context?: string }) => {
      const out = output(globals());
      try {
        const { config } = await loadConfig(globals().config ? { configPath: globals().config! } : {});
        await sendFeedback(config, { sentiment: o.sentiment, message: o.message, ...(o.feature ? { feature: o.feature } : {}), ...(o.context ? { context: o.context } : {}) });
        out.result({ sent: true }, () => "Feedback sent. Thank you.");
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });
}
