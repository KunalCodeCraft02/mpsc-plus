import crypto from "node:crypto";

/** Stable digest prevents raw account identifiers and IP addresses being stored. */
export function rateLimitKey(scope, identifier, windowStartMs) {
  return crypto
    .createHash("sha256")
    .update(`${scope}\0${String(identifier).trim().toLowerCase()}\0${windowStartMs}`)
    .digest("hex");
}

export function rateLimitWindow(now, windowSec) {
  const windowMs = windowSec * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  return { windowStart, resetAt: windowStart + windowMs };
}
