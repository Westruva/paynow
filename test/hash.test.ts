import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHash, parseMessage, verifyHash } from "../src/index.js";

const KEY = "secret-key";

test("buildHash matches a SHA512 value computed independently with openssl", () => {
  const values = ["1201", "WF-ABC123", "99.99", "Payment WF-ABC123", "https://x.test/r", "https://x.test/y",
    "merchant@example.com", "0771234567", "ecocash", "Message"];
  assert.equal(
    buildHash(values, KEY),
    "637395745C0709FE7A274AA6B8F82E29EAB874EC1FD4E47329A16EB7AEC68CFA3E9ABED773A076E7D155DB71D772116143A18A042515871C499B5581E70D895B",
  );
});

test("parseMessage lowercases keys, decodes values and keeps order", () => {
  const f = parseMessage("Status=Paid&Reference=WF-1&Amount=1.50&PollUrl=https%3A%2F%2Fwww.paynow.co.zw%2Fx%3Fa%3D1");
  assert.deepEqual(Object.keys(f), ["status", "reference", "amount", "pollurl"]);
  assert.equal(f.pollurl, "https://www.paynow.co.zw/x?a=1");
});

// Builds a message the way Paynow would sign it
function signed(fields: Record<string, string>): Record<string, string> {
  return { ...fields, hash: buildHash(Object.values(fields), KEY) };
}

test("verifyHash accepts a correctly signed message (hash case-insensitive)", () => {
  const msg = signed({ reference: "WF-1", paynowreference: "99", amount: "0.50", status: "Paid" });
  assert.equal(verifyHash(msg, KEY), true);
  assert.equal(verifyHash({ ...msg, hash: msg.hash!.toLowerCase() }, KEY), true);
});

test("verifyHash rejects tampered status, tampered amount, wrong key and missing/short hash", () => {
  const msg = signed({ reference: "WF-1", paynowreference: "99", amount: "0.50", status: "Cancelled" });
  assert.equal(verifyHash({ ...msg, status: "Paid" }, KEY), false);
  assert.equal(verifyHash({ ...msg, amount: "0.01" }, KEY), false);
  assert.equal(verifyHash(msg, "other-key"), false);
  const { hash: _hash, ...noHash } = msg;
  assert.equal(verifyHash(noHash, KEY), false);
  assert.equal(verifyHash({ ...msg, hash: "ABC" }, KEY), false); // wrong length must not throw
});

test("verifyHash depends on field order", () => {
  const msg = signed({ reference: "WF-1", amount: "0.50", status: "Paid" });
  const swapped = { hash: msg.hash!, status: msg.status!, amount: msg.amount!, reference: msg.reference! };
  assert.equal(verifyHash(swapped, KEY), false);
});
