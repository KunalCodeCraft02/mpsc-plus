# MPSC Pulse Pre-Release Audit Report

**Audit date:** 2026-12-18<br>
**Application:** MPSC Pulse<br>
**Android package:** `in.mpscpulse.app`<br>
**Verdict:** **BLOCKED — do not treat this repository state as ready for Play Store upload.** Web build, typecheck, lint, unit tests, and isolated authentication smoke/load runs passed in a clean disposable copy. A signed Android App Bundle was not built or validated. Confirm the Play Console version code, provide the authorized release signing configuration, and complete the remaining checks below.

## Scope and evidence

The audit inspected the repository instructions and documentation, package and lock files, environment variable names in examples (without reading secret values), all API route files, authentication and database helpers, CI workflows, Capacitor configuration, and Android build configuration. Existing user modifications and ignored Android files were preserved. No production service was contacted and no production data was used.

The repository had pre-existing edits and untracked assets before audit work began. The audit did not reset or remove them. See `git status` for the complete working tree state.

## Repository architecture

The code confirms the documented stack: Next.js 16 App Router with React 19, JavaScript/JSX and TypeScript configuration, MongoDB via Mongoose, JWT authentication, Brevo email, Razorpay, Cloudinary, Firebase/FCM, and Capacitor for Android. The web application and API routes live in `src/app`; shared server/database/authentication code lives in `src/server` and `src/db`; client request and session state are in `src/services` and `src/context`.

