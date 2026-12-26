# MPSC Pulse — Codebase Architecture

> Architecture reference for the repository as it exists today. This document describes the source and configuration; it does not claim that every optional integration is configured in every environment.

## 1. Product and technology

MPSC Pulse is a bilingual learning platform for MPSC exam preparation. It combines a student learning experience, an administrator content management system, and a server API in one Next.js application.

| Concern | Implementation |
|---|---|
| Runtime and routing | Next.js 16 App Router; React 19; JavaScript/JSX with a small TypeScript Next config |
| Styling | Tailwind CSS 4 and custom CSS/design tokens in `src/app/globals.css` |
| Data | MongoDB via Mongoose; numeric application IDs retained for URL and foreign-key compatibility |
| Authentication | JWT bearer tokens; bcryptjs password hashing; role looked up from the database for protected requests |
| Validation | Zod schemas in `src/server/validation.js` |
| Client data access | Axios wrapper/interceptors in `src/services/api.js`; React hook-form and Zod resolver for forms |
| UI | Shared controls, feedback, overlays, cards, charts, student/admin shells |
| Language | English and Marathi dictionaries and `I18nContext` |
| Mobile/native | Capacitor packages, native navigation/update/push hooks, Android config and native plugin template |
| External services | Razorpay payments, Cloudinary signed thumbnail uploads, Brevo email/OTP, Firebase Cloud Messaging |

## 2. Top-level repository map

```text
.
├── src/
│   ├── app/                 App Router pages, layouts, error boundaries and API routes
│   ├── components/          Shared UI, shells, admin tools, cards, charts, guards and legal pages
│   ├── context/             Auth, language, toast and mobile app update providers
│   ├── db/                  Mongo connection, schemas, indexes and model exports
│   ├── hooks/               Client hooks (query string helpers)
│   ├── lib/                 Shared browser-safe utilities, config, legal content and native links
│   ├── locales/             English and Marathi translation dictionaries
│   ├── server/              Auth, validation, integrations, seed and business services
│   └── services/            Browser API client
├── public/                  Static web assets, manifest and brand/content images
├── resources/               Capacitor icon and splash assets
├── android-template/        Native Android Razorpay plugin source template
├── capacitor.config.json    Capacitor app id/name and hosted web URL
├── next.config.ts           Security headers and legal URL redirects
├── package.json             Scripts and dependencies
└── ARCHITECTURE.md          This architecture reference
```

## 3. Application routing and screens

The route tree is under `src/app`. Route groups in parentheses organize code without adding a URL segment.

### Public and account pages

| URL | Source | Purpose |
|---|---|---|
| `/` | `app/page.jsx` | Welcome/entry page |
| `/login`, `/register` | `app/login`, `app/register` | Sign-in and account creation |
| `/forgot-password` | `app/forgot-password` | OTP-assisted password reset flow |
| `/language` | `app/language` | Language selection |
| `/terms-consent` | `app/terms-consent` | Required policy consent flow |
| `/terms`, `/privacy`, `/refund-policy`, `/copyright-policy` | matching `app/*/page.jsx` | Legal documents rendered from shared legal content |
| `/privacy-policy`, `/terms-and-conditions` | redirects in `next.config.ts` | Permanent aliases to `/privacy` and `/terms` |

`app/layout.jsx` provides document metadata and wraps the route tree in `AppProviders`. `app/globals.css` contains global styling. `app/error.jsx`, `app/global-error.jsx`, and `app/not-found.jsx` provide route-level, root-level, and not-found UI.

### Student application

`app/(student)/layout.jsx` applies the student route shell. `components/layout/StudentShell.jsx` owns the responsive navigation and shared student chrome. The route group includes:

| URL | Page | Role |
|---|---|---|
| `/home` | `home/page.jsx` | Dashboard and learning snapshot |
| `/courses`, `/courses/[id]` | `courses/*` | Browse catalog and inspect course content/enrollment |
| `/lectures/[id]` | `lectures/[id]` | Lecture player and progress tracking |
| `/materials`, `/materials/[id]` | `materials/*` | PDF material catalog and detail/access |
| `/tests`, `/tests/[id]` | `tests/*` | Quiz listing and quiz attempt experience |
| `/results/[id]` | `results/[id]` | Attempt results and review |
| `/my-learning` | `my-learning` | Enrollments and learner history |
| `/search` | `search` | Catalog search and suggestions |
| `/notifications` | `notifications` | Student notifications |
| `/profile`, `/settings` | `profile`, `settings` | User profile/preferences |
| `/support` | `support` | Support/help information |

