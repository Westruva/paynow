import type { PaynowFields } from "./hash.js";

/** Mobile money methods for express checkout (both verified against Paynow). */
export type PaynowMethod = "ecocash" | "onemoney";

/**
 * Statuses Paynow reports. Unknown future values still arrive as plain strings,
 * hence the `string & {}` (keeps autocomplete for the known ones).
 */
export type PaynowStatus =
  | "Created"
  | "Sent"
  | "Paid"
  | "Awaiting Delivery"
  | "Delivered"
  | "Cancelled"
  | "Disputed"
  | "Refunded"
  // eslint-disable-next-line @typescript-eslint/ban-types
  | (string & {});

export interface PaynowClientOptions {
  /** Integration ID from the Paynow dashboard. */
  integrationId: string | number;
  /** Integration key (secret). Never log it or ship it to a browser. */
  integrationKey: string;
  /** Email of the Paynow merchant account (Paynow requires it as `authemail`). */
  authEmail: string;
  /** Override for tests. Default: https://www.paynow.co.zw/interface */
  baseUrl?: string;
  /** Override for tests or a custom HTTP stack. Default: global `fetch`. */
  fetch?: typeof globalThis.fetch;
  /** Per-request timeout in milliseconds. Default: 30000. */
  timeoutMs?: number;
}

export interface InitiateMobilePaymentOptions {
  /** Your own unique reference for this payment. */
  reference: string;
  /** Amount in the smallest unit (cents). Must be a positive integer. */
  amountCents: number;
  /** Customer's mobile number, e.g. "0771234567". */
  phone: string;
  method: PaynowMethod;
  /** Where Paynow sends the customer afterwards. */
  returnUrl: string;
  /** Your webhook: Paynow posts status changes here. */
  resultUrl: string;
  /** Free text shown to Paynow. Default: `Payment <reference>`. */
  additionalInfo?: string;
}

export interface InitiatedPayment {
  /** Poll this (with `pollPayment`) to learn the payment's status. */
  pollUrl: string;
  /** Text Paynow suggests showing the customer (e.g. "Dial *151*2*...#"). */
  instructions: string | undefined;
}

/** A hash-verified status message from Paynow (poll reply or webhook). */
export interface PaymentUpdate {
  reference: string;
  paynowReference: string | undefined;
  status: PaynowStatus;
  /** Amount as Paynow wrote it, e.g. "1.50". */
  amount: string | undefined;
  /** `amount` in cents, or null if it could not be read as a number. */
  amountCents: number | null;
  pollUrl: string | undefined;
  /** True for Paid, Awaiting Delivery and Delivered. */
  isPaid: boolean;
  /** Every field of the verified message (lowercase keys). */
  raw: PaynowFields;
}
