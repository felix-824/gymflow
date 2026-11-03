# Development Trainer manual QA login

**DEVELOPMENT / MANUAL QA ONLY. Never use this credential outside GymFlow_dev.**

This narrowly scoped helper reuses Jiwon Baek, the source-defined G4F fictional Trainer. It does not replay seeds or create accounts. Provenance checks require the exact stable ID, nickname, phone marker, full name, fictional description, PHONE auth type and ACTIVE TRAINER role/status.

- Member ID: `35967ff0df3e30b94b067009`
- Login identifier (`memberNick`): `g4f_jiwon`
- Development-only QA password: `GymQA2026!`

From the backend root, with the existing development environment:

```powershell
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/development-trainer-login.ts
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/development-trainer-login.ts --apply
```

The first command previews. The second changes only the selected `memberPassword` if the fixed QA password does not already validate. Repeat execution reuses the exact hash and performs no update. Unknown CLI arguments are rejected.

The helper reuses TG-B4's pre-connection MONGO_DEV guard and verifies both connected database names again before any write. Only exact `GymFlow_dev` is allowed; production mode, `GymFlow`, ambiguous/default databases, production aliases, secondary reads and unacknowledged writes are rejected. It never parses or connects a production URI. `autoCreate` and `autoIndex` are disabled; there is no application bootstrap or index creation.

Hashing and comparison use the actual `AuthService.hashPassword` / `comparePasswords`: bcryptjs with the application's default `genSalt()` convention. Current LoginInput requires passwords of 5–12 characters; the fixed QA password satisfies it. A native compare-and-set updates only the password, preserving timestamps, internal versions, profiles, counters, all other credentials and every unrelated collection. Changed fixture identity or credential races stop without overwriting another edit. Before/after digests cover every development collection, omitting only this one password; no records, tokens, cookies or password hashes are logged.

Verification invokes real `MemberService.login` with the correct and an incorrect password, checks the returned ACTIVE TRAINER identity, then calls `TrainerGymAccessService.getMyTrainerGymAccesses` for that identity. These are the same credential/owner service methods used by GraphQL. It deliberately does **not** invoke the live GraphQL login resolver because that creates an authSession, which is forbidden for this setup. No token is forged and no authorization check is weakened. Existing sessions, TrainerGymAccess requests/reasons/history, Programs, Gyms, Reservations, Reviews and Trainer Applications remain unchanged.

Focused tests use their own loopback Mongo replica set and synthetic configuration, never application database values:

```powershell
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath apps/gymflow-api/test/development-trainer-login.spec.ts
```

For user manual QA, use the running development frontend at `http://localhost:3000/account/join`, log in using the nickname/password above, then open **My Page → Gym Access** (`http://localhost:3000/mypage?category=gymAccess`). The normal API must be running against GymFlow_dev on port 3007. Your manual login uses the normal GraphQL flow and will create its own session; the fixture setup does not. Final screenshots/visual approval remain the user's task.

## Validation evidence — November 3, 2026 (Asia/Seoul)

- Starting backend HEAD: `ef2489a4465a755b04d6e2783bf3229ba845d8dc`; frontend HEAD: `670a7575b84dd3685f840cb44b6f40ab887028f8`. Both branches were `modification`, with empty staging and only the two protected pre-existing modifications.
- Read-only source and live database checks confirmed Jiwon's complete fixture provenance and ACTIVE TRAINER state. The configured development URI was checked before connecting, then both connected database names were confirmed as exact `GymFlow_dev` before the credential write. No production URI was connected, no production data was read, and no production write/index/seed operation occurred.
- Preview: `changed=false`, `wouldChange=true`, preservation passed. First apply: exactly one native password update, correct-password MemberService login passed, wrong password rejected, returned identity ACTIVE TRAINER, owner access service returned six records: 3 APPROVED / 1 PENDING / 1 REJECTED / 1 REVOKED. No sessions were created.
- Second apply: `changed=false`, `alreadyUsable=true`; no new hash or database update. Existing access records and all other member/profile/counter/application/Program/Gym/Reservation/Review/session data remained unchanged.
- Focused suite: 29 tests passed. Relevant fixture/auth unit regression run: 3 suites / 90 tests (includes those 29); existing auth-session integration: 1 suite / 57 tests. **147 unique tests across 4 suites**; repeated focused executions are not added to that total. All fixture tests used owned loopback MongoDB 8.2.6 with automatic downloads disabled and no application database configuration.
- Commands: `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath apps/gymflow-api/test/development-trainer-login.spec.ts apps/gymflow-api/test/auth-engagement.spec.ts apps/gymflow-api/test/gym-qa-fixtures.spec.ts --silent`; `node node_modules/jest/bin/jest.js --config apps/gymflow-api/test/jest-integration.json --runInBand --runTestsByPath apps/gymflow-api/test/auth-session.integration-spec.ts --silent`.
- API typecheck passed: `node node_modules/typescript/bin/tsc -p apps/gymflow-api/tsconfig.app.json --noEmit --incremental false`. The development module, outside the production app build roots, also passed strict ts-node compilation through its real CLI. New helper/test non-fixing ESLint passed with no errors/warnings.
- No application source, authentication contract, environment file or frontend source changed. Only this document, `development-trainer-login.ts` and its focused test are included in the backend fix. No batch process, duplicate server, production deployment or push was performed.
- API port 3007 was initially unavailable. Read-only preflight verified all 25 registered schema index declarations compatible/present and zero Programs missing `programRevision`; unused Notice schema was excluded because no API module registers it. One normal development API was then started behind the exact GymFlow_dev guard. `/health` and `/ready` return 200; CORS OPTIONS returns 204 and allows `http://localhost:3000`. The existing frontend on port 3000 was reused and left unchanged. API is left running for manual QA.
- A before/after comparison of every document (including all credentials and sessions) and all index metadata across **16 collections / 74 records** confirmed API startup changed nothing. The only persistent change made by this task was the selected fictional Trainer's password.
- The real local GraphQL login mutation also rejected the wrong password without issuing a refresh cookie; a subsequent full data/index comparison remained unchanged.
- Correct credentials and owner access were verified through the real domain services without issuing a token/cookie/session. Successful live GraphQL/browser login is intentionally left to the user because it creates a session; normal session authentication was regression-tested on disposable data. Final human visual sign-off remains deferred.
- Review: no remaining P0/P1 issue. P2 limitation: no successful live browser/GraphQL session was created under the no-session-write requirement. P3: existing formatter unknown-option notice; no unrelated cleanup.
- Frontend protected EN common.json SHA-256 before/after: `C57B28C4F5AF88E38688F1BFE3289710EEDA2E387C0F50E1A060BEBFD771502A`.
- Backend protected COMPLETED_TASKS.md SHA-256 before/after: `A3800B213F112364D305C8FB4421E2994429C3A5BE05A529E49FBD3DDED5319F`.
- The backend completion log was deliberately not updated because it is protected by this request. Final commit hash and post-commit Git/staging states are reported in the task response. No frontend commit is created.
