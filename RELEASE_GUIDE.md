# MPSC Pulse Android Release Guide

This process builds a **new signed Android App Bundle** from the Android source in this repository. It does not publish to Google Play. The release workflow is restricted to a manual run on `main` or a version tag such as `v1.2.0`, and the GitHub `play-release` environment can require reviewer approval before it exposes signing secrets.

## Before the first run

### 1. Keep the existing Play upload key safe

The local `mpsc-pulse-android-signing/` folder currently contains an upload keystore and related signing material. That folder is intentionally excluded from Git. Do not add it to a commit, upload it as a workflow artifact, send it in chat/email, or replace it with a newly generated key. Use the same upload key already registered for MPSC Pulse in Play App Signing.

If the key is stored elsewhere, locate the original `.jks`/`.keystore` file and its alias/passwords from your secure backup. The `CREDENTIALS-DELETE-AFTER-SAVING.txt` file may contain sensitive values; keep it private and remove any insecure duplicate after safely recording the secrets in GitHub. Do not use an old `.aab` as a release artifact.

To check an existing key locally without sharing the password, use Java's keytool and let it prompt:

```powershell
keytool -list -v -keystore "C:\secure\mpsc-upload-key.jks" -alias YOUR_ALIAS
```

Compare the certificate SHA-256 fingerprint with the Play Console upload-key certificate. The workflow also compares the selected alias with the protected `ANDROID_UPLOAD_CERT_SHA256` environment variable if you configure it.

### 2. Base64-encode the keystore on Windows

Base64 is an encoding, not encryption. The encoded value is still a signing secret. Avoid saving it in a text file or committing it.

In PowerShell, copy the encoding directly to the clipboard, paste it into the GitHub secret form, then clear the clipboard:

```powershell
$keyBytes = [System.IO.File]::ReadAllBytes("C:\secure\mpsc-upload-key.jks")
[Convert]::ToBase64String($keyBytes) | Set-Clipboard
# Paste into the GitHub Actions secret value, then:
Set-Clipboard -Value ""
Remove-Variable keyBytes
```

Use the exact original binary keystore and verify that you know its store password, key alias, and key password. Do not use an exported certificate in place of the keystore.

### 3. Configure GitHub Actions secrets and environment

In the GitHub repository, open **Settings → Environments**, create an environment named `play-release`, and restrict allowed deployment branches/tags to `main` and approved version tags. Add required reviewers if available. Then add these **environment secrets** under `play-release`:

| Secret name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 encoding of the existing Play upload keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore/store password |
| `ANDROID_KEY_ALIAS` | Alias of the existing upload key |
| `ANDROID_KEY_PASSWORD` | Password for the private key entry |

Never put secret values in workflow files, repository variables, source code, or logs. The workflow decodes the key to the runner's temporary directory, checks the alias/fingerprint, uses it for signing, and removes temporary signing material after the job.

Add the environment variable `ANDROID_UPLOAD_CERT_SHA256` under **Settings → Environments → play-release → Environment variables** if you have verified the expected upload certificate fingerprint. Colons and letter case do not matter. It is a public certificate fingerprint, not a password, but configure it only from a trusted certificate source.

`GOOGLE_SERVICES_JSON_BASE64` is optional for the Gradle build because the Android Gradle file applies Google Services only when `google-services.json` exists. The app uses Firebase push notifications, however, so omit it only if you accept that native Firebase push initialization will not be configured in this bundle. If push is required, add it as an environment secret.

To encode Firebase's Android client configuration without writing another file:

```powershell
$firebaseBytes = [System.IO.File]::ReadAllBytes("C:\secure\google-services.json")
[Convert]::ToBase64String($firebaseBytes) | Set-Clipboard
# Paste into the secret, then:
Set-Clipboard -Value ""
Remove-Variable firebaseBytes
```

The workflow checks that the Firebase configuration contains the `in.mpscpulse.app` Android client. Do not use a Firebase Admin service-account JSON file here; that belongs only in the server environment.

## Choose release versions

### 4. Find the highest Play Console version code

Sign in to Play Console and select the existing **MPSC Pulse** app. Review the latest app bundle/version across production and testing tracks, including any uploaded draft or in-progress release, and record the highest version code that Play has consumed. Do not assume the locally observed `4` is current; it was a historical repository value. Google's version requirements require each update to have a higher code and cap it at 2,100,000,000 ([Play Console version requirements](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en-en)).

The workflow requires you to enter that verified highest code and rejects a requested code that is not strictly greater. This is a manual verification because this repository has no Play Console API credentials. Enter the next unused code only after checking the console; no next code is preselected or assumed.

Choose a user-visible version name such as `1.2.0`. The workflow input validator accepts letters, numbers, dots, underscores, plus signs, and hyphens. The requested code/name are passed as Gradle properties, so a temporary version edit is not committed.

## Run and download the build

### 5. Start the workflow manually

1. Commit and push the reviewed Android source, package/lockfile changes, workflow, and this guide to the approved `main` branch (or create an approved `v...` tag after merging). This assistant will not push commits for you.
2. Open the repository's **Actions → Android Release AAB → Run workflow**.
3. Select `main` or the approved version tag. The workflow refuses other refs.
4. Enter:
   - **New version code:** an unused positive integer greater than the highest code in Play Console.
   - **New version name:** the user-facing version string, for example `1.2.0`.
   - **Highest Play version code:** the number you just verified in the console.
