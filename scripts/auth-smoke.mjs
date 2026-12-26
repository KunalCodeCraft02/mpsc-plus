import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const appDir = process.cwd();
const dbName = `mpsc_auth_smoke_${process.pid}_${Date.now()}`;
const databaseUrl = process.env.AUTH_SMOKE_DATABASE_URL || `mongodb://127.0.0.1:27017/${dbName}`;
const parsedDb = new URL(databaseUrl);
const selectedDb = parsedDb.pathname.slice(1);
if (!["127.0.0.1", "localhost", "::1"].includes(parsedDb.hostname) || !/^mpsc_auth_smoke_[a-z0-9_-]+$/i.test(selectedDb)) {
  throw new Error("AUTH_SMOKE_DATABASE_URL must target a local database named mpsc_auth_smoke_*");
}

const temporaryDir = await fs.mkdtemp(path.join(os.tmpdir(), "mpsc-auth-smoke-"));
const mailboxPath = path.join(temporaryDir, "mailbox.jsonl");
await fs.writeFile(mailboxPath, "", "utf8");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const adminUsername = `smoke-${crypto.randomBytes(4).toString("hex")}`;
const adminPassword = `SmokePass${crypto.randomBytes(8).toString("hex")}1`;
let testIp = "192.0.2.10";
const nextCli = path.join(appDir, "node_modules", "next", "dist", "bin", "next");
const preload = fileURLToPath(new URL("./mock-brevo.cjs", import.meta.url));

let child;
let testDbConnection = false;
const requestLatencies = [];
const concurrencyResults = [];
const concurrencyEmails = [];
let completedRequests = 0;
let requestErrors = 0;
const suiteStarted = performance.now();

async function request(route, { method = "GET", body, token, timeoutMs = 30_000 } = {}) {
  const started = performance.now();
  try {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        "x-real-ip": testIp,
        ...(body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { text }; }
    const durationMs = performance.now() - started;
    requestLatencies.push(durationMs);
    completedRequests++;
    return { status: response.status, data, durationMs, headers: response.headers };
  } catch (error) {
    requestErrors++;
    throw error;
  }
}

function expectStatus(result, status, label) {
  assert.equal(result.status, status, `${label}: expected HTTP ${status}, got ${result.status} ${JSON.stringify(result.data)}`);
  return result;
}

async function readMailbox() {
  const content = await fs.readFile(mailboxPath, "utf8");
  return content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

async function waitForCode(email, previousCount = 0) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const messages = (await readMailbox()).filter((message) => message.recipient === email);
    if (messages.length > previousCount) return messages.at(-1).code;
    await delay(50);
  }
  throw new Error("Mock email was not delivered in time");
}

async function runAuthWaves(endpoint, body, allowedStatuses, concurrencyResults, sampleConnections) {
  for (const virtualUsers of [10, 50, 100]) {
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: virtualUsers }, () =>
      request(endpoint, { method: "POST", body, timeoutMs: 60_000 }).catch(() => ({ status: "transport-error" })),
    ));
    const durationMs = performance.now() - started;
    const unexpected = results.filter((result) => !allowedStatuses.includes(result.status));
    assert.equal(unexpected.length, 0, `${endpoint} ${virtualUsers}-request wave has only expected results`);
    concurrencyResults.push({
      endpoint,
      virtualUsers,
      requests: virtualUsers,
      durationMs,
      requestsPerSecond: Number((virtualUsers / Math.max(0.001, durationMs / 1000)).toFixed(2)),
      accepted: results.filter((result) => result.status === 200).length,
      invalidOtp: results.filter((result) => result.status === 400).length,
      rateLimited: results.filter((result) => result.status === 429).length,
    });
    await sampleConnections();
  }
}

function registration(email, mobile) {
  return {
    name: "Smoke Test Student",
    email,
    mobile,
    password: "SmokePass123",
    confirmPassword: "SmokePass123",
    acceptedTerms: true,
    language: "en",
  };
}