`components/guards/RouteGuards.jsx` supplies `ProtectedRoute` and `AdminRoute` UI guards. These improve navigation and user feedback; API handlers still enforce server-side authentication/authorization.

### Admin application

`app/admin/layout.jsx` wraps administrator pages in `AdminShell` and an admin guard. Admin pages cover dashboard, courses and course detail/content builder, subjects, chapters, lectures, PDFs, quizzes and quiz builder, students, analytics, audit history, notifications, and settings. Most CRUD pages are compositions of `ResourceManager`, `DataTable`, and declarative definitions in `resourceConfigs.js`; specialized quiz/course editors have dedicated pages/components.

## 4. Request and component architecture

```mermaid
flowchart TD
  Browser[Browser or Capacitor WebView] --> Providers[AppProviders: auth, language, toast, app update]
  Providers --> Pages[App Router pages and shared components]
  Pages --> Client[services/api.js Axios client]
  Client --> Routes[src/app/api route handlers]
  Routes --> Guards[server/http.js, auth.js, ensureAdmin.js, validation.js]
  Routes --> Domain[server services: course content, admin entities, payments, OTP, gamification]
  Domain --> DB[db/connect.js and db/models.js]
  DB --> Mongo[(MongoDB)]
  Domain --> External[Brevo, Razorpay, Cloudinary, Firebase]
```

The browser calls same-origin `/api/...` endpoints through the Axios service. API route handlers are the server boundary: they parse input, validate it, check current user/admin access, connect to MongoDB, call model/business operations, and return a normalized JSON response. `server/http.js` centralizes handler wrapping and response/error helpers. Server-only integration credentials and database access are kept in `src/server` and `src/db`, not in browser components.

## 5. Data model and persistence

`src/db/connect.js` caches a Mongoose connection and in-flight promise on `globalThis`, which avoids opening a new pool during Next.js development reloads. It accepts `DATABASE_URL` or `MONGODB_URI`, uses a bounded connection pool, and disables buffering so unavailable DB operations fail promptly. `src/db/index.js` re-exports the connection and model layer.

`src/db/models.js` defines the collection schemas and exports `ALL_MODELS`. Application entities use numeric `_id` values via a `Counter` collection and `autoIncSchema`; `ser()` maps Mongo `_id` to public `id` in plain/lean results. Model schemas disable Mongoose version keys and generally manage timestamps explicitly in domain code.

| Model / collection | Main responsibility and relationships |
|---|---|
| `User` / `users` | Student/admin identity, password hash, role, profile, language, policy-consent and gamification state |
| `EmailOtp` / `email_otps` | Email OTPs by email and purpose; unique key and expiry TTL index |
| `Course` / `courses` | Course catalog, bilingual metadata, price/access and publication state |
| `Subject` / `subjects` | Subject taxonomy, optionally associated with courses |
| `Chapter` / `chapters` | Ordered course units; linked by `courseId` and optionally subject |
| `Lecture` / `lectures` | Video lesson metadata, order and chapter/course links |
| `Pdf` / `pdfs` | Study material metadata, external file URL and access/publication fields |
| `Quiz` / `quizzes` | Quiz configuration and course/chapter association |
| `Question` / `questions` | Quiz prompts, choices, answer and explanation data |
| `Enrollment` / `enrollments` | User-course access and enrollment state |
| `Payment` / `payments` | Razorpay order/payment lifecycle; order/payment IDs have partial unique indexes |
| `LectureProgress` / `lecture_progress` | Per-user lecture position, percentage, completion; unique user+lecture |
| `QuizAttempt` / `quiz_attempts` | Server-scored quiz attempt result, answer summary and metrics |
| `XpEvent` / `xp_events` | Auditable XP ledger; dedupe key by user/kind/reference |
| `UserBadge` / `user_badges` | Earned badges; unique user+badge code |
| `Notification` / `notifications` | Platform/student announcements and audience/course targeting |
| `AuditLog` / `audit_logs` | Admin actions and entity change trail |
| `SearchQuery` / `search_queries` | Search query count/history support |
| `AppSetting` / `app_settings` | Key/value runtime settings such as Android update policy |
| `Counter` / `counters` | Atomic numeric ID sequences for application collections |

