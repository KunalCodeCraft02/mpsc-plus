// Loaded only by scripts/auth-smoke.mjs into the dedicated Next.js child.
const fs = require("node:fs");
const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url;
  if (url === "https://api.brevo.com/v3/smtp/email") {
    const payload = JSON.parse(init?.body || "{}");
    const recipient = payload.to?.[0]?.email || "";
    const code = payload.textContent?.match(/Verification code: (\d{6})/)?.[1];
    if (!recipient.endsWith("@example.test") || !code) {
      return new Response("mock accepts synthetic test addresses only", { status: 400 });
    }
    fs.appendFileSync(process.env.AUTH_SMOKE_MAILBOX, `${JSON.stringify({ recipient, code })}\n`);
    return new Response('{"messageId":"mocked"}', { status: 201 });
  }
  // Prevent this smoke process from contacting any real external service.
  if (typeof url === "string" && /^https:\/\//i.test(url)) {
    return new Response("external network disabled in auth smoke", { status: 599 });
  }
  return originalFetch(input, init);
};
