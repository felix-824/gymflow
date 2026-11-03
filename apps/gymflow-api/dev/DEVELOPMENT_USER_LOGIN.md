# Development USER manual QA login

**DEVELOPMENT ONLY. GymFlow_dev only. Never run against, connect to, or use this credential in production GymFlow.**

One clearly fictional ACTIVE USER supports manual Reservation authorization QA. This helper creates only its stable Member identity and reuses an exact matching identity without writes. It never resets Artur, Jiwon, Admin or another existing account. It does not run the revoked Program booking mutation.

- Login identifier (`memberNick`): `g4f_userqa`
- Development-only password: `GymUserQA26!`
- Display name: GymFlow QA User
- Role/status: USER / ACTIVE
- Fictional phone marker: `00040000999`
- Member ID: `98ef3618016466993c761379` (first 24 hexadecimal characters of SHA-256(`gymflow-development-user-login-v1`), defined as `qaLoginUser._id`).
- Purpose: manual USER / Reservation QA, including the existing revoked-venue Program.

The user approved the 12-character password above because the originally proposed password exceeds the actual LoginInput and browser form maximum of 12 characters. No authentication contract or frontend code was changed.

## Run and reuse

From the backend repository root with its existing development environment:

```powershell
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/development-user-login.ts
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/development-user-login.ts --apply
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/development-user-login.ts --apply
```

The first command previews without creating anything. First apply creates exactly one Member if absent. Second apply reports `created: 0`, `reused: 1` and performs no writes or rehashing. A matching existing identity must have the correct stable ID, nickname, phone marker, fictional full name/description, PHONE auth type, ACTIVE USER status/role and a real bcrypt hash matching the documented credential. ID, nickname, phone, role, provenance or password conflicts stop without overwriting anything; this is not a password-reset tool.

The pre-connection guard parses only MONGO_DEV and requires its resolved database name to be exactly GymFlow_dev, non-production mode, primary reads and acknowledged writes. A production alias is refused. Connection metadata is checked again after connection and immediately before creation. No production client is constructed or connected. Models disable autoCreate/autoIndex; existing unique nickname/phone indexes must be compatible. No broader seed, migration, backfill, index repair or application bootstrap is run.

Creation follows the existing Member schema/defaults/timestamps and normal `AuthService.hashPassword` convention (`bcryptjs.hash` with `bcryptjs.genSalt()`). The fixed credential is confined to this development helper/documentation. MongoDB stores only its bcrypt hash. No other Member counter or version needs changing. Reruns do not update the QA Member either.

Before/after digests include every existing document, credential, session and index across development collections, excluding only the new QA Member row. Reuse additionally compares that Member byte-for-byte. An unexpected concurrent change is reported without automatic restoration. Neither documents, stored hashes, secrets nor tokens are printed.

Verification calls real `MemberService.login` -> `AuthService.comparePasswords`, rejects the known wrong password, then checks the exact ACTIVE USER through the real owner identity read. The GraphQL login resolver is deliberately not invoked, so setup creates no authSession, access token, cookie or browser session. Actual AuthService session/token verification plus the real Reservation USER guard and TRAINER/ADMIN denials are exercised only on an owned disposable database in the focused tests. No Reservation mutation is invoked by this helper or its focused tests.

## Manual browser login

1. Use the normal development frontend: `http://localhost:3000/account/join`.
2. Choose **Login**, nickname `g4f_userqa`, password `GymUserQA26!`.
3. Confirm the current identity is USER / ACTIVE. The normal user-initiated browser login creates its own session. Setup never creates one for you.
4. The local API is `http://localhost:3007/graphql`. Authenticated booking requests use `Authorization: Bearer <accessToken>`; the HttpOnly refresh cookie alone does not satisfy the Reservation guard. Do not publish tokens or read them from localStorage; the app keeps its access token in memory.
5. Follow `REVOKED_PROGRAM_QA.md`, step 7, for the final manual security test. Require `Program owner is not authorized to use this Gym` and verify no Reservation is retained. Do not restore access, change the Program, or add schedules to make the test easier. This setup does not execute that test.

The protected QA Program is `6aea0fd22e3897dc484b43d1`, owned by Jiwon `35967ff0df3e30b94b067009`, linked to Haeon `6ae59273fa63c8fdc03e4124`. It must remain ACTIVE at BUSAN with its original address, zero APPROVED Jiwon/Haeon access records, unchanged revoked history and zero Reservations.

## Automated validation

