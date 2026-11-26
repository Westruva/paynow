/** Why a call failed. Lets callers tell a Paynow rejection from a forged or broken reply. */
export type PaynowErrorCode =
  | "invalid_input" // bad arguments, caught before any request is made
  | "rejected" // Paynow answered with status=Error
  | "bad_hash" // the reply/webhook was not signed with our integration key
  | "bad_reply" // reply is missing fields we need
  | "bad_url" // poll URL is not on Paynow's own host
  | "http" // non-2xx response
  | "network"; // fetch failed or timed out

export class PaynowError extends Error {
  readonly code: PaynowErrorCode;

  constructor(message: string, code: PaynowErrorCode, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PaynowError";
    this.code = code;
  }
}

/** The message failed hash verification: treat it as forged and never act on it. */
export class PaynowHashError extends PaynowError {
  constructor(message = "Paynow message failed hash verification") {
    super(message, "bad_hash");
    this.name = "PaynowHashError";
  }
}