Important relationships are expressed through numeric ID fields rather than Mongoose `ObjectId` references. Services and route handlers explicitly join/populate data with queries/aggregations. Index definitions in models enforce uniqueness for OTP, payment IDs, progress, XP deduplication and badges.

## 6. Server modules and domain responsibilities

| Module | Responsibility |
|---|---|
| `server/auth.js` | Extract/verify JWT, load current user/role, provide public user shape and auth requirement |
| `server/ensureAdmin.js` | Ensure configured administrator identity exists; used by admin authorization path |
| `server/http.js` | Standard success/error responses and handler wrapper |
| `server/validation.js` | Zod schemas for auth, catalog, course content, quizzes, progress, notifications, update policy and FCM token payloads |
| `server/services/adminEntities.js` | Entity registry, listing, filters, serialization, CRUD, duplication, bulk actions and audit logging for admin CMS |
| `server/services/courseContent.js` | Course chapter/content assembly and synchronization of lecture/PDF builders |
| `server/gamification.js` | XP event recording, level/badge/streak-related calculations and awards |
| `server/otp.js` | OTP create/verify/resend lifecycle and expiration/rate controls |
| `server/brevo.js` | Email delivery integration for account/OTP messages |
| `server/razorpay.js` | Razorpay environment, amount conversion, order/payment API and signature verification helpers |
| `server/cloudinary.js` | Signed upload parameters for course thumbnails |
| `server/fcm.js` | Firebase Admin initialization and push notification delivery/token support |
| `server/appUpdate.js` | Read/write Android update policy stored in app settings |
| `server/seed.js` | Demo/initial data creation; guarded/idempotent seed orchestration |
| `server/razorpay.test.js` | Signature/amount helper checks present in source (not a package script) |

`lib/config.js` holds policy version defaults, XP rules, level bands, badges, catalog labels and navigation definitions. `lib/legal.js` holds legal document versions/content. `lib/utils.js` has formatting, YouTube, slug, pagination and small shared helpers. `lib/nativeLinks.js` handles internal/external navigation for native shells.

## 7. API surface

All handlers are Next.js route handlers in `src/app/api`. Unless noted, handlers use the shared `handler` wrapper and JSON helper conventions. Authentication requirements are enforced individually by the route.

### Health and seed

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Liveness/database connection status; source also invokes seed-on-first-health behavior |
| `POST /api/seed` | Explicit seed operation, protected for administrator use |

### Identity and consent

| Method and path | Purpose |
|---|---|
| `POST /api/auth/register` | Register account and begin verification flow |
| `POST /api/auth/login` | Verify credentials and issue JWT |
| `GET /api/auth/me` | Return/update current-user profile data |
| `POST /api/auth/forgot-password` | Start reset OTP flow |
| `POST /api/auth/verify-otp` | Verify OTP |
| `POST /api/auth/resend-otp` | Resend OTP |
| `POST /api/auth/reset-password` | Apply new password after valid reset flow |
| `GET /api/auth/accept-policy` | Read policy versions/consent requirements |
| `POST /api/auth/accept-policy` | Store authenticated consent metadata |

### Learning/catalog and learner state

| Method and path | Purpose |
|---|---|
| `GET /api/courses`, `GET /api/courses/[id]` | Browse catalog and course detail/content |
| `GET /api/lectures/[id]` | Fetch lecture with access checks |
| `GET /api/pdfs`, `GET /api/pdfs/[id]` | Browse and fetch study material with access checks |
| `GET /api/quizzes`, `GET /api/quizzes/[id]` | Browse quiz data and quiz detail |
| `POST /api/quizzes/[id]/attempt`, `GET /api/quizzes/[id]/attempt` | Submit/scored attempt and retrieve attempt context/history |
| `GET /api/attempts/[id]` | Fetch a user-owned attempt/result |
| `POST /api/progress` | Update lecture progress and related completion/gamification state |
| `POST /api/enrollments` | Enroll/access course according to course pricing/access rules |
| `GET /api/me/dashboard`, `/api/me/learning`, `/api/me/analytics` | Authenticated learner dashboard, history and analytics |
| `GET /api/notifications` | Fetch applicable student announcements |
| `GET /api/search`, `/api/search/suggest` | Search catalog and provide query suggestions |