```powershell
$env:MONGOMS_RUNTIME_DOWNLOAD='false'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath apps/gymflow-api/test/development-user-login.spec.ts
node node_modules/typescript/bin/tsc -p apps/gymflow-api/tsconfig.app.json --noEmit --incremental false
node node_modules/eslint/bin/eslint.js --config eslint.config.mjs apps/gymflow-api/dev/development-user-login.ts apps/gymflow-api/test/development-user-login.spec.ts --no-fix
```

Automated writes use only the test-owned loopback MongoDB 8.2.6 replica set with synthetic configuration and automatic downloads disabled. They never load application dotenv values, bootstrap AppModule, or target application GymFlow_dev. Coverage includes target refusal, disconnected/connected guards, collisions, hashing/login, default ACTIVE USER state, byte-identical reuse, no unrelated mutations, preserved revoked Program/access and zero Reservations, and real USER/TRAINER/ADMIN guard behavior.

## Validated execution — November 4, 2026 (Asia/Seoul)

- Starting backend HEAD: `e34b5ddfff27948b86930c3605d1e56e054e1595`; frontend HEAD: `6e3a93e45102fbf69eeeac5e2828226989b44209`. Both branches were `modification`, staging empty, with only the two protected pre-existing modifications.
- The pre-connection URI guard and both connected database names verified exact `GymFlow_dev`. No production GymFlow client was connected, read or written.
- Preview: `created: 0`, `reused: 0`, `wouldCreate: true`. First apply: `created: 1`, `reused: 0`; second apply: `created: 0`, `reused: 1`, byte-identical account reuse without rehashing or writes. Stable Member ID is `98ef3618016466993c761379`; account is USER / ACTIVE.
- Real MemberService login through AuthService password comparison succeeded, the known wrong password was specifically rejected, and getMyMember resolved the expected ACTIVE USER. No live GraphQL login, session/token/cookie issuance or browser session was performed. AuthSession count stayed **23 → 23**.
- Before/after BSON document and index/collection metadata fingerprints across **16 collections** matched, omitting only the newly created QA Member. Member count changed **12 → 13**. Artur, Jiwon, Admin, every existing Member (including credentials and internal versions), all Gyms, Programs, TrainerGymAccess history, Reservations, Reviews, schedules, applications and other existing documents/indexes remained unchanged. No existing Member counters or versions changed.
- Protected Program `6aea0fd22e3897dc484b43d1` remained byte-identical: ACTIVE, Haeon `6ae59273fa63c8fdc03e4124`, BUSAN, `부산광역시 수영구 광안해변로 84, 3층`, programRevision 0 and __v 0. Jiwon/Haeon APPROVED access count stayed **0 → 0**; the manually revoked access/history remained unchanged. Reservation counts for the QA Program and the entire collection stayed **0 → 0**. TrainerSchedule count stayed **0 → 0**.
- **349 unique tests passed across 7 suites**, including all **37 new focused tests**. Unit/helper regression run: 4 suites / 141 tests (`development-user-login.spec.ts`, `development-trainer-login.spec.ts`, `auth-engagement.spec.ts`, `reservation-create.spec.ts`). Integration regression run: 3 suites / 208 tests (`auth-session.integration-spec.ts`, `reservation-create.integration-spec.ts`, `trainer-gym-access-enforcement.integration-spec.ts`). Repeated focused executions are not counted again. All automated writes targeted test-owned loopback databases with synthetic configuration and downloads disabled.
- The focused suite verified a real AuthService session/token and the actual Reservation RolesGuard accepting USER, while real TRAINER-only Program and ADMIN-only Member guards rejected it. These token/session checks ran only on disposable data. No booking was executed against application GymFlow_dev; final revoked-venue booking QA remains the user's manual step.
- Backend API no-emit typecheck passed; the helper also passed strict ts-node compilation through its real CLI. Scoped non-fixing ESLint passed with zero errors/warnings. Prettier retained the repository's existing unknown `extends` option notice; no unrelated formatting changes were made.
- The already running local API was reused without starting/restarting a process. `http://localhost:3007/health` and `/ready` both returned **200** before and after. No production deployment or push occurred.
- Protected backend `docs/ai/COMPLETED_TASKS.md` SHA-256 before/after: `A3800B213F112364D305C8FB4421E2994429C3A5BE05A529E49FBD3DDED5319F`.
- Protected frontend `public/locales/en/common.json` SHA-256 before/after: `C57B28C4F5AF88E38688F1BFE3289710EEDA2E387C0F50E1A060BEBFD771502A`.
- No frontend source, production authentication contract, configuration, environment file or package/lockfile changed. The protected completion log was not modified, restored, staged or committed. Only this development document, its helper and focused test belong in the requested backend commit. Final commit hash and post-commit Git/staging state are reported to the user separately.
