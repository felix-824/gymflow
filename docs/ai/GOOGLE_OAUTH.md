# Google sign-in

Google is an additional credential for the existing GymFlow Member and AuthSession system. It does not introduce another application session. Password login/signup and GraphQL auth-request protections remain in place. Explicit account linking and Naver are outside this delivery.

## Local configuration

Use Node 22 and install the backend's committed package-lock dependencies. Add these settings to `gymflow/.env` (backend only):

```dotenv
GOOGLE_CLIENT_ID=<your Web application OAuth client ID>
GOOGLE_CLIENT_SECRET=<your OAuth client secret>
GOOGLE_CALLBACK_URL=http://localhost:3007/auth/google/callback
AUTH_FRONTEND_ORIGIN=http://localhost:3000
```

Keep the existing independent JWT secrets and Mongo configuration. The frontend development API base is already `http://localhost:3007`. Use `localhost` consistently, including the browser URL, and restart the API after configuring the values. Missing/incompatible Google configuration disables Google sign-in while ordinary authentication remains available. Never copy secrets into frontend environment values, source control, logs or QA reports.

The Google Cloud Web OAuth client must already register the exact callback URI. The supplied app is External/Testing: only its configured test users can complete consent. Cloud configuration is managed by the owner, not by this implementation.

## Flow and persistence

- `GET /auth/google?locale=en&referrer=/...` creates a ten-minute Mongo OAuth transaction. Random state and browser-binding values are stored as digests; nonce and PKCE S256 verifier stay server-side. The browser receives a temporary HttpOnly, SameSite=Lax binding cookie (Secure and __Host-prefixed in production).
- `GET /auth/google/callback` atomically consumes the matching unexpired transaction before exchanging the code. Google's library verifies the ID token; the application checks issuer/audience/expiry/nonce/sub and verified email. Only openid/email are requested, with online access. Provider tokens are not persisted or forwarded to the frontend.
- An existing ACTIVE Member is found by the private unique `memberGoogleSub`. BLOCK/DELETE accounts are rejected and current roles are retained. The callback calls existing `AuthService.createSession` and `setRefreshCookie`, then returns to the localized join route with a non-sensitive outcome and safe local referrer. The normal frontend refresh/getMyMember bootstrap restores authentication and applies existing role routing.
- A new subject creates a separate ten-minute onboarding transaction and rotates the binding cookie. `GET /auth/google/onboarding` reports pending status only. `POST /auth/google/complete` accepts exactly nickname/phone through validation and trusted-origin/preflight checks. It atomically claims the pending transaction, creates one USER Member without a password, issues the existing session/cookie, and returns a same-origin join URL. A full frontend navigation uses the same restoration path.
- Nickname/phone collisions remain retryable within the transaction lifetime. A Google subject collision never reassigns a Member. Email is metadata, never an account lookup or merge key. Missing Google identity/verification fails closed; no phone/password/email is fabricated.
- Google identity/email fields are private persistence fields with no GraphQL decorators and existing explicit response allowlists. Populated Google subjects have a partial unique index. New transaction unique/TTL indexes participate in production Mongo readiness.
- Google-only password login safely rejects a missing hash. Ordinary signup still requires a password and cannot claim the GOOGLE method. Google users use existing GymFlow refresh rotation/reuse detection and logout; Google account logout/revocation is not performed.

The Google starter finishes an existing GymFlow logout under the existing browser auth lock before navigation and signals other tabs. No provider diagnostics are returned to the UI. Callback/transaction responses use no-store and no-referrer headers; reverse proxies must also avoid logging callback query strings, cookies or auth bodies.

## Production

Register `https://<canonical-domain>/auth/google/callback`, set the corresponding backend variables and exact HTTPS `AUTH_ALLOWED_ORIGINS`, and rebuild the frontend with its canonical public API URLs. Extend the existing same-origin proxy routing so `/auth/google` and descendants reach the API; `/account/join` still reaches Next.js. Preserve Cookie/Set-Cookie and existing Secure, HttpOnly, host-only refresh cookie attributes. Do not weaken SameSite or add Domain to compensate for an incompatible topology. Use environment-specific OAuth clients when practical.

## Manual QA

1. Configure the four backend values and restart API at port 3007 and frontend at port 3000. Open `http://localhost:3000/account/join` using a configured Google test user. Confirm Google is enabled and Naver remains disabled/Coming soon.
2. Click Google, complete consent, and on first use enter a free nickname and real phone number. Confirm no password is requested and the created Member is USER. Confirm the expected safe return destination and signed-in navigation.
3. Reload a private page to exercise the existing refresh cookie and `getMyMember`. In DevTools verify the HttpOnly refresh cookie and no JWT/Google tokens in redirect URLs. Do not copy token/cookie values into reports.
4. Log out through GymFlow, then sign in with the same Google account again. It must skip completion and keep the same Member/role. Confirm logout clears the refresh cookie and private requests become unauthorized.
5. Verify ordinary nickname/password login and signup. With a disposable designated QA account, check duplicate nickname/phone feedback and blocked/deleted rejection. Never change existing application account status just to test this.
6. Check consent cancellation, restarting an expired flow, safe referrer handling, EN/KR/RU messages, keyboard focus and mobile form wrapping. Replaying an already used callback must fail without creating another Member/session.

## Focused validation evidence

The Google OAuth and existing auth-session integration suites run against disposable MongoDB, without reading application database credentials. Google token exchange/verification responses are stubbed; routes, state/PKCE/nonce, database indexes, Member creation, JWT sessions, refresh and logout are real. These checks do not establish real Google consent success. Frontend checks cover credentialed requests, bounded errors, same-origin completion, logout coordination/refresh restoration, Google/Naver controls, completion fields and locale parity. The real provider flow remains a human QA step after configuration.