### Payments and app/mobile endpoints

| Method and path | Purpose |
|---|---|
| `POST /api/payments/create-order` | Authenticated course payment order creation |
| `POST /api/payments/verify` | Verify checkout payment signature and apply payment/enrollment |
| `GET /api/payments/status` | Read current user payment/enrollment status |
| `POST /api/payments/razorpay/webhook` | Verify and process Razorpay webhook events |
| `GET /api/app/update-info` | Public update-policy lookup for app clients |
| `PATCH /api/admin/app-update` | Admin read/write update policy |
| `POST /api/app/fcm-token` | Register/update authenticated push token |

### Administrator endpoints

| Method and path | Purpose |
|---|---|
| `GET /api/admin/[entity]`, `POST /api/admin/[entity]` | List/create a configured CMS entity |
| `GET /api/admin/[entity]/[id]`, `PATCH`/`POST`, `DELETE` | Read/update/delete entity record |
| `POST /api/admin/[entity]/bulk` | Bulk entity action |
| `GET /api/admin/courses/[id]/content`, `PUT` | Read/synchronize course lectures and PDFs |
| `GET /api/admin/stats` | Admin dashboard statistics |
| `GET /api/admin/analytics` | Platform analytics |
| `GET /api/admin/audit` | Search/filter audit log |
| `POST /api/admin/uploads/cloudinary-signature` | Generate signed thumbnail upload parameters |

The entity registry in `adminEntities.js` determines which entity names and model mappings generic CMS routes accept. The exact schemas, allowed actions, and filters are centralized there and in `server/validation.js`.

## 8. Main user flows

### Sign-in and account creation

1. The account page sends validated input to the auth API.
2. Registration/forgot-password use OTP helpers and Brevo delivery; OTP records are stored with purpose and expiry.
3. Login verifies the bcrypt hash and returns a signed JWT.
4. The client auth context persists/attaches the credential through the Axios client and resolves `/api/auth/me` for current state.
5. Protected route handlers verify the token, load the account and role, and return only the public user representation.

### Course access and learning

1. Student pages load published course/catalog data from catalog APIs.
2. A course may be free or paid; enrollment/payment state gates restricted lecture/PDF/quiz access.
3. Lecture progress is posted to `/api/progress`; persisted records support completion and learner dashboards.
4. Quiz answers are submitted to the server. The server reads canonical questions, scores the attempt, persists results, and awards gamification events; clients render the returned result.
5. Dashboard/history/analytics APIs aggregate enrollments, progress, attempts and XP data for the current user.

### Checkout

1. Authenticated client asks the server to create a Razorpay order for an eligible course.
2. Server validates course/payment values and persists a pending payment record.
3. Client checkout returns order/payment/signature data to `/api/payments/verify`; server verifies HMAC and reconciles payment state.
4. Razorpay webhook endpoint separately verifies webhook signatures and reconciles events, supporting asynchronous updates/idempotency.
5. Successful verified payment grants enrollment/access.

### Admin content management

1. Admin shell/guard gates the CMS UI; API routes enforce administrator permissions independently.
2. Generic entity pages use `resourceConfigs.js` to describe fields, lookups, filters and table columns.
3. `ResourceManager` loads lookups and drives CRUD through generic admin endpoints; `adminEntities.js` owns server-side mapping and persistence.
4. Course detail/content builder uses dedicated content endpoints and `courseContent.js` to synchronize nested lecture/PDF structures.
5. Changes are captured in `AuditLog`; dashboard and analytics endpoints aggregate platform data.

## 9. Client-side shared systems