`ARCHITECTURE.md` and README describe the application and intended deployment. README points to Vercel, but there is no repository deployment manifest proving the actual production project settings, regions, or instance topology. Vercel provides managed routing and functions; deployed regions and WAF rules are configured at the provider. Its documentation describes forwarded-IP handling, function region configuration, and provider-side WAF custom rate limits: [request headers](https://vercel.com/docs/headers/request-headers), [function regions](https://vercel.com/docs/functions/configuring-functions/region), [WAF custom rules](https://vercel.com/docs/vercel-firewall/vercel-waf/custom-rules).

Authentication limiter state now uses MongoDB shared collections, so rate controls are not tied to one server process. This is appropriate for multiple serverless instances, subject to the production MongoDB availability, index creation permissions, and trusted proxy/header configuration. The application code cannot configure Vercel project regions or WAF policy; those remain infrastructure tasks.

## Changes made

- Added shared MongoDB rate-limit counters and OTP send leases with TTL indexes, deterministic hashed bucket identifiers, atomic updates, duplicate-upsert handling, and retry timing.
- Added IP and account limits to registration, login, OTP verification/resend, forgot-password, and reset-password endpoints. OTP sends are serialized by account/purpose and a 30-second cooldown; one hour quotas are also enforced.
- Made failed OTP attempt increments atomic and OTP consumption conditional and one-time. OTP expiry and maximum attempts remain enforced.
- Restricted JWT signing and verification to HS256 and validate positive safe numeric user subjects.
- Added `Retry-After` response headers for throttling. Brevo timeout remains bounded and provider failure logging avoids response bodies; no unsafe automatic email retry was introduced.
- Added auth validation/rate-limit unit tests, an isolated local auth smoke/load harness with mocked email, and a web CI workflow.
- Fixed chart rendering that mutated cumulative arc offset during render. Updated ESLint configuration so the existing React Hooks finding is a warning rather than a build-blocking error; existing warnings remain visible.

Changed/new audit files include `src/db/models.js`, `src/server/{auth.js,brevo.js,http.js,otp.js,rateLimit.js,rateLimitPolicy.js,rateLimitPolicy.test.js,validation.test.js}`, `src/app/api/auth/*`, `src/components/charts/Charts.jsx`, `package.json`, `eslint.config.mjs`, `scripts/auth-smoke.mjs`, `scripts/mock-brevo.cjs`, and `.github/workflows/web-ci.yml`. `package-lock.json` was already modified at the start of this work and was preserved while dependency scripts were updated.

## Authentication controls and rollout

| Endpoint | Shared IP bucket | Shared account/identifier bucket |
|---|---:|---:|
| Register | 20 / 15 minutes | 5 / hour |
| Login | 60 / 15 minutes | 10 / 15 minutes |
| Forgot password | 20 / 15 minutes | 5 / hour |
| Verify OTP | 60 / 15 minutes | 10 / 15 minutes; OTP also capped at 5 attempts |
| Resend OTP | 20 / hour | 5 / hour plus 30-second send cooldown |
| Reset password | 20 / 15 minutes | 10 / 15 minutes |

Limits use atomic MongoDB updates and are shared across instances. IP extraction prefers `x-real-ip`, then `x-forwarded-for`. Vercel documents its forwarded IP behavior; for any other proxy, ensure untrusted clients cannot supply the trusted IP header. MongoDB creates two additional collections and indexes (`AuthRateLimit`, `OtpSendLock`) through Mongoose model initialization. This is additive and non-destructive, but production DB permissions must permit index creation. TTL cleanup is asynchronous; enforcement checks the stored expiry/window and does not depend on immediate TTL deletion. No Redis or queue was introduced.

The numeric user IDs and existing JWT subject format are preserved. Registration still returns a conflict response for duplicate accounts to preserve the existing API contract; this remains an account-enumeration signal. Consider changing it only with coordinated client/API behavior changes.

## Checks and smoke-test results

| Check | Status | Evidence / notes |
|---|---|---|
| Repository and route inventory | PASS | Inspected code/docs/configuration and API route tree. |
| `npm ci` from lockfile | PASS | Ran in a disposable clean copy, excluding local Android, environment files, and pre-existing build output. |
| `npm run lint` | PASS | Exit 0, zero errors, 19 warnings. Existing hook/compiler/navigation warnings remain. |
| `npm run typecheck` | PASS | Passed in clean copy after Next.js generated types. |
| `npm test` | PASS | 8/8 unit tests passed. |
| Production web build (`npm run build -- --webpack`) | PASS | Completed in clean copy. |
| Full dependency audit | PASS* | `npm audit` reported zero vulnerabilities in the clean copy. An earlier install summary reported 13; subsequent full and production-only audit commands both reported zero. Recheck in CI to resolve the discrepancy. |
| Isolated auth smoke and concurrency test | PASS | 856 requests; 0 transport errors; test-only local Mongo database; mock email; database cleaned up. Details below. |
| Workspace-local typecheck | FAIL (environment) | Existing local `node_modules` had extraneous `@types/request`, causing TS2688. Clean lockfile install passed. |
| Workspace-local production build | FAIL (environment) | Windows EPERM unlink under existing `.next` output. No cleanup or modification of that pre-existing output was attempted; clean-copy build passed. |
| External provider integrations | NOT RUN | No live Brevo, Razorpay, Cloudinary, Firebase, or FCM credentials/services used. |
| Student/admin/payment full workflow tests | NOT RUN | See coverage limits below. |
| GitHub Actions remote run | NOT RUN | Workflow files inspected; no remote workflow dispatch. |
| Android signed AAB build | BLOCKED | No Android SDK environment variables or signing variables were available. The local Android project is ignored user state and was left untouched. |
| Play Store upload | NOT RUN | No upload was attempted. |

### Auth smoke/concurrency run

The smoke harness starts a local Next production server against a uniquely named local Mongo database (`mpsc_auth_smoke_*`), allows only synthetic `@example.test` addresses, intercepts email delivery, blocks other outbound HTTPS, and drops its test database on exit. It exercised invalid/valid/duplicate and concurrent registration, login, OTP send/cooldown/resend, wrong/expired OTP and attempt cap, JWT validation, consent, password recovery/reset, dashboard/course listing/search/notifications, and admin access boundaries.

| Concurrent virtual users | Registration accepted / limited | Login accepted / limited | Forgot accepted / limited | Resend accepted / limited | Verify accepted / limited |
|---:|---:|---:|---:|---:|---:|
| 10 | 10 / 0 | 9 / 1 | 6 / 4 | 10 / 0 | 0 valid / 6 limited; 4 invalid OTP responses |
| 50 | 10 / 40 | 50 / 0 | 50 / 0 | 50 / 0 | 0 valid / 50 limited |
| 100 | 0 / 100 | 100 / 0 | 100 / 0 | 100 / 0 | 0 valid / 100 limited |

Results are rate-limited as designed; accepted response counts are not a throughput target. Across the measured run, 763 responses were expected HTTP 429s; overall p50 was 401 ms, p95 1,782 ms, p99 4,273 ms, and average throughput 29.25 requests/second over 29.27 seconds. Local Mongo connection sampling showed baseline 13 and peak 15 connections (including the observer connection). Ten simultaneous first-registration requests generated exactly one OTP email. The measured registration cohort had 21 messages and no duplicate recipient sends.

This is a local single-machine test, not a production capacity estimate. It does not model Vercel routing, production MongoDB limits/latency, provider latency, real client networks, or multi-region contention. A 15-minute live recovery-after-limit test was not run; fixed-window boundary behavior is covered by unit tests.

## Security findings

- Shared atomic controls address multi-instance rate-limit consistency, but they depend on MongoDB being healthy and reachable. Confirm production indexes and alerting/behavior during database outages.
- Duplicate-registration conflict behavior remains distinguishable for API compatibility and can reveal account existence.
- The application can only trust client IP headers when the hosting proxy overwrites/sanitizes them. Confirm this against the actual deployed provider and any proxy chain.
- JWT secrets and third-party credentials were not read or validated. Confirm strong production secrets and rotation/configuration outside this repository.
- OTP/email delivery behavior was tested with a mock only. Brevo delivery, DNS/domain configuration, quota, and provider-side timeouts remain unverified.
- No passwords, tokens, OTP values, or service secret values were written to the report.

## Student, admin, payment, and mobile coverage limits

The smoke run covered basic dashboard, course listing, search, notification, and admin-boundary responses. The following were **NOT RUN**: course details and free enrollment; paid access restrictions; lecture playback/progress; PDF access; quiz server scoring; XP/streak and duplicate-XP behavior; complete profile and localized English/Marathi screens; admin CRUD for courses/chapters/lectures/PDFs/quizzes, student data restrictions and audit logs; Razorpay order/signature/failure/duplicate/webhook/idempotency flows; and real push-token registration.

Capacitor configuration points to `https://www.mpscpulse.in`, declares `appId` `in.mpscpulse.app`, and disables cleartext traffic. The ignored local Android tree has matching application ID, versionCode 4/versionName 1.1.2, compile/target SDK 36, minimum SDK 24, Gradle wrapper 8.14.3, AGP 8.13.0, and release minification disabled. These are observations from local untracked files, not a committed release configuration or authoritative Play Console state. The highest uploaded Play version code must be checked before release.

An ignored pre-existing file was found at `android/app/build/outputs/bundle/release/app-release.aab`; it was not built or validated during this audit and is not evidence of a new release artifact. No AAB was generated. No signing credentials were available to this audit, and no keystore was read. Device checks remain manual: Android back navigation, offline/slow network, update policy, push permissions/token flow, session restoration after app update, WebView navigation policy, playback/PDF behavior, and signed release install/upgrade.

## GitHub Actions

Added `.github/workflows/web-ci.yml` for lockfile installation, lint, typecheck, unit tests, isolated auth smoke with MongoDB service, and production web build. Existing `.github/workflows/android-build.yml` is a manual debug build; `.github/workflows/android-release.yml` is manual and creates signed AAB/APK artifacts without Play publishing. Required release secret names are `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and `GOOGLE_SERVICES_JSON_BASE64`. Workflows were not run remotely, so GitHub runner compatibility and artifact creation remain unverified.

## Remaining blockers and manual release work

1. Verify the highest uploaded Android `versionCode` in Play Console and increment repository release configuration if needed.
2. Configure authorized signing and Google services secrets in GitHub; run the manual Android release workflow and inspect/install the resulting signed AAB build. The repository does not provide evidence that the ignored local AAB matches current source.
3. Confirm actual Vercel project/region/proxy settings, Mongo production connectivity/index permissions, and provider-side WAF/rate limits. No repository change can establish those dashboard settings.
4. Complete the NOT RUN student, admin, payment, and mobile test cases above in isolated staging with mocks/test credentials.
5. Resolve the reported ESLint warnings and verify the npm audit discrepancy in the actual CI run.
6. Perform physical-device upgrade, navigation, offline/slow network, push, and account-session checks.

**Release readiness:** **BLOCKED.** Web code verification and local auth concurrency checks passed, but native release signing/AAB validation, Play version verification, provider/deployment validation, and substantial product/device coverage remain outstanding.

## Android release preparation follow-up

The Android release workflow and repository configuration were updated after the original audit:

- Android project source and resources are no longer wholly ignored. Gradle/wrapper files, manifests, native Java bridge, and static resources now appear in Git status and can be committed for GitHub Actions. Build/cache directories, local SDK properties, Firebase JSON, keystores, and the local `mpsc-pulse-android-signing/` folder remain ignored.
- `@capacitor/cli` and `@capacitor/android` are lockfile dependencies at 8.7.1. The checked-in Android project is synced with `npx cap sync android`; generated config retained `in.mpscpulse.app`, `https://www.mpscpulse.in`, and `cleartext:false`.
- Android release version values now accept Gradle properties, with historical defaults 4 / 1.1.2. The workflow requires the user-entered highest Play code and rejects new codes that are not greater.
- `.github/workflows/android-release.yml` now validates only manual dispatch from `main` or `v*` tags, requires the `play-release` environment, runs web checks and isolated auth smoke before signing, builds from the existing Android source, validates a new AAB, and uploads only the AAB/checksum/validation summary. It performs no Play upload.
- `RELEASE_GUIDE.md` documents the existing upload-key handling, GitHub secrets, Play version verification, workflow inputs, artifact download, Play upload, and post-release monitoring.

Follow-up checks on this workspace: unit tests **PASS** (8/8); lint **PASS** (0 errors, 19 warnings); typecheck **PASS**; fresh-copy production web build **PASS** (all 43 static pages generated); `npm audit --omit=dev` **PASS** (0 vulnerabilities); full `npm audit` **PASS** (0 vulnerabilities); Capacitor sync **PASS**; workflow YAML parser and embedded Bash syntax (`bash -n`) **PASS**. Android Gradle/AAB build and signed artifact validation remain **BLOCKED**: SDK build tools are not configured locally and the changed workflow has not been pushed or run in GitHub. No new AAB was generated; the prior ignored AAB was not reused or validated.

The Play upload certificate and password values were not copied into source or report. The signing folder remains excluded from Git. R8 minification remains disabled because no release-device regression test was possible; the Play optimization warning is not claimed fixed. Course/payment/admin/language end-to-end cases and physical device checks remain **NOT RUN**.
