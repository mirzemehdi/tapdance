import { TapdanceError, loadCredentials, redactSecrets, type TapdanceConfig } from "@tapdance/core";
import { cloudApiFor } from "./api.js";
import { version } from "./machine.js";

/**
 * Opt-in feedback (`tapdance feedback`, MCP `send_feedback`): one short note to the Tapdance Cloud
 * account the user is logged in to. Nothing is sent unless the user's own config has
 * `feedback.enabled: true`, and a note that looks like it holds a secret or an email address is
 * refused here, never cleaned and sent.
 */

const SENTIMENTS = ["positive", "neutral", "negative"] as const;
/** Most characters per field, as the API has them. */
const LIMITS = { message: 2000, context: 1000, feature: 100 } as const;

export interface FeedbackInput {
  sentiment: string;
  message: string;
  feature?: string;
  context?: string;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

/** Secrets the redaction in core does not look for, because Tapdance never handles them: here the text is the user's own. */
const OTHER_SECRETS: RegExp[] = [
  // Other services' keys: payment (sk_live_…, pk_test_…), AWS, Google, sk-… API keys, Slack.
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/,
  // A private key's first line alone.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // 32 or more key characters in a row with both letters and digits: a key or hash with no known prefix.
  /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/,
];

function usage(message: string, hint: string): TapdanceError {
  return new TapdanceError("USAGE", message, { hint: `${hint} Nothing was sent.` });
}

/** Sends the note, or says why not. One request at most; none unless every check before it passes. */
export async function sendFeedback(config: TapdanceConfig, input: FeedbackInput, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!config.feedback.enabled) {
    throw new TapdanceError("FORBIDDEN", "Sending feedback is off on this computer", {
      hint: "To turn it on, run `tapdance config set --global feedback.enabled true`. Nothing was sent.",
    });
  }
  const sentiment = SENTIMENTS.find((s) => s === input.sentiment);
  if (!sentiment) throw usage("The feedback sentiment must be positive, neutral or negative", "Pick one of the three.");
  if (!input.message.trim()) throw usage("The feedback message is empty", "Say in one or two sentences what worked, or what failed or confused you.");
  const fields = { message: input.message, ...(input.feature ? { feature: input.feature } : {}), ...(input.context ? { context: input.context } : {}) };
  for (const [field, text] of Object.entries(fields)) {
    const limit = LIMITS[field as keyof typeof LIMITS];
    if ([...text].length > limit) throw usage(`The feedback ${field} is longer than ${limit} characters`, "Shorten it.");
    // The text itself is never repeated in the refusal.
    if (redactSecrets(text) !== text || OTHER_SECRETS.some((p) => p.test(text))) throw usage(`The feedback ${field} looks like it holds a secret (a token, key or password)`, "Remove it and send again.");
    if (EMAIL.test(text)) throw usage(`The feedback ${field} looks like it holds an email address`, "Remove it and send again.");
  }
  const { credentials } = await loadCredentials(env);
  const v = version();
  await cloudApiFor(credentials, env, "send the feedback again", fetchImpl).feedback({ sentiment, ...fields, ...(v ? { version: v } : {}) });
}