| Path | Contents |
|---|---|
| `context/AppProviders.jsx` | Provider composition plus Capacitor back-button and native navigation handling |
| `context/AuthContext.jsx` | Current user/session, login/logout and account refresh |
| `context/I18nContext.jsx` | Dictionary lookup, language state/persistence and translated text helper |
| `context/ToastContext.jsx` | App-wide transient feedback API |
| `context/AppUpdateContext.jsx` | Native app update state/actions and update policy interaction |
| `components/update/UpdateGate.jsx` | Blocking/optional update presentation |
| `components/layout/*` | Student, admin and auth shells plus brand mark |
| `components/ui/*` | Buttons, inputs, badges, progress, tabs, overlays, loaders, empty/error states |
| `components/cards/ContentCards.jsx` | Course, lecture, PDF, quiz and activity cards |
| `components/charts/Charts.jsx` | Dashboard/chart/heat-strip visualizations |
| `components/admin/*` | Reusable CMS resource manager, config, tables, thumbnail upload and content builder |
| `components/legal/LegalPage.jsx` | Shared legal document renderer |
| `hooks/useQuery.js` | Query string and query parameter hooks |

`locales/en/index.js` and `locales/mr/index.js` provide matching nested dictionaries. `services/api.js` centralizes API calls and auth headers/interceptors; pages use it instead of duplicating raw transport configuration.

## 10. Configuration, assets and deployment shape

`package.json` scripts are `dev`, `build`, `start`, `lint`, and `typecheck`. `next.config.ts` sets content-type sniffing, referrer, frame, permissions and HSTS headers and permanent legal aliases. `tsconfig.json` enables JS/JSX, strict TypeScript checking where applicable, the `@/*` alias to `src/*`, and Next plugins. `eslint.config.mjs` and `postcss.config.mjs` configure linting and Tailwind processing.

Environment variables referenced by code/documentation include:

| Variable | Use |
|---|---|
| `DATABASE_URL` or `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` or supported auth secret fallback | JWT signing/verification |
| `JWT_EXPIRES_IN` | Token expiry override (documented default: seven days) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_MOBILE` | Bootstrap/configured admin identity |
| Razorpay key ID/secret and webhook secret | Checkout, server API and webhook verification |
| Cloudinary cloud/key/secret | Signed image upload |
| Brevo API key/sender configuration | Email/OTP delivery |
| Firebase service account/project credentials | FCM token/push operations |

`public/` contains image assets, `manifest.webmanifest`, and `icon.svg`. `resources/` contains native splash/icon assets. `capacitor.config.json` identifies Android package `in.mpscpulse.app`, names the app, and points at the hosted `https://www.mpscpulse.in` web application with cleartext disabled. `android-template/RazorpayNativePlugin.java` is a native plugin template. These files show a Capacitor integration path; a full generated Android project is not part of this repository tree.

## 11. Security and trust boundaries

- Password hashing, JWT signing, payment signature verification, database access, upload signing and service credentials are server-side responsibilities.
- Role and user state are resolved from MongoDB on protected requests rather than trusted from client-provided claims alone.
- Quiz scoring uses stored server-side answers; public quiz payloads should not be treated as the answer key.
- Access to restricted course content is checked by server routes using course/enrollment state.
- Zod validation provides structured input boundaries; `server/http.js` standardizes handled errors.
- `next.config.ts` installs baseline browser security headers.
- Policy versions and consent metadata are represented in configuration and user data.
- Razorpay order/payment identifiers, progress, OTPs, badges and XP deduplication use database indexes to constrain duplicate records.

## 12. Repository inventory by source area

This inventory records the concrete source files, including files that are small wrappers or route aliases.

<details>
<summary>App pages, layouts and errors</summary>

