import crypto from "node:crypto";
import { connectDb, AuthRateLimit, OtpSendLock } from "@/db";
import { HttpError } from "./auth";
import { rateLimitKey, rateLimitWindow } from "./rateLimitPolicy";

let indexesPromise;
async function ensureRateLimitIndexes() {
  if (!indexesPromise) {
    indexesPromise = Promise.all([AuthRateLimit.createIndexes(), OtpSendLock.createIndexes()]).catch((error) => {
      indexesPromise = undefined;
      throw error;
    });
  }
  await indexesPromise;
}

/**
 * Consume one shared fixed-window token. MongoDB's atomic increment and the
 * deterministic document id make this consistent across Vercel instances.
 */
export async function consumeRateLimit({ scope, identifier, limit, windowSec, now = Date.now() }) {
  const { windowStart, resetAt } = rateLimitWindow(now, windowSec);
  const windowMs = windowSec * 1000;
  const id = rateLimitKey(scope, identifier, windowStart);

  await connectDb();
  await ensureRateLimitIndexes();
  let record;
  try {
    record = await AuthRateLimit.findOneAndUpdate(
      { _id: id },
      {
        $inc: { count: 1 },
        $setOnInsert: { expiresAt: new Date(resetAt + windowMs) },
      },
      { upsert: true, returnDocument: "after" },
    ).lean();
  } catch (error) {
    // A simultaneous first request may win the upsert; retry as a plain atomic
    // increment against the row it created.
    if (error?.code !== 11000) throw error;
    record = await AuthRateLimit.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 } },
      { returnDocument: "after" },
    ).lean();
  }

  if (!record || record.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));
    throw new HttpError(429, "Too many requests. Please try again later.", retryAfterSec);
  }
  return { remaining: Math.max(0, limit - record.count), resetAt };
}

function clientIp(request) {
  // On Vercel and a correctly configured reverse proxy, x-real-ip is replaced
  // by the edge. For other proxies, configure that same trusted header and
  // strip any client-supplied value before forwarding.
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim() || "unknown";
  return "unknown";
}

/** Apply one IP bucket plus optional normalized account buckets. */
export async function enforceAuthRateLimits(request, { route, ip: ipPolicy, account }) {
  const address = clientIp(request);
  if (ipPolicy !== false && address !== "unknown") {
    await consumeRateLimit({ scope: `${route}:ip`, identifier: address, limit: ipPolicy?.limit ?? 30, windowSec: ipPolicy?.windowSec ?? 900 });
  }
  if (account) {
    await consumeRateLimit({
      scope: `${route}:account`,
      identifier: account.identifier,
      limit: account.limit,
      windowSec: account.windowSec,
    });
  }
}

/** Claim a short distributed send lease for one email + OTP purpose. */
export async function acquireOtpSendLock(email, purpose) {
  await connectDb();
  await ensureRateLimitIndexes();
  const id = crypto.createHash("sha256").update(`${email}\0${purpose}`).digest("hex");
  const token = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30_000);
  try {
    await OtpSendLock.create({ _id: id, token, expiresAt });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const acquired = await OtpSendLock.findOneAndUpdate(
      { _id: id, expiresAt: { $lte: now } },
      { $set: { token, expiresAt } },
      { returnDocument: "after" },
    ).lean();
    if (!acquired) throw new HttpError(429, "A verification email is already being sent. Please try again shortly.", 5);
  }
  return async () => {
    await OtpSendLock.deleteOne({ _id: id, token });
  };
}
