import test from "node:test";
import assert from "node:assert/strict";
import { loginSchema, registerSchema, verifyOtpSchema } from "./validation.js";

const validRegistration = {
  name: "Test Student",
  email: "student@example.test",
  mobile: "9876543210",
  password: "SecurePass123",
  confirmPassword: "SecurePass123",
  acceptedTerms: true,
};

test("registration validates required identity, password match, and consent", () => {
  assert.equal(registerSchema.safeParse(validRegistration).success, true);
  assert.equal(registerSchema.safeParse({ ...validRegistration, acceptedTerms: false }).success, false);
  assert.equal(registerSchema.safeParse({ ...validRegistration, confirmPassword: "different" }).success, false);
  assert.equal(registerSchema.safeParse({ ...validRegistration, mobile: "123" }).success, false);
});

test("login accepts identifier/password and rejects an empty password", () => {
  assert.equal(loginSchema.safeParse({ identifier: "student@example.test", password: "x" }).success, true);
  assert.equal(loginSchema.safeParse({ identifier: "student@example.test", password: "" }).success, false);
});

test("OTP input requires a valid email and exactly six digits", () => {
  assert.equal(verifyOtpSchema.safeParse({ email: "Student@example.test", code: "012345" }).success, true);
  assert.equal(verifyOtpSchema.safeParse({ email: "bad", code: "12345" }).success, false);
});
