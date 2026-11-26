import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PaynowClient,
  PaynowError,
  PaynowHashError,
  buildHash,
  isPaidStatus,
  parseMessage,
  verifyHash,
} from "../src/index.js";

const KEY = "secret-key";
const POLL = "https://www.paynow.co.zw/interface/checkstatus/?guid=abc";

// Builds a message the way Paynow would sign it, as a form-encoded string
function signedBody(fields: Record<string, string>, key = KEY): string {
  return new URLSearchParams({ ...fields, hash: buildHash(Object.values(fields), key) }).toString();
}

type Call = { url: string; body: string; method: string | undefined };

// A fake fetch that records requests and answers with the given body / status
function fakeFetch(reply: string | (() => string), status = 200) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body), method: init?.method });
    return new Response(typeof reply === "function" ? reply() : reply, { status });
  }) as typeof globalThis.fetch;
  return { fn, calls };
}

function makeClient(fetchFn: typeof globalThis.fetch, extra: Record<string, unknown> = {}) {
  return new PaynowClient({
    integrationId: 1201,
    integrationKey: KEY,
    authEmail: "merchant@example.com",
    fetch: fetchFn,
    ...extra,
  });
}

const PAY = {
  reference: "WF-1",
  amountCents: 150,
  phone: "0771234567",
  method: "ecocash" as const,
  returnUrl: "https://x.test/r",
  resultUrl: "https://x.test/y",
};

const OK_REPLY = {
  status: "Ok",
  browserurl: "https://www.paynow.co.zw/Payment/ConfirmPayment/1",
  pollurl: POLL,
  paynowreference: "99",
  instructions: "Dial *151*2*4#",
};