5. Start the run. It runs lint, typecheck, unit tests, isolated auth smoke tests with a local MongoDB service and mocked email, and the production web build before signing.
6. Approve the `play-release` environment deployment if GitHub requests an environment reviewer.

The job uses the tracked Android project, Java 21, the checked-in Gradle wrapper (8.14.3), Android SDK 36, existing Capacitor configuration, and production URL `https://www.mpscpulse.in`. It does not regenerate the Android project. It runs `npx cap sync android` to sync the checked-in native project with locked npm plugins.

### 6. Download the validated AAB

After a successful run, open the workflow run page and download the artifact under **Artifacts → `MPSC-Pulse-v<VERSION_NAME>-code<VERSION_CODE>-release`**. It contains only:

- `MPSC-Pulse-v<VERSION_NAME>-code<VERSION_CODE>-release.aab`
- The corresponding `.sha256` checksum file
- `validation-summary.txt`

The workflow validates the bundle with bundletool, verifies the JAR signature with jarsigner, checks that the bundle signer matches the chosen keystore alias and optional expected fingerprint, and checks package ID, version, min/target SDK, and release debuggability before uploading. It fails if the bundle is missing or any validation fails. The artifact expires after 30 days. Compare the checksum before moving the artifact between systems.

## Upload to the existing app

### 7. Upload and review in Play Console

1. Open the existing MPSC Pulse app in Play Console. Do not create a new app; the package must remain `in.mpscpulse.app`.
2. Use **Testing → Internal testing** first when practical, or open the intended existing track under **Release → Production**.
3. Create a release and upload the downloaded `.aab`. Do not upload the checksum or validation text file.
4. Confirm Play accepts the package, version code, and upload certificate. If it reports a signing mismatch, stop and check the Play upload certificate and the `play-release` key; do not create a replacement key.
5. Add concise release notes in the supported languages. Describe user-facing fixes and improvements, not internal implementation details.
6. Review Play's app-content, target API, policy, and release validation messages. Send to internal testing first and install through Play testing to verify update behavior.
7. Once the test update is verified, submit the release to Production using Play Console's staged rollout controls. This final submission is manual; the GitHub workflow never publishes to Play.

Google's [release preparation guide](https://support.google.com/googleplay/android-developer/answer/9859348?hl=en) describes track release creation and rollout. Keep the app under the existing listing; a changed application ID would create a different Android app and would not update current users.

### 8. Monitor after rollout

After internal testing and production rollout, watch **Play Console → Monitor and improve → Android vitals** for crashes, user-perceived ANRs, startup/performance regressions, and permission issues. Compare metrics against the preceding release, inspect device/OS clusters, and pause or halt the rollout if a serious regression appears. Android vitals data is aggregated and can take time to reflect new installs ([Android vitals](https://developer.android.com/google/play/vitals)).

## Current release limitations

- The current Android release config has `minifyEnabled false`. This workflow keeps R8 minification/resource shrinking disabled because the custom Capacitor/Razorpay native bridge and plugin runtime behavior have not had release-device regression coverage. The Play optimization warning is therefore **not claimed as resolved**.
- The audit's isolated tests do not cover native install/upgrade, back navigation, offline behavior, video/PDF playback, or push delivery. Test those on physical devices and the internal Play track before production rollout.
- The upload key and Firebase credentials must be supplied by an authorized repository administrator. They are never read from the local signing folder by the workflow.

## Checks for this repository revision

| Check | Status | Result |
|---|---|---|
| Unit tests | PASS | 8/8 passed on the current workspace. |
| Lint | PASS | Exit 0; 19 existing warnings and no errors. |
| Typecheck | PASS | `npm run typecheck` exited 0. |
| Capacitor dependency setup | PASS | CLI and Android platform packages are now lockfile dependencies aligned to Capacitor 8.7.1. |
| Release workflow YAML and embedded Bash syntax | PASS | Parsed with the local YAML parser; all embedded Bash scripts passed `bash -n`. |
| Production web build | PASS | Fresh disposable copy compiled and generated all 43 static pages. |
| Auth concurrency smoke | PASS (previous audit) | Earlier isolated run passed 856 requests with mocked email and local Mongo; release workflow reruns it before signing. |
| Android Gradle release build | BLOCKED | Android SDK environment variables/toolchain are unavailable locally; GitHub Actions has not run this uncommitted workflow. |
| AAB signature and manifest validation | BLOCKED | No new AAB was generated in this run. The ignored existing bundle is not used or treated as verified. |
| Course/admin/payment/language integration cases | NOT RUN | They require staging fixtures and provider mocks beyond the existing auth smoke. No production purchase or user data was used. |
| Physical device and Play update checks | NOT RUN | Must be completed through internal testing with a device that currently has the published app installed. |

Additional feature checks: Razorpay signature helper **PASS** in unit tests; course detail, free enrollment, paid-course restrictions, quiz scoring, XP/streak deduplication, full admin authorization/CRUD/audit, Razorpay order/webhook/idempotency, and English/Marathi UI **NOT RUN**. Earlier auth smoke verified basic admin route boundaries, not the full admin feature set.

Release verdict for this workspace revision: **BLOCKED** until the changes are committed to an approved release ref, the GitHub environment/secrets are configured, the workflow produces and validates a new AAB, and the remaining integration/device checks are completed.