`src/app/layout.jsx`, `globals.css`, `page.jsx`, `error.jsx`, `global-error.jsx`, `not-found.jsx`; public pages `login/page.jsx`, `register/page.jsx`, `forgot-password/page.jsx`, `language/page.jsx`, `terms-consent/page.jsx`, `terms/page.jsx`, `privacy/page.jsx`, `refund-policy/page.jsx`, `copyright-policy/page.jsx`; student pages `src/app/(student)/layout.jsx`, `home/page.jsx`, `courses/page.jsx`, `courses/[id]/page.jsx`, `lectures/[id]/page.jsx`, `materials/page.jsx`, `materials/[id]/page.jsx`, `tests/page.jsx`, `tests/[id]/page.jsx`, `results/[id]/page.jsx`, `my-learning/page.jsx`, `search/page.jsx`, `notifications/page.jsx`, `profile/page.jsx`, `settings/page.jsx`, `support/page.jsx`; admin pages `admin/layout.jsx`, `admin/page.jsx`, `admin/courses/page.jsx`, `admin/courses/[id]/page.jsx`, `admin/subjects/page.jsx`, `admin/chapters/page.jsx`, `admin/lectures/page.jsx`, `admin/pdfs/page.jsx`, `admin/quizzes/page.jsx`, `admin/quizzes/[id]/page.jsx`, `admin/students/page.jsx`, `admin/analytics/page.jsx`, `admin/audit/page.jsx`, `admin/notifications/page.jsx`, `admin/settings/page.jsx`.

</details>

<details>
<summary>API route files</summary>

`api/health/route.js`, `api/seed/route.js`; `api/auth/{register,login,me,forgot-password,verify-otp,resend-otp,reset-password,accept-policy}/route.js`; `api/courses/route.js`, `api/courses/[id]/route.js`; `api/lectures/[id]/route.js`; `api/pdfs/route.js`, `api/pdfs/[id]/route.js`; `api/quizzes/route.js`, `api/quizzes/[id]/route.js`, `api/quizzes/[id]/attempt/route.js`; `api/attempts/[id]/route.js`; `api/progress/route.js`, `api/enrollments/route.js`; `api/me/{dashboard,learning,analytics}/route.js`; `api/search/route.js`, `api/search/suggest/route.js`; `api/notifications/route.js`; `api/payments/{create-order,verify,status}/route.js`, `api/payments/razorpay/webhook/route.js`; `api/app/update-info/route.js`, `api/app/fcm-token/route.js`; `api/admin/[entity]/route.js`, `api/admin/[entity]/[id]/route.js`, `api/admin/[entity]/bulk/route.js`, `api/admin/courses/[id]/content/route.js`, `api/admin/stats/route.js`, `api/admin/analytics/route.js`, `api/admin/audit/route.js`, `api/admin/app-update/route.js`, `api/admin/uploads/cloudinary-signature/route.js`.

</details>

<details>
<summary>Shared code, data and assets</summary>

Components: `components/admin/{CourseContentBuilder,DataTable,ResourceManager,ThumbnailField,resourceConfigs}.jsx`, `components/cards/ContentCards.jsx`, `components/charts/Charts.jsx`, `components/guards/RouteGuards.jsx`, `components/layout/{AdminShell,AuthShell,Brand,StudentShell}.jsx`, `components/legal/LegalPage.jsx`, `components/ui/{feedback,index,overlays,primitives}.jsx`, `components/update/UpdateGate.jsx`. Context: `context/{AppProviders,AppUpdateContext,AuthContext,I18nContext,ToastContext}.jsx`. Server: `server/{appUpdate,auth,brevo,cloudinary,ensureAdmin,fcm,gamification,http,otp,razorpay,razorpay.test,seed,validation}.js`, `server/services/{adminEntities,courseContent}.js`. Data/client/shared: `db/{connect,index,models}.js`, `hooks/useQuery.js`, `lib/{config,legal,nativeLinks,utils}.js`, `locales/{en,mr}/index.js`, `services/api.js`. Static: `public/{icon.svg,manifest.webmanifest,brand and supplied JPEG/PNG imagery}`, `resources/{icon.png,splash.png}`, `android-template/RazorpayNativePlugin.java`.

</details>

## 13. Notes for maintainers

- Add page navigation and screen composition under `src/app`; keep domain behavior in route handlers or `src/server/services` rather than embedding privileged logic in client components.
- Add/alter persistent entities in `src/db/models.js`, including explicit collection names and indexes, and update relevant validation and admin entity configuration.
- Preserve the numeric ID convention unless intentionally migrating route parameters, foreign keys, seed data and JWT subject handling together.
- Keep browser-safe shared helpers in `src/lib`; keep credentials and integrations in server-only modules.
- Add user-facing strings to both locale dictionaries so English and Marathi remain aligned.
- The README describes the advertised environment and deployment workflow; verify current environment variables and deployed service configuration separately when operating the platform.
