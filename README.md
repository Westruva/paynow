# @westruva/paynow

A small, typed, **zero-dependency** [Paynow Zimbabwe](https://www.paynow.co.zw) client for Node.js.
It does mobile express checkout (EcoCash, OneMoney), status polling and webhook checking, and it
**verifies Paynow's hash on every reply** so a forged message can never look like a payment.

> Unofficial. Not made by or affiliated with Paynow. It was extracted from the payment code of a
> WiFi hotspot billing system, where the same logic was tested against Paynow's sandbox.

## Install

```sh
npm install @westruva/paynow
```

Needs Node.js 20 or newer (it uses the built-in `fetch`). Ships ESM, CommonJS and TypeScript types.

## Quick start

```ts
import { PaynowClient } from "@westruva/paynow";

const paynow = new PaynowClient({
  integrationId: process.env.PAYNOW_ID!,
  integrationKey: process.env.PAYNOW_KEY!, // keep secret: server side only
  authEmail: process.env.PAYNOW_EMAIL!,    // the Paynow merchant account's email
});

// 1. Start a payment: the customer gets a prompt on their phone
const { pollUrl, instructions } = await paynow.initiateMobilePayment({
  reference: "ORDER-1001",          // your own unique reference
  amountCents: 150,                 // US$1.50 (always whole cents)
  phone: "0771234567",
  method: "ecocash",                // or "onemoney"
  returnUrl: "https://example.com/thanks",
  resultUrl: "https://example.com/paynow/webhook",
});

// 2. Ask Paynow for the status (poll every few seconds, or wait for the webhook)
const update = await paynow.pollPayment(pollUrl);
if (update.isPaid) {
  // deliver the goods
}
```

Runnable versions are in [`examples/`](examples): `start-payment.ts` (start + poll) and
`webhook-server.ts` (a webhook receiver with only `node:http`).

## Receiving the webhook

Paynow posts status changes to your `resultUrl` as a form body. Check it like this:

```ts
const hint = paynow.verifyWebhook(rawBody);            // throws PaynowHashError if forged
const update = await paynow.pollPayment(hint.pollUrl!); // then ask Paynow itself
// compare update.reference and update.amountCents with YOUR record, and deliver once only
```

`verifyWebhook` accepts the raw form string, a `URLSearchParams`, or an already parsed object
(keep Paynow's original field order, as normal body parsers do: the hash depends on it).
A valid hash proves the message came from Paynow, but the safest pattern is the one above: treat the
webhook as a hint, then act only on what `pollPayment` returns.

## API

### `new PaynowClient(options)`

| Option | Required | Notes |
| --- | --- | --- |
| `integrationId` | yes | From the Paynow dashboard. |
| `integrationKey` | yes | The secret. Never log it or send it to a browser. |
| `authEmail` | yes | The merchant account's email. In test mode it must be that account's own email. |
| `baseUrl` | no | Default `https://www.paynow.co.zw/interface`. Handy for tests. |
| `fetch` | no | Default global `fetch`. |
| `timeoutMs` | no | Default `30000`. |

### `paynow.initiateMobilePayment(options): Promise<{ pollUrl, instructions }>`

`reference`, `amountCents` (positive whole number), `phone`, `method` (`"ecocash" | "onemoney"`),
`returnUrl`, `resultUrl`, and optional `additionalInfo` (default `Payment <reference>`).

### `paynow.pollPayment(pollUrl): Promise<PaymentUpdate>`

Refuses any URL that is not on Paynow's own host (protects you from a tampered URL in your database)
and throws before making a request.

### `paynow.verifyWebhook(body): PaymentUpdate`

### `PaymentUpdate`

| Field | Meaning |
| --- | --- |
| `reference` | Your reference. |
| `paynowReference` | Paynow's own reference. |
| `status` | `Created`, `Sent`, `Paid`, `Awaiting Delivery`, `Delivered`, `Cancelled`, `Disputed`, `Refunded` (unknown values still arrive as strings). `Sent` means "waiting for the customer". |
| `isPaid` | `true` for `Paid`, `Awaiting Delivery` and `Delivered`. |
| `amount` / `amountCents` | As Paynow wrote it (`"1.50"`) and in cents (`150`, or `null` if unreadable). |
| `pollUrl` | Where to poll next. |
| `raw` | All fields of the verified message (lowercase keys). |

### Lower-level helpers

`buildHash(values, key)`, `parseMessage(text)`, `verifyHash(fields, key)` and `isPaidStatus(status)` are
exported too.

## Errors

Everything thrown is a `PaynowError` with a `code`:

| `code` | Meaning |
| --- | --- |
| `invalid_input` | Bad arguments (for example an amount that is not whole cents). Nothing was sent. |
| `rejected` | Paynow answered with an error. The message has Paynow's reason. |
| `bad_hash` | The reply or webhook was not signed with your key (`PaynowHashError`). Treat it as forged. |
| `bad_reply` | The message is missing fields it should have. |
| `bad_url` | The poll URL is not Paynow's. |
| `http` | Paynow answered with a non-2xx status. |
| `network` | The request failed or timed out (`error.cause` has the original error). |

## Good to know

- **Amounts are integer cents** (`150` = 1.50). Keep money as integers in your own code too.
- **One Paynow integration is one currency.** OneMoney and Telecash are ZWG-only, so a USD
  integration only works with EcoCash. For ZWG, create a second integration and a second client.
- **Test mode:** new integrations start in test mode. These numbers are Paynow's sandbox numbers:
  `0771111111` succeeds after a few seconds, `0772222222` succeeds after about 30 seconds,
  `0773333333` is cancelled, `0774444444` fails with insufficient balance.
- **Not included (yet):** web checkout (the redirect flow), carts with several items, refunds.
  Only mobile express checkout is implemented.

## Tests

```sh
npm install
npm test
```

The tests use a fake `fetch` (no network, no credentials). They cover the field order and hash of
outgoing requests, forged and unsigned replies, tampered webhooks, the poll host check and the error
codes. The hash function is checked against a value computed independently with `openssl`.

## Licence

MIT
