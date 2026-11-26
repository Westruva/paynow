// Starts an EcoCash payment and waits for the customer to approve it on their phone.
// Run with: PAYNOW_ID=... PAYNOW_KEY=... PAYNOW_EMAIL=... npx tsx examples/start-payment.ts
import { PaynowClient, PaynowError } from "../src/index.js"; // in your project: "@westruva/paynow"

const paynow = new PaynowClient({
  integrationId: process.env.PAYNOW_ID ?? "",
  integrationKey: process.env.PAYNOW_KEY ?? "",
  authEmail: process.env.PAYNOW_EMAIL ?? "", // the Paynow merchant account's email
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const { pollUrl, instructions } = await paynow.initiateMobilePayment({
    reference: `ORDER-${Date.now()}`, // your own unique reference
    amountCents: 150, // US$1.50
    phone: "0771111111", // Paynow sandbox number that succeeds
    method: "ecocash",
    returnUrl: "https://example.com/thanks",
    resultUrl: "https://example.com/paynow/webhook",
  });
  console.log("Prompt sent.", instructions ?? "");

  // Poll every 3 seconds, give up after 3 minutes
  for (let i = 0; i < 60; i++) {
    await sleep(3000);
    const update = await paynow.pollPayment(pollUrl);
    console.log("Status:", update.status);
    if (update.isPaid) {
      console.log("Paid:", update.amountCents, "cents");
      break;
    }
    if (update.status === "Cancelled") break;
  }
} catch (err) {
  if (err instanceof PaynowError) console.error(`Paynow problem (${err.code}):`, err.message);
  else throw err;
}
