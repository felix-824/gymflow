# Naver sign-in

Naver uses the existing GymFlow Member, AuthService.createSession, JWT, rotating refresh-session cookie, logout and frontend restoration/routing. Google authorization/callback behavior is unchanged. No new dependency or second authentication system is introduced.

## Configuration

Backend only: NAVER_CLIENT_ID, NAVER_CLIENT_SECRET, NAVER_CALLBACK_URL=http://localhost:3007/auth/naver/callback and AUTH_FRONTEND_ORIGIN=http://localhost:3000. Existing configured values are not edited. Restart the backend after updating code or configuration. Register that exact callback URI in the Naver application and use an allowed test account if the application is in development. Frontend uses its existing API base; no provider secret is exposed there.

## Flow

- GET /auth/naver creates a random state plus a ten-minute HttpOnly browser binding, stores their digests in NaverOAuthTransaction, and redirects to https://nid.naver.com/oauth2.0/authorize.
- GET /auth/naver/callback atomically consumes the unexpired state and binding before external calls. The backend posts the code/state and client credentials to https://nid.naver.com/oauth2.0/token, then obtains the identity through https://openapi.naver.com/v1/nid/me with the bearer token. Both calls have timeouts and reject redirects. Provider tokens are never persisted or forwarded to the frontend.
- Only the application's stable response.id selects a member, through the private, partially unique memberNaverId field. ACTIVE existing members retain their roles and receive the existing GymFlow refresh cookie. BLOCK/DELETE members are rejected. Email is optional private metadata, is not marked verified and never merges or reassigns an account. Missing/invalid identity fails closed; missing email does not block signup.
- New identities receive a separate short-lived onboarding binding. GET /auth/naver/onboarding validates it; POST /auth/naver/complete accepts only nickname/phone, with the existing trusted-origin/preflight checks. Completion atomically claims the transaction and creates one USER without a password. Nickname/phone collisions remain retryable; identity conflicts do not reassign accounts.
- The callback returns to /account/join with oauth=success/onboarding/error and provider=naver, plus a safe local referrer and locale. The frontend consumes both markers once and uses the existing completion form or existing session restoration/role routing. Google callbacks without a provider marker retain their current behavior. Both social buttons remain non-submit controls outside the password form.
- New Naver identity uniqueness and transaction unique/TTL indexes participate in existing Mongo readiness. No manual database migration or deployment files are changed.

## Focused validation

Run only apps/gymflow-api/test/naver-auth.integration-spec.ts with the existing jest-integration configuration and MONGOMS_RUNTIME_DOWNLOAD=false. It uses disposable MongoDB and stubs Naver HTTP; it never reads application database credentials. Frontend: yarn node scripts/test-google-auth.cjs --naver. Necessary typechecks: API TypeScript and frontend yarn typecheck.

## Human QA

1. Restart API on 3007 and frontend on 3000. Open http://localhost:3000/account/join. Confirm both provider buttons are enabled and no Coming soon status remains.
2. From Log In click Naver. Confirm navigation to Naver and complete sign-in/consent yourself. Repeat from Sign Up.
3. With a first-time Naver identity, confirm the existing Complete your GymFlow profile screen requests only nickname and phone, with no password. Complete it using available values; confirm Home or the intended safe referrer and signed-in header.
4. Reload a private page, log out, then sign in again with that Naver identity. Confirm no completion form returns and the same member/role is restored. Repeat with a Naver-linked trainer/admin where such QA accounts already exist.
5. Cancel Naver authorization. Confirm bounded localized feedback and a usable retry button. Dismiss completion, restore normal login, then retry Naver; no stale marker should reopen completion. Reload the cleaned URL and confirm no replay.
6. Try occupied nickname/phone values with a designated QA account. Confirm retryable messages and no silent email merge. Check EN/KR/RU completion/error copy.
7. Smoke-check the already verified Google and password login controls. Shared Header/Footer, layout and visuals must remain approved. Real Naver interoperability and these browser scenarios remain human QA items.

Official references: https://developers.naver.com/docs/login/api/api.md and https://developers.naver.com/docs/login/profile/profile.md