test("initiateMobilePayment posts fields in Paynow's order with a valid hash", async () => {
  const { fn, calls } = fakeFetch(signedBody(OK_REPLY));
  const result = await makeClient(fn).initiateMobilePayment(PAY);

  assert.deepEqual(result, { pollUrl: POLL, instructions: "Dial *151*2*4#" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://www.paynow.co.zw/interface/remotetransaction");
  assert.equal(calls[0]!.method, "POST");

  const sent = parseMessage(calls[0]!.body);
  assert.deepEqual(Object.keys(sent), [
    "id", "reference", "amount", "additionalinfo", "returnurl", "resulturl",
    "authemail", "phone", "method", "status", "hash",
  ]);
  assert.equal(sent.id, "1201");
  assert.equal(sent.amount, "1.50"); // 150 cents -> two decimals
  assert.equal(sent.additionalinfo, "Payment WF-1");
  assert.equal(sent.status, "Message");
  assert.equal(verifyHash(sent, KEY), true); // we signed it correctly
});

test("additionalInfo can be overridden", async () => {
  const { fn, calls } = fakeFetch(signedBody(OK_REPLY));
  await makeClient(fn).initiateMobilePayment({ ...PAY, additionalInfo: "Coffee" });
  assert.equal(parseMessage(calls[0]!.body).additionalinfo, "Coffee");
});

test("initiateMobilePayment throws a 'rejected' PaynowError when Paynow says Error", async () => {
  const { fn } = fakeFetch("status=Error&error=Invalid+Integration+Id");
  await assert.rejects(makeClient(fn).initiateMobilePayment(PAY), (err: unknown) => {
    assert.ok(err instanceof PaynowError);
    assert.equal(err.code, "rejected");
    assert.match(err.message, /Invalid Integration Id/);
    return true;
  });
});

test("initiateMobilePayment rejects a reply signed with the wrong key (forged)", async () => {
  const { fn } = fakeFetch(signedBody(OK_REPLY, "attacker-key"));
  await assert.rejects(makeClient(fn).initiateMobilePayment(PAY), PaynowHashError);
});

test("initiateMobilePayment rejects an unsigned reply", async () => {
  const { fn } = fakeFetch(new URLSearchParams(OK_REPLY).toString());
  await assert.rejects(makeClient(fn).initiateMobilePayment(PAY), PaynowHashError);
});

test("bad amounts and empty fields are refused before any request", async () => {
  const { fn, calls } = fakeFetch(signedBody(OK_REPLY));
  const client = makeClient(fn);
  for (const amountCents of [0, -5, 1.5, Number.NaN, 2 ** 60]) {
    await assert.rejects(client.initiateMobilePayment({ ...PAY, amountCents }), /whole number of cents/, String(amountCents));
  }
  await assert.rejects(client.initiateMobilePayment({ ...PAY, phone: " " }), /phone is required/);
  assert.equal(calls.length, 0);
});

test("a constructor without credentials fails fast", () => {
  assert.throws(() => new PaynowClient({ integrationId: "", integrationKey: KEY, authEmail: "a@b.c" }), /integrationId is required/);
  assert.throws(() => new PaynowClient({ integrationId: 1, integrationKey: "", authEmail: "a@b.c" }), /integrationKey is required/);
});

test("non-2xx answers and network failures become PaynowErrors", async () => {
  const http = fakeFetch("oops", 502);
  await assert.rejects(makeClient(http.fn).initiateMobilePayment(PAY), (e: unknown) => e instanceof PaynowError && e.code === "http");

  const down = (async () => { throw new TypeError("fetch failed"); }) as typeof globalThis.fetch;
  await assert.rejects(makeClient(down).initiateMobilePayment(PAY), (e: unknown) => e instanceof PaynowError && e.code === "network");
});

test("pollPayment refuses non-Paynow URLs before making any request", async () => {
  const { fn, calls } = fakeFetch("");
  const client = makeClient(fn);
  for (const url of [
    "https://evil.example/poll",
    "https://www.paynow.co.zw.evil.example/poll",
    "http://www.paynow.co.zw/poll", // downgrade to http
    "not a url",
  ]) {
    await assert.rejects(client.pollPayment(url), (e: unknown) => e instanceof PaynowError && e.code === "bad_url", url);
  }
  assert.equal(calls.length, 0);
});

test("pollPayment returns a verified update and rejects a forged one", async () => {
  const paid = { reference: "WF-1", paynowreference: "99", amount: "1.50", status: "Paid", pollurl: POLL };
  const good = fakeFetch(signedBody(paid));
  const update = await makeClient(good.fn).pollPayment(POLL);
  assert.equal(update.status, "Paid");
  assert.equal(update.isPaid, true);
  assert.equal(update.reference, "WF-1");
  assert.equal(update.amountCents, 150);
  assert.equal(good.calls[0]!.url, POLL);
  assert.equal(good.calls[0]!.body, ""); // poll is an empty POST

  const forged = fakeFetch(signedBody(paid).replace("1.50", "9.99"));
  await assert.rejects(makeClient(forged.fn).pollPayment(POLL), PaynowHashError);
});

test("pollPayment on a Sent/Cancelled payment is not paid", async () => {
  for (const status of ["Sent", "Cancelled", "Created"]) {
    const { fn } = fakeFetch(signedBody({ reference: "WF-1", amount: "1.50", status, pollurl: POLL }));
    assert.equal((await makeClient(fn).pollPayment(POLL)).isPaid, false, status);
  }
});

test("verifyWebhook accepts string, URLSearchParams and object bodies", () => {
  const client = makeClient(fakeFetch("").fn);
  const fields = { reference: "WF-1", paynowreference: "99", amount: "0.50", status: "Paid", pollurl: POLL };
  const body = signedBody(fields);

  // Mixed-case keys in an object body (some parsers keep Paynow's casing) still work
  const mixedCase = Object.fromEntries(Object.entries(parseMessage(body)).map(([k, v]) => [k[0]!.toUpperCase() + k.slice(1), v]));

  for (const input of [body, new URLSearchParams(body), parseMessage(body), mixedCase]) {
    const update = client.verifyWebhook(input);
    assert.equal(update.reference, "WF-1");
    assert.equal(update.isPaid, true);
    assert.equal(update.amountCents, 50);
  }
});

test("verifyWebhook rejects tampered, unsigned and wrong-key webhooks", () => {
  const client = makeClient(fakeFetch("").fn);
  const fields = { reference: "WF-1", amount: "0.50", status: "Cancelled", pollurl: POLL };
  assert.throws(() => client.verifyWebhook(signedBody(fields).replace("Cancelled", "Paid")), PaynowHashError);
  assert.throws(() => client.verifyWebhook(new URLSearchParams(fields).toString()), PaynowHashError);
  assert.throws(() => client.verifyWebhook(signedBody(fields, "other-key")), PaynowHashError);
  // an object body with a non-string value is not a Paynow form post
  assert.throws(() => client.verifyWebhook({ reference: "WF-1", status: 5 }), (e: unknown) => e instanceof PaynowError && e.code === "bad_reply");
});

test("a custom baseUrl is used for requests and for the poll host check", async () => {
  const base = "http://localhost:4000/interface";
  const { fn, calls } = fakeFetch(signedBody({ ...OK_REPLY, pollurl: "http://localhost:4000/interface/poll" }));
  const client = makeClient(fn, { baseUrl: base });
  const started = await client.initiateMobilePayment(PAY);
  assert.equal(calls[0]!.url, `${base}/remotetransaction`);
  assert.equal(started.pollUrl, "http://localhost:4000/interface/poll");
  // the real Paynow host is no longer the trusted one
  await assert.rejects(client.pollPayment(POLL), /non-Paynow/);
});

test("isPaidStatus is true only for paid-like statuses", () => {
  for (const s of ["Paid", "paid", "Awaiting Delivery", "Delivered"]) assert.equal(isPaidStatus(s), true, s);
  for (const s of ["Created", "Sent", "Cancelled", "Disputed", "Refunded", "", undefined]) assert.equal(isPaidStatus(s), false, String(s));
});

test("amountCents reads decimals exactly and gives null for junk", () => {
  const client = makeClient(fakeFetch("").fn);
  const read = (amount: string) => client.verifyWebhook(signedBody({ reference: "R", amount, status: "Paid" })).amountCents;
  assert.equal(read("1.50"), 150);
  assert.equal(read("1.5"), 150);
  assert.equal(read("0.07"), 7);
  assert.equal(read("12"), 1200);
  assert.equal(read("1.505"), null);
  assert.equal(read("abc"), null);
});
