// A minimal webhook receiver using only node:http (works the same in Express/Fastify:
// just pass the raw form body, or the parsed body with its original field order, to verifyWebhook).
// Run with: PAYNOW_ID=... PAYNOW_KEY=... PAYNOW_EMAIL=... npx tsx examples/webhook-server.ts
import { createServer } from "node:http";
import { PaynowClient, PaynowError } from "../src/index.js"; // in your project: "@westruva/paynow"

const paynow = new PaynowClient({
  integrationId: process.env.PAYNOW_ID ?? "",
  integrationKey: process.env.PAYNOW_KEY ?? "",
  authEmail: process.env.PAYNOW_EMAIL ?? "",
});

// Stand-in for your database: what you EXPECT to be paid for each reference
const expected = new Map<string, { amountCents: number; paid: boolean }>([["ORDER-1", { amountCents: 150, paid: false }]]);

async function readBody(req: AsyncIterable<Buffer>, limit = 10_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/paynow/webhook") {
    res.writeHead(404).end();
    return;
  }
  try {
    // 1. Is this message really signed with our integration key?
    const hint = paynow.verifyWebhook(await readBody(req));

    // 2. Don't act on the webhook body itself: ask Paynow directly (the source of truth)
    if (!hint.pollUrl) throw new Error("no pollurl");
    const update = await paynow.pollPayment(hint.pollUrl);

    // 3. Check it is the payment, and the amount, you expect. Do it once only.
    const order = expected.get(update.reference);
    if (order && update.isPaid && !order.paid && (update.amountCents ?? 0) >= order.amountCents) {
      order.paid = true; // in real code: a guarded database update, so retries can't double-deliver
      console.log(`${update.reference} paid`);
    }
    res.writeHead(200).end("ok");
  } catch (err) {
    // Forged, malformed or unreachable: log it, answer with an error, never grant anything
    console.error(err instanceof PaynowError ? `${err.code}: ${err.message}` : err);
    res.writeHead(400).end("bad request");
  }
}).listen(port, () => console.log(`Webhook on http://localhost:${port}/paynow/webhook`));