function syntheticEmail() {
  return `smoke-${crypto.randomBytes(8).toString("hex")}@example.test`;
}

function syntheticMobile() {
  return `9${String(crypto.randomInt(100_000_000, 1_000_000_000))}`;
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    delay(10_000).then(() => { if (child.exitCode === null) child.kill("SIGKILL"); }),
  ]);
}

try {
  child = spawn(process.execPath, ["--require", preload, nextCli, "start", "--port", String(port)], {
    cwd: appDir,
    stdio: "ignore",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      MONGODB_URI: "",
      JWT_SECRET: crypto.randomBytes(48).toString("hex"),
      JWT_EXPIRES_IN: "15m",
      ADMIN_USERNAME: adminUsername,
      ADMIN_PASSWORD: adminPassword,
      ADMIN_NAME: "Smoke Test Admin",
      ADMIN_MOBILE: syntheticMobile(),
      BREVO_API_KEY: "mock-only",
      BREVO_SENDER_EMAIL: "noreply@example.test",
      BREVO_SENDER_NAME: "MPSC Pulse Smoke",
      AUTH_SMOKE_MAILBOX: mailboxPath,
    },
  });

  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) throw new Error(`Next.js test server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/api/auth/accept-policy`);
      if (response.ok) { ready = true; break; }
    } catch { /* server is starting */ }
    await delay(500);
  }
  assert.equal(ready, true, "Next.js test server did not become ready");

  // Input validation and baseline catalog/protected-route contracts.
  expectStatus(await request("/api/auth/register", { method: "POST", body: { email: "bad" } }), 422, "invalid registration");
  expectStatus(await request("/api/courses"), 200, "course listing");
  expectStatus(await request("/api/me/dashboard"), 401, "unauthenticated dashboard");
  expectStatus(await request("/api/search/suggest?q=ma"), 200, "search suggestions");

  // Simultaneous first-time signup calls for the same address contend on the
  // shared OTP lease; at most one request may issue an email.
  testIp = "192.0.2.11";
  const sendRaceEmail = syntheticEmail();
  const sendRaceBody = registration(sendRaceEmail, syntheticMobile());
  const sendRace = await Promise.all(Array.from({ length: 10 }, () =>
    request("/api/auth/register", { method: "POST", body: sendRaceBody }),
  ));
  assert.equal(sendRace.filter((result) => result.status === 200).length, 1, "one concurrent signup issues an OTP");
  assert.ok(sendRace.every((result) => [200, 429].includes(result.status)), "remaining concurrent signup requests are rate limited");
  const sendRaceCode = await waitForCode(sendRaceEmail);
  assert.match(sendRaceCode, /^\d{6}$/);
  assert.equal((await readMailbox()).filter((message) => message.recipient === sendRaceEmail).length, 1,
    "concurrent first signup sends one email");

  // Create/verify a student, then validate existing-user and session behavior.
  testIp = "192.0.2.12";
  const studentEmail = syntheticEmail();
  const registrationData = registration(studentEmail, syntheticMobile());
  expectStatus(await request("/api/auth/register", { method: "POST", body: registrationData }), 200, "valid registration");
  const studentCode = await waitForCode(studentEmail);
  const mailCountBeforeResend = (await readMailbox()).filter((message) => message.recipient === studentEmail).length;
  expectStatus(await request("/api/auth/resend-otp", { method: "POST", body: { email: studentEmail } }), 429, "resend cooldown");
  assert.equal((await readMailbox()).filter((message) => message.recipient === studentEmail).length, mailCountBeforeResend);
  const studentAuth = expectStatus(await request("/api/auth/verify-otp", {
    method: "POST", body: { email: studentEmail, code: studentCode },
  }), 201, "valid OTP verification");
  const studentToken = studentAuth.data.token;
  assert.ok(studentToken, "verification returns a session token");
  expectStatus(await request("/api/auth/register", { method: "POST", body: registrationData }), 409, "duplicate registration");
  const messagesBeforeDuplicateRace = (await readMailbox()).filter((message) => message.recipient === studentEmail).length;
  const duplicateRace = await Promise.all(Array.from({ length: 10 }, () =>
    request("/api/auth/register", { method: "POST", body: registrationData }),
  ));
  assert.ok(duplicateRace.every((result) => [409, 429].includes(result.status)), "concurrent repeat signup requests conflict or throttle safely");
  assert.equal((await readMailbox()).filter((message) => message.recipient === studentEmail).length, messagesBeforeDuplicateRace,
    "concurrent duplicate registration does not send duplicate OTP messages");
  expectStatus(await request("/api/auth/login", {
    method: "POST", body: { identifier: studentEmail, password: registrationData.password },
  }), 200, "valid student login");
  expectStatus(await request("/api/auth/login", {
    method: "POST", body: { identifier: studentEmail, password: "WrongPassword1" },
  }), 401, "invalid student login");
  expectStatus(await request("/api/auth/me", { token: studentToken }), 200, "JWT session validation");
  expectStatus(await request("/api/auth/me", { token: "expired-or-invalid-token" }), 401, "invalid JWT rejection");
  expectStatus(await request("/api/me/dashboard", { token: studentToken }), 200, "authenticated dashboard");
  expectStatus(await request("/api/me/learning", { token: studentToken }), 200, "authenticated learning view");
  expectStatus(await request("/api/notifications", { token: studentToken }), 200, "student notifications");

  const policy = expectStatus(await request("/api/auth/accept-policy"), 200, "policy versions").data;
  expectStatus(await request("/api/auth/accept-policy", {
    method: "POST",
    token: studentToken,
    body: { termsVersion: policy.termsVersion, privacyVersion: policy.privacyVersion, language: "mr", platform: "smoke" },
  }), 200, "policy consent");

  // A resend during cooldown is rejected without sending a second message.
  const deliveredBeforeResend = (await readMailbox()).filter((message) => message.recipient === studentEmail).length;
  expectStatus(await request("/api/auth/resend-otp", { method: "POST", body: { email: studentEmail } }), 410, "resend after completed flow");
  assert.equal((await readMailbox()).filter((message) => message.recipient === studentEmail).length, deliveredBeforeResend);

  // Wrong OTP attempts are atomically capped, including a final rejected guess.
  testIp = "192.0.2.13";
  const attemptsEmail = syntheticEmail();
  expectStatus(await request("/api/auth/register", { method: "POST", body: registration(attemptsEmail, syntheticMobile()) }), 200, "attempt-limit registration");
  const attemptsCode = await waitForCode(attemptsEmail);
  const wrongCode = (attemptsCode[0] === "0" ? "1" : "0") + attemptsCode.slice(1);
  for (let attempt = 1; attempt <= 4; attempt++) {
    expectStatus(await request("/api/auth/verify-otp", { method: "POST", body: { email: attemptsEmail, code: wrongCode } }), 400, `wrong OTP ${attempt}`);
  }
  expectStatus(await request("/api/auth/verify-otp", { method: "POST", body: { email: attemptsEmail, code: wrongCode } }), 429, "OTP attempt limit");
  expectStatus(await request("/api/auth/verify-otp", { method: "POST", body: { email: attemptsEmail, code: attemptsCode } }), 429, "OTP remains blocked after attempt limit");

  // Expiry is enforced in the handler, independent of Mongo TTL cleanup lag.
  const expiredEmail = syntheticEmail();
  expectStatus(await request("/api/auth/register", { method: "POST", body: registration(expiredEmail, syntheticMobile()) }), 200, "expiry registration");
  const expiredCode = await waitForCode(expiredEmail);
  await mongoose.connect(databaseUrl);
  testDbConnection = true;
  await mongoose.connection.db.collection("email_otps").updateOne(
    { email: expiredEmail, purpose: "REGISTER" },
    { $set: { expiresAt: new Date(Date.now() - 60_000) } },
  );
  await mongoose.disconnect();
  testDbConnection = false;
  expectStatus(await request("/api/auth/verify-otp", { method: "POST", body: { email: expiredEmail, code: expiredCode } }), 410, "expired OTP");

  // Password-reset acknowledgement is uniform for an unknown address; existing
  // synthetic accounts can complete reset through mocked email delivery.
  const unknownReset = syntheticEmail();
  expectStatus(await request("/api/auth/forgot-password", { method: "POST", body: { email: unknownReset } }), 200, "forgot-password generic response");
  assert.equal((await readMailbox()).some((message) => message.recipient === unknownReset), false);
  const resetEmail = studentEmail;
  expectStatus(await request("/api/auth/forgot-password", { method: "POST", body: { email: resetEmail } }), 200, "password reset request");
  const resetCode = await waitForCode(resetEmail, deliveredBeforeResend);
  expectStatus(await request("/api/auth/reset-password", {
    method: "POST", body: { email: resetEmail, code: resetCode, password: "NewSmokePass123", confirmPassword: "NewSmokePass123" },
  }), 200, "password reset completion");
  expectStatus(await request("/api/auth/login", {
    method: "POST", body: { identifier: resetEmail, password: "NewSmokePass123" },
  }), 200, "login after password reset");

  // Admin authentication and data boundary.
  const adminLogin = expectStatus(await request("/api/auth/login", {
    method: "POST", body: { identifier: adminUsername, password: adminPassword },
  }), 200, "admin login");
  const adminToken = adminLogin.data.token;
  expectStatus(await request("/api/admin/stats", { token: adminToken }), 200, "admin authorization");
  expectStatus(await request("/api/admin/stats", { token: studentToken }), 403, "student denied admin endpoint");
  expectStatus(await request("/api/admin/students", { token: studentToken }), 403, "student data denied to student role");

  await mongoose.connect(databaseUrl);
  testDbConnection = true;
  const dbConnectionsBeforeLoad = await mongoose.connection.db.admin().command({ serverStatus: 1 });
  const baselineDbConnections = dbConnectionsBeforeLoad.connections?.current ?? null;
  let peakDbConnections = baselineDbConnections;
  const sampleConnections = async () => {
    const dbStatus = await mongoose.connection.db.admin().command({ serverStatus: 1 });
    peakDbConnections = Math.max(peakDbConnections ?? 0, dbStatus.connections?.current ?? 0);
  };

  // Apply 10/50/100 concurrent waves to login, password-code issue, resend,
  // verification, and registration. Every response is checked against the
  // endpoint's success, validation, or deliberate 429 behavior.
  testIp = "192.0.2.15";
  await runAuthWaves("/api/auth/login", { identifier: adminUsername, password: adminPassword }, [200, 429], concurrencyResults, sampleConnections);

  const resetMailCount = (await readMailbox()).filter((message) => message.recipient === studentEmail).length;
  testIp = "192.0.2.16";
  await runAuthWaves("/api/auth/forgot-password", { email: studentEmail }, [200, 429], concurrencyResults, sampleConnections);
  const resetMailAfterRace = (await readMailbox()).filter((message) => message.recipient === studentEmail).length;
  assert.equal(resetMailAfterRace, resetMailCount + 1, "concurrent reset requests produce at most one email");

  testIp = "192.0.2.17";
  const resendMailCount = (await readMailbox()).filter((message) => message.recipient === sendRaceEmail).length;
  await runAuthWaves("/api/auth/resend-otp", { email: sendRaceEmail }, [429], concurrencyResults, sampleConnections);
  assert.equal((await readMailbox()).filter((message) => message.recipient === sendRaceEmail).length, resendMailCount,
    "concurrent resend calls during cooldown send no duplicate emails");

  testIp = "192.0.2.18";
  const verifyRaceEmail = syntheticEmail();
  expectStatus(await request("/api/auth/register", { method: "POST", body: registration(verifyRaceEmail, syntheticMobile()) }), 200, "verification load setup");
  const verifyRaceCode = await waitForCode(verifyRaceEmail);
  const wrongVerifyCode = (verifyRaceCode[0] === "0" ? "1" : "0") + verifyRaceCode.slice(1);
  await runAuthWaves("/api/auth/verify-otp", { email: verifyRaceEmail, code: wrongVerifyCode }, [400, 429], concurrencyResults, sampleConnections);

  // The registration waves use distinct synthetic accounts and one IP. Brevo
  // remains mocked and only test-domain recipients are accepted.
  testIp = "192.0.2.14";
  concurrencyEmails.push(sendRaceEmail);
  for (const users of [10, 50, 100]) {
    const batch = Array.from({ length: users }, () => {
      const email = syntheticEmail();
      concurrencyEmails.push(email);
      return { email, body: registration(email, syntheticMobile()) };
    });
    const start = performance.now();
    const results = await Promise.all(batch.map(async ({ body }) => {
      try {
        const response = await request("/api/auth/register", { method: "POST", body, timeoutMs: 60_000 });
        return response.status;
      } catch {
        return "transport-error";
      }
    }));
    const durationMs = performance.now() - start;
    const accepted = results.filter((status) => status === 200).length;
    const limited = results.filter((status) => status === 429).length;
    const otherErrors = results.filter((status) => status !== 200 && status !== 429).length;
    assert.equal(otherErrors, 0, `${users}-request load wave should have only success or intentional throttling`);
    concurrencyResults.push({
      virtualUsers: users,
      requests: results.length,
      durationMs,
      requestsPerSecond: Number((results.length / Math.max(0.001, durationMs / 1000)).toFixed(2)),
      accepted,
      rateLimited: limited,
    });
    await sampleConnections();
  }

  const otpDocs = await mongoose.connection.db.collection("email_otps").countDocuments({ email: { $in: concurrencyEmails } });
  const mockMessages = (await readMailbox()).filter((message) => concurrencyEmails.includes(message.recipient)).length;
  assert.equal(otpDocs, mockMessages, "one pending OTP record per mocked email send");
  assert.equal(mockMessages, new Set((await readMailbox()).filter((message) => concurrencyEmails.includes(message.recipient)).map((message) => message.recipient)).size,
    "no duplicate OTP email sends for a signup account");

  const sorted = [...requestLatencies].sort((a, b) => a - b);
  const percentile = (p) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]) : 0;
  const elapsedSec = Math.max(0.001, (performance.now() - suiteStarted) / 1000);
  console.log(JSON.stringify({
    result: "PASS",
    concurrentOtpSend: { simultaneousSignups: sendRace.length, emailsSent: 1 },
    requests: completedRequests,
    transportErrors: requestErrors,
    concurrency: concurrencyResults,
    rateLimitResponsesExpected: concurrencyResults.reduce((sum, item) => sum + item.rateLimited, 0),
    mockedEmails: mockMessages,
    duplicateEmailSends: 0,
    database: "isolated local MongoDB smoke database",
    latencyMs: { p50: percentile(0.50), p95: percentile(0.95), p99: percentile(0.99) },
    averageRequestsPerSecond: Number((completedRequests / elapsedSec).toFixed(2)),
    elapsedSeconds: Number(elapsedSec.toFixed(2)),
    mongodbConnections: {
      baselineCurrent: baselineDbConnections,
      peakObservedCurrent: peakDbConnections,
      observerConnectionIncluded: true,
    },
  }, null, 2));
} finally {
  await stopServer();
  if (!testDbConnection) {
    try {
      await mongoose.connect(databaseUrl);
      testDbConnection = true;
    } catch { /* test server may have failed before Mongo was reachable */ }
  }
  if (testDbConnection) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
  await fs.rm(temporaryDir, { recursive: true, force: true });
}
