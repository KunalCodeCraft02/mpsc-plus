import { handler, body, ok } from "@/server/http";
import { resendOtp, PURPOSE } from "@/server/otp";
import { resendOtpSchema } from "@/server/validation";
import { enforceAuthRateLimits } from "@/server/rateLimit";

/**
 * Issue a fresh signup code. The previous code stops working immediately, and
 * the cooldown / hourly cap in `@/server/otp` guards against resend abuse.
 */
export const POST = handler(async (request) => {
  await enforceAuthRateLimits(request, { route: "resend-otp", ip: { limit: 20, windowSec: 3600 } });
  const data = resendOtpSchema.parse(await body(request));
  await enforceAuthRateLimits(request, {
    route: "resend-otp",
    ip: false,
    account: { identifier: data.email, limit: 5, windowSec: 3600 },
  });
  const { expiresInSec, resendAfterSec } = await resendOtp({
    email: data.email,
    purpose: PURPOSE.REGISTER,
  });
  return ok({ sent: true, email: data.email, expiresInSec, resendAfterSec });
});
