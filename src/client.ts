import { buildHash, parseMessage, verifyHash, type PaynowFields } from "./hash.js";
import { PaynowError, PaynowHashError } from "./errors.js";
import type {
  InitiateMobilePaymentOptions,
  InitiatedPayment,
  PaymentUpdate,
  PaynowClientOptions,
} from "./types.js";

const DEFAULT_BASE_URL = "https://www.paynow.co.zw/interface";
const DEFAULT_TIMEOUT_MS = 30_000;
const PAID_STATUSES = new Set(["paid", "awaiting delivery", "delivered"]);

/** True when a (verified) Paynow status means the money has arrived. */
export function isPaidStatus(status: unknown): boolean {
  return PAID_STATUSES.has(String(status).toLowerCase());
}

// Paynow wants two decimals and no currency symbol
function formatAmount(amountCents: number): string {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new PaynowError("amountCents must be a positive whole number of cents", "invalid_input");
  }
  return (amountCents / 100).toFixed(2);
}

// "1.50" -> 150 without floating point surprises; null if it isn't a plain decimal
function parseAmountCents(amount: string | undefined): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount ?? "");
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

function requireText(value: unknown, name: string): string {
  const text = String(value ?? "").trim();
  if (!text) throw new PaynowError(`${name} is required`, "invalid_input");
  return text;
}

export class PaynowClient {
  readonly #integrationId: string;
  readonly #integrationKey: string;
  readonly #authEmail: string;
  readonly #baseUrl: URL;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;

  constructor(options: PaynowClientOptions) {
    this.#integrationId = requireText(options.integrationId, "integrationId");
    this.#integrationKey = requireText(options.integrationKey, "integrationKey");
    this.#authEmail = requireText(options.authEmail, "authEmail");
    this.#baseUrl = new URL(options.baseUrl ?? DEFAULT_BASE_URL);
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Starts an EcoCash/OneMoney payment: the customer gets a prompt on their phone.
   * Throws `PaynowError` ("rejected") if Paynow refuses, `PaynowHashError` if the reply is forged.
   */
  async initiateMobilePayment(options: InitiateMobilePaymentOptions): Promise<InitiatedPayment> {
    const reference = requireText(options.reference, "reference");
    // Field ORDER matters: the hash is built from the values in this order
    const fields: Record<string, string> = {
      id: this.#integrationId,
      reference,
      amount: formatAmount(options.amountCents),
      additionalinfo: options.additionalInfo ?? `Payment ${reference}`,
      returnurl: requireText(options.returnUrl, "returnUrl"),
      resulturl: requireText(options.resultUrl, "resultUrl"),
      authemail: this.#authEmail,
      phone: requireText(options.phone, "phone"),
      method: options.method,
      status: "Message",
    };
    fields.hash = buildHash(Object.values(fields), this.#integrationKey);

    const reply = await this.#post(`${this.#baseUrl.href.replace(/\/$/, "")}/remotetransaction`, fields);

    if (reply.status?.toLowerCase() === "error") {
      throw new PaynowError(`Paynow error: ${reply.error ?? "unknown"}`, "rejected");
    }
    if (!verifyHash(reply, this.#integrationKey)) throw new PaynowHashError("Paynow reply failed hash verification");
    if (!reply.pollurl) throw new PaynowError("Paynow reply has no pollurl", "bad_reply");
    return { pollUrl: reply.pollurl, instructions: reply.instructions };
  }

  /** Asks Paynow for the current status of a payment. The reply is hash-verified. */
  async pollPayment(pollUrl: string): Promise<PaymentUpdate> {
    let url: URL;
    try {
      url = new URL(pollUrl);
    } catch {
      throw new PaynowError("Refusing to poll an invalid URL", "bad_url");
    }
    // Only ever call Paynow's own host (guards against a tampered URL stored in your database)
    if (url.hostname !== this.#baseUrl.hostname || url.protocol !== this.#baseUrl.protocol) {
      throw new PaynowError("Refusing to poll a non-Paynow URL", "bad_url");
    }
    const reply = await this.#post(url.href, {});
    if (!verifyHash(reply, this.#integrationKey)) throw new PaynowHashError("Paynow poll reply failed hash verification");
    return toUpdate(reply);
  }

  /**
   * Checks a webhook (`resulturl`) body from Paynow and returns it parsed.
   * Accepts the raw form string, a URLSearchParams, or an already-parsed object
   * (field ORDER must be Paynow's original order, as body parsers keep it).
   *
   * A valid hash proves the message is from Paynow, but the safest pattern is
   * still to call `pollPayment(update.pollUrl)` and act only on that answer.
   */
  verifyWebhook(body: string | URLSearchParams | Record<string, unknown>): PaymentUpdate {
    const fields = normalizeFields(body);
    if (!verifyHash(fields, this.#integrationKey)) throw new PaynowHashError("Paynow webhook failed hash verification");
    return toUpdate(fields);
  }

  async #post(url: string, fields: Record<string, string>): Promise<PaynowFields> {
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      throw new PaynowError("Could not reach Paynow", "network", { cause });
    }
    if (!response.ok) throw new PaynowError(`Paynow returned HTTP ${response.status}`, "http");
    return parseMessage(await response.text());
  }
}

function normalizeFields(body: string | URLSearchParams | Record<string, unknown>): PaynowFields {
  if (typeof body === "string") return parseMessage(body);
  if (body instanceof URLSearchParams) return parseMessage(body.toString());
  const fields: PaynowFields = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value !== "string") throw new PaynowError(`Webhook field "${key}" is not a string`, "bad_reply");
    fields[key.toLowerCase()] = value;
  }
  return fields;
}

// Call only on messages that already passed verifyHash
function toUpdate(fields: PaynowFields): PaymentUpdate {
  if (!fields.reference || !fields.status) {
    throw new PaynowError("Paynow message is missing reference or status", "bad_reply");
  }
  return {
    reference: fields.reference,
    paynowReference: fields.paynowreference,
    status: fields.status,
    amount: fields.amount,
    amountCents: parseAmountCents(fields.amount),
    pollUrl: fields.pollurl,
    isPaid: isPaidStatus(fields.status),
    raw: fields,
  };
}
