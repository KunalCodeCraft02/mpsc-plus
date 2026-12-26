import test from "node:test";
import assert from "node:assert/strict";
import { rateLimitKey, rateLimitWindow } from "./rateLimitPolicy.js";

test("rate-limit keys normalize account identifiers and isolate scopes/windows", () => {
  assert.equal(rateLimitKey("login", "USER@example.com", 0), rateLimitKey("login", "user@example.com", 0));
  assert.notEqual(rateLimitKey("login", "user@example.com", 0), rateLimitKey("register", "user@example.com", 0));
  assert.notEqual(rateLimitKey("login", "user@example.com", 0), rateLimitKey("login", "user@example.com", 60_000));
  assert.equal(rateLimitKey("login", "user@example.com", 0).length, 64);
});

test("fixed windows return a shared start and reset boundary", () => {
  assert.deepEqual(rateLimitWindow(125_000, 60), { windowStart: 120_000, resetAt: 180_000 });
  assert.deepEqual(rateLimitWindow(179_999, 60), { windowStart: 120_000, resetAt: 180_000 });
  assert.deepEqual(rateLimitWindow(180_000, 60), { windowStart: 180_000, resetAt: 240_000 });
});
